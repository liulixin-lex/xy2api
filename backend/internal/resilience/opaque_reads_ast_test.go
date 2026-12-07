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
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// opaqueBodyReaders are the opaque-state entries that read request or
// response bytes, and the only functions of the observation files allowed
// to call each one. The synchronous readers have a time budget: the census
// and the fingerprint take the budget as a parameter (TakeOpaqueIngress's
// ingress budget, the dispatch plan's and the frame's own), and
// locateOpaqueRejection steps the dispatch's budget before the projection
// and before each verification call. The shadow worker has separate bounds
// on payload size, aggregate bytes and concurrent jobs.
var opaqueBodyReaders = map[string][]string{
	"TakeCensus":           {"internal/resilience/opaque_wiring.go:TakeOpaqueIngress", "internal/resilience/opaque_dispatch.go:newDispatchPlan", "internal/resilience/opaque_dispatch.go:beginFrameDispatch"},
	"FingerprintBody":      {"internal/resilience/opaque_wiring.go:TakeOpaqueIngress"},
	"ProjectUpstreamError": {"internal/service/opaque_state_wiring.go:locateOpaqueRejection"},
	"NamedItemFromError":   {"internal/service/opaque_state_wiring.go:locateOpaqueRejection"},
	"VerifyNamedID":        {"internal/service/opaque_state_wiring.go:locateOpaqueRejection", "internal/resilience/opaque_state_classify.go:verifyLocation"},
	"SoleCandidate":        {"internal/service/opaque_state_wiring.go:locateOpaqueRejection", "internal/resilience/opaque_state_classify.go:verifyLocation"},
	"Verify":               {"internal/service/opaque_state_wiring.go:locateOpaqueRejection"},
	"VerifyMissing":        {},
	"ProjectText":          {},
	"ScanKeywords":         {"internal/resilience/opaque_state_classify.go:classifyOpaqueStateRejection"},
}

// opaqueRawReads lists raw byte readers checked by the source guard.
var opaqueRawReads = map[string]func(name string) bool{
	"github.com/tidwall/gjson": func(string) bool { return true },
	"github.com/tidwall/sjson": func(string) bool { return true },
	"encoding/json": func(name string) bool {
		return name == "Unmarshal" || name == "Valid" || name == "NewDecoder" || name == "Compact" || name == "Indent"
	},
	"bytes": func(name string) bool {
		for _, prefix := range []string{"Index", "LastIndex", "Contains", "Count", "Equal", "Compare", "HasPrefix",
			"HasSuffix", "Split", "Fields", "Trim", "Cut"} {
			if strings.HasPrefix(name, prefix) {
				return true
			}
		}
		return false
	},
}

var opaqueAllowedRawReads = map[string]bool{
	// The classifier worker validates and parses a size-capped dispatch slice.
	"internal/resilience/opaque_state_classify_dispatch.go:inspectOpaqueDispatch calls json.Valid":       true,
	"internal/resilience/opaque_state_classify_dispatch.go:inspectOpaqueDispatch calls gjson.ParseBytes": true,
	// The marker scanner has its own limits for HTTP, WebSocket and inbound history.
	"internal/service/opaque_marker.go:noteConvertedOpaqueMarkerTool calls gjson.Parse": true,
	"internal/service/opaque_marker.go:payload calls gjson.ValidBytes":                  true,
	"internal/service/opaque_marker.go:payload calls gjson.ParseBytes":                  true,
	"internal/service/opaque_marker.go:drainSSE calls bytes.IndexAny":                   true,
	"internal/service/opaque_marker_inbound.go:value calls bytes.HasPrefix":             true,
}

