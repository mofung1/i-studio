package studio

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func signPayload(payload string, secret []byte) string {
	mac := hmac.New(sha256.New, secret)
	_, _ = mac.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (function roundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return function(request)
}

func TestImageProtocolGeminiSubmit(t *testing.T) {
	imageData := base64.StdEncoding.EncodeToString([]byte("image"))
	client := &http.Client{Timeout: time.Second, Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		if !strings.HasSuffix(request.URL.Path, ":generateContent") {
			t.Fatalf("unexpected path %s", request.URL.Path)
		}
		if request.Header.Get("x-goog-api-key") != "test-key" {
			t.Fatal("missing Gemini API key header")
		}
		var body map[string]any
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		generationConfig, ok := body["generationConfig"].(map[string]any)
		if !ok {
			t.Fatalf("missing generationConfig in %#v", body)
		}
		if _, exists := generationConfig["candidateCount"]; exists {
			t.Fatalf("Gemini image request must not set candidateCount: %#v", generationConfig)
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Status:     "200 OK",
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       io.NopCloser(strings.NewReader(`{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"` + imageData + `"}}]}}]}`)),
			Request:    request,
		}, nil
	})}

	provider := &imageProtocolTransport{baseURL: "https://provider.example", apiKey: "test-key", client: client, protocol: "gemini_native"}
	result, err := provider.Submit(context.Background(), map[string]any{
		"model": "gemini-3.1-flash-image", "prompt": "product photo", "count": 4,
		"sourceImages": []map[string]string{{"mime": "image/png", "data": imageData}},
	})
	if err != nil {
		t.Fatalf("Submit() error = %v", err)
	}
	if len(result.Images) != 1 || !strings.HasPrefix(result.Images[0], "data:image/png;base64,") {
		t.Fatalf("unexpected images %#v", result.Images)
	}
}

func TestWhiteBackgroundPromptUsesPlatformAndLanguage(t *testing.T) {
	prompt := promptForInput(map[string]any{
		"taskType": "product-main", "platform": "ebay", "outputLanguage": "none",
	})
	for _, expected := range []string{"商品", "商品主图", "eBay", "不新增营销文案", "包装文字", "Logo"} {
		if !strings.Contains(prompt, expected) {
			t.Fatalf("prompt %q missing %q", prompt, expected)
		}
	}
}

func TestPromptTranslatesEnhancements(t *testing.T) {
	prompt := promptForInput(map[string]any{
		"taskType":     "product-retouch",
		"enhancements": []any{"gloss", "repair", "background"},
	})
	for _, expected := range []string{"产品精修要求", "增强产品光泽与质感", "修复划痕与瑕疵", "净化背景"} {
		if !strings.Contains(prompt, expected) {
			t.Fatalf("prompt %q missing %q", prompt, expected)
		}
	}
	if strings.Contains(prompt, "gloss") || strings.Contains(prompt, "[") {
		t.Fatalf("prompt %q must not contain raw enhancement keys", prompt)
	}
}

func TestGeneralPromptUsesStyleAndReferenceStrength(t *testing.T) {
	input := map[string]any{"mode": "general", "prompt": "一只白色花瓶", "style": "handdrawn", "referenceStrength": "low", "sourceImages": []map[string]string{{"mime": "image/png", "data": "image"}}}
	prompt := promptForInput(input)
	if !strings.Contains(prompt, "手绘") || !strings.Contains(prompt, "轻度视觉启发") {
		t.Fatalf("general settings were ignored: %s", prompt)
	}
	input["referenceStrength"] = "high"
	if !strings.Contains(promptForInput(input), "尽量保持") {
		t.Fatal("high reference strength was ignored")
	}
	unspecified := promptForInput(map[string]any{"mode": "general", "taskType": "product-main", "prompt": "原始描述"})
	if !strings.HasPrefix(unspecified, "原始描述") || strings.Contains(unspecified, "创作风格：") {
		t.Fatalf("unspecified style injected a style instruction: %s", unspecified)
	}
}

