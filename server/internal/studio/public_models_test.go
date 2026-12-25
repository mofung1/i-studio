package studio

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/istudio/server/internal/database"
	"github.com/istudio/server/internal/domain"
)

func TestMaskEditingMigrationClearsUnsupportedLegacyCapabilities(t *testing.T) {
	db := isolatedDatabase(t, false)
	files, err := filepath.Glob("../database/migrations/*.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("CREATE TABLE schema_file_migrations(name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"); err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		name := filepath.Base(file)
		if name >= "029_" {
			continue
		}
		raw, readErr := os.ReadFile(file)
		if readErr != nil {
			t.Fatal(readErr)
		}
		if _, err = db.Exec(string(raw)); err != nil {
			t.Fatalf("apply %s: %v", name, err)
		}
		if _, err = db.Exec("INSERT INTO schema_file_migrations(name) VALUES($1)", name); err != nil {
			t.Fatal(err)
		}
	}
	for _, endpoint := range []struct{ id, protocol string }{
		{"ep-gemini", "gemini_native"},
		{"ep-openai", "openai_images"},
	} {
		if _, err = db.Exec("INSERT INTO ai_endpoints(id,name,purpose,protocol,base_url,api_key_encrypted,model,timeout_seconds) VALUES($1,$1,'image',$2,'https://example.invalid','encrypted','upstream',60)", endpoint.id, endpoint.protocol); err != nil {
			t.Fatal(err)
		}
	}
	cases := []struct {
		id       string
		caps     string
		want     string
		endpoint string
		active   bool
	}{
		{"gemini-4k-only", `{"referenceImages":true,"maskEditing":true,"transparentBackground":true,"upscale":true,"quality":"high","aspectRatios":["1:1","4:3"],"resolutions":["4K"]}`, `{"referenceImages":true,"maskEditing":false,"transparentBackground":true,"upscale":true,"quality":"high","aspectRatios":["1:1","4:3"],"resolutions":["4K"]}`, "ep-gemini", true},
		{"gemini-missing-resolutions", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"]}`, `{"referenceImages":true,"maskEditing":false,"aspectRatios":["1:1"]}`, "ep-gemini", true},
		{"gemini-null-resolutions", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":null}`, `{"referenceImages":true,"maskEditing":false,"aspectRatios":["1:1"],"resolutions":null}`, "ep-gemini", true},
		{"gemini-empty-resolutions", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":[]}`, `{"referenceImages":true,"maskEditing":false,"aspectRatios":["1:1"],"resolutions":[]}`, "ep-gemini", true},
		{"gemini-non-array-resolutions", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":"1K"}`, `{"referenceImages":true,"maskEditing":false,"aspectRatios":["1:1"],"resolutions":"1K"}`, "ep-gemini", true},
		{"gemini-non-string-resolutions", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":[1]}`, `{"referenceImages":true,"maskEditing":false,"aspectRatios":["1:1"],"resolutions":[1]}`, "ep-gemini", true},
		{"gemini-valid-1k-mask", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["1K","4K"]}`, `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["1K","4K"]}`, "ep-gemini", true},
		{"gemini-valid-2k-mask", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["2K"]}`, `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["2K"]}`, "ep-gemini", true},
		{"gemini-mask-disabled-4k", `{"referenceImages":true,"maskEditing":false,"aspectRatios":["1:1"],"resolutions":["4K"]}`, `{"referenceImages":true,"maskEditing":false,"aspectRatios":["1:1"],"resolutions":["4K"]}`, "ep-gemini", true},
		{"gemini-inactive-channel-4k", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["4K"]}`, `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["4K"]}`, "ep-gemini", false},
		{"openai-4k-only", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["4K"]}`, `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["4K"]}`, "ep-openai", true},
		{"openai-4k-and-1k", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["1K","4K"]}`, `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["1K","4K"]}`, "ep-openai", true},
		{"no-channel-4k-only", `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["4K"]}`, `{"referenceImages":true,"maskEditing":true,"aspectRatios":["1:1"],"resolutions":["4K"]}`, "", false},
	}
	for _, tc := range cases {
		if _, err = db.Exec("INSERT INTO public_models(id,name,price_minor,enabled,is_default,capabilities) VALUES($1,$1,125,true,false,$2::jsonb)", tc.id, tc.caps); err != nil {
			t.Fatal(err)
		}
		if tc.endpoint != "" {
			if _, err = db.Exec("INSERT INTO public_model_channels(id,public_model_id,endpoint_id,upstream_model_id,enabled,is_active) VALUES($1,$2,$3,'upstream',true,$4)", "channel-"+tc.id, tc.id, tc.endpoint, tc.active); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err = database.Migrate(db); err != nil {
		t.Fatal(err)
	}
	script, err := os.ReadFile("../database/migrations/029_mask_editing_resolution_guard.sql")
	if err != nil {
		t.Fatal(err)
	}
	result, err := db.Exec(string(script))
	if err != nil {
		t.Fatal(err)
	}
	if affected, err := result.RowsAffected(); err != nil || affected != 0 {
		t.Fatalf("migration replay updated %d rows, err=%v", affected, err)
	}
	for _, tc := range cases {
		var matches bool
		if err = db.QueryRow("SELECT capabilities=$2::jsonb FROM public_models WHERE id=$1", tc.id, tc.want).Scan(&matches); err != nil {
			t.Fatal(err)
		}
		if !matches {
			var got string
			if err = db.QueryRow("SELECT capabilities::text FROM public_models WHERE id=$1", tc.id).Scan(&got); err != nil {
				t.Fatal(err)
			}
			t.Fatalf("%s: got %s, want %s", tc.id, got, tc.want)
		}
	}
	var tracked bool
	if err = db.QueryRow("SELECT EXISTS(SELECT 1 FROM schema_file_migrations WHERE name='029_mask_editing_resolution_guard.sql')").Scan(&tracked); err != nil || !tracked {
		t.Fatalf("migration 029 not tracked: %v", err)
	}
}

func TestPublicModelsNormalizesMaskEditingWithoutSupportedResolution(t *testing.T) {
	invalid := defaultModelCapabilities()
	invalid.MaskEditing = true
	invalid.Resolutions = []string{"4K"}
	invalid.TransparentBackground = true
	invalid.Upscale = true
	invalid.Quality = "high"
	invalid.AspectRatios = []string{"1:1", "4:3"}
	s, invalidID, endpointID := geminiModelTestServer(t, invalid)
	valid := defaultModelCapabilities()
	valid.MaskEditing = true
	valid.Resolutions = []string{"1K", "4K"}
	rawCaps, err := json.Marshal(valid)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("INSERT INTO public_models(id,name,price_minor,enabled,is_default,capabilities) VALUES('valid-mask-model','合法遮罩模型',125,true,false,$1::jsonb)", rawCaps); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("INSERT INTO public_model_channels(id,public_model_id,endpoint_id,upstream_model_id,is_active) VALUES('valid-mask-binding','valid-mask-model',$1,'gemini-model',true)", endpointID); err != nil {
		t.Fatal(err)
	}
	full := defaultModelCapabilities()
	full.MaskEditing = true
	full.Resolutions = []string{"1K", "2K", "4K"}
	rawCaps, err = json.Marshal(full)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("INSERT INTO public_models(id,name,price_minor,enabled,is_default,capabilities) VALUES('full-mask-model','完整遮罩模型',125,true,false,$1::jsonb)", rawCaps); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("INSERT INTO public_model_channels(id,public_model_id,endpoint_id,upstream_model_id,is_active) VALUES('full-mask-binding','full-mask-model',$1,'gemini-model',true)", endpointID); err != nil {
		t.Fatal(err)
	}
	models, err := s.publicModels(true)
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]publicModel{}
	for _, m := range models {
		byID[m.ID] = m
	}
	legacy, ok := byID[invalidID]
	if !ok {
		t.Fatalf("legacy model missing from public catalog: %#v", models)
	}
	if legacy.Capabilities.MaskEditing {
		t.Fatal("public catalog still advertises Gemini mask editing without 1K/2K")
	}
	if legacy.Capabilities.MaskEditResolutions != nil {
		t.Fatalf("downgraded model exposed mask edit resolutions: %#v", legacy.Capabilities.MaskEditResolutions)
	}
	if legacy.Capabilities.Resolutions == nil || len(legacy.Capabilities.Resolutions) != 1 || legacy.Capabilities.Resolutions[0] != "4K" {
		t.Fatalf("legacy resolutions changed: %#v", legacy.Capabilities.Resolutions)
	}
	if !legacy.Capabilities.ReferenceImages || !legacy.Capabilities.TransparentBackground || !legacy.Capabilities.Upscale || legacy.Capabilities.Quality != "high" {
		t.Fatalf("legacy capabilities lost other fields: %#v", legacy.Capabilities)
	}
	if len(legacy.Capabilities.AspectRatios) != 2 || legacy.Capabilities.AspectRatios[0] != "1:1" || legacy.Capabilities.AspectRatios[1] != "4:3" {
		t.Fatalf("legacy aspect ratios changed: %#v", legacy.Capabilities.AspectRatios)
	}
	validModel, ok := byID["valid-mask-model"]
	if !ok {
		t.Fatalf("valid model missing from public catalog: %#v", models)
	}
	if !validModel.Capabilities.MaskEditing {
		t.Fatal("valid mask model lost mask editing capability")
	}
	if len(validModel.Capabilities.Resolutions) != 2 || validModel.Capabilities.Resolutions[0] != "1K" || validModel.Capabilities.Resolutions[1] != "4K" {
		t.Fatalf("valid model resolutions changed: %#v", validModel.Capabilities.Resolutions)
	}
	if len(validModel.Capabilities.MaskEditResolutions) != 1 || validModel.Capabilities.MaskEditResolutions[0] != "1K" {
		t.Fatalf("Gemini mask edit resolutions = %#v, want [1K]", validModel.Capabilities.MaskEditResolutions)
	}
	fullModel, ok := byID["full-mask-model"]
	if !ok {
		t.Fatalf("full model missing from public catalog: %#v", models)
	}
	if len(fullModel.Capabilities.MaskEditResolutions) != 2 || fullModel.Capabilities.MaskEditResolutions[0] != "1K" || fullModel.Capabilities.MaskEditResolutions[1] != "2K" {
		t.Fatalf("Gemini full mask edit resolutions = %#v, want [1K 2K]", fullModel.Capabilities.MaskEditResolutions)
	}
	stored := readAdminModel(t, s, invalidID)
	if !stored.Capabilities.MaskEditing {
		t.Fatal("admin read path should expose stored capabilities for correction")
	}
}

func TestPublicModelsPreservesOpenAIMaskEditing4K(t *testing.T) {
	s, id, _ := operationTestServer(t)
	caps := defaultModelCapabilities()
	caps.MaskEditing = true
	caps.Resolutions = []string{"1K", "2K", "4K"}
	rawCaps, err := json.Marshal(caps)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("UPDATE public_models SET capabilities=$2::jsonb WHERE id=$1", id, rawCaps); err != nil {
		t.Fatal(err)
	}
	models, err := s.publicModels(true)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || !models[0].Capabilities.MaskEditing {
		t.Fatalf("OpenAI Images mask model lost capability: %#v", models)
	}
	if len(models[0].Capabilities.MaskEditResolutions) != 3 || models[0].Capabilities.MaskEditResolutions[2] != "4K" {
		t.Fatalf("OpenAI Images mask edit resolutions = %#v, want full list including 4K", models[0].Capabilities.MaskEditResolutions)
	}
	w := operationRequest(s, "GET", "/v1/generation/capabilities", "", s.testToken(domain.User{ID: "member"}), s.capabilities)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"maskEditResolutions":["1K","2K","4K"]`) {
		t.Fatalf("public capabilities response missing OpenAI mask resolutions: %d %s", w.Code, w.Body.String())
	}
	caps.Resolutions = []string{"4K"}
	rawCaps, err = json.Marshal(caps)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("UPDATE public_models SET capabilities=$2::jsonb WHERE id=$1", id, rawCaps); err != nil {
		t.Fatal(err)
	}
	models, err = s.publicModels(true)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || !models[0].Capabilities.MaskEditing {
		t.Fatalf("OpenAI Images 4K-only mask model lost capability: %#v", models)
	}
	if len(models[0].Capabilities.MaskEditResolutions) != 1 || models[0].Capabilities.MaskEditResolutions[0] != "4K" {
		t.Fatalf("OpenAI Images 4K-only mask edit resolutions = %#v, want [4K]", models[0].Capabilities.MaskEditResolutions)
	}
}

