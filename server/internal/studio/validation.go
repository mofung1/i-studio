package studio

import (
	"fmt"
	"maps"
	"slices"
	"strings"
)

var allowedRatios = stringSet("1:1", "2:3", "3:4", "4:3", "9:16", "16:9")

var allowedResolutions = stringSet("1K", "2K", "4K")

var allowedPlatforms = stringSet("smart", "taobao", "1688", "tmall", "pinduoduo", "jd", "douyin", "amazon", "temu", "ebay")

var allowedLanguages = stringSet("none", "zh-CN", "zh-TW", "en", "ja", "ko", "th", "ms", "id", "ru")

var allowedTasks = stringSet("product-main", "detail-page", "viral-recreate", "product-retouch", "clothing-set")

var allowedRecreateStrengths = stringSet("style", "high")

var allowedEnhancements = stringSet("gloss", "repair", "clarity", "color", "perspective", "background")

var allowedStyles = stringSet("unspecified", "studio", "minimal", "fresh", "technology", "guochao", "handdrawn")

var allowedReferenceStrengths = stringSet("low", "medium", "high")

var allowedBackgrounds = stringSet("transparent", "opaque")

var allowedImageTasks = stringSet("upscale")

var allowedQualities = stringSet("low", "medium", "high")

// normalizeOptionalChoice trims/lowercases an optional capability field and
// removes neutral values (auto/generate) so downstream code only sees explicit
// choices. It mutates input so persisted task input stays canonical.
func normalizeOptionalChoice(input map[string]any, key string, allowed map[string]struct{}, neutral ...string) (string, error) {
	raw, exists := input[key]
	if !exists || raw == nil {
		delete(input, key)
		return "", nil
	}
	value, ok := raw.(string)
	if !ok {
		return "", fmt.Errorf("%s must be a string", key)
	}
	value = strings.ToLower(strings.TrimSpace(value))
	if value == "" || slices.Contains(neutral, value) {
		delete(input, key)
		return "", nil
	}
	if _, ok := allowed[value]; !ok {
		return "", fmt.Errorf("unsupported %s %q", key, value)
	}
	input[key] = value
	return value, nil
}

// normalizedChoice reads an optional capability field leniently for callers
// that did not pass through validateGenerationInput.
func normalizedChoice(input map[string]any, key string) string {
	value := strings.ToLower(strings.TrimSpace(stringValue(input[key], "")))
	switch key {
	case "background", "quality":
		if value == "auto" {
			return ""
		}
	case "imageTask":
		if value == "generate" {
			return ""
		}
	}
	return value
}

func inputImageCount(input map[string]any) int {
	if images := sourceImages(input); len(images) > 0 {
		return len(images)
	}
	count := 0
	// attachSourceImages only hydrates model/scene assets for clothing-set tasks.
	if stringValue(input["taskType"], "") == "clothing-set" {
		for _, key := range []string{"modelAssetId", "sceneAssetId"} {
			if stringValue(input[key], "") != "" {
				count++
			}
		}
	}
	for _, key := range []string{"referenceAssetIds", "productAssetIds"} {
		switch values := input[key].(type) {
		case []any:
			count += len(values)
		case []string:
			count += len(values)
		}
	}
	return count
}

// validateUpscaleFields checks cross-field constraints of native upscale that
// do not depend on whether product hydration already populated input images.
func validateUpscaleFields(input map[string]any) error {
	if intValue(input["count"], 1) != 1 {
		return fmt.Errorf("高清放大每次只能生成一张图片")
	}
	if stringValue(input["maskAssetId"], "") != "" || input["sourceMask"] != nil || stringValue(input["parentAssetId"], "") != "" {
		return fmt.Errorf("高清放大不支持局部修改或遮罩")
	}
	if input["modelAssetId"] != nil || input["sceneAssetId"] != nil {
		return fmt.Errorf("高清放大不支持模特或场景素材")
	}
	if normalizedChoice(input, "background") != "" {
		return fmt.Errorf("高清放大不支持设置背景")
	}
	if normalizedChoice(input, "quality") != "" {
		return fmt.Errorf("高清放大不支持设置画质档位")
	}
	return nil
}

func validateUpscaleInput(input map[string]any) error {
	if err := validateUpscaleFields(input); err != nil {
		return err
	}
	if inputImageCount(input) != 1 {
		return fmt.Errorf("高清放大需要且只能使用一张输入图片")
	}
	return nil
}

