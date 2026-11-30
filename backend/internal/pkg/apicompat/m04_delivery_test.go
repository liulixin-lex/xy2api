package apicompat

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func m04JSON(t *testing.T, v any) json.RawMessage {
	t.Helper()
	b, e := json.Marshal(v)
	if e != nil {
		t.Fatal(e)
	}
	return b
}

func TestM04ToolRoundTrip(t *testing.T) {
	const special = " \r\né 😀\r\"$HOME\" \n{\"input\":\"nested\"}\t"
	req := ResponsesRequest{Model: "m", Input: json.RawMessage(`"hello"`), Tools: []ResponsesTool{
		{Type: "tool_search"}, {Type: "namespace", Name: "space", Tools: []ResponsesTool{{Type: "function", Name: "f"}, {Type: "custom", Name: "run"}}}, {Type: "custom", Name: "empty"},
	}}
	opts := &ResponsesToChatOptions{Bridge: &BridgeOptions{Enabled: true}}
	wire, plan, err := ResponsesToChatWithCatalog(&req, opts)
	if err != nil {
		t.Fatal(err)
	}
	guard, err := plan.ChatDelivery(&req, wire)
	if err != nil {
		t.Fatal(err)
	}
	c, f, search, names := plan.ChatIndexes()
	var calls []ChatToolCall
	for i, arg := range []string{`{"query":"find","n":9007199254740993}`, `{"integer":9007199254740993}`, customToolCallArguments(special), customToolCallArguments("")} {
		calls = append(calls, ChatToolCall{ID: fmt.Sprintf("c%d", i), Type: "function", Function: ChatFunctionCall{Name: wire.Tools[i].Function.Name, Arguments: arg}})
	}
	chat := &ChatCompletionsResponse{Choices: []ChatChoice{{Message: ChatMessage{ToolCalls: calls}, FinishReason: "tool_calls"}}}
	if err = guard.ValidateBuffered(chat); err != nil {
		t.Fatal(err)
	}
	buffered, err := ChatCompletionsResponseToResponsesWithBridgeOptions(chat, "m", c, f, search, names, ConversionOptions{Bridge: opts.Bridge})
	if err != nil {
		t.Fatal(err)
	}
	state := NewChatCompletionsToResponsesStreamState("m")
	state.ToolContract = guard
	state.Bridge = opts.Bridge
	state.CustomTools, state.FunctionTools, state.ToolSearchDeclared, state.NamespaceTools = plan.ChatIndexes()
	for _, call := range calls {
		early := ChatCompletionsChunkToResponsesEvents(&ChatCompletionsChunk{Choices: []ChatChunkChoice{{Delta: ChatDelta{ToolCalls: []ChatToolCall{call}}}}}, state)
		for _, e := range early {
			if e.Item != nil && strings.Contains(e.Item.Type, "call") || strings.Contains(e.Type, "call_") {
				t.Fatalf("tool delivered before validation: %v", e.Type)
			}
		}
	}
	state.FinishReason = "tool_calls"
	events := FinalizeChatCompletionsResponsesStream(state)
	if state.Err() != nil || len(events) == 0 {
		t.Fatalf("final %v, %d", state.Err(), len(events))
	}
	streamed := events[len(events)-1].Response
	for _, out := range []*ResponsesResponse{buffered, streamed} {
		if len(out.Output) != 4 {
			t.Fatalf("%+v", out.Output)
		}
		if out.Output[0].Type != "tool_search_call" || out.Output[1].Namespace != "space" || out.Output[1].Type != "function_call" || out.Output[1].Name != "f" || out.Output[1].Arguments != calls[1].Function.Arguments || out.Output[2].Namespace != "space" || out.Output[2].Name != "run" || out.Output[2].Input != special || out.Output[3].Type != "custom_tool_call" || out.Output[3].Input != "" {
			t.Fatalf("%+v", out.Output)
		}
		var history []any
		for i, item := range out.Output {
			if item.CallID != calls[i].ID {
				t.Fatalf("call id %q", item.CallID)
			}
			history = append(history, item)
			receipt := map[string]any{"type": item.Type + "_output", "call_id": item.CallID, "output": "ok"}
			if item.Type == "tool_search_call" {
				receipt["type"] = "tool_search_output"
				receipt["tools"] = []any{}
			}
			history = append(history, receipt)
		}
		next := req
		next.Input = m04JSON(t, history)
		no := false
		next.ParallelToolCalls = &no
		round, plan2, err := ResponsesToChatWithCatalog(&next, &ResponsesToChatOptions{Bridge: &BridgeOptions{Enabled: true}})
		if err != nil {
			t.Fatal(err)
		}
		if _, err = plan2.ChatDelivery(&next, round); err != nil {
			t.Fatal(err)
		}
		seen := map[string]string{}
		receipts := map[string]bool{}
		for _, msg := range round.Messages {
			for _, call := range msg.ToolCalls {
				seen[call.ID] = call.Function.Arguments
			}
			if msg.Role == "tool" {
				receipts[msg.ToolCallID] = true
			}
		}
		for i, call := range calls {
			if !receipts[call.ID] {
				t.Fatalf("missing receipt %d", i)
			}
			if i == 0 {
				var q map[string]json.RawMessage
				_ = json.Unmarshal([]byte(seen[call.ID]), &q)
				if string(q["n"]) != "9007199254740993" {
					t.Fatal("discovery numeric precision")
				}
			} else if seen[call.ID] != call.Function.Arguments {
				t.Fatalf("%d history %q", i, seen[call.ID])
			}
		}
	}
}

