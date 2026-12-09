package apicompat

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/pkg/claude"
)

// ResponsesToAnthropicRequest converts a Responses API request into an
// Anthropic Messages request. This is the reverse of AnthropicToResponses and
// enables Anthropic platform groups to accept OpenAI Responses API requests
// by converting them to the native /v1/messages format before forwarding upstream.
func ResponsesToAnthropicRequest(req *ResponsesRequest) (*AnthropicRequest, error) {
	if req == nil {
		return nil, gatewayUnsupportedConversion("request", "request is nil")
	}
	_, is55 := claude.Claude55(req.Model)
	return responsesToAnthropicRequest(req, is55, nil)
}

// ResponsesToAnthropicRequestWithOptions is the explicit API-key/Gemini
// intermediate entry. Bridge-only policies remain gated by opts.Bridge.
func ResponsesToAnthropicRequestWithOptions(req *ResponsesRequest, opts ConversionOptions) (*AnthropicRequest, error) {
	if req == nil {
		return nil, gatewayUnsupportedConversion("request", "request is nil")
	}
	if bridgeEnabled(opts.Bridge) {
		var err error
		req, err = prepareBridgeAnthropicRequest(req, opts)
		if err != nil {
			return nil, err
		}
	}
	_, is55 := claude.Claude55(req.Model)
	spec, ok := claude.Claude52(req.Model)
	return responsesToAnthropicRequest(req, is55 || (ok && spec.PreserveSignedThinking), &opts)
}

func responsesToAnthropicRequest(req *ResponsesRequest, preserveThinking bool, opts *ConversionOptions) (*AnthropicRequest, error) {
	out := &AnthropicRequest{CacheControl: req.CacheControl, Model: req.Model, Stream: req.Stream}
	policyOpts := ConversionOptions{}
	if opts != nil {
		policyOpts = *opts
	}
	if err := applyAnthropicFieldPoliciesWithOptions(req, out, policyOpts); err != nil {
		return nil, err
	}
	input := req.Input
	var restore map[string]string
	if opts != nil {
		var err error
		input, restore, err = bridgeHistoryOccurrences(input)
		if err != nil {
			return nil, err
		}
	}
	system, messages, err := convertResponsesInputToAnthropicWithOptions(req.Instructions, input, preserveThinking, opts, req.geminiToolSignatures, req.chatCacheControls...)
	if err != nil {
		return nil, err
	}
	restoreBridgeAnthropicHistory(messages, restore, opts)
	out.Messages = messages
	if len(system) > 0 {
		out.System = system
	}

	return out, nil
}

// convertResponsesInputToAnthropic extracts system prompt and messages from
// a Responses API instructions + input array. Returns the system as raw JSON
// (for Anthropic's polymorphic system field) and a list of Anthropic messages.
// chatCacheControls are ResponsesRequest.chatCacheControls, aligned with input.
func convertResponsesInputToAnthropic(instructions string, inputRaw json.RawMessage, preserveThinking bool, chatCacheControls ...*AnthropicCacheControl) (json.RawMessage, []AnthropicMessage, error) {
	return convertResponsesInputToAnthropicWithOptions(instructions, inputRaw, preserveThinking, nil, nil, chatCacheControls...)
}

