package apicompat

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/tidwall/gjson"
)

const (
	m02Read      = `{"type":"function","name":"read","parameters":{"type":"object"}}`
	m02Notify    = `{"type":"function","name":"notify","parameters":{"type":"object"}}`
	m02Old       = `{"type":"function","name":"lookup","description":"old","strict":true,"parameters":{"type":"object","properties":{"old":{"type":"string"}},"required":["old"]}}`
	m02New       = `{"type":"function","name":"lookup","parameters":{"type":"object","properties":{"new":{"type":"number"}}}}`
	m02OldCustom = `{"type":"custom","name":"exec","description":"old","format":{"type":"grammar","definition":"OLD"}}`
	m02NewCustom = `{"type":"custom","name":"exec","format":{"type":"grammar","definition":"NEW"}}`
)

func m02NS(name, description, child string) string {
	return fmt.Sprintf(`{"type":"namespace","name":%q,"description":%q,"tools":[%s]}`, name, description, child)
}
func m02Event(seq int, action CatalogEventKind, batch string) CatalogEvent {
	return CatalogEvent{ID: fmt.Sprintf("e%d", seq), Sequence: uint64(seq), Action: action, Tools: json.RawMessage(batch)}
}
func m02Binding(events ...CatalogEvent) CatalogBinding {
	return CatalogBinding{Scope: "test/group/bridge", Semantics: CatalogCumulative, Events: events, Authorize: func([]string, string, string) bool { return true }}
}
func m02Child(parent *CatalogState, events ...CatalogEvent) CatalogBinding {
	b := m02Binding(events...)
	b.Semantics = parent.semantics
	b.Parent = parent
	b.ParentRevision = parent.Revision()
	return b
}
func m02Compile(t *testing.T, b CatalogBinding) *CatalogState {
	t.Helper()
	s, e := CompileCatalog(b)
	if e != nil {
		t.Fatal(e)
	}
	return s
}
func m02Req(t *testing.T, body string) *ResponsesRequest {
	t.Helper()
	var req ResponsesRequest
	if err := json.Unmarshal([]byte(body), &req); err != nil {
		t.Fatal(err)
	}
	return &req
}
func m02Opts(b CatalogBinding) *ResponsesToChatOptions {
	return &ResponsesToChatOptions{Bridge: &BridgeOptions{Enabled: true, Catalog: func(*ResponsesRequest) (CatalogBinding, error) { return b, nil }}}
}
func m02Names(out *ChatCompletionsRequest) []string {
	var names []string
	for _, tool := range out.Tools {
		names = append(names, tool.Function.Name)
	}
	return names
}

