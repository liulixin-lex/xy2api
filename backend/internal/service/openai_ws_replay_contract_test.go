package service

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestWSReplayContractProof(t *testing.T) {
	lane := openAIWSReplayLane{key: 1}
	var none openAIWSReplayHistory
	done := func(output string) []byte {
		return []byte(`{"type":"response.completed","response":{"id":"resp_parent","status":"completed","output":` + output + "}}")
	}
	reason := `{"type":"reasoning","id":"rs_1","encrypted_content":"opaque+bytes==","summary":[]}`
	first := []byte(`{"model":"fixture","input":"Remember cobalt"}`)
	output, ok := openAIWSCompletedOutput(done("["+reason+","+replayAnswer+","+replayCall+"]"), "resp_parent", nil)
	require.True(t, ok)
	h := none.completed(lane, first, "resp_parent", output)
	delta := []byte(`{"previous_response_id":"resp_parent","input":[` + replayResult + `],"temperature":0.75}`)
	body, ok := h.rebuild(delta)
	require.True(t, ok)
	require.JSONEq(t, "["+replayQuestion+","+reason+","+replayAnswer+","+replayCall+","+replayResult+"]", gjson.GetBytes(body, "input").Raw)
	require.Equal(t, "0.75", gjson.GetBytes(body, "temperature").Raw)
	next := h.completed(lane, delta, "resp_child", []json.RawMessage{json.RawMessage(replayAnswer)})
	body, ok = next.rebuild([]byte(`{"previous_response_id":"resp_child","input":[` + replayFollowup + "]}"))
	require.True(t, ok)
	require.Len(t, gjson.GetBytes(body, "input").Array(), 7)
	empty, ok := openAIWSCompletedOutput(done("[]"), "resp_parent", nil)
	require.True(t, ok)
	require.NotNil(t, empty)
	for name, event := range map[string]string{"missing": `{"type":"response.completed","response":{"id":"resp_parent"}}`, "failed": string(done("[]")), "wrong-id": strings.Replace(string(done("[]")), "resp_parent", "resp_other", 1), "wrong-status": strings.Replace(string(done("[]")), `"status":"completed"`, `"status":"incomplete"`, 1), "non-item": string(done("[3]"))} {
		if name == "failed" {
			event = strings.Replace(event, "response.completed", "response.failed", 1)
		}
		t.Run(name, func(t *testing.T) {
			_, ok := openAIWSCompletedOutput([]byte(event), "resp_parent", nil)
			require.False(t, ok)
		})
	}
	_, ok = openAIWSCompletedOutput(done("[]"), "resp_parent", []json.RawMessage{json.RawMessage(replayAnswer)})
	require.False(t, ok)
	for name, body := range map[string]string{"empty-input": `{"previous_response_id":"resp_parent"}`, "mismatch": strings.Replace(string(delta), "resp_parent", "resp_other", 1), "wrong-call": strings.Replace(string(delta), "call_a", "call_z", 1), "wrong-kind": strings.Replace(string(delta), "function_call_output", "custom_tool_call_output", 1), "open-call": `{"previous_response_id":"resp_parent","input":[]}`, "duplicate-result": strings.Replace(string(delta), replayResult, replayResult+","+replayResult, 1), "conversation": strings.Replace(string(delta), "{", `{"conversation":"conv_1",`, 1), "reference": strings.Replace(string(delta), replayResult, `{"type":"item_reference","id":"ref_a"}`, 1), "oversize": strings.Replace(string(delta), `"17"`, `"`+strings.Repeat("a", openAIWSReplayMaxBytes)+`"`, 1)} {
		t.Run(name, func(t *testing.T) { _, ok := h.rebuild([]byte(body)); require.False(t, ok) })
	}
	unknown := none.completed(lane, delta, "resp_child", output)
	require.Nil(t, unknown.items)
}
