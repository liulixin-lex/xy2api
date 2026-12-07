//go:build unit

package resilience

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// Registration is structural: in all production code of the backend the
// only place that sets opaquestate.DispatchStart.Body is registeredStart,
// and registeredStart is called only by NewDispatchRequest (with the slice
// it hands to bytes.NewReader) and WriteDispatchFrame (with the slice it
// hands to the writer). Run with GOFLAGS=-trimpath=false (it reads the
// source tree).
func TestOpaqueDispatchBodyIsRegisteredOnlyByTheConstructor(t *testing.T) {
	_, file, _, ok := runtime.Caller(0)
	require.True(t, ok)
	backend := filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
	if _, err := os.Stat(filepath.Join(backend, "go.mod")); err != nil {
		t.Skipf("source tree not found at %s (run with GOFLAGS=-trimpath=false)", backend)
	}
	fset := token.NewFileSet()
	var setters, registrations []string
	calls := map[string][]*ast.CallExpr{} // function -> registeredStart calls
	funcs := map[string]*ast.FuncDecl{}
	for _, root := range []string{"internal", "cmd"} {
		err := filepath.WalkDir(filepath.Join(backend, root), func(path string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return err
			}
			f, err := parser.ParseFile(fset, path, nil, 0)
			if err != nil {
				return err
			}
			rel, _ := filepath.Rel(backend, path)
			for _, decl := range f.Decls {
				fn, ok := decl.(*ast.FuncDecl)
				if !ok || fn.Body == nil {
					continue
				}
				name := filepath.ToSlash(rel) + ":" + fn.Name.Name
				funcs[name] = fn
				typed := dispatchStartNames(fn)
				ast.Inspect(fn.Body, func(n ast.Node) bool {
					switch n := n.(type) {
					case *ast.CompositeLit:
						if isDispatchStartType(n.Type) {
							for _, el := range n.Elts {
								if kv, ok := el.(*ast.KeyValueExpr); ok {
									if id, ok := kv.Key.(*ast.Ident); ok && id.Name == "Body" {
										setters = append(setters, name)
									}
								}
							}
						}
					case *ast.AssignStmt:
						for _, lhs := range n.Lhs {
							if sel, ok := lhs.(*ast.SelectorExpr); ok && sel.Sel.Name == "Body" && typed[baseName(sel.X)] {
								setters = append(setters, name)
							}
						}
					case *ast.CallExpr:
						if id, ok := n.Fun.(*ast.Ident); ok && id.Name == "registeredStart" {
							registrations = append(registrations, name)
							calls[name] = append(calls[name], n)
						}
					}
					return true
				})
			}
			return nil
		})
		require.NoError(t, err)
	}
	sort.Strings(setters)
	sort.Strings(registrations)
	require.Equal(t, []string{"internal/resilience/opaque_dispatch.go:registeredStart"}, setters,
		"only registeredStart sets DispatchStart.Body")
	require.Equal(t, []string{"internal/resilience/opaque_dispatch.go:NewDispatchRequest",
		"internal/resilience/opaque_dispatch.go:WriteDispatchFrame"}, registrations,
		"only the two constructors register a body")

	// Each constructor registers its parameter and sends that same,
	// never reassigned, parameter.
	for name, sends := range map[string]string{
		"internal/resilience/opaque_dispatch.go:NewDispatchRequest": "NewReader",
		"internal/resilience/opaque_dispatch.go:WriteDispatchFrame": "write",
	} {
		fn := funcs[name]
		require.NotNil(t, fn, name)
		require.Len(t, calls[name], 1, name)
		registered := identArg(calls[name][0], 0)
		require.NotEmpty(t, registered, "%s registers a parameter", name)
		require.True(t, isParam(fn, registered), "%s registers its parameter %s", name, registered)
		sent := false
		ast.Inspect(fn.Body, func(n ast.Node) bool {
			switch n := n.(type) {
			case *ast.AssignStmt:
				for _, lhs := range n.Lhs {
					if id, ok := lhs.(*ast.Ident); ok && id.Name == registered {
						t.Errorf("%s reassigns %s", name, registered)
					}
				}
			case *ast.CallExpr:
				callee := ""
				switch f := n.Fun.(type) {
				case *ast.Ident:
					callee = f.Name
				case *ast.SelectorExpr:
					callee = f.Sel.Name
				}
				if callee == sends {
					for i := range n.Args {
						sent = sent || identArg(n, i) == registered
					}
				}
			}
			return true
		})
		require.True(t, sent, "%s sends the registered %s through %s", name, registered, sends)
	}
}

