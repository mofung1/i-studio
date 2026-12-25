package studio

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/istudio/server/internal/domain"
	"github.com/istudio/server/internal/idgen"
	"github.com/istudio/server/internal/repository"
)

const fallbackActionDirective = `

如果当前通道未启用工具调用，请在回复末尾紧跟一行机器指令块（用户不可见）：
<<<ACTION{"action":"generate_image","prompt":"完整中文或视觉提示词","aspect_ratio":"3:4","resolution":"1K","count":1,"inherit_previous_image":true,"reference_asset_ids":[],"suggestions":["建议1","建议2","建议3"]}>>>
若不需要生图仅给建议，则使用：
<<<ACTION{"action":"suggest_followups","suggestions":["建议1","建议2","建议3"]}>>>`

type chatSettingsPayload struct {
	EndpointID   string `json:"endpointId,omitempty"`
	Model        string `json:"model,omitempty"`
	AspectRatio  string `json:"aspectRatio,omitempty"`
	Resolution   string `json:"resolution,omitempty"`
	Count        int    `json:"count,omitempty"`
	Style        string `json:"style,omitempty"`
	AgentEnabled *bool  `json:"agentEnabled,omitempty"`
}

func (s *Service) chatSessions(w http.ResponseWriter, r *http.Request) {
	uid, ok := s.authenticatedUserID(r)
	if !ok {
		s.error(w, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	if s.db == nil {
		s.error(w, http.StatusServiceUnavailable, "DATABASE_REQUIRED", "对话生图需要连接 PostgreSQL 数据库")
		return
	}
	switch r.Method {
	case http.MethodGet:
		limit := clampInt(parseQueryInt(r.URL.Query().Get("limit"), 40), 1, 100)
		sessions, err := repository.ListChatSessions(s.db, uid, limit)
		if err != nil {
			s.error(w, http.StatusInternalServerError, "CHAT_STORAGE_ERROR", "对话列表读取失败")
			return
		}
		s.json(w, http.StatusOK, map[string]any{"sessions": sessions})
	case http.MethodPost:
		var input struct {
			Title     string         `json:"title"`
			ProjectID string         `json:"projectId"`
			Settings  map[string]any `json:"settings"`
		}
		if r.ContentLength != 0 && !decode(r, &input) {
			s.error(w, http.StatusBadRequest, "CHAT_INPUT_INVALID", "请求参数格式不正确")
			return
		}
		projectID := strings.TrimSpace(input.ProjectID)
		if projectID != "" && !s.userOwnsProject(uid, projectID) {
			s.error(w, http.StatusBadRequest, "CHAT_PROJECT_INVALID", "所属项目不存在")
			return
		}
		session, err := repository.CreateChatSession(s.db, repository.ChatSession{
			ID:        idgen.New(),
			UserID:    uid,
			Title:     truncateRunes(strings.TrimSpace(input.Title), 60),
			ProjectID: projectID,
			Settings:  input.Settings,
		})
		if err != nil {
			s.error(w, http.StatusInternalServerError, "CHAT_STORAGE_ERROR", "创建对话失败")
			return
		}
		s.json(w, http.StatusCreated, map[string]any{"session": session})
	default:
		s.error(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "不支持的请求方法")
	}
}

func (s *Service) chatSessionByID(w http.ResponseWriter, r *http.Request, id, action string) {
	uid, ok := s.authenticatedUserID(r)
	if !ok {
		s.error(w, http.StatusUnauthorized, "AUTH_REQUIRED", "请先登录")
		return
	}
	if s.db == nil {
		s.error(w, http.StatusServiceUnavailable, "DATABASE_REQUIRED", "对话生图需要连接 PostgreSQL 数据库")
		return
	}
	id = strings.TrimSpace(id)
	if id == "" {
		s.error(w, http.StatusNotFound, "CHAT_SESSION_NOT_FOUND", "对话不存在")
		return
	}
	if action == "messages" {
		if r.Method != http.MethodPost {
			s.error(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "不支持的请求方法")
			return
		}
		s.streamChatMessage(w, r, uid, id)
		return
	}

	switch r.Method {
	case http.MethodGet:
		session, found, err := repository.GetChatSession(s.db, id, uid)
		if err != nil {
			s.error(w, http.StatusInternalServerError, "CHAT_STORAGE_ERROR", "对话读取失败")
			return
		}
		if !found {
			s.error(w, http.StatusNotFound, "CHAT_SESSION_NOT_FOUND", "对话不存在")
			return
		}
		messages, err := repository.ListChatMessages(s.db, id, uid)
		if err != nil {
			s.error(w, http.StatusInternalServerError, "CHAT_STORAGE_ERROR", "消息记录读取失败")
			return
		}
		for i := range messages {
			if messages[i].Task != nil {
				s.attachBilling(messages[i].Task)
			}
		}
		s.json(w, http.StatusOK, map[string]any{"session": session, "messages": messages})
	case http.MethodPatch:
		var input struct {
			Title    *string        `json:"title"`
			Settings map[string]any `json:"settings"`
		}
		if !decode(r, &input) {
			s.error(w, http.StatusBadRequest, "CHAT_INPUT_INVALID", "请求参数格式不正确")
			return
		}
		if input.Title != nil {
			trimmed := truncateRunes(strings.TrimSpace(*input.Title), 60)
			input.Title = &trimmed
		}
		session, found, err := repository.UpdateChatSession(s.db, id, uid, input.Title, input.Settings)
		if err != nil {
			s.error(w, http.StatusInternalServerError, "CHAT_STORAGE_ERROR", "对话更新失败")
			return
		}
		if !found {
			s.error(w, http.StatusNotFound, "CHAT_SESSION_NOT_FOUND", "对话不存在")
			return
		}
		s.json(w, http.StatusOK, map[string]any{"session": session})
	case http.MethodDelete:
		deleted, err := repository.DeleteChatSession(s.db, id, uid)
		if err != nil {
			s.error(w, http.StatusInternalServerError, "CHAT_STORAGE_ERROR", "删除对话失败")
			return
		}
		if !deleted {
			s.error(w, http.StatusNotFound, "CHAT_SESSION_NOT_FOUND", "对话不存在")
			return
		}
		s.json(w, http.StatusOK, map[string]any{"deleted": id})
	default:
		s.error(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "不支持的请求方法")
	}
}

func (s *Service) streamChatMessage(w http.ResponseWriter, r *http.Request, uid, sessionID string) {
	session, found, err := repository.GetChatSession(s.db, sessionID, uid)
	if err != nil {
		s.error(w, http.StatusInternalServerError, "CHAT_STORAGE_ERROR", "对话读取失败")
		return
	}
	if !found {
		s.error(w, http.StatusNotFound, "CHAT_SESSION_NOT_FOUND", "对话不存在")
		return
	}

	var input struct {
		Content           string         `json:"content"`
		ReferenceAssetIDs []string       `json:"referenceAssetIds"`
		AgentEnabled      *bool          `json:"agentEnabled"`
		Settings          map[string]any `json:"settings"`
		ExpectedUnitPrice *int64         `json:"expectedUnitPrice"`
		RequestKey        string         `json:"requestKey"`
	}
	if !decode(r, &input) {
		s.error(w, http.StatusBadRequest, "CHAT_INPUT_INVALID", "请求内容无法解析")
		return
	}
	content := strings.TrimSpace(input.Content)
	if content == "" && len(input.ReferenceAssetIDs) == 0 {
		s.error(w, http.StatusBadRequest, "CHAT_INPUT_EMPTY", "请输入画面描述或添加参考图片")
		return
	}
	if utf8.RuneCountInString(content) > maxPromptTextRunes {
		s.error(w, http.StatusBadRequest, "CHAT_INPUT_TOO_LONG", "输入内容超过 10000 字，请精简后再试")
		return
	}
	if len(input.ReferenceAssetIDs) > 6 {
		s.error(w, http.StatusBadRequest, "CHAT_REFERENCES_LIMIT", "单轮最多附带 6 张参考图片")
		return
	}

	refs, err := s.resolveOwnedChatRefs(uid, input.ReferenceAssetIDs)
	if err != nil {
		s.error(w, http.StatusBadRequest, "CHAT_ASSET_INVALID", err.Error())
		return
	}

	agentEnabled := true
	if input.AgentEnabled != nil {
		agentEnabled = *input.AgentEnabled
	}

	var agentEndpoint endpointConfig
	var agentAPIKey string
	if agentEnabled {
		if s.ai == nil {
			s.error(w, http.StatusServiceUnavailable, "AGENT_UNAVAILABLE", "请先在后台配置文本 AI 服务，或关闭「生图 Agent」直接生图")
			return
		}
		agentEndpoint, err = s.ai.resolveAgentEndpoint()
		if err != nil {
			s.error(w, http.StatusServiceUnavailable, "AGENT_UNAVAILABLE", "请先在后台配置并启用文本 AI 服务，或关闭「生图 Agent」直接生图")
			return
		}
		agentAPIKey, err = s.ai.decrypt(agentEndpoint)
		if err != nil {
			s.error(w, http.StatusServiceUnavailable, "AGENT_UNAVAILABLE", "文本 AI 服务密钥读取失败")
			return
		}
		if !s.requireAuxiliaryUser(w, r) {
			return
		}
	}

	priorMessages, err := repository.ListChatMessages(s.db, sessionID, uid)
	if err != nil {
		s.error(w, http.StatusInternalServerError, "CHAT_STORAGE_ERROR", "历史记录读取失败")
		return
	}

	mergedSettings := mergeChatSettings(session.Settings, input.Settings)
	mergedSettings["agentEnabled"] = agentEnabled

	userMsg, err := repository.InsertChatMessage(s.db, repository.ChatMessage{
		ID:              idgen.New(),
		SessionID:       sessionID,
		Role:            "user",
		Content:         content,
		ReferenceAssets: refs,
		AgentUsed:       agentEnabled,
		Status:          "completed",
	}, uid)
	if err != nil {
		s.error(w, http.StatusInternalServerError, "CHAT_STORAGE_ERROR", "保存消息失败")
		return
	}

	autoTitle := session.Title
	if autoTitle == "" {
		if content != "" {
			autoTitle = truncateRunes(content, 24)
		} else {
			autoTitle = "参考图创作"
		}
	}
	_ = repository.TouchChatSession(s.db, sessionID, uid, autoTitle, mergedSettings)
	if updated, ok, err := repository.GetChatSession(s.db, sessionID, uid); err == nil && ok {
		session = updated
	}

	assistantMsg, err := repository.InsertChatMessage(s.db, repository.ChatMessage{
		ID:        idgen.New(),
		SessionID: sessionID,
		Role:      "assistant",
		AgentUsed: agentEnabled,
		Status:    "streaming",
	}, uid)
	if err != nil {
		s.error(w, http.StatusInternalServerError, "CHAT_STORAGE_ERROR", "初始化助手消息失败")
		return
	}

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	flusher, _ := w.(http.Flusher)

	emit := func(event string, data any) {
		raw, _ := json.Marshal(data)
		_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, raw)
		if flusher != nil {
			flusher.Flush()
		}
	}

	emit("session", map[string]any{"session": session})
	emit("user_message", map[string]any{"message": userMsg})
	emit("assistant_start", map[string]any{"messageId": assistantMsg.ID})

	reqKey := strings.TrimSpace(input.RequestKey)
	if len(reqKey) < 8 || len(reqKey) > 100 {
		reqKey = "chat-" + assistantMsg.ID
	}

	if !agentEnabled {
		s.runDirectChatGeneration(r.Context(), uid, session, priorMessages, userMsg, assistantMsg, mergedSettings, input.ExpectedUnitPrice, reqKey, emit)
		return
	}

	s.runAgentChatTurn(r.Context(), uid, session, priorMessages, userMsg, assistantMsg, mergedSettings, input.ExpectedUnitPrice, reqKey, agentEndpoint, agentAPIKey, emit)
}

func (s *Service) runDirectChatGeneration(
	ctx context.Context,
	uid string,
	session repository.ChatSession,
	prior []repository.ChatMessage,
	userMsg, assistantMsg repository.ChatMessage,
	settings map[string]any,
	expectedPrice *int64,
	reqKey string,
	emit func(string, any),
) {
	promptText := userMsg.Content
	if promptText == "" {
		promptText = "根据参考图片生成高质量视觉作品"
	}
	refIDs := extractAssetIDs(userMsg.ReferenceAssets)
	reply := "已按当前参数提交生图任务。"
	emit("delta", map[string]any{"messageId": assistantMsg.ID, "text": reply})

	plan := map[string]any{
		"prompt":            promptText,
		"aspectRatio":       stringValue(settings["aspectRatio"], "3:4"),
		"resolution":        stringValue(settings["resolution"], "1K"),
		"count":             clampInt(intValue(settings["count"], 1), 1, 4),
		"style":             stringValue(settings["style"], "unspecified"),
		"referenceAssetIds": refIDs,
	}
	emit("tool_call", map[string]any{"messageId": assistantMsg.ID, "name": "generate_image", "status": "running", "arguments": plan})

	task, err := s.createAgentGenerationTask(ctx, uid, session.ProjectID, settings, plan, expectedPrice, reqKey)
	if err != nil {
		msg := err.Error()
		assistantMsg.Content = reply
		assistantMsg.Status = "error"
		assistantMsg.ErrorMessage = msg
		_ = repository.UpdateChatMessage(s.db, assistantMsg, uid)
		emit("error", map[string]any{"messageId": assistantMsg.ID, "code": "GENERATION_FAILED", "message": msg})
		emit("done", map[string]any{"messageId": assistantMsg.ID, "message": assistantMsg, "session": session})
		return
	}

	suggestions := defaultChatSuggestions(plan)
	assistantMsg.Content = reply
	assistantMsg.TaskID = task.ID
	assistantMsg.Task = &task
	assistantMsg.Plan = plan
	assistantMsg.Suggestions = suggestions
	assistantMsg.Status = "completed"
	_ = repository.UpdateChatMessage(s.db, assistantMsg, uid)

	emit("task", map[string]any{"messageId": assistantMsg.ID, "task": task})
	emit("suggestions", map[string]any{"messageId": assistantMsg.ID, "suggestions": suggestions})
	emit("done", map[string]any{"messageId": assistantMsg.ID, "message": assistantMsg, "session": session})
}

func (s *Service) runAgentChatTurn(
	ctx context.Context,
	uid string,
	session repository.ChatSession,
	prior []repository.ChatMessage,
	userMsg, assistantMsg repository.ChatMessage,
	settings map[string]any,
	expectedPrice *int64,
	reqKey string,
	agentEndpoint endpointConfig,
	agentAPIKey string,
	emit func(string, any),
) {
	modelCapabilities := s.activeChatModelCapabilities(settings)
	systemPrompt := s.resolveChatAgentSystemPrompt(settings, modelCapabilities)
	vision := agentEndpoint.Capabilities["vision"]

	messages, latestPrevAssets := s.buildAgentMessages(uid, systemPrompt, prior, userMsg, vision)

	client := s.openAIProtocolClient(agentEndpoint, agentAPIKey)
	client.disableThinking = true

	var textBuf strings.Builder
	streamResult, err := client.streamAgentChat(ctx, messages, agentToolDefinitions(), func(delta string) {
		textBuf.WriteString(delta)
		emit("delta", map[string]any{"messageId": assistantMsg.ID, "text": delta})
	})
	if err != nil && streamResult.ToolsUnsupported {
		// Retry seamlessly without tools if an upstream relay rejects tool calling.
		textBuf.Reset()
		fallbackMessages := append([]any{}, messages...)
		if sysMap, ok := fallbackMessages[0].(map[string]any); ok {
			fallbackMessages[0] = map[string]any{
				"role":    "system",
				"content": fmt.Sprint(sysMap["content"]) + fallbackActionDirective,
			}
		}
		streamResult, err = client.streamAgentChat(ctx, fallbackMessages, nil, func(delta string) {
			textBuf.WriteString(delta)
			emit("delta", map[string]any{"messageId": assistantMsg.ID, "text": delta})
		})
	}
	if err != nil {
		_, code, userErrMsg := textCompleteError(err)
		assistantMsg.Content = strings.TrimSpace(textBuf.String())
		assistantMsg.Status = "error"
		assistantMsg.ErrorMessage = userErrMsg
		_ = repository.UpdateChatMessage(s.db, assistantMsg, uid)
		emit("error", map[string]any{"messageId": assistantMsg.ID, "code": code, "message": userErrMsg})
		emit("done", map[string]any{"messageId": assistantMsg.ID, "message": assistantMsg, "session": session})
		return
	}

	actionName, actionArgs := resolveAgentAction(streamResult)
	suggestions := parseSuggestionSlice(actionArgs["suggestions"])

	if actionName == "generate_image" {
		if strings.TrimSpace(textBuf.String()) == "" {
			fallbackLead := stringValue(actionArgs["reply_prefix"], "已为你规划画面并开始生成。")
			textBuf.WriteString(fallbackLead)
			emit("delta", map[string]any{"messageId": assistantMsg.ID, "text": fallbackLead})
		}

		userRefs := extractAssetIDs(userMsg.ReferenceAssets)
		inheritPrev, hasInherit := actionArgs["inherit_previous_image"].(bool)
		if !hasInherit && len(userRefs) == 0 && len(latestPrevAssets) > 0 {
			inheritPrev = looksLikeEditFollowUp(userMsg.Content)
		}
		toolRefs := parseStringSlice(actionArgs["reference_asset_ids"])
		combinedRefs := mergeAgentReferences(userRefs, toolRefs, latestPrevAssets, inheritPrev)

		plan := map[string]any{
			"prompt":            firstNonEmpty(stringValue(actionArgs["prompt"], ""), userMsg.Content, "高质量创意视觉画面"),
			"aspectRatio":       stringValue(actionArgs["aspect_ratio"], stringValue(settings["aspectRatio"], "3:4")),
			"resolution":        stringValue(actionArgs["resolution"], stringValue(settings["resolution"], "1K")),
			"count":             clampInt(intValue(actionArgs["count"], intValue(settings["count"], 1)), 1, 4),
			"style":             stringValue(settings["style"], "unspecified"),
			"referenceAssetIds": combinedRefs,
			"inheritedPrevious": inheritPrev && len(latestPrevAssets) > 0,
		}
		emit("tool_call", map[string]any{"messageId": assistantMsg.ID, "name": "generate_image", "status": "running", "arguments": plan})

		task, taskErr := s.createAgentGenerationTask(ctx, uid, session.ProjectID, settings, plan, expectedPrice, reqKey)
		if taskErr != nil {
			errMsg := taskErr.Error()
			assistantMsg.Content = strings.TrimSpace(textBuf.String())
			assistantMsg.Plan = plan
			assistantMsg.Status = "error"
			assistantMsg.ErrorMessage = errMsg
			_ = repository.UpdateChatMessage(s.db, assistantMsg, uid)
			emit("error", map[string]any{"messageId": assistantMsg.ID, "code": "GENERATION_FAILED", "message": errMsg})
			emit("done", map[string]any{"messageId": assistantMsg.ID, "message": assistantMsg, "session": session})
			return
		}
		if len(suggestions) == 0 {
			suggestions = defaultChatSuggestions(plan)
		}
		assistantMsg.Content = strings.TrimSpace(textBuf.String())
		assistantMsg.TaskID = task.ID
		assistantMsg.Task = &task
		assistantMsg.Plan = plan
		assistantMsg.Suggestions = suggestions
		assistantMsg.Status = "completed"
		_ = repository.UpdateChatMessage(s.db, assistantMsg, uid)

		emit("task", map[string]any{"messageId": assistantMsg.ID, "task": task})
		emit("suggestions", map[string]any{"messageId": assistantMsg.ID, "suggestions": suggestions})
		emit("done", map[string]any{"messageId": assistantMsg.ID, "message": assistantMsg, "session": session})
		return
	}

	if len(suggestions) == 0 && len(latestPrevAssets) > 0 {
		suggestions = []string{"按当前建议重绘一版", "换成竖版 9:16 构图", "升至 2K 超清细节"}
	}
	assistantMsg.Content = strings.TrimSpace(textBuf.String())
	assistantMsg.Suggestions = suggestions
	assistantMsg.Status = "completed"
	_ = repository.UpdateChatMessage(s.db, assistantMsg, uid)

	if len(suggestions) > 0 {
		emit("suggestions", map[string]any{"messageId": assistantMsg.ID, "suggestions": suggestions})
	}
	emit("done", map[string]any{"messageId": assistantMsg.ID, "message": assistantMsg, "session": session})
}

func (s *Service) createAgentGenerationTask(
	ctx context.Context,
	uid, projectID string,
	settings, plan map[string]any,
	expectedPrice *int64,
	reqKey string,
) (domain.GenerationTask, error) {
	if s.provider == nil {
		return domain.GenerationTask{}, &operationError{http.StatusServiceUnavailable, "AI_PROVIDER_UNAVAILABLE", "AI 服务尚未配置，请联系管理员"}
	}

	endpointID := stringValue(settings["endpointId"], "")
	modelName := stringValue(settings["model"], "")
	aspectRatio := stringValue(plan["aspectRatio"], stringValue(settings["aspectRatio"], "3:4"))
	resolution := stringValue(plan["resolution"], stringValue(settings["resolution"], "1K"))
	count := clampInt(intValue(plan["count"], intValue(settings["count"], 1)), 1, 4)
	style := stringValue(plan["style"], stringValue(settings["style"], "unspecified"))
	refs := parseStringSlice(plan["referenceAssetIds"])

	var unitPrice int64
	if s.db != nil {
		tx, err := s.db.Begin()
		if err == nil {
			defer tx.Rollback()
			if m, mErr := resolveAvailableModel(tx, endpointID, modelName); mErr == nil {
				unitPrice = m.PriceMinor
				endpointID = m.ID
				modelName = m.Name
				if len(m.Capabilities.AspectRatios) > 0 && !slices.Contains(m.Capabilities.AspectRatios, aspectRatio) {
					aspectRatio = m.Capabilities.AspectRatios[0]
				}
				if len(m.Capabilities.Resolutions) > 0 && !slices.Contains(m.Capabilities.Resolutions, resolution) {
					resolution = m.Capabilities.Resolutions[0]
				}
				if !m.Capabilities.ReferenceImages {
					refs = nil
				}
			}
		}
	}
	if expectedPrice != nil && *expectedPrice >= 0 {
		unitPrice = *expectedPrice
	}

	anyRefs := make([]any, 0, len(refs))
	for _, r := range refs {
		if r != "" {
			anyRefs = append(anyRefs, r)
		}
	}
	taskInput := buildAgentTaskInput(
		stringValue(plan["prompt"], ""),
		style,
		aspectRatio,
		resolution,
		count,
		endpointID,
		modelName,
		anyRefs,
		projectID,
	)
	if err := validateGenerationInput(taskInput); err != nil {
		return domain.GenerationTask{}, &operationError{http.StatusBadRequest, "GENERATION_INPUT_INVALID", "生成参数不完整或格式不正确"}
	}
	return s.submitChargedTask(ctx, uid, reqKey, unitPrice, taskInput)
}

func buildAgentTaskInput(
	promptText, style, aspectRatio, resolution string,
	count int,
	endpointID, modelName string,
	refs []any,
	projectID string,
) map[string]any {
	if refs == nil {
		refs = []any{}
	}
	taskInput := map[string]any{
		"mode":              "general",
		"taskType":          "image_generation",
		"prompt":            promptText,
		"style":             style,
		"aspectRatio":       aspectRatio,
		"resolution":        resolution,
		"count":             float64(count),
		"referenceAssetIds": refs,
	}
	if endpointID != "" {
		taskInput["endpointId"] = endpointID
	}
	if modelName != "" {
		taskInput["model"] = modelName
	}
	if len(refs) > 0 {
		taskInput["referenceStrength"] = "high"
	}
	if projectID != "" {
		taskInput["projectId"] = projectID
	}
	return taskInput
}

func (s *Service) activeChatModelCapabilities(settings map[string]any) map[string]any {
	caps := map[string]any{
		"aspectRatio":     stringValue(settings["aspectRatio"], "3:4"),
		"resolution":      stringValue(settings["resolution"], "1K"),
		"count":           clampInt(intValue(settings["count"], 1), 1, 4),
		"referenceImages": true,
	}
	if s.db == nil {
		return caps
	}
	tx, err := s.db.Begin()
	if err != nil {
		return caps
	}
	defer tx.Rollback()
	if m, mErr := resolveAvailableModel(tx, stringValue(settings["endpointId"], ""), stringValue(settings["model"], "")); mErr == nil {
		caps["modelName"] = m.Name
		caps["aspectRatios"] = m.Capabilities.AspectRatios
		caps["resolutions"] = m.Capabilities.Resolutions
		caps["referenceImages"] = m.Capabilities.ReferenceImages
	}
	return caps
}

func (s *Service) resolveChatAgentSystemPrompt(settings, modelCaps map[string]any) string {
	base := chatImageAgentSystemPrompt
	if s.ai != nil {
		_ = s.ai.withConfig(false, func(state *aiConfiguration) error {
			for _, tpl := range state.Templates {
				if tpl.Key == "chat_image_agent" && tpl.Enabled && strings.TrimSpace(tpl.Content) != "" {
					base = tpl.Content
					break
				}
			}
			return nil
		})
	}
	rawCaps, _ := json.Marshal(modelCaps)
	styleLabel := stringValue(settings["style"], "unspecified")
	return fmt.Sprintf("%s\n\n当前默认参数与模型能力：%s，画风=%s。请优先沿用用户当前选择的比例/清晰度/张数，除非用户明确提出更改（例如要求横版/竖版/2K等）。", base, string(rawCaps), styleLabel)
}

func (s *Service) buildAgentMessages(
	uid, systemPrompt string,
	prior []repository.ChatMessage,
	current repository.ChatMessage,
	vision bool,
) ([]any, []string) {
	messages := []any{
		map[string]any{"role": "system", "content": systemPrompt},
	}

	const maxHistoryTurns = 10
	start := 0
	if len(prior) > maxHistoryTurns {
		start = len(prior) - maxHistoryTurns
	}

	latestPrevAssets := []string{}
	for _, msg := range prior {
		if msg.Task != nil && msg.Task.Status == "succeeded" && len(msg.Task.ResultImages) > 0 {
			ids := extractAssetIDsFromPaths(msg.Task.ResultImages)
			if len(ids) > 0 {
				latestPrevAssets = ids
			}
		} else if len(msg.ReferenceAssets) > 0 {
			ids := extractAssetIDs(msg.ReferenceAssets)
			if len(ids) > 0 && msg.Role == "user" {
				// Keep user-provided reference as fallback if no result exists yet.
				if len(latestPrevAssets) == 0 {
					latestPrevAssets = ids
				}
			}
		}
	}

	for _, msg := range prior[start:] {
		if msg.Role == "user" {
			text := msg.Content
			if len(msg.ReferenceAssets) > 0 {
				text = strings.TrimSpace(text + "\n[附带参考图: " + strings.Join(extractAssetIDs(msg.ReferenceAssets), ", ") + "]")
			}
			messages = append(messages, map[string]any{"role": "user", "content": text})
		} else {
			var sb strings.Builder
			sb.WriteString(msg.Content)
			if prompt, _ := msg.Plan["prompt"].(string); prompt != "" {
				sb.WriteString("\n[已执行生图提示词: " + prompt + "]")
			}
			if msg.Task != nil && len(msg.Task.ResultImages) > 0 {
				ids := extractAssetIDsFromPaths(msg.Task.ResultImages)
				if len(ids) > 0 {
					sb.WriteString("\n[本轮成片资产ID: " + strings.Join(ids, ", ") + "]")
				}
			}
			messages = append(messages, map[string]any{"role": "assistant", "content": strings.TrimSpace(sb.String())})
		}
	}

	curText := current.Content
	currentRefs := extractAssetIDs(current.ReferenceAssets)
	if len(currentRefs) > 0 {
		curText = strings.TrimSpace(curText + "\n[本轮附带参考图资产ID: " + strings.Join(currentRefs, ", ") + "]")
	}
	if len(latestPrevAssets) > 0 {
		curText = strings.TrimSpace(curText + "\n[上一轮可继承结果图资产ID: " + strings.Join(latestPrevAssets, ", ") + "]")
	}

	if !vision {
		messages = append(messages, map[string]any{"role": "user", "content": curText})
		return messages, latestPrevAssets
	}

	visionIDs := make([]string, 0, maxPromptImages)
	for _, id := range currentRefs {
		if len(visionIDs) < maxPromptImages && !slices.Contains(visionIDs, id) {
			visionIDs = append(visionIDs, id)
		}
	}
	for _, id := range latestPrevAssets {
		if len(visionIDs) < maxPromptImages && !slices.Contains(visionIDs, id) {
			visionIDs = append(visionIDs, id)
		}
	}
	images, err := s.loadTextReferenceImages(uid, visionIDs)
	if err != nil || len(images) == 0 {
		messages = append(messages, map[string]any{"role": "user", "content": curText})
		return messages, latestPrevAssets
	}

	parts := make([]map[string]any, 0, len(images)+1)
	parts = append(parts, map[string]any{"type": "text", "text": curText})
	for _, img := range images {
		parts = append(parts, map[string]any{
			"type": "image_url",
			"image_url": map[string]any{
				"url":    fmt.Sprintf("data:%s;base64,%s", img.Mime, img.Data),
				"detail": "high",
			},
		})
	}
	messages = append(messages, map[string]any{"role": "user", "content": parts})
	return messages, latestPrevAssets
}

func agentToolDefinitions() []map[string]any {
	return []map[string]any{
		{
			"type": "function",
			"function": map[string]any{
				"name":        "generate_image",
				"description": "当用户请求创作新图片、修改已有图片、更换风格/比例/清晰度时调用此工具发起生成任务。",
				"parameters": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"reply_prefix": map[string]any{
							"type":        "string",
							"description": "简短说明本次创作规划（1～2 句中文）",
						},
						"prompt": map[string]any{
							"type":        "string",
							"description": "传给生图模型的高质量完整画面或编辑指令描述",
						},
						"aspect_ratio": map[string]any{
							"type":        "string",
							"description": "目标画面比例，例如 1:1、3:4、16:9、9:16",
						},
						"resolution": map[string]any{
							"type":        "string",
							"description": "清晰度档位，例如 1K、2K、4K",
						},
						"count": map[string]any{
							"type":        "integer",
							"description": "出图张数，范围 1～4",
						},
						"inherit_previous_image": map[string]any{
							"type":        "boolean",
							"description": "是否为基于上一轮结果图/参考图的微调修改，若是则设为 true",
						},
						"reference_asset_ids": map[string]any{
							"type":  "array",
							"items": map[string]any{"type": "string"},
						},
						"suggestions": map[string]any{
							"type":        "array",
							"description": "2～4 条给用户的一键后续修改建议",
							"items":       map[string]any{"type": "string"},
						},
					},
					"required": []string{"prompt"},
				},
			},
		},
		{
			"type": "function",
			"function": map[string]any{
				"name":        "suggest_followups",
				"description": "当用户仅询问审图建议、构图意见或无需立刻生图时，调用此工具提供后续可执行建议。",
				"parameters": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"suggestions": map[string]any{
							"type":        "array",
							"description": "2～4 条下一步可选操作建议",
							"items":       map[string]any{"type": "string"},
						},
					},
					"required": []string{"suggestions"},
				},
			},
		},
	}
}

