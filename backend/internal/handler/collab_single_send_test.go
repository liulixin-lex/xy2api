//go:build unit

package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptrace"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// The in-memory upstream does not use http.Transport. Supply its actual send
// boundary so the same count and successful-write witness as production exist.
func observeOriginalReplay(t *testing.T, inspect func([]byte)) {
	inspectReplayWire = func(req *http.Request, body []byte) {
		resilience.StateFrom(req.Context()).NoteDispatch(time.Now(), "direct")
		if resilience.CollabAttemptFrom(req.Context()).Optional {
			if trace := httptrace.ContextClientTrace(req.Context()); trace != nil && trace.WroteRequest != nil {
				trace.WroteRequest(httptrace.WroteRequestInfo{})
			}
			if inspect != nil {
				inspect(body)
			}
		}
	}
	t.Cleanup(func() { inspectReplayWire = nil })
}

func TestCollabOriginalTerminalSend(t *testing.T) {
	collabSafetyReplay(t)
	snapshot := resilience.Defaults()
	snapshot.EncryptedState = resilience.LegacyEncryptedStateSettings()
	snapshot.EncryptedState.CollabLosslessSend = resilience.CollabLosslessSendOn
	c := collabSafetyCase(t, "unnamed_task/pass_false/stream_false/attempts_4")
	c.Identity = "child"
	c.PreOutputSeconds, c.FirstOutputSeconds = 240, 90
	c.Second = nil
	c.Items = append(c.Items, json.RawMessage(`{"type":"function_call","id":"fc_fixture","name":"tool","call_id":"call_fixture","arguments":"{}"}`),
		json.RawMessage(`{"type":"function_call_output","call_id":"call_fixture","output":"fixture"}`))
	want := gjson.GetBytes(replayRequestBody(t, c), "input").Raw
	var received []string
	observeOriginalReplay(t, func(body []byte) { received = append(received, gjson.GetBytes(body, "input").Raw) })
	sent := resilience.OpaqueStateHealthCount(resilience.OpaqueCountCollabOriginalSent)
	beforeSettings := resilience.Defaults()
	beforeSettings.EncryptedState = resilience.LegacyEncryptedStateSettings()
	before := runCollaborationReplay(t, c, beforeSettings).Turns[0]
	require.False(t, before.Success)
	got := runCollaborationReplay(t, c, snapshot).Turns[0]
	require.True(t, got.Success, "sends=%+v, code=%s", got.Sends, got.Code)
	require.Len(t, got.Sends, len(before.Sends)+1)
	retry := got.Sends[len(before.Sends)]
	require.Equal(t, []string{want}, received)
	require.Equal(t, sent+1, resilience.OpaqueStateHealthCount(resilience.OpaqueCountCollabOriginalSent))
	require.True(t, retry.Optional)
	require.Equal(t, "second", retry.Account)
	require.Equal(t, before.Sends[0].Items, retry.Items)
	require.Equal(t, []string{"second"}, got.UsageAccounts)
}

func TestCollabOriginalFailureRestoresTerminal(t *testing.T) {
	collabSafetyReplay(t)
	observeOriginalReplay(t, nil)
	on := resilience.Defaults()
	on.EncryptedState = resilience.LegacyEncryptedStateSettings()
	on.EncryptedState.CollabLosslessSend = resilience.CollabLosslessSendOn
	for _, tc := range []struct {
		name   string
		change func(*replayCase)
		extra  int
	}{
		{"rejected", func(c *replayCase) { c.Second = c.First }, 1},
		{"no_slot", func(c *replayCase) { c.SecondUnavailable = true }, 0},
		{"queued", func(c *replayCase) { c.UserWaiters = true }, 0},
		{"no_time", func(c *replayCase) { c.LittleTime = true }, 0},
		{"attempt_limit", func(c *replayCase) { c.Attempts = 1 }, 0},
		{"weak_evidence", func(c *replayCase) { c.First = []replayRule{{Kind: "ordinary_error"}} }, 0},
		{"output", func(c *replayCase) { c.Stream = true; c.Form = "post_output_failure" }, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := collabSafetyCase(t, "unnamed_task/pass_false/stream_false/attempts_4")
			tc.change(&c)
			oldSettings := resilience.Defaults()
			oldSettings.EncryptedState = resilience.LegacyEncryptedStateSettings()
			old := runCollaborationReplay(t, c, oldSettings).Turns[0]
			got := runCollaborationReplay(t, c, on).Turns[0]
			require.Equal(t, old.Status, got.Status)
			require.Equal(t, old.Events, got.Events)
			require.Equal(t, old.RetryHeader, got.RetryHeader)
			require.Equal(t, old.RetryAfter, got.RetryAfter)
			require.Equal(t, old.TerminalCount, got.TerminalCount)
			require.Equal(t, old.UsageAccounts, got.UsageAccounts)
			require.Len(t, got.Sends, len(old.Sends)+tc.extra)
			require.Equal(t, old.Sends, got.Sends[:len(old.Sends)])
		})
	}
}

