//go:build unit

package service

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const geminiResponsesToolCallSSE = "data: {\"modelVersion\":\"gemini-4-neon\",\"candidates\":[{\"content\":{\"role\":\"model\",\"parts\":[{\"functionCall\":{\"id\":\"call_edit_1\",\"name\":\"edit\",\"args\":{\"value\":\"updated\"}},\"thoughtSignature\":\"fixture-signature\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":7,\"candidatesTokenCount\":3}}\n\n"

func TestForwardAsResponsesToGeminiUsesNativeUpstreamAndResponsesOutput(t *testing.T) {
	for _, stream := range []bool{false, true} {
		t.Run(map[bool]string{false: "buffered", true: "streaming"}[stream], func(t *testing.T) {
			requestBody := `{"model":"gemini-4-neon","input":"edit a file","stream":` + map[bool]string{false: "false", true: "true"}[stream] + `,"tools":[{"type":"function","name":"edit","parameters":{"type":"object","properties":{"value":{"type":"string"}},"required":["value"]}}]}`
			payload := strings.TrimSpace(strings.TrimPrefix(geminiResponsesToolCallSSE, "data: "))
			ct, action := "application/json", ":generateContent"
			if stream {
				payload, ct, action = "data: {}\n\n"+geminiResponsesToolCallSSE, "text/event-stream", ":streamGenerateContent"
			}
			var upstreamPath string
			upstream := &queuedHTTPUpstreamStub{
				onCall: func(request *http.Request, _ *queuedHTTPUpstreamStub) {
					upstreamPath = request.URL.RequestURI()
				},
				responses: []*http.Response{{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{ct}, "X-Request-Id": []string{"gemini-request-1"}},
					Body:       io.NopCloser(strings.NewReader(payload)),
				}},
			}
			service := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}

			account := &Account{
				ID:       1,
				Platform: PlatformGemini,
				Type:     AccountTypeAPIKey,
				Credentials: map[string]any{
					"api_key":  "fixture-key",
					"base_url": "https://provider.example/v1",
				},
			}
			c, recorder := newAntigravityCompatContext(http.MethodPost, "/v1/responses", []byte(requestBody))
			result, err := service.ForwardAsResponses(context.Background(), c, account, []byte(requestBody))

			require.NoError(t, err)
			require.NotNil(t, result)
			require.Equal(t, "gemini-request-1", result.RequestID)
			require.Equal(t, 7, result.Usage.InputTokens)
			require.Equal(t, 3, result.Usage.OutputTokens)
			require.Len(t, upstream.requestBodies, 1)
			wire := upstream.requestBodies[0]
			require.Contains(t, string(wire), `"functionDeclarations"`)
			require.Contains(t, string(wire), `"name":"edit"`)
			require.Contains(t, upstreamPath, action)
			if stream {
				require.Equal(t, http.StatusOK, recorder.Code)
				require.Contains(t, recorder.Body.String(), `"type":"response.output_item.done"`)
				require.Contains(t, recorder.Body.String(), `"type":"function_call"`)
				require.Contains(t, recorder.Body.String(), `"name":"edit"`)
			} else {
				require.Equal(t, "response", gjson.Get(recorder.Body.String(), "object").String())
				require.Equal(t, "function_call", gjson.Get(recorder.Body.String(), "output.0.type").String())
				require.Equal(t, "edit", gjson.Get(recorder.Body.String(), "output.0.name").String())
			}
		})
	}
}

