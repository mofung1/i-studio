package studio

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
)

func TestStreamAgentChatAssemblesTextAndToolCalls(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["stream"] != true {
			t.Fatalf("expected stream=true, got %v", body["stream"])
		}
		thinking, _ := body["thinking"].(map[string]any)
		if thinking["type"] != "disabled" {
			t.Fatalf("expected thinking disabled for deepseek-flash, got %v", body["thinking"])
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"已按\"}}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"16:9构图\"}}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"generate_\",\"arguments\":\"{\\\"prompt\\\":\\\"海\"}}]}}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"name\":\"image\",\"arguments\":\"边\\\",\\\"aspect_ratio\\\":\\\"16:9\\\"}\"}}]}}]}\n\n"))
		_, _ = w.Write([]byte("data: [DONE]\n\n"))
	}))
	defer srv.Close()

	client := &openAICompatibleClient{
		baseURL:         srv.URL + "/v1",
		apiKey:          "test-key",
		model:           "deepseek-flash",
		client:          srv.Client(),
		disableThinking: true,
	}
	var streamed strings.Builder
	res, err := client.streamAgentChat(context.Background(), []any{
		map[string]any{"role": "system", "content": "sys"},
		map[string]any{"role": "user", "content": "画海边"},
	}, agentToolDefinitions(), func(delta string) {
		streamed.WriteString(delta)
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if streamed.String() != "已按16:9构图" || res.Text != "已按16:9构图" {
		t.Fatalf("unexpected streamed text: %q / %q", streamed.String(), res.Text)
	}
	name, args := resolveAgentAction(res)
	if name != "generate_image" || args["prompt"] != "海边" || args["aspect_ratio"] != "16:9" {
		t.Fatalf("unexpected tool action: %s %#v", name, args)
	}
}

func TestStreamAgentChatHidesSplitFallbackActionBlock(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		n := calls.Add(1)
		if n == 1 && body["tools"] != nil {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"message":"tools parameter is not supported"}}`))
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"先看构图<<<ACT\"}}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"ION{\\\"action\\\":\\\"generate_image\\\",\\\"prompt\\\":\\\"森林木屋\\\"}\"}}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\">>>\"}}]}\n\n"))
		_, _ = w.Write([]byte("data: [DONE]\n\n"))
	}))
	defer srv.Close()

	client := &openAICompatibleClient{
		baseURL: srv.URL + "/v1",
		apiKey:  "test-key",
		model:   "custom-relay",
		client:  srv.Client(),
	}
	var streamed strings.Builder
	res, err := client.streamAgentChat(context.Background(), []any{
		map[string]any{"role": "user", "content": "画木屋"},
	}, agentToolDefinitions(), func(delta string) {
		streamed.WriteString(delta)
	})
	if err == nil || !res.ToolsUnsupported {
		t.Fatalf("expected ToolsUnsupported on first attempt, got err=%v flag=%v", err, res.ToolsUnsupported)
	}

	res, err = client.streamAgentChat(context.Background(), []any{
		map[string]any{"role": "user", "content": "画木屋"},
	}, nil, func(delta string) {
		streamed.WriteString(delta)
	})
	if err != nil {
		t.Fatalf("fallback failed: %v", err)
	}
	if streamed.String() != "先看构图" || res.Text != "先看构图" {
		t.Fatalf("fallback marker leaked into streamed text: %q", streamed.String())
	}
	name, args := resolveAgentAction(res)
	if name != "generate_image" || args["prompt"] != "森林木屋" {
		t.Fatalf("unexpected fallback action: %s %#v", name, args)
	}
}

func TestMergeAgentReferencesAndEndpointResolution(t *testing.T) {
	refs := mergeAgentReferences([]string{"u1"}, []string{"u1", "t1"}, []string{"prev1", "prev2"}, true)
	if !reflect.DeepEqual(refs, []string{"u1", "t1", "prev1"}) {
		t.Fatalf("unexpected merged refs: %v", refs)
	}

	s := &Service{}
	s.ai = &aiConfigStore{server: s}
	_ = s.ai.withConfig(true, func(state *aiConfiguration) error {
		state.Endpoints = []endpointConfig{
			{ID: "plain", Purpose: "prompt", Enabled: true, IsDefault: true, Capabilities: map[string]bool{}},
			{ID: "vision-agent", Purpose: "prompt", Enabled: true, IsDefault: false, Capabilities: map[string]bool{"vision": true, "agent": true}},
		}
		return nil
	})
	chosen, err := s.ai.resolveAgentEndpoint()
	if err != nil || chosen.ID != "vision-agent" {
		t.Fatalf("expected vision-agent endpoint, got %#v err=%v", chosen, err)
	}
}

func TestBuildAgentTaskInputPassesValidation(t *testing.T) {
	input := buildAgentTaskInput(
		"午后阳光下的地中海沿海小镇，错落有致的粉彩房屋与鲜花街道",
		"unspecified",
		"3:4",
		"1K",
		1,
		"",
		"",
		nil,
		"",
	)
	if err := validateGenerationInput(input); err != nil {
		t.Fatalf("expected valid input with empty model/endpointId, got %v", err)
	}
	withModel := buildAgentTaskInput(
		"午后阳光下的地中海沿海小镇",
		"studio",
		"16:9",
		"2K",
		2,
		"ep-1",
		"gpt-image-2",
		[]any{"asset-1"},
		"proj-1",
	)
	if err := validateGenerationInput(withModel); err != nil {
		t.Fatalf("expected valid input with model & refs, got %v", err)
	}
}
