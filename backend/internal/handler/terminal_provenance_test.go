//go:build unit

package handler

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// Message-bearing terminal APIs, including the forwarding callbacks used by
// admission and exhaustion handlers. Indexes are zero-based argument positions.
var terminalMessageArgument = map[string]int{
	"googleError": 2, "GoogleErrorWriter": 2, "MarkOpsStreamError": 2,
	"errorResponse": 3, "anthropicErrorResponse": 3, "chatCompletionsErrorResponse": 3, "responsesErrorResponse": 3,
	"handleStreamingAwareError": 3, "anthropicStreamingAwareError": 3, "imageTaskJSONError": 3, "writeOpenAIModelsError": 3,
	"writeChatCompletionsErrorSSE": 3, "writeResponsesFailedSSEWithOpeningResult": 3,
	"errorResponseWithCode": 4, "chatCompletionsErrorResponseWithCode": 4, "handleStreamingAwareErrorWithCode": 4,
	"writeResponsesFailedSSEWithStatus": 4, "writeResponsesFailedSSEWithOpeningStatus": 4,
	"deferOpenAIQueueRejection": 4, "writePostOutputExhaustion": 5, "writeHandlerProtocolError": 6, "WriteTargetProtocolError": 6,
	"WriteOpenAIUpstreamClientError": 3, "WriteBackgroundError": 1, "WriteHTTPContinuationError": 2, "WriteMappedClaudeError": 4,
	"writeSlotError": 3, "writeError": 3, "write": 3,
}

func terminalCallName(expr ast.Expr) string {
	switch n := expr.(type) {
	case *ast.Ident:
		return n.Name
	case *ast.SelectorExpr:
		return n.Sel.Name
	}
	return ""
}

func inferenceEnvelopeFile(name string) bool {
	for _, prefix := range []string{"gateway_", "grok_", "openai_", "gemini_", "image_task_", "inference_", "protocol_conversion_", "m7_protocol_", "security_audit_", "resilience_", "stream_error_"} {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	return false
}

// Each reviewed indirect write is identified by its caller, writer, exact
// message expression and multiplicity. A new write through the same variable
// still needs review. Direct declarations require no inventory maintenance.
func TestInferenceTerminalMessageProvenance(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	sites := map[string]int{}
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		data, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		fset := token.NewFileSet()
		file, err := parser.ParseFile(fset, name, data, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			caller := fn.Name.Name
			check := func(writer string, msg ast.Expr) {
				if call, ok := msg.(*ast.CallExpr); ok && terminalCallName(call.Fun) == "MarkOpsGatewayTerminalError" {
					return
				}
				text := string(data[fset.Position(msg.Pos()).Offset:fset.Position(msg.End()).Offset])
				text = strings.Join(strings.Fields(text), " ")
				sites[name+" "+caller+" "+writer+" "+text]++
			}
			ast.Inspect(fn.Body, func(node ast.Node) bool {
				switch n := node.(type) {
				case *ast.CallExpr:
					writer := terminalCallName(n.Fun)
					i, ok := terminalMessageArgument[writer]
					if !ok {
						return true
					}
					if writer == "write" {
						if _, local := n.Fun.(*ast.Ident); !local {
							return true
						}
						if caller == "handleAnthropicFailoverExhausted" {
							i = 2
						}
					}
					if writer == "writeError" && len(n.Args) == 3 {
						i = 1
					}
					if i >= len(n.Args) {
						t.Errorf("%s: unrecognized signature of %s", fset.Position(n.Pos()), writer)
						return true
					}
					check(writer, n.Args[i])
				case *ast.CompositeLit:
					if !inferenceEnvelopeFile(name) {
						return true
					}
					var message ast.Expr
					envelope := false
					for _, el := range n.Elts {
						kv, ok := el.(*ast.KeyValueExpr)
						if !ok {
							continue
						}
						key, ok := kv.Key.(*ast.BasicLit)
						if !ok {
							continue
						}
						switch key.Value {
						case `"message"`:
							message = kv.Value
						case `"type"`, `"code"`, `"status"`:
							envelope = true
						}
					}
					if envelope && message != nil {
						check("envelope", message)
					}
				}
				return true
			})
		}
	}
	approved, err := os.ReadFile("testdata/terminal_message_sources.txt")
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(string(approved), "\n") {
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		var count int
		if _, err := fmt.Sscanf(line, "%d", &count); err != nil {
			t.Fatal(err)
		}
		_, key, ok := strings.Cut(line, " ")
		if !ok || sites[key] != count {
			t.Errorf("reviewed terminal write changed: %s (found %d)", line, sites[key])
		}
		delete(sites, key)
	}
	var missing []string
	for site, count := range sites {
		missing = append(missing, fmt.Sprintf("%d %s", count, site))
	}
	sort.Strings(missing)
	for _, site := range missing {
		t.Errorf("missing terminal source: %s", site)
	}
}
