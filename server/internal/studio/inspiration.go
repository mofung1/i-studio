package studio

import (
	"io"
	"net/http"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	objectstore "github.com/istudio/server/internal/storage"
)

type inspirationPromptRow struct {
	SubmissionID      string `json:"submissionId,omitempty"`
	Instructions      string `json:"instructions,omitempty"`
	RequiresReference bool   `json:"requiresReference,omitempty"`
	ID                string `json:"id"`
	Title             string `json:"title"`
	Category          string `json:"category"`
	Prompt            string `json:"prompt"`
	Source            string `json:"source"`
	ImageURL          string `json:"imageUrl"`
	Width             int    `json:"width"`
	Height            int    `json:"height"`
	SortOrder         int    `json:"sortOrder"`
	Enabled           bool   `json:"enabled"`
}

// Visitors see enabled prompts; signed-in management also includes disabled rows.
func (s *Service) inspirationPrompts(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodPost {
		s.saveInspirationPrompt(w, r, "")
		return
	}
	if r.Method != http.MethodGet {
		s.error(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "不支持的请求方法")
		return
	}
	includeDisabled := r.URL.Query().Get("includeDisabled") == "true"
	if includeDisabled && !s.requireSettingsUser(w, r) {
		return
	}
	if s.db == nil {
		if includeDisabled {
			s.error(w, 503, "INSPIRATION_DATABASE_REQUIRED", "灵感提示词管理需要连接 PostgreSQL 数据库")
			return
		}
		s.json(w, 200, map[string]any{"prompts": []any{}, "categories": []any{}, "page": 1, "pageSize": 24, "total": 0})
		return
	}

	category := strings.TrimSpace(r.URL.Query().Get("category"))
	categoryQuery := strings.TrimSpace(r.URL.Query().Get("categoryQuery"))
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	page := clampInt(parseQueryInt(r.URL.Query().Get("page"), 1), 1, 200)
	pageSize := clampInt(parseQueryInt(r.URL.Query().Get("pageSize"), 24), 1, 60)
	if includeDisabled {
		page = max(1, parseQueryInt(r.URL.Query().Get("page"), 1))
		pageSize = clampInt(parseQueryInt(r.URL.Query().Get("pageSize"), 20), 1, 100)
	}

	where := "WHERE enabled = true"
	if includeDisabled {
		where = "WHERE true"
		if status := r.URL.Query().Get("status"); status == "enabled" {
			where += " AND enabled=true"
		} else if status == "disabled" {
			where += " AND enabled=false"
		}
	}
	args := []any{}
	if category != "" {
		where += " AND category = $" + strconv.Itoa(len(args)+1)
		args = append(args, category)
	}
	if categoryQuery != "" {
		where += " AND category ILIKE $" + strconv.Itoa(len(args)+1)
		args = append(args, "%"+categoryQuery+"%")
	}
	if query != "" {
		// 标题、分类、提示词和来源模糊匹配，大小写不敏感。
		where += " AND (title ILIKE $" + strconv.Itoa(len(args)+1) +
			" OR category ILIKE $" + strconv.Itoa(len(args)+1) +
			" OR prompt ILIKE $" + strconv.Itoa(len(args)+1) +
			" OR source ILIKE $" + strconv.Itoa(len(args)+1) + ")"
		args = append(args, "%"+query+"%")
	}

	var total int
	countSQL := "SELECT count(*) FROM inspiration_prompts " + where
	if err := s.db.QueryRow(countSQL, args...).Scan(&total); err != nil {
		s.error(w, 500, "INSPIRATION_STORAGE_ERROR", "灵感库查询失败")
		return
	}

	if includeDisabled {
		page = min(page, max(1, (total+pageSize-1)/pageSize))
	}
	offset := (page - 1) * pageSize
	querySQL := "SELECT " + inspirationPromptColumns + " FROM inspiration_prompts " + where +
		" ORDER BY created_at DESC, sort_order DESC, id DESC LIMIT $" + strconv.Itoa(len(args)+1) + " OFFSET $" + strconv.Itoa(len(args)+2)
	rows, err := s.db.Query(querySQL, append(args, pageSize, offset)...)
	if err != nil {
		s.error(w, 500, "INSPIRATION_STORAGE_ERROR", "灵感库查询失败")
		return
	}
	defer rows.Close()

	list := []inspirationPromptRow{}
	for rows.Next() {
		row, err := scanInspirationPrompt(rows)
		if err != nil {
			s.error(w, 500, "INSPIRATION_STORAGE_ERROR", "灵感库查询失败")
			return
		}
		list = append(list, row)
	}
	if err := rows.Err(); err != nil {
		s.error(w, 500, "INSPIRATION_STORAGE_ERROR", "灵感库查询失败")
		return
	}
	rows.Close()
	if err := s.resolvePublicInspirationImages(list); err != nil {
		s.error(w, 503, "STORAGE_UNAVAILABLE", "图片存储配置暂时不可用")
		return
	}

	s.json(w, 200, map[string]any{
		"prompts":  list,
		"page":     page,
		"pageSize": pageSize,
		"total":    total,
	})
}

