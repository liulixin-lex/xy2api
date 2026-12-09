//go:build unit

package service

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const geminiPolicyTestModel = "gemini-3.1-pro-preview"
const geminiPolicyMissingReply = `{"error":{"message":"Function call is missing a thought_signature in functionCall parts."}}`
const geminiPolicySuccessReply = `{"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}]}`

func geminiPolicyFixtureContext(t *testing.T, override string) (context.Context, *opaquestate.Recorder) {
	t.Helper()
	previous := resilience.Current().Clone()
	t.Cleanup(func() { resilience.Publish(previous) })
	settings, err := resilience.Parse(`{"encrypted_state":{"group_overrides":{"7":` + override + `}}}`)
	require.NoError(t, err)
	resilience.Publish(settings)
	state := resilience.NewRequestState()
	state.SetGroup(7)
	ctx := resilience.WithRequestState(context.Background(), state)
	recorder := opaquestate.NewRecorder()
	turn, _ := state.BeginOpaqueTurn(recorder, opaquestate.ForTenant(17))
	ctx = resilience.WithOpaqueTurn(ctx, turn)
	state.SetSession(7, "fixture-session", nil)
	return ctx, recorder
}

func geminiPolicyFixtureUpstream(status int, body string) *queuedHTTPUpstreamStub {
	u := &queuedHTTPUpstreamStub{}
	u.onCall = func(_ *http.Request, u *queuedHTTPUpstreamStub) {
		u.responses = append(u.responses, &http.Response{
			StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body)),
		})
	}
	return u
}

func geminiPolicyFixtureAccount() *Account {
	return &Account{ID: 1, Platform: PlatformGemini, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "fixture"}}
}

