package studio

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/istudio/server/internal/domain"
)

type fakePromptClient struct {
	model      string
	lastText   string
	lastSystem string
	images     int
	maxTokens  int
	reply      string
	err        error
}

func (f *fakePromptClient) complete(_ context.Context, system string, userText string, images []promptImage, maxTokens int) (string, error) {
	f.lastSystem = system
	f.lastText = userText
	f.images = len(images)
	f.maxTokens = maxTokens
	if f.err != nil {
		return "", f.err
	}
	return f.reply, nil
}

func (f *fakePromptClient) modelName() string { return f.model }

func newPromptRequest(t *testing.T, token string, text string, imageCount int) *http.Request {
	t.Helper()
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	if text != "" {
		_ = writer.WriteField("target", "prompt")
		_ = writer.WriteField("text", text)
	}
	for index := 0; index < imageCount; index++ {
		part, err := writer.CreateFormFile("images", "shot.png")
		if err != nil {
			t.Fatalf("create form file: %v", err)
		}
		// 1x1 PNG
		_, _ = part.Write([]byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a})
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("close writer: %v", err)
	}
	request := httptest.NewRequest(http.MethodPost, "/v1/prompts/enhance", body)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	return request
}

func TestPromptEnhanceRequiresTextOrImage(t *testing.T) {
	client := &fakePromptClient{model: "deepseek-flash", reply: "改写结果"}
	s := &Service{secret: []byte("test-secret"), promptClient: client}
	token := s.testToken(domain.User{ID: "user-1", Username: "demo"})

	recorder := httptest.NewRecorder()
	s.promptEnhance(recorder, newPromptRequest(t, token, "", 0))
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 without text or image, got %d", recorder.Code)
	}

	longText := strings.Repeat("字", maxPromptTextRunes+1)
	recorder = httptest.NewRecorder()
	s.promptEnhance(recorder, newPromptRequest(t, token, longText, 0))
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for over-long text, got %d", recorder.Code)
	}
}

func TestPromptEnhanceAcceptsTextOrImage(t *testing.T) {
	client := &fakePromptClient{model: "deepseek-flash", reply: "  改写后的提示词  "}
	s := &Service{secret: []byte("test-secret"), promptClient: client}
	token := s.testToken(domain.User{ID: "user-1", Username: "demo"})

	recorder := httptest.NewRecorder()
	s.promptEnhance(recorder, newPromptRequest(t, token, "一支绿色保温杯", 0))
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200 for text only, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var payload struct {
		Text  string `json:"text"`
		Model string `json:"model"`
	}
	_ = json.Unmarshal(recorder.Body.Bytes(), &payload)
	if payload.Text != "改写后的提示词" || payload.Model != "deepseek-flash" {
		t.Fatalf("unexpected payload %#v", payload)
	}
	if client.images != 0 {
		t.Fatalf("expected no images, got %d", client.images)
	}

	// 只给图片、不给文字也要受理
	recorder = httptest.NewRecorder()
	s.promptEnhance(recorder, newPromptRequest(t, token, "", 1))
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200 for image only, got %d: %s", recorder.Code, recorder.Body.String())
	}
	if client.images != 1 {
		t.Fatalf("expected 1 image forwarded, got %d", client.images)
	}
	if !bytes.Contains([]byte(client.lastText), []byte("用户没有输入文字")) {
		t.Fatalf("expected image-only hint, got %q", client.lastText)
	}
}

func TestPromptEnhanceImageTaskFollowsUserGoal(t *testing.T) {
	for _, test := range []struct {
		name, text, want, unwanted string
	}{
		{"image and edit", "只把背景改成深蓝色，人物别动", "以用户文字中的创作或修改目标为准", "选择一至三项适合该图的具体改进"},
		{"image only", "", "选择一至三项适合该图的具体改进", "请根据上传的图片完成上面的任务"},
	} {
		t.Run(test.name, func(t *testing.T) {
			client := &fakePromptClient{reply: "针对参考图的优化指令"}
			s := &Service{secret: []byte("test-secret"), promptClient: client}
			token := s.testToken(domain.User{ID: "image-optimizer"})
			w := httptest.NewRecorder()
			s.promptEnhance(w, newPromptRequest(t, token, test.text, 1))
			if w.Code != http.StatusOK || client.images != 1 {
				t.Fatalf("image optimization failed: %d", w.Code)
			}
			if !strings.Contains(client.lastText, test.want) || strings.Contains(client.lastText, test.unwanted) {
				t.Fatal("image request received the wrong optimization task", client.lastText)
			}
			if test.text != "" && !strings.HasSuffix(client.lastText, test.text) {
				t.Fatal("user's edit goal was changed", client.lastText)
			}
		})
	}
}