func TestM04DeliverySelectors(t *testing.T) {
	cases := []struct {
		choice     string
		names      []string
		serial, ok bool
	}{
		{`"auto"`, nil, false, true}, {`"required"`, nil, false, false}, {`"none"`, nil, false, true}, {`"none"`, []string{"ns__a"}, false, false},
		{`{"type":"function","namespace":"ns","name":"a"}`, []string{"a"}, false, false}, {`{"type":"function","namespace":"ns","name":"a"}`, []string{"ns__a"}, false, true},
		{`{"type":"allowed_tools","mode":"required","tools":[{"type":"function","namespace":"ns","name":"a"}]}`, []string{"a"}, false, false},
		{`"auto"`, []string{"missing"}, false, false}, {`"auto"`, []string{"a", "ns__a"}, true, false}, {`"auto"`, []string{"a", "ns__a"}, false, true},
	}
	for i, tc := range cases {
		t.Run(fmt.Sprint(i), func(t *testing.T) {
			req := ResponsesRequest{Input: json.RawMessage(`"hi"`), ToolChoice: json.RawMessage(tc.choice), Tools: []ResponsesTool{{Type: "function", Name: "a"}, {Type: "namespace", Name: "ns", Tools: []ResponsesTool{{Type: "function", Name: "a"}}}}}
			if tc.serial {
				f := false
				req.ParallelToolCalls = &f
			}
			opts := &ResponsesToChatOptions{Bridge: &BridgeOptions{Enabled: true}}
			wire, p, err := ResponsesToChatWithCatalog(&req, opts)
			if err != nil {
				t.Fatal(err)
			}
			g, err := p.ChatDelivery(&req, wire)
			if err != nil {
				t.Fatal(err)
			}
			var calls []ChatToolCall
			for i, n := range tc.names {
				calls = append(calls, ChatToolCall{ID: fmt.Sprint(i), Type: "function", Function: ChatFunctionCall{Name: n, Arguments: "{}"}})
			}
			resp := &ChatCompletionsResponse{Choices: []ChatChoice{{Message: ChatMessage{ToolCalls: calls}, FinishReason: "stop"}}}
			if err := g.ValidateBuffered(resp); (err == nil) != tc.ok {
				t.Fatalf("buffer %v", err)
			}
			state := NewChatCompletionsToResponsesStreamState("m")
			state.Bridge = opts.Bridge
			state.ToolContract = g
			state.CustomTools, state.FunctionTools, state.ToolSearchDeclared, state.NamespaceTools = p.ChatIndexes()
			early := ChatCompletionsChunkToResponsesEvents(&ChatCompletionsChunk{Choices: []ChatChunkChoice{{Delta: ChatDelta{ToolCalls: calls}}}}, state)
			for _, evt := range early {
				if evt.Item != nil && strings.Contains(evt.Item.Type, "call") {
					t.Fatal("early tool")
				}
			}
			state.FinishReason = "stop"
			end := FinalizeChatCompletionsResponsesStream(state)
			if (state.Err() == nil) != tc.ok || !tc.ok && len(end) != 0 {
				t.Fatalf("final=%d err=%v", len(end), state.Err())
			}
		})
	}
}

