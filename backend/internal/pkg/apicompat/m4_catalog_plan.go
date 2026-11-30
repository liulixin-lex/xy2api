package apicompat

import (
	"encoding/json"
	"fmt"
	"maps"
	"slices"
)

// CatalogPlan belongs to one direct-Chat conversion. Accessors return copies
// so buffered and streaming consumers cannot change the plan or its parent.
type CatalogPlan struct {
	state             *CatalogState
	declared          bool
	custom, functions map[string]bool
	search            bool
	namespaces        map[string]NamespacedToolName
	allowed           map[string]ToolNameIdentity
}

func (p *CatalogPlan) State() *CatalogState  { return p.state }
func (p *CatalogPlan) HasDeclarations() bool { return p.declared }
func (p *CatalogPlan) ChatIndexes() (map[string]bool, map[string]bool, bool, map[string]NamespacedToolName) {
	return maps.Clone(p.custom), maps.Clone(p.functions), p.search, maps.Clone(p.namespaces)
}

// ResolveAllowedAlias looks up an executable alias in the explicit policy's
// final allowed set. It never falls back to a bare name or a historical entry.
func (p *CatalogPlan) ResolveAllowedAlias(alias string) (ToolNameIdentity, bool) {
	id, ok := p.allowed[alias]
	return id, ok
}

// ResponsesToChatWithCatalog compiles once for both wire conversion and return
// indexes. A nil/disabled bridge keeps the original unmerged conversion. An
// enabled bridge without a trusted binder keeps first-wins and discovery.
func ResponsesToChatWithCatalog(req *ResponsesRequest, opts *ResponsesToChatOptions) (*ChatCompletionsRequest, *CatalogPlan, error) {
	if req == nil {
		return nil, nil, fmt.Errorf("responses request is nil")
	}
	prepared := *req
	p := &CatalogPlan{}
	if opts == nil || !bridgeEnabled(opts.Bridge) {
		tools, err := EffectiveResponsesTools(req)
		if err != nil {
			return nil, nil, err
		}
		prepared.Tools = tools
		p.declared = len(tools) > 0
		p.custom, p.functions, p.search, p.namespaces = CustomToolNames(tools), FunctionToolNames(tools), HasToolSearchTool(tools), NamespaceToolNames(tools)
		out, err := responsesToChatCompletionsRequest(&prepared, opts, true)
		if err != nil {
			return nil, nil, err
		}
		return out, p, nil
	}
	var names *BridgeToolNameMap
	var err error
	if opts.Bridge.Catalog != nil {
		binding, e := opts.Bridge.Catalog(req)
		if e != nil {
			return nil, nil, e
		}
		if binding.Authorize == nil {
			return nil, nil, fmt.Errorf("catalog missing route authorization filter")
		}
		p.state, err = CompileCatalog(binding)
		if err != nil {
			return nil, nil, err
		}
		names = allocateBridgeToolNames(nil, p.state.aliases)
		if err = p.state.checkHistory(req.Input); err != nil {
			return nil, nil, err
		}
		prepared.Tools, prepared.ToolChoice, p.allowed, err = p.state.selectChatTools(binding.Authorize, req.ToolChoice)
		if err != nil {
			return nil, nil, err
		}
		p.declared = len(prepared.Tools) > 0
	} else {
		conversion := ConversionOptions{Bridge: opts.Bridge, Record: opts.Record}
		tools, e := effectiveBridgeTools(req, conversion)
		if e != nil {
			return nil, nil, e
		}
		p.declared = len(tools) > 0
		names = opts.Bridge.ToolNames
		if names == nil {
			names, err = BuildBridgeToolNames(tools, req.Input, "chat")
			if err != nil {
				return nil, nil, err
			}
		}
		prepared.Tools = bridgeFlattenTypedTools(tools, "", names)
		prepared.ToolChoice = bridgeRewriteChoice(req.ToolChoice, names)
		local := *opts.Bridge
		local.ToolNames = names
		conversion.Bridge = &local
		if allowed := anthropicAllowedToolIdentities(&prepared, prepared.Tools, conversion); allowed != nil {
			var selected []ResponsesTool
			for _, tool := range prepared.Tools {
				if allowed[anthropicToolIdentity(tool, conversion)] {
					selected = append(selected, tool)
				}
			}
			prepared.Tools = selected
			var c struct{ Mode string }
			_ = json.Unmarshal(prepared.ToolChoice, &c)
			prepared.ToolChoice = catalogSubsetMode(c.Mode, len(selected))
		}
	}
	prepared.Input, err = bridgeRewriteInput(req.Input, names)
	if err != nil {
		return nil, nil, err
	}
	out, err := convertPreparedChat(req, &prepared, opts)
	if err != nil {
		return nil, nil, err
	}
	// Restoration consumes the same aliases. Explicit catalogs expose only the
	// selected current identities here; rewriting historical calls used the full table.
	if p.state != nil {
		current := &BridgeToolNameMap{Reverse: maps.Clone(p.allowed), Forward: map[ToolNameIdentity]string{}}
		for alias, id := range p.allowed {
			current.Forward[id] = alias
		}
		names = current
	}
	opts.Bridge.ToolNames = names
	p.custom, p.functions, p.namespaces = bridgeChatNameIndexes(names)
	p.search = HasToolSearchTool(prepared.Tools)
	return out, p, nil
}

func catalogSubsetMode(mode string, n int) json.RawMessage {
	if mode == "required" {
		return json.RawMessage(`"required"`)
	}
	if (mode == "" || mode == "auto") && n == 0 {
		return json.RawMessage(`"none"`)
	}
	return json.RawMessage(`"auto"`)
}