func TestPromptEnhanceAuthAndConfig(t *testing.T) {
	s := &Service{secret: []byte("test-secret"), promptClient: &fakePromptClient{reply: "x"}}
	recorder := httptest.NewRecorder()
	s.promptEnhance(recorder, newPromptRequest(t, "", "文案", 0))
	if recorder.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", recorder.Code)
	}

	unconfigured := &Service{secret: []byte("test-secret")}
	token := unconfigured.testToken(domain.User{ID: "user-1", Username: "demo"})
	recorder = httptest.NewRecorder()
	unconfigured.promptEnhance(recorder, newPromptRequest(t, token, "文案", 0))
	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when deepseek is not configured, got %d", recorder.Code)
	}
}

func TestPromptEnhanceUpstreamFailure(t *testing.T) {
	client := &fakePromptClient{err: context.DeadlineExceeded}
	s := &Service{secret: []byte("test-secret"), promptClient: client}
	token := s.testToken(domain.User{ID: "user-1", Username: "demo"})

	recorder := httptest.NewRecorder()
	s.promptEnhance(recorder, newPromptRequest(t, token, "文案", 0))
	if recorder.Code != http.StatusGatewayTimeout {
		t.Fatalf("expected 504 on upstream timeout, got %d", recorder.Code)
	}
}

// newPromptRequestWithFields 组装带额外表单字段的 multipart 请求（同一 key 可重复）。
func newPromptRequestWithFields(t *testing.T, token, text string, imageCount int, fields [][2]string) *http.Request {
	t.Helper()
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	_ = writer.WriteField("target", "requirements")
	if text != "" {
		_ = writer.WriteField("text", text)
	}
	for _, field := range fields {
		_ = writer.WriteField(field[0], field[1])
	}
	for index := 0; index < imageCount; index++ {
		part, err := writer.CreateFormFile("images", "shot.png")
		if err != nil {
			t.Fatalf("create form file: %v", err)
		}
		_, _ = part.Write([]byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a})
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("close writer: %v", err)
	}
	request := httptest.NewRequest(http.MethodPost, "/v1/prompts/enhance", body)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	return request
}

// 回归：比例、分辨率不参与提示词生成；模块组合必须带给模型，否则详情页会拿到与自身无关的描述。
func TestBuildPromptUserTextDropsOutputSpecsAndKeepsModules(t *testing.T) {
	request := newPromptRequestWithFields(t, "token", "帮我写详情页", 0, [][2]string{
		{"taskType", "detail-page"},
		{"platform", "tmall"},
		{"moduleMode", "custom"},
		{"modules", "首屏主视觉×1"},
		{"modules", "核心卖点图×2"},
		{"moduleKeys", "hero×1"},
		{"moduleKeys", "selling×2"},
		{"aspectRatio", "3:4"},
		{"resolution", "4K"},
	})
	if err := request.ParseMultipartForm(maxPromptBodySize); err != nil {
		t.Fatalf("parse multipart: %v", err)
	}

	text := buildPromptUserText("requirements", "帮我写详情页", request)
	for _, unwanted := range []string{"画面比例", "分辨率", "3:4", "4K"} {
		if strings.Contains(text, unwanted) {
			t.Fatalf("输出规格 %q 不应出现在提示词上下文：%q", unwanted, text)
		}
	}
	for _, wanted := range []string{
		"电商详情页素材",
		"天猫",
		"自定义模块：首屏主视觉×1（商品完整清晰，用光线勾勒轮廓",
		"核心卖点图×2（突出一个已知特点",
		"仅使用已提供的商品信息",
	} {
		if !strings.Contains(text, wanted) {
			t.Fatalf("提示词上下文缺少 %q：%q", wanted, text)
		}
	}
}