func TestGeminiResponsesDefaultTargetAndProtocolGuards(t *testing.T) {
	account := geminiPolicyFixtureAccount()
	body := []byte(`{"model":"gemini-2.5-flash","input":"hello"}`)
	upstream := &queuedHTTPUpstreamStub{responses: []*http.Response{geminiTestReply("application/json", geminiPolicySuccessReply)}}
	upstream.onCall = func(req *http.Request, _ *queuedHTTPUpstreamStub) {
		require.Equal(t, "generativelanguage.googleapis.com", req.URL.Host)
		require.Equal(t, "/v1beta/models/gemini-2.5-flash:generateContent", req.URL.Path)
		require.NotEmpty(t, req.Header.Get("x-goog-api-key"))
		require.Empty(t, req.Header.Get("x-api-key"))
		require.Empty(t, req.Header.Get("Authorization"))
	}
	svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
	c, _ := newAntigravityCompatContext(http.MethodPost, "/v1/responses", body)
	_, err := svc.ForwardAsResponses(context.Background(), c, account, body)
	require.NoError(t, err)
	require.Equal(t, "gemini", CurrentGeminiDispatch(c, account.ID).Protocol)
	require.Equal(t, "/v1beta/models:generateContent", CurrentGeminiDispatch(c, account.ID).Path)

	for _, path := range []string{"/v1/responses", "/v1/responses/compact", "/v1/responses/input_tokens"} {
		c, _ := newAntigravityCompatContext(http.MethodPost, path, body)
		_, err := (&GatewayService{}).ForwardAsResponses(context.Background(), c, account, body, nil)
		require.Error(t, err)
	}
	for _, path := range []string{"/v1/responses/compact", "/v1/responses/input_tokens"} {
		c, _ := newAntigravityCompatContext(http.MethodPost, path, body)
		_, err := svc.ForwardAsResponses(context.Background(), c, account, body)
		require.Error(t, err)
	}
	require.Len(t, upstream.requestBodies, 1)
	for _, base := range []string{"https://api.anthropic.com", "https://API.ANTHROPIC.COM.:443"} {
		_, err := svc.validateUpstreamBaseURL(base)
		require.Error(t, err)
	}
	for _, base := range []string{"", "https://api.anthropic.com", "https://generativelanguage.googleapis.com", "https://googleapis.com", "http://relay.example", "https://key@relay.example"} {
		account.Credentials["gemini_responses_protocol"] = "anthropic"
		account.Credentials["base_url"] = base
		require.False(t, account.GeminiResponsesUsesAnthropic(), base)
	}
	account.Credentials["base_url"] = "https://relay.example/v1"
	require.True(t, account.GeminiResponsesUsesAnthropic())
	account.Credentials["gemini_responses_protocol"] = "unknown"
	c, _ = newAntigravityCompatContext(http.MethodPost, "/v1/responses", body)
	_, err = svc.ForwardAsResponses(context.Background(), c, account, body)
	require.Error(t, err)
	require.Len(t, upstream.requestBodies, 1)
}

func TestGeminiProtocolMismatchAtEveryEntry(t *testing.T) {
	for _, stream := range []bool{false, true} {
		for _, entry := range []string{"native", "messages", "chat", "responses"} {
			t.Run(fmt.Sprintf("%s/stream=%t", entry, stream), func(t *testing.T) {
				payload := `{"type":"message","content":[{"type":"text","text":"foreign"}],"stop_reason":"end_turn"}`
				contentType := "application/json"
				if stream {
					payload = "event: message_start\ndata: " + payload + "\n\n"
					contentType = "text/event-stream"
				}
				upstream := &queuedHTTPUpstreamStub{responses: []*http.Response{geminiTestReply(contentType, payload)}}
				svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
				body := []byte(fmt.Sprintf(`{"model":"gemini-2.5-flash","max_tokens":32,"stream":%t,"input":"hi","messages":[{"role":"user","content":"hi"}]}`, stream))
				c, rec := newAntigravityCompatContext(http.MethodPost, "/v1/"+entry, body)
				var err error
				switch entry {
				case "native":
					_, err = svc.ForwardNative(context.Background(), c, geminiPolicyFixtureAccount(), "gemini-2.5-flash", "generateContent", stream, []byte(`{"contents":[{"role":"user","parts":[{"text":"hi"}]}]}`))
				case "messages":
					_, err = svc.Forward(context.Background(), c, geminiPolicyFixtureAccount(), body)
				case "chat":
					_, err = svc.ForwardAsChatCompletions(context.Background(), c, geminiPolicyFixtureAccount(), body)
				case "responses":
					_, err = svc.ForwardAsResponses(context.Background(), c, geminiPolicyFixtureAccount(), body)
				}
				require.Error(t, err)
				var failover *UpstreamFailoverError
				require.ErrorAs(t, err, &failover)
				require.Equal(t, http.StatusBadGateway, failover.StatusCode)
				require.NotContains(t, rec.Body.String(), `"text":"foreign"`)
			})
		}
	}
}

