package apicompat

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/pkg/openai"
)

type chatMessageContent struct {
	Text  *string
	Parts []ChatContentPart
}

// ChatCompletionsToResponses converts a Chat Completions request into a
// Responses API request. The upstream always streams, so Stream is forced to
// true. store is always false and reasoning.encrypted_content is always
// included so that the response translator has full context.
func ChatCompletionsToResponses(req *ChatCompletionsRequest) (*ResponsesRequest, error) {
	return ChatCompletionsToResponsesWithOptions(req, ConversionOptions{})
}

// ChatCompletionsToResponsesWithOptions reports deliberate parameter mappings.
func ChatCompletionsToResponsesWithOptions(req *ChatCompletionsRequest, opts ConversionOptions) (*ResponsesRequest, error) {
	if req == nil {
		return nil, gatewayUnsupportedConversion("request", "request is nil")
	}
	if _, err := parseStopSequences(req.Stop); err != nil {
		return nil, err
	}
	input, err := convertChatMessagesToResponsesInput(req.Messages, opts)
	if err != nil {
		return nil, err
	}

	inputJSON, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}

	out := &ResponsesRequest{
		CacheControl:         req.CacheControl,
		Model:                req.Model,
		Instructions:         req.Instructions,
		Input:                inputJSON,
		Stream:               true, // upstream always streams
		Include:              []string{"reasoning.encrypted_content"},
		ServiceTier:          req.ServiceTier,
		PromptCacheOptions:   req.PromptCacheOptions,
		PromptCacheKey:       req.PromptCacheKey,
		PromptCacheRetention: req.PromptCacheRetention,
		SafetyIdentifier:     req.SafetyIdentifier,
		ParallelToolCalls:    req.ParallelToolCalls,
		bridgeStop:           append(json.RawMessage(nil), req.Stop...),
	}
	source := *req
	out.anthropicChatSource = &source
	out.anthropicN = req.anthropicN
	out.chatCacheControls = chatInputCacheControls(input)
	if req.geminiToolSignaturesRead {
		for i, item := range input {
			if item.geminiToolSignature != "" {
				if out.geminiToolSignatures == nil {
					out.geminiToolSignatures = make(map[int]string)
				}
				out.geminiToolSignatures[i] = item.geminiToolSignature
			}
		}
	}

	storeFalse := false
	out.Store = &storeFalse

	maxTokens, limitField, err := EffectiveChatMaxOutputTokens(req)
	if err != nil {
		return nil, err
	}
	if maxTokens != nil {
		v := *maxTokens
		out.MaxOutputTokens = &v
	}
	if opts.Record != nil {
		for _, alias := range []struct {
			field string
			value *int
		}{
			{"max_completion_tokens", req.MaxCompletionTokens}, {"max_tokens", req.MaxTokens}, {"max_output_tokens", req.MaxOutputTokens},
		} {
			if alias.field != limitField && alias.value != nil && *alias.value > 0 {
				opts.Record(ConversionNotice{Field: alias.field, Action: "omit"})
			}
		}
	}

	out.Reasoning, err = decodeChatReasoning(req.Reasoning, req.ReasoningEffort)
	if err != nil {
		return nil, err
	}
	if out.Reasoning != nil && out.Reasoning.Effort != "" && out.Reasoning.Summary == "" {
		// An explicit string summary, including an empty one, wins over the
		// legacy default. Ignored extension shapes do not suppress the default.
		fields, _ := rawJSONObject(req.Reasoning)
		var summary string
		if len(normalizedRawJSON(fields["summary"])) == 0 || json.Unmarshal(fields["summary"], &summary) != nil {
			out.Reasoning.Summary = "auto"
		}
	}

	// The caller supplies the final mapped model and applied effort after D2.
	// Do not validate a Sol alias before that policy has selected its effort.
	effort := ""
	if out.Reasoning != nil {
		effort = out.Reasoning.Effort
	}
	if err := openai.ValidateGPT61TerraReasoningEffort(out.Model, effort); err != nil {
		return nil, err
	}
	terra := openai.IsGPT61TerraModelSpelling(out.Model)
	if (!isReasoningModel(out.Model) && !terra) || ((openai.IsGPT6SolOrLunaModelSpelling(out.Model) || terra) && effort == "none") {
		out.Temperature = req.Temperature
		out.TopP = req.TopP
	}
	if err := applyChatResponsesFields(req, out, opts); err != nil {
		return nil, err
	}

	// tools[] and legacy functions[] → ResponsesTool[]
	if len(req.Tools) > 0 || len(req.Functions) > 0 {
		out.Tools = convertChatToolsToResponses(req.Tools, req.Functions)
	}

	// tool_choice: strings and Responses-shaped objects pass through; a named
	// Chat choice nests the name under "function" and must be flattened.
	// Legacy function_call needs mapping.
	if len(normalizedRawJSON(req.ToolChoice)) > 0 {
		out.ToolChoice = convertChatToolChoiceToResponses(req.ToolChoice)
	} else if len(normalizedRawJSON(req.FunctionCall)) > 0 {
		tc, err := convertChatFunctionCallToToolChoice(req.FunctionCall)
		if err != nil {
			return nil, fmt.Errorf("convert function_call: %w", err)
		}
		out.ToolChoice = tc
	}

	return out, nil
}

