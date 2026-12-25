package studio

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"time"
)

type viralReferenceStructure struct {
	Composition string `json:"composition"`
	Background  string `json:"background"`
	Lighting    string `json:"lighting"`
	Palette     string `json:"palette"`
	TextLayout  string `json:"textLayout"`
	Exclude     string `json:"exclude"`
}

const viralReferenceExtractSystemPrompt = `你是电商视觉结构分析师。请从上传的「爆款参考图」中提取可复用的视觉与摄影结构，并对原图商品、品牌、商标和具体文案做彻底脱敏。

严格遵守：
1. 只输出一个合法 JSON 对象，字段固定为：
   {"composition":"...","background":"...","lighting":"...","palette":"...","textLayout":"...","exclude":"..."}
   不要输出 Markdown 代码块、解释或多余文字。
2. 必须彻底脱敏：严禁写出参考图里的品牌名、商标名称、具体商品名或原宣传文案原文！只把原商品抽象描述为“主体占位区”。
3. 各字段要求（保持精炼）：
   - composition：主体占位位置、画面占比、机位高度与角度、前后景构图关系（<= 70 字）
   - background：背景材质、桌面/环境层次与虚化程度，不得带入原商品专属道具（<= 60 字）
   - lighting：主光方向、光质软硬、反光与投影质感（<= 50 字）
   - palette：主色调、辅助色与冷暖对比（<= 40 字）
   - textLayout：如有排字层级，仅说明文字区方位与主副关系；无文字则写空字符串（<= 45 字）
   - exclude：参考图中必须移除的原商品类别、原包装、原Logo或文案元素概括（<= 60 字）`

func (s *Service) resolveViralReferenceStructure(ctx context.Context, taskID string, input map[string]any) *viralReferenceStructure {
	if s == nil || stringValue(input["taskType"], "") != "viral-recreate" {
		return nil
	}
	refs := viralReferenceImages(input)
	if len(refs) == 0 {
		return nil
	}
	if s.db != nil && taskID != "" {
		if saved := s.loadSavedViralStructure(ctx, taskID); saved != nil {
			return saved
		}
	}
	if s.promptClient == nil || (s.ai != nil && !s.ai.hasAny("prompt")) {
		return nil
	}
	if s.ai != nil {
		endpoint, err := s.ai.resolve("prompt", "", "")
		if err != nil || !endpoint.Capabilities["vision"] {
			return nil
		}
	}
	extracted := s.extractViralReferenceStructure(ctx, refs, stringValue(input["recreateStrength"], "style"))
	if extracted == nil {
		return nil
	}
	if s.db != nil && taskID != "" {
		s.saveViralStructure(ctx, taskID, extracted)
	}
	return extracted
}

func viralReferenceImages(input map[string]any) []promptImage {
	var out []promptImage
	for _, img := range sourceImages(input) {
		if img["role"] != "reference" {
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

func (s *Service) loadSavedViralStructure(ctx context.Context, taskID string) *viralReferenceStructure {
	var raw []byte
	err := s.db.QueryRowContext(ctx, "SELECT commerce_plan FROM generation_charges WHERE task_id=$1", taskID).Scan(&raw)
	if err != nil && err != sql.ErrNoRows {
		return nil
	}
	if len(raw) == 0 {
		return nil
	}
	var structure viralReferenceStructure
	if json.Unmarshal(raw, &structure) != nil {
		return nil
	}
	validated, ok := validateViralReferenceStructure(structure)
	if !ok {
		return nil
	}
	return &validated
}

func (s *Service) saveViralStructure(ctx context.Context, taskID string, structure *viralReferenceStructure) {
	if s.db == nil || taskID == "" || structure == nil {
		return
	}
	raw, err := json.Marshal(structure)
	if err != nil {
		return
	}
	saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	_, _ = s.db.ExecContext(saveCtx, "UPDATE generation_charges SET commerce_plan=$2::jsonb WHERE task_id=$1 AND commerce_plan IS NULL", taskID, raw)
}

func (s *Service) extractViralReferenceStructure(ctx context.Context, refs []promptImage, strength string) *viralReferenceStructure {
	planCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	modeLabel := "参考风格（侧重色调、氛围与布光）"
	if strength == "high" {
		modeLabel = "高度复刻（侧重机位构图、光影层次与版式位置）"
	}
	userText := "请分析这张爆款参考图的可复用视觉结构，用于" + modeLabel + "。务必彻底剔除原商品、品牌标识与具体文案字样。"
	raw, err := s.promptClient.complete(planCtx, viralReferenceExtractSystemPrompt, userText, refs, 1024)
	if err != nil {
		return nil
	}
	cleaned := extractJSONPayload(raw)
	if cleaned == "" {
		return nil
	}
	var parsed viralReferenceStructure
	if json.Unmarshal([]byte(cleaned), &parsed) != nil {
		return nil
	}
	validated, ok := validateViralReferenceStructure(parsed)
	if !ok {
		return nil
	}
	return &validated
}

func validateViralReferenceStructure(v viralReferenceStructure) (viralReferenceStructure, bool) {
	v = viralReferenceStructure{
		Composition: clampRunes(strings.TrimSpace(v.Composition), 90),
		Background:  clampRunes(strings.TrimSpace(v.Background), 80),
		Lighting:    clampRunes(strings.TrimSpace(v.Lighting), 70),
		Palette:     clampRunes(strings.TrimSpace(v.Palette), 60),
		TextLayout:  clampRunes(strings.TrimSpace(v.TextLayout), 60),
		Exclude:     clampRunes(strings.TrimSpace(v.Exclude), 80),
	}
	if v.Composition == "" && v.Background == "" && v.Lighting == "" && v.Palette == "" {
		return viralReferenceStructure{}, false
	}
	return v, true
}

func formatViralReferenceStructure(input map[string]any) string {
	v, ok := input["viralReferenceStructure"].(viralReferenceStructure)
	if !ok {
		return ""
	}
	strength := stringValue(input["recreateStrength"], "style")
	parts := []string{}
	if strength == "high" {
		if v.Composition != "" {
			parts = append(parts, "复刻构图"+v.Composition)
		}
		if v.Background != "" {
			parts = append(parts, "背景层次"+v.Background)
		}
		if v.Lighting != "" {
			parts = append(parts, "光线"+v.Lighting)
		}
		if v.Palette != "" {
			parts = append(parts, "色调"+v.Palette)
		}
		if v.TextLayout != "" && stringValue(input["outputLanguage"], "none") != "none" {
			parts = append(parts, "排版位置"+v.TextLayout)
		}
	} else {
		if v.Palette != "" {
			parts = append(parts, "借鉴色调"+v.Palette)
		}
		if v.Lighting != "" {
			parts = append(parts, "光线氛围"+v.Lighting)
		}
		if v.Background != "" {
			parts = append(parts, "背景质感参考"+v.Background)
		}
	}
	if v.Exclude != "" {
		parts = append(parts, "必须彻底移除参考图原有的"+v.Exclude+"，不得残留原品牌或文字")
	}
	if len(parts) == 0 {
		return ""
	}
	return "爆款参考图视觉结构（已脱敏）：" + strings.Join(parts, "；")
}
