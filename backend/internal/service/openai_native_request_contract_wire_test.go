//go:build unit

package service

import (
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestUnifiedNativeRequestCannotDisappearInChat(t *testing.T) {
	for _, extra := range []string{
		`"previous_response_id":"resp_parent","input":"continue"`,
		`"background":true,"input":"continue"`,
		`"input":[{"type":"shell_call","call_id":"a","action":{"commands":["pwd"]}},{"type":"shell_call_output","call_id":"a","output":[]}]`,
		`"input":[{"type":"mcp_call","id":"a","name":"read","server_label":"docs","arguments":"{}","output":"read previously"}]`,
	} {
		body := `{"model":"gpt-5.4",` + extra + `}`
		c, rec := compatStreamContext("/v1/responses", body)
		upstream := &httpUpstreamRecorder{resp: &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"id":"chat_1","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`))}}
		svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), httpUpstream: upstream}
		_, err := svc.forwardResponsesViaRawChatCompletions(c.Request.Context(), c, rawChatCompletionsTestAccount(), []byte(body))
		require.Error(t, err, body)
		require.Equal(t, http.StatusBadRequest, rec.Code, body)
		require.Empty(t, upstream.requests, "native history must not be silently erased")
	}
}