func TestPromptIgnoresUnknownEnhancements(t *testing.T) {
	prompt := promptForInput(map[string]any{
		"taskType":     "product-retouch",
		"enhancements": []any{"gloss", "not-an-option"},
	})
	if !strings.Contains(prompt, "增强产品光泽与质感") {
		t.Fatalf("prompt %q missing known enhancement", prompt)
	}
	if strings.Contains(prompt, "not-an-option") {
		t.Fatalf("prompt %q must not contain unknown enhancement", prompt)
	}
}

func TestImageProtocolOpenAIGenerationSubmit(t *testing.T) {
	input := map[string]any{
		"mode": "general", "model": "gpt-image-2", "prompt": "product photo", "aspectRatio": "1:1", "resolution": "1K", "count": 4,
	}
	expectedPrompt := promptForInput(input)
	client := &http.Client{Timeout: time.Second, Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		if request.URL.Path != "/v1/images/generations" {
			t.Fatalf("unexpected path %s", request.URL.Path)
		}
		if request.Header.Get("Authorization") != "Bearer test-key" {
			t.Fatal("missing OpenAI-compatible authorization header")
		}
		if request.Header.Get("Content-Type") != "application/json" {
			t.Fatalf("unexpected content type %q", request.Header.Get("Content-Type"))
		}
		var body map[string]any
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		if body["model"] != "gpt-image-2" || body["prompt"] != expectedPrompt {
			t.Fatalf("unexpected request body %#v", body)
		}
		if body["size"] != "1024x1024" {
			t.Fatalf("unexpected size %#v", body["size"])
		}
		if body["n"] != float64(1) {
			t.Fatalf("OpenAI image request n = %#v, want 1", body["n"])
		}
		return jsonResponse(request, `{"data":[{"b64_json":"aW1hZ2U="}]}`), nil
	})}

	provider := &imageProtocolTransport{protocol: "openai_images", baseURL: "https://provider.example", apiKey: "test-key", client: client}
	result, err := provider.Submit(context.Background(), input)
	if err != nil {
		t.Fatalf("Submit() error = %v", err)
	}
	if result.ID != "" || result.Status != "success" || len(result.Images) != 1 {
		t.Fatalf("unexpected result %#v", result)
	}
}

func TestImageProtocolOpenAIEditSubmit(t *testing.T) {
	sourceData := []byte("source-image")
	secondSourceData := []byte("second-source-image")
	input := map[string]any{
		"mode": "general", "model": "gpt-image-2", "prompt": "edit product photo", "aspectRatio": "1:1", "resolution": "2K", "count": 4,
		"sourceImages": []map[string]string{
			{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(sourceData)},
			{"mime": "image/jpeg", "data": base64.StdEncoding.EncodeToString(secondSourceData)},
		},
	}
	expectedPrompt := promptForInput(input)
	client := &http.Client{Timeout: time.Second, Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		if request.URL.Path != "/v1/images/edits" {
			t.Fatalf("unexpected path %s", request.URL.Path)
		}
		if !strings.HasPrefix(request.Header.Get("Content-Type"), "multipart/form-data; boundary=") {
			t.Fatalf("unexpected content type %q", request.Header.Get("Content-Type"))
		}
		if err := request.ParseMultipartForm(1 << 20); err != nil {
			t.Fatalf("parse multipart request: %v", err)
		}
		for name, expected := range map[string]string{
			"model": "gpt-image-2", "prompt": expectedPrompt, "n": "1", "size": "2048x2048",
		} {
			if actual := request.FormValue(name); actual != expected {
				t.Fatalf("unexpected %s field %q", name, actual)
			}
		}
		files := request.MultipartForm.File["image[]"]
		if len(files) != 2 || files[0].Filename != "source-1.png" || files[1].Filename != "source-2.jpg" {
			t.Fatalf("unexpected image parts %#v", files)
		}
		if files[0].Header.Get("Content-Type") != "image/png" {
			t.Fatalf("unexpected image content type %q", files[0].Header.Get("Content-Type"))
		}
		file, err := files[0].Open()
		if err != nil {
			t.Fatalf("open multipart image: %v", err)
		}
		defer file.Close()
		data, err := io.ReadAll(file)
		if err != nil || string(data) != string(sourceData) {
			t.Fatalf("unexpected multipart image %q, %v", data, err)
		}
		return jsonResponse(request, `{"data":[{"url":"https://images.example/edit.png"}]}`), nil
	})}

	provider := &imageProtocolTransport{protocol: "openai_images", baseURL: "https://provider.example", apiKey: "test-key", client: client}
	result, err := provider.Submit(context.Background(), input)
	if err != nil {
		t.Fatalf("Submit() error = %v", err)
	}
	if result.ID != "" || result.Status != "success" || len(result.Images) != 1 {
		t.Fatalf("unexpected result %#v", result)
	}
}