// 前端只传可读模块名（老后端/降级）时也要能正常出上下文；未知 key 不加要点。
func TestBuildPromptUserTextModuleFallbacks(t *testing.T) {
	request := newPromptRequestWithFields(t, "token", "写详情页", 0, [][2]string{
		{"taskType", "detail-page"},
		{"moduleMode", "custom"},
		{"modules", "规格参数图"},
		{"modules", "自定义模块图×3"},
		{"moduleKeys", "unknown-key×3"},
		{"modules", "  "},
	})
	if err := request.ParseMultipartForm(maxPromptBodySize); err != nil {
		t.Fatalf("parse multipart: %v", err)
	}
	text := buildPromptUserText("requirements", "写详情页", request)
	for _, wanted := range []string{"规格参数图", "自定义模块图×3"} {
		if !strings.Contains(text, wanted) {
			t.Fatalf("提示词上下文缺少 %q：%q", wanted, text)
		}
	}
	if strings.Contains(text, "unknown-key") || strings.Contains(text, "  、") {
		t.Fatalf("空模块项与未知 key 不应进入上下文：%q", text)
	}
}

// 详情页的系统提示词必须带上「按模块逐个落实」和「信息型模块不编造参数」的约束。
func TestRequirementSystemPromptCoversModules(t *testing.T) {
	system := promptSystem("requirements", "detail-page")
	for _, wanted := range []string{"按模块逐个落实", "信息型模块", "同一套素材"} {
		if !strings.Contains(system, wanted) {
			t.Fatalf("系统提示词缺少 %q", wanted)
		}
	}
}

// 智能组合时也要让模型知道模块由 AI 自动搭配，而不是收到空上下文。
func TestBuildPromptUserTextSmartModuleMode(t *testing.T) {
	request := newPromptRequestWithFields(t, "token", "", 1, [][2]string{
		{"taskType", "detail-page"},
		{"moduleMode", "smart"},
	})
	if err := request.ParseMultipartForm(maxPromptBodySize); err != nil {
		t.Fatalf("parse multipart: %v", err)
	}
	text := buildPromptUserText("requirements", "", request)
	if !strings.Contains(text, "由 AI 依据商品与平台自动组合模块") {
		t.Fatalf("智能组合应说明模块来源：%q", text)
	}
}

// 回归：不同板块要拿到各自的表达重点，通用生图不带电商板块说明。
func TestPromptSystemGuidanceFollowsTaskType(t *testing.T) {
	detail := promptSystem("requirements", "detail-page")
	if !strings.Contains(detail, "电商详情页素材") || strings.Contains(detail, "本次任务是商品主图") {
		t.Fatalf("详情页应拿到详情页说明：%q", detail)
	}

	main := promptSystem("requirements", "product-main")
	if !strings.Contains(main, "本次任务是商品主图") || strings.Contains(main, "电商详情页素材，会按模块成套产出") {
		t.Fatalf("商品主图应拿到主图说明：%q", main)
	}

	general := promptSystem("prompt", "")
	if strings.Contains(general, "本次任务是") {
		t.Fatalf("通用生图不应带电商板块说明：%q", general)
	}
}

func TestPromptEnhanceLongDraftAndOutputBudget(t *testing.T) {
	client := &fakePromptClient{reply: "完整提示词"}
	s := &Service{secret: []byte("test-secret"), promptClient: client}
	token := s.testToken(domain.User{ID: "user-1", Username: "demo"})
	recorder := httptest.NewRecorder()
	text := strings.Repeat("字", 10000)
	s.promptEnhance(recorder, newPromptRequest(t, token, text, 0))
	if recorder.Code != http.StatusOK || !strings.Contains(client.lastText, text) {
		t.Fatalf("long editor draft rejected: %d", recorder.Code)
	}
	if client.maxTokens < 3000 {
		t.Fatalf("insufficient output budget: %d", client.maxTokens)
	}
}

