package apicompat

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"regexp"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/pkg/claude"
)

type anthropicFieldPolicy struct {
	field string
	apply func(*ResponsesRequest, *AnthropicRequest) error
}

// One policy for OpenAI requests sent to Anthropic, based on:
// https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk
// Responses-only fields use the corresponding Chat semantics. This table is
// never applied to requests sent to an OpenAI upstream.
var anthropicFieldPolicies = []anthropicFieldPolicy{
	{"model", nil},
	{"messages/input/instructions", nil},
	{"max_tokens/max_completion_tokens/max_output_tokens", mapAnthropicTokenLimit},
	{"stream/stream_options", nil}, // Usage events are emitted by the response bridge.
	{"temperature/top_p", mapAnthropicSampling},
	{"stop", mapAnthropicStops},
	{"tools/functions", mapAnthropicTools},
	{"tool_choice/function_call", mapAnthropicToolChoice},
	{"parallel_tool_calls", mapAnthropicParallelTools},
	{"response_format/text.format", mapAnthropicResponseFormat}, // Gateway extension: retain structured outputs and explicit text mode.
	{"reasoning_effort/reasoning", mapAnthropicReasoning},       // Gateway extension over the official ignored field.
	{"n", validateAnthropicN},                                   // Only an explicit 1 is representable.
	// Officially ignored: logprobs, top_logprobs, seed, presence_penalty,
	// frequency_penalty, logit_bias, user, metadata, prediction, service_tier,
	// audio, store and modalities. None enter AnthropicRequest.
}

func applyAnthropicFieldPolicies(req *ResponsesRequest, out *AnthropicRequest) error {
	return applyAnthropicFieldPoliciesWithOptions(req, out, ConversionOptions{})
}

func applyAnthropicFieldPoliciesWithOptions(req *ResponsesRequest, out *AnthropicRequest, opts ConversionOptions) error {
	for _, policy := range anthropicFieldPolicies {
		if policy.apply == nil {
			continue
		}
		apply := policy.apply
		switch policy.field {
		case "tools/functions":
			apply = func(req *ResponsesRequest, out *AnthropicRequest) error {
				return mapAnthropicToolsWithOptions(req, out, opts)
			}
		case "tool_choice/function_call":
			apply = func(req *ResponsesRequest, out *AnthropicRequest) error {
				return mapAnthropicToolChoiceWithOptions(req, out, opts)
			}
		}
		if err := apply(req, out); err != nil {
			var unsupported *UnsupportedConversionError
			if req.anthropicChatSource != nil && errors.As(err, &unsupported) {
				field := unsupported.Field
				field = strings.Replace(field, "text.format", "response_format", 1)
				field = strings.Replace(field, "reasoning.effort", "reasoning_effort", 1)
				return unsupportedConversion(field, unsupported.Reason)
			}
			return err
		}
	}
	return nil
}

// n must survive decoding and the Chat -> Responses intermediate, without
// changing native OpenAI serialization or the reverse converters.
func (r *ChatCompletionsRequest) UnmarshalJSON(data []byte) error {
	type wire ChatCompletionsRequest
	aux := struct {
		*wire
		N               json.RawMessage `json:"n"`
		Verbosity       json.RawMessage `json:"verbosity"`
		Text            json.RawMessage `json:"text"`
		MaxOutputTokens json.RawMessage `json:"max_output_tokens"`
	}{wire: (*wire)(r)}
	if err := json.Unmarshal(data, &aux); err != nil {
		return err
	}
	r.anthropicN = aux.N
	// These extension fields were ignored before they gained typed carriers.
	// Preserve that acceptance range while retaining correctly typed values.
	var verbosity string
	if json.Unmarshal(aux.Verbosity, &verbosity) == nil {
		r.Verbosity = verbosity
	}
	var text *ResponsesText
	if json.Unmarshal(aux.Text, &text) == nil {
		r.Text = text
	}
	var maxOutputTokens *int
	if json.Unmarshal(aux.MaxOutputTokens, &maxOutputTokens) == nil {
		r.MaxOutputTokens = maxOutputTokens
	}
	reasoning, _ := decodeChatReasoning(r.Reasoning, r.ReasoningEffort)
	if reasoning != nil {
		r.ReasoningEffort = reasoning.Effort
	}
	type rawTool struct {
		Type     string        `json:"type"`
		Name     string        `json:"name"`
		Function *ChatFunction `json:"function"`
	}
	var tools []rawTool
	if err := json.Unmarshal(data, &struct {
		Tools *[]rawTool `json:"tools"`
	}{Tools: &tools}); err != nil {
		return err
	}
	r.anthropicDroppedToolNames = nil
	for _, tool := range tools {
		if (tool.Type == "function" && tool.Function != nil) || knownAnthropicServerTool(tool.Type) {
			continue
		}
		name := tool.Name
		if tool.Function != nil {
			name = tool.Function.Name
		}
		if name != "" {
			if r.anthropicDroppedToolNames == nil {
				r.anthropicDroppedToolNames = make(map[string]bool)
			}
			r.anthropicDroppedToolNames[name] = true
		}
	}
	return nil
}