// applyChatResponsesFields carries only the modeled Chat extensions.
func applyChatResponsesFields(req *ChatCompletionsRequest, out *ResponsesRequest, opts ConversionOptions) error {
	omit := func(field string) {
		if opts.Record != nil {
			opts.Record(ConversionNotice{Field: field, Action: "omit"})
		}
	}
	if metadata := normalizedRawJSON(req.Metadata); len(metadata) > 0 {
		values, valid := rawJSONObject(metadata)
		for _, raw := range values {
			var value string
			if raw[0] != '"' || json.Unmarshal(raw, &value) != nil {
				valid = false
			}
		}
		if valid {
			out.Metadata = metadata
		} else {
			omit("metadata")
		}
	}
	if user := normalizedRawJSON(req.User); len(user) > 0 {
		var value string
		if json.Unmarshal(user, &value) == nil {
			out.User = user
		} else {
			omit("user")
		}
	}
	if include := normalizedRawJSON(req.Include); len(include) > 0 {
		var values []json.RawMessage
		valid := json.Unmarshal(include, &values) == nil
		var included []string
		seen := make(map[string]bool)
		for _, raw := range values {
			var value string
			if raw[0] != '"' || json.Unmarshal(raw, &value) != nil {
				valid = false
				break
			}
			if !seen[value] {
				included = append(included, value)
				seen[value] = true
			}
		}
		if valid {
			if !seen["reasoning.encrypted_content"] {
				included = append(included, "reasoning.encrypted_content")
			}
			out.Include = included
		} else {
			omit("include")
		}
	}

	// Preserve the existing Chat response_format precedence. text.format is
	// used when that field is absent; validation of the selected format is shared.
	format, err := chatResponseFormatToResponsesTextFormat(req.ResponseFormat)
	if err != nil {
		return err
	}
	verbosity := req.Verbosity
	if req.Text != nil {
		if len(format) == 0 {
			// The baseline Chat DTO ignored text; an invalid format alone is
			// omitted instead of rejecting a request that used to succeed.
			if validateResponseFormat(req.Text.Format, false) == nil {
				format = normalizedRawJSON(req.Text.Format)
			} else {
				omit("text.format")
			}
		} else if len(normalizedRawJSON(req.Text.Format)) > 0 && opts.Record != nil {
			opts.Record(ConversionNotice{Field: "text.format", Action: "omit"})
		}
		if req.Text.Verbosity != "" {
			verbosity = req.Text.Verbosity
			if req.Verbosity != "" && opts.Record != nil {
				opts.Record(ConversionNotice{Field: "verbosity", Action: "omit"})
			}
		}
	}
	if len(format) > 0 || verbosity != "" {
		out.Text = &ResponsesText{Format: format, Verbosity: verbosity}
	}
	return nil
}

