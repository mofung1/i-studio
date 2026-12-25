package studio

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
)

func maskTestPNG(t *testing.T, width, height int, pixel func(int, int) color.NRGBA) []byte {
	t.Helper()
	im := image.NewNRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			im.SetNRGBA(x, y, pixel(x, y))
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, im); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func maskSolid(c color.NRGBA) func(int, int) color.NRGBA {
	return func(int, int) color.NRGBA { return c }
}

func TestProductMaskRejectsEmptyMismatchedAndOversizedImages(t *testing.T) {
	base := maskTestPNG(t, 3, 2, maskSolid(color.NRGBA{R: 220, A: 255}))
	selected := maskTestPNG(t, 3, 2, maskSolid(color.NRGBA{}))
	opaque := maskTestPNG(t, 3, 2, maskSolid(color.NRGBA{R: 255, G: 255, B: 255, A: 255}))
	wrongSize := maskTestPNG(t, 2, 2, maskSolid(color.NRGBA{}))
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, image.NewNRGBA(image.Rect(0, 0, 3, 2)), nil); err != nil {
		t.Fatal(err)
	}
	huge := append([]byte(nil), base...)
	binary.BigEndian.PutUint32(huge[16:20], 100_000)
	binary.BigEndian.PutUint32(huge[20:24], 100_000)
	binary.BigEndian.PutUint32(huge[29:33], crc32.ChecksumIEEE(huge[12:29]))
	for _, sample := range []struct {
		name           string
		original, mask []byte
	}{
		{"opaque means no selection", base, opaque}, {"dimensions differ", base, wrongSize},
		{"JPEG is not a mask", base, jpg.Bytes()}, {"corrupt mask", base, []byte("invalid")},
		{"oversized original header", huge, selected}, {"oversized mask header", base, huge},
	} {
		t.Run(sample.name, func(t *testing.T) {
			if _, _, err := decodeMaskPair(sample.original, sample.mask); err == nil {
				t.Fatal("invalid mask pair accepted")
			}
		})
	}
	if _, _, err := decodeMaskPair(base, selected); err != nil {
		t.Fatalf("transparent selected mask rejected: %v", err)
	}
	semi := maskTestPNG(t, 3, 2, maskSolid(color.NRGBA{A: 128}))
	if _, _, err := decodeMaskPair(base, semi); err != nil {
		t.Fatalf("soft selection rejected: %v", err)
	}
}

func TestProductMaskCompositeLocksOutsideAndBlendsSoftEdges(t *testing.T) {
	original := maskTestPNG(t, 3, 1, func(x, y int) color.NRGBA {
		if x == 2 {
			return color.NRGBA{R: 71, G: 19, B: 203, A: 73}
		}
		return color.NRGBA{R: 255, A: 255}
	})
	mask := maskTestPNG(t, 3, 1, func(x, y int) color.NRGBA { return color.NRGBA{A: []uint8{0, 128, 255}[x]} })
	generated := maskTestPNG(t, 3, 1, maskSolid(color.NRGBA{B: 255, A: 255}))
	merged, err := compositeMaskedImage(original, mask, generated)
	if err != nil {
		t.Fatal(err)
	}
	im, format, err := image.Decode(bytes.NewReader(merged))
	if err != nil || format != "png" {
		t.Fatal("result must be readable PNG", err)
	}
	expected := []color.NRGBA{{B: 255, A: 255}, {R: 128, B: 127, A: 255}, {R: 71, G: 19, B: 203, A: 73}}
	for x, want := range expected {
		if got := color.NRGBAModel.Convert(im.At(x, 0)).(color.NRGBA); got != want {
			t.Errorf("pixel %d got %+v want %+v", x, got, want)
		}
	}
}

