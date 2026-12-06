//go:build unit

package service

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const claudeToolTurnWithRedactedThinking = `{"model":"claude-sonnet-4-6","max_tokens":2048,"thinking":{"type":"enabled","budget_tokens":1024},
	"tools":[{"name":"lookup","input_schema":{"type":"object"}}],
	"messages":[{"role":"user","content":"Look it up."},
	{"role":"assistant","content":[{"type":"redacted_thinking","data":"b3BhcXVl"},
	{"type":"tool_use","id":"tool_1","name":"lookup","input":{}}]},
	{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool_1","content":"Found."}]}]}`

func TestFilterThinkingBlocks_RedactedRequiresData(t *testing.T) {
	for _, model := range []string{"claude-sonnet-4-6", "claude-sonnet-5-5"} {
		t.Run(model, func(t *testing.T) {
			body := []byte(claudeToolTurnWithRedactedThinking)
			require.Equal(t, body, FilterThinkingBlocks(body, model))
			for _, invalid := range []string{`"signature":"signed"`, `"data":"","signature":"signed"`, `"data":123`} {
				body := []byte(strings.Replace(claudeToolTurnWithRedactedThinking, `"data":"b3BhcXVl"`, invalid, 1))
				wire := FilterThinkingBlocks(body, model)
				blocks := gjson.GetBytes(wire, "messages.1.content").Array()
				require.Len(t, blocks, 1)
				require.Equal(t, "tool_use", blocks[0].Get("type").String())
			}
		})
	}
}

func TestClaudeSignatureRectifierExclusions(t *testing.T) {
	cfg := &config.Config{}
	settings := NewSettingService(&gatewayTTLSettingRepo{data: map[string]string{
		SettingKeyRectifierSettings: `{"enabled":true,"thinking_signature_enabled":true,"apikey_signature_enabled":true,"apikey_signature_patterns":["signature","history rejected"]}`,
	}}, cfg)
	svc := &GatewayService{settingService: settings}
	for _, tc := range []struct {
		name, body      string
		builtin, custom bool
	}{
		{"request", `{"message":"Request signature expired"}`, false, false},
		{"mismatch", `{"detail":"Signature does not match"}`, false, false},
		{"aws code", `{"error":{"code":"SignatureDoesNotMatch","message":"Invalid signature"}}`, false, false},
		{"aws header", `{"message":"X-Amz-Date missing in signature"}`, false, false},
		{"aws exception", `{"message":"InvalidSignatureException"}`, false, false},
		{"auth type", `{"error":{"type":"authentication_error","message":"Invalid signature"}}`, false, false},
		{"api key", `{"message":"Invalid API key signature"}`, false, false},
		{"token", `{"message":"Bearer token signature is invalid"}`, false, false},
		{"aws qualified code", `{"__type":"example#InvalidSignatureException","message":"Invalid signature"}`, false, false},
		{"wrapped auth", `{"error":{"message":"{\"error\":{\"type\":\"authentication_error\",\"message\":\"Invalid signature\"}}"}}`, false, false},
		{"plaintext", "SignatureDoesNotMatch", false, false},
		{"explicit thinking mismatch", `{"error":{"message":"thinking.signature does not match the block"}}`, true, false},
		{"unrelated metadata", `{"message":"Invalid signature in thinking block","headers":{"x-amz-request-id":"example"}}`, true, false},
		{"thinking with request metadata", `{"error":{"message":"Invalid signature in thinking block (x-amz-request-id: example)"}}`, true, false},
		{"custom only", `{"message":"history rejected"}`, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, typ := range []string{AccountTypeAPIKey, AccountTypeOAuth} {
				account := &Account{Type: typ}
				want := tc.builtin || (typ == AccountTypeAPIKey && tc.custom)
				require.Equal(t, want, svc.shouldRectifySignatureError(t.Context(), account, []byte(tc.body), "claude-sonnet-4-6"), typ)
				require.Equal(t, want, svc.isSignatureErrorPattern(t.Context(), account, []byte(tc.body)), typ)
			}
		})
	}
}

