package studio

import (
	"encoding/json"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"
)

const (
	tracePayloadLimit = 48 << 10
	traceTextLimit    = 16 << 10
	traceRedacted     = "[已脱敏]"
)

var (
	traceURLPattern    = regexp.MustCompile(`(?i)\b(?:https?://|data:[^\s,]+,)[^\s<>"'，。；]+`)
	traceHeaderPattern = regexp.MustCompile(`(?i)\b(?:proxy[-_ ]?authorization|authorization|set[-_ ]?cookie|cookie)\s*["']?[ \t]*[:=][^\r\n]*`)
	traceBearerPattern = regexp.MustCompile(`(?i)\b(?:bearer|basic)\s+[^\s,;"'<>]+`)
	traceSecretPattern = regexp.MustCompile(`(?i)\b(?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|password|secret|signature)\s*["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;"'<>]+)`)
	traceKeyPattern    = regexp.MustCompile(`\b(?:sk-[A-Za-z0-9_-]{10,}|AIza[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b`)
	traceBlobPattern   = regexp.MustCompile(`[A-Za-z0-9+/_=-]{96,}`)
	traceCodePattern   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$`)
	traceKeyNormalizer = strings.NewReplacer("_", "", "-", "", " ", "")
)

func boundedTraceText(s string, size int) string {
	s = strings.ToValidUTF8(s, "�")
	if len(s) <= size {
		return s
	}
	for size > 0 && !utf8.RuneStart(s[size]) {
		size--
	}
	return s[:size] + "… [已截断]"
}

func safeTraceText(s, key string, size int) string {
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(s[:min(len(s), 32)])), "data:") {
		return traceRedacted
	}
	// Bound work before scanning. Allow enough room beyond the stored prefix to
	// recognize a credential or URL crossing the truncation boundary.
	if len(s) > traceTextLimit*2 {
		s = s[:traceTextLimit*2]
	}
	if key != "" {
		s = strings.ReplaceAll(s, key, traceRedacted)
	}
	s = traceHeaderPattern.ReplaceAllString(s, traceRedacted)
	s = traceURLPattern.ReplaceAllString(s, traceRedacted)
	s = traceBearerPattern.ReplaceAllString(s, traceRedacted)
	s = traceSecretPattern.ReplaceAllString(s, traceRedacted)
	s = traceKeyPattern.ReplaceAllString(s, traceRedacted)
	s = traceBlobPattern.ReplaceAllString(s, traceRedacted)
	s = strings.ReplaceAll(s, "\x00", "")
	return boundedTraceText(s, size)
}

func safeTraceCode(value, key string) string {
	if !traceCodePattern.MatchString(value) || safeTraceText(value, key, 128) != value {
		return ""
	}
	return value
}

func traceSensitiveField(name string) bool {
	switch traceKeyNormalizer.Replace(strings.ToLower(name)) {
	case "authorization", "proxyauthorization", "cookie", "setcookie", "apikey", "xapikey", "xgoogapikey", "idempotencykey", "password", "secret", "signature", "token", "accesstoken", "refreshtoken", "credentials", "storagekey", "signedurl", "url", "fileuri", "headers", "base64", "b64json", "data", "imagedata":
		return true
	default:
		return false
	}
}

// Scrub only explicitly selected business/protocol data. Never pass a request,
// headers, an arbitrary upstream body, storage record, or a credential object.
func scrubTraceValue(value any, secret string, remaining *int, depth int) any {
	if *remaining <= 0 || depth > 8 {
		return "[已截断]"
	}
	*remaining -= 16
	switch v := value.(type) {
	case nil, bool, int, int64, float64, json.Number:
		return v
	case string:
		limit := min(traceTextLimit, max(*remaining, 0))
		v = safeTraceText(v, secret, limit)
		*remaining -= len(v)
		return v
	case map[string]any:
		keys := make([]string, 0, len(v))
		for k := range v {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		out := make(map[string]any, len(v))
		for _, k := range keys {
			if *remaining <= 0 || len(out) >= 64 {
				out["_truncated"] = true
				break
			}
			if safeTraceCode(k, secret) == "" && k != "image[]" {
				continue
			}
			*remaining -= len(k)
			if traceSensitiveField(k) {
				out[k] = traceRedacted
				continue
			}
			out[k] = scrubTraceValue(v[k], secret, remaining, depth+1)
		}
		return out
	case []any:
		out := make([]any, 0, min(len(v), 32))
		for _, item := range v {
			if *remaining <= 0 || len(out) >= 32 {
				return append(out, "[已截断]")
			}
			out = append(out, scrubTraceValue(item, secret, remaining, depth+1))
		}
		return out
	case []map[string]any:
		items := make([]any, min(len(v), 33))
		for i := range items {
			items[i] = v[i]
		}
		return scrubTraceValue(items, secret, remaining, depth+1)
	case []string:
		items := make([]any, min(len(v), 33))
		for i := range items {
			items[i] = v[i]
		}
		return scrubTraceValue(items, secret, remaining, depth+1)
	case map[string]string:
		out := make(map[string]any, len(v))
		for k, item := range v {
			out[k] = item
		}
		return scrubTraceValue(out, secret, remaining, depth+1)
	default:
		// Known, bounded application DTOs (e.g. a clothing plan) use typed fields.
		raw, err := json.Marshal(v)
		if err != nil || len(raw) > tracePayloadLimit*2 || json.Unmarshal(raw, &value) != nil {
			return "[已省略]"
		}
		return scrubTraceValue(value, secret, remaining, depth+1)
	}
}

func tracePayload(value any, secret string) []byte {
	if value == nil {
		return nil
	}
	remaining := tracePayloadLimit * 3 / 4
	raw, err := json.Marshal(scrubTraceValue(value, secret, &remaining, 0))
	if err != nil {
		return nil
	}
	if len(raw) > tracePayloadLimit {
		return []byte(`{"_truncated":true}`)
	}
	return raw
}

func (s *Service) sealTracePayload(id string, value any, secret string) *string {
	if value == nil || s.ai == nil {
		return nil
	}
	data := tracePayload(value, secret)
	if len(data) == 0 {
		return nil
	}
	sealed, err := s.ai.encrypt("generation-trace:"+id, string(data))
	if err != nil {
		return nil
	}
	return &sealed
}

func (s *Service) openTracePayload(id string, sealed *string) json.RawMessage {
	if sealed == nil || s.ai == nil {
		return nil
	}
	plain, err := s.ai.decryptValue("generation-trace:"+id, *sealed)
	if err != nil || !json.Valid([]byte(plain)) {
		return nil
	}
	return json.RawMessage(plain)
}

func imageTraceInput(input map[string]any) map[string]any {
	snapshot := make(map[string]any)
	for _, key := range []string{"prompt", "negativePrompt", "model", "endpointId", "taskType", "mode", "aspectRatio", "resolution", "count", "style", "platform", "outputLanguage", "moduleMode", "moduleCounts", "projectId", "productId", "referenceAssetIds", "productAssetIds", "modelAssetId", "sceneAssetId", "maskAssetId", "clothingPlan", "clothingStyle", "clothingModelSource", "requirements", "background", "imageTask", "quality"} {
		if value, ok := input[key]; ok {
			snapshot[key] = value
		}
	}
	return snapshot
}