// Public lists show categories with enabled prompts; management also sees empty categories.
func (s *Service) inspirationCategories(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	switch r.Method {
	case http.MethodGet:
		s.listInspirationCategories(w, r)
	case http.MethodPost:
		s.editInspirationCategory(w, r, "")
	default:
		s.error(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "不支持的请求方法")
	}
}

// All images use the same active backend storage configuration.
func inspirationImageURL(imageKey string) string {
	return "/v1/inspiration/images/" + imageKey
}

// Public links do not expire and can be used directly by lazy-loaded covers.
// Private configurations keep a stable API URL and sign when the image loads.
func (s *Service) resolvePublicInspirationImages(rows []inspirationPromptRow) error {
	router, ok := s.storage.(*objectstore.Router)
	if !ok || len(rows) == 0 {
		return nil
	}
	signer, err := router.DownloadSigner()
	if err != nil {
		return err
	}
	cloud, ok := signer.(*objectstore.Cloud)
	if !ok || !cloud.PublicDownloads() {
		return nil
	}
	for i := range rows {
		key := strings.TrimPrefix(rows[i].ImageURL, "/v1/inspiration/images/")
		if key == "" {
			continue
		}
		object, ok := publicInspirationKey(key)
		if !ok {
			continue
		}
		object, err = objectstore.RelativeKey(object)
		if err != nil {
			return err
		}
		rows[i].ImageURL, err = cloud.SignedURL(object, 5*time.Minute)
		if err != nil {
			return err
		}
	}
	return nil
}

// inspirationImage 返回本地存储的案例图。公开只读，长期缓存。
func (s *Service) inspirationImage(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimPrefix(r.URL.Path, "/v1/inspiration/images/")
	storageKey, ok := publicInspirationKey(key)
	if !ok {
		s.error(w, 404, "INSPIRATION_IMAGE_NOT_FOUND", "图片不存在")
		return
	}

	community := communityInspirationKey(storageKey)
	if community {
		w.Header().Set("Cache-Control", "no-store")
		var published bool
		if s.db == nil || s.db.QueryRowContext(r.Context(), "SELECT EXISTS(SELECT 1 FROM inspiration_prompts WHERE image_key=$1 AND enabled=true AND submission_id IS NOT NULL)", storageKey).Scan(&published) != nil || !published {
			s.error(w, 404, "INSPIRATION_IMAGE_NOT_FOUND", "图片不存在")
			return
		}
	}
	if s.redirectStoredObject(w, r, storageKey) {
		return
	}
	file, err := s.storage.Open(storageKey)
	if err != nil {
		s.error(w, 404, "INSPIRATION_IMAGE_NOT_FOUND", "图片不存在")
		return
	}
	defer file.Close()
	w.Header().Set("Content-Type", inspirationImageMime(filepath.Ext(key)))
	if !community {
		w.Header().Set("Cache-Control", "public, max-age=86400")
	}
	_, _ = io.Copy(w, file)
}

// Cloud references must stay inside the same public namespace as local covers.
// Never sign or open an arbitrary object through this unauthenticated endpoint.
func publicInspirationKey(key string) (string, bool) {
	if key == "" || path.Clean(key) != key || strings.HasPrefix(key, "/") || strings.ContainsAny(key, "\\\x00") {
		return "", false
	}
	object := key
	if strings.HasPrefix(key, "@storage/") {
		profile, remainder, ok := strings.Cut(strings.TrimPrefix(key, "@storage/"), "/")
		if !ok || profile == "" || !strings.HasPrefix(remainder, "inspiration/") {
			return "", false
		}
		object = remainder
	} else if !strings.HasPrefix(object, "inspiration/") {
		key = "inspiration/" + object
	}
	if strings.HasPrefix(object, "../") || inspirationImageMime(path.Ext(object)) == "application/octet-stream" {
		return "", false
	}
	return key, true
}

func inspirationImageMime(ext string) string {
	switch strings.ToLower(ext) {
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	default:
		return "application/octet-stream"
	}
}

func clampInt(value, min_, max_ int) int {
	if value < min_ {
		return min_
	}
	if value > max_ {
		return max_
	}
	return value
}

func parseQueryInt(raw string, fallback int) int {
	value, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil {
		return fallback
	}
	return value
}