func TestM02FiveCatalogCases(t *testing.T) {
	first := m02NS("ns", "first", m02Read)
	more := m02NS("ns", "second", m02Notify)
	cases := []struct {
		name, first, next string
		names             []string
	}{
		{"CAT07_append", first, more, []string{"ns__read", "ns__notify"}},
		{"CAT08_schema", m02Old, m02New, []string{"lookup"}},
		{"CAT09_grammar", m02OldCustom, m02NewCustom, []string{"exec"}},
		{"CAT10_chat_schema", m02Old, m02New, []string{"lookup"}},
		{"CAT11_empty", first, "", []string{"ns__read"}},
	}
	for _, c := range cases {
		for _, mode := range []string{"legacy", "cumulative"} {
			t.Run(mode+"/"+c.name, func(t *testing.T) {
				initial, next := "["+c.first+"]", "["+c.next+"]"
				req := m02Req(t, `{"model":"m","tools":`+initial+`,"input":[{"type":"additional_tools","tools":`+next+`},{"role":"user","content":"hello"}]}`)
				opts := &ResponsesToChatOptions{Bridge: &BridgeOptions{Enabled: true}}
				if mode == "cumulative" {
					opts = m02Opts(m02Binding(m02Event(1, CatalogReplace, initial), m02Event(2, CatalogDeclare, next)))
				}
				out, plan, err := ResponsesToChatWithCatalog(req, opts)
				if err != nil {
					t.Fatal(err)
				}
				if got := m02Names(out); !slices.Equal(got, c.names) {
					t.Fatalf("wire names %v, want %v", got, c.names)
				}
				switch c.name {
				case "CAT08_schema", "CAT10_chat_schema":
					raw, err := json.Marshal(out.Tools[0].Function)
					if err != nil {
						t.Fatal(err)
					}
					old := mode == "legacy"
					if gjson.GetBytes(raw, "parameters.properties.old.type").Exists() != old || gjson.GetBytes(raw, "parameters.properties.new.type").Exists() == old || gjson.GetBytes(raw, "parameters.required").Exists() != old || gjson.GetBytes(raw, "strict").Exists() != old || gjson.GetBytes(raw, "description").Exists() != old {
						t.Fatalf("wire declaration %s", raw)
					}
					t.Logf("wire=%s", raw)
				case "CAT09_grammar":
					var definition []byte
					if mode == "legacy" {
						tools, err := effectiveBridgeTools(req, ConversionOptions{})
						if err != nil {
							t.Fatal(err)
						}
						definition = tools[0].Format
					} else {
						d, ok := plan.State().Lookup(nil, "exec")
						if !ok {
							t.Fatal("missing custom")
						}
						definition = []byte(gjson.GetBytes(d.Raw, "format").Raw)
					}
					want := "OLD"
					if mode == "cumulative" {
						want = "NEW"
					}
					if got := gjson.GetBytes(definition, "definition").Str; got != want {
						t.Fatalf("grammar=%q want %q", got, want)
					}
					t.Logf("grammar=%s", definition)
				default:
					t.Logf("wire names=%v", m02Names(out))
				}
			})
		}
	}
}

func TestM02RevokeReplayForks(t *testing.T) {
	add := m02Event(1, CatalogReplace, "["+m02NS("ns", "v1", m02Old)+"]")
	call := CatalogEvent{ID: "call", Sequence: 2, Action: CatalogCall, Namespace: []string{"ns"}, Name: "lookup", Kind: "function", CallID: "call_old"}
	parent := m02Compile(t, m02Binding(add, call))
	update := m02Event(3, CatalogDeclare, "["+m02NS("ns", "v2", m02New)+"]")
	branch := m02Compile(t, m02Child(parent, update))
	headOnly := m02Event(4, CatalogDeclare, "["+m02NS("ns", "v3", "")+"]")
	branch = m02Compile(t, m02Child(branch, headOnly))
	rev := CatalogEvent{ID: "remove", Sequence: 5, Action: CatalogRevoke, Name: "ns", Kind: "namespace"}
	a := m02Compile(t, m02Child(branch, rev, rev, add))
	b := m02Compile(t, m02Child(branch))
	for label, s := range map[string]*CatalogState{"parent": parent, "forkB": b, "forkA": a} {
		def, ok := s.Lookup([]string{"ns"}, "lookup")
		if ok != (label != "forkA") {
			t.Fatalf("%s current lookup=%v", label, ok)
		}
		if ok {
			head := gjson.GetBytes(def.Headers[0], "description").Str
			want := "v1"
			if label == "forkB" {
				want = "v3"
			}
			if head != want || gjson.GetBytes(def.Raw, "parameters.properties.old").Exists() != (label == "parent") {
				t.Fatalf("%s current definition %+v", label, def)
			}
		}
		history, ok := s.LookupCall("call_old")
		if !ok || !gjson.GetBytes(history.Raw, "parameters.properties.old").Exists() || gjson.GetBytes(history.Headers[0], "description").Str != "v1" {
			t.Fatalf("%s lost old binding", label)
		}
		history.Raw[0] = '!'
		history.Headers[0][0] = '!'
		again, _ := s.LookupCall("call_old")
		if !json.Valid(again.Raw) || !json.Valid(again.Headers[0]) {
			t.Fatal("mutable result")
		}
	}
	once := m02Compile(t, m02Child(branch, rev))
	if a.Revision() != once.Revision() || a.SetDigest() != once.SetDigest() {
		t.Fatal("replay changed state")
	}
	req := m02Req(t, `{"input":[{"type":"function_call","namespace":"ns","name":"lookup","call_id":"call_old","arguments":"{}"},{"type":"function_call_output","call_id":"call_old","output":"kept"}]}`)
	out, p, err := ResponsesToChatWithCatalog(req, m02Opts(m02Child(a)))
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(out.Messages)
	if len(out.Tools) != 0 || !strings.Contains(string(raw), "ns__lookup") || !strings.Contains(string(raw), "kept") {
		t.Fatalf("revoked history %s", raw)
	}
	if _, ok := p.ResolveAllowedAlias("ns__lookup"); ok {
		t.Fatal("revoked alias executable")
	}
	req.ToolChoice = json.RawMessage(`{"type":"function","namespace":"ns","name":"lookup"}`)
	if _, _, err := ResponsesToChatWithCatalog(req, m02Opts(m02Child(a))); err == nil {
		t.Fatal("revoked selector accepted")
	}
	req.ToolChoice = nil
	req.Input = json.RawMessage(`[{"type":"function_call","call_id":"call_old","name":"different","arguments":"{}"}]`)
	if _, _, err := ResponsesToChatWithCatalog(req, m02Opts(m02Child(a))); err == nil {
		t.Fatal("mismatched history accepted")
	}
}