func resolveAgentAction(res agentStreamResult) (string, map[string]any) {
	for _, tc := range res.ToolCalls {
		if tc.Name == "generate_image" || tc.Name == "suggest_followups" {
			args := map[string]any{}
			if strings.TrimSpace(tc.Arguments) != "" {
				_ = json.Unmarshal([]byte(tc.Arguments), &args)
			}
			return tc.Name, args
		}
	}
	if res.FallbackAction != nil {
		if action, _ := res.FallbackAction["action"].(string); action == "generate_image" || action == "suggest_followups" {
			return action, res.FallbackAction
		}
	}
	return "", map[string]any{}
}

func (s *Service) resolveOwnedChatRefs(uid string, assetIDs []string) ([]repository.ChatReferenceAsset, error) {
	refs := make([]repository.ChatReferenceAsset, 0, len(assetIDs))
	seen := map[string]bool{}
	for _, rawID := range assetIDs {
		id := strings.TrimSpace(rawID)
		if id == "" || seen[id] {
			continue
		}
		var filename string
		if err := s.db.QueryRow("SELECT filename FROM assets WHERE id=$1 AND user_id=$2", id, uid).Scan(&filename); err != nil {
			return nil, fmt.Errorf("参考图片不存在或无权访问")
		}
		seen[id] = true
		refs = append(refs, repository.ChatReferenceAsset{
			AssetID:       id,
			ContentPath:   "/v1/assets/" + id + "/content",
			ThumbnailPath: "/v1/assets/" + id + "/thumbnail",
			Name:          filename,
		})
	}
	return refs, nil
}

