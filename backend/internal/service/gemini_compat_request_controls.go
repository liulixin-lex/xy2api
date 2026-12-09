package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"path"
	"sort"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

func geminiCompatConversionOptions(ctx context.Context) apicompat.ConversionOptions {
	return apicompat.ConversionOptions{Record: func(notice apicompat.ConversionNotice) {
		resilience.RecordConversionNotices(ctx, notice)
	}}
}

func geminiCompatResponseOptions(c *gin.Context) apicompat.ConversionOptions {
	if c == nil || c.Request == nil {
		return apicompat.ConversionOptions{}
	}
	return geminiCompatConversionOptions(c.Request.Context())
}

func buildGeminiAPIKeyCompatRequest(claudeBody []byte, mappedModel string, opts apicompat.ConversionOptions) ([]byte, error) {
	return buildGeminiAPIKeyCompatRequestWithPolicy(claudeBody, mappedModel, opts, geminiBridgePolicy{}, nil)
}

func buildGeminiAPIKeyCompatRequestWithPolicy(claudeBody []byte, mappedModel string, opts apicompat.ConversionOptions, policy geminiBridgePolicy, changes *geminiBridgeChanges) ([]byte, error) {
	history, err := prepareGeminiMessagesToolHistory(dropGeminiHistoryThinkingBlocks(claudeBody))
	if err != nil {
		return nil, err
	}
	capabilities := geminiCompatCapabilities(mappedModel)
	if !capabilities.JSONMIME && !capabilities.Budget && len(capabilities.ThinkingLevels) == 0 {
		recordGeminiConversion(opts, "model.capabilities", "unknown")
	}
	body, err := policy.convert(history, geminiContentOptions{URLImages: true, ToolResponseMedia: capabilities.ToolResponseMedia, conversion: opts}, changes)
	if err != nil {
		return nil, err
	}
	body = policy.finishCalls(body, nil, mappedModel, changes)
	for toolIndex, tool := range gjson.GetBytes(body, "tools").Array() {
		for declarationIndex, declaration := range tool.Get("functionDeclarations").Array() {
			parameters := declaration.Get("parameters")
			if !parameters.IsObject() {
				continue
			}
			var schema map[string]any
			decoder := json.NewDecoder(bytes.NewReader([]byte(parameters.Raw)))
			decoder.UseNumber()
			if err := decoder.Decode(&schema); err != nil {
				return nil, err
			}
			field := fmt.Sprintf("tools[%d].functionDeclarations[%d].parameters", toolIndex, declarationIndex)
			omitted := pruneGeminiEmptyEnums(schema, field)
			if len(omitted) == 0 {
				continue
			}
			path := fmt.Sprintf("tools.%d.functionDeclarations.%d.parameters", toolIndex, declarationIndex)
			body, err = sjson.SetBytes(body, path, schema)
			if err != nil {
				return nil, err
			}
			for _, field := range omitted {
				if opts.Record != nil {
					opts.Record(apicompat.ConversionNotice{Field: field, Action: "omit"})
				}
			}
		}
	}
	body, err = applyGeminiCompatToolChoice(claudeBody, body, opts)
	if err != nil {
		return nil, err
	}
	body, err = applyGeminiCompatThinkingConfig(claudeBody, body, capabilities, opts)
	if err != nil {
		return nil, err
	}
	return applyGeminiCompatResponseFormat(claudeBody, body, capabilities, opts)
}

// geminiContentOptions enables API-key-only content mappings in the shared
// Claude→Gemini converter. Other transports retain the ID-free wire format.
type geminiContentOptions struct {
	conversion        apicompat.ConversionOptions
	URLImages         bool
	ToolResponseMedia bool
	noSentinel        bool
	changes           *geminiBridgeChanges
}

var geminiImageMIMETypes = map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".heic": "image/heic", ".heif": "image/heif"}