func convertResponsesInputToAnthropicWithOptions(instructions string, inputRaw json.RawMessage, preserveThinking bool, opts *ConversionOptions, geminiToolSignatures map[int]string, chatCacheControls ...*AnthropicCacheControl) (json.RawMessage, []AnthropicMessage, error) {
	var systemParts []string
	var systemBlocks []AnthropicContentBlock
	if instructions != "" {
		systemParts = append(systemParts, instructions)
		systemBlocks = append(systemBlocks, AnthropicContentBlock{Type: "text", Text: instructions})
	}

	// Try as plain string input.
	var inputStr string
	if err := json.Unmarshal(inputRaw, &inputStr); err == nil {
		content, _ := json.Marshal(inputStr)
		var system json.RawMessage
		if len(systemParts) > 0 {
			system, _ = json.Marshal(strings.Join(systemParts, "\n\n"))
		}
		return system, []AnthropicMessage{{Role: "user", Content: content}}, nil
	}

	var items []ResponsesInputItem
	if err := json.Unmarshal(inputRaw, &items); err != nil {
		return nil, nil, gatewayUnsupportedConversion("input", "expected a string or input item array")
	}
	restoreChatCacheControls(items, chatCacheControls)

	var messages []AnthropicMessage

	for itemIndex, item := range items {
		field := fmt.Sprintf("input[%d]", itemIndex)
		if item.Type != "" && item.Type != "message" && item.Type != "function_call" && item.Type != "function_call_output" && item.Type != "reasoning" {
			return nil, nil, gatewayUnsupportedConversion("input.type", "unsupported Responses input item")
		}
		switch {
		case item.Role == "system" || item.Role == "developer":
			validated, err := convertResponsesUserToAnthropicContentWithOptions(item.Content, opts, field+".content")
			if err != nil {
				return nil, nil, err
			}
			for _, block := range parseContentBlocks(validated) {
				if block.Type != "text" {
					return nil, nil, gatewayUnsupportedConversion("input.content", "Anthropic system messages only support text")
				}
			}
			text := extractTextFromContent(item.Content)
			if text != "" {
				systemParts = append(systemParts, text)
				converted, convErr := convertResponsesUserToAnthropicContentWithOptions(item.Content, opts, field+".content")
				if convErr != nil {
					return nil, nil, convErr
				}
				var blocks []AnthropicContentBlock
				if json.Unmarshal(converted, &blocks) != nil {
					blocks = []AnthropicContentBlock{{Type: "text", Text: text}}
				}
				blocks = applyMessageCacheControl(blocks, item.CacheControl)
				systemBlocks = append(systemBlocks, blocks...)
			}

		case item.Type == "function_call":
			// function_call → assistant message with tool_use block
			input := json.RawMessage("{}")
			if item.Arguments != "" {
				input = json.RawMessage(item.Arguments)
			}
			block := AnthropicContentBlock{
				Type:      "tool_use",
				ID:        responsesCallIDForTarget(item.CallID, opts),
				Name:      item.Name,
				Input:     input,
				Signature: geminiToolSignatures[itemIndex],
			}
			block.CacheControl = responsesItemCacheControl(item)
			blockJSON, _ := json.Marshal([]AnthropicContentBlock{block})
			messages = append(messages, AnthropicMessage{
				Role:    "assistant",
				Content: blockJSON,
			})

		case item.Type == "function_call_output":
			// function_call_output → user message with tool_result block
			contentJSON, err := responsesFunctionOutputToAnthropicContentWithOptions(item, opts, field+".output")
			if err != nil {
				return nil, nil, err
			}
			block := AnthropicContentBlock{
				Type:      "tool_result",
				ToolUseID: responsesCallIDForTarget(item.CallID, opts),
				Content:   contentJSON,
			}
			block.CacheControl = responsesToolOutputCacheControl(item)
			blockJSON, _ := json.Marshal([]AnthropicContentBlock{block})
			messages = append(messages, AnthropicMessage{
				Role:    "user",
				Content: blockJSON,
			})

		case item.Type == "reasoning":
			// Only decode marked Anthropic bridge envelopes, not arbitrary
			// OpenAI ciphertext. The upstream remains responsible for signature validation.
			if preserveThinking && strings.HasPrefix(item.EncryptedContent, anthropicThinkingEnvelopePrefix) {
				block, _, err := DecodeAnthropicThinkingEnvelope(item.EncryptedContent)
				if err != nil {
					return nil, nil, err
				}
				content, err := json.Marshal([]AnthropicContentBlock{block})
				if err != nil {
					return nil, nil, err
				}
				messages = append(messages, AnthropicMessage{Role: "assistant", Content: content})
			}

		case item.Role == "user":
			content, err := convertResponsesUserToAnthropicContentWithOptions(item.Content, opts, field+".content")
			if err != nil {
				return nil, nil, err
			}
			content = applyMessageCacheControlJSON(content, item.CacheControl)
			// 内容里只有网关不认识的分片时，sanitize 会得到空串。Anthropic 拒收
			// 空内容消息（"all messages must have non-empty content"），整条丢掉
			// 比发一条必然 400 的消息更可用。
			if anthropicContentIsEmpty(content) {
				continue
			}
			messages = append(messages, AnthropicMessage{
				Role:    "user",
				Content: content,
			})

		case item.Role == "assistant":
			content, err := convertResponsesAssistantToAnthropicContent(item.Content)
			if err != nil {
				return nil, nil, err
			}
			content = applyMessageCacheControlJSON(content, item.CacheControl)
			// 同上：分片全不认识时会退化成单个空 text 块，而 Anthropic 拒收
			// 空文本块（"text content blocks must contain non-whitespace text"）。
			if anthropicContentIsEmpty(content) || anthropicContentIsOnlyBlankText(content) {
				continue
			}
			messages = append(messages, AnthropicMessage{
				Role:    "assistant",
				Content: content,
			})

		default:
			return nil, nil, gatewayUnsupportedConversion("input.role", "unsupported message role")
		}
	}

	// Repair tool_use/tool_result pairing, then merge consecutive same-role
	// messages (Anthropic requires alternating roles). The first merge groups
	// parallel calls (and their results) so the pairing pass sees them together;
	// the pairing pass may re-split a user turn (e.g. when an injected message
	// sat between a call and its output), so a second merge restores alternation.
	messages = mergeConsecutiveMessages(messages)
	messages = normalizeAnthropicToolPairing(messages)
	messages = mergeConsecutiveMessages(messages)

	var system json.RawMessage
	if len(systemParts) > 0 {
		system, _ = json.Marshal(strings.Join(systemParts, "\n\n"))
		for _, block := range systemBlocks {
			if block.CacheControl != nil {
				system, _ = json.Marshal(systemBlocks)
				break
			}
		}
	}

	return system, messages, nil
}

