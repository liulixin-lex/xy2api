//go:build unit

package service

import (
	"fmt"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestUnifiedAnthropicProjectedSchemaWire(t *testing.T) {
	const schema = `{"oneOf":[{"type":"object","properties":{"a":{"const":9007199254740993}},"required":["a"],"additionalProperties":false},{"type":"object","properties":{"b":{"type":"string"}},"required":["b"],"additionalProperties":false}]}`
	for _, stream := range []bool{false, true} {
		for _, inline := range []bool{false, true} {
			for _, value := range []struct {
				args  string
				valid bool
			}{{`{"a":9007199254740993}`, true}, {`{"b":"ok"}`, true}, {`{"a":9007199254740992}`, false}, {`{"a":9007199254740993,"b":"both"}`, false}, {`{}`, false}} {
				t.Run(fmt.Sprintf("stream=%t/inline=%t/%s", stream, inline, value.args), func(t *testing.T) {
					body := fmt.Sprintf(`{"model":"k3","input":"choose","stream":%t,"tools":[{"type":"function","name":"choose","parameters":%s}]}`, stream, schema)
					c, rec := compatStreamContext("/v1/responses", body)
					startInput := `{}`
					if inline {
						startInput = value.args
					}
					payloads := []string{`{"type":"message_start","message":{"id":"msg_schema","role":"assistant","model":"k3","content":[],"usage":{"input_tokens":10}}}`, `{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call_schema","name":"choose","input":` + startInput + `}}`}
					if !inline {
						payloads = append(payloads, fmt.Sprintf(`{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":%q}}`, value.args))
					}
					payloads = append(payloads, `{"type":"content_block_stop","index":0}`, `{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":4}}`, `{"type":"message_stop"}`)
					var wire strings.Builder
					nl := string(rune(10))
					for _, payload := range payloads {
						wire.WriteString("event: " + gjson.Get(payload, "type").String() + nl + "data: " + payload + nl + nl)
					}
					upstream := &httpUpstreamRecorder{resp: &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(strings.NewReader(wire.String()))}}
					svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), httpUpstream: upstream}
					result, err := svc.forwardResponsesViaNativeAnthropic(c.Request.Context(), c, nativeAnthropicTestAccount(), []byte(body), "")
					require.Len(t, upstream.requests, 1)
					require.False(t, gjson.GetBytes(upstream.lastBody, "tools.0.input_schema.oneOf").Exists())
					require.Equal(t, "9007199254740993", gjson.GetBytes(upstream.lastBody, "tools.0.input_schema.properties.a.const").Raw)
					if value.valid {
						require.NoError(t, err, rec.Body.String())
						require.Contains(t, rec.Body.String(), `function_call`)
					} else {
						require.Error(t, err)
						require.NotContains(t, rec.Body.String(), "function_call_arguments.done")
						require.NotContains(t, rec.Body.String(), "function_call_arguments.delta")
						require.NotContains(t, rec.Body.String(), "response.output_item.done")
						require.NotContains(t, rec.Body.String(), "response.completed")
					}
					require.NotNil(t, result)
					require.Equal(t, 10, result.Usage.InputTokens)
					require.Equal(t, 4, result.Usage.OutputTokens)
				})
			}
		}
	}
}