// geminiURLImagePart sends a URL image as Gemini fileData instead of dropping
// it. The MIME type comes from the source or a known file extension and is left
// out otherwise.
func geminiURLImagePart(source map[string]any) map[string]any {
	uri, _ := source["url"].(string)
	if strings.TrimSpace(uri) == "" {
		return nil
	}
	file := map[string]any{"fileUri": uri}
	mimeType := geminiURLImageMIME(source, uri)
	if mimeType != "" {
		file["mimeType"] = mimeType
	}
	return map[string]any{"fileData": file}
}

func geminiURLImageMIME(source map[string]any, uri string) string {
	if mime, _ := source["media_type"].(string); mime != "" {
		return mime
	}
	if parsed, err := url.Parse(uri); err == nil {
		return geminiImageMIMETypes[strings.ToLower(path.Ext(parsed.Path))]
	}
	return ""
}

// dropGeminiHistoryThinkingBlocks removes thinking summaries returned to the
// client in earlier turns. The shared converter would otherwise send each one
// back as model text. Tool signatures live on tool_use blocks and are kept. A
// message made only of thinking blocks keeps its existing conversion so the
// turn sequence sent upstream does not change.
func dropGeminiHistoryThinkingBlocks(body []byte) []byte {
	out := body
	for index, message := range gjson.GetBytes(body, "messages").Array() {
		content := message.Get("content")
		if message.Get("role").String() != "assistant" || !content.IsArray() {
			continue
		}
		blocks := content.Array()
		kept := make([]string, 0, len(blocks))
		thinking := false
		for _, block := range blocks {
			switch kind := block.Get("type").String(); {
			case kind == "thinking" || kind == "redacted_thinking":
				thinking = true
			case len(blocks) > 1 && kind == "text" && strings.TrimSpace(block.Get("text").String()) == "":
				// The converter drops blank text from multi-block messages; keep that.
			default:
				kept = append(kept, block.Raw)
			}
		}
		if !thinking || len(kept) == 0 {
			continue
		}
		updated, err := sjson.SetRawBytes(out, fmt.Sprintf("messages.%d.content", index), []byte("["+strings.Join(kept, ",")+"]"))
		if err != nil {
			return body
		}
		out = updated
	}
	return out
}

// GeminiCompatCapabilities is local to the API-key compatibility builder.
// Only identified model families are listed; a future version number is not
// evidence that it accepts the same thinking or structured-output parameters.
type GeminiCompatCapabilities struct {
	ThinkingLevels                                           []string
	Budget, Dynamic, JSONMIME, JSONSchema, ToolResponseMedia bool
	MinBudget, MinPositiveBudget, MaxBudget                  int
}

func geminiCompatCapabilities(model string) GeminiCompatCapabilities {
	model = strings.TrimPrefix(strings.ToLower(strings.TrimSpace(model)), "models/")
	switch model {
	case "gemini-2.0-flash", "gemini-2.0-flash-lite":
		return GeminiCompatCapabilities{JSONMIME: true}
	case "gemini-2.5-flash":
		return GeminiCompatCapabilities{Budget: true, Dynamic: true, MaxBudget: 24576, JSONMIME: true, JSONSchema: true}
	case "gemini-2.5-flash-lite":
		return GeminiCompatCapabilities{Budget: true, Dynamic: true, MinPositiveBudget: 512, MaxBudget: 24576, JSONMIME: true, JSONSchema: true}
	case "gemini-2.5-pro":
		return GeminiCompatCapabilities{Budget: true, Dynamic: true, MinBudget: 128, MaxBudget: 32768, JSONMIME: true, JSONSchema: true}
	case "gemini-3-pro", "gemini-3-pro-preview":
		return GeminiCompatCapabilities{ToolResponseMedia: true, ThinkingLevels: []string{"low", "high"}, Budget: true, JSONMIME: true, JSONSchema: true}
	case "gemini-3.1-pro", "gemini-3.1-pro-preview":
		return GeminiCompatCapabilities{ToolResponseMedia: true, ThinkingLevels: []string{"low", "medium", "high"}, Budget: true, JSONMIME: true, JSONSchema: true}
	case "gemini-3-flash", "gemini-3-flash-preview", "gemini-3.5-flash":
		return GeminiCompatCapabilities{ToolResponseMedia: true, ThinkingLevels: []string{"minimal", "low", "medium", "high"}, Budget: true, JSONMIME: true, JSONSchema: true}
	case "gemini-4-neon":
		// https://aistudio.google.com/docs/models/gemini-4-neon
		return GeminiCompatCapabilities{ToolResponseMedia: true, ThinkingLevels: []string{"low", "medium", "high", "xhigh"}, JSONMIME: true, JSONSchema: true}
	case "gemini-3.8-flash":
		// Production model; the repository only confirms low/medium/high levels
		// (antigravity_gemini_thinking_variant.go), so minimal is not listed.
		return GeminiCompatCapabilities{ToolResponseMedia: true, ThinkingLevels: []string{"low", "medium", "high"}, Budget: true, JSONMIME: true, JSONSchema: true}
	default:
		return GeminiCompatCapabilities{}
	}
}

