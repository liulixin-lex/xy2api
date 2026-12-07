//go:build unit

package service

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestCollabOriginalWireAndPairs(t *testing.T) {
	const call = `{"type":"function_call","id":"fc_test","call_id":"call_test","arguments":"{}"}`
	const output = `{"type":"function_call_output","call_id":"call_test","output":"value"}`
	const input = "[" + call + "," + output + "]"
	for _, test := range []struct {
		body  string
		pairs bool
	}{
		{input, true}, {"[" + output + "," + call + "]", false}, {"[" + call + "," + call + "]", false}, {"[" + call + "," + output + "," + output + "]", false},
	} {
		require.Equal(t, test.pairs, collabOriginalPairs(gjson.Parse(test.body)))
	}
	for _, id := range []string{`""`, "null", "false", "123", "[]", "{}"} {
		// Even an outstanding call without a result needs a valid string ID.
		body := "[" + strings.Replace(call, `"call_test"`, id, 1) + "]"
		require.False(t, collabOriginalPairs(gjson.Parse(body)), "call_id=%s", id)
	}
	const declarations = `[{"type":"namespace","name":"collaboration","tools":[{"type":"function","name":"send_message"}]}]`
	require.True(t, collabClientTools(gjson.Parse(declarations)))
	require.False(t, collabClientTools(gjson.Parse(strings.Replace(declarations, "function", "web_search", 1))))
	a := &Account{Platform: PlatformOpenAI, Type: AccountTypeAPIKey}
	for _, test := range []struct {
		name, wire string
		send       bool
	}{
		{"original", `{"tools":` + declarations + `,"input":` + input + "}", true},
		{"input_order", `{"tools":` + declarations + `,"input":[` + output + "," + call + "]}", false},
		{"changed_pair", `{"tools":` + declarations + `,"input":` + strings.Replace(input, "call_test", "other", 1) + "}", false},
		{"tools", `{"input":` + input + "}", false},
		{"duplicate", `{"tools":` + declarations + `,"input":` + input + `,"input":[]}`, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			st := resilience.NewRequestState()
			ctx := resilience.WithRequestState(context.Background(), st)
			settings := resilience.Defaults()
			st.SetBudget(resilience.NewBudget(ctx, &settings, resilience.KindText, time.Now()))
			req, err := http.NewRequestWithContext(ctx, "POST", "https://fixture.invalid", strings.NewReader(test.wire))
			require.NoError(t, err)
			attempt := collabSingleAttempt{input: input, tools: declarations}
			require.Equal(t, test.send, attempt.prepare(ctx, a, req))
			if test.send {
				got, err := io.ReadAll(req.Body)
				require.NoError(t, err)
				require.Equal(t, test.wire, string(got))
				require.False(t, attempt.prepare(ctx, a, req), "second call cannot write")
			}
		})
	}
}