// convertChatMessagesToResponsesInput converts the Chat Completions messages
// array into a Responses API input items array.
func convertChatMessagesToResponsesInput(msgs []ChatMessage, opts ConversionOptions) ([]ResponsesInputItem, error) {
	var out []ResponsesInputItem
	legacyIDs := legacyFunctionCallIDs{msgs: msgs}
	for messageIndex, m := range msgs {
		switch {
		case m.Role == "assistant" && m.FunctionCall != nil && len(m.ToolCalls) == 0:
			m.ToolCalls = []ChatToolCall{{
				ID:       legacyIDs.assign(m.FunctionCall.Name),
				Type:     "function",
				Function: *m.FunctionCall,
			}}
		case m.Role == "function" && m.ToolCallID == "":
			m.ToolCallID = legacyIDs.claim(m.Name)
		}
		items, err := chatMessageToResponsesItems(m, opts, messageIndex)
		if err != nil {
			return nil, err
		}
		applyChatMessageCacheControl(items, m)
		out = append(out, items...)
	}
	return out, nil
}

// legacyFunctionCallIDs pairs legacy function calls with their results. Legacy
// function calling carries no call IDs: the assistant turn has function_call
// and the role=function result refers to it only by name, while the Responses
// API pairs function_call and function_call_output by call_id. IDs follow
// message order, so a replayed history converts to the same input, and skip
// IDs already used by tool_calls in the same conversation.
type legacyFunctionCallIDs struct {
	msgs    []ChatMessage
	used    map[string]bool
	next    int
	pending map[string][]string
}

// assign returns a new call ID for a legacy function call and queues it for
// the next result with the same function name.
func (ids *legacyFunctionCallIDs) assign(name string) string {
	if ids.used == nil {
		ids.used = make(map[string]bool)
		ids.pending = make(map[string][]string)
		for _, m := range ids.msgs {
			for _, tc := range m.ToolCalls {
				ids.used[tc.ID] = true
			}
			if m.ToolCallID != "" {
				ids.used[m.ToolCallID] = true
			}
		}
	}
	var id string
	for {
		ids.next++
		id = fmt.Sprintf("call_legacy_%d", ids.next)
		if !ids.used[id] {
			break
		}
	}
	ids.used[id] = true
	ids.pending[name] = append(ids.pending[name], id)
	return id
}

// claim returns the oldest unanswered call ID for name, or "" when no legacy
// call with that name precedes the result.
func (ids *legacyFunctionCallIDs) claim(name string) string {
	queue := ids.pending[name]
	if len(queue) == 0 {
		return ""
	}
	ids.pending[name] = queue[1:]
	return queue[0]
}

// chatMessageToResponsesItems converts a single ChatMessage into one or more
// ResponsesInputItem values.
func chatMessageToResponsesItems(m ChatMessage, opts ConversionOptions, messageIndex int) ([]ResponsesInputItem, error) {
	switch m.Role {
	case "system", "developer":
		return chatSystemToResponses(m)
	case "user":
		return chatUserToResponses(m)
	case "assistant":
		return chatAssistantToResponses(m, opts, messageIndex)
	case "tool":
		return chatToolToResponses(m)
	case "function":
		return chatFunctionToResponses(m)
	default:
		return nil, gatewayUnsupportedConversion("messages.role", "unsupported message role")
	}
}

// chatSystemToResponses converts a system or developer message, keeping its
// role: the Responses API accepts both, and developer must not be demoted to
// a user turn.
func chatSystemToResponses(m ChatMessage) ([]ResponsesInputItem, error) {
	parsed, err := parseChatMessageContent(m.Content)
	if err != nil {
		return nil, err
	}
	content, err := marshalChatInputContent(parsed)
	if err != nil {
		return nil, err
	}
	return []ResponsesInputItem{{Type: "message", Role: m.Role, Content: content}}, nil
}