func recordGeminiConversion(opts apicompat.ConversionOptions, field, action string) {
	if opts.Record != nil {
		opts.Record(apicompat.ConversionNotice{Field: field, Action: action})
	}
}

func applyGeminiCompatThinkingConfig(claudeBody, body []byte, caps GeminiCompatCapabilities, opts apicompat.ConversionOptions) ([]byte, error) {
	kind := gjson.GetBytes(claudeBody, "thinking.type").String()
	effort := gjson.GetBytes(claudeBody, "output_config.effort").String()
	budgetValue := gjson.GetBytes(claudeBody, "thinking.budget_tokens")
	hasBudget := budgetValue.Type == gjson.Number
	disabled := kind == "disabled" || effort == "none"
	if !disabled && effort == "" && !hasBudget && kind != "adaptive" {
		return body, nil
	}
	field := "thinking"
	if effort != "" && kind != "disabled" {
		field = "output_config.effort"
	}
	if !caps.Budget && len(caps.ThinkingLevels) == 0 {
		recordGeminiConversion(opts, field, "omit")
		return body, nil
	}
	thinking := make(map[string]any)
	if disabled {
		effort = "none"
	}
	if effort != "" {
		supported := caps.ThinkingLevels
		if len(supported) == 0 {
			supported = []string{"none", "low", "medium", "high"}
		}
		mapped, err := openai.NearestSupportedReasoningEffort(effort, supported)
		if err != nil {
			return nil, &apicompat.UnsupportedConversionError{Field: field, Reason: "unsupported reasoning effort"}
		}
		if mapped != effort {
			recordGeminiConversion(opts, field, "map")
		}
		if len(caps.ThinkingLevels) > 0 {
			thinking["thinkingLevel"] = mapped
		} else {
			budget := map[string]int{"none": 0, "low": 1024, "medium": 8192, "high": caps.MaxBudget}[mapped]
			bounded := max(budget, caps.MinBudget)
			if bounded != budget {
				recordGeminiConversion(opts, field, "map")
			}
			thinking["thinkingBudget"] = bounded
		}
	} else if hasBudget {
		budget := int(budgetValue.Int())
		if budget == -1 && caps.Dynamic {
			thinking["thinkingBudget"] = -1
		} else if budget >= 0 && caps.Budget {
			bounded := max(budget, caps.MinBudget)
			if budget > 0 {
				bounded = max(bounded, caps.MinPositiveBudget)
			}
			if caps.MaxBudget > 0 {
				bounded = min(bounded, caps.MaxBudget)
			}
			if bounded != budget {
				recordGeminiConversion(opts, "thinking.budget_tokens", "map")
			}
			thinking["thinkingBudget"] = bounded
		} else {
			recordGeminiConversion(opts, "thinking.budget_tokens", "omit")
		}
	} else if kind == "adaptive" && caps.Dynamic {
		thinking["thinkingBudget"] = -1
	} else {
		recordGeminiConversion(opts, "thinking", "omit")
	}
	if disabled {
		thinking["includeThoughts"] = false
	} else if kind == "enabled" || kind == "adaptive" {
		thinking["includeThoughts"] = true
	}
	if len(thinking) == 0 {
		return body, nil
	}
	return sjson.SetBytes(body, "generationConfig.thinkingConfig", thinking)
}