func (s *CatalogState) allocateAliases() error {
	ids := map[ToolNameIdentity]bool{}
	if s.paths == nil {
		s.paths = map[ToolNameIdentity]string{}
	}
	for _, key := range s.order {
		entry := s.entries[key]
		if entry.kind == "namespace" {
			continue
		}
		id := entry.identity()
		if prior, ok := s.paths[id]; ok && prior != key {
			return fmt.Errorf("namespace paths collide in Responses identity")
		}
		s.paths[id] = key
		ids[id] = true
	}
	s.aliases = allocateBridgeToolNames(ids, s.aliases)
	return nil
}

func (s *CatalogState) checkHistory(input json.RawMessage) error {
	raw := bytesTrimSpace(input)
	if len(raw) == 0 || raw[0] != '[' {
		return nil
	}
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		return err
	}
	for i, item := range items {
		var h struct {
			Type, Name, Namespace string
			CallID                string `json:"call_id"`
		}
		if json.Unmarshal(item, &h) != nil {
			continue
		}
		switch h.Type {
		case "function_call", "custom_tool_call", "function_call_output", "custom_tool_call_output":
			c, ok := s.calls[h.CallID]
			if !ok {
				return fmt.Errorf("input[%d]: missing catalog call binding", i)
			}
			id := c.entry.identity()
			if kind := bridgeHistoryToolKind(h.Type); kind != "" && (id.Kind != kind || id.Name != h.Name || id.Namespace != h.Namespace) {
				return fmt.Errorf("input[%d]: conflicting catalog call binding", i)
			}
			if h.Type == "custom_tool_call_output" && id.Kind != "custom" {
				return fmt.Errorf("input[%d]: conflicting custom result binding", i)
			}
		case "tool_search_call", "tool_search_output":
			return fmt.Errorf("input[%d]: discovery requires a verified catalog adapter", i)
		}
	}
	return nil
}

type catalogSelector struct {
	Type, Name, Namespace, Mode string
	Function                    struct{ Name string }
	Tools                       []json.RawMessage
}

func (s *CatalogState) selectChatTools(authorize func([]string, string, string) bool, raw json.RawMessage) ([]ResponsesTool, json.RawMessage, map[string]ToolNameIdentity, error) {
	available := map[ToolNameIdentity]bool{}
	for _, key := range s.order {
		e := s.entries[key]
		if e.kind != "namespace" && authorize(slices.Clone(e.path[:len(e.path)-1]), e.path[len(e.path)-1], e.kind) {
			available[e.identity()] = true
		}
	}
	resolve := func(c catalogSelector) (ToolNameIdentity, error) {
		if c.Name != "" && c.Function.Name != "" && c.Function.Name != c.Name {
			return ToolNameIdentity{}, fmt.Errorf("tool_choice: conflicting names")
		}
		if c.Name == "" {
			c.Name = c.Function.Name
		}
		id := ToolNameIdentity{c.Type, c.Namespace, c.Name}
		if !available[id] {
			return id, fmt.Errorf("tool_choice: unknown or unauthorized tool identity")
		}
		return id, nil
	}
	mode := "auto"
	choice := raw
	selected := available
	if len(raw) > 0 {
		if json.Unmarshal(raw, &mode) != nil || string(bytesTrimSpace(raw)) == "null" {
			var c catalogSelector
			if err := json.Unmarshal(raw, &c); err != nil {
				return nil, nil, nil, fmt.Errorf("invalid tool_choice: %w", err)
			}
			switch c.Type {
			case "allowed_tools":
				if c.Tools == nil || (c.Mode != "auto" && c.Mode != "required") {
					return nil, nil, nil, fmt.Errorf("tool_choice: invalid allowed_tools mode or list")
				}
				mode = c.Mode
				selected = map[ToolNameIdentity]bool{}
				for i, child := range c.Tools {
					var selector catalogSelector
					if err := json.Unmarshal(child, &selector); err != nil {
						return nil, nil, nil, err
					}
					id, err := resolve(selector)
					if err != nil {
						return nil, nil, nil, fmt.Errorf("tools[%d]: %w", i, err)
					}
					selected[id] = true
				}
				choice = catalogSubsetMode(mode, len(selected))
			case "function", "custom":
				id, err := resolve(c)
				if err != nil {
					return nil, nil, nil, err
				}
				selected = map[ToolNameIdentity]bool{id: true}
				mode = "required"
				choice = bridgeRewriteChoice(raw, s.aliases)
			default:
				return nil, nil, nil, fmt.Errorf("unsupported catalog tool_choice type")
			}
		} else if mode != "auto" && mode != "none" && mode != "required" {
			return nil, nil, nil, fmt.Errorf("unsupported catalog tool_choice mode")
		}
	}
	if mode == "required" && len(selected) == 0 {
		return nil, nil, nil, fmt.Errorf("tool_choice required with empty allowed set")
	}
	var tools []ResponsesTool
	allowed := map[string]ToolNameIdentity{}
	for _, key := range s.order {
		e := s.entries[key]
		id := e.identity()
		if !selected[id] {
			continue
		}
		var tool ResponsesTool
		if err := json.Unmarshal([]byte(e.raw), &tool); err != nil {
			return nil, nil, nil, err
		}
		alias := s.aliases.Forward[id]
		tool.Name = alias
		tools = append(tools, tool)
		if mode != "none" {
			allowed[alias] = id
		}
	}
	return tools, choice, allowed, nil
}
