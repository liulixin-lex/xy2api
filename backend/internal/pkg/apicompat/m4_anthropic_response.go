package apicompat

// AnthropicToolDeclarations holds the client tool wire names sent in one request.
// A bound empty list permits text and reasoning but no function calls.
type AnthropicToolDeclarations struct {
	names map[string]bool
}

// NewAnthropicToolDeclarations snapshots tools after outbound name rewriting.
func NewAnthropicToolDeclarations(tools []AnthropicTool) *AnthropicToolDeclarations {
	names := make(map[string]bool, len(tools))
	for _, tool := range tools {
		if tool.Name != "" && (tool.Type == "" || tool.Type == "custom") {
			names[tool.Name] = true
		}
	}
	return &AnthropicToolDeclarations{names: names}
}

func (d *AnthropicToolDeclarations) validate(block *AnthropicContentBlock) error {
	if d != nil && block != nil && block.Type == "tool_use" && !d.names[block.Name] {
		return &UpstreamConversionError{SourceProtocol: "anthropic", Field: "tool_calls", Reason: "unknown tool identity"}
	}
	return nil
}

func (d *AnthropicToolDeclarations) validateContent(blocks []AnthropicContentBlock) error {
	if d != nil {
		for i := range blocks {
			if err := d.validate(&blocks[i]); err != nil {
				return err
			}
		}
	}
	return nil
}

// AnthropicToResponsesResponseWithBridgeOptions opts an API-key bridge into the
// revised response contract. The original wrapper remains available to other routes.
func AnthropicToResponsesResponseWithBridgeOptions(resp *AnthropicResponse, opts ConversionOptions) (*ResponsesResponse, error) {
	if err := opts.AnthropicToolDeclarations.validateContent(resp.Content); err != nil {
		return nil, err
	}
	out := AnthropicToResponsesResponse(resp)
	if err := validateAnthropicResponseToolArguments(out, opts.ToolArgumentSchemas); err != nil {
		return nil, err
	}
	if bridgeEnabled(opts.Bridge) {
		out.Usage.UsagePresenceKnown = resp.Usage.InputTokensPresent || resp.Usage.OutputTokensPresent || resp.Usage.CacheReadInputTokensPresent || resp.Usage.CacheCreationInputTokensPresent
		out.Usage.InputTokensPresent = resp.Usage.InputTokensPresent
		out.Usage.OutputTokensPresent = resp.Usage.OutputTokensPresent
		if resp.Usage.CacheReadInputTokensPresent {
			out.Usage.CacheReadSource = "cache_read_input_tokens"
		}
		if resp.Usage.CacheCreationInputTokensPresent {
			out.Usage.CacheWriteSource = "cache_creation_input_tokens"
		}
		var err error
		out.Status, out.IncompleteDetails, err = bridgeResponsesTerminal("anthropic", AnthropicStopReasonString(resp.StopReason), bridgeAnthropicHasTools(resp.Content), false, opts.Record)
		if err != nil {
			return nil, err
		}
		for i := range out.Output {
			if out.Output[i].Type == "reasoning" {
				out.Output[i].ID = generateReasoningItemID()
			}
		}
	}
	return out, nil
}

func AnthropicEventToResponsesEventsWithBridgeOptions(event *AnthropicStreamEvent, state *AnthropicEventToResponsesState, opts ConversionOptions) []ResponsesStreamEvent {
	if state == nil || event == nil {
		return nil
	}
	if !state.CreatedSent {
		state.Bridge = opts.Bridge
		state.bridgeRecord = opts.Record
		state.ToolArgumentSchemas = opts.ToolArgumentSchemas
		state.toolDeclarations = opts.AnthropicToolDeclarations
	}
	events := AnthropicEventToResponsesEvents(event, state)
	if state.Err() != nil {
		return nil
	}
	return events
}

func validateAnthropicResponseToolArguments(resp *ResponsesResponse, schemas map[string]*ToolDeliverySchema) error {
	if resp == nil || len(schemas) == 0 {
		return nil
	}
	for _, item := range resp.Output {
		if item.Type != "function_call" {
			continue
		}
		if schema := schemas[item.Name]; schema != nil {
			if err := schema.ValidateOriginalToolArguments(item.Arguments); err != nil {
				return err
			}
		}
	}
	return nil
}

func FinalizeAnthropicResponsesStreamWithBridgeOptions(state *AnthropicEventToResponsesState, opts ConversionOptions) []ResponsesStreamEvent {
	if state == nil || state.Err() != nil {
		return nil
	}
	if !state.CreatedSent {
		state.Bridge = opts.Bridge
		state.bridgeRecord = opts.Record
		state.ToolArgumentSchemas = opts.ToolArgumentSchemas
		state.toolDeclarations = opts.AnthropicToolDeclarations
	}
	events := FinalizeAnthropicResponsesStream(state)
	if state.Err() != nil {
		return nil
	}
	return events
}

func (state *AnthropicEventToResponsesState) Err() error {
	if state == nil {
		return nil
	}
	return state.bridgeErr
}

func appendAnthropicReasoningSummary(state *AnthropicEventToResponsesState, text string) []ResponsesStreamEvent {
	if text == "" {
		return nil
	}
	var events []ResponsesStreamEvent
	if !state.bridgeSummaryOpen {
		state.bridgeSummaryOpen = true
		events = append(events, makeResponsesEvent(state, "response.reasoning_summary_part.added", &ResponsesStreamEvent{ItemID: state.CurrentItemID, OutputIndex: state.OutputIndex, SummaryIndex: 0, Part: &ResponsesContentPart{Type: "summary_text"}}))
	}
	state.CurrentSummary += text
	return append(events, makeResponsesEvent(state, "response.reasoning_summary_text.delta", &ResponsesStreamEvent{ItemID: state.CurrentItemID, OutputIndex: state.OutputIndex, SummaryIndex: 0, Delta: text}))
}

func closeAnthropicReasoningSummary(state *AnthropicEventToResponsesState) []ResponsesStreamEvent {
	if !state.bridgeSummaryOpen {
		return nil
	}
	state.bridgeSummaryOpen = false
	return []ResponsesStreamEvent{
		makeResponsesEvent(state, "response.reasoning_summary_text.done", &ResponsesStreamEvent{ItemID: state.CurrentItemID, OutputIndex: state.OutputIndex, SummaryIndex: 0, Text: state.CurrentSummary}),
		makeResponsesEvent(state, "response.reasoning_summary_part.done", &ResponsesStreamEvent{ItemID: state.CurrentItemID, OutputIndex: state.OutputIndex, SummaryIndex: 0, Part: &ResponsesContentPart{Type: "summary_text", Text: state.CurrentSummary}}),
	}
}