// decodeChatReasoning accepts the Chat extension without tightening decoding.
// The legacy effort wins; malformed or unknown extension members stay ignored.
func decodeChatReasoning(raw json.RawMessage, legacy string) (*ResponsesReasoning, error) {
	var result ResponsesReasoning
	if json.Unmarshal(raw, &result.Effort) != nil {
		var fields map[string]json.RawMessage
		if json.Unmarshal(raw, &fields) == nil {
			_ = json.Unmarshal(fields["effort"], &result.Effort)
			_ = json.Unmarshal(fields["summary"], &result.Summary)
		}
	}
	result.Effort = strings.ToLower(strings.TrimSpace(result.Effort))
	switch result.Effort {
	case "none", "minimal", "low", "medium", "high", "xhigh", "max":
	default:
		result.Effort = ""
	}
	if legacy != "" {
		result.Effort = legacy
	}
	if result.Effort == "" && result.Summary == "" {
		return nil, nil
	}
	return &result, nil
}

func (r *ResponsesRequest) UnmarshalJSON(data []byte) error {
	type wire ResponsesRequest
	aux := struct {
		*wire
		N                   json.RawMessage `json:"n"`
		Stop                json.RawMessage `json:"stop"`
		ResponseFormat      json.RawMessage `json:"response_format"`
		MaxTokens           json.RawMessage `json:"max_tokens"`
		MaxCompletionTokens json.RawMessage `json:"max_completion_tokens"`
		ReasoningEffort     json.RawMessage `json:"reasoning_effort"`
	}{wire: (*wire)(r)}
	if err := json.Unmarshal(data, &aux); err != nil {
		return err
	}
	r.toolsPresence = InspectJSONControlField(data, "tools")
	r.anthropicN = aux.N
	r.anthropicChatSource = nil
	r.anthropicAliases = anthropicRequestAliases{Stop: aux.Stop, ResponseFormat: aux.ResponseFormat, MaxTokens: aux.MaxTokens, MaxCompletionTokens: aux.MaxCompletionTokens, ReasoningEffort: aux.ReasoningEffort}
	return nil
}

type anthropicRequestAliases struct {
	ReasoningEffort     json.RawMessage
	Stop                json.RawMessage
	ResponseFormat      json.RawMessage
	MaxTokens           json.RawMessage
	MaxCompletionTokens json.RawMessage
}

func validateAnthropicN(req *ResponsesRequest, _ *AnthropicRequest) error {
	if len(normalizedRawJSON(req.anthropicN)) == 0 {
		return nil
	}
	var n int
	if json.Unmarshal(req.anthropicN, &n) != nil || n != 1 {
		return gatewayUnsupportedConversion("n", "Anthropic supports exactly one completion; omit n or set it to 1")
	}
	return nil
}

func mapAnthropicTokenLimit(req *ResponsesRequest, out *AnthropicRequest) error {
	limit := req.MaxOutputTokens
	field := "max_output_tokens"
	if limit == nil {
		alias := req.anthropicAliases.MaxTokens
		field = "max_tokens"
		if len(normalizedRawJSON(req.anthropicAliases.MaxCompletionTokens)) > 0 {
			alias = req.anthropicAliases.MaxCompletionTokens
			field = "max_completion_tokens"
		}
		if len(normalizedRawJSON(alias)) > 0 {
			var n int
			if json.Unmarshal(alias, &n) != nil {
				return unsupportedConversion(field, "expected an integer token limit")
			}
			limit = &n
		}
	}
	if err := validateTokenLimit(field, limit); err != nil {
		return err
	}
	out.MaxTokens = 8192
	if limit != nil {
		out.MaxTokens = *limit
	}
	return nil
}