func responsesFunctionOutputToAnthropicContentWithOptions(item ResponsesInputItem, opts *ConversionOptions, field string) (json.RawMessage, error) {
	if len(item.outputRaw) == 0 {
		output := item.Output
		if output == "" {
			output = "(empty)"
		}
		content, _ := json.Marshal(output)
		return content, nil
	}

	var parts []ResponsesContentPart
	if err := json.Unmarshal(item.outputRaw, &parts); err == nil {
		// Ordinary tool data can be an array of untyped JSON objects. Keep it
		// opaque; only a typed content array opts into media conversion.
		typed := false
		for _, part := range parts {
			typed = typed || part.Type != ""
		}
		if len(parts) > 0 && !typed {
			return json.Marshal(item.Output)
		}
		blocks := make([]AnthropicContentBlock, 0, len(parts))
		for partIndex, part := range parts {
			switch part.Type {
			case "input_text", "output_text", "text":
				if part.Text != "" {
					blocks = append(blocks, AnthropicContentBlock{Type: "text", Text: part.Text})
				}
			case "input_image", "input_file":
				// The final part's cache marker is already lifted to tool_result.
				part.CacheControl = nil
				block, err := bridgeMediaToAnthropic(part, opts, fmt.Sprintf("%s[%d]", field, partIndex))
				if err != nil {
					return nil, err
				}
				blocks = append(blocks, block)
			default:
				return nil, gatewayUnsupportedConversion("input.output", "unsupported tool output content part")
			}
		}
		if len(blocks) > 0 {
			content, _ := json.Marshal(blocks)
			return content, nil
		}
		if len(parts) == 0 {
			content, _ := json.Marshal("(empty)")
			return content, nil
		}
	}

	content, _ := json.Marshal(item.Output)
	return content, nil
}