func TestGeminiResponsesEmptySSEProgressFrameIsIgnored(t *testing.T) {
	requestBody := []byte(`{"model":"gemini-4-neon","input":"edit a file","stream":true,"tools":[{"type":"function","name":"edit","parameters":{"type":"object"}}]}`)
	upstream := &queuedHTTPUpstreamStub{responses: []*http.Response{{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
		Body:       io.NopCloser(strings.NewReader("data: {}\n\n" + geminiResponsesToolCallSSE)),
	}}}
	service := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
	account := &Account{ID: 7, Platform: PlatformGemini, Type: AccountTypeAPIKey, Credentials: map[string]any{
		"api_key": "fixture-key", "base_url": "https://provider.example/v1",
	}}
	c, recorder := newAntigravityCompatContext(http.MethodPost, "/v1/responses", requestBody)
	result, err := service.ForwardAsResponses(context.Background(), c, account, requestBody)
	require.NoError(t, err)
	require.NotNil(t, result)
	require.Equal(t, http.StatusOK, recorder.Code)
	require.Contains(t, recorder.Body.String(), `"type":"function_call"`)
	require.Contains(t, recorder.Body.String(), `"name":"edit"`)
	require.Empty(t, GetOpsStreamErrors(c))
}

func TestGeminiEmptySSEProgressFrameIsIgnoredByCompatibilityEntries(t *testing.T) {
	for _, entry := range []string{"messages", "chat", "responses"} {
		t.Run(entry, func(t *testing.T) {
			requestBody := []byte(`{"model":"gemini-4-neon","max_tokens":32,"stream":true,"input":"edit","messages":[{"role":"user","content":"edit"}],"tools":[{"type":"function","name":"edit","parameters":{"type":"object"}}]}`)
			if entry == "responses" {
				requestBody = []byte(`{"model":"gemini-4-neon","stream":true,"input":"edit","tools":[{"type":"function","name":"edit","parameters":{"type":"object"}}]}`)
			}
			upstream := &queuedHTTPUpstreamStub{responses: []*http.Response{{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
				Body:       io.NopCloser(strings.NewReader("data: {}\n\n" + geminiResponsesToolCallSSE)),
			}}}
			service := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
			account := &Account{ID: 8, Platform: PlatformGemini, Type: AccountTypeAPIKey, Credentials: map[string]any{
				"api_key": "fixture-key", "base_url": "https://provider.example/v1",
			}}
			c, recorder := newAntigravityCompatContext(http.MethodPost, "/v1/"+entry, requestBody)
			var result *ForwardResult
			var err error
			switch entry {
			case "messages":
				result, err = service.Forward(context.Background(), c, account, requestBody)
			case "chat":
				result, err = service.ForwardAsChatCompletions(context.Background(), c, account, requestBody)
			case "responses":
				result, err = service.ForwardAsResponses(context.Background(), c, account, requestBody)
			}
			require.NoError(t, err, recorder.Body.String())
			require.NotNil(t, result)
			require.Contains(t, recorder.Body.String(), "edit")
			require.Empty(t, GetOpsStreamErrors(c))
		})
	}
}

func TestGeminiEmptyCompatibilityStreamsFailOverBeforeWriting(t *testing.T) {
	for _, entry := range []string{"messages", "chat", "responses"} {
		t.Run(entry, func(t *testing.T) {
			requestBody := []byte(`{"model":"gemini-4-neon","max_tokens":32,"stream":true,"input":"hello","messages":[{"role":"user","content":"hello"}]}`)
			if entry == "responses" {
				requestBody = []byte(`{"model":"gemini-4-neon","stream":true,"input":"hello"}`)
			}
			upstream := &queuedHTTPUpstreamStub{responses: []*http.Response{{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
				Body:       io.NopCloser(strings.NewReader("data: {}\n\ndata: {\"candidates\":[{\"content\":{},\"finishReason\":\"STOP\"}]}\n\n")),
			}}}
			service := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
			account := &Account{ID: 9, Platform: PlatformGemini, Type: AccountTypeAPIKey, Credentials: map[string]any{
				"api_key": "fixture-key", "base_url": "https://provider.example/v1",
			}}
			c, recorder := newAntigravityCompatContext(http.MethodPost, "/v1/"+entry, requestBody)
			var err error
			switch entry {
			case "messages":
				_, err = service.Forward(context.Background(), c, account, requestBody)
			case "chat":
				_, err = service.ForwardAsChatCompletions(context.Background(), c, account, requestBody)
			case "responses":
				_, err = service.ForwardAsResponses(context.Background(), c, account, requestBody)
			}
			var failover *UpstreamFailoverError
			require.ErrorAs(t, err, &failover)
			require.Equal(t, http.StatusBadGateway, failover.StatusCode)
			require.Zero(t, recorder.Body.Len())
		})
	}
}