func applyGeminiCompatResponseFormat(claudeBody, body []byte, caps GeminiCompatCapabilities, opts apicompat.ConversionOptions) ([]byte, error) {
	format := gjson.GetBytes(claudeBody, "output_config.format")
	if !format.Exists() || format.Type == gjson.Null {
		return body, nil
	}
	kind := format.Get("type").String()
	if !format.IsObject() || (kind != "json_schema" && kind != "json_object" && kind != "text") {
		return nil, &apicompat.UnsupportedConversionError{Field: "output_config.format", Reason: "expected text, json_object or json_schema"}
	}
	if kind == "text" {
		return body, nil
	}
	schema := format.Get("schema")
	if kind == "json_schema" && !schema.IsObject() && schema.Type != gjson.True && schema.Type != gjson.False {
		return nil, &apicompat.UnsupportedConversionError{Field: "output_config.format.schema", Reason: "expected a JSON schema"}
	}
	// Gemini 2.x rejects function calling combined with a JSON response MIME
	// type, so a request that sends tools keeps the baseline (no format).
	if !caps.JSONMIME || len(gjson.GetBytes(body, "tools").Array()) > 0 {
		recordGeminiConversion(opts, "output_config.format", "omit")
		return body, nil
	}
	body, err := sjson.SetBytes(body, "generationConfig.responseMimeType", "application/json")
	if err != nil || kind != "json_schema" {
		return body, err
	}
	if !caps.JSONSchema {
		recordGeminiConversion(opts, "output_config.format.schema", "omit")
		return body, nil
	}
	return sjson.SetRawBytes(body, "generationConfig.responseJsonSchema", []byte(schema.Raw))
}

func applyGeminiCompatToolChoice(claudeBody, body []byte, opts apicompat.ConversionOptions) ([]byte, error) {
	choice := gjson.GetBytes(claudeBody, "tool_choice")
	if !choice.Exists() || choice.Type == gjson.Null {
		return body, nil
	}
	invalid := func(field, reason string) ([]byte, error) {
		return nil, &apicompat.UnsupportedConversionError{Field: field, Reason: reason}
	}
	if !choice.IsObject() || choice.Get("type").Type != gjson.String {
		return invalid("tool_choice", "expected a tool choice object with a type")
	}
	if parallel := choice.Get("disable_parallel_tool_use"); parallel.Exists() {
		if parallel.Type != gjson.True && parallel.Type != gjson.False {
			return invalid("tool_choice.disable_parallel_tool_use", "expected a boolean")
		}
		if parallel.Bool() && opts.Record != nil {
			opts.Record(apicompat.ConversionNotice{Field: "tool_choice.disable_parallel_tool_use", Action: "omit"})
		}
	}
	mode := ""
	var names []string
	switch choice.Get("type").String() {
	case "auto":
		mode = "AUTO"
	case "none":
		mode = "NONE"
		// Remove builtin declarations that could still start a call. Historical
		// functionCall/functionResponse parts in contents are untouched.
		var tools []json.RawMessage
		for _, tool := range gjson.GetBytes(body, "tools").Array() {
			if declarations := tool.Get("functionDeclarations"); declarations.Exists() {
				tools = append(tools, json.RawMessage(`{"functionDeclarations":`+declarations.Raw+`}`))
			}
		}
		var err error
		if len(tools) == 0 {
			body, err = sjson.DeleteBytes(body, "tools")
		} else {
			body, err = sjson.SetBytes(body, "tools", tools)
		}
		if err != nil {
			return nil, err
		}
	case "any":
		mode = "ANY"
	case "tool":
		name := choice.Get("name")
		if name.Type != gjson.String || strings.TrimSpace(name.String()) == "" {
			return invalid("tool_choice.name", "expected a declared tool name")
		}
		declared, builtin := false, false
		for _, tool := range gjson.GetBytes(claudeBody, "tools").Array() {
			if tool.Get("name").String() == name.String() {
				declared = true
				kind := tool.Get("type").String()
				builtin = strings.HasPrefix(kind, "web_search") || kind == "google_search"
				break
			}
		}
		if !declared {
			return invalid("tool_choice.name", "tool is not declared in tools")
		}
		if builtin {
			if opts.Record != nil {
				opts.Record(apicompat.ConversionNotice{Field: "tool_choice", Action: "map"})
			}
			return body, nil
		}
		mode, names = "ANY", []string{name.String()}
	default:
		return invalid("tool_choice.type", "expected auto, none, any or tool")
	}
	calling := map[string]any{"mode": mode}
	if len(names) > 0 {
		calling["allowedFunctionNames"] = names
	}
	return sjson.SetBytes(body, "toolConfig.functionCallingConfig", calling)
}

