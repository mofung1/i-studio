package studio

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"unicode/utf8"

	"github.com/istudio/server/internal/domain"
)

type groupPlanCaptureProvider struct {
	mu      sync.Mutex
	prompts []string
	modules []string
}

func (p *groupPlanCaptureProvider) Submit(_ context.Context, input map[string]any) (providerTask, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.prompts = append(p.prompts, promptForInput(input))
	p.modules = append(p.modules, stringValue(input["generationModule"], ""))
	return providerTask{Images: []string{"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+lmfQAAAAASUVORK5CYII="}}, nil
}

func (p *groupPlanCaptureProvider) Poll(context.Context, string) (providerPollResult, error) {
	return providerPollResult{}, nil
}

type fakeGroupPlanner struct {
	calls  int
	last   string
	images int
	reply  string
	err    error
}

func (f *fakeGroupPlanner) complete(_ context.Context, _ string, user string, images []promptImage, _ int) (string, error) {
	f.calls++
	f.last = user
	f.images = len(images)
	if f.err != nil {
		return "", f.err
	}
	return f.reply, nil
}

func (f *fakeGroupPlanner) modelName() string { return "deepseek-flash" }

func TestCommerceGroupPlanInjectsStyleLockAndPerShotFocusWhileIsolatingWhite(t *testing.T) {
	planner := &fakeGroupPlanner{
		reply: "```json\n" + `{
			"styleLock": {
				"palette": "暖米白与哑光浅金",
				"surface": "浅灰微水泥台面配柔和投影",
				"lighting": "左上45度柔和窗光",
				"avoid": "高饱和霓虹、多余绿植"
			},
			"shots": [
				{"position": 1, "module": "hero", "focus": "45度仰拍完整保温杯轮廓与杯盖金属环", "layout": "主体居中占65%，四周干净留白"},
				{"position": 2, "module": "scene", "focus": "办公桌面使用场景，手边笔记本伴随饮水仪式感", "layout": "主体偏右占60%，左侧背景微虚化"},
				{"position": 3, "module": "white", "focus": "正面平视完整展示杯身与包装盒", "layout": "纯白底居中占85%，留安全边距"}
			]
		}` + "\n```",
	}
	provider := &groupPlanCaptureProvider{}
	s := &Service{
		tasks:        map[string]domain.GenerationTask{},
		provider:     provider,
		promptClient: planner,
	}
	q := &taskQueue{server: s}

	// Note sorted order of modules in moduleCounts: hero, scene, white
	input := map[string]any{
		"mode":         "commerce",
		"taskType":     "product-main",
		"productName":  "钛内胆保温杯",
		"requirements": "突出哑光杯身与商务通勤质感",
		"platform":     "tmall",
		"outputLanguage": "none",
		"moduleMode":   "custom",
		"moduleCounts": map[string]any{"hero": float64(1), "scene": float64(1), "white": float64(1)},
		"sourceImages": []map[string]string{{"role": "product", "mime": "image/png", "data": "iVBORw0KGgo="}},
	}
	images, modules, err := q.generateBatches("task-p1", input)
	if err != nil || len(images) != 3 {
		t.Fatalf("expected 3 generated images, got %d err=%v", len(images), err)
	}
	if planner.calls != 1 || planner.images != 1 {
		t.Fatalf("expected 1 planner call with 1 product image, got calls=%d images=%d", planner.calls, planner.images)
	}
	for _, leaked := range []string{"commerceStyleLock", "commerceShotPlan", "generationModule", "moduleHint"} {
		if _, exists := input[leaked]; exists {
			t.Fatalf("internal key %q leaked into caller input", leaked)
		}
	}

	// Verify hero received full styleLock + hero focus, not scene focus
	heroIdx, sceneIdx, whiteIdx := -1, -1, -1
	for i, m := range modules {
		switch m {
		case "hero":
			heroIdx = i
		case "scene":
			sceneIdx = i
		case "white":
			whiteIdx = i
		}
	}
	if heroIdx < 0 || sceneIdx < 0 || whiteIdx < 0 {
		t.Fatalf("missing module attribution: %v", modules)
	}
	if !strings.Contains(provider.prompts[heroIdx], "整组视觉风格锁：主色调暖米白与哑光浅金，背景与台面浅灰微水泥台面配柔和投影，光线左上45度柔和窗光") ||
		!strings.Contains(provider.prompts[heroIdx], "45度仰拍完整保温杯轮廓与杯盖金属环") ||
		strings.Contains(provider.prompts[heroIdx], "办公桌面使用场景") {
		t.Fatalf("hero prompt received wrong style lock or cross-shot leakage: %s", provider.prompts[heroIdx])
	}
	if !strings.Contains(provider.prompts[sceneIdx], "办公桌面使用场景") ||
		strings.Contains(provider.prompts[sceneIdx], "45度仰拍完整保温杯轮廓与杯盖金属环") {
		t.Fatalf("scene prompt received wrong shot focus: %s", provider.prompts[sceneIdx])
	}
	// White background shot must NEVER inherit warm surface textures
	if !strings.Contains(provider.prompts[whiteIdx], "整组视觉锁（白底适配）") ||
		strings.Contains(provider.prompts[whiteIdx], "浅灰微水泥台面配柔和投影") {
		t.Fatalf("white background shot polluted by scene surface lock: %s", provider.prompts[whiteIdx])
	}
}

