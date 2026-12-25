package studio

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strings"

	"github.com/istudio/server/internal/idgen"
)

type providerTask struct {
	ID     string
	Status string
	Images []string
}

type imageProvider interface {
	Submit(context.Context, map[string]any) (providerTask, error)
	Poll(context.Context, string) (providerPollResult, error)
}

type providerPollResult struct {
	Status string
	Images []string
	Error  string
}

type imageProtocolTransport struct {
	baseURL  string
	apiKey   string
	client   *http.Client
	protocol string
	model    string
	channel  string
}

func (p *imageProtocolTransport) Submit(ctx context.Context, input map[string]any) (providerTask, error) {
	model := stringValue(input["model"], "")
	if p.model != "" {
		model = p.model
	}
	if model == "" {
		return providerTask{}, fmt.Errorf("upstream model ID is required")
	}
	if err := validateImageProtocolParameters(p.protocol, input); err != nil {
		return providerTask{}, err
	}
	if p.protocol == "gemini_native" && strings.EqualFold(stringValue(input["imageTask"], ""), "upscale") {
		return p.submitGeminiUpscale(ctx, model, input)
	}
	prompt := promptForInput(input)
	if prompt == "" {
		return providerTask{}, fmt.Errorf("generation prompt is required")
	}
	if p.protocol == "openai_chat" {
		return p.submitChat(ctx, model, prompt, input)
	}
	if p.protocol == "gemini_native" {
		return p.submitGemini(ctx, model, prompt, input)
	}
	if images := sourceImages(input); len(images) > 0 {
		return p.submitOpenAIEdit(ctx, model, prompt, input, images)
	}
	return p.submitOpenAIGeneration(ctx, model, prompt, input)
}

func (p *imageProtocolTransport) submitGemini(ctx context.Context, model, prompt string, input map[string]any) (providerTask, error) {
	if (input["sourceMask"] != nil || stringValue(input["maskAssetId"], "") != "") && stringValue(input["resolution"], "1K") == "4K" {
		return providerTask{}, fmt.Errorf("Gemini 局部修改最高支持 2K 分辨率，请先使用 2K 完成局部修改后再单独高清放大")
	}
	parts, err := geminiImageParts(prompt, input)
	if err != nil {
		return providerTask{}, err
	}
	// Gemini 图像生成文档不保证单次请求的精确图片数量。为保证用户
	// 选择的张数，多图统一由队列拆成多次单图调用，不依赖 candidateCount。
	imageConfig := map[string]any{"aspectRatio": stringValue(input["aspectRatio"], "1:1")}
	if size := stringValue(input["resolution"], ""); size != "" && size != "auto" {
		imageConfig["imageSize"] = size
	}
	if background := geminiBackground(input); background != "" {
		imageConfig["background"] = background
	}
	generationConfig := map[string]any{"responseModalities": []string{"IMAGE"}, "imageConfig": imageConfig}
	body := map[string]any{"contents": []any{map[string]any{"role": "user", "parts": parts}}, "generationConfig": generationConfig}
	return p.submitJSON(ctx, fmt.Sprintf("/v1beta/models/%s:generateContent", url.PathEscape(model)), input, body, true)
}

func (p *imageProtocolTransport) submitGeminiUpscale(ctx context.Context, model string, input map[string]any) (providerTask, error) {
	images := sourceImages(input)
	if len(images) != 1 {
		return providerTask{}, fmt.Errorf("Gemini 高清放大需要且只能使用一张输入图片")
	}
	if stringValue(input["maskAssetId"], "") != "" || input["sourceMask"] != nil {
		return providerTask{}, fmt.Errorf("Gemini 高清放大不支持遮罩编辑")
	}
	parts, err := geminiInlineImageParts(images)
	if err != nil {
		return providerTask{}, err
	}
	imageConfig := map[string]any{"task": "UPSCALE"}
	if size := stringValue(input["resolution"], ""); size != "" && size != "auto" {
		imageConfig["imageSize"] = size
	}
	body := map[string]any{
		"contents":         []any{map[string]any{"role": "user", "parts": parts}},
		"generationConfig": map[string]any{"responseModalities": []string{"IMAGE"}, "imageConfig": imageConfig},
	}
	return p.submitJSON(ctx, fmt.Sprintf("/v1beta/models/%s:generateContent", url.PathEscape(model)), input, body, true)
}