// pruneGeminiEmptyEnums returns the omitted keyword paths for the request's
// conversion notices. It only visits schema positions, never instance data.
func pruneGeminiEmptyEnums(schema map[string]any, path string) []string {
	var omitted []string
	remove := func(keyword string) {
		if _, exists := schema[keyword]; exists {
			delete(schema, keyword)
			omitted = append(omitted, path+"."+keyword)
		}
	}
	for _, keyword := range []string{"not", "oneOf"} {
		if hasGeminiEmptyEnum(schema[keyword]) {
			remove(keyword)
		}
	}
	if hasGeminiEmptyEnum(schema["if"]) || hasGeminiEmptyEnum(schema["then"]) || hasGeminiEmptyEnum(schema["else"]) {
		for _, keyword := range []string{"if", "then", "else"} {
			remove(keyword)
		}
	}
	if hasGeminiEmptyEnum(schema["contains"]) {
		for _, keyword := range []string{"contains", "minContains", "maxContains"} {
			remove(keyword)
		}
	}
	if values, ok := schema["enum"].([]any); ok {
		kept := make([]any, 0, len(values))
		for _, value := range values {
			if text, ok := value.(string); !ok || text != "" {
				kept = append(kept, value)
			}
		}
		if len(kept) == 0 {
			remove("enum")
		} else if len(kept) != len(values) {
			schema["enum"] = kept
			omitted = append(omitted, path+".enum")
		}
	}
	visitGeminiSchemaChildren(schema, func(child any, suffix string) {
		if object, ok := child.(map[string]any); ok {
			omitted = append(omitted, pruneGeminiEmptyEnums(object, path+suffix)...)
		}
	})
	return omitted
}

func hasGeminiEmptyEnum(schema any) bool {
	if branches, ok := schema.([]any); ok {
		for _, branch := range branches {
			if hasGeminiEmptyEnum(branch) {
				return true
			}
		}
		return false
	}
	object, ok := schema.(map[string]any)
	if !ok {
		return false
	}
	if values, ok := object["enum"].([]any); ok {
		if len(values) == 0 {
			return true
		}
		for _, value := range values {
			if text, ok := value.(string); ok && text == "" {
				return true
			}
		}
	}
	found := false
	visitGeminiSchemaChildren(object, func(child any, _ string) {
		found = found || hasGeminiEmptyEnum(child)
	})
	return found
}

