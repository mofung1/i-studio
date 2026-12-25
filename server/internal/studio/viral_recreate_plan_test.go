package studio

import (
	"errors"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/istudio/server/internal/domain"
)

func TestViralRecreateExtractsDesensitizedStructureAndDifferentiatesStrength(t *testing.T) {
	planner := &fakeGroupPlanner{
		reply: `{
			"composition": "主体占位居中偏右占55%，俯角25度微斜",
			"background": "浅米灰微水泥台面配柔和远景建筑投影",
			"lighting": "右侧45度暖阳斜射，长投影明暗对比清晰",
			"palette": "暖琥珀金与米白中性色",
			"textLayout": "左上角大字主标留白区",
			"exclude": "参考图原玻璃香水瓶、原英文商标及促销角标"
		}`,
	}
	provider := &groupPlanCaptureProvider{}
	s := &Service{
		tasks:        map[string]domain.GenerationTask{},
		provider:     provider,
		promptClient: planner,
	}
	q := &taskQueue{server: s}

	// 1. style 模式：只借鉴色调与布光，不强制复刻构图与文字版式
	styleInput := map[string]any{
		"mode":             "commerce",
		"taskType":         "viral-recreate",
		"recreateStrength": "style",
		"outputLanguage":   "none",
		"count":            float64(2),
		"sourceImages": []map[string]string{
			{"role": "product", "mime": "image/png", "data": "prod"},
			{"role": "reference", "mime": "image/png", "data": "ref"},
		},
	}
	images, _, err := q.generateBatches("viral-style", styleInput)
	if err != nil || len(images) != 2 {
		t.Fatalf("style viral recreate failed: len=%d err=%v", len(images), err)
	}
	// Extraction happens once for all 2 generated shots, forwarding only the reference image (1 image)
	if planner.calls != 1 || planner.images != 1 {
		t.Fatalf("expected 1 extraction call with 1 reference image, got calls=%d images=%d", planner.calls, planner.images)
	}
	if _, leaked := styleInput["viralReferenceStructure"]; leaked {
		t.Fatal("viralReferenceStructure leaked into caller input")
	}
	stylePrompt := provider.prompts[0]
	for _, want := range []string{"爆款参考图视觉结构（已脱敏）", "借鉴色调暖琥珀金与米白中性色", "必须彻底移除参考图原有的参考图原玻璃香水瓶、原英文商标及促销角标"} {
		if !strings.Contains(stylePrompt, want) {
			t.Fatalf("style prompt missing %q: %s", want, stylePrompt)
		}
	}
	if strings.Contains(stylePrompt, "复刻构图") || strings.Contains(stylePrompt, "排版位置") {
		t.Fatalf("style mode should not enforce rigid layout or text placement: %s", stylePrompt)
	}

	// 2. high 模式 + 新增文字 + Gemini 预算控制
	highInput := map[string]any{
		"mode":             "commerce",
		"taskType":         "viral-recreate",
		"recreateStrength": "high",
		"outputLanguage":   "zh-CN",
		"protocol":         "gemini_native",
		"count":            float64(1),
		"sourceImages": []map[string]string{
			{"role": "product", "mime": "image/png", "data": "prod"},
			{"role": "reference", "mime": "image/png", "data": "ref"},
		},
	}
	provider.prompts = nil
	images, _, err = q.generateBatches("viral-high", highInput)
	if err != nil || len(images) != 1 {
		t.Fatalf("high viral recreate failed: len=%d err=%v", len(images), err)
	}
	highPrompt := provider.prompts[0]
	for _, want := range []string{"复刻构图主体占位居中偏右", "背景层次浅米灰微水泥台面", "排版位置左上角大字主标留白区"} {
		if !strings.Contains(highPrompt, want) {
			t.Fatalf("high prompt missing %q: %s", want, highPrompt)
		}
	}
	if got := utf8.RuneCountInString(highPrompt); got > geminiPromptBudgetRunes {
		t.Fatalf("viral high prompt exceeded Gemini budget: %d > %d", got, geminiPromptBudgetRunes)
	}
}

func TestViralRecreatePersistsStructureAcrossRecoveryAndDegradesWithoutVision(t *testing.T) {
	s, model, _ := operationTestServer(t)
	nonVision := testEndpointInput("prompt", "openai_chat")
	nonVision.Capabilities["vision"] = false
	ep, err := s.ai.save("", nonVision)
	if err != nil {
		t.Fatal(err)
	}
	planner := &fakeGroupPlanner{
		reply: `{"composition":"三分法左置主体","background":"纯净冷灰背景","lighting":"顶部柔光","palette":"银灰冷调","textLayout":"","exclude":"参考图原产品和字样"}`,
	}
	s.promptClient = planner
	input := operationInput(model, 1)
	input["mode"] = "commerce"
	input["taskType"] = "viral-recreate"
	input["sourceImages"] = []map[string]string{
		{"role": "product", "mime": "image/png", "data": "prod"},
		{"role": "reference", "mime": "image/png", "data": "ref"},
	}

	// Non-vision prompt endpoint must skip image extraction cleanly
	if got := s.resolveViralReferenceStructure(t.Context(), "", input); got != nil || planner.calls != 0 {
		t.Fatalf("expected non-vision prompt endpoint to skip extraction, got %+v calls=%d", got, planner.calls)
	}

	// Enable vision and verify DB persistence + recovery reuse
	nonVision.Capabilities["vision"] = true
	nonVision.UpdatedAt = &ep.UpdatedAt
	if _, err := s.ai.save(ep.ID, nonVision); err != nil {
		t.Fatal(err)
	}
	job, _, err := s.reserveGeneration(t.Context(), "member", "viral-persist", 125, input)
	if err != nil {
		t.Fatal(err)
	}
	first := s.resolveViralReferenceStructure(t.Context(), job.ID, input)
	if first == nil || planner.calls != 1 {
		t.Fatalf("expected extraction on first resolve, got %+v calls=%d", first, planner.calls)
	}
	second := s.resolveViralReferenceStructure(t.Context(), job.ID, input)
	if second == nil || planner.calls != 1 || second.Exclude != first.Exclude {
		t.Fatalf("expected DB reuse on recovery without extra LLM call: calls=%d second=%+v", planner.calls, second)
	}

	// Upstream error gracefully falls back without aborting image generation
	failingQueue := &taskQueue{
		server: &Service{
			tasks:        map[string]domain.GenerationTask{},
			provider:     &groupPlanCaptureProvider{},
			promptClient: &fakeGroupPlanner{err: errors.New("timeout")},
		},
	}
	imgs, _, err := failingQueue.generateBatches("viral-fallback", map[string]any{
		"mode": "commerce", "taskType": "viral-recreate", "count": float64(1),
		"sourceImages": []map[string]string{{"role": "reference", "mime": "image/png", "data": "ref"}},
	})
	if err != nil || len(imgs) != 1 {
		t.Fatalf("expected graceful fallback when extractor fails, got len=%d err=%v", len(imgs), err)
	}
}