func TestProductMaskCompositePreservesOriginalSizeAndRejectsWrongRatio(t *testing.T) {
	original := maskTestPNG(t, 4, 2, maskSolid(color.NRGBA{R: 255, A: 255}))
	mask := maskTestPNG(t, 4, 2, func(x, y int) color.NRGBA {
		if x == 0 {
			return color.NRGBA{}
		}
		return color.NRGBA{A: 255}
	})
	for _, size := range [][2]int{{2, 1}, {8, 4}} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			generated := maskTestPNG(t, size[0], size[1], maskSolid(color.NRGBA{G: 255, A: 255}))
			merged, err := compositeMaskedImage(original, mask, generated)
			if err != nil {
				t.Fatal(err)
			}
			im, _, err := image.Decode(bytes.NewReader(merged))
			if err != nil || im.Bounds().Size() != image.Pt(4, 2) {
				t.Fatal("original dimensions not retained", err)
			}
			for y := 0; y < 2; y++ {
				for x := 0; x < 4; x++ {
					want := color.NRGBA{R: 255, A: 255}
					if x == 0 {
						want = color.NRGBA{G: 255, A: 255}
					}
					if got := color.NRGBAModel.Convert(im.At(x, y)).(color.NRGBA); got != want {
						t.Fatalf("wrong scaled composite at %d,%d: %+v", x, y, got)
					}
				}
			}
		})
	}
	if _, err := compositeMaskedImage(original, mask, maskTestPNG(t, 3, 2, maskSolid(color.NRGBA{G: 255, A: 255}))); err == nil {
		t.Fatal("different aspect ratio accepted")
	}
}

