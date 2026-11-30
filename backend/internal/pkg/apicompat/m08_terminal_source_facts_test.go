package apicompat

import (
	"encoding/json"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestM08TerminalSourceAndLegacyDisplay(t *testing.T) {
	for _, tc := range []struct{ name, details, presence, finish string }{
		{"no_reason", "{}", "absent", "stop"}, {"null_reason", `{"reason":null}`, "null", "stop"}, {"steered", `{"reason":"steered"}`, "present", "stop"}, {"length", `{"reason":"max_output_tokens"}`, "present", "length"}, {"filter", `{"reason":"content_filter"}`, "present", "content_filter"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := []byte(`{"id":"first","status":"incomplete","incomplete_details":` + tc.details + `,"output":[{"type":"reasoning","summary":[{"type":"summary_text","text":"readable"}]}]}`)
			var resp ResponsesResponse
			require.NoError(t, json.Unmarshal(raw, &resp))
			view := ResponsesToChatCompletions(&resp, "m")
			require.Equal(t, "readable", view.Choices[0].Message.ReasoningContent)
			require.Equal(t, tc.finish, view.Choices[0].FinishReason)
			var f ResponsesSourceFacts
			f.Observe(raw, "", resp.Status)
			require.Equal(t, "incomplete", f.SourceTerminal)
			require.Equal(t, tc.presence, f.ReasonPresence)
			require.Equal(t, "reasoning_summary", f.AnswerOrigin)
			f.Observe([]byte(`{"type":"response.completed","response":{"id":"successor","status":"completed"}}`), "response.completed", "completed")
			require.Equal(t, "first", f.ResponseID)
			require.Equal(t, "incomplete", f.SourceTerminal)
		})
	}
}
