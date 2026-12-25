package studio

import (
	"strings"
	"testing"
)

func TestValidateModelConfigurationCapabilities(t *testing.T) {
	base := publicModel{
		Enabled: true,
		Capabilities: modelCapabilities{
			ReferenceImages: true,
			AspectRatios:    []string{"1:1", "2:3"},
			Resolutions:     []string{"1K", "2K"},
		},
		Channels: []modelChannel{{EndpointID: "endpoint-1", UpstreamModelID: "model-1", Enabled: true, IsActive: true}},
	}
	if err := validateModelConfiguration(base); err != nil {
		t.Fatalf("baseline model rejected: %v", err)
	}
	cases := []struct {
		name   string
		mutate func(*publicModel)
		want   string
	}{
		{"mask without reference", func(m *publicModel) { m.Capabilities.ReferenceImages = false; m.Capabilities.MaskEditing = true }, "参考图"},
		{"upscale without reference", func(m *publicModel) { m.Capabilities.ReferenceImages = false; m.Capabilities.Upscale = true }, "参考图"},
		{"invalid quality", func(m *publicModel) { m.Capabilities.Quality = "ultra" }, "画质"},
		{"unsupported ratio", func(m *publicModel) { m.Capabilities.AspectRatios = []string{"2:1"} }, "比例"},
	}
	for _, tc := range cases {
		m := base
		m.Capabilities.AspectRatios = append([]string(nil), base.Capabilities.AspectRatios...)
		m.Capabilities.Resolutions = append([]string(nil), base.Capabilities.Resolutions...)
		m.Channels = append([]modelChannel(nil), base.Channels...)
		tc.mutate(&m)
		if err := validateModelConfiguration(m); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("%s: got %v, want error containing %q", tc.name, err, tc.want)
		}
	}
	for _, resolution := range []string{"1K", "2K", "4K"} {
		m := base
		m.Capabilities.MaskEditing = true
		m.Capabilities.Resolutions = []string{resolution}
		if err := validateModelConfiguration(m); err != nil {
			t.Fatalf("protocol-independent capability check rejected mask model with %s: %v", resolution, err)
		}
	}
}

func TestValidateModelMaskEditingResolutionsByProtocol(t *testing.T) {
	mask4KOnly := defaultModelCapabilities()
	mask4KOnly.MaskEditing = true
	mask4KOnly.Resolutions = []string{"4K"}
	for _, tc := range []struct {
		name      string
		caps      modelCapabilities
		protocols []string
		wantErr   bool
	}{
		{"gemini native 4K only", mask4KOnly, []string{"gemini_native"}, true},
		{"gemini native 1K", modelCapabilities{MaskEditing: true, Resolutions: []string{"1K", "4K"}}, []string{"gemini_native"}, false},
		{"gemini native 2K", modelCapabilities{MaskEditing: true, Resolutions: []string{"2K"}}, []string{"gemini_native"}, false},
		{"openai images 4K only", mask4KOnly, []string{"openai_images"}, false},
		{"draft without active channel", mask4KOnly, nil, false},
		{"mixed protocols conservative", mask4KOnly, []string{"openai_images", "gemini_native"}, true},
		{"mask disabled on gemini", modelCapabilities{MaskEditing: false, Resolutions: []string{"4K"}}, []string{"gemini_native"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := validateModelMaskEditingResolutions(tc.caps, tc.protocols)
			if tc.wantErr && (err == nil || !strings.Contains(err.Error(), "1K 或 2K")) {
				t.Fatalf("got %v, want 1K/2K error", err)
			}
			if !tc.wantErr && err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
		})
	}
}

func TestAdminRejectsGeminiMaskModelWithoutSupportedEditResolution(t *testing.T) {
	s, id, _ := geminiModelTestServer(t, defaultModelCapabilities())
	m := readAdminModel(t, s, id)
	m.Capabilities.ReferenceImages = true
	m.Capabilities.MaskEditing = true
	m.Capabilities.Resolutions = []string{"4K"}
	w := saveAdminModel(s, m)
	if w.Code != 400 || !strings.Contains(w.Body.String(), "1K 或 2K") {
		t.Fatalf("gemini mask model limited to 4K was accepted: %d %s", w.Code, w.Body.String())
	}
	stored := readAdminModel(t, s, id)
	if stored.Capabilities.MaskEditing || len(stored.Capabilities.Resolutions) != 3 {
		t.Fatalf("rejected model configuration was persisted: %#v", stored.Capabilities)
	}
}

func TestAdminAllowsOpenAIMaskModelWith4KOnly(t *testing.T) {
	s, id, _ := operationTestServer(t)
	m := readAdminModel(t, s, id)
	m.Capabilities.ReferenceImages = true
	m.Capabilities.MaskEditing = true
	m.Capabilities.Resolutions = []string{"4K"}
	w := saveAdminModel(s, m)
	if w.Code != 200 {
		t.Fatalf("OpenAI Images 4K mask model rejected: %d %s", w.Code, w.Body.String())
	}
	stored := readAdminModel(t, s, id)
	if !stored.Capabilities.MaskEditing || len(stored.Capabilities.Resolutions) != 1 || stored.Capabilities.Resolutions[0] != "4K" {
		t.Fatalf("OpenAI Images mask configuration not persisted: %#v", stored.Capabilities)
	}
	var raw []byte
	if err := s.db.QueryRow("SELECT capabilities FROM public_models WHERE id=$1", id).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "maskEditResolutions") {
		t.Fatalf("derived mask resolution metadata persisted: %s", raw)
	}
}

func TestValidateModelConfigurationDraftAllowsDeactivatedPrimary(t *testing.T) {
	draft := publicModel{
		Enabled: false,
		Capabilities: modelCapabilities{
			ReferenceImages: true,
			AspectRatios:    []string{"1:1"},
			Resolutions:     []string{"1K"},
		},
		// Duplicating a model whose primary endpoint was disabled keeps the
		// binding as a non-active backup so the draft remains saveable.
		Channels: []modelChannel{{EndpointID: "endpoint-1", UpstreamModelID: "model-1", Enabled: true, IsActive: false}},
	}
	if err := validateModelConfiguration(draft); err != nil {
		t.Fatalf("draft with deactivated primary rejected: %v", err)
	}
	draft.Enabled = true
	if err := validateModelConfiguration(draft); err == nil || !strings.Contains(err.Error(), "主渠道") {
		t.Fatalf("published model without primary: got %v", err)
	}
}
