//go:build unit

package handler

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestChildTaskResponsesRepair(t *testing.T) {
	mode := resilience.CurrentTaskFail
	cfg := resilience.Defaults()
	cfg.EncryptedState.GroupOverrides = map[int64]resilience.EncryptedStateOverride{1: {CurrentTaskOnReject: &mode}}

	for _, tc := range []struct{ name, param string }{
		{"named_old_output", "input[1]"},
		{"named_old_output_field", "input[1].output"},
		{"unlocated_wrapped_rejection", ""},
	} {
		wrapped, param := tc.param == "", tc.param
		t.Run(tc.name, func(t *testing.T) {
			collabSafetyReplay(t)
			c := collabSafetyCase(t, "single_attempt_task/pass_false/stream_false/attempts_4")
			c.Identity, c.Second = "child", nil
			c.PreOutputSeconds, c.FirstOutputSeconds = 240, 90
			var wires [][]byte
			inspectReplayWire = func(_ *http.Request, body []byte) {
				wires = append(wires, bytes.Clone(body))
			}
			t.Cleanup(func() { inspectReplayWire = nil })
			if wrapped {
				c.First = []replayRule{{Kind: "wrapped_always"}}
			} else {
				c.Items = []json.RawMessage{
					json.RawMessage(`{"type":"function_call","name":"tool","call_id":"call_old","arguments":"{}"}`),
					json.RawMessage(`{"type":"function_call_output","id":"fco_old","call_id":"call_old","output":[{"type":"encrypted_content","encrypted_content":"fixture-first"},{"type":"encrypted_content","encrypted_content":"fixture-second"}]}`),
					json.RawMessage(`{"type":"message","role":"assistant","content":[{"type":"output_text","text":"working"}]}`),
					json.RawMessage(replayTask),
				}
				// The synthetic upstream accepts when this output alone is readable.
				c.First = []replayRule{{Kind: "named", Item: "fco_old"}}
				collabResponseFault = func(_ *http.Request, resp *http.Response) {
					if resp.StatusCode == http.StatusBadRequest {
						_ = resp.Body.Close()
						resp.Body = io.NopCloser(strings.NewReader(replayError("invalid_encrypted_content", "Encrypted function output content could not be decrypted", param)))
					}
				}
			}
			got := runCollaborationReplay(t, c, cfg).Turns[0]
			var accounts []string
			for _, send := range got.Sends {
				accounts = append(accounts, send.Account)
			}
			t.Logf("dispatches=%v status=%d settled=%v", accounts, got.Status, got.UsageAccounts)
			require.Equal(t, http.StatusOK, got.Status)
			require.True(t, got.Success)
			if wrapped {
				require.Equal(t, []string{"first", "first", "second"}, accounts)
				require.Equal(t, []string{"second"}, got.UsageAccounts)
				require.Equal(t, wires[0], wires[1])
				require.Equal(t, wires[0], wires[2])
				return
			}
			require.Equal(t, []string{"first", "first"}, accounts)
			require.Equal(t, []string{"first"}, got.UsageAccounts)
			require.Equal(t, gjson.GetBytes(wires[0], "input.3").Raw, gjson.GetBytes(wires[1], "input.3").Raw)
			parts := gjson.GetBytes(wires[1], "input.1.output").Array()
			require.Len(t, parts, 2)
			for _, part := range parts {
				require.JSONEq(t, `{"type":"input_text","text":"[encrypted content omitted]"}`, part.Raw)
			}
			require.Empty(t, got.Learning)
		})
	}
}
