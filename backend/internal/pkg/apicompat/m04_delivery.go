package apicompat

import (
	"encoding/json"
	"fmt"
)

const maxDeliveryBytes = 4 << 20
const maxDeliveryCalls = 128

type deliveryDeclaration struct {
	identity ToolNameIdentity
	schema   *ToolDeliverySchema
}

// ChatToolDeliveryContract belongs to one outbound request. Only aliases on
// that request can become executable calls. History never supplies permission.
type ChatToolDeliveryContract struct {
	tools            map[string]deliveryDeclaration
	required, single bool
}

func deliveryError(field, reason string) error {
	return &UpstreamConversionError{Field: field, Reason: reason, SourceProtocol: "chat"}
}

// ChatDelivery binds the original selector to the declarations and aliases
// produced by this plan. It writes the resolved selector on the outbound
// request before send. Prior call and receipt messages are untouched.
func (p *CatalogPlan) ChatDelivery(req *ResponsesRequest, wire *ChatCompletionsRequest, bridge ...*BridgeOptions) (*ChatToolDeliveryContract, error) {
	if p == nil || req == nil || wire == nil {
		return nil, fmt.Errorf("missing Chat catalog or request")
	}
	guard := &ChatToolDeliveryContract{tools: map[string]deliveryDeclaration{}, single: req.ParallelToolCalls != nil && !*req.ParallelToolCalls}
	for _, tool := range wire.Tools {
		f := tool.Function
		if f == nil {
			continue
		}
		alias := f.Name
		id := ToolNameIdentity{Kind: "function", Name: alias}
		if ns, ok := p.namespaces[alias]; ok {
			id = ToolNameIdentity(ns)
			if id.Kind == "" {
				id.Kind = "function"
			}
		}
		if p.custom[alias] {
			id.Kind = "custom"
		}
		if p.search && alias == toolSearchProxyName {
			id.Kind = "tool_search"
		}
		if len(bridge) > 0 && bridgeEnabled(bridge[0]) && bridge[0].ToolNames != nil {
			if original, ok := bridge[0].ToolNames.Reverse[alias]; ok {
				id = original
			}
		}
		if p.state != nil {
			allowed, ok := p.ResolveAllowedAlias(alias)
			if !ok {
				continue
			}
			id = allowed
		}
		dec := deliveryDeclaration{identity: id}
		if p.state != nil {
			entry := p.state.entries[p.state.paths[id]]
			var original ResponsesTool
			if err := json.Unmarshal([]byte(entry.raw), &original); err != nil {
				return nil, err
			}
			if id.Kind == "custom" && rawStringField(original.Format, "type") == "grammar" {
				return nil, gatewayUnsupportedConversion("tools.format", "grammar generation requires an authorized native route")
			}
			if id.Kind == "function" && len(normalizedRawJSON(original.Parameters)) > 0 {
				schema, err := CompileToolDeliverySchema(original.Parameters)
				if err != nil {
					return nil, err
				}
				dec.schema = schema
			}
		}
		guard.tools[alias] = dec
	}
	mode := rawString(req.ToolChoice)
	var sel catalogSelector
	if len(normalizedRawJSON(req.ToolChoice)) > 0 && mode == "" {
		if err := json.Unmarshal(req.ToolChoice, &sel); err != nil {
			return nil, err
		}
		// Hosted selections are owned by their native route and are outside the
		// client-call guard. Their internal actions are absent from Chat tool_calls.
		if sel.Type == "x_search" {
			if rawStringField(wire.ToolChoice, "type") != "x_search" {
				return nil, gatewayUnsupportedConversion("tool_choice", "hosted selection unavailable")
			}
			guard.tools = map[string]deliveryDeclaration{}
			return guard, nil
		}
		var selectors []catalogSelector
		if sel.Type == "allowed_tools" {
			mode = sel.Mode
			if mode != "auto" && mode != "required" {
				return nil, gatewayUnsupportedConversion("tool_choice.mode", "unsupported allowed-tools mode")
			}
			if sel.Tools == nil {
				return nil, gatewayUnsupportedConversion("tool_choice.tools", "expected a tool list")
			}
			for _, raw := range sel.Tools {
				var child catalogSelector
				if err := json.Unmarshal(raw, &child); err != nil {
					return nil, err
				}
				selectors = append(selectors, child)
			}
		} else {
			mode = "required"
			guard.single = true
			selectors = []catalogSelector{sel}
		}
		keep := map[string]deliveryDeclaration{}
		specificAlias := ""
		for _, s := range selectors {
			if s.Name != "" && s.Function.Name != "" && s.Name != s.Function.Name {
				return nil, gatewayUnsupportedConversion("tool_choice", "conflicting names")
			}
			if s.Name == "" {
				s.Name = s.Function.Name
			}
			if s.Type == "tool_search" {
				s.Name = toolSearchProxyName
			}
			id := ToolNameIdentity{Kind: s.Type, Namespace: s.Namespace, Name: s.Name}
			found := false
			for alias, dec := range guard.tools {
				if dec.identity == id {
					keep[alias] = dec
					specificAlias = alias
					found = true
					break
				}
			}
			if !found {
				return nil, gatewayUnsupportedConversion("tool_choice", "selected tool identity is unavailable")
			}
		}
		guard.tools = keep
		if sel.Type == "allowed_tools" {
			selected := make([]ChatTool, 0, len(keep))
			for _, tool := range wire.Tools {
				if tool.Function != nil {
					if _, ok := keep[tool.Function.Name]; ok {
						selected = append(selected, tool)
					}
				}
			}
			if len(selected) == 0 && mode == "required" {
				return nil, gatewayUnsupportedConversion("tool_choice", "required has no callable declaration")
			}
			wire.Tools = selected
			wire.ToolChoice = nil
			if len(selected) > 0 {
				wire.ToolChoice = catalogSubsetMode(mode, len(selected))
			}
		} else {
			wire.ToolChoice, _ = json.Marshal(map[string]any{"type": "function", "function": map[string]string{"name": specificAlias}})
		}
	}
	switch mode {
	case "", "auto":
	case "required":
		guard.required = true
		if len(guard.tools) == 0 {
			return nil, gatewayUnsupportedConversion("tool_choice", "required has no callable declaration")
		}
	case "none":
		guard.tools = map[string]deliveryDeclaration{}
	default:
		return nil, gatewayUnsupportedConversion("tool_choice", "unsupported selector")
	}
	return guard, nil
}

