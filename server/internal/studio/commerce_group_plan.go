package studio

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

type commerceStyleLock struct {
	Palette  string `json:"palette"`
	Surface  string `json:"surface"`
	Lighting string `json:"lighting"`
	Avoid    string `json:"avoid"`
}

type commerceShotPlan struct {
	Position int    `json:"position"`
	Module   string `json:"module"`
	Focus    string `json:"focus"`
	Layout   string `json:"layout"`
}

type commerceGroupPlan struct {
	StyleLock commerceStyleLock  `json:"styleLock"`
	Shots     []commerceShotPlan `json:"shots"`
}

type commercePlannedSlot struct {
	Position int
	Module   string
	Label    string
	Hint     string
}

const commerceGroupPlanSystemPrompt = `你是电商视觉统筹，请为一套多图生成的电商主图或详情页输出「整组视觉风格锁」和「逐张分镜规划」。

严格遵守：
1. 只输出一个合法 JSON 对象，结构固定为：
   {"styleLock":{"palette":"...","surface":"...","lighting":"...","avoid":"..."},"shots":[{"position":1,"module":"...","focus":"...","layout":"..."}]}
   不要输出 Markdown 代码块、解释或多余文字。
2. shots 必须与输入清单的张数、position 序号和 module 完全一致，不得增减、合并或调换顺序。
3. styleLock 用于保证整组图视觉统一：
   - palette：整组共用的主色调（<= 30 字）
   - surface：台面/背景材质（<= 40 字）
   - lighting：主光方向、色温与明暗质感（<= 45 字）
   - avoid：禁止漂移项，例如与商品调性冲突的背景或过度特效（<= 45 字）
4. 每张 shot 只服务当前这 1 张图片：
   - focus：写清本张核心拍摄焦点与单一转化表达（<= 90 字），不同张之间场景或角度必须有所区分，严禁把其他张的卖点塞进来。
   - layout：写清主体位置、留白分区与文字占位安排（<= 60 字）。若文字语言为 none，不得要求绘制文字；若为信息型模块或白底图，white 保持纯白底居中 80–85%，信息型模块保持主体偏置并留出干净负空间；若需要新增文字，限制 1 句短主标与 1 句副标放在留白区。
5. 事实红线：所有颜色、材质、功能、卖点只能来自用户文字或可见图片，严禁编造成分、功效、认证、参数数字、价格或假评价。`

func orderedCommerceShots(input map[string]any, modules []string, counts map[string]int) []commercePlannedSlot {
	taskType := stringValue(input["taskType"], "product-main")
	slots := make([]commercePlannedSlot, 0, len(modules))
	position := 1
	for _, module := range modules {
		count := counts[module]
		hint := configuredModuleHint(input, taskType, module)
		label := moduleLabel(module)
		for i := 0; i < count; i++ {
			slots = append(slots, commercePlannedSlot{
				Position: position,
				Module:   module,
				Label:    label,
				Hint:     hint,
			})
			position++
		}
	}
	return slots
}

func (s *Service) resolveCommerceGroupPlan(ctx context.Context, taskID string, input map[string]any, modules []string, counts map[string]int) *commerceGroupPlan {
	if s == nil {
		return nil
	}
	slots := orderedCommerceShots(input, modules, counts)
	if len(slots) < 2 {
		return nil
	}
	if s.db != nil && taskID != "" {
		if saved := s.loadSavedCommercePlan(ctx, taskID, slots); saved != nil {
			return saved
		}
	}
	if s.promptClient == nil || (s.ai != nil && !s.ai.hasAny("prompt")) {
		return nil
	}
	plan := s.generateCommerceGroupPlan(ctx, input, slots)
	if plan == nil {
		return nil
	}
	if s.db != nil && taskID != "" {
		s.saveCommercePlan(ctx, taskID, plan)
	}
	return plan
}