// The official SDK compatibility docs require default sampling on Claude 4.7+
// and the 5.5 specs have model-specific limits. Drop rejected knobs instead of
// rejecting ordinary clients that always send their sampling defaults.
func mapAnthropicSampling(req *ResponsesRequest, out *AnthropicRequest) error {
	temperature, topP := req.Temperature, req.TopP
	if req.anthropicChatSource != nil {
		temperature, topP = req.anthropicChatSource.Temperature, req.anthropicChatSource.TopP
	}
	if temperature != nil {
		v := *temperature
		if v < 0 || math.IsNaN(v) || math.IsInf(v, 0) {
			return gatewayUnsupportedConversion("temperature", "expected a nonnegative finite value")
		}
		v = min(v, 1)
		temperature = &v
	}
	if spec, ok := claude.Claude55(req.Model); ok && spec.Sampling != claude.Claude55SamplingUpstream {
		if temperature != nil && *temperature != 1 {
			temperature = nil
		}
		if topP != nil && (spec.Sampling == claude.Claude55SamplingDefaultOnly && (*topP < 0.99 || *topP > 1) || spec.Sampling == claude.Claude55SamplingDefaultExclusive && *topP != 0.99) {
			topP = nil
		}
		if spec.Sampling == claude.Claude55SamplingDefaultExclusive && temperature != nil {
			topP = nil
		}
	} else if claude.RejectsNonDefaultSampling(req.Model) {
		if temperature != nil && *temperature != 1 {
			temperature = nil
		}
		if topP != nil && *topP != 0.99 {
			topP = nil
		}
		if temperature != nil {
			topP = nil
		}
	}
	// The official OpenAI SDK compatibility docs reject temperature + top_p
	// together. On Claude <=4.6 keep temperature and drop the redundant top_p.
	if claude.IsClaudeModel(req.Model) && !claude.RejectsNonDefaultSampling(req.Model) && temperature != nil {
		topP = nil
	}
	out.Temperature, out.TopP = temperature, topP
	return nil
}

func mapAnthropicStops(req *ResponsesRequest, out *AnthropicRequest) error {
	raw := req.bridgeStop
	if len(raw) == 0 {
		raw = req.anthropicAliases.Stop
	}
	stops, err := parseStopSequences(raw)
	if err != nil {
		return err
	}
	out.StopSeqs = stops[:0]
	for _, stop := range stops {
		if strings.TrimSpace(stop) != "" {
			out.StopSeqs = append(out.StopSeqs, stop)
		}
	}
	return nil
}

func mapAnthropicTools(req *ResponsesRequest, out *AnthropicRequest) error {
	return mapAnthropicToolsWithOptions(req, out, ConversionOptions{})
}

func mapAnthropicToolsWithOptions(req *ResponsesRequest, out *AnthropicRequest, opts ConversionOptions) error {
	tools := req.Tools
	var paths []string
	if source := req.anthropicChatSource; source != nil {
		tools = nil
		for i, tool := range source.Tools {
			field := fmt.Sprintf("tools[%d]", i)
			converted := convertChatToolsToResponses([]ChatTool{tool}, nil)
			if tool.Function != nil {
				for j := range converted {
					converted[j].Strict = tool.Function.Strict
				}
			}
			if tool.Type == "web_search_preview" {
				converted = []ResponsesTool{{Type: "web_search_preview"}}
			}
			if len(converted) == 0 {
				logDroppedAnthropicTool(field+".type", tool.Type)
				continue
			}
			if tool.Type == "function" {
				field += ".function"
			}
			tools = append(tools, converted...)
			paths = append(paths, field)
		}
		for i, f := range source.Functions {
			converted := convertChatToolsToResponses(nil, []ChatFunction{f})
			for j := range converted {
				converted[j].Strict = f.Strict
			}
			tools = append(tools, converted...)
			paths = append(paths, fmt.Sprintf("functions[%d]", i))
		}
	}
	allowed := anthropicAllowedToolIdentities(req, tools, opts)
	for i, tool := range tools {
		if allowed != nil && !allowed[anthropicToolIdentity(tool, opts)] {
			continue
		}
		field := fmt.Sprintf("tools[%d]", i)
		if len(paths) > i {
			field = paths[i]
		}
		if knownAnthropicServerTool(tool.Type) || nativeAnthropicToolType.MatchString(tool.Type) {
			typ, name := tool.Type, tool.Name
			if typ == "web_search" || typ == "web_search_preview" || typ == "google_search" || typ == "web_search_20250305" {
				typ, name = "web_search_20250305", "web_search"
			}
			server := AnthropicTool{CacheControl: tool.CacheControl, DeferLoading: tool.DeferLoading, Custom: tool.Custom, Type: typ, Name: name}
			if typ == "code_execution" || typ != "web_search_20250305" && nativeAnthropicToolType.MatchString(typ) {
				var err error
				server.Description = tool.Description
				server.InputSchema, err = anthropicToolSchema(tool.Parameters, field+".parameters")
				if err != nil {
					return err
				}
			}
			out.Tools = append(out.Tools, server)
			continue
		}
		if tool.Type != "function" && tool.Type != "custom" {
			logDroppedAnthropicTool(field+".type", tool.Type)
			continue
		}
		schema, err := anthropicToolSchema(tool.Parameters, field+".parameters")
		if err != nil {
			return err
		}
		out.Tools = append(out.Tools, AnthropicTool{CacheControl: tool.CacheControl,
			DeferLoading: tool.DeferLoading, Custom: tool.Custom,
			Name: tool.Name, Description: tool.Description, InputSchema: schema, Strict: tool.Strict})
	}
	return nil
}

