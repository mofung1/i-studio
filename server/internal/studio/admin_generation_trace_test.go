//go:build integration

package studio

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"strings"
	"testing"
	"time"

	"github.com/istudio/server/internal/domain"
	objectstore "github.com/istudio/server/internal/storage"
)

func getAdminGenerationTrace(t *testing.T, s *Service, token, kind, id string) adminGenerationTraceDetail {
	t.Helper()
	w := operationRequest(s, "GET", "/v1/admin/generation-traces/"+kind+"/"+id, "", token, s.router().ServeHTTP)
	if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("trace response: %d %s", w.Code, w.Body.String())
	}
	var detail adminGenerationTraceDetail
	if err := json.Unmarshal(w.Body.Bytes(), &detail); err != nil {
		t.Fatal(err)
	}
	return detail
}

func findTraceStep(t *testing.T, detail adminGenerationTraceDetail, stage string, position int) adminTraceStep {
	t.Helper()
	for _, step := range detail.Steps {
		if step.Stage == stage && step.Position == position {
			return step
		}
	}
	t.Fatalf("missing %s step for position %d", stage, position)
	return adminTraceStep{}
}

func submitTraceImage(t *testing.T, s *Service, token, model string, count int) string {
	t.Helper()
	body, err := json.Marshal(operationInput(model, count))
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodPost, "/v1/generation/tasks", bytes.NewReader(body))
	r.Header.Set("Authorization", "Bearer "+token)
	r.Header.Set("X-Expected-Unit-Price", "125")
	r.Header.Set("Idempotency-Key", "trace-image-fixture")
	w := httptest.NewRecorder()
	s.router().ServeHTTP(w, r)
	if w.Code != http.StatusAccepted {
		t.Fatalf("image submission: %d %s", w.Code, w.Body.String())
	}
	select {
	case id := <-s.queue.fallback:
		return id
	default:
		t.Fatal("image task was not queued")
		return ""
	}
}

type failingTraceStorage struct{ objectstore.Store }

func (failingTraceStorage) Save(string, io.Reader) error {
	return errors.New("fixture storage is unavailable")
}

func TestAdminGenerationTraceImage(t *testing.T) {
	for _, tc := range []struct {
		name, errorCode string
		requested       int
		delivered       int
	}{
		{name: "local timeout", errorCode: "provider_timeout", requested: 1},
		{name: "storage failure after upstream success", errorCode: "storage_write_failed", requested: 1},
		{name: "partial delivery", errorCode: "provider_http_error", requested: 3, delivered: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, model, _ := operationTestServer(t)
			s.storage = objectstore.NewLocal(s.storageRoot)
			if tc.errorCode == "storage_write_failed" {
				s.storage = failingTraceStorage{s.storage}
			}
			s.provider = &dynamicImageProvider{server: s}
			s.queue = &taskQueue{server: s, fallback: make(chan string, 1)}
			image := siteLogoBytes(t, "png")
			encodedImage := base64.StdEncoding.EncodeToString(image)
			var requests []map[string]any
			s.aiHTTPClient = &http.Client{Timeout: time.Second, Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				var request map[string]any
				if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
					t.Fatal(err)
				}
				requests = append(requests, request)
				if tc.errorCode == "provider_timeout" {
					httptrace.ContextClientTrace(r.Context()).WroteRequest(httptrace.WroteRequestInfo{})
					return nil, context.DeadlineExceeded
				}
				if len(requests) == 2 {
					return traceFixtureResponse(r, 503, `{"error":{"code":"unavailable","message":"private upstream body"}}`), nil
				}
				return traceFixtureResponse(r, 200, `{"data":[{"b64_json":"`+encodedImage+`"}]}`), nil
			})}
			member := s.testToken(domain.User{ID: "member"})
			admin := s.testAdminToken(domain.User{ID: "operator"})
			router := s.router()
			id := submitTraceImage(t, s, member, model, tc.requested)
			queued := getAdminGenerationTrace(t, s, admin, "image", id)
			if step := findTraceStep(t, queued, "queue", 0); step.State != traceRunning || step.DependsOn == "" {
				t.Fatal("queued job became visible before its initial trace was recorded")
			}
			s.queue.processTask(id)
			assertDeliverySettlement(t, s, id, "failed", tc.delivered, tc.requested)
			detail := getAdminGenerationTrace(t, s, admin, "image", id)
			if detail.Availability != "available" || !detail.Record.Settled || detail.Record.RequestedCount != tc.requested || len(detail.Images) != tc.delivered {
				t.Fatalf("incorrect delivery summary: %+v", detail.Record)
			}
			if len(requests) != tc.delivered+1 {
				t.Fatalf("sent %d image requests", len(requests))
			}
			call := findTraceStep(t, detail, "provider", tc.delivered+1)
			var captured map[string]any
			if err := json.Unmarshal(call.Request, &captured); err != nil {
				t.Fatal(err)
			}
			for _, key := range []string{"model", "size", "prompt", "n"} {
				if captured[key] == nil || captured[key] != requests[tc.delivered][key] {
					t.Errorf("captured %s differs from the outbound request", key)
				}
			}
			switch tc.errorCode {
			case "provider_timeout":
				if call.State != traceFailed || call.ErrorCode != tc.errorCode || call.HTTPStatus != 0 || call.Details["phase"] != "response_headers" {
					t.Fatalf("local timeout reported incorrectly: %+v", call.traceEvidence)
				}
			case "storage_write_failed":
				storage := findTraceStep(t, detail, "storage", 1)
				if call.State != traceSucceeded || call.HTTPStatus != 200 || storage.State != traceFailed || storage.ErrorCode != tc.errorCode {
					t.Fatalf("upstream and storage outcomes: %+v / %+v", call.traceEvidence, storage.traceEvidence)
				}
			case "provider_http_error":
				if call.State != traceFailed || call.ErrorCode != tc.errorCode || call.HTTPStatus != 503 || call.Details["upstreamCode"] != "unavailable" {
					t.Fatalf("upstream error reported incorrectly: %+v", call.traceEvidence)
				}
				preview := detail.Images[0]
				w := operationRequest(s, "GET", preview.ContentPath, "", admin, router.ServeHTTP)
				if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "image/png" || !bytes.Equal(w.Body.Bytes(), image) {
					t.Fatalf("saved image preview returned %d", w.Code)
				}
				for _, route := range []string{preview.ContentPath, "/v1/admin/generation-traces/image/" + id} {
					if w = operationRequest(s, "GET", route, "", member, router.ServeHTTP); w.Code != http.StatusForbidden {
						t.Fatalf("member accessed admin trace route %s: %d", route, w.Code)
					}
				}
				if _, err := s.db.Exec("DELETE FROM generation_traces WHERE id=$1", id); err != nil {
					t.Fatal(err)
				}
				legacy := getAdminGenerationTrace(t, s, admin, "image", id)
				if legacy.Availability != "unrecorded" || len(legacy.Steps) != 0 || len(legacy.Images) != 1 || legacy.Record.Charged != 125 {
					t.Fatalf("historical result or accounting unavailable: %+v", legacy)
				}
			}
		})
	}
}