func visitGeminiSchemaChildren(schema map[string]any, visit func(any, string)) {
	for _, keyword := range []string{"properties", "patternProperties", "$defs", "definitions", "dependentSchemas"} {
		if container, ok := schema[keyword].(map[string]any); ok {
			names := make([]string, 0, len(container))
			for name := range container {
				names = append(names, name)
			}
			sort.Strings(names)
			for _, name := range names {
				visit(container[name], "."+keyword+"."+name)
			}
		}
	}
	for _, keyword := range []string{"items", "prefixItems", "anyOf", "allOf", "oneOf"} {
		if children, ok := schema[keyword].([]any); ok {
			for index, child := range children {
				visit(child, fmt.Sprintf(".%s[%d]", keyword, index))
			}
		} else if keyword == "items" {
			visit(schema[keyword], "."+keyword)
		}
	}
	for _, keyword := range []string{"additionalProperties", "propertyNames", "not", "if", "then", "else", "contains"} {
		visit(schema[keyword], "."+keyword)
	}
}

// Use the JSON Schema carrier when the legacy Gemini Schema carrier would
// remove constraints. It preserves local references and the associated defs.
func preserveGeminiToolJSONSchemas(source, body []byte, opts apicompat.ConversionOptions) ([]byte, error) {
	tools := gjson.GetBytes(source, "tools").Array()
	declarations := gjson.GetBytes(body, "tools.0.functionDeclarations").Array()
	declarationIndex := 0
	for index, tool := range tools {
		kind := tool.Get("type").String()
		if isClaudeWebSearchToolMap(map[string]any{"type": kind}) {
			continue
		}
		schema := tool.Get("input_schema")
		if kind == "custom" && tool.Get("custom").IsObject() {
			schema = tool.Get("custom.input_schema")
		}
		name := tool.Get("name").String()
		if name == "" {
			return nil, geminiContentError(fmt.Sprintf("tools[%d].name", index), "tool name is required")
		}
		match := declarationIndex
		declarationIndex++
		if match >= len(declarations) || declarations[match].Get("name").String() != name {
			return nil, geminiContentError(fmt.Sprintf("tools[%d]", index), "tool cannot be represented by Gemini")
		}
		if !schema.Exists() {
			continue
		}
		if !schema.IsObject() {
			return nil, geminiContentError(fmt.Sprintf("tools[%d].input_schema", index), "expected a JSON Schema object")
		}
		if !geminiSchemaNeedsJSONCarrier(schema) {
			continue
		}
		prefix := fmt.Sprintf("tools.0.functionDeclarations.%d.", match)
		var err error
		body, err = sjson.DeleteBytes(body, prefix+"parameters")
		if err != nil {
			return nil, err
		}
		body, err = sjson.SetRawBytes(body, prefix+"parametersJsonSchema", []byte(schema.Raw))
		if err != nil {
			return nil, err
		}
		recordGeminiConversion(opts, fmt.Sprintf("tools[%d].input_schema", index), "map")
	}
	return body, nil
}

func geminiSchemaNeedsJSONCarrier(schema gjson.Result) bool {
	if !schema.IsObject() {
		return false
	}
	for _, keyword := range []string{"$ref", "$defs", "$schema", "$id", "deprecated", "definitions", "additionalProperties", "patternProperties", "minLength", "maxLength", "minItems", "maxItems", "exclusiveMinimum", "exclusiveMaximum", "allOf", "anyOf", "oneOf"} {
		if schema.Get(keyword).Exists() {
			return true
		}
	}
	if schema.Get("type").IsArray() {
		return true
	}
	if schema.Get("enum").IsArray() {
		for _, v := range schema.Get("enum").Array() {
			if v.Type != gjson.String {
				return true
			}
		}
	}
	for _, child := range schema.Get("properties").Map() {
		if geminiSchemaNeedsJSONCarrier(child) {
			return true
		}
	}
	if geminiSchemaNeedsJSONCarrier(schema.Get("items")) {
		return true
	}
	return false
}
