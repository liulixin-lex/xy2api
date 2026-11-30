//go:build unit

package service

import (
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedToolDeliveryAtService(t *testing.T) {
	for _, stream := range []bool{false, true} {
		for _, valid := range []bool{false, true} {
			name := "unapproved"
			if valid {
				name = "exec"
			}
			body := `{"model":"gpt-5.4","tools":[{"type":"custom","name":"exec"}],"input":"run"}`
			wire := `{"id":"chat_1","choices":[{"index":0,"message":{"role":"assistant","tool_calls":[{"id":"call_1","type":"function","function":{"name":"` + name + `","arguments":"{\"input\":\"\"}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":4}}`
			contentType := "application/json"
			if stream {
				body = strings.TrimSuffix(body, "}") + `,"stream":true}`
				wire = `data: {"id":"chat_1","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"` + name + `","arguments":"{\"input\":\"\"}"}}]}}]}` + "\n\n" + `data: {"id":"chat_1","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":4}}` + "\n\ndata: [DONE]\n\n"
				contentType = "text/event-stream"
			}
			c, rec := compatStreamContext("/v1/responses", body)
			upstream := &httpUpstreamRecorder{resp: &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {contentType}}, Body: io.NopCloser(strings.NewReader(wire))}}
			svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), httpUpstream: upstream}
			out, err := svc.forwardResponsesViaRawChatCompletions(c.Request.Context(), c, rawChatCompletionsTestAccount(), []byte(body))
			require.Len(t, upstream.requests, 1)
			if valid {
				require.NoError(t, err, rec.Body.String())
				require.Contains(t, rec.Body.String(), `"input":""`)
				require.Contains(t, rec.Body.String(), `custom_tool_call`)
			} else {
				require.Error(t, err)
				require.NotContains(t, rec.Body.String(), `"name":"unapproved"`)
				require.NotContains(t, rec.Body.String(), `response.completed`)
			}
			require.NotNil(t, out)
			require.Equal(t, 10, out.Usage.InputTokens)
			require.Equal(t, 4, out.Usage.OutputTokens)
		}
	}
}

func TestUnifiedNativeChatMultipleChoices(t *testing.T) {
	body := `{"model":"gpt-5.4","n":2,"messages":[{"role":"user","content":"colors"}]}`
	c, rec := compatStreamContext("/v1/chat/completions", body)
	upstream := &httpUpstreamRecorder{resp: &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"id":"chat_1","choices":[{"index":0,"message":{"role":"assistant","content":"red"},"finish_reason":"stop"},{"index":1,"message":{"role":"assistant","content":"blue"},"finish_reason":"stop"}]}`))}}
	svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), httpUpstream: upstream}
	_, err := svc.ForwardAsChatCompletions(c.Request.Context(), c, rawChatCompletionsTestAccount(), []byte(body), "", "")
	require.NoError(t, err, rec.Body.String())
	require.Len(t, upstream.requests, 1)
	require.Equal(t, "2", gjson.GetBytes(upstream.lastBody, "n").Raw)
	require.Len(t, gjson.GetBytes(rec.Body.Bytes(), "choices").Array(), 2)
	require.Equal(t, "blue", gjson.GetBytes(rec.Body.Bytes(), "choices.1.message.content").String())
}

func TestUnifiedDisabledHostedToolsKeepTextFallback(t *testing.T) {
	for _, model := range []string{"fixture", "gpt-6.2"} {
		t.Run(model, func(t *testing.T) {
			body := `{"model":"` + model + `","input":"hi","tool_choice":"none","tools":[{"type":"shell"}]}`
			c, rec := compatStreamContext("/v1/responses", body)
			upstream := &httpUpstreamRecorder{resp: &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"id":"chat_1","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`))}}
			svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), httpUpstream: upstream}
			_, err := svc.forwardResponsesViaRawChatCompletions(c.Request.Context(), c, rawChatCompletionsTestAccount(), []byte(body))
			require.NoError(t, err, rec.Body.String())
			require.Len(t, upstream.requests, 1)
			require.Empty(t, gjson.GetBytes(upstream.lastBody, "tools").Array())
			require.Contains(t, rec.Body.String(), "ok")
		})
	}
}
