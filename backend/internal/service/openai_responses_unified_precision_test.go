//go:build unit

package service

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedPrecisionSchemaPatterns(t *testing.T) {
	for _, tc := range []struct {
		name, raw string
		remove    bool
	}{
		{"class", `"^[(?=]+$"`, false},
		{"negated class", `"^[^(?<!]+$"`, false},
		{"escaped closing bracket", `"[\\](?=]"`, false},
		{"literal opening group", `"\\(?=x"`, false},
		{"three backslashes", `"\\\\\\(?!x"`, false},
		{"unicode escaped literal", `"\u005c\u0028?=x"`, false},
		{"ordinary group", `"(?:a|b)"`, false},
		{"named group", `"(?<field>x)"`, false},
		{"lookahead", `"(?=x)"`, true},
		{"negative lookahead", `"(?!x)"`, true},
		{"lookbehind", `"(?<=x)"`, true},
		{"negative lookbehind", `"(?<!x)"`, true},
		{"after class", `"[(?=](?=x)"`, true},
		{"after escaped bracket", `"\\[(?=x)"`, true},
		{"two backslashes", `"\\\\(?=x)"`, true},
		{"unicode encoded operator", `"\u0028\u003f\u003dx)"`, true},
		{"json escaped slash", `"a\/(?=x)"`, true},
		{"surrogate pair", `"\ud83d\ude80(?=x)"`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := []byte(`{"tools":[{"type":"function","name":"lookup","strict":true,"parameters":{"pattern":` + tc.raw + `,"default":{"pattern":"(?=keep)","n":9007199254740993}}}]}`)
			got, changed, err := sanitizeOpenAIResponsesToolSchemaPatterns(body)
			require.NoError(t, err)
			assert.Equal(t, tc.remove, changed)
			if !tc.remove {
				assert.Equal(t, string(body), string(got))
			} else {
				assert.False(t, gjson.GetBytes(got, "tools.0.parameters.pattern").Exists())
			}
			assert.Equal(t, `{"pattern":"(?=keep)","n":9007199254740993}`, gjson.GetBytes(got, "tools.0.parameters.default").Raw)
			assert.Equal(t, "true", gjson.GetBytes(got, "tools.0.strict").Raw)
		})
	}
}

func TestUnifiedPrecisionNamespaceForward(t *testing.T) {
	body := []byte(`{"model":"gpt-5.5","stream":true,"instructions":"fixture","tools":[{"type":"namespace","name":"catalog","tools":[{"type":"function","name":"lookup","parameters":{"type":"object","properties":{"serial":{"const":9007199254740993}}}}]}],"metadata":{"n":-9007199254740993},"input":"hello"}`)
	flattened, err := flattenOpenAIResponsesNamespaces(nil, body)
	require.NoError(t, err)
	assert.Equal(t, "-9007199254740993", gjson.GetBytes(flattened, "metadata.n").Raw)
	const event = `{"type":"response.completed","response":{"id":"resp_fixed","status":"completed","metadata":{"n":1.00000000000000001e+27},"output":[{"type":"function_call","id":"fc_1","call_id":"call_1","name":"catalog__lookup","arguments":"{}"}],"usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}}}`
	upstream := &httpUpstreamRecorder{resp: newOpenAIRejectedFieldTestResponse(http.StatusOK, "data: "+event+"\n\ndata: [DONE]\n\n")}
	upstream.resp.Header.Set("Content-Type", "text/event-stream")
	account := newOpenAIOAuthNamespaceTestAccount()
	account.Extra = map[string]any{"openai_passthrough": true, "openai_responses_flatten_namespaces": true}
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	c.Request.Header.Set("User-Agent", "codex_cli_rs/0.144.1")
	_, err = newOpenAIRejectedFieldTestService(upstream).Forward(c.Request.Context(), c, account, body)
	require.NoError(t, err)
	require.Len(t, upstream.bodies, 1)
	got := upstream.lastBody
	assert.Equal(t, "catalog__lookup", gjson.GetBytes(got, "tools.0.name").String())
	assert.Equal(t, "9007199254740993", gjson.GetBytes(got, "tools.0.parameters.properties.serial.const").Raw)
	assert.False(t, gjson.GetBytes(got, "metadata").Exists(), "OAuth omits request metadata after flattening")
	assert.Contains(t, rec.Body.String(), `"namespace":"catalog"`)
	assert.Contains(t, rec.Body.String(), `"n":1.00000000000000001e+27`)
}

func TestUnifiedPrecisionAnthropicHTTP(t *testing.T) {
	body := []byte(`{"model":"claude-sonnet-4-5","tools":[{"type":"namespace","name":"codex_app","tools":[{"type":"function","name":"read_thread","parameters":{"type":"object","properties":{"thread_id":{"enum":[9007199254740992,9007199254740993],"default":0.10000000000000001}}}}]}],"input":"hello"}`)
	var requests [][]byte
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPost, r.Method)
		assert.Equal(t, "/v1/messages", r.URL.Path)
		raw, err := io.ReadAll(r.Body)
		assert.NoError(t, err)
		requests = append(requests, raw)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, namespaceToolAnthropicStream())
	}))
	t.Cleanup(server.Close)
	svc := &GatewayService{cfg: upstreamBalanceTestConfig(), httpUpstream: newUpstreamBalanceTestHTTP(server)}
	account := &Account{ID: 1, Platform: PlatformAnthropic, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "fixture-key", "base_url": server.URL}}
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	_, err := svc.ForwardAsResponses(c.Request.Context(), c, account, body, nil)
	server.Close() // Wait for all handlers before inspecting requests.
	require.NoError(t, err)
	require.Len(t, requests, 1)
	assert.Equal(t, "codex_app__read_thread", gjson.GetBytes(requests[0], "tools.0.name").String())
	prop := gjson.GetBytes(requests[0], "tools.0.input_schema.properties.thread_id")
	assert.Equal(t, "9007199254740992", prop.Get("enum.0").Raw)
	assert.Equal(t, "9007199254740993", prop.Get("enum.1").Raw)
	assert.Equal(t, "0.10000000000000001", prop.Get("default").Raw)
	assert.Equal(t, "read_thread", gjson.GetBytes(rec.Body.Bytes(), "output.0.name").String())
	assert.Equal(t, "codex_app", gjson.GetBytes(rec.Body.Bytes(), "output.0.namespace").String())
}