func TestPublicModelsRestrictsMaskWhenAnyActiveChannelIsGemini(t *testing.T) {
	s, id, _ := operationTestServer(t)
	caps := defaultModelCapabilities()
	caps.MaskEditing = true
	caps.Resolutions = []string{"1K", "2K", "4K"}
	rawCaps, err := json.Marshal(caps)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("UPDATE public_models SET capabilities=$2::jsonb WHERE id=$1", id, rawCaps); err != nil {
		t.Fatal(err)
	}
	gemini, err := s.ai.save("", testEndpointInput("image", "gemini_native"))
	if err != nil {
		t.Fatal(err)
	}
	// The production schema allows one active channel, but the read path still
	// applies the conservative rule if multiple active channels ever appear.
	if _, err = s.db.Exec("DROP INDEX public_model_channels_active"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("INSERT INTO public_model_channels(id,public_model_id,endpoint_id,upstream_model_id,is_active) VALUES('gemini-binding',$1,$2,'gemini-model',true)", id, gemini.ID); err != nil {
		t.Fatal(err)
	}
	models, err := s.publicModels(true)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || len(models[0].Capabilities.MaskEditResolutions) != 2 || models[0].Capabilities.MaskEditResolutions[0] != "1K" || models[0].Capabilities.MaskEditResolutions[1] != "2K" {
		t.Fatalf("mixed active protocols were not conservatively capped: %#v", models)
	}
}