func TestClaudeSignatureRectifierDispatch(t *testing.T) {
	const thinkingError = "{\"error\":{\"type\":\"invalid_request_error\",\"message\":\"Invalid `signature` in `thinking` block\"}}"
	const requestError = `{"error":{"type":"invalid_request_error","message":"SigV4 signature expired for tool_use"}}`
	const authError = `{"error":{"type":"authentication_error","message":"Invalid signature"}}`
	for _, endpoint := range []string{"/v1/messages", "/v1/messages/count_tokens"} {
		for _, patterns := range []string{`[]`, `["signature"]`} {
			for _, tc := range []struct {
				name   string
				errors []string
			}{
				{"request signature", []string{requestError}},
				{"authentication", []string{authError}},
				{"thinking", []string{thinkingError}},
				{"authentication after retry", []string{thinkingError, requestError}},
			} {
				countTokens := strings.HasSuffix(endpoint, "count_tokens")
				if countTokens && len(tc.errors) > 1 {
					continue // Only Messages has a second stage.
				}
				t.Run(endpoint+"/"+patterns+"/"+tc.name, func(t *testing.T) {
					cfg := &config.Config{}
					settings := NewSettingService(&gatewayTTLSettingRepo{data: map[string]string{
						SettingKeyRectifierSettings: `{"enabled":true,"apikey_signature_enabled":true,"apikey_signature_patterns":` + patterns + `}`,
					}}, cfg)
					upstream := &queuedHTTPUpstreamStub{}
					for _, failure := range tc.errors {
						upstream.responses = append(upstream.responses, newJSONResponse(http.StatusBadRequest, failure))
					}
					success := `{"id":"msg_test","type":"message","role":"assistant","content":[{"type":"text","text":"ok"}],"usage":{"input_tokens":1,"output_tokens":1}}`
					if countTokens {
						success = `{"input_tokens":1}`
					}
					upstream.responses = append(upstream.responses, newJSONResponse(http.StatusOK, success))
					svc := &GatewayService{cfg: cfg, httpUpstream: upstream, settingService: settings, rateLimitService: &RateLimitService{}, deferredService: &DeferredService{}}
					account := &Account{Type: AccountTypeAPIKey, Platform: PlatformAnthropic, Credentials: map[string]any{"api_key": "test-key"}}
					rec := httptest.NewRecorder()
					c, _ := gin.CreateTestContext(rec)
					c.Request = httptest.NewRequest(http.MethodPost, endpoint, nil)
					parsed, err := ParseGatewayRequest(NewRequestBodyRef([]byte(claudeToolTurnWithRedactedThinking)), PlatformAnthropic)
					require.NoError(t, err)
					if countTokens {
						err = svc.ForwardCountTokens(t.Context(), c, account, parsed)
					} else {
						_, err = svc.Forward(t.Context(), c, account, parsed)
					}

					wantCalls := 1
					if tc.errors[0] == thinkingError {
						wantCalls = 2
					}
					require.Equal(t, wantCalls, upstream.callCount)
					wire := upstream.requestBodies[0]
					require.JSONEq(t, gjson.Get(claudeToolTurnWithRedactedThinking, "messages").Raw, gjson.GetBytes(wire, "messages").Raw)
					if wantCalls == 2 {
						retry := upstream.requestBodies[1]
						require.False(t, gjson.GetBytes(retry, "thinking").Exists())
						require.Equal(t, "tool_use", gjson.GetBytes(retry, "messages.1.content.0.type").String())
					}
					last := tc.errors[len(tc.errors)-1]
					if last == thinkingError {
						require.NoError(t, err)
						require.Equal(t, http.StatusOK, rec.Code)
						return
					}
					wantMessage := `{"reason":"unknown_template","len":17}`
					if last == requestError {
						wantMessage = `{"reason":"matched","template":"request_signature","len":36,"sentence":"Request signature does not match."}`
					}
					require.EqualError(t, err, "upstream error: 400 message="+wantMessage)
					require.Equal(t, gjson.Get(last, "error.message").String(), rawUpstreamErrorMessage(err))
					require.Equal(t, http.StatusBadRequest, rec.Code)
					if countTokens {
						require.Equal(t, "Upstream request failed", gjson.GetBytes(rec.Body.Bytes(), "error.message").String())
					} else {
						require.Equal(t, last, rec.Body.String())
					}
				})
			}
		}
	}
}

func TestGeminiMessagesClaudeThinkingRetry(t *testing.T) {
	upstream := &queuedHTTPUpstreamStub{responses: []*http.Response{
		newJSONResponse(http.StatusBadRequest, `{"error":{"message":"Invalid thought_signature in function call"}}`),
		newJSONResponse(http.StatusOK, `{"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}`),
	}}
	account := &Account{Type: AccountTypeAPIKey, Credentials: map[string]any{
		"api_key": "test-key", "model_mapping": map[string]any{"claude-sonnet-4-6": "gemini-2.5-flash"},
	}}
	svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
	_, err := svc.Forward(t.Context(), c, account, []byte(claudeToolTurnWithRedactedThinking))
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, rec.Code)
	require.Len(t, upstream.requestBodies, 2)
	first, retry := upstream.requestBodies[0], upstream.requestBodies[1]
	require.Equal(t, int64(1024), gjson.GetBytes(first, "generationConfig.thinkingConfig.thinkingBudget").Int())
	require.False(t, gjson.GetBytes(retry, "generationConfig.thinkingConfig").Exists())
	require.Equal(t, "lookup", gjson.GetBytes(retry, "contents.1.parts.0.functionCall.name").String())
}