// normalizeAnthropicToolPairing rebuilds the message sequence so it satisfies
// Anthropic's tool_use/tool_result invariants, which the naive item-by-item
// conversion violates whenever the Responses history interleaves anything
// between a function_call and its function_call_output:
//
//   - every tool_result block must have a matching tool_use in the immediately
//     preceding assistant message ("tool_result ... must have a corresponding
//     tool_use block in the previous message");
//   - every tool_use block must be answered by a tool_result in the immediately
//     following user message (Anthropic rejects unanswered tool_use ids);
//   - user/assistant turns must alternate.
//
// codex (Responses, store:false) re-sends the whole history each turn and
// frequently injects items between a call and its output — a developer/approval
// notice, or a sibling parallel call whose output never arrived. The unrepaired
// converter emits each function_call as its own assistant message and each
// output as its own user message, so any such interleaving breaks
// tool_use↔tool_result adjacency and yields an upstream 400.
//
// The repair indexes every tool_result by its tool_use id, then for each
// assistant message carrying tool_use blocks keeps only the answered ones
// (dropping unanswered/dangling calls — and the assistant message entirely if it
// has no other content) and emits the matching tool_result blocks, in call
// order, as the very next user message. Standalone tool_result blocks are
// dropped from their original position (re-emitted adjacent to their call);
// orphan tool_results with no announcing tool_use are dropped. Non-tool content
// passes through in place. This mirrors normalizeChatMessages on the
// Responses→Chat path.
func normalizeAnthropicToolPairing(messages []AnthropicMessage) []AnthropicMessage {
	// Index every tool_result block by its tool_use id (last wins on dup).
	results := make(map[string]AnthropicContentBlock)
	for _, m := range messages {
		if m.Role != "user" {
			continue
		}
		for _, b := range parseContentBlocks(m.Content) {
			if b.Type == "tool_result" && b.ToolUseID != "" {
				results[b.ToolUseID] = b
			}
		}
	}

	out := make([]AnthropicMessage, 0, len(messages))
	for _, m := range messages {
		blocks := parseContentBlocks(m.Content)
		switch m.Role {
		case "assistant":
			var toolUses, others []AnthropicContentBlock
			for _, b := range blocks {
				if b.Type == "tool_use" {
					toolUses = append(toolUses, b)
				} else {
					others = append(others, b)
				}
			}
			if len(toolUses) == 0 {
				out = append(out, m)
				continue
			}
			kept := make([]AnthropicContentBlock, 0, len(toolUses))
			for _, tu := range toolUses {
				if _, ok := results[tu.ID]; ok {
					kept = append(kept, tu)
				}
			}
			if len(kept) == 0 {
				// No answered calls: keep any non-tool content, else drop.
				if len(others) > 0 {
					out = append(out, anthropicMessageFromBlocks("assistant", others))
				}
				continue
			}
			asstBlocks := make([]AnthropicContentBlock, 0, len(others)+len(kept))
			asstBlocks = append(asstBlocks, others...)
			asstBlocks = append(asstBlocks, kept...)
			out = append(out, anthropicMessageFromBlocks("assistant", asstBlocks))

			resBlocks := make([]AnthropicContentBlock, 0, len(kept))
			for _, tu := range kept {
				resBlocks = append(resBlocks, results[tu.ID])
			}
			out = append(out, anthropicMessageFromBlocks("user", resBlocks))

		case "user":
			var nonResult []AnthropicContentBlock
			hasResult := false
			for _, b := range blocks {
				if b.Type == "tool_result" {
					hasResult = true
					continue
				}
				nonResult = append(nonResult, b)
			}
			if !hasResult {
				out = append(out, m)
				continue
			}
			// The tool_result blocks are re-emitted next to their call; keep any
			// other content of this user turn in place, drop it if there is none.
			if len(nonResult) > 0 {
				out = append(out, anthropicMessageFromBlocks("user", nonResult))
			}

		default:
			out = append(out, m)
		}
	}
	return out
}

// anthropicMessageFromBlocks builds an AnthropicMessage whose content is the
// marshaled block array.
func anthropicMessageFromBlocks(role string, blocks []AnthropicContentBlock) AnthropicMessage {
	content, _ := json.Marshal(blocks)
	return AnthropicMessage{Role: role, Content: content}
}

// extractTextFromContent extracts text from a content field that may be a
// plain string or an array of content parts.
func extractTextFromContent(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	var parts []ResponsesContentPart
	if err := json.Unmarshal(raw, &parts); err == nil {
		var texts []string
		for _, p := range parts {
			if (p.Type == "input_text" || p.Type == "output_text" || p.Type == "text") && p.Text != "" {
				texts = append(texts, p.Text)
			}
		}
		return strings.Join(texts, "\n\n")
	}
	return ""
}