func isDispatchStartType(e ast.Expr) bool {
	switch t := e.(type) {
	case *ast.Ident:
		return t.Name == "DispatchStart"
	case *ast.SelectorExpr:
		return t.Sel.Name == "DispatchStart"
	}
	return false
}

// dispatchStartNames are the identifiers and struct fields declared with
// type DispatchStart that a function can reach by name: its parameters and
// locals declared with the type, locals assigned a DispatchStart literal,
// and every struct field of that type in the package (by field name).
func dispatchStartNames(fn *ast.FuncDecl) map[string]bool {
	out := map[string]bool{"start": true} // DispatchPlan.start
	for _, list := range []*ast.FieldList{fn.Recv, fn.Type.Params} {
		if list == nil {
			continue
		}
		for _, f := range list.List {
			if isDispatchStartType(f.Type) {
				for _, n := range f.Names {
					out[n.Name] = true
				}
			}
		}
	}
	// A local copied from a tracked name (d := p.start) is tracked too;
	// iterate to a fixed point.
	for changed := true; changed; {
		changed = false
		track := func(id *ast.Ident) {
			if id != nil && !out[id.Name] {
				out[id.Name], changed = true, true
			}
		}
		ast.Inspect(fn.Body, func(n ast.Node) bool {
			switch n := n.(type) {
			case *ast.ValueSpec:
				if n.Type != nil && isDispatchStartType(n.Type) {
					for _, id := range n.Names {
						track(id)
					}
				}
			case *ast.AssignStmt:
				if len(n.Lhs) != len(n.Rhs) {
					return true
				}
				for i, rhs := range n.Rhs {
					id, ok := n.Lhs[i].(*ast.Ident)
					if !ok {
						continue
					}
					switch r := rhs.(type) {
					case *ast.CompositeLit:
						if isDispatchStartType(r.Type) {
							track(id)
						}
					case *ast.Ident, *ast.SelectorExpr:
						if out[baseName(r)] {
							track(id)
						}
					case *ast.CallExpr:
						if f, ok := r.Fun.(*ast.Ident); ok && f.Name == "registeredStart" {
							track(id)
						}
					}
				}
			}
			return true
		})
	}
	return out
}

// baseName is the last name of a selector chain (x.y.start -> start) or an
// identifier.
func baseName(e ast.Expr) string {
	switch x := e.(type) {
	case *ast.Ident:
		return x.Name
	case *ast.SelectorExpr:
		return x.Sel.Name
	}
	return ""
}

func identArg(call *ast.CallExpr, i int) string {
	if i >= len(call.Args) {
		return ""
	}
	if id, ok := call.Args[i].(*ast.Ident); ok {
		return id.Name
	}
	return ""
}

func isParam(fn *ast.FuncDecl, name string) bool {
	for _, f := range fn.Type.Params.List {
		for _, n := range f.Names {
			if n.Name == name {
				return true
			}
		}
	}
	return false
}

// testRef names a test function and a text its source must contain, which
// ties it to the path it covers.
type testRef struct{ file, fn, marker string }

// registrationSite is one function allowed to call a registering
// constructor: its path name, how many calls of each constructor it makes,
// the end-to-end loopback test that proves the upstream receives exactly
// the registered bytes on this path, and the reverse control (the same
// path registers nothing when it must not: without a recorder, the
// upstream receiving the same bytes).
type registrationSite struct {
	path     string
	calls    map[string]int
	loopback testRef
	reverse  testRef
}

var (
	parityFile         = "internal/handler/opaque_parity_test.go"
	registeredPathFile = "internal/service/opaque_registration_paths_test.go"
	parityReverse      = testRef{parityFile, "check", "require.Empty(t, off.registered"}
	wsReverse          = testRef{parityFile, "TestOpaqueObservationParityResponsesWebSocket", "require.Empty(t, off.registered)"}
	pathReverse        = testRef{registeredPathFile, "TestOpaqueRegisteredPathsSendTheRegisteredBytes", "require.Empty(t, offRegistered"}
	claudeAndGemini    = "TestOpaqueObservationParityClaudeAndGeminiEntries"
	registeredPaths    = "TestOpaqueRegisteredPathsSendTheRegisteredBytes"
)