// The observation files (opaque_*.go outside tests) read request and
// response bytes only at the listed entry points. Run with
// GOFLAGS=-trimpath=false (it reads the source tree).
func TestOpaqueObservationReadsOnlyThroughBudgets(t *testing.T) {
	_, file, _, ok := runtime.Caller(0)
	require.True(t, ok)
	backend := filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
	if _, err := os.Stat(filepath.Join(backend, "go.mod")); err != nil {
		t.Skipf("source tree not found at %s (run with GOFLAGS=-trimpath=false)", backend)
	}
	fset := token.NewFileSet()
	var raw []string
	calls := map[string][]string{} // entry -> calling functions
	files := 0
	err := filepath.WalkDir(filepath.Join(backend, "internal"), func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasPrefix(d.Name(), "opaque_") || !strings.HasSuffix(path, ".go") ||
			strings.HasSuffix(path, "_test.go") {
			return err
		}
		f, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return err
		}
		files++
		rel, _ := filepath.Rel(backend, path)
		r, c := opaqueReads(f, filepath.ToSlash(rel))
		raw = append(raw, r...)
		for entry, where := range c {
			calls[entry] = append(calls[entry], where...)
		}
		return nil
	})
	require.NoError(t, err)
	require.Greater(t, files, 5, "the observation files were found")
	for _, call := range raw {
		assert.True(t, opaqueAllowedRawReads[call], "%s is called outside its budgeted entry", call)
	}
	for entry, allowed := range opaqueBodyReaders {
		got := calls[entry]
		sort.Strings(got)
		for _, where := range got {
			require.Contains(t, allowed, where, "%s is called outside its budgeted callers", entry)
		}
	}
}

// opaqueReads lists, for one parsed file, its raw body reads and its calls
// of the budgeted entries, by enclosing function (rel:Func).
func opaqueReads(f *ast.File, rel string) (raw []string, calls map[string][]string) {
	calls = map[string][]string{}
	imports := map[string]string{} // local name -> path
	for _, imp := range f.Imports {
		p, _ := strconv.Unquote(imp.Path.Value)
		name := filepath.Base(p)
		if imp.Name != nil {
			name = imp.Name.Name
		}
		imports[name] = p
	}
	for _, decl := range f.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok || fn.Body == nil {
			continue
		}
		where := rel + ":" + fn.Name.Name
		ast.Inspect(fn.Body, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			if pkg, ok := sel.X.(*ast.Ident); ok {
				if forbidden, ok := opaqueRawReads[imports[pkg.Name]]; ok && forbidden(sel.Sel.Name) {
					raw = append(raw, where+" calls "+pkg.Name+"."+sel.Sel.Name)
					return true
				}
			}
			if _, ok := opaqueBodyReaders[sel.Sel.Name]; ok {
				calls[sel.Sel.Name] = append(calls[sel.Sel.Name], where)
			}
			return true
		})
	}
	return raw, calls
}

// The guard itself sees the shapes it forbids: a gjson lookup, a JSON
// validation or decoding and a byte search in an observation function, and
// a budgeted entry called from another function.
func TestOpaqueReadGuardDetectsRawReads(t *testing.T) {
	src := `package service

import (
	"bytes"
	stdjson "encoding/json"
	"github.com/tidwall/gjson"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

func observeFrame(b []byte) {
	_ = gjson.GetBytes(b, "candidates")
	_ = stdjson.Valid(b)
	var v any
	_ = stdjson.Unmarshal(b, &v)
	_ = bytes.IndexByte(b, '"')
	go func() { _ = gjson.ValidBytes(b) }()
	_ = opaquestate.TakeCensus(b, opaquestate.Platform{}, opaquestate.DispatchRootRequest, nil)
}
`
	f, err := parser.ParseFile(token.NewFileSet(), "opaque_x.go", src, 0)
	require.NoError(t, err)
	raw, calls := opaqueReads(f, "internal/service/opaque_x.go")
	require.Len(t, raw, 5)
	require.Equal(t, []string{"internal/service/opaque_x.go:observeFrame"}, calls["TakeCensus"])
	require.NotContains(t, opaqueBodyReaders["TakeCensus"], calls["TakeCensus"][0])
}