// convertResponsesUserToAnthropicContent converts a Responses user message
// content field into Anthropic content blocks JSON.
// anthropicContentIsEmpty 判断转换结果是否为"空内容"。
// convertResponsesUserToAnthropicContent 在没有任何可识别分片时返回 JSON 空串，
// 而 Anthropic 拒收空内容消息。
func anthropicContentIsEmpty(content json.RawMessage) bool {
	trimmed := strings.TrimSpace(string(content))
	switch trimmed {
	case "", "null", `""`, "[]":
		return true
	}
	return false
}

// anthropicContentIsOnlyBlankText 判断内容是否只由空白 text 块组成。
func anthropicContentIsOnlyBlankText(content json.RawMessage) bool {
	blocks := parseContentBlocks(content)
	if len(blocks) == 0 {
		return false
	}
	for _, b := range blocks {
		if b.Type != "text" || strings.TrimSpace(b.Text) != "" {
			return false
		}
	}
	return true
}

func convertResponsesUserToAnthropicContentWithOptions(raw json.RawMessage, opts *ConversionOptions, field string) (json.RawMessage, error) {
	if len(raw) == 0 {
		return json.Marshal("") // empty string content
	}

	// Try plain string.
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return json.Marshal(s)
	}

	// Array of content parts → Anthropic content blocks.
	var parts []ResponsesContentPart
	if err := json.Unmarshal(raw, &parts); err != nil {
		return nil, gatewayUnsupportedConversion("content", "expected a string or content part array")
	}

	var blocks []AnthropicContentBlock
	for partIndex, p := range parts {
		switch p.Type {
		case "input_text", "text":
			if p.Text != "" {
				blocks = append(blocks, AnthropicContentBlock{
					CacheControl: p.CacheControl,
					Type:         "text",
					Text:         p.Text,
				})
			}
		case "input_image", "input_file":
			block, err := bridgeMediaToAnthropic(p, opts, fmt.Sprintf("%s[%d]", field, partIndex))
			if err != nil {
				return nil, err
			}
			blocks = append(blocks, block)
		default:
			return nil, gatewayUnsupportedConversion("content.type", "unsupported user content part")
		}
	}

	if len(blocks) == 0 {
		return json.Marshal("")
	}
	return json.Marshal(blocks)
}

// convertResponsesAssistantToAnthropicContent converts a Responses assistant
// message content field into Anthropic content blocks JSON.
func convertResponsesAssistantToAnthropicContent(raw json.RawMessage) (json.RawMessage, error) {
	if len(raw) == 0 {
		return json.Marshal([]AnthropicContentBlock{{Type: "text", Text: ""}})
	}

	// Try plain string.
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return json.Marshal([]AnthropicContentBlock{{Type: "text", Text: s}})
	}

	// Array of content parts → Anthropic content blocks.
	var parts []ResponsesContentPart
	if err := json.Unmarshal(raw, &parts); err != nil {
		return nil, gatewayUnsupportedConversion("content", "expected a string or content part array")
	}

	var blocks []AnthropicContentBlock
	for _, p := range parts {
		switch p.Type {
		case "output_text", "text":
			if p.Text != "" {
				blocks = append(blocks, AnthropicContentBlock{
					CacheControl: p.CacheControl,
					Type:         "text",
					Text:         p.Text,
				})
			}
		case "refusal":
			blocks = append(blocks, AnthropicContentBlock{Type: "text", Text: p.Refusal, CacheControl: p.CacheControl})
		default:
			return nil, gatewayUnsupportedConversion("content.type", "unsupported assistant content part")
		}
	}

	if len(blocks) == 0 {
		blocks = append(blocks, AnthropicContentBlock{Type: "text", Text: ""})
	}
	return json.Marshal(blocks)
}

// fromResponsesCallIDToAnthropic converts an OpenAI function call ID back to
// Anthropic format. Reverses toResponsesCallID.
func fromResponsesCallIDToAnthropic(id string) string {
	// If it has our "fc_" prefix wrapping a known Anthropic prefix, strip it
	if after, ok := strings.CutPrefix(id, "fc_"); ok {
		if strings.HasPrefix(after, "toolu_") || strings.HasPrefix(after, "call_") {
			return after
		}
	}
	// Generate a synthetic Anthropic tool ID
	if !strings.HasPrefix(id, "toolu_") && !strings.HasPrefix(id, "call_") {
		return "toolu_" + id
	}
	return id
}