func TestGeminiParallelCallsAndIntegerPrecision(t *testing.T) {
	for _, entry := range []string{"messages", "chat", "responses"} {
		for _, providerIDs := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/providerIDs=%t", entry, providerIDs), func(t *testing.T) {
				parts := []any{}
				for i := 0; i < 2; i++ {
					fc := map[string]any{"name": "edit", "args": map[string]any{"serial": json.Number("9007199254740993"), "slot": i}}
					if providerIDs {
						fc["id"] = fmt.Sprintf("call_edit_%d", i)
					}
					parts = append(parts, map[string]any{"functionCall": fc, "thoughtSignature": fmt.Sprintf("signature-%d", i)})
				}
				raw, err := json.Marshal(map[string]any{"modelVersion": "provider-model", "candidates": []any{map[string]any{"content": map[string]any{"role": "model", "parts": parts}, "finishReason": "STOP"}}})
				require.NoError(t, err)
				svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: &queuedHTTPUpstreamStub{responses: []*http.Response{geminiTestReply("text/event-stream", "data: "+string(raw)+"\n\n")}}}
				body := []byte(`{"model":"gemini-2.5-flash","stream":true,"max_tokens":32,"input":"edit","messages":[{"role":"user","content":"edit"}],"tools":[{"type":"function","name":"edit","parameters":{"type":"object"}}]}`)
				c, rec := newAntigravityCompatContext(http.MethodPost, "/v1/"+entry, body)
				var result *ForwardResult
				switch entry {
				case "messages":
					result, err = svc.Forward(context.Background(), c, geminiPolicyFixtureAccount(), body)
				case "chat":
					result, err = svc.ForwardAsChatCompletions(context.Background(), c, geminiPolicyFixtureAccount(), body)
				case "responses":
					result, err = svc.ForwardAsResponses(context.Background(), c, geminiPolicyFixtureAccount(), body)
				}
				require.NoError(t, err, rec.Body.String())
				require.Equal(t, "provider-model", result.UpstreamResponseModel)
				var calls []gjson.Result
				for _, line := range strings.Split(rec.Body.String(), "\n") {
					if !strings.HasPrefix(line, "data: ") {
						continue
					}
					frame := gjson.Parse(strings.TrimPrefix(line, "data: "))
					if entry == "messages" && frame.Get("type").String() == "content_block_start" {
						calls = append(calls, frame.Get("content_block"))
					}
					if entry == "responses" && frame.Get("type").String() == "response.output_item.done" {
						calls = append(calls, frame.Get("item"))
					}
					if entry == "chat" {
						for _, call := range frame.Get("choices.0.delta.tool_calls").Array() {
							if call.Get("id").String() != "" {
								calls = append(calls, call)
							}
						}
					}
				}
				require.Len(t, calls, 2, rec.Body.String())
				idPath := "id"
				if entry == "responses" {
					idPath = "call_id"
				}
				require.NotEqual(t, calls[0].Get(idPath).String(), calls[1].Get(idPath).String())
				if providerIDs {
					require.Equal(t, "call_edit_0", calls[0].Get(idPath).String())
				}
				require.Contains(t, rec.Body.String(), "9007199254740993")
				require.NotContains(t, rec.Body.String(), "9007199254740992")
			})
		}
	}
}