// registrationSites is the whitelist of every production call of a
// registering constructor (NewDispatchRequest, WriteDispatchFrame and the
// package functions that call them, found transitively), by enclosing
// function.
var registrationSites = map[string]registrationSite{
	"internal/service/gateway_upstream_request.go:buildUpstreamRequest": {"claude_messages",
		map[string]int{"NewDispatchRequest": 1}, testRef{parityFile, claudeAndGemini, `"claude_messages"`}, parityReverse},
	"internal/service/gateway_anthropic_passthrough.go:buildUpstreamRequestAnthropicAPIKeyPassthrough": {"anthropic_apikey_passthrough",
		map[string]int{"NewDispatchRequest": 1}, testRef{registeredPathFile, registeredPaths, `"anthropic_apikey_passthrough"`}, pathReverse},
	"internal/service/group_system_prompt.go:newGroupPromptUpstreamRequest": {"group_prompt_request",
		map[string]int{"NewDispatchRequest": 1}, testRef{registeredPathFile, registeredPaths, `"group_prompt_request"`}, pathReverse},
	"internal/service/group_system_prompt.go:newGroupPromptEnvelopeRequest": {"group_prompt_envelope",
		map[string]int{"NewDispatchRequest": 1}, testRef{registeredPathFile, registeredPaths, `"group_prompt_envelope"`}, pathReverse},
	"internal/service/openai_ws_v2_passthrough_adapter.go:WriteFrame": {"ws_passthrough",
		map[string]int{"WriteDispatchFrame": 1}, testRef{parityFile, "TestOpaqueObservationParityResponsesWebSocket", "the upstream received exactly the registered frames"}, wsReverse},
	"internal/service/gemini_messages_compat_service.go:Forward": {"gemini_compat_messages",
		map[string]int{"newGroupPromptUpstreamRequest": 3, "newGroupPromptEnvelopeRequest": 1}, testRef{parityFile, claudeAndGemini, `"gemini_compat_messages"`}, parityReverse},
	"internal/service/gemini_messages_compat_service.go:ForwardNative": {"gemini_native",
		map[string]int{"newGroupPromptUpstreamRequest": 3, "newGroupPromptEnvelopeRequest": 1}, testRef{parityFile, claudeAndGemini, `"gemini_native"`}, parityReverse},
	"internal/service/gemini_chat_completions_compat_service.go:buildGeminiChatCompletionsUpstreamRequestFunc": {"gemini_compat_chat",
		map[string]int{"newGroupPromptUpstreamRequest": 3, "newGroupPromptEnvelopeRequest": 1}, testRef{parityFile, claudeAndGemini, `"gemini_compat_chat"`}, parityReverse},
	"internal/service/gateway_count_tokens.go:buildCountTokensRequestAnthropicAPIKeyPassthrough": {"anthropic_apikey_count_tokens",
		map[string]int{"newGroupPromptUpstreamRequest": 1}, testRef{registeredPathFile, registeredPaths, `"anthropic_apikey_count_tokens"`}, pathReverse},
	"internal/service/openai_gateway_grok.go:buildGrokResponsesRequest": {"grok_builder",
		map[string]int{"newGroupPromptUpstreamRequest": 1}, testRef{"internal/service/opaque_registration_paths_test.go",
			"TestOpaqueGrokUnregisteredBuilderSendsTheSameRequest", "require.Equal(t, []string{regBody}, reg)"},
		testRef{"internal/service/opaque_registration_paths_test.go", "TestOpaqueGrokUnregisteredBuilderSendsTheSameRequest", "require.Empty(t, unreg"}},
	"internal/service/openai_gateway_grok.go:forwardGrokResponses": {"grok",
		map[string]int{"buildGrokResponsesRequest": 1}, testRef{parityFile, "TestOpaqueObservationParityOpenAIEntries", `"grok"`}, parityReverse},
	"internal/service/openai_gateway_count_tokens.go:buildInputTokensUpstreamRequest": {"openai_count_tokens",
		map[string]int{"newGroupPromptUpstreamRequest": 1}, testRef{registeredPathFile, registeredPaths, `"openai_count_tokens"`}, pathReverse},
	"internal/service/antigravity_gateway_upstream.go:ForwardUpstream": {"antigravity_anthropic",
		map[string]int{"newGroupPromptUpstreamRequest": 1}, testRef{registeredPathFile, registeredPaths, `"antigravity_anthropic"`}, pathReverse},
}