func geminiImageParts(prompt string, input map[string]any) ([]map[string]any, error) {
	parts := []map[string]any{{"text": prompt}}
	images := sourceImages(input)
	mask, hasMask := input["sourceMask"].(map[string]string)
	if !hasMask && stringValue(input["maskAssetId"], "") != "" {
		return nil, fmt.Errorf("局部修改选区未加载")
	}
	imageParts, err := geminiInlineImageParts(images)
	if err != nil {
		return nil, err
	}
	if hasMask && len(images) == 0 {
		return nil, fmt.Errorf("局部修改缺少原图")
	}
	for index, part := range imageParts {
		if hasMask && index == 0 {
			part["imageMetadata"] = map[string]string{"referenceType": "BASE_IMAGE"}
		}
		parts = append(parts, part)
	}
	if hasMask {
		if mask["mime"] != "image/png" || strings.TrimSpace(mask["data"]) == "" {
			return nil, fmt.Errorf("局部修改选区格式不正确")
		}
		converted, err := geminiMaskPNG(mask["data"])
		if err != nil {
			return nil, err
		}
		parts = append(parts, map[string]any{
			"inlineData":    map[string]string{"mimeType": "image/png", "data": base64.StdEncoding.EncodeToString(converted)},
			"imageMetadata": map[string]string{"referenceType": "MASK"},
		})
	}
	return parts, nil
}

func geminiInlineImageParts(images []map[string]string) ([]map[string]any, error) {
	parts := make([]map[string]any, 0, len(images))
	for _, img := range images {
		if extensionForMime(img["mime"]) == "" || strings.TrimSpace(img["data"]) == "" {
			return nil, fmt.Errorf("参考图片格式不正确")
		}
		parts = append(parts, map[string]any{"inlineData": map[string]string{"mimeType": img["mime"], "data": img["data"]}})
	}
	return parts, nil
}

func geminiBackground(input map[string]any) string {
	switch normalizedChoice(input, "background") {
	case "transparent":
		return "TRANSPARENT"
	case "opaque":
		return "OPAQUE"
	default:
		return ""
	}
}

func openAIBackground(input map[string]any) string {
	switch normalizedChoice(input, "background") {
	case "transparent", "opaque":
		return normalizedChoice(input, "background")
	default:
		return ""
	}
}

func geminiMaskPNG(encoded string) ([]byte, error) {
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(raw) == 0 {
		return nil, fmt.Errorf("局部修改选区格式不正确")
	}
	mask, format, err := image.Decode(bytes.NewReader(raw))
	if err != nil || format != "png" {
		return nil, fmt.Errorf("局部修改选区必须是 PNG 图片")
	}
	bounds := mask.Bounds()
	if bounds.Dx() < 1 || bounds.Dy() < 1 || int64(bounds.Dx())*int64(bounds.Dy()) > 40_000_000 {
		return nil, fmt.Errorf("局部修改选区尺寸不正确")
	}
	converted := image.NewNRGBA(bounds)
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			_, _, _, alpha := mask.At(x, y).RGBA()
			if alpha < 65535 {
				converted.SetNRGBA(x, y, color.NRGBA{R: 255, G: 255, B: 255, A: 255})
			} else {
				converted.SetNRGBA(x, y, color.NRGBA{A: 255})
			}
		}
	}
	var output bytes.Buffer
	if err := png.Encode(&output, converted); err != nil {
		return nil, fmt.Errorf("编码 Gemini 选区失败: %w", err)
	}
	return output.Bytes(), nil
}