// chatUserToResponses converts a user message, handling both plain strings and
// multi-modal content arrays.
func chatUserToResponses(m ChatMessage) ([]ResponsesInputItem, error) {
	parsed, err := parseChatMessageContent(m.Content)
	if err != nil {
		return nil, fmt.Errorf("parse user content: %w", err)
	}
	content, err := marshalChatInputContent(parsed)
	if err != nil {
		return nil, err
	}
	return []ResponsesInputItem{{Type: "message", Role: "user", Content: content}}, nil
}

// chatAssistantToResponses converts an assistant message. If there is both
// text content and tool_calls, the text is emitted as an assistant message
// first, then each tool_call becomes a function_call item. If the content is
// empty/nil and there are tool_calls, only function_call items are emitted.
func chatAssistantToResponses(m ChatMessage, opts ConversionOptions, messageIndex int) ([]ResponsesInputItem, error) {
	var prefix []ResponsesInputItem
	if opts.SupportsPlaintextReasoningInput {
		reasoning, visible, err := splitChatAssistantContent(m)
		if err != nil {
			return nil, err
		}
		m.ReasoningContent, m.Content = "", visible
		if reasoning != "" {
			raw, err := json.Marshal([]ResponsesContentPart{{Type: "reasoning_text", Text: reasoning}})
			if err != nil {
				return nil, err
			}
			prefix = []ResponsesInputItem{{Type: "reasoning", Content: raw}}
		}
	}
	var items []ResponsesInputItem
	content := ""

	if m.ReasoningContent != "" {
		content = "<thinking>" + m.ReasoningContent + "</thinking>"
	}

	// Emit assistant message with output_text if content is non-empty.
	if len(m.Content) > 0 {
		s, err := parseAssistantContent(m.Content)
		if err != nil {
			return nil, err
		}
		if s != "" {
			if content != "" {
				content += "\n"
			}
			content += s
		}
	}

	if content != "" {
		parts := []ResponsesContentPart{{Type: "output_text", Text: content}}
		partsJSON, err := json.Marshal(parts)
		if err != nil {
			return nil, err
		}
		items = append(items, ResponsesInputItem{Type: "message", Role: "assistant", Content: partsJSON})
	}

	// Preserve explicit assistant block checkpoints rather than flattening
	// them into a single text field. The existing text conversion still handles
	// thinking content, without making thinking itself cacheable.
	var rawParts []json.RawMessage
	if json.Unmarshal(m.Content, &rawParts) == nil {
		hasCache := false
		for _, raw := range rawParts {
			var part ChatContentPart
			if json.Unmarshal(raw, &part) == nil && part.CacheControl != nil {
				hasCache = true
			}
		}
		if hasCache {
			var parts []ResponsesContentPart
			if m.ReasoningContent != "" {
				parts = append(parts, ResponsesContentPart{Type: "output_text", Text: "<thinking>" + m.ReasoningContent + "</thinking>"})
			}
			for _, raw := range rawParts {
				var part ChatContentPart
				if json.Unmarshal(raw, &part) != nil {
					continue
				}
				text, _ := parseAssistantContent(append(append([]byte{'['}, raw...), ']'))
				if text == "" {
					continue
				}
				cc := part.CacheControl
				if part.Type == "thinking" || part.Type == "redacted_thinking" || part.Type == "reasoning" {
					cc = nil
				}
				parts = append(parts, ResponsesContentPart{Type: "output_text", Text: text, CacheControl: cc})
			}
			if len(parts) > 0 {
				raw, err := json.Marshal(parts)
				if err != nil {
					return nil, err
				}
				items = []ResponsesInputItem{{Type: "message", Role: "assistant", Content: raw}}
			}
		}
	}

	// Emit one function_call item per tool_call.
	for _, tc := range m.ToolCalls {
		args := tc.Function.Arguments
		if args == "" {
			args = "{}"
		}
		items = append(items, ResponsesInputItem{
			Type:                "function_call",
			CallID:              tc.ID,
			Name:                tc.Function.Name,
			Arguments:           args,
			geminiToolSignature: tc.geminiToolSignature,
		})
	}

	return append(prefix, items...), nil
}

