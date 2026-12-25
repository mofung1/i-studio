package studio

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"sort"
	"strings"
)

const actionBlockStart = "<<<ACTION"
const actionBlockEnd = ">>>"

type agentToolCall struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

type agentStreamResult struct {
	Text             string
	ToolCalls        []agentToolCall
	FallbackAction   map[string]any
	ToolsUnsupported bool
}

// streamAgentChat sends a multi-turn OpenAI-compatible streaming request with optional tools.
// Text before any fallback <<<ACTION{...}>>> marker streams immediately via onDelta, while
// partial tool_calls arguments are assembled by index across SSE chunks.
func (c *openAICompatibleClient) streamAgentChat(
	ctx context.Context,
	messages []any,
	tools []map[string]any,
	onDelta func(string),
) (agentStreamResult, error) {
	body := map[string]any{
		"model":      c.model,
		"messages":   messages,
		"stream":     true,
		"max_tokens": 2048,
	}
	if len(tools) > 0 {
		body["tools"] = tools
		body["tool_choice"] = "auto"
	}
	if c.disableThinking && strings.HasPrefix(c.model, "deepseek-") {
		body["thinking"] = map[string]any{"type": "disabled"}
	}
	data, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, joinProtocolURL(c.baseURL, "chat/completions"), bytes.NewReader(data))
	if err != nil {
		return agentStreamResult{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("Authorization", "Bearer "+c.apiKey)

	req, observation := observeProviderRequest(req, "openai_compatible", "/chat/completions", c.model, c.channel, c.apiKey, c.client.Timeout, body)
	var result agentStreamResult
	var resultErr error
	defer func() {
		if observation != nil {
			if resultErr == nil {
				observation.body = map[string]any{"text": result.Text, "toolCalls": len(result.ToolCalls)}
			}
			observation.finish(ctx, resultErr)
		}
	}()

	resp, err := c.client.Do(req)
	if err != nil {
		observation.transportError(err)
		var timeout net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &timeout) && timeout.Timeout()) {
			resultErr = fmt.Errorf("prompt request timed out: %w", context.DeadlineExceeded)
			return result, resultErr
		}
		resultErr = fmt.Errorf("OpenAI Compatible request failed: %s", safeAIError(err, c.apiKey))
		return result, resultErr
	}
	defer resp.Body.Close()
	observation.received(resp)

	if resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 512<<10))
		observation.httpError(raw)
		msg := providerErrorMessage(raw)
		lower := strings.ToLower(msg)
		toolsUnsupported := len(tools) > 0 && resp.StatusCode == http.StatusBadRequest &&
			(strings.Contains(lower, "tool") || strings.Contains(lower, "function"))
		resultErr = &promptUpstreamError{
			status:  resp.StatusCode,
			message: fmt.Sprintf("OpenAI Compatible %s: %s", resp.Status, safeAIError(fmt.Errorf("%s", msg), c.apiKey)),
		}
		result.ToolsUnsupported = toolsUnsupported
		return result, resultErr
	}

	contentType := strings.ToLower(resp.Header.Get("Content-Type"))
	if !strings.Contains(contentType, "text/event-stream") && strings.Contains(contentType, "application/json") {
		raw, readErr := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
		if readErr != nil {
			observation.transportError(readErr)
			resultErr = readErr
			return result, resultErr
		}
		result, resultErr = parseNonStreamAgentResponse(raw, c.apiKey, onDelta)
		return result, resultErr
	}

	reader := bufio.NewReader(io.LimitReader(resp.Body, 4<<20))
	toolMap := map[int]*agentToolCall{}
	var fullRaw strings.Builder
	var visibleHold string
	inActionBlock := false

	emitChunk := func(chunk string) {
		if chunk == "" || inActionBlock {
			return
		}
		combined := visibleHold + chunk
		if idx := strings.Index(combined, actionBlockStart); idx >= 0 {
			if idx > 0 && onDelta != nil {
				onDelta(combined[:idx])
			}
			visibleHold = ""
			inActionBlock = true
			return
		}
		holdLen := trailingPrefixLength(combined, actionBlockStart)
		emitLen := len(combined) - holdLen
		if emitLen > 0 && onDelta != nil {
			onDelta(combined[:emitLen])
		}
		visibleHold = combined[emitLen:]
	}

	for {
		line, readErr := reader.ReadString('\n')
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "data:") {
			payloadStr := strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
			if payloadStr == "[DONE]" {
				break
			}
			if payloadStr != "" {
				var chunk struct {
					Error *struct {
						Message string `json:"message"`
					} `json:"error"`
					Choices []struct {
						FinishReason string `json:"finish_reason"`
						Delta        struct {
							Content   json.RawMessage `json:"content"`
							ToolCalls []struct {
								Index    int    `json:"index"`
								ID       string `json:"id"`
								Function struct {
									Name      string `json:"name"`
									Arguments string `json:"arguments"`
								} `json:"function"`
							} `json:"tool_calls"`
						} `json:"delta"`
					} `json:"choices"`
				}
				if json.Unmarshal([]byte(payloadStr), &chunk) == nil {
					if chunk.Error != nil && chunk.Error.Message != "" {
						resultErr = errors.New(safeAIError(errors.New(chunk.Error.Message), c.apiKey))
						return result, resultErr
					}
					for _, choice := range chunk.Choices {
						if choice.FinishReason == "content_filter" {
							observation.failure("provider_content_filtered", "第三方内容安全策略未通过")
							resultErr = &promptUpstreamError{kind: "filter", message: "模型未能处理当前内容"}
							return result, resultErr
						}
						textDelta := decodeDeltaContent(choice.Delta.Content)
						if textDelta != "" {
							fullRaw.WriteString(textDelta)
							emitChunk(textDelta)
						}
						for _, tc := range choice.Delta.ToolCalls {
							entry, exists := toolMap[tc.Index]
							if !exists {
								entry = &agentToolCall{}
								toolMap[tc.Index] = entry
							}
							if tc.ID != "" {
								entry.ID = tc.ID
							}
							if tc.Function.Name != "" {
								entry.Name += tc.Function.Name
							}
							if tc.Function.Arguments != "" {
								entry.Arguments += tc.Function.Arguments
							}
						}
					}
				}
			}
		}
		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				break
			}
			observation.transportError(readErr)
			resultErr = readErr
			return result, resultErr
		}
	}

	if !inActionBlock && visibleHold != "" && onDelta != nil {
		onDelta(visibleHold)
	}

	cleanText, fallback := splitActionBlock(fullRaw.String())
	result.Text = strings.TrimSpace(cleanText)
	result.FallbackAction = fallback
	if len(toolMap) > 0 {
		indices := make([]int, 0, len(toolMap))
		for idx := range toolMap {
			indices = append(indices, idx)
		}
		sort.Ints(indices)
		for _, idx := range indices {
			result.ToolCalls = append(result.ToolCalls, *toolMap[idx])
		}
	}
	return result, nil
}