// unregisteredPathTests are the loopback assertions of the paths that must
// not register (their sends are rebuilt or re-encoded after construction):
// switching one of them to a registering constructor fails both the
// whitelist above and these.
var unregisteredPathTests = map[string]testRef{
	"responses_http":             {parityFile, "TestOpaqueObservationParityOpenAIEntries", `"responses_http"`},
	"responses_http_passthrough": {parityFile, "TestOpaqueObservationParityOpenAIEntries", `"responses_http_passthrough"`},
	"chat_completions":           {parityFile, "TestOpaqueObservationParityOpenAIEntries", `"chat_completions"`},
	"messages_via_openai":        {parityFile, "TestOpaqueObservationParityOpenAIEntries", `"messages_via_openai"`},
	"not_registered_assertion":   {parityFile, "check", `require.Empty(t, on.registered, "this entry's sends are not registered")`},
	"ws_connection_pool":         {parityFile, "TestOpaqueObservationParityResponsesWebSocket", "the connection pool re-encodes its frames: not registered"},
	"claude_count_tokens":        {parityFile, claudeAndGemini, `"claude_count_tokens"`},
	"unregistered_constructor":   {"internal/service/opaque_state_fix2_test.go", "TestOpaqueRegisteredConstructorsSendTheRegisteredBytes", "newGroupPromptUnregisteredRequest"},
	"grok_bridges_and_probe":     {"internal/service/opaque_registration_paths_test.go", "TestOpaqueGrokUnregisteredBuilderSendsTheSameRequest", "buildGrokUnregisteredResponsesRequest"},
}