func (s *Service) loadSavedCommercePlan(ctx context.Context, taskID string, slots []commercePlannedSlot) *commerceGroupPlan {
	var raw []byte
	err := s.db.QueryRowContext(ctx, "SELECT commerce_plan FROM generation_charges WHERE task_id=$1", taskID).Scan(&raw)
	if err != nil && err != sql.ErrNoRows {
		return nil
	}
	if len(raw) == 0 {
		return nil
	}
	var plan commerceGroupPlan
	if json.Unmarshal(raw, &plan) != nil {
		return nil
	}
	validated, ok := validateCommerceGroupPlan(plan, slots)
	if !ok {
		return nil
	}
	return &validated
}

func (s *Service) saveCommercePlan(ctx context.Context, taskID string, plan *commerceGroupPlan) {
	if s.db == nil || taskID == "" || plan == nil {
		return
	}
	raw, err := json.Marshal(plan)
	if err != nil {
		return
	}
	saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	_, _ = s.db.ExecContext(saveCtx, "UPDATE generation_charges SET commerce_plan=$2::jsonb WHERE task_id=$1 AND commerce_plan IS NULL", taskID, raw)
}

func (s *Service) generateCommerceGroupPlan(ctx context.Context, input map[string]any, slots []commercePlannedSlot) *commerceGroupPlan {
	planCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()

	var brief strings.Builder
	taskType := stringValue(input["taskType"], "product-main")
	if label := promptTaskTypeLabels[taskType]; label != "" {
		brief.WriteString("任务类型：" + label + "\n")
	}
	if name := strings.TrimSpace(stringValue(input["productName"], "")); name != "" {
		brief.WriteString("商品名称：" + name + "\n")
	}
	if platform := strings.TrimSpace(stringValue(input["platform"], "")); platform != "" {
		if label := promptPlatformLabels[platform]; label != "" {
			brief.WriteString("目标平台：" + label + "\n")
		}
	}
	lang := strings.TrimSpace(stringValue(input["outputLanguage"], "none"))
	if label := promptLanguageLabels[lang]; label != "" {
		brief.WriteString("画面文字语言：" + label + "\n")
	}
	if req := strings.TrimSpace(commercePrimaryRequest(input, false)); req != "" {
		brief.WriteString("用户描述：" + clampRunes(req, 600) + "\n")
	}
	if scene := strings.TrimSpace(stringValue(input["sceneDescription"], "")); scene != "" {
		brief.WriteString("场景描述：" + clampRunes(scene, 200) + "\n")
	}
	if points := stringsFromArray(input["sellingPoints"]); len(points) > 0 {
		brief.WriteString("已确认卖点：" + clampRunes(strings.Join(points, "；"), 300) + "\n")
	}
	brief.WriteString("本次需要生成的图种顺序（共 " + fmt.Sprintf("%d", len(slots)) + " 张）：\n")
	for _, slot := range slots {
		brief.WriteString(fmt.Sprintf("%d. module=%s（%s）：%s\n", slot.Position, slot.Module, slot.Label, clampRunes(slot.Hint, 120)))
	}

	images := s.commercePlanImages(input)
	raw, err := s.promptClient.complete(planCtx, commerceGroupPlanSystemPrompt, brief.String(), images, 2048)
	if err != nil {
		return nil
	}
	var parsed commerceGroupPlan
	cleaned := extractJSONPayload(raw)
	if cleaned == "" || json.Unmarshal([]byte(cleaned), &parsed) != nil {
		return nil
	}
	validated, ok := validateCommerceGroupPlan(parsed, slots)
	if !ok {
		return nil
	}
	return &validated
}

func (s *Service) commercePlanImages(input map[string]any) []promptImage {
	if s.ai != nil {
		endpoint, err := s.ai.resolve("prompt", "", "")
		if err != nil || !endpoint.Capabilities["vision"] {
			return nil
		}
	}
	var out []promptImage
	for _, img := range sourceImages(input) {
		if img["role"] == "reference" || img["role"] == redoResultRole {
			continue
		}
		if img["data"] == "" || img["mime"] == "" {
			continue
		}
		out = append(out, promptImage{Mime: img["mime"], Data: img["data"], Detail: "low"})
		if len(out) >= 2 {
			break
		}
	}
	return out
}

