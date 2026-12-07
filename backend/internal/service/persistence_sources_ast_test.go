//go:build unit

package service

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// Track local objects, including captured locals, rather than variable names.
// Reassignments in different branches conservatively retain the union.
type persistenceFlow map[token.Pos]string

func persistenceCall(expr ast.Expr) (name, receiver string) {
	switch x := expr.(type) {
	case *ast.Ident:
		return x.Name, ""
	case *ast.SelectorExpr:
		if id, ok := x.X.(*ast.Ident); ok {
			return x.Sel.Name, id.Name
		}
		return x.Sel.Name, ""
	}
	return "", ""
}

func isResponseBodyReader(expr ast.Expr) bool {
	switch x := expr.(type) {
	case *ast.SelectorExpr:
		name, receiver := persistenceCall(x)
		return name == "Body" && (receiver == "resp" || receiver == "response" || receiver == "upstreamResp")
	case *ast.CallExpr:
		name, receiver := persistenceCall(x.Fun)
		return receiver == "io" && name == "LimitReader" && len(x.Args) > 0 && isResponseBodyReader(x.Args[0])
	}
	return false
}

func protocolTextField(s string) bool {
	switch s {
	case "message", "param", "item_id", "itemId", "previous_response_id", "response_id", "finishMessage":
		return true
	}
	return false
}

func (v persistenceFlow) source(expr ast.Expr, result int) string {
	switch x := expr.(type) {
	case *ast.Ident:
		if x.Obj != nil {
			return v[x.Obj.Pos()]
		}
	case *ast.ParenExpr:
		return v.source(x.X, result)
	case *ast.SelectorExpr:
		if x.Sel.Name == "Raw" {
			if id, ok := x.X.(*ast.Ident); ok && id.Name == "usageResult" {
				return "raw usage"
			}
		}
		if x.Sel.Name == "RequestID" {
			if id, ok := x.X.(*ast.Ident); ok && id.Name == "wsResult" {
				return "WS response ID"
			}
		}
		switch x.Sel.Name {
		case "RawData", "ResponseBody", "rawMessage", "rawParam", "ClientMessage", "previousResponseID":
			return x.Sel.Name
		case "Reason", "Message", "Param", "ItemID":
			if id, ok := x.X.(*ast.Ident); ok && (id.Name == "closeErr" || id.Name == "errObj" || id.Name == "upstreamError") {
				return x.Sel.Name
			}
		}
	case *ast.IndexExpr:
		if result != 0 {
			return ""
		}
		if key, ok := x.Index.(*ast.BasicLit); ok {
			s, _ := strconv.Unquote(key.Value)
			if protocolTextField(s) {
				return s
			}
		}
	case *ast.TypeAssertExpr:
		return v.source(x.X, result)
	case *ast.SliceExpr:
		return v.source(x.X, result)
	case *ast.BinaryExpr:
		if x.Op == token.ADD {
			if s := v.source(x.X, 0); s != "" {
				return s
			}
			return v.source(x.Y, 0)
		}
	case *ast.CompositeLit:
		for _, e := range x.Elts {
			if s := v.source(e, 0); s != "" {
				return s
			}
		}
	case *ast.KeyValueExpr:
		return v.source(x.Value, 0)
	case *ast.CallExpr:
		name, receiver := persistenceCall(x.Fun)
		lower := strings.ToLower(name)
		if strings.HasPrefix(lower, "extract") && strings.HasSuffix(lower, "errormessage") || name == "extractValidationURL" || name == "rawUpstreamErrorMessage" || name == "rawUpstreamMessage" {
			return name
		}
		if (receiver == "headers" || receiver == "responseHeaders") && name == "Get" && len(x.Args) == 1 {
			if lit, ok := x.Args[0].(*ast.BasicLit); ok {
				header, _ := strconv.Unquote(lit.Value)
				switch strings.ToLower(header) {
				case "cf-ray", "via", "server", "content-type", "cf-mitigated":
					return header
				}
			}
		}
		switch name {
		case "readUpstreamErrorBody":
			if result == 0 {
				return name
			}
		case "ReadAll":
			if receiver == "io" && result == 0 && len(x.Args) == 1 && isResponseBodyReader(x.Args[0]) {
				return "response.Body"
			}
		case "ReadFrame":
			if result == 2 {
				return "frame read error"
			}
		case "ReadMessage":
			// The upstream client interface takes a read context. The separate admin server reads browser frames without one.
			if len(x.Args) == 1 {
				return name
			}
		case "ReadMessageWithContextTimeout", "parseOpenAIWSErrorEventFields", "openAIStreamErrorField":
			return name
		case "detectOpenAICyberPolicy":
			if result == 2 {
				return name
			}
		case "summarizeOpenAIWSReadCloseError":
			if result > 0 {
				return name
			}
		case "Get", "GetBytes", "openAIWSPayloadString":
			if len(x.Args) > 0 {
				if lit, ok := x.Args[len(x.Args)-1].(*ast.BasicLit); ok {
					path, _ := strconv.Unquote(lit.Value)
					parts := strings.Split(path, ".")
					if protocolTextField(parts[len(parts)-1]) {
						return path
					}
				}
			}
		case "Error", "String":
			if sel, ok := x.Fun.(*ast.SelectorExpr); ok {
				if s := v.source(sel.X, 0); s != "" {
					return s
				}
			}
		}
		// Transformations that retain their input, including log fields.
		if receiver == "zap" || receiver == "slog" || receiver == "fmt" && strings.HasPrefix(name, "Sprint") ||
			receiver == "strings" && (strings.HasPrefix(name, "Trim") || strings.HasPrefix(name, "Replace") || name == "Join" || name == "ToLower" || name == "ToUpper") ||
			name == "string" || name == "truncateString" || name == "truncateOpenAIWSLogValue" || name == "normalizeOpenAIWSLogValue" || name == "sanitizeUpstreamErrorMessage" || name == "SanitizeUpstreamErrorMessage" || name == "firstNonEmpty" {
			for _, a := range x.Args {
				if s := v.source(a, 0); s != "" {
					return s
				}
			}
		}
	}
	return ""
}