// dataURIToAnthropicImageSource parses a data URI into an AnthropicImageSource.
func dataURIToAnthropicImageSource(dataURI string) *AnthropicImageSource {
	if !strings.HasPrefix(dataURI, "data:") {
		return nil
	}
	// Format: data:<media_type>;base64,<data>
	rest := strings.TrimPrefix(dataURI, "data:")
	semicolonIdx := strings.Index(rest, ";")
	if semicolonIdx < 0 {
		return nil
	}
	mediaType := rest[:semicolonIdx]
	rest = rest[semicolonIdx+1:]
	if !strings.HasPrefix(rest, "base64,") {
		return nil
	}
	data := strings.TrimPrefix(rest, "base64,")
	return &AnthropicImageSource{
		Type:      "base64",
		MediaType: mediaType,
		Data:      data,
	}
}

// mergeConsecutiveMessages merges consecutive messages with the same role
// because Anthropic requires alternating user/assistant turns.
func mergeConsecutiveMessages(messages []AnthropicMessage) []AnthropicMessage {
	if len(messages) <= 1 {
		return messages
	}

	var merged []AnthropicMessage
	for _, msg := range messages {
		if len(merged) == 0 || merged[len(merged)-1].Role != msg.Role {
			merged = append(merged, msg)
			continue
		}

		// Same role — merge content arrays
		last := &merged[len(merged)-1]
		lastBlocks := parseContentBlocks(last.Content)
		newBlocks := parseContentBlocks(msg.Content)
		combined := append(lastBlocks, newBlocks...)
		last.Content, _ = json.Marshal(combined)
	}
	return merged
}

// parseContentBlocks attempts to parse content as []AnthropicContentBlock.
// If it's a string, wraps it in a text block.
func parseContentBlocks(raw json.RawMessage) []AnthropicContentBlock {
	var blocks []AnthropicContentBlock
	if err := json.Unmarshal(raw, &blocks); err == nil {
		return blocks
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return []AnthropicContentBlock{{Type: "text", Text: s}}
	}
	return nil
}

// convertResponsesToAnthropicToolChoice maps Responses tool_choice to Anthropic format.
// Reverse of convertAnthropicToolChoiceToResponses.
//
//	"auto"                                     → {"type":"auto"}
//	"required"                                 → {"type":"any"}
//	"none"                                     → {"type":"none"}
//	{"type":"function","name":"X"}                 → {"type":"tool","name":"X"}
//	{"type":"function","function":{"name":"X"}}     → {"type":"tool","name":"X"} // legacy
func convertResponsesToAnthropicToolChoice(raw json.RawMessage) (json.RawMessage, error) {
	// Try as string first
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		switch s {
		case "auto":
			return json.Marshal(map[string]string{"type": "auto"})
		case "required":
			return json.Marshal(map[string]string{"type": "any"})
		case "none":
			return json.Marshal(map[string]string{"type": "none"})
		default:
			return raw, nil
		}
	}

	// Try as object with type=function
	var tc struct {
		Type     string `json:"type"`
		Mode     string `json:"mode"`
		Name     string `json:"name"`
		Function struct {
			Name string `json:"name"`
		} `json:"function"`
	}
	if err := json.Unmarshal(raw, &tc); err == nil && tc.Type == "allowed_tools" {
		switch tc.Mode {
		case "", "auto":
			return json.RawMessage(`{"type":"auto"}`), nil
		case "required":
			return json.RawMessage(`{"type":"any"}`), nil
		default:
			return nil, gatewayUnsupportedConversion("tool_choice.mode", "expected auto or required")
		}
	}
	if tc.Type == "function" {
		name := strings.TrimSpace(tc.Name)
		if name == "" {
			name = strings.TrimSpace(tc.Function.Name)
		}
		if name == "" {
			return raw, nil
		}
		return json.Marshal(map[string]string{
			"type": "tool",
			"name": name,
		})
	}

	return raw, nil
}

func responsesCallIDForTarget(id string, opts *ConversionOptions) string {
	if opts != nil && opts.geminiCallIDs {
		return id
	}
	return fromResponsesCallIDToAnthropic(id)
}