func TestM02CatalogErrorsAndSnapshot(t *testing.T) {
	first := m02Event(1, CatalogReplace, "["+m02Read+"]")
	p := m02Compile(t, m02Binding(first))
	wrong := first
	wrong.Tools = json.RawMessage("[]")
	revoke := CatalogEvent{ID: "revoke", Sequence: 2, Action: CatalogRevoke, Name: "read", Kind: "function"}
	after := m02Compile(t, m02Child(p, revoke))
	newKind := m02Event(3, CatalogDeclare, `[{"type":"custom","name":"read"}]`)
	s := m02Compile(t, m02Child(after, newKind))
	d, _ := s.Lookup(nil, "read")
	if gjson.GetBytes(d.Raw, "type").Str != "custom" {
		t.Fatal("redeclare failed")
	}
	late := first
	late.ID = "late"
	unknown := revoke
	unknown.Name = "missing"
	snapshot := m02Binding(first)
	snapshot.Semantics = CatalogSnapshot
	sp := m02Compile(t, snapshot)
	cleared := m02Compile(t, m02Child(sp, m02Event(2, CatalogReplace, "[]")))
	if _, ok := cleared.Lookup(nil, "read"); ok {
		t.Fatal("snapshot did not clear")
	}
	badParent := m02Child(p)
	badParent.ParentRevision = [32]byte{}
	badScope := m02Child(p)
	badScope.Scope = "other"
	for _, tc := range []struct {
		label string
		b     CatalogBinding
		want  string
	}{
		{"empty", m02Binding(), "baseline"}, {"delta-first", m02Binding(m02Event(1, CatalogDeclare, "[]")), "snapshot"},
		{"wrong-parent", badParent, "parent"}, {"wrong-scope", badScope, "scope"}, {"snapshot-delta", m02Child(sp, m02Event(2, CatalogDeclare, "[]")), "delta"},
		{"missing-array", m02Binding(m02Event(1, CatalogReplace, "")), "array"}, {"null", m02Binding(m02Event(1, CatalogReplace, "null")), "array"},
		{"same-id-conflict", m02Child(p, wrong), "conflicting replay"}, {"gap", m02Child(p, m02Event(3, CatalogDeclare, "[]")), "expected 2"},
		{"late-add", m02Child(after, late), "expected 3"}, {"unknown-revoke", m02Child(p, unknown), "unknown revoke"},
		{"batch-conflict", m02Binding(m02Event(1, CatalogReplace, "["+m02Old+","+m02New+"]")), "tools[1]"},
		{"kind-change", m02Child(p, m02Event(2, CatalogDeclare, `[{"type":"custom","name":"read"}]`)), "kind change"},
		{"ambiguous-carriers", m02Binding(m02Event(1, CatalogReplace, `[{"type":"namespace","name":"n","tools":[],"children":[]}]`)), "carriers"},
		{"path-collision", m02Binding(m02Event(1, CatalogReplace, "["+m02NS("a.b", "", m02Read)+","+m02NS("a", "", m02NS("b", "", m02Read))+"]")), "paths collide"},
	} {
		t.Run(tc.label, func(t *testing.T) {
			got, err := CompileCatalog(tc.b)
			if got != nil || err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("state=%v err=%v want %q", got, err, tc.want)
			}
		})
	}
	identical := m02Compile(t, m02Binding(m02Event(1, CatalogReplace, "["+m02Read+","+m02Read+"]")))
	if len(identical.order) != 1 {
		t.Fatal("identical duplicate not coalesced")
	}
}