func persistenceSink(call *ast.CallExpr) string {
	name, receiver := persistenceCall(call.Fun)
	if ident, ok := call.Fun.(*ast.Ident); ok && ident.Obj != nil {
		if assign, ok := ident.Obj.Decl.(*ast.AssignStmt); ok && len(assign.Rhs) == 1 {
			alias, _ := persistenceCall(assign.Rhs[0])
			if alias == "logOpenAIWSModeInfo" || alias == "logOpenAIWSModeWarn" {
				return alias
			}
		}
	}
	if receiver == "fmt" && name == "Errorf" || receiver == "errors" && name == "New" {
		return receiver + "." + name
	}
	if name == "accountReasonForStorage" && len(call.Args) == 3 || name == "handleAuthError" && len(call.Args) == 4 || name == "handleCustomErrorCode" && len(call.Args) == 5 {
		return name
	}
	switch name {
	case "InfoContext", "WarnContext", "ErrorContext", "DebugContext", "LogAttrs", "logOpenAIWSModeWarn", "logOpenAIWSV2Passthrough", "OnUsageParseFailure", "onUsageParseFailure", "onParseFailure", "Info", "Warn", "Error", "Debug", "Fatal", "Panic", "Infof", "Warnf", "Errorf", "Debugf", "Print", "Printf", "Println", "LegacyPrintf", "logOpenAIWSModeInfo", "logOpenAIWSModeDebug",
		"MarkOpsGatewayTerminalError", "SetOpsGatewayUpstreamError", "appendOpsGatewayError", "SetError", "SetTempUnschedulable", "SetTempUnschedulableTiered", "SetModelRateLimit", "wrapOpenAIWSFallback", "persistAuthError", "logAccountTestError":
		return name
	}
	return ""
}

// These operations have their own data contract and never forward a conversation.
var managementReasonFiles = map[string]string{
	"admin_account.go":                     "operator-supplied status",
	"account_test_service.go":              "account connectivity probes",
	"account_test_service_cn_adaptive.go":  "account connectivity probes",
	"account_test_service_typesafe.go":     "account connectivity probes",
	"antigravity_token_provider.go":        "OAuth refresh",
	"openai_token_provider.go":             "OAuth refresh",
	"token_refresh_service.go":             "OAuth refresh",
	"cline_usage.go":                       "wallet usage polling",
	"cn_provider_balance_check_service.go": "balance polling",
}

// Some files serve both inference and management. Exclude only the independent
// HTTP exchange, and only for its own response body; other sources stay checked.
func managementHTTPExchange(path, function string) bool {
	switch filepath.ToSlash(path) {
	case "internal/pkg/antigravity/client.go":
		switch function {
		case "ExchangeCode", "RefreshToken", "GetUserInfo", "FetchUserInfo": // OAuth
			return true
		case "LoadCodeAssist", "OnboardUser", "SetUserSettings", "FetchAvailableModels": // provisioning and catalog
			return true
		}
	case "internal/service/content_moderation.go":
		return function == "callModerationOnceWithInput" // independently contracted review service
	case "internal/service/crs_sync_service.go":
		return function == "crsLogin" || function == "crsExportAccounts" // admin import
	case "internal/service/gemini_oauth_service.go":
		return function == "fetchProjectIDFromResourceManager" // OAuth project discovery
	}
	return strings.HasPrefix(path, "internal/service/") && managementReasonFiles[filepath.Base(path)] != ""
}

func explicitStorageReason(expr ast.Expr) bool {
	if id, ok := expr.(*ast.Ident); ok && id.Obj != nil {
		if assignment, ok := id.Obj.Decl.(*ast.AssignStmt); ok && len(assignment.Rhs) == 1 {
			expr = assignment.Rhs[0]
		}
	}
	call, ok := expr.(*ast.CallExpr)
	if !ok {
		return false
	}
	name, _ := persistenceCall(call.Fun)
	return name == "accountReasonForStorage"
}