func TestCollabOriginalFirstChildTurnGroupGate(t *testing.T) {
	collabSafetyReplay(t)
	observeOriginalReplay(t, nil)
	on := resilience.CollabLosslessSendOn
	cfg := resilience.Defaults()
	cfg.EncryptedState = resilience.LegacyEncryptedStateSettings()
	c := collabSafetyCase(t, "unnamed_task/pass_false/stream_false/attempts_4")
	c.Second = nil
	c.Identity = "child"
	for _, trial := range []struct {
		group   int64
		percent int
		success bool
	}{{1, 100, true}, {2, 100, false}, {1, 0, false}} {
		cfg.EncryptedState.GroupOverrides = map[int64]resilience.EncryptedStateOverride{trial.group: {CollabLosslessSend: &on}}
		cfg.EncryptedState.RolloutPercent = trial.percent
		got := runCollaborationReplay(t, c, cfg).Turns[0]
		require.Equal(t, trial.success, got.Success)
		if trial.success {
			require.Len(t, got.Sends, 2)
		} else {
			require.Len(t, got.Sends, 1)
		}
	}
}

func TestCollabOriginalToolPairEligibility(t *testing.T) {
	collabSafetyReplay(t)
	observeOriginalReplay(t, nil)
	on := resilience.Defaults()
	on.EncryptedState = resilience.LegacyEncryptedStateSettings()
	on.EncryptedState.CollabLosslessSend = resilience.CollabLosslessSendOn
	const key = `"call_fixture"`
	call := func(id string) json.RawMessage {
		return json.RawMessage(`{"type":"function_call","name":"tool","arguments":"{}","call_id":` + id + `}`)
	}
	output := func(id string) json.RawMessage {
		return json.RawMessage(`{"type":"function_call_output","output":"value","call_id":` + id + `}`)
	}
	custom := json.RawMessage(`{"type":"custom_tool_call","name":"tool","input":"value","call_id":"call_fixture"}`)
	customOutput := json.RawMessage(`{"type":"custom_tool_call_output","output":"value","call_id":"call_fixture"}`)
	for _, tc := range []struct {
		name     string
		items    []json.RawMessage
		eligible bool
	}{
		{"function", []json.RawMessage{call(key), output(key)}, true},
		{"custom", []json.RawMessage{custom, customOutput}, true},
		{"function_with_custom_output", []json.RawMessage{call(key), customOutput}, false},
		{"custom_with_function_output", []json.RawMessage{custom, output(key)}, false},
		{"numeric_call", []json.RawMessage{call("123"), output(`"123"`)}, false},
		{"numeric_output", []json.RawMessage{call(`"123"`), output("123")}, false},
		{"boolean", []json.RawMessage{call("true"), output("true")}, false},
		{"duplicate_call", []json.RawMessage{call(key), call(key), output(key)}, false},
		{"reused_consumed_id", []json.RawMessage{call(key), output(key), custom, customOutput}, false},
		{"duplicate_output", []json.RawMessage{call(key), output(key), output(key)}, false},
		{"output_before_call", []json.RawMessage{output(key), call(key)}, false},
		{"unknown_id", []json.RawMessage{call(key), output(`"missing"`)}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := collabSafetyCase(t, "unnamed_task/pass_false/stream_false/attempts_4")
			c.Identity, c.Second = "child", nil
			c.Items = append(c.Items, tc.items...)
			beforeSettings := resilience.Defaults()
			beforeSettings.EncryptedState = resilience.LegacyEncryptedStateSettings()
			before := runCollaborationReplay(t, c, beforeSettings).Turns[0]
			require.Equal(t, http.StatusBadRequest, before.Status)
			require.Len(t, before.Sends, 1)
			got := runCollaborationReplay(t, c, on).Turns[0]
			t.Logf("upstream sends=%d, status=%d", len(got.Sends), got.Status)
			if tc.eligible {
				require.Len(t, got.Sends, 2)
				require.Equal(t, before.Sends[0], got.Sends[0])
				require.True(t, got.Sends[1].Optional)
				require.Equal(t, "second", got.Sends[1].Account)
				require.Equal(t, http.StatusOK, got.Status)
				require.Equal(t, []string{"second"}, got.UsageAccounts)
			} else {
				require.Len(t, got.Sends, 1)
				require.Equal(t, before, got)
			}
		})
	}
}

func TestCollabOriginalLastAccountSlot(t *testing.T) {
	collabSafetyReplay(t)
	var slots *replaySlots
	collabReplaySlotsSetup = func(s *replaySlots) { slots = s }
	t.Cleanup(func() { collabReplaySlotsSetup = nil })
	held := 0
	observeOriginalReplay(t, func(_ []byte) {
		slots.mu.Lock()
		defer slots.mu.Unlock()
		held = slots.active[slots.base+2]
	})
	c := collabSafetyCase(t, "unnamed_task/pass_false/stream_false/attempts_4")
	c.Identity, c.Second, c.SecondConcurrency = "child", nil, 1
	on := resilience.Defaults()
	on.EncryptedState = resilience.LegacyEncryptedStateSettings()
	on.EncryptedState.CollabLosslessSend = resilience.CollabLosslessSendOn
	got := runCollaborationReplay(t, c, on).Turns[0]
	t.Logf("upstream sends=%d, status=%d, slots held at retry=%d", len(got.Sends), got.Status, held)
	require.Len(t, got.Sends, 2)
	require.True(t, got.Sends[1].Optional)
	require.Equal(t, "second", got.Sends[1].Account)
	require.Equal(t, http.StatusOK, got.Status)
	require.Equal(t, 1, held)
	require.Zero(t, slots.active[slots.base+2])
}