func TestDetailPageGroupPlanFitsGeminiBudgetAndDegradesGracefully(t *testing.T) {
	// 1. Persisted DB plan is reused across recovery without re-calling LLM
	s, model, _ := operationTestServer(t)
	if _, err := s.ai.save("", testEndpointInput("prompt", "openai_chat")); err != nil {
		t.Fatal(err)
	}
	planner := &fakeGroupPlanner{
		reply: `{
			"styleLock": {"palette": "冷白与深灰", "surface": "哑光石材台面", "lighting": "均匀柔光", "avoid": "杂乱装饰"},
			"shots": [
				{"position": 1, "module": "hero", "focus": "首屏展示整机正侧轮廓与金属质感", "layout": "居中偏下留出上方标题区"},
				{"position": 2, "module": "material", "focus": "近距微距展示拉丝金属接缝工艺", "layout": "特写满幅突出表面纹理"}
			]
		}`,
	}
	s.promptClient = planner
	s.tasks = map[string]domain.GenerationTask{}
	input := operationInput(model, 2)
	input["mode"] = "commerce"
	input["taskType"] = "detail-page"
	input["moduleMode"] = "custom"
	input["moduleCounts"] = map[string]any{"hero": float64(1), "material": float64(1)}
	input["protocol"] = "gemini_native"
	job, _, err := s.reserveGeneration(t.Context(), "member", "p1-persist", 125, input)
	if err != nil {
		t.Fatal(err)
	}
	modules, _ := generationModuleOrder(input, map[string]int{"hero": 1, "material": 1})
	counts := map[string]int{"hero": 1, "material": 1}

	first := s.resolveCommerceGroupPlan(t.Context(), job.ID, input, modules, counts)
	if first == nil || planner.calls != 1 {
		t.Fatalf("expected persisted group plan on first resolve, got %+v calls=%d", first, planner.calls)
	}
	// Recovery must load from DB without hitting planner again
	second := s.resolveCommerceGroupPlan(t.Context(), job.ID, input, modules, counts)
	if second == nil || planner.calls != 1 || second.StyleLock != first.StyleLock {
		t.Fatalf("recovery did not reuse persisted commerce_plan: calls=%d second=%+v", planner.calls, second)
	}

	// Verify Gemini 1400 rune budget holds with shotPlan + styleLock injected
	for i, shot := range first.Shots {
		testInput := detailPlanInput(shot.Module, "amazon")
		testInput["protocol"] = "gemini_native"
		testInput["moduleCounts"] = map[string]any{"hero": float64(1), "material": float64(1)}
		testInput["moduleOrder"] = []any{"hero", "material"}
		testInput["commerceStyleLock"] = first.StyleLock
		testInput["commerceShotPlan"] = shot
		rendered := promptForInput(testInput)
		if got := utf8.RuneCountInString(rendered); got > geminiPromptBudgetRunes {
			t.Fatalf("slot %d (%s) exceeded gemini budget: %d > %d", i+1, shot.Module, got, geminiPromptBudgetRunes)
		}
		if !strings.Contains(rendered, shot.Focus) {
			t.Fatalf("slot %d (%s) dropped shot focus: %s", i+1, shot.Module, rendered)
		}
	}

	// 2. Graceful degradation when planner fails or returns invalid JSON
	failingQueue := &taskQueue{
		server: &Service{
			tasks:        map[string]domain.GenerationTask{},
			provider:     &groupPlanCaptureProvider{},
			promptClient: &fakeGroupPlanner{err: errors.New("upstream unavailable")},
		},
	}
	fallbackImages, _, err := failingQueue.generateBatches("fallback-task", map[string]any{
		"mode": "commerce", "taskType": "product-main", "moduleMode": "custom",
		"moduleCounts": map[string]any{"hero": float64(1), "detail": float64(1)},
	})
	if err != nil || len(fallbackImages) != 2 {
		t.Fatalf("expected generation to succeed on planner error, got len=%d err=%v", len(fallbackImages), err)
	}
}