func validateGenerationInput(input map[string]any) error {
	if input == nil {
		return fmt.Errorf("generation input must be an object")
	}
	if err := validateProductGenerationFields(input); err != nil {
		return err
	}
	if input["model"] != nil {
		if err := requireText(input, "model", 1, 200); err != nil {
			return err
		}
	}
	if input["endpointId"] != nil {
		if err := requireText(input, "endpointId", 1, 100); err != nil {
			return err
		}
	}
	if input["projectId"] != nil {
		if err := requireText(input, "projectId", 1, 200); err != nil {
			return err
		}
	}
	if err := requireOneOf(input, "aspectRatio", allowedRatios, "1:1"); err != nil {
		return err
	}
	if err := requireOneOf(input, "resolution", allowedResolutions, "2K"); err != nil {
		return err
	}
	if value, exists := input["count"]; exists {
		if !isJSONInteger(value) || value.(float64) < 1 || value.(float64) > 16 {
			return fmt.Errorf("count must be an integer between 1 and 16")
		}
	}
	if _, err := normalizeOptionalChoice(input, "background", allowedBackgrounds, "auto"); err != nil {
		return err
	}
	imageTask, err := normalizeOptionalChoice(input, "imageTask", allowedImageTasks, "generate")
	if err != nil {
		return err
	}
	if _, err := normalizeOptionalChoice(input, "quality", allowedQualities, "auto"); err != nil {
		return err
	}
	if imageTask == "upscale" {
		if err := validateUpscaleFields(input); err != nil {
			return err
		}
		if count := inputImageCount(input); count > 1 || (count == 0 && input["productId"] == nil) {
			return fmt.Errorf("高清放大需要且只能使用一张输入图片")
		}
	}
	mode, ok := input["mode"].(string)
	if !ok {
		return fmt.Errorf("mode is required")
	}
	if mode == "general" && (input["modelAssetId"] != nil || input["sceneAssetId"] != nil) {
		return fmt.Errorf("通用模式不支持模特或场景素材")
	}
	if imageTask == "upscale" && mode != "general" {
		return fmt.Errorf("高清放大仅支持通用创作模式")
	}
	switch mode {
	case "general":
		if imageTask == "upscale" {
			if input["prompt"] != nil {
				if err := requireText(input, "prompt", 0, 10000); err != nil {
					return err
				}
			}
		} else if err := requireText(input, "prompt", 1, 10000); err != nil {
			return err
		}
		if err := requireOneOf(input, "style", allowedStyles, "unspecified"); err != nil {
			return err
		}
		if err := requireOneOf(input, "referenceStrength", allowedReferenceStrengths, "medium"); err != nil {
			return err
		}
		return validateStringArray(input, "referenceAssetIds", 0, 6, 200)
	case "commerce":
		return validateCommerceInput(input)
	default:
		return fmt.Errorf("unsupported mode %q", mode)
	}
}

func validateCommerceInput(input map[string]any) error {
	count := intValue(input["count"], 1)
	if err := requireOneOf(input, "taskType", allowedTasks, ""); err != nil {
		return err
	}
	if err := validateStringArray(input, "productAssetIds", 1, 6, 200); err != nil {
		return err
	}
	if err := requireOneOf(input, "platform", allowedPlatforms, "smart"); err != nil {
		return err
	}
	taskType, _ := input["taskType"].(string)
	if taskType != "clothing-set" && (input["modelAssetId"] != nil || input["sceneAssetId"] != nil) {
		return fmt.Errorf("仅服装组图支持模特或场景素材")
	}
	requirementsLimit := 2000
	if taskType == "viral-recreate" || taskType == "product-retouch" {
		requirementsLimit = 1000
	}
	if input["requirements"] != nil {
		if err := requireText(input, "requirements", 0, requirementsLimit); err != nil {
			return err
		}
	}
	switch taskType {
	case "clothing-set":
		return validateClothingInput(input)
	case "product-main", "detail-page":
		if err := requireOneOf(input, "outputLanguage", allowedLanguages, "none"); err != nil {
			return err
		}
		if err := requireOneOf(input, "moduleMode", stringSet("smart", "custom"), "smart"); err != nil {
			return err
		}
		moduleTotal := 0
		countProvided := input["count"] != nil
		counts, ok := input["moduleCounts"].(map[string]any)
		if !ok && input["moduleCounts"] != nil {
			return fmt.Errorf("moduleCounts must be an object")
		}
		if _, ordered := input["moduleOrder"]; ordered {
			if _, err := generationModuleOrder(input, counts); err != nil {
				return err
			}
		}
		if counts != nil {
			allowed := allowedModules[taskType]
			for key, value := range counts {
				if !isJSONInteger(value) {
					return fmt.Errorf("moduleCounts contains invalid %s", key)
				}
				number := int(value.(float64))
				if number < 1 || number > 4 {
					return fmt.Errorf("moduleCounts contains invalid %s", key)
				}
				moduleTotal += number
				if allowed != nil {
					if _, supported := allowed[key]; !supported {
						return fmt.Errorf("unsupported module %q", key)
					}
				}
			}
		}
		if moduleTotal > 16 {
			return fmt.Errorf("moduleCounts total must not exceed 16")
		}
		if stringValue(input["moduleMode"], "smart") == "custom" {
			if moduleTotal == 0 {
				return fmt.Errorf("custom module mode requires at least one module")
			}
			if !countProvided {
				count = moduleTotal
				input["count"] = float64(moduleTotal)
			} else if count != moduleTotal {
				return fmt.Errorf("count must equal the total of moduleCounts in custom module mode")
			}
		}
		return nil
	case "viral-recreate":
		if err := requireOneOf(input, "outputLanguage", allowedLanguages, "none"); err != nil {
			return err
		}
		if err := validateStringArray(input, "referenceAssetIds", 1, 1, 200); err != nil {
			return err
		}
		return requireOneOf(input, "recreateStrength", allowedRecreateStrengths, "style")
	case "product-retouch":
		values, exists := input["enhancements"]
		if !exists {
			input["enhancements"] = []any{}
			return nil
		}
		items, ok := values.([]any)
		if !ok {
			return fmt.Errorf("enhancements must be an array")
		}
		for _, item := range items {
			value, ok := item.(string)
			if !ok {
				return fmt.Errorf("enhancements contains an invalid item")
			}
			if _, valid := allowedEnhancements[value]; !valid {
				return fmt.Errorf("unsupported enhancement %q", value)
			}
		}
		return nil
	default:
		return nil
	}
}