func mergeChatSettings(base, override map[string]any) map[string]any {
	merged := map[string]any{}
	for k, v := range base {
		merged[k] = v
	}
	for k, v := range override {
		merged[k] = v
	}
	return merged
}

func mergeAgentReferences(userRefs, toolRefs, latestPrev []string, inheritPrev bool) []string {
	out := make([]string, 0, 6)
	add := func(id string) {
		id = strings.TrimSpace(id)
		if id == "" || len(out) >= 6 || slices.Contains(out, id) {
			return
		}
		out = append(out, id)
	}
	for _, id := range userRefs {
		add(id)
	}
	for _, id := range toolRefs {
		add(id)
	}
	if inheritPrev {
		for _, id := range latestPrev {
			add(id)
			break // Inherit primary previous output first so multi-output doesn't flood ref slots.
		}
	}
	return out
}

func extractAssetIDs(refs []repository.ChatReferenceAsset) []string {
	out := make([]string, 0, len(refs))
	for _, r := range refs {
		if r.AssetID != "" {
			out = append(out, r.AssetID)
		}
	}
	return out
}

func extractAssetIDsFromPaths(paths []string) []string {
	out := make([]string, 0, len(paths))
	for _, p := range paths {
		if strings.HasPrefix(p, "/v1/assets/") && strings.HasSuffix(p, "/content") {
			id := strings.TrimSuffix(strings.TrimPrefix(p, "/v1/assets/"), "/content")
			if id != "" && !strings.Contains(id, "/") {
				out = append(out, id)
			}
		}
	}
	return out
}