func parseNonStreamAgentResponse(raw []byte, apiKey string, onDelta func(string)) (agentStreamResult, error) {
	var payload struct {
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
		Choices []struct {
			FinishReason string `json:"finish_reason"`
			Message      struct {
				Content   json.RawMessage `json:"content"`
				ToolCalls []struct {
					ID       string `json:"id"`
					Function struct {
						Name      string `json:"name"`
						Arguments string `json:"arguments"`
					} `json:"function"`
				} `json:"tool_calls"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return agentStreamResult{}, err
	}
	if payload.Error != nil && payload.Error.Message != "" {
		return agentStreamResult{}, errors.New(safeAIError(errors.New(payload.Error.Message), apiKey))
	}
	var result agentStreamResult
	if len(payload.Choices) == 0 {
		return result, errors.New("API 未返回内容")
	}
	choice := payload.Choices[0]
	if choice.FinishReason == "content_filter" {
		return result, &promptUpstreamError{kind: "filter", message: "模型未能处理当前内容"}
	}
	text := decodeDeltaContent(choice.Message.Content)
	cleanText, fallback := splitActionBlock(text)
	result.Text = strings.TrimSpace(cleanText)
	result.FallbackAction = fallback
	if result.Text != "" && onDelta != nil {
		onDelta(result.Text)
	}
	for _, tc := range choice.Message.ToolCalls {
		result.ToolCalls = append(result.ToolCalls, agentToolCall{
			ID:        tc.ID,
			Name:      tc.Function.Name,
			Arguments: tc.Function.Arguments,
		})
	}
	return result, nil
}

func decodeDeltaContent(raw json.RawMessage) string {
	if len(raw) == 0 || string(raw) == "null" {
		return ""
	}
	var text string
	if json.Unmarshal(raw, &text) == nil {
		return text
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &blocks) == nil {
		var sb strings.Builder
		for _, block := range blocks {
			if block.Type == "text" {
				sb.WriteString(block.Text)
			}
		}
		return sb.String()
	}
	return ""
}

func trailingPrefixLength(s, marker string) int {
	maxCheck := len(marker) - 1
	if len(s) < maxCheck {
		maxCheck = len(s)
	}
	for n := maxCheck; n > 0; n-- {
		if strings.HasSuffix(s, marker[:n]) {
			return n
		}
	}
	return 0
}

func splitActionBlock(raw string) (string, map[string]any) {
	idx := strings.Index(raw, actionBlockStart)
	if idx < 0 {
		return raw, nil
	}
	visible := raw[:idx]
	rest := strings.TrimSpace(raw[idx+len(actionBlockStart):])
	if end := strings.Index(rest, actionBlockEnd); end >= 0 {
		rest = rest[:end]
	}
	rest = strings.TrimSpace(rest)
	var parsed map[string]any
	if rest != "" {
		_ = json.Unmarshal([]byte(rest), &parsed)
	}
	return visible, parsed
}