func TestImageProtocolSubmitPreservesProviderError(t *testing.T) {
	client := &http.Client{Timeout: time.Second, Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusBadGateway,
			Status:     "502 Bad Gateway",
			Body:       io.NopCloser(strings.NewReader("upstream model unavailable")),
			Request:    request,
		}, nil
	})}
	provider := &imageProtocolTransport{protocol: "openai_images", baseURL: "https://provider.example", apiKey: "test-key", client: client}
	_, err := provider.Submit(context.Background(), map[string]any{"model": "gpt-image-2", "prompt": "product photo"})
	if err == nil || !strings.Contains(err.Error(), "upstream model unavailable") {
		t.Fatalf("unexpected error %v", err)
	}
}

func jsonResponse(request *http.Request, body string) *http.Response {
	return &http.Response{
		StatusCode: http.StatusOK,
		Status:     "200 OK",
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(body)),
		Request:    request,
	}
}

func TestReadGeneratedDataImage(t *testing.T) {
	imageBytes, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
	if err != nil {
		t.Fatal(err)
	}
	source := "data:image/png;base64," + base64.StdEncoding.EncodeToString(imageBytes)
	data, mime, err := readGeneratedImage(http.DefaultClient, source)
	if err != nil || len(data) == 0 || mime != "image/png" {
		t.Fatalf("readGeneratedImage() = %q, %q, %v", data, mime, err)
	}
}

func TestGeminiMaskConvertsAlphaToBinaryPNG(t *testing.T) {
	original := maskTestPNG(t, 4, 2, maskSolid(color.NRGBA{R: 255, A: 255}))
	mask := maskTestPNG(t, 4, 2, func(x, y int) color.NRGBA {
		if x < 2 {
			return color.NRGBA{} // selected: transparent
		}
		return color.NRGBA{R: 255, G: 255, B: 255, A: 255} // unselected: opaque white
	})
	client := &http.Client{Timeout: time.Second, Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		if !strings.HasSuffix(request.URL.Path, "/v1beta/models/gemini-nano-banana-3:generateContent") {
			t.Fatalf("unexpected path %s", request.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		contents := body["contents"].([]any)
		parts := contents[0].(map[string]any)["parts"].([]any)
		if len(parts) != 3 {
			t.Fatalf("expected text + base image + mask parts, got %d: %#v", len(parts), parts)
		}
		base := parts[1].(map[string]any)
		if base["imageMetadata"].(map[string]any)["referenceType"] != "BASE_IMAGE" {
			t.Fatalf("base image metadata missing: %#v", base)
		}
		maskPart := parts[2].(map[string]any)
		if maskPart["imageMetadata"].(map[string]any)["referenceType"] != "MASK" {
			t.Fatalf("mask metadata missing: %#v", maskPart)
		}
		inline := maskPart["inlineData"].(map[string]any)
		if inline["mimeType"] != "image/png" {
			t.Fatalf("mask MIME = %#v", inline["mimeType"])
		}
		encoded := inline["data"].(string)
		if encoded == base64.StdEncoding.EncodeToString(mask) {
			t.Fatal("Gemini mask must be converted, not forwarded verbatim")
		}
		converted, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil {
			t.Fatal(err)
		}
		decoded, err := png.Decode(bytes.NewReader(converted))
		if err != nil {
			t.Fatalf("converted mask is not PNG: %v", err)
		}
		if decoded.Bounds().Dx() != 4 || decoded.Bounds().Dy() != 2 {
			t.Fatalf("converted mask bounds = %v", decoded.Bounds())
		}
		for y := 0; y < 2; y++ {
			for x := 0; x < 4; x++ {
				r, g, b, a := decoded.At(x, y).RGBA()
				if a != 65535 {
					t.Fatalf("mask pixel (%d,%d) is not opaque: alpha=%d", x, y, a)
				}
				if x < 2 {
					if r != 65535 || g != 65535 || b != 65535 {
						t.Fatalf("selected pixel (%d,%d) = %d,%d,%d, want opaque white", x, y, r, g, b)
					}
				} else if r != 0 || g != 0 || b != 0 {
					t.Fatalf("unselected pixel (%d,%d) = %d,%d,%d, want opaque black", x, y, r, g, b)
				}
			}
		}
		return jsonResponse(request, `{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"aW1hZ2U="}}]}}]}`), nil
	})}
	p := &imageProtocolTransport{baseURL: "https://provider.example", apiKey: "test-key", model: "gemini-nano-banana-3", protocol: "gemini_native", client: client}
	_, err := p.Submit(context.Background(), map[string]any{
		"prompt":       "change selected area",
		"aspectRatio":  "1:1",
		"resolution":   "2K",
		"maskAssetId":  "mask",
		"sourceImages": []map[string]string{{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(original)}},
		"sourceMask":   map[string]string{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(mask)},
	})
	if err != nil {
		t.Fatalf("Submit() error = %v", err)
	}
}

