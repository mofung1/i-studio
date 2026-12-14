package studio

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/istudio/server/internal/domain"
	objectstore "github.com/istudio/server/internal/storage"
)

func clothingFixture(mode string, counts map[string]int) map[string]any {
	input := map[string]any{"mode": "commerce", "taskType": "clothing-set", "productAssetIds": []string{"garment"}, "clothingMode": mode, "moduleCounts": counts, "clothingPlan": baseClothingPlan(mode, counts, "").Shots}
	total := 0
	for _, n := range counts {
		total += n
	}
	input["count"] = total
	if mode == "model" {
		input["modelAssetId"] = "model"
		input["sceneAssetId"] = "scene"
	}
	raw, _ := json.Marshal(input)
	var parsed map[string]any
	_ = json.Unmarshal(raw, &parsed)
	return parsed
}

func TestClothingValidation(t *testing.T) {
	for _, mode := range []string{"product", "model"} {
		counts := map[string]int{"clothing-front": 1, "clothing-detail": 2}
		if mode == "model" {
			counts = map[string]int{"clothing-model": 4}
		}
		if err := validateGenerationInput(clothingFixture(mode, counts)); err != nil {
			t.Fatalf("valid %s input: %v", mode, err)
		}
	}
	tests := []struct {
		name   string
		change func(map[string]any)
	}{
		{"missing model", func(v map[string]any) { v["clothingMode"] = "model"; delete(v, "modelAssetId") }},
		{"product with scene", func(v map[string]any) { v["sceneAssetId"] = "scene" }},
		{"product with generated model", func(v map[string]any) { v["clothingModelSource"] = "generated" }},
		{"wrong total", func(v map[string]any) { v["count"] = float64(4) }},
		{"fraction", func(v map[string]any) { v["moduleCounts"].(map[string]any)["clothing-front"] = 1.5 }},
		{"extra module", func(v map[string]any) { v["moduleCounts"].(map[string]any)["hero"] = float64(1) }},
		{"duplicate shot", func(v map[string]any) {
			shots := v["clothingPlan"].([]any)
			shots[1].(map[string]any)["id"] = shots[0].(map[string]any)["id"]
		}},
		{"empty description", func(v map[string]any) { v["clothingPlan"].([]any)[0].(map[string]any)["description"] = " " }},
		{"unexpected reference", func(v map[string]any) { v["referenceAssetIds"] = []any{"other"} }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			input := clothingFixture("product", map[string]int{"clothing-front": 1, "clothing-detail": 1})
			tt.change(input)
			if validateGenerationInput(input) == nil {
				t.Fatal("accepted invalid clothing plan")
			}
		})
	}
	if _, err := validateClothingCounts("product", map[string]int{"clothing-front": 4, "clothing-back": 4, "clothing-3d": 4, "clothing-detail": 4, "clothing-selling": 1}); err == nil {
		t.Fatal("accepted more than 16")
	}
}

func TestClothingGeneratedModelSource(t *testing.T) {
	input := clothingFixture("model", map[string]int{"clothing-model": 2})
	delete(input, "modelAssetId")
	if validateGenerationInput(input) == nil {
		t.Fatal("an ordinary model task still requires a model photo")
	}
	for _, invalid := range []any{nil, 1, "other"} {
		input["clothingModelSource"] = invalid
		if validateGenerationInput(input) == nil {
			t.Fatal("accepted invalid model source", invalid)
		}
	}
	input["clothingModelSource"] = "generated"
	if err := validateGenerationInput(input); err != nil {
		t.Fatal(err)
	}
	input["modelAssetId"] = "model"
	if validateGenerationInput(input) == nil {
		t.Fatal("accepted conflicting model sources")
	}
}

