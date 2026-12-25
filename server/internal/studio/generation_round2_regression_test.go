package studio

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/istudio/server/internal/domain"
)

func geminiModelTestServer(t *testing.T, caps modelCapabilities) (*Service, string, string) {
	t.Helper()
	s := testAIStore(t)
	s.db = isolatedTestDatabase(t)
	s.testToken(domain.User{ID: "member"})
	s.testAdminToken(domain.User{ID: "operator"})
	endpoint, err := s.ai.save("", testEndpointInput("image", "gemini_native"))
	if err != nil {
		t.Fatal(err)
	}
	rawCaps, err := json.Marshal(caps)
	if err != nil {
		t.Fatal(err)
	}
	const modelID = "gemini-model"
	if _, err := s.db.Exec("INSERT INTO public_models(id,name,price_minor,enabled,is_default,capabilities) VALUES($1,'Gemini 模型',125,true,true,$2::jsonb)", modelID, rawCaps); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("INSERT INTO public_model_channels(id,public_model_id,endpoint_id,upstream_model_id,is_active) VALUES('gemini-binding',$1,$2,$3,true)", modelID, endpoint.ID, endpoint.Model); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("UPDATE credit_accounts SET available=10000 WHERE user_id='member'"); err != nil {
		t.Fatal(err)
	}
	return s, modelID, endpoint.ID
}

func TestGeneralUpscaleWithClothingAssetsFailsBeforeReservation(t *testing.T) {
	caps := defaultModelCapabilities()
	caps.Upscale = true
	s, model, _ := geminiModelTestServer(t, caps)
	s.provider = &dynamicImageProvider{server: s}
	if _, err := s.db.Exec("INSERT INTO assets(id,user_id,filename,storage_key,mime,size_bytes) VALUES('owned-model','member','m.png','model.png','image/png',1)"); err != nil {
		t.Fatal(err)
	}
	input := map[string]any{
		"mode": "general", "prompt": "enlarge", "model": model, "endpointId": model,
		"count": float64(1), "aspectRatio": "1:1", "resolution": "2K",
		"imageTask": "upscale", "modelAssetId": "owned-model",
	}
	body, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/v1/generation/tasks", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+s.testToken(domain.User{ID: "member"}))
	req.Header.Set("Idempotency-Key", "upscale-model-asset-01")
	req.Header.Set("X-Expected-Unit-Price", "125")
	w := httptest.NewRecorder()
	s.tasksHandler(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("general upscale with modelAssetId accepted: %d %s", w.Code, w.Body.String())
	}
	if _, _, err := s.reserveGeneration(t.Context(), "member", "upscale-model-asset-02", 125, input); err == nil {
		t.Fatal("reserveGeneration accepted general upscale with modelAssetId")
	}
	var available, held int64
	var charges, tasks int
	if err := s.db.QueryRow("SELECT available,held FROM credit_accounts WHERE user_id='member'").Scan(&available, &held); err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow("SELECT count(*) FROM generation_charges WHERE user_id='member'").Scan(&charges); err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow("SELECT count(*) FROM generation_tasks WHERE user_id='member'").Scan(&tasks); err != nil {
		t.Fatal(err)
	}
	if available != 10000 || held != 0 || charges != 0 || tasks != 0 {
		t.Fatalf("rejected submission changed billing: available=%d held=%d charges=%d tasks=%d", available, held, charges, tasks)
	}
	// The queue hydration rule and provider must agree even if a task were built directly.
	hydrated := map[string]any{"mode": "general", "prompt": "enlarge", "aspectRatio": "1:1", "resolution": "2K", "imageTask": "upscale", "modelAssetId": "owned-model"}
	if err := s.attachSourceImages(hydrated); err != nil {
		t.Fatal(err)
	}
	if len(sourceImages(hydrated)) != 0 {
		t.Fatal("general mode hydrated clothing model asset")
	}
	calls := 0
	client := &imageProtocolTransport{
		baseURL: "https://provider.example", apiKey: "test-key", model: "gemini-nano-banana-3", protocol: "gemini_native",
		client: &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			calls++
			return jsonResponse(request, `{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"aW1hZ2U="}}]}}]}`), nil
		})},
	}
	if _, err := client.Submit(context.Background(), hydrated); err == nil || calls != 0 {
		t.Fatalf("general upscale without hydrated image reached upstream: err=%v calls=%d", err, calls)
	}
}

func TestGeminiMaskEdit4KRejectedBeforeReservation(t *testing.T) {
	caps := defaultModelCapabilities()
	caps.MaskEditing = true
	s, model, _ := geminiModelTestServer(t, caps)
	for _, id := range []string{"mask-parent", "mask-asset"} {
		if _, err := s.db.Exec("INSERT INTO assets(id,user_id,filename,storage_key,mime,size_bytes) VALUES($1,'member',$1,$1,'image/png',1)", id); err != nil {
			t.Fatal(err)
		}
	}
	input := map[string]any{
		"mode": "general", "prompt": "edit", "model": model, "endpointId": model,
		"count": float64(1), "aspectRatio": "1:1", "resolution": "4K",
		"parentAssetId": "mask-parent", "maskAssetId": "mask-asset",
	}
	if _, _, err := s.reserveGeneration(t.Context(), "member", "gemini-mask-4k-01", 125, input); err == nil {
		t.Fatal("reserveGeneration accepted Gemini 4K mask edit")
	}
	var available, held int64
	var charges, tasks int
	if err := s.db.QueryRow("SELECT available,held FROM credit_accounts WHERE user_id='member'").Scan(&available, &held); err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow("SELECT count(*) FROM generation_charges WHERE user_id='member'").Scan(&charges); err != nil {
		t.Fatal(err)
	}
	if err := s.db.QueryRow("SELECT count(*) FROM generation_tasks WHERE user_id='member'").Scan(&tasks); err != nil {
		t.Fatal(err)
	}
	if available != 10000 || held != 0 || charges != 0 || tasks != 0 {
		t.Fatalf("rejected Gemini 4K mask edit changed billing: available=%d held=%d charges=%d tasks=%d", available, held, charges, tasks)
	}
	input["resolution"] = "2K"
	if _, fresh, err := s.reserveGeneration(t.Context(), "member", "gemini-mask-2k-01", 125, input); err != nil || !fresh {
		t.Fatalf("Gemini 2K mask edit rejected: fresh=%v err=%v", fresh, err)
	}
}