func TestGeminiUpscaleRequestContract(t *testing.T) {
	source := maskTestPNG(t, 3, 2, maskSolid(color.NRGBA{R: 10, G: 20, B: 30, A: 255}))
	calls := 0
	client := &http.Client{Timeout: time.Second, Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		calls++
		var body map[string]any
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		contents := body["contents"].([]any)
		if len(contents) != 1 {
			t.Fatalf("unexpected contents %#v", contents)
		}
		parts := contents[0].(map[string]any)["parts"].([]any)
		if len(parts) != 1 {
			t.Fatalf("upscale must be image-only, got parts %#v", parts)
		}
		part := parts[0].(map[string]any)
		if _, isText := part["text"]; isText {
			t.Fatalf("upscale must not send prompt text: %#v", part)
		}
		if _, hasMeta := part["imageMetadata"]; hasMeta {
			t.Fatalf("upscale image must not carry mask metadata: %#v", part)
		}
		inline := part["inlineData"].(map[string]any)
		if inline["mimeType"] != "image/png" || inline["data"] != base64.StdEncoding.EncodeToString(source) {
			t.Fatalf("unexpected upscale input image %#v", inline)
		}
		generationConfig := body["generationConfig"].(map[string]any)
		modalities := generationConfig["responseModalities"].([]any)
		if len(modalities) != 1 || modalities[0] != "IMAGE" {
			t.Fatalf("unexpected responseModalities %#v", modalities)
		}
		imageConfig := generationConfig["imageConfig"].(map[string]any)
		if imageConfig["task"] != "UPSCALE" || imageConfig["imageSize"] != "4K" {
			t.Fatalf("unexpected imageConfig %#v", imageConfig)
		}
		if _, exists := imageConfig["aspectRatio"]; exists {
			t.Fatalf("upscale must not send aspectRatio: %#v", imageConfig)
		}
		if _, exists := imageConfig["background"]; exists {
			t.Fatalf("upscale must not send background: %#v", imageConfig)
		}
		if _, exists := generationConfig["candidateCount"]; exists {
			t.Fatalf("upscale must not send candidateCount: %#v", generationConfig)
		}
		return jsonResponse(request, `{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"aW1hZ2U="}}]}}]}`), nil
	})}
	p := &imageProtocolTransport{baseURL: "https://provider.example", apiKey: "test-key", model: "gemini-nano-banana-3", protocol: "gemini_native", client: client}
	input := map[string]any{
		"prompt":       "ignored prompt",
		"aspectRatio":  "16:9",
		"resolution":   "4K",
		"count":        1,
		"imageTask":    "upscale",
		"sourceImages": []map[string]string{{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(source)}},
	}
	if _, err := p.Submit(context.Background(), input); err != nil {
		t.Fatalf("Submit() error = %v", err)
	}
	if calls != 1 {
		t.Fatalf("expected 1 provider call, got %d", calls)
	}

	invalid := []map[string]any{
		{"imageTask": "upscale", "resolution": "4K"},
		{"imageTask": "upscale", "resolution": "4K", "sourceImages": []map[string]string{{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(source)}, {"mime": "image/png", "data": base64.StdEncoding.EncodeToString(source)}}},
		{"imageTask": "upscale", "resolution": "4K", "count": 2, "sourceImages": []map[string]string{{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(source)}}},
		{"imageTask": "upscale", "resolution": "4K", "background": "transparent", "sourceImages": []map[string]string{{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(source)}}},
		{"imageTask": "upscale", "resolution": "auto", "sourceImages": []map[string]string{{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(source)}}},
		{"imageTask": "upscale", "resolution": "4K", "maskAssetId": "mask", "sourceImages": []map[string]string{{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(source)}}},
	}
	for i, item := range invalid {
		if _, err := p.Submit(context.Background(), item); err == nil {
			t.Fatalf("invalid upscale request %d accepted", i)
		}
	}
	if calls != 1 {
		t.Fatalf("invalid upscale requests reached provider: calls=%d", calls)
	}
}