func TestAdminGenerationTraceRecordingFailureDoesNotBlockDelivery(t *testing.T) {
	s, model, _ := operationTestServer(t)
	s.storage = objectstore.NewLocal(s.storageRoot)
	s.provider = &dynamicImageProvider{server: s}
	s.queue = &taskQueue{server: s, fallback: make(chan string, 1)}
	image := base64.StdEncoding.EncodeToString(siteLogoBytes(t, "png"))
	s.aiHTTPClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		return traceFixtureResponse(r, 200, `{"data":[{"b64_json":"`+image+`"}]}`), nil
	})}
	if _, err := s.db.Exec(`ALTER TABLE generation_traces ADD CHECK (kind <> 'image')`); err != nil {
		t.Fatal(err)
	}
	member := s.testToken(domain.User{ID: "member"})
	admin := s.testAdminToken(domain.User{ID: "operator"})
	id := submitTraceImage(t, s, member, model, 1)
	s.queue.processTask(id)
	assertDeliverySettlement(t, s, id, "succeeded", 1, 1)
	detail := getAdminGenerationTrace(t, s, admin, "image", id)
	if detail.Availability != "unrecorded" || len(detail.Steps) != 0 || len(detail.Images) != 1 {
		t.Fatal("trace outage should not change the business result")
	}
}

func TestAdminGenerationTraceReverse(t *testing.T) {
	s, _ := testReverseServer(t, nil)
	admin := s.testAdminToken(domain.User{ID: "operator"})
	task := createReverseTask(t, s, "trace-reverse-fixture", "scene")
	queued := getAdminGenerationTrace(t, s, admin, "text", task.ID)
	if queued.Record.Feature != "image_reverse" || findTraceStep(t, queued, "queue", 0).State != traceRunning {
		t.Fatal("reverse trace missing after submit")
	}
	job, err := s.claimReverseJob()
	if err != nil {
		t.Fatal(err)
	}
	s.processReverseJob(job)
	detail := getAdminGenerationTrace(t, s, admin, "text", task.ID)
	provider := findTraceStep(t, detail, "provider", 0)
	if detail.Record.Status != "succeeded" || provider.HTTPStatus != 200 || detail.Result == nil || findTraceStep(t, detail, "publish", 0).State != traceSucceeded {
		t.Fatal("reverse result was not traced through persistence")
	}
	if !bytes.Contains(provider.Request, []byte(traceRedacted)) || bytes.Contains(provider.Request, []byte("data:image")) {
		t.Fatal("reverse wire snapshot contains unredacted image data")
	}
}

func traceFixtureResponse(r *http.Request, status int, body string) *http.Response {
	return &http.Response{
		StatusCode: status, Status: fmt.Sprintf("%d %s", status, http.StatusText(status)),
		Header: http.Header{"X-Request-Id": {"provider-fixture-request"}},
		Body:   io.NopCloser(strings.NewReader(body)), Request: r,
	}
}