// parseAssistantContent returns assistant content as plain text.
//
// Supported formats:
// - JSON string
// - JSON array of typed parts (e.g. [{"type":"text","text":"..."}])
//
// For structured thinking/reasoning parts, it preserves semantics by wrapping
// the text in explicit tags so downstream can still distinguish it from normal text.
func parseAssistantContent(raw json.RawMessage) (string, error) {
	if len(raw) == 0 {
		return "", nil
	}

	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s, nil
	}

	var parts []map[string]any
	if err := json.Unmarshal(raw, &parts); err != nil {
		return "", gatewayUnsupportedConversion("content", "expected a string or content part array")
	}

	var b strings.Builder
	write := func(v string) error {
		_, err := b.WriteString(v)
		return err
	}
	for _, p := range parts {
		typ, _ := p["type"].(string)
		text, _ := p["text"].(string)
		thinking, _ := p["thinking"].(string)

		switch typ {
		case "thinking", "reasoning":
			if thinking != "" {
				if err := write("<thinking>"); err != nil {
					return "", err
				}
				if err := write(thinking); err != nil {
					return "", err
				}
				if err := write("</thinking>"); err != nil {
					return "", err
				}
			} else if text != "" {
				if err := write("<thinking>"); err != nil {
					return "", err
				}
				if err := write(text); err != nil {
					return "", err
				}
				if err := write("</thinking>"); err != nil {
					return "", err
				}
			}
		case "text", "output_text":
			if text != "" {
				if err := write(text); err != nil {
					return "", err
				}
			}
		default:
			return "", gatewayUnsupportedConversion("content.type", "unsupported assistant content part")
		}
	}

	return b.String(), nil
}

// chatToolToResponses converts a tool result message (role=tool) into a
// function_call_output item.
func chatToolToResponses(m ChatMessage) ([]ResponsesInputItem, error) {
	parsed, err := parseChatMessageContent(m.Content)
	if err != nil {
		return nil, err
	}
	if parsed.Text == nil {
		parts, err := convertChatContentPartsToResponses(parsed.Parts)
		if err != nil {
			return nil, err
		}
		for _, part := range parts {
			if part.Type == "input_image" || part.Type == "input_file" {
				raw, _ := json.Marshal(parts)
				return []ResponsesInputItem{{Type: "function_call_output", CallID: m.ToolCallID, outputRaw: raw}}, nil
			}
		}
	}
	output, err := parseChatContent(m.Content)
	if err != nil {
		return nil, err
	}
	if output == "" {
		output = "(empty)"
	}
	return []ResponsesInputItem{{
		Type:   "function_call_output",
		CallID: m.ToolCallID,
		Output: output,
	}}, nil
}

// chatFunctionToResponses converts a legacy function result message
// (role=function) into a function_call_output item. ToolCallID holds the ID
// assigned to the matching legacy call (see legacyFunctionCallIDs); without a
// matching call the Name field is used as call_id.
func chatFunctionToResponses(m ChatMessage) ([]ResponsesInputItem, error) {
	if m.ToolCallID == "" {
		m.ToolCallID = m.Name
	}
	return chatToolToResponses(m)
}

// parseChatContent returns the string value of a ChatMessage Content field.
// Content can be a JSON string or an array of typed parts. Array content is
// flattened to text by concatenating text parts and ignoring non-text parts.
func parseChatContent(raw json.RawMessage) (string, error) {
	parsed, err := parseChatMessageContent(raw)
	if err != nil {
		return "", err
	}
	if parsed.Text != nil {
		return *parsed.Text, nil
	}
	return flattenChatContentParts(parsed.Parts), nil
}