func TestPromptEnhanceKeepsWorkbenchSpecsAndSelectedRetouchScope(t *testing.T) {
	client := &fakePromptClient{reply: "仅修复划痕，保留原图质感。"}
	s := &Service{secret: []byte("test-secret"), promptClient: client}
	token := s.testToken(domain.User{ID: "scope-user"})
	r := newPromptRequestWithFields(t, token, "只修复划痕", 0, [][2]string{{"taskType", "product-retouch"}, {"enhancements", "repair"}, {"aspectRatio", "9:16"}, {"resolution", "4K"}})
	w := httptest.NewRecorder()
	s.promptEnhance(w, r)
	if w.Code != 200 || !strings.Contains(client.lastSystem, "输出规格由工作台参数控制") || !strings.Contains(client.lastSystem, "没有选择的精修项不得追加") || !strings.Contains(client.lastSystem, "不把真实纹理当作瑕疵抹除") {
		t.Fatal("scope constraints missing", w.Code)
	}
	if strings.Contains(client.lastText, "9:16") || strings.Contains(client.lastText, "4K") || !strings.Contains(client.lastText, "修复划痕瑕疵") {
		t.Fatal("wrong context sent to optimizer", client.lastText)
	}
}

func TestPromptEnhanceProviderErrorsDoNotExposeSecrets(t *testing.T) {
	for _, test := range []struct {
		name   string
		err    error
		status int
		code   string
	}{
		{"busy", &promptUpstreamError{status: 429, message: "private-provider-detail"}, 429, "PROMPT_ENHANCE_BUSY"},
		{"auth", &promptUpstreamError{status: 401, message: "secret-key"}, 503, "PROMPT_AI_AUTH_FAILED"},
		{"config", &promptUpstreamError{status: 400, message: "private-provider-detail"}, 502, "PROMPT_AI_CONFIG_INVALID"},
		{"truncated", &promptUpstreamError{kind: "length"}, 502, "PROMPT_ENHANCE_TRUNCATED"},
		{"filtered", &promptUpstreamError{kind: "filter"}, 400, "PROMPT_ENHANCE_FILTERED"},
	} {
		t.Run(test.name, func(t *testing.T) {
			s := &Service{secret: []byte("test-secret"), promptClient: &fakePromptClient{err: test.err}}
			recorder := httptest.NewRecorder()
			s.promptEnhance(recorder, newPromptRequest(t, s.testToken(domain.User{ID: "user-1"}), "产品摄影", 0))
			body := recorder.Body.String()
			if recorder.Code != test.status || !strings.Contains(body, test.code) || strings.Contains(body, "secret-key") || strings.Contains(body, "private-provider-detail") {
				t.Fatalf("unsafe or incorrect error: %d %s", recorder.Code, body)
			}
		})
	}
}