func (p *imageProtocolTransport) submitOpenAIGeneration(ctx context.Context, model, prompt string, input map[string]any) (providerTask, error) {
	body := map[string]any{
		"model":  model,
		"prompt": prompt,
		"n":      1,
		"size":   openAISize(stringValue(input["aspectRatio"], "1:1"), stringValue(input["resolution"], "1K")),
	}
	if q := normalizedChoice(input, "quality"); q == "low" || q == "medium" || q == "high" {
		body["quality"] = q
	}
	if background := openAIBackground(input); background != "" {
		body["background"] = background
		if background == "transparent" {
			body["output_format"] = "png"
		}
	}
	path := "/v1/images/generations"
	return p.submitJSON(ctx, path, input, body, false)
}

func (p *imageProtocolTransport) submitOpenAIEdit(ctx context.Context, model, prompt string, input map[string]any, images []map[string]string) (providerTask, error) {
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for index, image := range images {
		data, err := base64.StdEncoding.DecodeString(image["data"])
		if err != nil {
			return providerTask{}, fmt.Errorf("decode source image %d: %w", index+1, err)
		}
		extension := extensionForMime(image["mime"])
		if extension == "" {
			return providerTask{}, fmt.Errorf("unsupported source image type %q", image["mime"])
		}
		filename := fmt.Sprintf("source-%d%s", index+1, extension)
		headers := make(textproto.MIMEHeader)
		headers.Set("Content-Disposition", fmt.Sprintf(`form-data; name="image[]"; filename="%s"`, filename))
		headers.Set("Content-Type", image["mime"])
		part, err := writer.CreatePart(headers)
		if err != nil {
			return providerTask{}, err
		}
		if _, err := part.Write(data); err != nil {
			return providerTask{}, err
		}
	}
	if mask, ok := input["sourceMask"].(map[string]string); ok {
		data, err := base64.StdEncoding.DecodeString(mask["data"])
		if err != nil || mask["mime"] != "image/png" || len(data) == 0 {
			return providerTask{}, fmt.Errorf("局部修改选区格式不正确")
		}
		headers := make(textproto.MIMEHeader)
		headers.Set("Content-Disposition", `form-data; name="mask"; filename="mask.png"`)
		headers.Set("Content-Type", "image/png")
		part, err := writer.CreatePart(headers)
		if err != nil {
			return providerTask{}, err
		}
		if _, err = part.Write(data); err != nil {
			return providerTask{}, err
		}
	} else if stringValue(input["maskAssetId"], "") != "" {
		return providerTask{}, fmt.Errorf("局部修改选区未加载")
	}
	fields := map[string]string{
		"model":  model,
		"prompt": prompt,
		"n":      "1",
		"size":   openAISize(stringValue(input["aspectRatio"], "1:1"), stringValue(input["resolution"], "1K")),
	}
	if q := normalizedChoice(input, "quality"); q == "low" || q == "medium" || q == "high" {
		fields["quality"] = q
	}
	if background := openAIBackground(input); background != "" {
		fields["background"] = background
		if background == "transparent" {
			fields["output_format"] = "png"
		}
	}
	if input["sourceMask"] != nil {
		data, err := base64.StdEncoding.DecodeString(images[0]["data"])
		if err != nil {
			return providerTask{}, fmt.Errorf("待修改图片无法读取")
		}
		config, _, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil {
			return providerTask{}, fmt.Errorf("待修改图片尺寸无法读取")
		}
		fields["size"] = fmt.Sprintf("%dx%d", config.Width, config.Height)
	}
	for name, value := range fields {
		if err := writer.WriteField(name, value); err != nil {
			return providerTask{}, err
		}
	}
	if err := writer.Close(); err != nil {
		return providerTask{}, err
	}
	path := "/v1/images/edits"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, joinProtocolURL(p.baseURL, path), &body)
	if err != nil {
		return providerTask{}, err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	var wire map[string]any
	if generationTraceFrom(ctx) != nil {
		wire = make(map[string]any, len(fields)+2)
		for name, value := range fields {
			wire[name] = value
		}
		attachments := make([]map[string]any, 0, len(images))
		for _, item := range images {
			attachments = append(attachments, map[string]any{"mimeType": item["mime"], "data": traceRedacted})
		}
		wire["image[]"] = attachments
		if input["sourceMask"] != nil {
			wire["mask"] = map[string]any{"mimeType": "image/png", "data": traceRedacted}
		}
	}
	return p.sendProviderRequest(req, input, path, wire, false)
}