func parseChatMessageContent(raw json.RawMessage) (chatMessageContent, error) {
	if len(raw) == 0 {
		return chatMessageContent{Text: stringPtr("")}, nil
	}

	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return chatMessageContent{Text: &s}, nil
	}

	var parts []ChatContentPart
	if err := json.Unmarshal(raw, &parts); err == nil {
		return chatMessageContent{Parts: parts}, nil
	}

	return chatMessageContent{}, gatewayUnsupportedConversion("content", "expected a string or content part array")
}

func marshalChatInputContent(content chatMessageContent) (json.RawMessage, error) {
	if content.Text != nil {
		return json.Marshal(*content.Text)
	}
	parts, err := convertChatContentPartsToResponses(content.Parts)
	if err != nil {
		return nil, err
	}
	if len(parts) == 0 {
		// A nil slice marshals to JSON null, which the upstream Responses API
		// rejects ("expected an array of objects or string, but got null").
		// Fall back to an empty string when no usable parts remain.
		return json.Marshal("")
	}
	return json.Marshal(parts)
}

func convertChatContentPartsToResponses(parts []ChatContentPart) ([]ResponsesContentPart, error) {
	var responseParts []ResponsesContentPart
	for _, p := range parts {
		switch p.Type {
		case "text":
			if p.Text != "" || len(p.PromptCacheBreakpoint) > 0 {
				responseParts = append(responseParts, ResponsesContentPart{
					PromptCacheBreakpoint: p.PromptCacheBreakpoint,
					CacheControl:          p.CacheControl,
					Type:                  "input_text",
					Text:                  p.Text,
				})
			}
		case "image_url":
			if p.ImageURL == nil || p.ImageURL.URL == "" || isEmptyBase64DataURI(p.ImageURL.URL) {
				return nil, gatewayUnsupportedConversion("content.image_url", "missing or empty image source")
			}
			if p.ImageURL.Detail != "" && p.ImageURL.Detail != "auto" && p.ImageURL.Detail != "low" && p.ImageURL.Detail != "high" {
				return nil, gatewayUnsupportedConversion("content.image_url.detail", "expected auto, low or high")
			}
			responseParts = append(responseParts, ResponsesContentPart{
				PromptCacheBreakpoint: p.PromptCacheBreakpoint,
				CacheControl:          p.CacheControl,
				Type:                  "input_image",
				ImageURL:              p.ImageURL.URL,
				Detail:                p.ImageURL.Detail,
			})
		case "file":
			if p.File == nil || (p.File.FileData == "" && p.File.FileID == "") || (p.File.FileData != "" && p.File.FileID != "") {
				return nil, gatewayUnsupportedConversion("content.file", "expected exactly one file_data or file_id source")
			}
			responseParts = append(responseParts, ResponsesContentPart{
				PromptCacheBreakpoint: p.PromptCacheBreakpoint,
				CacheControl:          p.CacheControl,
				Type:                  "input_file",
				Filename:              p.File.Filename,
				FileData:              p.File.FileData,
				FileID:                p.File.FileID,
			})
		default:
			return nil, gatewayUnsupportedConversion("content.type", "unsupported Chat content part")
		}
	}
	return responseParts, nil
}

func isEmptyBase64DataURI(raw string) bool {
	if !strings.HasPrefix(raw, "data:") {
		return false
	}
	rest := strings.TrimPrefix(raw, "data:")
	semicolonIdx := strings.Index(rest, ";")
	if semicolonIdx < 0 {
		return false
	}
	rest = rest[semicolonIdx+1:]
	if !strings.HasPrefix(rest, "base64,") {
		return false
	}
	return strings.TrimSpace(strings.TrimPrefix(rest, "base64,")) == ""
}