func TestAdminGenerationTraceText(t *testing.T) {
	s, _, _ := operationTestServer(t)
	endpoint := testEndpointInput("prompt", "openai_chat")
	if _, err := s.ai.save("", endpoint); err != nil {
		t.Fatal(err)
	}
	s.promptClient = &dynamicPromptClient{server: s}
	member := s.testToken(domain.User{ID: "member"})
	admin := s.testAdminToken(domain.User{ID: "operator"})
	const signed = "https://assets.example/reference.png?signature=private-url-signature"
	const text = "一段文本"
	for i, tc := range []struct {
		name, code, reply string
		upstream, app     int
	}{
		{name: "provider unavailable", code: "provider_http_error", upstream: 503, app: 502, reply: `{"error":{"code":"unavailable","message":"raw provider error"}}`},
		{name: "provider gateway timeout", code: "provider_gateway_timeout", upstream: 504, app: 502, reply: `{"error":{"code":"gateway_timeout"}}`},
		{name: "successful output", upstream: 200, app: 200, reply: `{"choices":[{"finish_reason":"stop","message":{"content":"处理后的文本"}}],"usage":{"prompt_tokens":14,"completion_tokens":5}}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var sent map[string]any
			s.aiHTTPClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				if err := json.NewDecoder(r.Body).Decode(&sent); err != nil {
					t.Fatal(err)
				}
				return traceFixtureResponse(r, tc.upstream, tc.reply), nil
			})}
			payload, err := json.Marshal(map[string]string{"text": text, "instruction": "输入样本 " + signed + " " + endpoint.APIKey})
			if err != nil {
				t.Fatal(err)
			}
			w := operationRequest(s, "POST", "/v1/text/complete", string(payload), member, s.router().ServeHTTP)
			if w.Code != tc.app {
				t.Fatalf("application response: %d %s", w.Code, w.Body.String())
			}
			page, records := readAdminList(t, s, admin, "tasks", "?kind=text&pageSize=1")
			if page.Total != i+1 || len(records) != 1 || records[0]["kind"] != "text" || records[0]["feature"] != "text_complete" {
				t.Fatalf("text list: %+v %v", page, records)
			}
			id := fmt.Sprint(records[0]["id"])
			detail := getAdminGenerationTrace(t, s, admin, "text", id)
			call := findTraceStep(t, detail, "provider", 0)
			if call.HTTPStatus != tc.upstream || call.ProviderRequestID != "provider-fixture-request" || call.ErrorCode != tc.code || call.DependsOn == "" || call.ElapsedMS == nil {
				t.Fatalf("text provider evidence: %+v", call.traceEvidence)
			}
			var request map[string]any
			if err = json.Unmarshal(call.Request, &request); err != nil {
				t.Fatal(err)
			}
			if request["stream"] != false || request["max_tokens"] != sent["max_tokens"] || request["model"] != sent["model"] || !bytes.Contains(call.Request, []byte(text)) {
				t.Fatalf("wrong text request parameters: %s", call.Request)
			}
			for _, snapshot := range []string{string(detail.Input), string(call.Request), string(call.Response)} {
				for _, secret := range []string{endpoint.APIKey, signed, "private-url-signature", "raw provider error"} {
					if strings.Contains(snapshot, secret) {
						t.Fatal("trace payload retained private fixture data")
					}
				}
			}
			if tc.app != 200 {
				if detail.Record.Status != "failed" || call.State != traceFailed || detail.Result != nil {
					t.Fatalf("application failure recorded incorrectly: %+v", detail.Record)
				}
				return
			}
			if detail.Record.Status != "succeeded" || call.State != traceSucceeded || call.Details["outputTokens"] != float64(5) || !bytes.Contains(detail.Result, []byte("处理后的文本")) {
				t.Fatalf("text output not available: %s", detail.Result)
			}
			var sealed string
			if err = s.db.QueryRow("SELECT input_encrypted FROM generation_traces WHERE id=$1", id).Scan(&sealed); err != nil || sealed == "" || strings.Contains(sealed, text) || s.openTracePayload(id+":result", &sealed) != nil {
				t.Fatalf("input snapshot is missing, plaintext, or reusable outside its role: %v", err)
			}
			if _, err = s.db.Exec("UPDATE generation_traces SET payload_expires_at=now() WHERE id=$1", id); err != nil {
				t.Fatal(err)
			}
			expired := getAdminGenerationTrace(t, s, admin, "text", id)
			if !expired.PayloadExpired || expired.Input != nil || expired.Result != nil || findTraceStep(t, expired, "provider", 0).Request != nil {
				t.Fatal("expired payload was readable")
			}
			if err = s.pruneGenerationTraces(t.Context()); err != nil {
				t.Fatal(err)
			}
			var cleared bool
			if err = s.db.QueryRow(`SELECT payload_purged AND input_encrypted IS NULL AND result_encrypted IS NULL AND NOT EXISTS
				(SELECT 1 FROM generation_trace_steps WHERE trace_id=$1 AND (request_encrypted IS NOT NULL OR response_encrypted IS NOT NULL))
				FROM generation_traces WHERE id=$1`, id).Scan(&cleared); err != nil || !cleared {
				t.Fatalf("expiry cleanup failed: %v", err)
			}
		})
	}
}