func TestClothingGeneratedModelUsesFirstDeliveryForNextAngle(t *testing.T) {
	s, model, _ := operationTestServer(t)
	s.storage = objectstore.NewLocal(s.storageRoot)
	garment := materialPNG(t, 155)
	garmentID := uploadMaterial(t, s, "member", garment)
	input := clothingFixture("model", map[string]int{"clothing-model": 2})
	delete(input, "modelAssetId")
	delete(input, "sceneAssetId")
	input["productAssetIds"] = []any{garmentID}
	input["clothingModelSource"] = "generated"
	input["endpointId"], input["aspectRatio"] = model, "3:4"
	shots := input["clothingPlan"].([]any)
	shots[0].(map[string]any)["description"] = "正面站立"
	shots[1].(map[string]any)["description"] = "从侧面拍摄"
	job, _, err := s.reserveGeneration(t.Context(), "member", "clothing-duo", 125, input)
	if err != nil {
		t.Fatal(err)
	}
	firstImage := siteLogoBytes(t, "png")
	preview, err := generateAssetPreview(context.Background(), firstImage, 768)
	if err != nil {
		t.Fatal(err)
	}
	calls := 0
	s.provider = &deliveryTestProvider{submit: func(ctx context.Context, request map[string]any) (providerTask, error) {
		calls++
		sources, prompt := sourceImages(request), promptForInput(request)
		if len(sources) != calls || sources[0]["role"] != "garment" || sources[0]["data"] != base64.StdEncoding.EncodeToString(garment) {
			t.Fatal("garment or reference count changed", calls)
		}
		if !strings.Contains(prompt, "虚拟成年模特") || strings.Contains(prompt, "上传模特") {
			t.Fatal("incompatible model directions", prompt)
		}
		if calls == 1 && !strings.Contains(prompt, "正面站立") {
			t.Fatal("missing first shot direction")
		}
		if calls == 2 && (sources[1]["role"] != "generated-model" || sources[1]["mime"] != "image/jpeg" ||
			sources[1]["data"] != base64.StdEncoding.EncodeToString(preview) ||
			!strings.Contains(prompt, "参考图片 2：首张上身成片") || !strings.Contains(prompt, "从侧面拍摄")) {
			t.Fatal("side view lost the first model or its own shooting direction")
		}
		return providerTask{Images: []string{"data:image/png;base64," + base64.StdEncoding.EncodeToString(firstImage)}}, nil
	}}
	q := &taskQueue{server: s}
	q.processTask(job.ID)
	q.processTask(job.ID)
	assertDeliverySettlement(t, s, job.ID, "succeeded", 2, 2)
	if calls != 2 {
		t.Fatal("unexpected submission count", calls)
	}
}

func TestClothingRedoSideUsesSavedFrontModelAndChargesOneImage(t *testing.T) {
	s, model, _ := operationTestServer(t)
	s.storage = objectstore.NewLocal(s.storageRoot)
	garment := materialPNG(t, 50)
	front := materialPNG(t, 155)
	side := materialPNG(t, 240)
	garmentID := uploadMaterial(t, s, "member", garment)
	frontID := uploadMaterial(t, s, "member", front)
	sideID := uploadMaterial(t, s, "member", side)
	input := clothingFixture("model", map[string]int{"clothing-model": 1})
	delete(input, "modelAssetId")
	delete(input, "sceneAssetId")
	input["productAssetIds"] = []any{garmentID}
	input["clothingModelSource"] = "generated"
	input["endpointId"], input["aspectRatio"] = model, "3:4"
	input["redoSourceTaskId"] = "previous-suite"
	input["redoSourceAssetId"], input["redoModelAssetId"] = sideID, frontID
	input["redoInstructions"] = "让手臂稍向后"
	input["clothingPlan"].([]any)[0].(map[string]any)["description"] = "从侧面拍摄"
	job, _, err := s.reserveGeneration(t.Context(), "member", "redo-side-worker", 125, input)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{frontID, sideID} {
		w := libraryHTTP(t, s, http.MethodDelete, "/v1/assets/"+id, "member", "")
		if w.Code != http.StatusConflict {
			t.Fatalf("active redo reference was not protected: %d", w.Code)
		}
	}

	wantFront, err := generationReferencePreview(context.Background(), front, generatedModelRole)
	if err != nil {
		t.Fatal(err)
	}
	wantSide, err := generationReferencePreview(context.Background(), side, redoResultRole)
	if err != nil {
		t.Fatal(err)
	}
	calls := 0
	s.provider = &deliveryTestProvider{submit: func(_ context.Context, request map[string]any) (providerTask, error) {
		calls++
		wantSources := []map[string]string{
			{"role": "garment", "mime": "image/png", "data": base64.StdEncoding.EncodeToString(garment)},
			wantFront,
			wantSide,
		}
		if !reflect.DeepEqual(sourceImages(request), wantSources) {
			t.Fatal("redo must use garment original, saved front model and selected side image")
		}
		prompt := promptForInput(request)
		for _, direction := range []string{"从侧面拍摄", "让手臂稍向后", "首张上身成片", "本次重做的上身成片"} {
			if !strings.Contains(prompt, direction) {
				t.Fatalf("redo prompt lost %q", direction)
			}
		}
		return providerTask{Images: []string{"data:image/png;base64," + base64.StdEncoding.EncodeToString(side)}}, nil
	}}
	q := &taskQueue{server: s}
	q.processTask(job.ID)
	q.processTask(job.ID)
	assertDeliverySettlement(t, s, job.ID, "succeeded", 1, 1)
	if calls != 1 {
		t.Fatalf("expected one provider request, got %d", calls)
	}
}

type clothingBatchProvider struct {
	batchProvider
	ids []string
}