// The registering constructors are called only from the whitelisted
// functions, each the given number of times, and every whitelisted path has
// a loopback and a reverse control that name it. A new call site (also
// through a new package function wrapping a constructor), a removed one, a
// changed count or a constructor used as a value fails. The shapes this
// syntactic check cannot follow are refused outright: a type alias of
// DispatchStart, a pointer to it outside the record package, a package-level
// DispatchStart literal, reflection in a file that names DispatchStart.
// Run with GOFLAGS=-trimpath=false (it reads the source tree).
func TestOpaqueRegistrationCallSitesAreWhitelisted(t *testing.T) {
	_, file, _, ok := runtime.Caller(0)
	require.True(t, ok)
	backend := filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
	if _, err := os.Stat(filepath.Join(backend, "go.mod")); err != nil {
		t.Skipf("source tree not found at %s (run with GOFLAGS=-trimpath=false)", backend)
	}
	type parsed struct {
		rel  string
		file *ast.File
		src  []byte
	}
	var files []parsed
	fset := token.NewFileSet()
	for _, root := range []string{"internal", "cmd"} {
		require.NoError(t, filepath.WalkDir(filepath.Join(backend, root), func(path string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return err
			}
			src, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			f, err := parser.ParseFile(fset, path, src, 0)
			if err != nil {
				return err
			}
			rel, _ := filepath.Rel(backend, path)
			files = append(files, parsed{filepath.ToSlash(rel), f, src})
			return nil
		}))
	}
	callee := func(call *ast.CallExpr) string {
		switch f := call.Fun.(type) {
		case *ast.Ident:
			return f.Name
		case *ast.SelectorExpr:
			return f.Sel.Name
		}
		return ""
	}
	// The registering set: the two constructors and, transitively, every
	// package function (no receiver: their names are specific) calling one.
	registering := map[string]bool{"NewDispatchRequest": true, "WriteDispatchFrame": true}
	for changed := true; changed; {
		changed = false
		for _, p := range files {
			for _, decl := range p.file.Decls {
				fn, ok := decl.(*ast.FuncDecl)
				if !ok || fn.Body == nil || fn.Recv != nil || registering[fn.Name.Name] || p.rel == "internal/resilience/opaque_dispatch.go" {
					continue
				}
				ast.Inspect(fn.Body, func(n ast.Node) bool {
					if call, ok := n.(*ast.CallExpr); ok && registering[callee(call)] && !registering[fn.Name.Name] {
						registering[fn.Name.Name], changed = true, true
					}
					return true
				})
			}
		}
	}
	got := map[string]map[string]int{}
	var asValues, limits []string
	for _, p := range files {
		for _, decl := range p.file.Decls {
			switch d := decl.(type) {
			case *ast.FuncDecl:
				if d.Body == nil || p.rel == "internal/resilience/opaque_dispatch.go" {
					continue
				}
				site := p.rel + ":" + d.Name.Name
				funs := map[ast.Expr]bool{}
				ast.Inspect(d.Body, func(n ast.Node) bool {
					if call, ok := n.(*ast.CallExpr); ok {
						funs[call.Fun] = true
						if name := callee(call); registering[name] {
							if got[site] == nil {
								got[site] = map[string]int{}
							}
							got[site][name]++
						}
					}
					return true
				})
				ast.Inspect(d.Body, func(n ast.Node) bool {
					var name string
					switch x := n.(type) {
					case *ast.SelectorExpr:
						name = x.Sel.Name
					case *ast.Ident:
						name = x.Name
					default:
						return true
					}
					expr, _ := n.(ast.Expr) // both cases above are expressions
					if registering[name] && !funs[expr] && !isSelectorOfCall(d.Body, n, funs) {
						asValues = append(asValues, site+" uses "+name+" as a value")
					}
					return true
				})
			case *ast.GenDecl:
				for _, spec := range d.Specs {
					switch s := spec.(type) {
					case *ast.TypeSpec:
						if s.Assign.IsValid() && isDispatchStartType(s.Type) {
							limits = append(limits, p.rel+": type alias of DispatchStart")
						}
					case *ast.ValueSpec:
						for _, v := range s.Values {
							if lit, ok := v.(*ast.CompositeLit); ok && isDispatchStartType(lit.Type) {
								limits = append(limits, p.rel+": package-level DispatchStart literal")
							}
						}
					}
				}
			}
		}
		if strings.HasPrefix(p.rel, "internal/domain/opaquestate/") {
			continue
		}
		ast.Inspect(p.file, func(n ast.Node) bool {
			if star, ok := n.(*ast.StarExpr); ok && isDispatchStartType(star.X) {
				limits = append(limits, p.rel+": pointer to DispatchStart")
			}
			return true
		})
		if strings.Contains(string(p.src), "DispatchStart") {
			for _, imp := range p.file.Imports {
				if imp.Path.Value == `"reflect"` {
					limits = append(limits, p.rel+": reflection next to DispatchStart")
				}
			}
		}
	}
	require.Empty(t, asValues, "registering constructors are only called, never passed around")
	require.Empty(t, limits, "no shape the syntactic guard cannot follow")
	want := map[string]map[string]int{}
	for site, s := range registrationSites {
		want[site] = s.calls
	}
	require.Equal(t, want, got, "every call of a registering constructor is a whitelisted site (registering set: %v)", registering)

	// Every whitelisted path has its loopback and reverse control, and every
	// path that must not register has its assertion.
	sources := map[string]*ast.File{}
	srcText := map[string][]byte{}
	find := func(ref testRef) string {
		f, ok := sources[ref.file]
		if !ok {
			src, err := os.ReadFile(filepath.Join(backend, ref.file))
			require.NoError(t, err, ref.file)
			f, err = parser.ParseFile(token.NewFileSet(), ref.file, src, 0)
			require.NoError(t, err)
			sources[ref.file], srcText[ref.file] = f, src
		}
		for _, decl := range f.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok && fn.Name.Name == ref.fn {
				return string(srcText[ref.file][fn.Pos()-f.FileStart : fn.End()-f.FileStart])
			}
		}
		return ""
	}
	paths := map[string]bool{}
	for site, s := range registrationSites {
		require.False(t, paths[s.path], "path names are unique: %s", s.path)
		paths[s.path] = true
		for kind, ref := range map[string]testRef{"loopback": s.loopback, "reverse": s.reverse} {
			body := find(ref)
			require.NotEmpty(t, body, "%s (%s): %s test %s not found in %s", s.path, site, kind, ref.fn, ref.file)
			require.Contains(t, body, ref.marker, "%s (%s): the %s test names the path", s.path, site, kind)
		}
	}
	for path, ref := range unregisteredPathTests {
		require.Contains(t, find(ref), ref.marker, "unregistered path %s keeps its assertion", path)
	}
}

// isSelectorOfCall reports whether n is the selector name inside a call's
// function expression (pkg.F in pkg.F(...)), which funs already holds.
func isSelectorOfCall(body ast.Node, n ast.Node, funs map[ast.Expr]bool) bool {
	id, ok := n.(*ast.Ident)
	if !ok {
		return false
	}
	found := false
	ast.Inspect(body, func(m ast.Node) bool {
		if sel, ok := m.(*ast.SelectorExpr); ok && sel.Sel == id && funs[sel] {
			found = true
		}
		return !found
	})
	return found
}