func accountReasonArgument(name string) int {
	switch name {
	case "SetError":
		return 2
	case "SetTempUnschedulable", "SetTempUnschedulableTiered":
		return 3
	case "SetModelRateLimit":
		return 4
	}
	return -1
}

func (v persistenceFlow) assign(lhs, rhs []ast.Expr) {
	for i, left := range lhs {
		id, ok := left.(*ast.Ident)
		if !ok || id.Obj == nil || len(rhs) == 0 {
			continue
		}
		j, result := i, 0
		if len(rhs) == 1 {
			j, result = 0, i
		}
		if j < len(rhs) {
			if s := v.source(rhs[j], result); s != "" {
				v[id.Obj.Pos()] = s
			}
		}
	}
}

func TestPersistenceSourcesDoNotReachDiagnosticSinks(t *testing.T) {
	root := filepath.Join("..", "..")
	fset := token.NewFileSet()
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		file, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return err
		}
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil {
				continue
			}
			v := persistenceFlow{}
			if fn.Name.Name == "parseUsageAndAccumulate" {
				for _, param := range fn.Type.Params.List {
					for _, id := range param.Names {
						if id.Name == "eventType" {
							v[id.Pos()] = "peer event type"
						}
					}
				}
			}
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				switch node := n.(type) {
				case *ast.KeyValueExpr:
					// A callback that accepts arbitrary string/byte parameters receives
					// peer data. The production usage callback takes classified metadata.
					key, _ := persistenceCall(node.Key)
					lit, ok := node.Value.(*ast.FuncLit)
					if key == "OnUsageParseFailure" && ok {
						for _, param := range lit.Type.Params.List {
							name, _ := persistenceCall(param.Type)
							_, byteSlice := param.Type.(*ast.ArrayType)
							if name == "string" || byteSlice {
								for _, id := range param.Names {
									v[id.Pos()] = key
								}
							}
						}
					}
				case *ast.AssignStmt:
					v.assign(node.Lhs, node.Rhs)
				case *ast.ValueSpec:
					for i, id := range node.Names {
						if i < len(node.Values) {
							v.assign([]ast.Expr{id}, node.Values[i:i+1])
						}
					}
				case *ast.CompositeLit:
					name, _ := persistenceCall(node.Type)
					if name == "RelayTraceEvent" {
						for _, elt := range node.Elts {
							if kv, ok := elt.(*ast.KeyValueExpr); ok {
								field, _ := persistenceCall(kv.Key)
								if source := v.source(kv.Value, 0); field == "Error" && source != "" {
									t.Errorf("%s %s reaches RelayTraceEvent.Error", fset.Position(kv.Pos()), source)
								}
							}
						}
					}
					// An explicit true on an event is another trusted writer.
					trusted := false
					for _, elt := range node.Elts {
						if kv, ok := elt.(*ast.KeyValueExpr); ok {
							field, _ := persistenceCall(kv.Key)
							value, _ := persistenceCall(kv.Value)
							if (field == "GatewayMessage" || field == "GatewayErrorMessage" || field == "GatewayErrorBody") && value == "true" {
								trusted = true
							}
						}
					}
					if trusted {
						for _, elt := range node.Elts {
							if kv, ok := elt.(*ast.KeyValueExpr); ok {
								field, _ := persistenceCall(kv.Key)
								if field == "Message" || field == "ErrorMessage" || field == "ErrorBody" {
									if source := v.source(kv.Value, 0); source != "" {
										t.Errorf("%s %s: %s reaches gateway %s", fset.Position(kv.Pos()), fn.Name, source, field)
									}
								}
							}
						}
					}
				case *ast.CallExpr:
					name, _ := persistenceCall(node.Fun)
					idx := accountReasonArgument(name)
					if idx >= 0 && idx < len(node.Args) && file.Name.Name == "service" && managementReasonFiles[entry.Name()] == "" {
						if !explicitStorageReason(node.Args[idx]) {
							t.Errorf("%s %s needs an explicit stored account reason", fset.Position(node.Pos()), name)
						}
					}
					sink, args := persistenceSink(node), node.Args
					switch name {
					case "newUpstreamError", "upstreamErrorWithProjection":
						if len(args) >= 3 {
							args = []ast.Expr{node.Args[0]}
							if name == "upstreamErrorWithProjection" {
								args = append(args, node.Args[2])
							}
							sink = name
						}
					}
					if sink != "" {
						for _, a := range args {
							if s := v.source(a, 0); s != "" {
								if s == "response.Body" && managementHTTPExchange(rel, fn.Name.Name) {
									continue
								}
								t.Errorf("%s %s: %s reaches %s", fset.Position(node.Pos()), fn.Name, s, sink)
								break
							}
						}
					}
				}
				return true
			})
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}