func extractJSONPayload(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if strings.HasPrefix(trimmed, "```") {
		if idx := strings.Index(trimmed, "\n"); idx >= 0 {
			trimmed = trimmed[idx+1:]
		}
		trimmed = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(trimmed), "```"))
	}
	start := strings.Index(trimmed, "{")
	end := strings.LastIndex(trimmed, "}")
	if start < 0 || end <= start {
		return ""
	}
	return trimmed[start : end+1]
}

func validateCommerceGroupPlan(plan commerceGroupPlan, slots []commercePlannedSlot) (commerceGroupPlan, bool) {
	if len(plan.Shots) != len(slots) {
		return commerceGroupPlan{}, false
	}
	plan.StyleLock = commerceStyleLock{
		Palette:  clampRunes(strings.TrimSpace(plan.StyleLock.Palette), 40),
		Surface:  clampRunes(strings.TrimSpace(plan.StyleLock.Surface), 50),
		Lighting: clampRunes(strings.TrimSpace(plan.StyleLock.Lighting), 60),
		Avoid:    clampRunes(strings.TrimSpace(plan.StyleLock.Avoid), 60),
	}
	if plan.StyleLock.Palette == "" && plan.StyleLock.Surface == "" && plan.StyleLock.Lighting == "" {
		return commerceGroupPlan{}, false
	}
	normalized := make([]commerceShotPlan, len(slots))
	for i, slot := range slots {
		shot := plan.Shots[i]
		if shot.Module != "" && shot.Module != slot.Module {
			return commerceGroupPlan{}, false
		}
		focus := clampRunes(strings.TrimSpace(shot.Focus), 120)
		layout := clampRunes(strings.TrimSpace(shot.Layout), 80)
		if focus == "" && layout == "" {
			return commerceGroupPlan{}, false
		}
		normalized[i] = commerceShotPlan{
			Position: slot.Position,
			Module:   slot.Module,
			Focus:    focus,
			Layout:   layout,
		}
	}
	plan.Shots = normalized
	return plan, true
}

func clampRunes(text string, limit int) string {
	if limit <= 0 || text == "" {
		return ""
	}
	runes := []rune(text)
	if len(runes) <= limit {
		return text
	}
	return strings.TrimSpace(string(runes[:limit]))
}

func formatCommerceStyleLock(input map[string]any, module string) string {
	lock, ok := input["commerceStyleLock"].(commerceStyleLock)
	if !ok {
		return ""
	}
	if module == "white" {
		parts := []string{}
		if lock.Lighting != "" {
			parts = append(parts, "光线"+lock.Lighting)
		}
		if lock.Avoid != "" {
			parts = append(parts, "避免"+lock.Avoid)
		}
		if len(parts) == 0 {
			return ""
		}
		return "整组视觉锁（白底适配）：保持与整组一致的商品色准和" + strings.Join(parts, "，") + "；背景严格保持纯白，不带入场景台面"
	}
	parts := []string{}
	if lock.Palette != "" {
		parts = append(parts, "主色调"+lock.Palette)
	}
	if lock.Surface != "" && module != "detail" && module != "material" {
		parts = append(parts, "背景与台面"+lock.Surface)
	}
	if lock.Lighting != "" {
		parts = append(parts, "光线"+lock.Lighting)
	}
	if lock.Avoid != "" {
		parts = append(parts, "避免"+lock.Avoid)
	}
	if len(parts) == 0 {
		return ""
	}
	return "整组视觉风格锁：" + strings.Join(parts, "，")
}

func commerceShotDirective(input map[string]any) string {
	shot, ok := input["commerceShotPlan"].(commerceShotPlan)
	if !ok {
		return ""
	}
	parts := []string{}
	if shot.Focus != "" {
		parts = append(parts, "本张分镜重点："+shot.Focus)
	}
	if shot.Layout != "" {
		parts = append(parts, "构图与留白："+shot.Layout)
	}
	return strings.Join(parts, "；")
}