func TestM04SchemaAndCarrier(t *testing.T) {
	raw := json.RawMessage(`{"type":"object","oneOf":[{"properties":{"n":{"const":9007199254740993}},"required":["n"]},{"properties":{"s":{"type":"string","pattern":"^[a-z\\-]+$"}},"required":["s"]}],"properties":{"n":{"type":"integer","minimum":9007199254740992,"maximum":9007199254740993},"s":{"type":"string"}},"additionalProperties":false}`)
	projected, err := anthropicToolSchema(raw, "tools.parameters")
	if err != nil || strings.Contains(string(projected), "oneOf") {
		t.Fatalf("%s %v", projected, err)
	}
	schema, err := CompileToolDeliverySchema(raw)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range []string{`{"n":9007199254740993.0}`, `{"s":"a-b"}`} {
		if err = schema.ValidateOriginalToolArguments(v); err != nil {
			t.Fatal(err)
		}
	}
	for _, v := range []string{`{"s":"X"}`, `{"s":"x","n":9007199254740993}`, `{"n":9007199254740992}`, `{"n":9007199254740994}`, `{"n":9,"n":9007199254740993}`, `{"n":1e999999999}`, strings.Repeat("[", 65) + strings.Repeat("]", 65)} {
		if schema.ValidateOriginalToolArguments(v) == nil {
			t.Fatalf("accepted invalid input")
		}
	}
	for _, v := range []string{`{"pattern":"(?=x)"}`, `{"$ref":"https://example.invalid/s"}`, `{"pattern":"` + strings.Repeat("x", 513) + `"}`} {
		if _, err := CompileToolDeliverySchema(json.RawMessage(v)); err == nil {
			t.Fatal("unsupported accepted")
		}
	}
	s, err := CompileToolDeliverySchema(json.RawMessage(`{"type":"string","pattern":"abc"}`))
	if err != nil {
		t.Fatal(err)
	}
	if s.ValidateOriginalToolArguments(string(m04JSON(t, strings.Repeat("x", 2<<20)))) == nil {
		t.Fatal("regex budget")
	}
	for _, bad := range []string{`{"input":null}`, `{"input":"a","input":"b"}`, `{"input":"missing`} {
		if validateCustomCarrier(bad) == nil {
			t.Fatal("bad custom wrapper")
		}
	}
	for _, raw := range []string{"\r\n\t", " $ \r", `{"input":"one layer"}`} {
		args := customToolCallArguments(raw)
		if got := extractCustomToolCallInput(args); got != raw {
			t.Fatalf("%q", got)
		}
	}
}

func TestM04ExplicitGrammarAndN(t *testing.T) {
	req := ResponsesRequest{Input: json.RawMessage(`"hi"`), Tools: []ResponsesTool{{Type: "custom", Name: "g", Format: json.RawMessage(`{"type":"grammar","definition":"NEW"}`)}}}
	opts := &ResponsesToChatOptions{Bridge: &BridgeOptions{Enabled: true}}
	wire, p, err := ResponsesToChatWithCatalog(&req, opts)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = p.ChatDelivery(&req, wire); err != nil {
		t.Fatal(err)
	}
	opts.Bridge.Catalog = func(*ResponsesRequest) (CatalogBinding, error) {
		return CatalogBinding{Semantics: CatalogSnapshot, Scope: "s", Events: []CatalogEvent{{Action: CatalogReplace, Sequence: 1, ID: "1", Tools: m04JSON(t, req.Tools)}}, Authorize: func([]string, string, string) bool { return true }}, nil
	}
	wire, p, err = ResponsesToChatWithCatalog(&req, opts)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = p.ChatDelivery(&req, wire); err == nil || !strings.Contains(err.Error(), "grammar generation") {
		t.Fatalf("grammar: %v", err)
	}
	for _, tc := range []struct {
		raw  string
		need bool
	}{{`{}`, false}, {`{"n":1}`, false}, {`{"n":2}`, true}, {`{"n":null}`, false}, {`{"messages":[{"n":2}]}`, false}} {
		var req ChatCompletionsRequest
		if err := json.Unmarshal([]byte(tc.raw), &req); err != nil {
			t.Fatal(err)
		}
		if req.RequiresNativeChatChoices() != tc.need {
			t.Fatal(tc.raw)
		}
	}
}

func TestM04LegacyWireSelector(t *testing.T) {
	req := ResponsesRequest{Input: json.RawMessage(`"hi"`), Tools: []ResponsesTool{{Type: "function", Name: "a"}, {Type: "namespace", Name: "ns", Tools: []ResponsesTool{{Type: "function", Name: "a"}}}}}
	for _, choice := range []string{`{"type":"function","namespace":"ns","name":"a"}`, `{"type":"allowed_tools","mode":"required","tools":[{"type":"function","namespace":"ns","name":"a"}]}`} {
		req.ToolChoice = json.RawMessage(choice)
		wire, p, err := ResponsesToChatWithCatalog(&req, nil)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = p.ChatDelivery(&req, wire); err != nil {
			t.Fatal(err)
		}
		if rawStringField(req.ToolChoice, "type") == "allowed_tools" {
			if len(wire.Tools) != 1 || wire.Tools[0].Function.Name != "ns__a" || rawString(wire.ToolChoice) != "required" {
				t.Fatalf("bad subset %s", wire.ToolChoice)
			}
		} else {
			var s catalogSelector
			_ = json.Unmarshal(wire.ToolChoice, &s)
			if s.Function.Name != "ns__a" {
				t.Fatalf("bad forced alias %s", wire.ToolChoice)
			}
		}
	}
}

