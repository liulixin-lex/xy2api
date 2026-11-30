//go:build unit

package service

import (
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedAnthropicFinalWireDeclarations(t *testing.T) {
	for _, stream := range []bool{false, true} {
		for _, declared := range []bool{false, true} {
			for _, name := range []string{"lookup", "other"} {
				t.Run(fmt.Sprintf("stream=%t/declared=%t/%s", stream, declared, name), func(t *testing.T) {
					tools := ""
					if declared {
						tools = `,"tools":[{"type":"function","name":"lookup","parameters":{"type":"object"}}]`
					}
					body := fmt.Sprintf(`{"model":"k3","input":"hi","stream":%t%s}`, stream, tools)
					c, rec := compatStreamContext("/v1/responses", body)
					payloads := []string{
						`{"type":"message_start","message":{"id":"msg_decl","role":"assistant","model":"k3","content":[],"usage":{"input_tokens":11}}}`,
						fmt.Sprintf(`{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call_decl","name":%q,"input":{}}}`, name),
						`{"type":"content_block_stop","index":0}`,
						`{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":7}}`,
						`{"type":"message_stop"}`,
					}
					var wire strings.Builder
					for _, p := range payloads {
						fmt.Fprintf(&wire, "event: %s\ndata: %s\n\n", gjson.Get(p, "type").Str, p)
					}
					upstream := &httpUpstreamRecorder{resp: &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(strings.NewReader(wire.String()))}}
					svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), httpUpstream: upstream}
					result, err := svc.forwardResponsesViaNativeAnthropic(c.Request.Context(), c, nativeAnthropicTestAccount(), []byte(body), "")
					require.Len(t, upstream.requests, 1)
					if declared {
						require.Equal(t, "lookup", gjson.GetBytes(upstream.lastBody, "tools.0.name").Str)
					}
					if declared && name == "lookup" {
						require.NoError(t, err, rec.Body.String())
						require.Contains(t, rec.Body.String(), "function_call")
					} else {
						require.Error(t, err)
						require.NotContains(t, rec.Body.String(), "function_call_arguments")
						require.NotContains(t, rec.Body.String(), "response.output_item.done")
						require.NotContains(t, rec.Body.String(), "response.completed")
					}
					require.NotNil(t, result)
					require.Equal(t, 11, result.Usage.InputTokens)
					require.Equal(t, 7, result.Usage.OutputTokens)
				})
			}
		}
	}
}