func TestM02SelectorAndAlias(t *testing.T) {
	ns := m02NS("ns", "", m02Read)
	other := m02NS("other", "", m02Read)
	base := m02Compile(t, m02Binding(m02Event(1, CatalogReplace, "["+ns+"]")))
	binding := m02Child(base, m02Event(2, CatalogDeclare, "["+other+`,{"type":"custom","name":"ns__read"}]`))
	req := m02Req(t, `{"input":"hello"}`)
	out, p, err := ResponsesToChatWithCatalog(req, m02Opts(binding))
	if err != nil {
		t.Fatal(err)
	}
	names := m02Names(out)
	if len(names) != 3 || names[0] != "ns__read" || names[1] != "other__read" || names[2] == names[0] {
		t.Fatalf("wire names %v", names)
	}
	for i, want := range []ToolNameIdentity{{"function", "ns", "read"}, {"function", "other", "read"}, {"custom", "", "ns__read"}} {
		id, ok := p.ResolveAllowedAlias(names[i])
		if !ok || id != want {
			t.Fatalf("%s -> %+v", names[i], id)
		}
	}
	req.ToolChoice = json.RawMessage(`{"type":"custom","name":"ns__read"}`)
	out, p, err = ResponsesToChatWithCatalog(req, m02Opts(binding))
	if err != nil {
		t.Fatal(err)
	}
	if gjson.GetBytes(out.ToolChoice, "function.name").Str != names[2] || !slices.Equal(m02Names(out), []string{names[2]}) {
		t.Fatalf("specific choice %s, tools %v", out.ToolChoice, m02Names(out))
	}
	if _, ok := p.ResolveAllowedAlias(names[0]); ok {
		t.Fatal("unselected alias executable")
	}
	req.ToolChoice = json.RawMessage(`{"type":"allowed_tools","mode":"required","tools":[{"type":"function","namespace":"other","name":"read"}]}`)
	out, _, err = ResponsesToChatWithCatalog(req, m02Opts(binding))
	if err != nil || string(out.ToolChoice) != `"required"` || !slices.Equal(m02Names(out), []string{"other__read"}) {
		t.Fatalf("allowed required: %v %v", out, err)
	}
	binding.Authorize = func(_ []string, _ string, kind string) bool { return kind == "custom" }
	for _, choice := range []string{`{"type":"function","namespace":"ns","name":"read"}`, `{"type":"allowed_tools","mode":"required","tools":[]}`, `{"type":"function","name":"other__read"}`, `{"type":"custom","name":"ns__read","function":{"name":"different"}}`} {
		req.ToolChoice = json.RawMessage(choice)
		if _, _, err := ResponsesToChatWithCatalog(req, m02Opts(binding)); err == nil {
			t.Fatalf("accepted %s", choice)
		}
	}
	req.ToolChoice = json.RawMessage(`"none"`)
	out, p, err = ResponsesToChatWithCatalog(req, m02Opts(binding))
	if err != nil || string(out.ToolChoice) != `"none"` {
		t.Fatal(err)
	}
	if _, ok := p.ResolveAllowedAlias(names[2]); ok {
		t.Fatal("none allowed a call")
	}
}