func looksLikeEditFollowUp(content string) bool {
	for _, kw := range []string{"改", "换", "调整", "加上", "去掉", "柔和", "超清", "放大", "竖版", "横版", "继续", "再", "上一张"} {
		if strings.Contains(content, kw) {
			return true
		}
	}
	return false
}

func parseSuggestionSlice(raw any) []string {
	items := parseStringSlice(raw)
	if len(items) > 4 {
		items = items[:4]
	}
	return items
}

func parseStringSlice(raw any) []string {
	list, ok := raw.([]any)
	if !ok {
		if typed, ok2 := raw.([]string); ok2 {
			return typed
		}
		return nil
	}
	out := make([]string, 0, len(list))
	for _, item := range list {
		if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
			out = append(out, strings.TrimSpace(s))
		}
	}
	return out
}

func defaultChatSuggestions(input map[string]any) []string {
	ratio := stringValue(input["aspectRatio"], "3:4")
	nextRatio := "9:16"
	if ratio == "9:16" || ratio == "3:4" {
		nextRatio = "16:9"
	}
	return []string{
		"帮我审图并给修改建议",
		"升至 2K 超清重绘",
		fmt.Sprintf("换成 %s 比例重画", nextRatio),
		"光线和细节再丰富一点",
	}
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

func truncateRunes(s string, max int) string {
	if max <= 0 {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max])
}