func TestM04SlotContradiction(t *testing.T) {
	var slots chatToolSlots
	a, b := 0, 1
	if _, err := ResolveChatToolSlot(0, 0, &a, "c", &slots); err != nil {
		t.Fatal(err)
	}
	if _, err := ResolveChatToolSlot(0, 0, &b, "c", &slots); err == nil {
		t.Fatal("index changed")
	}
}

func TestM04DoneOnlyAndConflict(t *testing.T) {
	r := NewResponsesClientToolStreamRestorer(ResponsesClientToolMapping{CustomTools: map[string]bool{"run": true}})
	call := ResponsesOutput{Type: "function_call", ID: "i", Name: "run", CallID: "c", Arguments: customToolCallArguments(""), Status: "completed"}
	out := r.Restore(ResponsesStreamEvent{Type: "response.output_item.done", OutputIndex: 0, Item: &call})
	if r.Err() != nil || len(out) != 2 || out[0].Type != "response.custom_tool_call_input.done" || out[0].Input != "" || out[1].Item.Type != "custom_tool_call" {
		t.Fatalf("done only %v %+v", r.Err(), out)
	}
	r = NewResponsesClientToolStreamRestorer(ResponsesClientToolMapping{CustomTools: map[string]bool{"run": true}})
	call = ResponsesOutput{Type: "function_call", ID: "i", Name: "run", CallID: "c"}
	r.Restore(ResponsesStreamEvent{Type: "response.output_item.added", Item: &call})
	r.Restore(ResponsesStreamEvent{Type: "response.function_call_arguments.delta", ItemID: "i", Delta: `{"input":"a`})
	got := r.Restore(ResponsesStreamEvent{Type: "response.function_call_arguments.done", ItemID: "i", Arguments: `{"input":"b"}`})
	if len(got) != 0 || r.Err() == nil {
		t.Fatal("conflict delivered")
	}
}

func TestM04OpaqueBusinessPayloadAndRawConflict(t *testing.T) {
	mapping := ResponsesClientToolMapping{CustomTools: map[string]bool{"run": true}, ToolSearch: true}
	business := map[string]any{"name": "run", "type": "function_call", "arguments": "{bad"}
	raw := m04JSON(t, map[string]any{"metadata": business, "output": []any{map[string]any{"type": "function_call", "name": "run", "arguments": customToolCallArguments(" \r")}}})
	wire, changed, err := RestoreResponsesClientToolPayload(raw, mapping)
	if err != nil || !changed {
		t.Fatal(err)
	}
	var obj map[string]json.RawMessage
	_ = json.Unmarshal(wire, &obj)
	if string(obj["metadata"]) != string(m04JSON(t, business)) {
		t.Fatal(string(obj["metadata"]))
	}
	for _, bad := range []map[string]any{{"type": "function_call", "name": "tool_search", "arguments": "bad"}, {"type": "function_call", "name": "tool_search", "arguments": "[]"}, {"type": "function_call", "name": "run", "arguments": "{\"input\":null}"}} {
		out, _, err := RestoreResponsesClientToolPayload(m04JSON(t, map[string]any{"output": []any{bad}}), mapping)
		if err == nil || out != nil {
			t.Fatal("invalid delivery")
		}
	}
	r := NewResponsesClientToolStreamRestorer(mapping)
	item := map[string]any{"type": "function_call", "id": "i", "call_id": "c", "name": "run", "arguments": customToolCallArguments("ok")}
	done := m04JSON(t, map[string]any{"type": "response.output_item.done", "output_index": 0, "item": item})
	out, _, err := r.RestoreEvent(done)
	if err != nil || len(out) != 3 {
		t.Fatalf("done only count %d err %v", len(out), err)
	}
	again, _, err := r.RestoreEvent(done)
	if err != nil || len(again) != 0 {
		t.Fatal("duplicate delivered")
	}
	item["arguments"] = customToolCallArguments("changed")
	out, _, err = r.RestoreEvent(m04JSON(t, map[string]any{"type": "response.output_item.done", "output_index": 0, "item": item}))
	if err == nil || len(out) != 0 {
		t.Fatal("changed duplicate delivered")
	}
}