func TestGeminiToolSchemaPreservesConstraintsAndCustomTools(t *testing.T) {
	schema := `{"type":"object","$defs":{"value":{"type":"integer","enum":[1,9007199254740993]}},"properties":{"value":{"$ref":"#/$defs/value"}},"additionalProperties":false}`
	body := []byte(`{"model":"gemini-2.5-flash","messages":[{"role":"user","content":"hi"}],"tools":[{"type":"web_search_20250305","name":"web_search"},{"type":"custom","name":"edit","input_schema":` + schema + `}]}`)
	wire, err := buildGeminiAPIKeyCompatRequest(body, "gemini-2.5-flash", apicompat.ConversionOptions{})
	require.NoError(t, err)
	require.Equal(t, "edit", gjson.GetBytes(wire, "tools.0.functionDeclarations.0.name").String())
	require.JSONEq(t, schema, gjson.GetBytes(wire, "tools.0.functionDeclarations.0.parametersJsonSchema").Raw)
	require.False(t, gjson.GetBytes(wire, "tools.0.functionDeclarations.0.parameters").Exists())
	require.True(t, gjson.GetBytes(wire, "tools.1.googleSearch").Exists())
	_, err = buildGeminiAPIKeyCompatRequest([]byte(`{"messages":[],"tools":[{"type":"custom"}]}`), "gemini-2.5-flash", apicompat.ConversionOptions{})
	require.Error(t, err)
}

func TestGeminiSSEAggregationRetainsCandidatesToolsAndFinalMetadata(t *testing.T) {
	frames := []string{
		`{"candidates":[{"index":1,"content":{"role":"model","parts":[{"text":"think","thought":true}]}},{"index":0,"content":{"parts":[{"text":"answer"}]}}]}`,
		`{"candidates":[{"index":1,"content":{"parts":[{"functionCall":{"id":"edit-1","name":"edit","args":{"n":9007199254740993}},"thoughtSignature":"sig"}]}},{"index":0,"content":{"parts":[{"text":" continued"}]}}]}`,
		`{"candidates":[{"index":1,"finishReason":"MAX_TOKENS"},{"index":0,"finishReason":"STOP"}]}`,
		`{"modelVersion":"model-version","usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":3}}`,
	}
	var data strings.Builder
	for _, frame := range frames {
		data.WriteString("data: " + frame + "\n\n")
	}
	collected, usage, _, err := collectGeminiSSEObserved(strings.NewReader(data.String()), false, nil)
	require.NoError(t, err)
	raw, err := json.Marshal(collected)
	require.NoError(t, err)
	require.Equal(t, "MAX_TOKENS", gjson.GetBytes(raw, "candidates.1.finishReason").String())
	require.Equal(t, "sig", gjson.GetBytes(raw, "candidates.1.content.parts.1.thoughtSignature").String())
	require.Equal(t, "9007199254740993", gjson.GetBytes(raw, "candidates.1.content.parts.1.functionCall.args.n").Raw)
	require.Equal(t, "answer continued", gjson.GetBytes(raw, "candidates.0.content.parts.0.text").String())
	require.Equal(t, "model-version", gjson.GetBytes(raw, "modelVersion").String())
	require.Equal(t, 7, usage.InputTokens)
}

func geminiTestReply(contentType, body string) *http.Response {
	return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {contentType}}, Body: io.NopCloser(strings.NewReader(body))}
}

