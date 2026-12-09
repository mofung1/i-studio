package studio

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestTracePayloadRedaction(t *testing.T) {
	t.Parallel()
	secret := "custom-fixture-provider-key"
	for _, tc := range []struct{ name, text, hidden string }{
		{"authorization header", "keep\nAuthorization: Bearer opaque-fixture", "opaque-fixture"},
		{"cookie header", "keep\nCookie: a=abc; b=opaque-fixture", "opaque-fixture"},
		{"quoted secret", `keep "password": "an opaque-fixture value"`, "opaque-fixture"},
		{"signed URL", "keep https://assets.example/image?sig=opaque-fixture", "opaque-fixture"},
		{"configured secret", "keep " + secret, secret},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			raw := tracePayload(map[string]any{"text": tc.text}, secret)
			if !json.Valid(raw) || bytes.Contains(raw, []byte(tc.hidden)) || !bytes.Contains(raw, []byte("keep")) {
				t.Fatal("trace did not preserve safe input while removing sensitive data")
			}
		})
	}
}

func TestTracePayloadBoundsLargeText(t *testing.T) {
	t.Parallel()
	raw := tracePayload(map[string]any{"text": strings.Repeat("图", 100_000)}, "")
	if !json.Valid(raw) || len(raw) > tracePayloadLimit || !bytes.Contains(raw, []byte("已截断")) {
		t.Fatal("large payload must produce bounded valid JSON with a truncation indicator")
	}
}