func TestGeminiNativeSignaturePolicyByGroup(t *testing.T) {
	body := []byte(`{"contents":[{"role":"user","parts":[{"text":"run"}]},{"role":"model","parts":[{"functionCall":{"name":"first","args":{}}},{"functionCall":{"name":"second","args":{}},"thoughtSignature":"opaque-original"}]},{"role":"user","parts":[{"functionResponse":{"name":"first","response":{"result":1}}}]}]}`)
	for _, tc := range []struct {
		name, override string
		preserve       bool
	}{
		{"global preserve", `{}`, true},
		{"explicit sentinel", `{"gemini_native_missing_signature":"sentinel"}`, false},
		{"preserve", `{"gemini_native_missing_signature":"preserve"}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, recorder := geminiPolicyFixtureContext(t, tc.override)
			status, reply := http.StatusOK, geminiPolicySuccessReply
			if tc.preserve {
				status, reply = http.StatusBadRequest, geminiPolicyMissingReply
			}
			upstream := geminiPolicyFixtureUpstream(status, reply)
			svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
			c, client := newAntigravityCompatContext(http.MethodPost, "/v1beta/models/fixture:generateContent", body)
			_, err := svc.ForwardNative(ctx, c, geminiPolicyFixtureAccount(), geminiPolicyTestModel, "generateContent", false, body)
			require.Equal(t, tc.preserve, err != nil)
			require.Equal(t, status, client.Code)
			wantSends := 1
			if tc.preserve {
				// The original-signature repair eligibility still uses the
				// baseline cleanup result. Both sends keep the original signature.
				wantSends = 2
			}
			require.Len(t, upstream.requestBodies, wantSends)
			sent := upstream.requestBodies[0]
			require.Equal(t, "opaque-original", gjson.GetBytes(sent, "contents.1.parts.1.thoughtSignature").Str)
			require.False(t, gjson.GetBytes(body, "contents.1.parts.0.thoughtSignature").Exists())
			sig := gjson.GetBytes(sent, "contents.1.parts.0.thoughtSignature")
			actions := recorder.Snapshot().Actions
			require.Len(t, actions, 1)
			if tc.preserve {
				for _, attempt := range upstream.requestBodies {
					require.Equal(t, body, attempt)
				}
				require.Equal(t, reply, client.Body.String())
				require.Equal(t, opaquestate.ActionGeminiMissingSignatureNative, actions[0].Code)
			} else {
				require.Equal(t, geminiDummyThoughtSignature, sig.Str)
				require.Equal(t, opaquestate.ActionGeminiSentinelNativeUnknown, actions[0].Code)
			}
		})
	}
}

func TestGeminiBridgeSignaturePolicyByGroup(t *testing.T) {
	const messages = `{"model":"MODEL","max_tokens":512,"messages":[
		{"role":"user","content":"first turn"},
		{"role":"assistant","content":[{"type":"tool_use","id":"old","name":"old","input":{}}]},
		{"role":"user","content":[{"type":"tool_result","tool_use_id":"old","content":"old"}]},
		{"role":"assistant","content":"done"},
		{"role":"user","content":"current turn"},
		{"role":"assistant","content":[{"type":"tool_use","id":"first","name":"first","input":{}},{"type":"tool_use","id":"parallel","name":"parallel","input":{}}]},
		{"role":"user","content":[{"type":"tool_result","tool_use_id":"first","content":"first"},{"type":"tool_result","tool_use_id":"parallel","content":"parallel"}]},
		{"role":"assistant","content":[{"type":"tool_use","id":"second","name":"second","input":{},"signature":"opaque-original"}]},
		{"role":"user","content":[{"type":"tool_result","tool_use_id":"second","content":"second"}]}
	]}`
	for _, tc := range []struct {
		name, model, override string
		old, current          string
		customEndpoint        bool
	}{
		{"global provenance and legacy bridge", geminiPolicyTestModel, `{}`, "", geminiDummyThoughtSignature, false},
		{"legacy defaults", geminiPolicyTestModel, `{"gemini_bridge_provenance":false,"gemini_bridge_sentinel":"off"}`, geminiDummyThoughtSignature, geminiDummyThoughtSignature, false},
		{"legacy value alone", geminiPolicyTestModel, `{"gemini_bridge_provenance":false,"gemini_bridge_sentinel":"legacy_bridge"}`, geminiDummyThoughtSignature, geminiDummyThoughtSignature, false},
		{"preserve", geminiPolicyTestModel, `{"gemini_bridge_provenance":true,"gemini_bridge_sentinel":"off"}`, "", "", false},
		{"authorized", geminiPolicyTestModel, `{"gemini_bridge_provenance":true,"gemini_bridge_sentinel":"legacy_bridge"}`, "", geminiDummyThoughtSignature, false},
		{"optional", "gemini-2.5-pro", `{"gemini_bridge_provenance":true,"gemini_bridge_sentinel":"legacy_bridge"}`, "", "", false},
		{"unverified endpoint", geminiPolicyTestModel, `{"gemini_bridge_provenance":true,"gemini_bridge_sentinel":"legacy_bridge"}`, "", "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := geminiPolicyFixtureContext(t, tc.override)
			body := []byte(strings.Replace(messages, "MODEL", tc.model, 1))
			upstream := geminiPolicyFixtureUpstream(http.StatusOK, geminiPolicySuccessReply)
			svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
			account := geminiPolicyFixtureAccount()
			if tc.customEndpoint {
				account.Credentials["base_url"] = "https://fixture.example"
			}
			c, client := newAntigravityCompatContext(http.MethodPost, "/v1/messages", body)
			_, err := svc.Forward(ctx, c, account, body)
			require.NoError(t, err)
			require.Equal(t, 200, client.Code)
			require.Len(t, upstream.requestBodies, 1)
			sent := upstream.requestBodies[0]
			require.Equal(t, tc.old, gjson.GetBytes(sent, "contents.1.parts.0.thoughtSignature").Str)
			require.Equal(t, tc.current, gjson.GetBytes(sent, "contents.5.parts.0.thoughtSignature").Str)
			require.False(t, gjson.GetBytes(sent, "contents.5.parts.1.thoughtSignature").Exists())
			require.Equal(t, "opaque-original", gjson.GetBytes(sent, "contents.7.parts.0.thoughtSignature").Str)
		})
	}
}

func TestGeminiBridgeMissingSignatureUsesLegacyRetry(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, recorder := geminiPolicyFixtureContext(t, `{"gemini_bridge_provenance":true,"gemini_bridge_sentinel":"off"}`)
		body := []byte(`{"model":"gemini-3.1-pro-preview","max_tokens":512,"messages":[{"role":"user","content":"run"},{"role":"assistant","content":[{"type":"tool_use","id":"call","name":"f","input":{}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"call","content":"ok"}]}]}`)
		upstream := geminiPolicyFixtureUpstream(http.StatusBadRequest, geminiPolicyMissingReply)
		svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
		c, client := newAntigravityCompatContext(http.MethodPost, "/v1/messages", body)
		_, err := svc.Forward(ctx, c, geminiPolicyFixtureAccount(), body)
		require.Error(t, err)
		require.Equal(t, 400, client.Code)
		require.Len(t, upstream.requestBodies, 3)
		require.False(t, gjson.GetBytes(upstream.requestBodies[0], "contents.1.parts.0.thoughtSignature").Exists())
		require.Equal(t, geminiDummyThoughtSignature, gjson.GetBytes(upstream.requestBodies[1], "contents.1.parts.0.thoughtSignature").Str)
		// Gemini model names keep structured tool history in both retry stages.
		require.Equal(t, upstream.requestBodies[1], upstream.requestBodies[2])
		actions := recorder.Snapshot().Actions
		require.NotEmpty(t, actions)
		require.Equal(t, opaquestate.ActionGeminiMissingSignatureBridge, actions[len(actions)-1].Code)
	})
}

func TestGeminiChatSignatureCarrierByGroup(t *testing.T) {
	for _, antigravity := range []bool{false, true} {
		for _, tc := range []struct{ name, override, source, want string }{
			{"legacy", `{"gemini_bridge_provenance":false}`, "opaque-original", geminiDummyThoughtSignature},
			{"original", `{"gemini_bridge_provenance":true}`, "opaque-original", "opaque-original"},
			{"placeholder", `{"gemini_bridge_provenance":true}`, geminiDummyThoughtSignature, geminiDummyThoughtSignature},
		} {
			name := "Gemini"
			model := geminiPolicyTestModel
			if antigravity {
				name = "Antigravity"
				model = "gemini-3.1-pro-high"
			}
			t.Run(name+"/"+tc.name, func(t *testing.T) {
				ctx, _ := geminiPolicyFixtureContext(t, tc.override)
				if !antigravity && tc.name == "legacy" {
					tc.want = tc.source
				}
				body := []byte(`{"model":"` + model + `","messages":[{"role":"user","content":"run"},{"role":"assistant","tool_calls":[{"type":"function","id":"call","function":{"name":"f","arguments":"{\"serial\":9007199254740993}"},"extra_content":{"google":{"thought_signature":"` + tc.source + `"}}}]},{"role":"tool","tool_call_id":"call","content":"ok"}]}`)
				original := bytes.Clone(body)
				upstream := &queuedHTTPUpstreamStub{}
				path := "contents.1.parts.0"
				if antigravity {
					path = "request." + path
				}
				upstream.onCall = func(_ *http.Request, u *queuedHTTPUpstreamStub) {
					sig := gjson.GetBytes(u.requestBodies[u.callCount-1], path+".thoughtSignature")
					switch {
					case sig.Str != tc.want:
						u.responses = append(u.responses, geminiPolicyTestResponse(http.StatusBadRequest, geminiPolicyMissingReply))
					case antigravity:
						u.responses = append(u.responses, antigravityCompatSuccessResponse())
					default:
						u.responses = append(u.responses, geminiPolicyTestResponse(http.StatusOK, geminiPolicySuccessReply))
					}
				}
				c, client := newAntigravityCompatContext(http.MethodPost, "/v1/chat/completions", body)
				var err error
				if antigravity {
					svc := newAntigravityCompatService(config.GatewayConfig{}, upstream)
					_, err = svc.ForwardAsChatCompletions(ctx, c, newAntigravityCompatAccount(AccountTypeOAuth), body, nil)
				} else {
					svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
					_, err = svc.ForwardAsChatCompletions(ctx, c, geminiPolicyFixtureAccount(), body)
				}
				require.NoError(t, err)
				require.Equal(t, 200, client.Code)
				require.Len(t, upstream.requestBodies, 1)
				require.Equal(t, tc.want, gjson.GetBytes(upstream.requestBodies[0], path+".thoughtSignature").Str)
				require.Equal(t, "9007199254740993", gjson.GetBytes(upstream.requestBodies[0], path+".functionCall.args.serial").Raw)
				require.Equal(t, original, body)
			})
		}
	}
}

func TestGeminiMessagesPreservesSearchResultByGroup(t *testing.T) {
	ctx, _ := geminiPolicyFixtureContext(t, `{"gemini_omit_unknown_blocks":true}`)
	const searchResult = `{"type":"search_result","source":"https://fixture.example/record","title":"Record","content":[{"type":"text","text":"Unique record text"}]}`
	body := []byte(`{"model":"gemini-3.1-pro-preview","max_tokens":512,"messages":[{"role":"user","content":[` + searchResult + `,{"type":"text","text":"Quote the record"}]}]}`)
	upstream := geminiPolicyFixtureUpstream(http.StatusOK, geminiPolicySuccessReply)
	svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
	c, client := newAntigravityCompatContext(http.MethodPost, "/v1/messages", body)
	_, err := svc.Forward(ctx, c, geminiPolicyFixtureAccount(), body)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, client.Code)
	require.Len(t, upstream.requestBodies, 1)
	parts := gjson.GetBytes(upstream.requestBodies[0], "contents.0.parts").Array()
	require.Len(t, parts, 2)
	require.JSONEq(t, searchResult, parts[0].Get("text").Str)
	require.Equal(t, "Quote the record", parts[1].Get("text").Str)
}

func TestGeminiMessagesSignatureRecoveryByGroup(t *testing.T) {
	for _, route := range []struct {
		name, model, partsPath string
		sends                  int
	}{
		{"Gemini", "claude-sonnet-4-5", "contents.1.parts", 3},
		{"Antigravity", "gemini-3.1-pro-high", "request.contents.1.parts", 2},
	} {
		for _, refusal := range []struct{ name, body string }{
			{"missing_signature", geminiPolicyMissingReply},
			{"argument_error", `{"error":{"message":"Invalid functionCall.args.description: [missing a thought_signature]"}}`},
		} {
			t.Run(route.name+"/"+refusal.name, func(t *testing.T) {
				synctest.Test(t, func(t *testing.T) {
					ctx, _ := geminiPolicyFixtureContext(t, `{"gemini_bridge_provenance":true}`)
					body := []byte(`{"model":"` + route.model + `","max_tokens":512,"messages":[{"role":"user","content":"run"},{"role":"assistant","content":[{"type":"tool_use","id":"call","name":"f","input":{"description":"missing a thought_signature"},"signature":"opaque-original"}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"call","content":"ok"}]}]}`)
					ag := route.name == "Antigravity"
					upstream := &queuedHTTPUpstreamStub{}
					upstream.onCall = func(_ *http.Request, u *queuedHTTPUpstreamStub) {
						sent := u.requestBodies[u.callCount-1]
						for _, part := range gjson.GetBytes(sent, route.partsPath).Array() {
							if part.Get("functionCall").Exists() {
								u.responses = append(u.responses, geminiPolicyTestResponse(http.StatusBadRequest, refusal.body))
								return
							}
						}
						if ag {
							u.responses = append(u.responses, antigravityCompatSuccessResponse())
						} else {
							u.responses = append(u.responses, geminiPolicyTestResponse(http.StatusOK, geminiPolicySuccessReply))
						}
					}
					c, client := newAntigravityCompatContext(http.MethodPost, "/v1/messages", body)
					var err error
					if ag {
						svc := newAntigravityCompatService(config.GatewayConfig{}, upstream)
						_, err = svc.Forward(ctx, c, newAntigravityCompatAccount(AccountTypeOAuth), body, false)
					} else {
						svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
						account := geminiPolicyFixtureAccount()
						account.Credentials["model_mapping"] = map[string]any{route.model: geminiPolicyTestModel}
						_, err = svc.Forward(ctx, c, account, body)
					}
					require.NoError(t, err)
					require.Equal(t, http.StatusOK, client.Code)
					require.Len(t, upstream.requestBodies, route.sends)
					require.Equal(t, "opaque-original", gjson.GetBytes(upstream.requestBodies[0], route.partsPath+".0.thoughtSignature").Str)
					last := upstream.requestBodies[route.sends-1]
					require.False(t, gjson.GetBytes(last, route.partsPath+".0.functionCall").Exists())
					require.Contains(t, client.Body.String(), "ok")
				})
			})
		}
	}
}

func geminiPolicyTestResponse(status int, body string) *http.Response {
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Content-Type": {"application/json"}},
		Body:       io.NopCloser(strings.NewReader(body)),
	}
}

func TestGeminiNativePreserveCleansMalformedFirstCall(t *testing.T) {
	for _, signature := range []string{`17`, `{"legacy":1}`, `null`, `""`, `"  "`} {
		t.Run(signature, func(t *testing.T) {
			ctx, _ := geminiPolicyFixtureContext(t, `{"gemini_native_missing_signature":"preserve"}`)
			body := []byte(`{"contents":[{"role":"user","parts":[{"text":"run"}]},{"role":"model","parts":[{"functionCall":{"name":"f","args":{}},"thoughtSignature":` + signature + `}]},{"role":"user","parts":[{"functionResponse":{"name":"f","response":{"result":"ok"}}}]}]}`)
			upstream := &queuedHTTPUpstreamStub{}
			upstream.onCall = func(_ *http.Request, u *queuedHTTPUpstreamStub) {
				field := gjson.GetBytes(u.requestBodies[u.callCount-1], "contents.1.parts.0.thoughtSignature")
				if field.Type != gjson.String || strings.TrimSpace(field.Str) == "" {
					u.responses = append(u.responses, geminiPolicyTestResponse(http.StatusBadRequest, `{"error":{"message":"Invalid value at thoughtSignature (TYPE_BYTES)"}}`))
					return
				}
				u.responses = append(u.responses, geminiPolicyTestResponse(http.StatusOK, geminiPolicySuccessReply))
			}
			svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
			c, client := newAntigravityCompatContext(http.MethodPost, "/v1beta/models/fixture:generateContent", body)
			_, err := svc.ForwardNative(ctx, c, geminiPolicyFixtureAccount(), geminiPolicyTestModel, "generateContent", false, body)
			require.NoError(t, err)
			require.Equal(t, http.StatusOK, client.Code)
			require.Len(t, upstream.requestBodies, 1)
			require.Equal(t, geminiDummyThoughtSignature, gjson.GetBytes(upstream.requestBodies[0], "contents.1.parts.0.thoughtSignature").Str)
		})
	}
}

func TestGeminiLegacyBridgeAcceptsEquivalentEndpointAndModel(t *testing.T) {
	for _, tc := range []struct{ name, base, model string }{
		{"canonical", "", geminiPolicyTestModel},
		{"explicit_https_port", "https://generativelanguage.googleapis.com:443", geminiPolicyTestModel},
		{"zero_padded_https_port", "https://generativelanguage.googleapis.com:0443", geminiPolicyTestModel},
		{"fully_qualified_host", "https://generativelanguage.googleapis.com.", geminiPolicyTestModel},
		{"model_whitespace", "", " " + geminiPolicyTestModel + " "},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				ctx, _ := geminiPolicyFixtureContext(t, `{"gemini_bridge_provenance":true,"gemini_bridge_sentinel":"legacy_bridge"}`)
				body := []byte(`{"model":"` + tc.model + `","max_tokens":512,"messages":[{"role":"user","content":"run"},{"role":"assistant","content":[{"type":"tool_use","id":"call","name":"f","input":{}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"call","content":"ok"}]}]}`)
				upstream := &queuedHTTPUpstreamStub{}
				upstream.onCall = func(req *http.Request, u *queuedHTTPUpstreamStub) {
					require.Equal(t, "/v1beta/models/"+geminiPolicyTestModel+":generateContent", req.URL.Path)
					if gjson.GetBytes(u.requestBodies[u.callCount-1], "contents.1.parts.0.thoughtSignature").Str != geminiDummyThoughtSignature {
						u.responses = append(u.responses, geminiPolicyTestResponse(http.StatusBadRequest, geminiPolicyMissingReply))
						return
					}
					u.responses = append(u.responses, geminiPolicyTestResponse(http.StatusOK, geminiPolicySuccessReply))
				}
				svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
				account := geminiPolicyFixtureAccount()
				account.Credentials["base_url"] = tc.base
				c, client := newAntigravityCompatContext(http.MethodPost, "/v1/messages", body)
				_, err := svc.Forward(ctx, c, account, body)
				require.NoError(t, err)
				require.Equal(t, http.StatusOK, client.Code)
				require.Len(t, upstream.requestBodies, 1)
			})
		})
	}
}

func TestGeminiLegacyBridgeRejectsDifferentEndpoints(t *testing.T) {
	for _, base := range []string{
		"http://generativelanguage.googleapis.com:443",
		"https://generativelanguage.googleapis.com:8443",
		"https://generativelanguage.googleapis.com:4430",
		"https://generativelanguage.googleapis.com/proxy",
		"https://generativelanguage.googleapis.com?proxy=1",
		"https://generativelanguage.googleapis.com#",
		"https://generativelanguage.googleapis.com@fixture.example",
		"https://generativelanguage.googleapis.com.fixture.example",
	} {
		account := geminiPolicyFixtureAccount()
		account.Credentials["base_url"] = base
		require.False(t, geminiLegacyBridgeEndpoint(account, geminiPolicyTestModel), base)
	}
}

func TestAntigravityMessagesPreservesThinkingPrefillByGroup(t *testing.T) {
	ctx, _ := geminiPolicyFixtureContext(t, `{"gemini_bridge_provenance":true}`)
	body := []byte(`{"model":"gemini-3.1-pro-high","max_tokens":4096,"thinking":{"type":"enabled","budget_tokens":1024},"messages":[{"role":"user","content":"Explain"},{"role":"assistant","content":"Here is"}]}`)
	upstream := &queuedHTTPUpstreamStub{}
	upstream.onCall = func(_ *http.Request, u *queuedHTTPUpstreamStub) {
		part := gjson.GetBytes(u.requestBodies[u.callCount-1], "request.contents.1.parts.0")
		if !part.Get("thought").Bool() || part.Get("thoughtSignature").Str != geminiDummyThoughtSignature {
			u.responses = append(u.responses, geminiPolicyTestResponse(http.StatusBadRequest, `{"error":{"message":"Expected thinking before prefill"}}`))
			return
		}
		u.responses = append(u.responses, antigravityCompatSuccessResponse())
	}
	svc := newAntigravityCompatService(config.GatewayConfig{}, upstream)
	c, client := newAntigravityCompatContext(http.MethodPost, "/v1/messages", body)
	_, err := svc.Forward(ctx, c, newAntigravityCompatAccount(AccountTypeOAuth), body, false)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, client.Code)
	require.Len(t, upstream.requestBodies, 1)
	parts := gjson.GetBytes(upstream.requestBodies[0], "request.contents.1.parts").Array()
	require.Len(t, parts, 2)
	require.Equal(t, "Thinking...", parts[0].Get("text").Str)
	require.Equal(t, "Here is", parts[1].Get("text").Str)
}