func (p *imageProtocolTransport) submitJSON(ctx context.Context, path string, input map[string]any, body map[string]any, gemini bool) (providerTask, error) {
	data, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, joinProtocolURL(p.baseURL, path), bytes.NewReader(data))
	if err != nil {
		return providerTask{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	return p.sendProviderRequest(req, input, path, body, gemini)
}

func (p *imageProtocolTransport) sendProviderRequest(req *http.Request, input map[string]any, path string, wire map[string]any, gemini bool) (result providerTask, resultErr error) {
	if gemini {
		req.Header.Set("x-goog-api-key", p.apiKey)
	} else {
		req.Header.Set("Authorization", "Bearer "+p.apiKey)
	}
	req.Header.Set("Idempotency-Key", stringValue(input["taskId"], idgen.New()))
	model := p.model
	if model == "" {
		model = stringValue(input["model"], "")
	}
	req, observation := observeProviderRequest(req, p.protocol, path, model, p.channel, p.apiKey, p.client.Timeout, wire)
	defer func() {
		if observation != nil {
			if resultErr == nil {
				observation.detail("outputCount", len(result.Images))
			}
			observation.finish(req.Context(), resultErr)
		}
	}()
	resp, err := p.client.Do(req)
	if err != nil {
		observation.transportError(err)
		return providerTask{}, fmt.Errorf("AI request failed: %s", safeAIError(err, p.apiKey))
	}
	defer resp.Body.Close()
	observation.received(resp)
	data, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	if err != nil {
		observation.transportError(err)
		return providerTask{}, fmt.Errorf("read provider response: %w", err)
	}
	if resp.StatusCode >= 300 {
		observation.httpError(data)
		return providerTask{}, fmt.Errorf("AI endpoint %s: %s", resp.Status, safeAIError(fmt.Errorf("%s", providerErrorMessage(data)), p.apiKey))
	}
	var payload struct {
		Data []struct {
			URL     string `json:"url"`
			B64JSON string `json:"b64_json"`
		} `json:"data"`
		Candidates []struct {
			Content struct {
				Parts []struct {
					InlineData struct {
						MimeType string `json:"mimeType"`
						Data     string `json:"data"`
					} `json:"inlineData"`
					FileData struct {
						FileURI string `json:"fileUri"`
					} `json:"fileData"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return providerTask{}, fmt.Errorf("decode AI response: %w", err)
	}
	if payload.Error.Message != "" {
		observation.failure("provider_reported_error", "第三方响应包含业务错误")
		observation.errorMetadata(data)
		return providerTask{}, fmt.Errorf("AI endpoint error: %s", safeAIError(fmt.Errorf("%s", payload.Error.Message), p.apiKey))
	}
	if p.protocol == "openai_chat" {
		return parseChatImages(data, p.apiKey)
	}
	if gemini {
		var safety struct {
			PromptFeedback struct {
				BlockReason string `json:"blockReason"`
			} `json:"promptFeedback"`
			Candidates []struct {
				FinishReason string `json:"finishReason"`
			} `json:"candidates"`
		}
		if err := json.Unmarshal(data, &safety); err != nil {
			return providerTask{}, err
		}
		if safety.PromptFeedback.BlockReason != "" {
			observation.failure("provider_content_filtered", "第三方内容安全策略未通过")
			if reason := safeTraceCode(safety.PromptFeedback.BlockReason, p.apiKey); reason != "" {
				observation.detail("blockReason", reason)
			}
			return providerTask{}, fmt.Errorf("Gemini safety refusal: %s", safety.PromptFeedback.BlockReason)
		}
		for _, candidate := range safety.Candidates {
			if candidate.FinishReason != "" && candidate.FinishReason != "STOP" {
				observation.failure("provider_result_incomplete", "第三方拒绝生成或未完整返回结果")
				if reason := safeTraceCode(candidate.FinishReason, p.apiKey); reason != "" {
					observation.detail("finishReason", reason)
				}
				return providerTask{}, fmt.Errorf("Gemini generation refused or incomplete: %s", candidate.FinishReason)
			}
		}
	}
	images := providerResponseImages(payload.Data, payload.Candidates)
	if len(images) > 0 {
		for _, image := range images {
			if strings.HasPrefix(image, "data:") {
				header, _, _ := strings.Cut(strings.TrimPrefix(image, "data:"), ";base64,")
				if extensionForMime(header) == "" {
					return providerTask{}, fmt.Errorf("unsupported image MIME %q", header)
				}
			}
		}
		return providerTask{Status: "success", Images: images}, nil
	}
	if gemini {
		return providerTask{}, fmt.Errorf("Gemini 未返回图片，可能被安全策略拒绝: %s", safeAIError(fmt.Errorf("%s", providerErrorMessage(data)), p.apiKey))
	}
	return providerTask{}, fmt.Errorf("同步生图接口未返回支持的图片，远程任务 ID 不受支持")
}

func sourceImages(input map[string]any) []map[string]string {
	images, _ := input["sourceImages"].([]map[string]string)
	return images
}

func providerResponseImages(data []struct {
	URL     string `json:"url"`
	B64JSON string `json:"b64_json"`
}, candidates []struct {
	Content struct {
		Parts []struct {
			InlineData struct {
				MimeType string `json:"mimeType"`
				Data     string `json:"data"`
			} `json:"inlineData"`
			FileData struct {
				FileURI string `json:"fileUri"`
			} `json:"fileData"`
		} `json:"parts"`
	} `json:"content"`
}) []string {
	images := make([]string, 0, len(data)+len(candidates))
	for _, item := range data {
		if item.URL != "" {
			images = append(images, item.URL)
		} else if item.B64JSON != "" {
			images = append(images, "data:image/png;base64,"+item.B64JSON)
		}
	}
	for _, candidate := range candidates {
		for _, part := range candidate.Content.Parts {
			if part.InlineData.Data != "" {
				mime := stringValue(part.InlineData.MimeType, "image/png")
				images = append(images, "data:"+mime+";base64,"+part.InlineData.Data)
			} else if part.FileData.FileURI != "" {
				images = append(images, part.FileData.FileURI)
			}
		}
	}
	return images
}

// The worker interface is retained, but configured adapters never submit remote jobs.
func (p *imageProtocolTransport) Poll(context.Context, string) (providerPollResult, error) {
	return providerPollResult{}, fmt.Errorf("当前协议为同步生图，不支持远程任务轮询")
}

func providerErrorMessage(data []byte) string {
	var payload any
	if json.Unmarshal(data, &payload) == nil {
		if message := nestedProviderMessage(payload); message != "" {
			return message
		}
	}
	if snippet := responseSnippet(data); snippet != "" {
		return snippet
	}
	return "empty response body"
}

func nestedProviderMessage(value any) string {
	switch current := value.(type) {
	case string:
		return strings.TrimSpace(current)
	case map[string]any:
		for _, key := range []string{"message", "errorMessage", "error_message", "failureReason", "failure_reason", "reason", "detail", "error", "statusMessage"} {
			if message := nestedProviderMessage(current[key]); message != "" {
				return message
			}
		}
	}
	return ""
}

func responseSnippet(data []byte) string {
	text := strings.TrimSpace(string(data))
	if len(text) > 500 {
		return text[:500] + "…"
	}
	return text
}

func openAISize(ratio, resolution string) string {
	if resolution == "auto" {
		return "auto"
	}
	parts := strings.Split(ratio, ":")
	if len(parts) != 2 {
		return "1024x1024"
	}
	portrait := parts[0] == "2" || parts[0] == "3" || parts[0] == "9"
	if resolution == "1K" {
		if portrait {
			return "1024x1536"
		}
		if ratio == "1:1" {
			return "1024x1024"
		}
		return "1536x1024"
	}
	if resolution == "2K" {
		switch ratio {
		case "2:3":
			return "1360x2048"
		case "3:4":
			return "1536x2048"
		case "9:16":
			return "1152x2048"
		case "4:3":
			return "2048x1536"
		case "16:9":
			return "2048x1152"
		default:
			return "2048x2048"
		}
	}
	// Keep the largest exact aspect ratio on the 16-pixel grid within OpenAI's
	// 8,294,400-pixel and 3840-pixel edge limits, including non-widescreen 4K.
	switch ratio {
	case "2:3":
		return "2336x3504"
	case "3:4":
		return "2448x3264"
	case "9:16":
		return "2160x3840"
	case "4:3":
		return "3264x2448"
	case "16:9":
		return "3840x2160"
	default:
		return "2880x2880"
	}
}

// moduleHints 把模块标识翻译成自然语言生成指导，供模块化差异化生成使用。
var moduleHints = func() map[string]string {
	hints := map[string]string{}
	for key := range allowedModules["detail-page"] {
		hints[key] = generationDefaults["module.detail-page."+key]
	}
	for key := range allowedModules["product-main"] {
		hints[key] = generationDefaults["module.product-main."+key]
	}
	return hints
}()

// moduleLabel 取模块的中文名（moduleHints 的第一段），用于错误信息等面向用户的位置，
// 避免把内部 key（如 selling）直接暴露给用户。
func moduleLabel(key string) string {
	if label, _ := clothingModule(key); label != "" {
		return label
	}
	hint := strings.TrimSpace(moduleHints[strings.TrimSpace(key)])
	if hint == "" {
		return key
	}
	if index := strings.Index(hint, "，"); index >= 0 {
		return hint[:index]
	}
	return hint
}

// allowedModules 按任务类型限定 moduleCounts 可使用的模块 key。
var allowedModules = map[string]map[string]struct{}{
	"product-main": stringSet("hero", "white", "selling", "scene", "detail"),
	"detail-page":  stringSet("hero", "selling", "scene", "detail", "spec", "feedback", "package", "brand", "certificate", "install", "faq", "size", "material", "promotion"),
}

func promptForInput(input map[string]any) string {
	taskType := stringValue(input["taskType"], "")
	if taskType == "clothing-set" {
		return clothingPromptForInput(input)
	}
	mode := stringValue(input["mode"], "")
	if mode == "commerce" || (mode == "" && taskType != "") {
		switch taskType {
		case "product-main":
			return productMainPromptForInput(input)
		case "detail-page":
			return detailPagePromptForInput(input)
		case "product-retouch":
			return productRetouchPromptForInput(input)
		default:
			return commercePromptForInput(input)
		}
	}
	return generalPromptForInput(input)
}

// commerceTextPolicy 返回本次应使用的文字规则 key 与渲染后的内容。
// 产品精修和未指定语言都按“不新增文字”处理，只保留商品包装原有文字。
func commerceTextPolicy(input map[string]any) (string, string) {
	if stringValue(input["mode"], "") != "commerce" && stringValue(input["taskType"], "") == "" {
		return "", ""
	}
	languages := map[string]string{
		"zh-CN": "简体中文", "zh-TW": "繁体中文", "en": "英语", "ja": "日语", "ko": "韩语",
		"th": "泰语", "ms": "马来语", "id": "印尼语", "ru": "俄语",
	}
	language := stringValue(input["outputLanguage"], "")
	if language == "" || stringValue(input["taskType"], "") == "product-retouch" {
		language = "none"
	}
	if language == "none" {
		return "image.text.none", generationText(input, "image.text.none")
	}
	if name := languages[language]; name != "" {
		return "image.text.language", renderPrompt(generationText(input, "image.text.language"), map[string]string{"language": name})
	}
	return "", ""
}

func appendCommerceTextPolicy(parts *[]string, input map[string]any) {
	if _, text := commerceTextPolicy(input); text != "" {
		*parts = append(*parts, text)
	}
}

func stringValue(v any, fallback string) string {
	if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
		return s
	}
	return fallback
}

func intValue(v any, fallback int) int {
	switch n := v.(type) {
	case float64:
		if n > 0 {
			return int(n)
		}
	case int:
		if n > 0 {
			return n
		}
	}
	return fallback
}
