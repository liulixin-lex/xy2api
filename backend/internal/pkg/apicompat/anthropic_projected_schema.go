package apicompat

import "encoding/json"

// BindAnthropicProjectedSchemas captures only constraints removed from root
// unions on declarations actually sent by this attempt. Unchanged schemas keep
// the existing provider behavior. The map is request-private and never serialized.
func BindAnthropicProjectedSchemas(req *ResponsesRequest, wire *AnthropicRequest, opts ConversionOptions) error {
	if req == nil || wire == nil || opts.ToolArgumentSchemas == nil {
		return nil
	}
	tools := req.Tools
	if source := req.anthropicChatSource; source != nil {
		tools = convertChatToolsToResponses(source.Tools, source.Functions)
	}
	sent := make(map[string]bool, len(wire.Tools))
	for _, tool := range wire.Tools {
		sent[tool.Name] = true
	}
	for _, tool := range tools {
		if tool.Type != "function" {
			continue
		}
		name := tool.Name
		if bridgeEnabled(opts.Bridge) && opts.Bridge.ToolNames != nil {
			if alias, ok := opts.Bridge.ToolNames.Forward[ToolNameIdentity{Kind: "function", Name: name}]; ok {
				name = alias
			}
		}
		if !sent[name] {
			continue
		}
		var root map[string]json.RawMessage
		if json.Unmarshal(tool.Parameters, &root) != nil || root == nil {
			continue
		}
		projected := false
		for _, keyword := range []string{"oneOf", "anyOf", "allOf"} {
			if len(normalizedRawJSON(root[keyword])) > 0 {
				projected = true
			}
		}
		if !projected {
			continue
		}
		schema, err := CompileToolDeliverySchema(tool.Parameters)
		if err != nil {
			// Legacy non-strict projections predate this bounded validator. Do not
			// reject that route just because a new local keyword is unsupported.
			// Explicit strict or trusted catalog contracts cannot make that promise.
			if tool.Strict != nil && *tool.Strict || opts.Bridge != nil && opts.Bridge.Catalog != nil {
				return err
			}
			if opts.Record != nil {
				opts.Record(ConversionNotice{Field: "tools.parameters", Action: "legacy_projection_unvalidated"})
			}
			continue
		}
		if _, exists := opts.ToolArgumentSchemas[name]; exists {
			return gatewayUnsupportedConversion("tools", "ambiguous projected schema identity")
		}
		opts.ToolArgumentSchemas[name] = schema
	}
	return nil
}

func validateAnthropicProjectedCall(state *AnthropicEventToResponsesState) error {
	schema := state.ToolArgumentSchemas[state.CurrentName]
	if schema == nil {
		return nil
	}
	arguments := state.CurrentArgs
	if arguments == "" {
		arguments = state.PendingToolInput
	}
	if arguments == "" {
		arguments = "{}"
	} // canonical no-argument Anthropic block
	return schema.ValidateOriginalToolArguments(arguments)
}