// Older tasks persisted only counts; their delivery positions were assigned in key order.
func generationModuleOrder[V any](input map[string]any, counts map[string]V) ([]string, error) {
	if _, ordered := input["moduleOrder"]; !ordered {
		return slices.Sorted(maps.Keys(counts)), nil
	}
	if input["moduleMode"] != "custom" || len(counts) == 0 {
		return nil, fmt.Errorf("moduleOrder requires custom module counts")
	}
	if err := validateStringArray(input, "moduleOrder", len(counts), len(counts), 50); err != nil {
		return nil, err
	}
	order := stringsFromArray(input["moduleOrder"])
	seen := map[string]bool{}
	for _, key := range order {
		if _, exists := counts[key]; !exists || seen[key] {
			return nil, fmt.Errorf("moduleOrder must include each selected module exactly once")
		}
		seen[key] = true
	}
	return order, nil
}

func requireText(input map[string]any, key string, minimum, maximum int) error {
	value, ok := input[key].(string)
	length := len([]rune(strings.TrimSpace(value)))
	if !ok || length < minimum || length > maximum {
		return fmt.Errorf("%s must contain %d-%d characters", key, minimum, maximum)
	}
	return nil
}

func requireOneOf(input map[string]any, key string, allowed map[string]struct{}, fallback string) error {
	raw, exists := input[key]
	value, ok := raw.(string)
	if !exists || (ok && value == "") {
		if fallback != "" {
			input[key] = fallback
			return nil
		}
		return fmt.Errorf("%s is required", key)
	}
	if !ok {
		return fmt.Errorf("%s must be a string", key)
	}
	if _, ok := allowed[value]; !ok {
		return fmt.Errorf("unsupported %s %q", key, value)
	}
	return nil
}

func validateStringArray(input map[string]any, key string, minimum, maximum, itemMaximum int) error {
	value, exists := input[key]
	if !exists {
		if minimum == 0 {
			input[key] = []any{}
			return nil
		}
		return fmt.Errorf("%s is required", key)
	}
	items, ok := value.([]any)
	if !ok || len(items) < minimum || len(items) > maximum {
		return fmt.Errorf("%s must contain %d-%d items", key, minimum, maximum)
	}
	for _, item := range items {
		text, ok := item.(string)
		if !ok || strings.TrimSpace(text) == "" || len([]rune(text)) > itemMaximum {
			return fmt.Errorf("%s contains an invalid item", key)
		}
	}
	return nil
}

func isJSONInteger(value any) bool {
	number, ok := value.(float64)
	return ok && number == float64(int(number))
}

func stringSet(values ...string) map[string]struct{} {
	result := make(map[string]struct{}, len(values))
	for _, value := range values {
		result[value] = struct{}{}
	}
	return result
}