func TestGeminiBackgroundUppercaseEnum(t *testing.T) {
	for inputBackground, want := range map[string]string{"transparent": "TRANSPARENT", "opaque": "OPAQUE", "": "", "auto": ""} {
		client := &http.Client{Timeout: time.Second, Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			var body map[string]any
			if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
				t.Fatalf("decode request: %v", err)
			}
			imageConfig := body["generationConfig"].(map[string]any)["imageConfig"].(map[string]any)
			got, exists := imageConfig["background"]
			if want == "" {
				if exists {
					t.Fatalf("background %q unexpectedly sent: %#v", inputBackground, got)
				}
			} else if got != want {
				t.Fatalf("background %q sent as %#v, want %q", inputBackground, got, want)
			}
			return jsonResponse(request, `{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"aW1hZ2U="}}]}}]}`), nil
		})}
		p := &imageProtocolTransport{baseURL: "https://provider.example", apiKey: "test-key", model: "gemini-nano-banana-3", protocol: "gemini_native", client: client}
		input := map[string]any{"prompt": "photo", "aspectRatio": "1:1", "resolution": "2K"}
		if inputBackground != "" {
			input["background"] = inputBackground
		}
		if _, err := p.Submit(context.Background(), input); err != nil {
			t.Fatalf("Submit(%q) error = %v", inputBackground, err)
		}
	}
}

func TestOpenAIQualityAndBackgroundForwarding(t *testing.T) {
	client := &http.Client{Timeout: time.Second, Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		if request.URL.Path != "/v1/images/generations" {
			t.Fatalf("unexpected path %s", request.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		if body["quality"] != "high" {
			t.Fatalf("quality not forwarded: %#v", body)
		}
		if body["background"] != "opaque" {
			t.Fatalf("opaque background not forwarded: %#v", body)
		}
		if _, exists := body["output_format"]; exists {
			t.Fatalf("opaque background must not force output_format: %#v", body)
		}
		return jsonResponse(request, `{"data":[{"b64_json":"aW1hZ2U="}]}`), nil
	})}
	p := &imageProtocolTransport{baseURL: "https://provider.example", apiKey: "test-key", model: "gpt-image-2", protocol: "openai_images", client: client}
	if _, err := p.Submit(context.Background(), map[string]any{"prompt": "photo", "aspectRatio": "1:1", "resolution": "2K", "quality": "high", "background": "opaque"}); err != nil {
		t.Fatalf("Submit() error = %v", err)
	}

	transparentClient := &http.Client{Timeout: time.Second, Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		if request.URL.Path != "/v1/images/generations" {
			t.Fatalf("unexpected path %s", request.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		if body["background"] != "transparent" || body["output_format"] != "png" {
			t.Fatalf("transparent background not forwarded with png: %#v", body)
		}
		return jsonResponse(request, `{"data":[{"b64_json":"aW1hZ2U="}]}`), nil
	})}
	p.client = transparentClient
	if _, err := p.Submit(context.Background(), map[string]any{"prompt": "photo", "aspectRatio": "1:1", "resolution": "2K", "background": "transparent"}); err != nil {
		t.Fatalf("Submit() transparent error = %v", err)
	}
}
