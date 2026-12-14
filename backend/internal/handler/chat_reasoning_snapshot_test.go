//go:build unit

package handler

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// The relay streams two reasoning summaries, the answer and a tool call, then
// repeats them in response.completed in a different form.
const chatSnapshotStream = `data: {"type":"response.created","response":{"id":"resp_1","model":"gpt-4.1","status":"in_progress","output":[]}}

data: {"type":"response.output_item.added","output_index":0,"item":{"id":"rs_1","type":"reasoning","summary":[]}}

data: {"type":"response.reasoning_summary_text.delta","item_id":"rs_1","output_index":0,"summary_index":0,"delta":"**Plan**"}

data: {"type":"response.reasoning_summary_text.delta","item_id":"rs_1","output_index":0,"summary_index":1,"delta":"**Check**"}

data: {"type":"response.output_item.added","output_index":1,"item":{"id":"msg_1","type":"message","role":"assistant","content":[]}}

data: {"type":"response.output_text.delta","item_id":"msg_1","output_index":1,"content_index":0,"delta":"the answer"}

data: {"type":"response.output_item.added","output_index":2,"item":{"id":"fc_1","type":"function_call","call_id":"call_1","name":"edit","arguments":""}}

data: {"type":"response.function_call_arguments.delta","item_id":"fc_1","output_index":2,"delta":"{\"path\":\"a<b\",\"n\":1}"}

data: {"type":"response.completed","response":{"id":"resp_1","model":"gpt-4.1","status":"completed","output":[{"id":"rs_1","type":"reasoning","summary":[{"type":"summary_text","text":"**Plan**\n\n**Check**"}]},{"id":"msg_1","type":"message","role":"assistant","content":[{"type":"output_text","text":"the answer"}]},{"id":"fc_1","type":"function_call","call_id":"call_1","name":"edit","arguments":"{\"n\": 1, \"path\": \"a\\u003cb\"}"}],"usage":{"input_tokens":3,"output_tokens":2,"total_tokens":5}}}

`

func TestChatCompletionsSurvivesRewrittenTerminalOutput(t *testing.T) {
	withHandlerResilience(t, nil)
	up := &conversionRetryUpstream{responses: []string{chatSnapshotStream}}
	h := newConversionRetryHandler(t, up, func(accounts []service.Account) {
		for i := range accounts {
			conversionAPIKey(&accounts[i])
		}
	})
	ctx := budgetCtx(t, resilience.KindText, 3131)
	c, rec := newOpenAIResponsesFailoverTestContext(t, ctx)
	body := `{"model":"gpt-4.1","stream":true,"stream_options":{"include_usage":true},"messages":[{"role":"user","content":"hello"}],"tools":[{"type":"function","function":{"name":"edit","parameters":{"type":"object"}}}]}`
	c.Request.URL.Path = EndpointChatCompletions
	c.Request.Body = io.NopCloser(strings.NewReader(body))
	c.Request.ContentLength = int64(len(body))
	service.InstallDeliveryTracking(c, time.Now())
	h.ChatCompletions(c)

	require.Equal(t, http.StatusOK, rec.Code)
	require.NotContains(t, rec.Body.String(), `"error"`)
	var reasoning, content, arguments, finish string
	var tokens int64
	for line := range strings.SplitSeq(rec.Body.String(), "\n") {
		chunk, ok := strings.CutPrefix(line, "data: {")
		if !ok {
			continue
		}
		chunk = "{" + chunk
		reasoning += gjson.Get(chunk, "choices.0.delta.reasoning_content").String()
		content += gjson.Get(chunk, "choices.0.delta.content").String()
		arguments += gjson.Get(chunk, "choices.0.delta.tool_calls.0.function.arguments").String()
		finish += gjson.Get(chunk, "choices.0.finish_reason").String()
		tokens += gjson.Get(chunk, "usage.total_tokens").Int()
	}
	require.Equal(t, "**Plan****Check**", reasoning)
	require.Equal(t, "the answer", content)
	require.Equal(t, `{"path":"a<b","n":1}`, arguments)
	require.Equal(t, "tool_calls", finish)
	require.Equal(t, int64(5), tokens, "usage reaches the client")
	require.Contains(t, rec.Body.String(), "data: [DONE]")
	require.Len(t, up.accounts, 1)
	require.Equal(t, "completed", *resilience.StateFrom(ctx).RecoveryOutcome())
}
