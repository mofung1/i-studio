package studio

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/istudio/server/internal/domain"
)

var generatedImageClient = newPublicImageClient()

const (
	generatedModelRole = "generated-model"
	redoResultRole     = "redo-result"
)

func (s *Service) readGeneratedAssetBytes(key string) ([]byte, error) {
	file, err := s.storage.Open(key)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, domain.MaxGeneratedImageBytes+1))
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 || len(raw) > domain.MaxGeneratedImageBytes {
		return nil, fmt.Errorf("成片文件大小不符合要求")
	}
	return raw, nil
}

func generationReferencePreview(ctx context.Context, raw []byte, role string) (map[string]string, error) {
	preview, err := generateAssetPreview(ctx, raw, 768)
	if err != nil {
		return nil, err
	}
	return map[string]string{"role": role, "mime": "image/jpeg", "data": base64.StdEncoding.EncodeToString(preview)}, nil
}

func readGeneratedImage(client *http.Client, source string) ([]byte, string, error) {
	if strings.HasPrefix(source, "data:image/") {
		metadata, encoded, found := strings.Cut(source, ",")
		if !found || !strings.HasSuffix(metadata, ";base64") {
			return nil, "", fmt.Errorf("invalid image data URL")
		}
		mime := strings.TrimSuffix(strings.TrimPrefix(metadata, "data:"), ";base64")
		data, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil || len(data) == 0 || len(data) > domain.MaxGeneratedImageBytes {
			return nil, "", fmt.Errorf("invalid base64 image")
		}
		return validateGeneratedImage(data, mime)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, source, nil)
	if err != nil {
		return nil, "", err
	}
	if (req.URL.Scheme != "http" && req.URL.Scheme != "https") || req.URL.User != nil {
		return nil, "", fmt.Errorf("unsupported image URL")
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	data, readErr := io.ReadAll(io.LimitReader(resp.Body, domain.MaxGeneratedImageBytes+1))
	if readErr != nil || resp.StatusCode >= 300 || len(data) == 0 || len(data) > domain.MaxGeneratedImageBytes {
		return nil, "", fmt.Errorf("remote image response invalid")
	}
	return validateGeneratedImage(data, strings.Split(resp.Header.Get("Content-Type"), ";")[0])
}

func validateGeneratedImage(data []byte, declaredMime string) ([]byte, string, error) {
	detectedMime := http.DetectContentType(data)
	if extensionForMime(detectedMime) == "" {
		return nil, "", fmt.Errorf("unsupported generated image content")
	}
	if declaredMime != "" && declaredMime != "application/octet-stream" && declaredMime != detectedMime {
		return nil, "", fmt.Errorf("generated image content type mismatch")
	}
	config, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width <= 0 || config.Height <= 0 || int64(config.Width) > maxThumbnailPixels/int64(config.Height) {
		return nil, "", fmt.Errorf("generated image header invalid or dimensions too large")
	}
	return data, detectedMime, nil
}

func extensionForMime(mime string) string {
	switch mime {
	case "image/png":
		return ".png"
	case "image/jpeg":
		return ".jpg"
	case "image/webp":
		return ".webp"
	default:
		return ""
	}
}