func anthropicToolIdentity(tool ResponsesTool, opts ConversionOptions) ToolNameIdentity {
	if opts.Bridge != nil && opts.Bridge.ToolNames != nil {
		if identity, ok := opts.Bridge.ToolNames.Reverse[tool.Name]; ok {
			return identity
		}
	}
	return ToolNameIdentity{Kind: tool.Type, Name: tool.Name}
}

func anthropicAllowedToolIdentities(req *ResponsesRequest, tools []ResponsesTool, opts ConversionOptions) map[ToolNameIdentity]bool {
	if opts.Bridge == nil || !opts.Bridge.Enabled {
		return nil
	}
	var choice struct {
		Type  string `json:"type"`
		Tools []struct {
			Type      string `json:"type"`
			Namespace string `json:"namespace"`
			Name      string `json:"name"`
			Function  struct {
				Name string `json:"name"`
			} `json:"function"`
		} `json:"tools"`
	}
	if json.Unmarshal(req.ToolChoice, &choice) != nil || choice.Type != "allowed_tools" {
		return nil
	}
	declared := make(map[ToolNameIdentity]bool, len(tools))
	for _, tool := range tools {
		declared[anthropicToolIdentity(tool, opts)] = true
	}
	allowed := make(map[ToolNameIdentity]bool, len(choice.Tools))
	for i, tool := range choice.Tools {
		name := tool.Name
		if name == "" {
			name = tool.Function.Name
		}
		id := ToolNameIdentity{Kind: tool.Type, Namespace: tool.Namespace, Name: name}
		if opts.Bridge.ToolNames != nil {
			if original, ok := opts.Bridge.ToolNames.Reverse[name]; ok && tool.Namespace == "" {
				id = original
			}
		}
		if declared[id] {
			allowed[id] = true
		} else if opts.Record != nil {
			opts.Record(ConversionNotice{Field: fmt.Sprintf("tool_choice.tools[%d]", i), Action: "omit"})
		}
	}
	return allowed
}

func logDroppedAnthropicTool(field, toolType string) {
	slog.Debug("dropped unsupported tool in Anthropic conversion", "field", field, "tool_type", toolType)
}

var nativeAnthropicToolType = regexp.MustCompile(`^[a-z][a-z0-9_]*_[0-9]{8}$`)

// These server-tool mappings predate the field policy and remain gateway
// extensions. Unknown types must never be passed through to Anthropic.
func knownAnthropicServerTool(typ string) bool {
	switch typ {
	case "web_search", "web_search_preview", "google_search", "web_search_20250305", "code_execution":
		return true
	}
	return false
}

func mapAnthropicToolChoice(req *ResponsesRequest, out *AnthropicRequest) error {
	return mapAnthropicToolChoiceWithOptions(req, out, ConversionOptions{})
}