func flattenChatContentParts(parts []ChatContentPart) string {
	var textParts []string
	for _, p := range parts {
		if p.Type == "text" && p.Text != "" {
			textParts = append(textParts, p.Text)
		}
	}
	return strings.Join(textParts, "")
}

func stringPtr(s string) *string {
	return &s
}

// convertChatToolsToResponses maps Chat Completions tool definitions and legacy
// function definitions to Responses API tool definitions.
func convertChatToolsToResponses(tools []ChatTool, functions []ChatFunction) []ResponsesTool {
	var out []ResponsesTool

	for _, t := range tools {
		toolType := strings.ToLower(strings.TrimSpace(t.Type))
		if toolType == "x_search" {
			out = append(out, ResponsesTool{
				Type:                     "x_search",
				AllowedXHandles:          t.AllowedXHandles,
				ExcludedXHandles:         t.ExcludedXHandles,
				FromDate:                 t.FromDate,
				ToDate:                   t.ToDate,
				EnableImageUnderstanding: t.EnableImageUnderstanding,
				EnableVideoUnderstanding: t.EnableVideoUnderstanding,
			})
			continue
		}
		if toolType == "web_search" || toolType == "code_execution" {
			out = append(out, ResponsesTool{Type: toolType})
			continue
		}
		if t.Type != "function" || t.Function == nil {
			continue
		}
		rt := ResponsesTool{
			CacheControl: t.CacheControl,
			DeferLoading: t.DeferLoading,
			Custom:       t.Custom,
			Type:         "function",
			Name:         t.Function.Name,
			Description:  t.Function.Description,
			Parameters:   t.Function.Parameters,
			Strict:       defaultStrictFalse(t.Function.Strict),
		}
		if rt.CacheControl == nil {
			rt.CacheControl = t.Function.CacheControl
		}
		if rt.DeferLoading == nil {
			rt.DeferLoading = t.Function.DeferLoading
		}
		if len(rt.Custom) == 0 {
			rt.Custom = t.Function.Custom
		}
		out = append(out, rt)
	}

	// Legacy functions[] are treated as function-type tools.
	for _, f := range functions {
		rt := ResponsesTool{
			Type:        "function",
			Name:        f.Name,
			Description: f.Description,
			Parameters:  f.Parameters,
			Strict:      defaultStrictFalse(f.Strict),
		}
		out = append(out, rt)
	}

	return out
}

func defaultStrictFalse(src *bool) *bool {
	if src == nil {
		value := false
		return &value
	}
	return src
}

// convertChatToolChoiceToResponses maps a Chat Completions tool_choice to the
// Responses API shape.
//
//	{"type":"function","function":{"name":"X"}} → {"type":"function","name":"X"}
//
// Strings ("auto", "none", "required") and objects that already use the
// Responses shape are returned unchanged.
func convertChatToolChoiceToResponses(raw json.RawMessage) json.RawMessage {
	var choice struct {
		Type     string `json:"type"`
		Function *struct {
			Name string `json:"name"`
		} `json:"function"`
	}
	if err := json.Unmarshal(raw, &choice); err != nil || choice.Type != "function" || choice.Function == nil {
		return raw
	}
	name := strings.TrimSpace(choice.Function.Name)
	if name == "" {
		return raw
	}
	flat, err := json.Marshal(map[string]string{"type": "function", "name": name})
	if err != nil {
		return raw
	}
	return flat
}

// convertChatFunctionCallToToolChoice maps the legacy function_call field to a
// Responses API tool_choice value.
//
//	"auto" → "auto"
//	"none" → "none"
//	{"name":"X"} → {"type":"function","name":"X"}
func convertChatFunctionCallToToolChoice(raw json.RawMessage) (json.RawMessage, error) {
	// Try string first ("auto", "none", etc.) — pass through as-is.
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return json.Marshal(s)
	}

	// Object form: {"name":"X"}
	var obj struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(raw, &obj); err != nil {
		return nil, err
	}
	return json.Marshal(map[string]any{
		"type": "function",
		"name": obj.Name,
	})
}