func TestProductMaskProviderMultipartCarriesActualPNGAndOriginalDimensions(t *testing.T) {
	original := maskTestPNG(t, 12, 8, maskSolid(color.NRGBA{R: 255, A: 255}))
	mask := maskTestPNG(t, 12, 8, func(x, y int) color.NRGBA {
		if x < 4 {
			return color.NRGBA{}
		}
		return color.NRGBA{A: 255}
	})
	calls := 0
	client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.URL.Path != "/v1/images/edits" {
			t.Fatalf("wrong route %s", req.URL.Path)
		}
		if err := req.ParseMultipartForm(1 << 20); err != nil {
			t.Fatal(err)
		}
		defer req.MultipartForm.RemoveAll()
		if req.FormValue("size") != "12x8" || req.FormValue("n") != "1" {
			t.Fatal("provider did not retain original dimensions/single output")
		}
		for name, want := range map[string][]byte{"image[]": original, "mask": mask} {
			files := req.MultipartForm.File[name]
			if len(files) != 1 || files[0].Header.Get("Content-Type") != "image/png" {
				t.Fatalf("missing PNG %s", name)
			}
			file, err := files[0].Open()
			if err != nil {
				t.Fatal(err)
			}
			got, err := io.ReadAll(file)
			file.Close()
			if err != nil || !bytes.Equal(got, want) {
				t.Fatalf("%s bytes changed", name)
			}
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"data":[{"b64_json":"` + base64.StdEncoding.EncodeToString(original) + `"}]}`))}, nil
	})}
	p := &imageProtocolTransport{baseURL: "https://fixture.invalid", apiKey: "fixture-key", model: "fixture-model", protocol: "openai_images", client: client}
	_, err := p.Submit(context.Background(), map[string]any{"prompt": "change only selected area", "aspectRatio": "3:4", "resolution": "4K", "maskAssetId": "mask", "sourceImages": []map[string]string{{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(original)}}, "sourceMask": map[string]string{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(mask)}})
	if err != nil || calls != 1 {
		t.Fatal("masked edit failed", err, calls)
	}
}

func TestProductMaskRequiresVerifiedModelAndSupportedProtocol(t *testing.T) {
	input := map[string]any{"maskAssetId": "mask", "aspectRatio": "1:1", "resolution": "2K"}
	capabilities := defaultModelCapabilities()
	if err := validateModelParameters(capabilities, input); err == nil {
		t.Fatal("unverified public model accepted mask")
	}
	capabilities.MaskEditing = true
	if err := validateModelParameters(capabilities, input); err != nil {
		t.Fatal("verified model rejected", err)
	}
	for _, in := range []map[string]any{input, {"sourceMask": map[string]string{"mime": "image/png", "data": "ignored"}}} {
		if err := validateImageProtocolParameters("openai_chat", in); err == nil {
			t.Errorf("openai_chat accepted mask")
		}
	}
	for _, protocol := range []string{"openai_images", "gemini_native"} {
		if err := validateImageProtocolParameters(protocol, input); err != nil {
			t.Fatalf("%s rejected mask: %v", protocol, err)
		}
	}
}

func TestGeminiMaskEditRejects4KResolutionBeforeUpstream(t *testing.T) {
	original := maskTestPNG(t, 4, 2, maskSolid(color.NRGBA{R: 255, A: 255}))
	mask := maskTestPNG(t, 4, 2, func(x, y int) color.NRGBA {
		if x < 2 {
			return color.NRGBA{}
		}
		return color.NRGBA{A: 255}
	})
	baseInput := func(resolution string) map[string]any {
		return map[string]any{"maskAssetId": "mask", "aspectRatio": "1:1", "resolution": resolution}
	}
	for name, input := range map[string]map[string]any{
		"maskAssetId": baseInput("4K"),
		"sourceMask":  {"sourceMask": map[string]string{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(mask)}, "aspectRatio": "1:1", "resolution": "4K"},
	} {
		if err := validateImageProtocolParameters("gemini_native", input); err == nil {
			t.Fatalf("gemini_native accepted 4K %s edit", name)
		}
	}
	for _, resolution := range []string{"1K", "2K"} {
		if err := validateImageProtocolParameters("gemini_native", baseInput(resolution)); err != nil {
			t.Fatalf("gemini_native rejected %s mask edit: %v", resolution, err)
		}
	}
	if err := validateImageProtocolParameters("openai_images", baseInput("4K")); err != nil {
		t.Fatalf("openai_images rejected 4K mask edit: %v", err)
	}
	calls := 0
	client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		calls++
		return jsonResponse(request, `{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"aW1hZ2U="}}]}}]}`), nil
	})}
	p := &imageProtocolTransport{baseURL: "https://provider.example", apiKey: "test-key", model: "gemini-nano-banana-3", protocol: "gemini_native", client: client}
	_, err := p.Submit(context.Background(), map[string]any{
		"prompt":       "change selected area",
		"aspectRatio":  "1:1",
		"resolution":   "4K",
		"maskAssetId":  "mask",
		"sourceImages": []map[string]string{{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(original)}},
		"sourceMask":   map[string]string{"mime": "image/png", "data": base64.StdEncoding.EncodeToString(mask)},
	})
	if err == nil || calls != 0 {
		t.Fatalf("gemini 4K mask edit reached upstream: err=%v calls=%d", err, calls)
	}
}

func TestProductMaskFieldsRequirePairedSingleImageEdit(t *testing.T) {
	valid := func() map[string]any {
		return map[string]any{"mode": "general", "productId": "product", "productVersion": float64(1), "productPurpose": "main", "parentAssetId": "parent", "maskAssetId": "mask", "count": float64(1)}
	}
	for _, name := range []string{"missing product", "missing parent", "missing mask", "multiple outputs"} {
		t.Run(name, func(t *testing.T) {
			input := valid()
			switch name {
			case "missing product":
				delete(input, "productId")
			case "missing parent":
				delete(input, "parentAssetId")
			case "missing mask":
				delete(input, "maskAssetId")
			case "multiple outputs":
				input["count"] = float64(2)
			}
			if err := validateProductGenerationFields(input); err == nil {
				t.Fatal("invalid edit fields accepted")
			}
		})
	}
	if err := validateProductGenerationFields(valid()); err != nil {
		t.Fatal(err)
	}
}

func TestExtendedCapabilitiesValidateModelAndProtocol(t *testing.T) {
	base := defaultModelCapabilities()
	transparentInput := map[string]any{"background": "transparent", "aspectRatio": "1:1", "resolution": "2K"}
	opaqueInput := map[string]any{"background": "opaque", "aspectRatio": "1:1", "resolution": "2K"}
	upscaleInput := map[string]any{"imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "referenceAssetIds": []any{"asset-1"}}
	qualityInput := map[string]any{"quality": "high", "aspectRatio": "1:1", "resolution": "2K"}

	if err := validateModelParameters(base, transparentInput); err == nil {
		t.Fatal("model without transparentBackground accepted transparent request")
	}
	if err := validateModelParameters(base, opaqueInput); err == nil {
		t.Fatal("model without transparentBackground accepted opaque request")
	}
	if err := validateModelParameters(base, upscaleInput); err == nil {
		t.Fatal("model without upscale accepted upscale request")
	}
	if err := validateModelParameters(base, qualityInput); err == nil {
		t.Fatal("model without quality accepted quality request")
	}

	base.TransparentBackground = true
	base.Upscale = true
	base.Quality = "high"
	if err := validateModelParameters(base, transparentInput); err != nil {
		t.Fatalf("model with transparentBackground rejected transparent request: %v", err)
	}
	if err := validateModelParameters(base, opaqueInput); err != nil {
		t.Fatalf("model with transparentBackground rejected opaque request: %v", err)
	}
	if err := validateModelParameters(base, upscaleInput); err != nil {
		t.Fatalf("model with upscale rejected upscale request: %v", err)
	}
	if err := validateModelParameters(base, qualityInput); err != nil {
		t.Fatalf("model with quality rejected quality request: %v", err)
	}
	for name, input := range map[string]map[string]any{
		"multiple outputs": {"imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "referenceAssetIds": []any{"asset-1"}, "count": float64(2)},
		"multiple images":  {"imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "referenceAssetIds": []any{"asset-1", "asset-2"}},
		"no image":         {"imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K"},
		"mask":             {"imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "referenceAssetIds": []any{"asset-1"}, "maskAssetId": "mask"},
		"background":       {"imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "referenceAssetIds": []any{"asset-1"}, "background": "transparent"},
		"quality":          {"imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "referenceAssetIds": []any{"asset-1"}, "quality": "high"},
	} {
		if err := validateModelParameters(base, input); err == nil {
			t.Fatalf("upscale accepted %s", name)
		}
	}

	if err := validateImageProtocolParameters("openai_chat", transparentInput); err == nil {
		t.Fatal("openai_chat accepted transparent background")
	}
	if err := validateImageProtocolParameters("openai_chat", opaqueInput); err == nil {
		t.Fatal("openai_chat accepted opaque background")
	}
	for _, protocol := range []string{"openai_images", "gemini_native"} {
		if err := validateImageProtocolParameters(protocol, transparentInput); err != nil {
			t.Fatalf("%s rejected transparent background: %v", protocol, err)
		}
		if err := validateImageProtocolParameters(protocol, opaqueInput); err != nil {
			t.Fatalf("%s rejected opaque background: %v", protocol, err)
		}
	}
	for _, protocol := range []string{"openai_chat", "openai_images"} {
		if err := validateImageProtocolParameters(protocol, upscaleInput); err == nil {
			t.Fatalf("%s accepted upscale", protocol)
		}
	}
	if err := validateImageProtocolParameters("gemini_native", upscaleInput); err != nil {
		t.Fatalf("gemini_native rejected upscale: %v", err)
	}
	if err := validateImageProtocolParameters("openai_chat", qualityInput); err == nil {
		t.Fatal("openai_chat accepted quality")
	}
	if err := validateImageProtocolParameters("gemini_native", qualityInput); err == nil {
		t.Fatal("gemini_native accepted quality")
	}
	if err := validateImageProtocolParameters("openai_images", qualityInput); err != nil {
		t.Fatalf("openai_images rejected quality: %v", err)
	}
}

func TestUpscaleGenerationInputValidation(t *testing.T) {
	base := func() map[string]any {
		return map[string]any{"mode": "general", "prompt": "enlarge", "aspectRatio": "1:1", "resolution": "2K", "referenceAssetIds": []any{"asset-1"}, "imageTask": "upscale"}
	}
	if err := validateGenerationInput(base()); err != nil {
		t.Fatalf("valid upscale input rejected: %v", err)
	}
	noPrompt := base()
	delete(noPrompt, "prompt")
	if err := validateGenerationInput(noPrompt); err != nil {
		t.Fatalf("upscale without prompt rejected: %v", err)
	}
	productPending := map[string]any{"mode": "general", "prompt": "enlarge", "aspectRatio": "1:1", "resolution": "2K", "productId": "product", "productVersion": float64(1), "productPurpose": "main", "productInstructions": "enlarge", "imageTask": "upscale"}
	if err := validateGenerationInput(productPending); err != nil {
		t.Fatalf("product upscale before hydration rejected: %v", err)
	}
	for name, mutate := range map[string]func(map[string]any){
		"count":      func(in map[string]any) { in["count"] = float64(2) },
		"two images": func(in map[string]any) { in["referenceAssetIds"] = []any{"asset-1", "asset-2"} },
		"no image":   func(in map[string]any) { in["referenceAssetIds"] = []any{} },
		"mask":       func(in map[string]any) { in["maskAssetId"] = "mask" },
		"parent":     func(in map[string]any) { in["parentAssetId"] = "parent" },
		"background": func(in map[string]any) { in["background"] = "transparent" },
		"quality":    func(in map[string]any) { in["quality"] = "high" },
		"commerce mode": func(in map[string]any) {
			in["mode"] = "commerce"
			in["taskType"] = "product-retouch"
			in["productAssetIds"] = []any{"asset-1"}
		},
		"invalid task":    func(in map[string]any) { in["imageTask"] = "resize" },
		"invalid bg":      func(in map[string]any) { in["background"] = "green" },
		"invalid qual":    func(in map[string]any) { in["quality"] = "ultra" },
		"non-string bg":   func(in map[string]any) { in["background"] = true },
		"non-string qual": func(in map[string]any) { in["quality"] = float64(2) },
	} {
		input := base()
		mutate(input)
		if err := validateGenerationInput(input); err == nil {
			t.Fatalf("invalid upscale input accepted: %s", name)
		}
	}
	normalized := map[string]any{"mode": "general", "prompt": "photo", "background": "AUTO", "imageTask": "generate", "quality": "auto"}
	if err := validateGenerationInput(normalized); err != nil {
		t.Fatalf("neutral capability values rejected: %v", err)
	}
	for _, key := range []string{"background", "imageTask", "quality"} {
		if _, exists := normalized[key]; exists {
			t.Fatalf("neutral %s was not removed: %#v", key, normalized)
		}
	}
	upper := map[string]any{"mode": "general", "prompt": "photo", "background": "Transparent", "quality": "HIGH"}
	if err := validateGenerationInput(upper); err != nil {
		t.Fatalf("mixed-case capability values rejected: %v", err)
	}
	if upper["background"] != "transparent" || upper["quality"] != "high" {
		t.Fatalf("capability values not normalized: %#v", upper)
	}
}

func TestUpscaleRejectsClothingAssetsAndCountsMatchHydration(t *testing.T) {
	caps := defaultModelCapabilities()
	caps.Upscale = true
	invalidInputs := []map[string]any{
		{"mode": "general", "prompt": "enlarge", "imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "modelAssetId": "model"},
		{"mode": "general", "prompt": "enlarge", "imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "sceneAssetId": "scene"},
		{"mode": "general", "prompt": "enlarge", "imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "referenceAssetIds": []any{"asset-1"}, "modelAssetId": "model"},
		{"mode": "general", "prompt": "photo", "modelAssetId": "model"},
		{"mode": "general", "prompt": "photo", "sceneAssetId": "scene"},
		{"mode": "commerce", "taskType": "product-main", "productAssetIds": []any{"asset-1"}, "modelAssetId": "model"},
		{"mode": "commerce", "taskType": "product-main", "productAssetIds": []any{"asset-1"}, "sceneAssetId": "scene"},
	}
	for _, input := range invalidInputs {
		if err := validateGenerationInput(input); err == nil {
			t.Fatalf("accepted clothing asset field outside clothing-set: %#v", input)
		}
	}
	for _, input := range []map[string]any{
		{"imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "modelAssetId": "model"},
		{"imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "sceneAssetId": "scene"},
		{"imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "referenceAssetIds": []any{"asset-1"}, "modelAssetId": "model"},
	} {
		if err := validateModelParameters(caps, input); err == nil {
			t.Fatalf("model parameters accepted upscale clothing asset: %#v", input)
		}
		if err := validateImageProtocolParameters("gemini_native", input); err == nil {
			t.Fatalf("protocol parameters accepted upscale clothing asset: %#v", input)
		}
	}
	valid := map[string]any{"mode": "general", "prompt": "enlarge", "imageTask": "upscale", "aspectRatio": "1:1", "resolution": "2K", "referenceAssetIds": []any{"asset-1"}}
	if err := validateGenerationInput(valid); err != nil {
		t.Fatalf("valid upscale rejected: %v", err)
	}
	if err := validateModelParameters(caps, valid); err != nil {
		t.Fatalf("valid upscale model parameters rejected: %v", err)
	}
	if err := validateImageProtocolParameters("gemini_native", valid); err != nil {
		t.Fatalf("valid upscale protocol parameters rejected: %v", err)
	}
	if count := inputImageCount(map[string]any{"taskType": "clothing-set", "modelAssetId": "model", "sceneAssetId": "scene"}); count != 2 {
		t.Fatalf("clothing-set input image count = %d, want 2", count)
	}
	if count := inputImageCount(map[string]any{"modelAssetId": "model", "sceneAssetId": "scene"}); count != 0 {
		t.Fatalf("general input image count = %d, want 0", count)
	}
	if hasInputImages(map[string]any{"modelAssetId": "model"}) {
		t.Fatal("general input counted clothing assets as hydrated images")
	}
	if !hasInputImages(map[string]any{"taskType": "clothing-set", "modelAssetId": "model"}) {
		t.Fatal("clothing input did not count model asset")
	}
}

func TestFrozenModelParametersSnapshot(t *testing.T) {
	caps := modelCapabilities{Quality: "high"}
	params := frozenModelParameters(caps, map[string]any{"aspectRatio": "3:4", "resolution": "2K", "background": "Transparent", "quality": "low"}, 2)
	if params["aspectRatio"] != "3:4" || params["resolution"] != "2K" || params["count"] != 2 || params["background"] != "transparent" || params["quality"] != "low" {
		t.Fatalf("unexpected frozen params %#v", params)
	}
	if _, exists := params["imageTask"]; exists {
		t.Fatalf("generate task leaked imageTask: %#v", params)
	}
	defaulted := frozenModelParameters(caps, map[string]any{"aspectRatio": "1:1", "resolution": "2K"}, 1)
	if defaulted["quality"] != "high" {
		t.Fatalf("model quality default not frozen: %#v", defaulted)
	}
	upscale := frozenModelParameters(caps, map[string]any{"aspectRatio": "1:1", "resolution": "4K", "imageTask": "upscale"}, 1)
	if upscale["imageTask"] != "upscale" {
		t.Fatalf("upscale task not frozen: %#v", upscale)
	}
	if _, exists := upscale["quality"]; exists {
		t.Fatalf("quality leaked into upscale snapshot: %#v", upscale)
	}
}