func mapAnthropicToolChoiceWithOptions(req *ResponsesRequest, out *AnthropicRequest, opts ConversionOptions) error {
	if len(normalizedRawJSON(req.ToolChoice)) == 0 {
		return nil
	}
	if droppedAnthropicToolChoice(req) {
		return gatewayUnsupportedConversion("tool_choice", "the selected tool was dropped because Anthropic does not support its tool type")
	}
	choice, err := convertResponsesToAnthropicToolChoice(req.ToolChoice)
	if err != nil {
		return err
	}
	var value struct {
		Type string `json:"type"`
	}
	_ = json.Unmarshal(choice, &value)
	if opts.Bridge != nil && opts.Bridge.Enabled && len(out.Tools) == 0 && value.Type == "auto" {
		var source struct {
			Type string `json:"type"`
		}
		_ = json.Unmarshal(req.ToolChoice, &source)
		if source.Type == "allowed_tools" {
			choice = json.RawMessage(`{"type":"none"}`)
		}
	}
	if spec, ok := claude.Claude55(req.Model); ok && !spec.ForcedToolChoice && (value.Type == "any" || value.Type == "tool") {
		return gatewayUnsupportedConversion("tool_choice", "this model does not support forced tool_choice; use auto or none")
	}
	if spec, ok := claude.Claude52(req.Model); ok && !spec.ForcedToolChoice && (value.Type == "any" || value.Type == "tool") {
		return gatewayUnsupportedConversion("tool_choice", "this model does not support forced tool_choice; use auto or none")
	}
	out.ToolChoice = choice
	return nil
}

func droppedAnthropicToolChoice(req *ResponsesRequest) bool {
	var choice struct {
		Type     string `json:"type"`
		Name     string `json:"name"`
		Function struct {
			Name string `json:"name"`
		} `json:"function"`
	}
	if json.Unmarshal(req.ToolChoice, &choice) != nil || choice.Type == "allowed_tools" {
		return false
	}
	name := strings.TrimSpace(choice.Name)
	if name == "" {
		name = strings.TrimSpace(choice.Function.Name)
	}
	selected := func(typ, toolName string) bool {
		if name != "" {
			return name == toolName
		}
		return choice.Type != "" && choice.Type == typ
	}
	if source := req.anthropicChatSource; source != nil {
		if source.anthropicDroppedToolNames[name] {
			return true
		}
		for _, tool := range source.Tools {
			toolName := ""
			if tool.Function != nil {
				toolName = tool.Function.Name
			}
			if selected(tool.Type, toolName) && (tool.Type != "function" || tool.Function == nil) && !knownAnthropicServerTool(tool.Type) {
				return true
			}
		}
		return false
	}
	for _, tool := range req.Tools {
		if selected(tool.Type, tool.Name) && tool.Type != "function" && tool.Type != "custom" && !knownAnthropicServerTool(tool.Type) && !nativeAnthropicToolType.MatchString(tool.Type) {
			return true
		}
	}
	return false
}

func mapAnthropicParallelTools(req *ResponsesRequest, out *AnthropicRequest) error {
	if req.ParallelToolCalls == nil || len(out.Tools) == 0 {
		return nil
	}
	choice := map[string]any{"type": "auto"}
	if len(out.ToolChoice) > 0 {
		if err := json.Unmarshal(out.ToolChoice, &choice); err != nil {
			return err
		}
	}
	if choice["type"] != "none" {
		choice["disable_parallel_tool_use"] = !*req.ParallelToolCalls
	}
	out.ToolChoice, _ = json.Marshal(choice)
	return nil
}

func mapAnthropicResponseFormat(req *ResponsesRequest, out *AnthropicRequest) error {
	var raw json.RawMessage
	if req.Text != nil {
		raw = req.Text.Format
	}
	if len(normalizedRawJSON(raw)) == 0 && len(normalizedRawJSON(req.anthropicAliases.ResponseFormat)) > 0 {
		converted, err := chatResponseFormatToResponsesTextFormat(req.anthropicAliases.ResponseFormat)
		if err != nil {
			return err
		}
		raw = converted
	}
	if req.conversionTarget == "gemini" {
		if err := validateResponseFormat(raw, false); err != nil {
			return err
		}
		if len(normalizedRawJSON(raw)) > 0 {
			if out.OutputConfig == nil {
				out.OutputConfig = &AnthropicOutputConfig{}
			}
			out.OutputConfig.Format = append(json.RawMessage(nil), raw...)
		}
		return nil
	}
	format, err := responsesTextFormatToAnthropic(raw)
	if err != nil {
		return err
	}
	if len(format) > 0 {
		out.OutputConfig = &AnthropicOutputConfig{Format: format}
	}
	return nil
}