func (p *clothingBatchProvider) Submit(ctx context.Context, input map[string]any) (providerTask, error) {
	p.ids = append(p.ids, stringValue(input["taskId"], ""))
	return p.batchProvider.Submit(ctx, input)
}

func TestClothingConfirmedPlanControlsEachRequest(t *testing.T) {
	for _, failAt := range []int{0, 2} {
		provider := &clothingBatchProvider{batchProvider: batchProvider{failAt: failAt}}
		q := &taskQueue{server: &Service{tasks: map[string]domain.GenerationTask{}, provider: provider}}
		input := clothingFixture("product", map[string]int{"clothing-front": 1, "clothing-detail": 1})
		// Confirmed order and custom descriptions must take precedence over sorted module keys.
		shots := input["clothingPlan"].([]any)
		shots[0], shots[1] = shots[1], shots[0]
		shots[0].(map[string]any)["description"] = "用户确认的袖口近景"
		input["taskId"] = "original"
		input["moduleHint"] = "original-hint"
		images, modules, err := q.generateBatches("group", input)
		if failAt == 0 {
			if err != nil || len(images) != 2 || !reflect.DeepEqual(modules, []string{"clothing-detail", "clothing-front"}) {
				t.Fatalf("generation: %v %v %v", images, modules, err)
			}
		} else if err == nil || len(images) != 1 || len(modules) != 1 || !strings.Contains(err.Error(), "正面精修") {
			t.Fatalf("lost partial result: %v %v %v", images, modules, err)
		}
		if provider.hints[0] != "用户确认的袖口近景" || !reflect.DeepEqual(provider.ids, []string{"group-clothing-1", "group-clothing-2"}) {
			t.Fatalf("wrong per-shot request: %v %v", provider.hints, provider.ids)
		}
		for _, n := range provider.counts {
			if n != 1 {
				t.Fatal("each shot must request one image")
			}
		}
		if intValue(input["count"], 0) != 2 || input["taskId"] != "original" || input["moduleHint"] != "original-hint" {
			t.Fatal("queue changed confirmed task input")
		}
	}
}

func clothingAnalysisRequest(t *testing.T, token, mode string, model, scene bool) *http.Request {
	t.Helper()
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	counts := map[string]int{"clothing-back": 1}
	if mode == "model" {
		counts = map[string]int{"clothing-model": 2}
	}
	raw, _ := json.Marshal(counts)
	for key, value := range map[string]string{"clothingMode": mode, "moduleCounts": string(raw), "clothingStyle": "natural", "aspectRatio": "3:4", "platform": "taobao", "outputLanguage": "none", "requirements": "保持蓝色领口"} {
		_ = writer.WriteField(key, value)
	}
	keys := []string{"garmentImages"}
	if model {
		keys = append(keys, "modelImage")
	}
	if scene {
		keys = append(keys, "sceneImage")
	}
	for _, key := range keys {
		part, err := writer.CreateFormFile(key, "photo.png")
		if err != nil {
			t.Fatal(err)
		}
		_, _ = part.Write([]byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a})
	}
	_ = writer.Close()
	req := httptest.NewRequest(http.MethodPost, "/v1/clothing/plan", body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	return req
}

func TestClothingAnalysisRolesAndInvalidAI(t *testing.T) {
	expected := baseClothingPlan("model", map[string]int{"clothing-model": 2}, "")
	raw, _ := json.Marshal(expected)
	client := &fakePromptClient{reply: string(raw)}
	s := &Service{secret: []byte("test-secret"), promptClient: client}
	token := s.testToken(domain.User{ID: "user-1", Username: "demo"})
	call := func(token, mode string, model, scene bool) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		s.clothingPlanHandler(rec, clothingAnalysisRequest(t, token, mode, model, scene))
		return rec
	}
	if rec := call(token, "model", true, true); rec.Code != 200 || client.images != 3 || !strings.Contains(client.lastText, "图片 2：模特参考") || !strings.Contains(client.lastText, "图片 3：场景参考") || !strings.Contains(client.lastText, "保持蓝色领口") {
		t.Fatalf("roles not respected: %d %s", rec.Code, rec.Body.String())
	}
	if rec := call("", "model", true, true); rec.Code != 401 {
		t.Fatal("analysis is not protected")
	}
	if rec := call(token, "model", false, false); rec.Code != 400 {
		t.Fatal("accepted missing model")
	}
	if rec := call(token, "product", true, false); rec.Code != 400 {
		t.Fatal("accepted model in product mode")
	}
	expected.Shots[0].ID = "unexpected"
	raw, _ = json.Marshal(expected)
	client.reply = string(raw)
	if rec := call(token, "model", true, false); rec.Code != 502 {
		t.Fatal("accepted changed AI shot IDs")
	}
	client.reply = "not json"
	if rec := call(token, "model", true, false); rec.Code != 502 {
		t.Fatal("accepted malformed AI response")
	}
	expected = baseClothingPlan("product", map[string]int{"clothing-back": 1}, "")
	expected.Warnings = nil
	raw, _ = json.Marshal(expected)
	client.reply = string(raw)
	rec := call(token, "product", false, false)
	var plan clothingPlan
	_ = json.Unmarshal(rec.Body.Bytes(), &plan)
	if rec.Code != 200 || len(plan.Warnings) == 0 {
		t.Fatal("back uncertainty was lost")
	}
}