func TestGeminiToolSignatureCacheRestoresReplayAndIsolatesInputs(t *testing.T) {
	for _, stream := range []bool{false, true} {
		t.Run(fmt.Sprintf("stream=%t", stream), func(t *testing.T) {
			cache := &reasoningRecordingCache{}
			cfg := &config.Config{}
			cfg.JWT.Secret = "fixture-secret"
			account := geminiPolicyFixtureAccount()
			payload := strings.TrimSpace(strings.TrimPrefix(geminiResponsesToolCallSSE, "data: "))
			ct := "application/json"
			if stream {
				payload, ct = geminiResponsesToolCallSSE, "text/event-stream"
			}
			up := &queuedHTTPUpstreamStub{responses: []*http.Response{geminiTestReply(ct, payload)}}
			svc := &GeminiMessagesCompatService{cfg: cfg, cache: cache, httpUpstream: up}
			body := []byte(fmt.Sprintf(`{"model":"gemini-4-neon","stream":%t,"input":"edit","tools":[{"type":"function","name":"edit","parameters":{"type":"object"}}]}`, stream))
			c, rec := newAntigravityCompatContext(http.MethodPost, "/v1/responses", body)
			c.Set("api_key", &APIKey{ID: 10})
			_, err := svc.ForwardAsResponses(context.Background(), c, account, body)
			require.NoError(t, err, rec.Body.String())
			require.Len(t, cache.sets, 1)
			for _, tc := range []struct {
				name               string
				keyID              int64
				accountID          int64
				model, value, want string
			}{
				{"matching", 10, 1, "gemini-4-neon", "updated", "fixture-signature"},
				{"tenant", 11, 1, "gemini-4-neon", "updated", ""},
				{"account", 10, 2, "gemini-4-neon", "updated", ""},
				{"model", 10, 1, "gemini-2.5-flash", "updated", ""},
				{"arguments", 10, 1, "gemini-4-neon", "different", ""},
			} {
				t.Run(tc.name, func(t *testing.T) {
					replay := []byte(fmt.Sprintf(`{"messages":[{"role":"assistant","content":[{"type":"tool_use","id":"call_edit_1","name":"edit","input":{"value":%q}}]}]}`, tc.value))
					c, _ := newAntigravityCompatContext(http.MethodPost, "/v1/messages", replay)
					c.Set("api_key", &APIKey{ID: tc.keyID})
					copy := *account
					copy.ID = tc.accountID
					restored := svc.restoreToolSignatures(context.Background(), c, &copy, tc.model, replay)
					require.Equal(t, tc.want, gjson.GetBytes(restored, "messages.0.content.0.signature").String())
				})
			}
			replay := []byte(`{"messages":[{"role":"assistant","content":[{"type":"tool_use","id":"call_edit_1","name":"edit","input":{"value":"updated"},"signature":"explicit"}]}]}`)
			require.Equal(t, string(replay), string(svc.restoreToolSignatures(context.Background(), c, account, "gemini-4-neon", replay)))
		})
	}
}

func TestGeminiProtocolAcceptsArrayFallback(t *testing.T) {
	require.NoError(t, validateGeminiResponseProtocol([]byte(geminiFallbackArray)))
	for _, frame := range gjson.Parse(geminiFallbackArray).Array() {
		require.NoError(t, validateGeminiResponseProtocol([]byte(frame.Raw)), frame.Raw)
	}
}

func TestGeminiProtocolErrorEnvelopes(t *testing.T) {
	require.NoError(t, validateGeminiResponseProtocol([]byte(`{"error":{"code":503,"message":"busy","status":"UNAVAILABLE"}}`)))
	require.NoError(t, validateGeminiResponseProtocol([]byte(`{"error":{"message":"busy"}}`)))
	for _, raw := range []string{
		`{"error":{"message":"busy","type":"server_error","code":null,"param":null}}`,
		`{"error":{"message":"bad model","code":"model_not_found"}}`,
		`{"error":{}}`,
		`{"response":{"candidates":[]}} trailing`,
	} {
		require.Error(t, validateGeminiResponseProtocol([]byte(raw)))
	}
}

func TestGeminiToolSchemaPreservesReservedPropertyNames(t *testing.T) {
	body := []byte(`{"messages":[],"tools":[{"name":"edit","input_schema":{"type":"object","properties":{"$ref":{"type":"string"},"options":{"type":"object","properties":{"minLength":{"type":"integer"}}}},"required":["$ref","options"]}}]}`)
	wire, err := buildGeminiAPIKeyCompatRequest(body, "gemini-4-neon", apicompat.ConversionOptions{})
	require.NoError(t, err)
	properties := gjson.GetBytes(wire, "tools.0.functionDeclarations.0.parameters.properties")
	require.Equal(t, "STRING", properties.Get("$ref.type").String())
	require.Equal(t, "INTEGER", properties.Get("options.properties.minLength.type").String())
}