func rawStringField(raw json.RawMessage, key string) string {
	var fields map[string]json.RawMessage
	_ = json.Unmarshal(raw, &fields)
	return rawString(fields[key])
}

func (c *ChatToolDeliveryContract) validate(calls []ChatToolCall, finish string) error {
	if len(calls) > maxDeliveryCalls {
		return deliveryError("tool_calls", "too many tool calls")
	}
	if finish == "length" {
		return nil
	} // The terminal converter owns incomplete items.
	if finish == "content_filter" && len(calls) > 0 {
		return deliveryError("tool_calls", "filtered tool output")
	}
	if c.required && len(calls) == 0 {
		return deliveryError("tool_calls", "required tool missing")
	}
	if c.single && len(calls) > 1 {
		return deliveryError("tool_calls", "selector permits at most one call this turn")
	}
	ids := map[string]bool{}
	remaining := maxDeliveryBytes
	for _, call := range calls {
		d, ok := c.tools[call.Function.Name]
		if !ok {
			return deliveryError("tool_calls", "unknown or disallowed tool alias")
		}
		if call.ID == "" || ids[call.ID] {
			return deliveryError("tool_calls", "missing or duplicate call id")
		}
		if call.Type != "" && call.Type != "function" {
			return deliveryError("tool_calls", "unexpected tool carrier")
		}
		ids[call.ID] = true
		args := call.Function.Arguments
		remaining -= len(args)
		if remaining < 0 {
			return deliveryError("arguments", "tool output exceeds buffering budget")
		}
		if d.identity.Kind == "custom" {
			if err := validateCustomCarrier(args); err != nil {
				return err
			}
			continue
		}
		v, err := parseDeliveryJSON(args)
		if err != nil {
			return deliveryError("arguments", "expected complete unambiguous JSON")
		}
		if d.identity.Kind == "tool_search" {
			if _, ok := v.(map[string]any); !ok {
				return deliveryError("arguments", "tool_search requires a complete JSON object")
			}
		}
		if d.schema != nil {
			if err = d.schema.validate(v); err != nil {
				return err
			}
		}
	}
	return nil
}

func (c *ChatToolDeliveryContract) ValidateBuffered(resp *ChatCompletionsResponse) error {
	if resp == nil || len(resp.Choices) != 1 || resp.Choices[0].Index != 0 {
		return deliveryError("choices.index", "expected one Chat choice")
	}
	choice := resp.Choices[0]
	return c.validate(choice.Message.ToolCalls, choice.FinishReason)
}

func (c *ChatToolDeliveryContract) validateStream(state *ChatCompletionsToResponsesStreamState) error {
	calls := make([]ChatToolCall, 0, len(state.ToolCalls))
	for i := 0; i < len(state.ToolCalls); i++ {
		call := state.ToolCalls[i]
		if call == nil {
			return deliveryError("tool_calls", "missing tool slot")
		}
		calls = append(calls, *call)
	}
	return c.validate(calls, state.FinishReason)
}

// RequiresNativeChatChoices reads only the protocol field retained by the Chat
// decoder. Callers must select an already-authorized Chat route before send.
func (r *ChatCompletionsRequest) RequiresNativeChatChoices() bool {
	if r == nil {
		return false
	}
	var n int
	return json.Unmarshal(r.anthropicN, &n) == nil && n > 1
}

// ValidateOriginalToolArguments validates a completed call against the source
// schema captured before projection. It does not change the original payload.
func (s *ToolDeliverySchema) ValidateOriginalToolArguments(arguments string) error {
	v, err := parseDeliveryJSON(arguments)
	if err != nil {
		return deliveryError("arguments", "expected complete unambiguous JSON")
	}
	return s.validate(v)
}