func TestClothingAssetOwnershipRolesAndZip(t *testing.T) {
	db := isolatedTestDatabase(t)
	storage := objectstore.NewLocal(t.TempDir())
	s := &Service{db: db, storage: storage, secret: []byte("test-secret")}
	for _, uid := range []string{"owner", "other"} {
		if _, err := db.Exec("INSERT INTO users(id,username,password_hash) VALUES($1,$1,'x')", uid); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{"garment", "model", "scene", "foreign"} {
		uid := "owner"
		if id == "foreign" {
			uid = "other"
		}
		image := "image-" + id
		if _, err := db.Exec("INSERT INTO assets(id,user_id,filename,storage_key,mime,size_bytes) VALUES($1,$2,$1,$1,'image/png',$3)", id, uid, len(image)); err != nil {
			t.Fatal(err)
		}
		if err := storage.Save(id, strings.NewReader(image)); err != nil {
			t.Fatal(err)
		}
	}
	input := clothingFixture("model", map[string]int{"clothing-model": 2})
	if err := validateOwnedInput("owner", input, s.userOwnsProject, s.userOwnsAsset); err != nil {
		t.Fatal(err)
	}
	input["sceneAssetId"] = "foreign"
	if validateOwnedInput("owner", input, s.userOwnsProject, s.userOwnsAsset) == nil {
		t.Fatal("accepted another user's scene")
	}
	input["sceneAssetId"] = "scene"
	input["modelAssetId"] = "foreign"
	if validateOwnedInput("owner", input, s.userOwnsProject, s.userOwnsAsset) == nil {
		t.Fatal("accepted another user's model")
	}
	input["modelAssetId"] = "model"
	if err := s.attachSourceImages(input); err != nil {
		t.Fatal(err)
	}
	sources := sourceImages(input)
	if len(sources) != 3 || sources[0]["role"] != "garment" || sources[1]["role"] != "model" || sources[2]["role"] != "scene" {
		t.Fatalf("source roles: %v", sources)
	}
	input["moduleHint"] = "用户确认的侧面站姿"
	prompt := promptForInput(input)
	for _, text := range []string{"参考图片 1：服装原图", "参考图片 2：模特参考", "参考图片 3：场景参考", "用户确认的侧面站姿", "不新增"} {
		if !strings.Contains(prompt, text) {
			t.Fatalf("missing prompt policy %q: %s", text, prompt)
		}
	}
	if _, err := db.Exec(`INSERT INTO generation_tasks(id,user_id,status,input,result_images,result_modules) VALUES('group','owner','succeeded','{}','["/v1/assets/garment/content","/v1/assets/model/content"]','["clothing-front","clothing-detail"]')`); err != nil {
		t.Fatal(err)
	}
	download := func(uid string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/v1/generation/tasks/group/download", nil)
		if uid != "" {
			req.Header.Set("Authorization", "Bearer "+s.testToken(domain.User{ID: uid, Username: uid}))
		}
		rec := httptest.NewRecorder()
		s.taskByID(rec, req)
		return rec
	}
	rec := download("owner")
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "application/zip" {
		t.Fatalf("archive failed: %d %s", rec.Code, rec.Body.String())
	}
	archive, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
	if err != nil || len(archive.File) != 2 {
		t.Fatalf("archive %v", err)
	}
	for i, file := range archive.File {
		r, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, _ := io.ReadAll(r)
		r.Close()
		if !strings.HasPrefix(string(data), "image-") || !strings.HasPrefix(file.Name, []string{"01_正面精修", "02_细节特写"}[i]) {
			t.Fatalf("archive entry: %s %s", file.Name, data)
		}
	}
	if download("").Code != 401 || download("other").Code != 404 {
		t.Fatal("archive leaks other users' tasks")
	}
	if _, err := db.Exec(`UPDATE generation_tasks SET result_images='["/v1/assets/foreign/content"]' WHERE id='group'`); err != nil {
		t.Fatal(err)
	}
	if download("owner").Code != 404 {
		t.Fatal("archive leaks a foreign asset")
	}
}