func TestGeminiResponsesProtocolAdminWrites(t *testing.T) {
	ctx := context.Background()
	account := geminiPolicyFixtureAccount()
	account.Credentials["base_url"] = "https://relay.example/v1"
	account.Credentials["gemini_responses_protocol"] = "anthropic"
	repo := &upstreamBillingProbeAccountRepo{accounts: map[int64]*Account{account.ID: account}}
	svc := &adminServiceImpl{accountRepo: repo}
	badCredentials := map[string]any{"base_url": "https://generativelanguage.googleapis.com", "gemini_responses_protocol": "anthropic"}
	_, err := svc.CreateAccount(ctx, &CreateAccountInput{Platform: PlatformGemini, Type: AccountTypeAPIKey, Credentials: badCredentials, SkipDefaultGroupBind: true})
	require.ErrorContains(t, err, "INVALID_GEMINI_RESPONSES_PROTOCOL")
	_, err = svc.UpdateAccount(ctx, account.ID, &UpdateAccountInput{Credentials: badCredentials})
	require.ErrorContains(t, err, "INVALID_GEMINI_RESPONSES_PROTOCOL")
	_, err = svc.BulkUpdateAccounts(ctx, &BulkUpdateAccountsInput{AccountIDs: []int64{account.ID}, Credentials: map[string]any{"base_url": "http://relay.example"}})
	require.ErrorContains(t, err, "INVALID_GEMINI_RESPONSES_PROTOCOL")
	require.Empty(t, repo.bulkUpdates)
	require.True(t, repo.accounts[account.ID].GeminiResponsesUsesAnthropic())
}

func TestGeminiNeonDocumentedCapabilities(t *testing.T) {
	body := []byte(`{"messages":[],"output_config":{"effort":"xhigh","format":{"type":"json_schema","schema":{"type":"object"}}}}`)
	wire, err := buildGeminiAPIKeyCompatRequest(body, "gemini-4-neon", apicompat.ConversionOptions{})
	require.NoError(t, err)
	require.Equal(t, "xhigh", gjson.GetBytes(wire, "generationConfig.thinkingConfig.thinkingLevel").String())
	require.Equal(t, "object", gjson.GetBytes(wire, "generationConfig.responseJsonSchema.type").String())
	require.True(t, geminiCompatCapabilities("gemini-4-neon").ToolResponseMedia)
}

func TestGeminiResponsesCustomToolRoundTrip(t *testing.T) {
	for _, stream := range []bool{false, true} {
		t.Run(fmt.Sprintf("stream=%t", stream), func(t *testing.T) {
			part := `{"candidates":[{"content":{"parts":[{"functionCall":{"id":"patch1","name":"apply_patch","args":{"input":"*** Begin Patch\n*** End Patch"}},"thoughtSignature":"sig"}]},"finishReason":"STOP"}]}`
			ct := "application/json"
			if stream {
				part, ct = "data: "+part+"\n\n", "text/event-stream"
			}
			up := &queuedHTTPUpstreamStub{responses: []*http.Response{geminiTestReply(ct, part)}}
			svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: up}
			body := []byte(fmt.Sprintf(`{"model":"gemini-4-neon","stream":%t,"input":"patch","tools":[{"type":"custom","name":"apply_patch","format":{"type":"text"}}]}`, stream))
			c, rec := newAntigravityCompatContext(http.MethodPost, "/v1/responses", body)
			_, err := svc.ForwardAsResponses(c.Request.Context(), c, geminiPolicyFixtureAccount(), body)
			require.NoError(t, err, rec.Body.String())
			require.Equal(t, "apply_patch", gjson.GetBytes(up.requestBodies[0], "tools.0.functionDeclarations.0.name").String())
			var item gjson.Result
			if stream {
				for _, line := range strings.Split(rec.Body.String(), "\n") {
					frame := gjson.Parse(strings.TrimPrefix(line, "data: "))
					if frame.Get("type").String() == "response.output_item.done" {
						item = frame.Get("item")
					}
				}
			} else {
				item = gjson.Get(rec.Body.String(), "output.0")
			}
			require.Equal(t, "custom_tool_call", item.Get("type").String())
			require.Equal(t, "patch1", item.Get("call_id").String())
			require.Equal(t, "*** Begin Patch\n*** End Patch", item.Get("input").String())
			require.Equal(t, "sig", item.Get("thought_signature").String())
		})
	}
}