func TestPromptEnhanceCreditsDeductionAndRefund(t *testing.T) {
	s, _, _ := operationTestServer(t)
	if _, err := s.ai.save("", testEndpointInput("prompt", "openai_chat")); err != nil {
		t.Fatal(err)
	}
	token := s.testToken(domain.User{ID: "enhance-member"})
	admin := s.testAdminToken(domain.User{ID: "operator"})
	client := &fakePromptClient{model: "deepseek-flash", reply: "优化后的提示词"}
	s.promptClient = client

	// Insufficient balance when default cost is 100 minor (1 credit)
	w := httptest.NewRecorder()
	s.promptEnhance(w, newPromptRequest(t, token, "一只橘猫", 0))
	if w.Code != http.StatusPaymentRequired || !strings.Contains(w.Body.String(), "INSUFFICIENT_CREDITS") {
		t.Fatalf("expected 402 insufficient credits, got %d %s", w.Code, w.Body.String())
	}
	if client.lastText != "" {
		t.Fatalf("upstream client should not be called when credits are insufficient")
	}

	// Fund enhance-member with 250 minor (2.5 credits)
	if _, err := s.db.Exec("UPDATE credit_accounts SET available=250 WHERE user_id='enhance-member'"); err != nil {
		t.Fatal(err)
	}

	// Successful prompt enhancement deducts 100 minor and logs credit_ledger
	w = httptest.NewRecorder()
	s.promptEnhance(w, newPromptRequest(t, token, "一只橘猫", 0))
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on funded enhance, got %d %s", w.Code, w.Body.String())
	}
	var payload struct {
		ChargedMinor   int64 `json:"chargedMinor"`
		AvailableMinor int64 `json:"availableMinor"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &payload)
	if payload.ChargedMinor != 100 || payload.AvailableMinor != 150 {
		t.Fatalf("unexpected charge payload: %+v", payload)
	}
	var available, held int64
	if err := s.db.QueryRow("SELECT available, held FROM credit_accounts WHERE user_id='enhance-member'").Scan(&available, &held); err != nil || available != 150 || held != 0 {
		t.Fatalf("unexpected balance after charge: available=%d held=%d err=%v", available, held, err)
	}

	// Upstream failure refunds automatically without touching held
	s.promptClient = &fakePromptClient{model: "deepseek-flash", err: context.DeadlineExceeded}
	w = httptest.NewRecorder()
	s.promptEnhance(w, newPromptRequest(t, token, "一只橘猫", 0))
	if w.Code != http.StatusGatewayTimeout {
		t.Fatalf("expected 504 on timeout, got %d", w.Code)
	}
	if err := s.db.QueryRow("SELECT available, held FROM credit_accounts WHERE user_id='enhance-member'").Scan(&available, &held); err != nil || available != 150 || held != 0 {
		t.Fatalf("expected full refund on upstream failure: available=%d held=%d err=%v", available, held, err)
	}

	// Empty upstream reply also refunds automatically
	s.promptClient = &fakePromptClient{model: "deepseek-flash", reply: "   "}
	w = httptest.NewRecorder()
	s.promptEnhance(w, newPromptRequest(t, token, "一只橘猫", 0))
	if w.Code != http.StatusBadGateway {
		t.Fatalf("expected 502 on empty reply, got %d", w.Code)
	}
	if err := s.db.QueryRow("SELECT available, held FROM credit_accounts WHERE user_id='enhance-member'").Scan(&available, &held); err != nil || available != 150 || held != 0 {
		t.Fatalf("expected full refund on empty reply: available=%d held=%d err=%v", available, held, err)
	}

	// Admin overview reflects net 100 minor charged today
	ov := operationRequest(s, http.MethodGet, "/v1/admin/overview", "", admin, s.router().ServeHTTP)
	if ov.Code != http.StatusOK || !strings.Contains(ov.Body.String(), `"todayCharged":100`) {
		t.Fatalf("expected todayCharged 100 in overview, got %d %s", ov.Code, ov.Body.String())
	}

	// Capabilities returns promptEnhanceCostMinor
	capW := operationRequest(s, http.MethodGet, "/v1/generation/capabilities", "", token, s.router().ServeHTTP)
	if capW.Code != http.StatusOK || !strings.Contains(capW.Body.String(), `"promptEnhanceCostMinor":100`) {
		t.Fatalf("expected promptEnhanceCostMinor 100 in capabilities, got %d %s", capW.Code, capW.Body.String())
	}

	// Admin can set promptEnhanceCostMinor to 0 (free)
	putW := operationRequest(s, http.MethodPut, "/v1/admin/settings", `{"promptEnhanceCostMinor":0}`, admin, s.router().ServeHTTP)
	if putW.Code != http.StatusOK {
		t.Fatalf("failed to update promptEnhanceCostMinor: %d %s", putW.Code, putW.Body.String())
	}
	s.promptClient = &fakePromptClient{model: "deepseek-flash", reply: "免费改写"}
	w = httptest.NewRecorder()
	s.promptEnhance(w, newPromptRequest(t, token, "一只橘猫", 0))
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 when cost is 0, got %d %s", w.Code, w.Body.String())
	}
	if err := s.db.QueryRow("SELECT available FROM credit_accounts WHERE user_id='enhance-member'").Scan(&available); err != nil || available != 150 {
		t.Fatalf("expected no deduction when cost=0, got %d %v", available, err)
	}
}