func TestM02LegacySearchDiscoveryAndReturn(t *testing.T) {
	req := m02Req(t, `{"model":"m","tools":[{"type":"tool_search"},{"type":"namespace","name":"ns","tools":[{"type":"custom","name":"exec"},{"type":"function","name":"read"}]},{"type":"function","name":"ns__read"}],"input":[{"type":"tool_search_output","status":"completed","tools":[{"type":"function","name":"found","parameters":{"type":"object","const":9007199254740993}}]},{"role":"user","content":"hello"}]}`)
	opts := &ResponsesToChatOptions{Bridge: &BridgeOptions{Enabled: true}}
	out, p, err := ResponsesToChatWithCatalog(req, opts)
	if err != nil {
		t.Fatal(err)
	}
	custom, functions, search, ns := p.ChatIndexes()
	names := m02Names(out)
	if !p.HasDeclarations() || !search || len(names) != 5 || names[0] != "tool_search" || out.Tools[0].Type != "function" || names[1] != "ns__exec" || names[2] == names[3] || names[3] != "ns__read" || names[4] != "found" || gjson.GetBytes(out.Tools[4].Function.Parameters, "const").Raw != "9007199254740993" {
		t.Fatalf("proxy/discovery=%v, search=%t", names, search)
	}
	if !custom[names[1]] || !functions[names[2]] || !functions["ns__read"] || !functions["found"] || ns[names[1]] != (NamespacedToolName{"custom", "ns", "exec"}) || ns[names[2]] != (NamespacedToolName{"function", "ns", "read"}) {
		t.Fatalf("indexes %v %v %v", custom, functions, ns)
	}
	delete(custom, names[1])
	custom, _, _, _ = p.ChatIndexes()
	if !custom[names[1]] {
		t.Fatal("mutable indexes")
	}
	var calls []ChatToolCall
	for i, name := range names[:4] {
		args := "{}"
		if i == 1 {
			args = `{"input":"kept"}`
		}
		calls = append(calls, ChatToolCall{ID: fmt.Sprintf("call_%d", i), Type: "function", Function: ChatFunctionCall{Name: name, Arguments: args}})
	}
	resp := &ChatCompletionsResponse{Choices: []ChatChoice{{FinishReason: "tool_calls", Message: ChatMessage{Role: "assistant", ToolCalls: calls}}}}
	restored, err := ChatCompletionsResponseToResponsesWithBridgeOptions(resp, "m", custom, functions, search, ns, ConversionOptions{Bridge: opts.Bridge})
	if err != nil {
		t.Fatal(err)
	}
	if len(restored.Output) != 4 {
		t.Fatalf("outputs: %+v", restored.Output)
	}
	for i, want := range [][3]string{{"tool_search_call", "", ""}, {"custom_tool_call", "ns", "exec"}, {"function_call", "ns", "read"}, {"function_call", "", "ns__read"}} {
		x := restored.Output[i]
		if [3]string{x.Type, x.Namespace, x.Name} != want || x.CallID != calls[i].ID || (i == 1 && x.Input != "kept") {
			t.Fatalf("return %d: %+v", i, x)
		}
	}
	t.Logf("proxy=function/%s search=%v; restored=tool_search_call,custom_tool_call/ns/exec,function_call/ns/read,function_call/ns__read", names[0], search)
}

func TestM02ExactSchemaNumbers(t *testing.T) {
	huge := strings.Repeat("9", 20000)
	next := "1" + strings.Repeat("0", 20000)
	for _, tc := range []struct {
		a, b string
		eq   bool
	}{
		{"9007199254740992", "9007199254740993", false}, {"1", "1.0", true}, {"-0.0", "0e999999", true}, {"1.23400e4", "12340", true}, {"-10.00e-20", "-1e-19", true}, {"1e" + huge, "0.1e" + next, true}, {"10e-" + next, "1e-" + huge, true}, {"10e" + huge, "1e" + huge, false}, {"1e+0001", "10", true}, {`"1"`, "1", false},
	} {
		left, right := "{\"x\":["+tc.a+"]}", "{\"x\":["+tc.b+"]}"
		if got := bridgeSchemaEqual([]byte(left), []byte(right)); got != tc.eq {
			t.Fatalf("numeric equality=%v, want %v; token lengths %d, %d", got, tc.eq, len(tc.a), len(tc.b))
		}
	}
}
