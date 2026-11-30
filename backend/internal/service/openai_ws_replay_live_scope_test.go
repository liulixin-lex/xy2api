package service

import (
	"context"
	"testing"

	coderws "github.com/coder/websocket"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestWSReplayLiveExecutionInheritance(t *testing.T) {
	parentLane := openAIWSReplayLane{
		group: 7, user: 8, key: 11, account: 19,
		execution: "live-thread", stream: `"stream-a"`, model: "gpt-5",
		product: "openai:oauth", credential: "credential-version", transport: "http-bridge",
	}
	live := openAIWSReplayHistory{id: "resp_live", lane: parentLane}
	currentLane := parentLane
	currentLane.execution = "handshake-session"
	service := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
	c := newOpenAIWSExecutionScopeTestContext(nil)

	for _, tc := range []struct {
		name     string
		payload  string
		history  openAIWSReplayHistory
		inherits bool
	}{
		{
			name:     "exact live parent omits identity",
			payload:  `{"previous_response_id":"resp_live","input":"next"}`,
			history:  live,
			inherits: true,
		},
		{
			name:     "implicit live parent omits identity",
			payload:  `{"input":[{"type":"function_call_output","call_id":"call_live","output":"next"}]}`,
			history:  live,
			inherits: true,
		},
		{
			name:    "reconnect has empty local history",
			payload: `{"previous_response_id":"resp_live","input":"next"}`,
		},
		{
			name:    "unknown parent omits identity",
			payload: `{"previous_response_id":"resp_unknown","input":"next"}`,
			history: live,
		},
		{
			name:    "older parent omits identity",
			payload: `{"previous_response_id":"resp_older","input":"next"}`,
			history: live,
		},
		{
			name:    "explicit null client metadata",
			payload: `{"previous_response_id":"resp_live","client_metadata":null}`,
			history: live,
		},
		{
			name:    "explicit string client metadata",
			payload: `{"previous_response_id":"resp_live","client_metadata":"cleared"}`,
			history: live,
		},
		{
			name:    "explicit array client metadata",
			payload: `{"previous_response_id":"resp_live","client_metadata":[]}`,
			history: live,
		},
		{
			name:    "explicit changed thread",
			payload: `{"previous_response_id":"resp_live","client_metadata":{"thread_id":"other-thread"}}`,
			history: live,
		},
		{
			name:    "explicit empty thread",
			payload: `{"previous_response_id":"resp_live","client_metadata":{"thread_id":""}}`,
			history: live,
		},
		{
			name:    "explicit null thread",
			payload: `{"previous_response_id":"resp_live","client_metadata":{"thread_id":null}}`,
			history: live,
		},
		{
			name:    "explicit changed cache key",
			payload: `{"previous_response_id":"resp_live","prompt_cache_key":"other-cache"}`,
			history: live,
		},
		{
			name:    "explicit empty cache key",
			payload: `{"previous_response_id":"resp_live","prompt_cache_key":""}`,
			history: live,
		},
		{
			name:    "explicit null cache key",
			payload: `{"previous_response_id":"resp_live","prompt_cache_key":null}`,
			history: live,
		},
		{
			name:    "explicit changed turn metadata",
			payload: `{"previous_response_id":"resp_live","client_metadata":{"x-codex-turn-metadata":"{\"thread_id\":\"other-thread\",\"request_kind\":\"memory\"}"}}`,
			history: live,
		},
		{
			name:    "explicit empty turn metadata",
			payload: `{"previous_response_id":"resp_live","client_metadata":{"x-codex-turn-metadata":""}}`,
			history: live,
		},
		{
			name:    "explicit null turn metadata",
			payload: `{"previous_response_id":"resp_live","client_metadata":{"x-codex-turn-metadata":null}}`,
			history: live,
		},
		{
			name:    "explicit changed subagent",
			payload: `{"previous_response_id":"resp_live","client_metadata":{"x-openai-subagent":"guardian"}}`,
			history: live,
		},
		{
			name:    "explicit empty subagent",
			payload: `{"previous_response_id":"resp_live","client_metadata":{"x-openai-subagent":""}}`,
			history: live,
		},
		{
			name:    "explicit null subagent",
			payload: `{"previous_response_id":"resp_live","client_metadata":{"x-openai-subagent":null}}`,
			history: live,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			payload := []byte(tc.payload)
			require.True(t, gjson.ValidBytes(payload))
			got := tc.history.inheritLiveExecution(currentLane, payload)
			want := currentLane
			if tc.inherits {
				want.execution = parentLane.execution
			}
			require.Equal(t, want, got)

			parentID := gjson.GetBytes(payload, "previous_response_id").String()
			if parentID == "" {
				return
			}
			parent, err := service.wsReplayParent(context.Background(), c, tc.history, got, parentID)
			if tc.inherits {
				require.NoError(t, err)
				require.Equal(t, live, parent)
				return
			}
			var closeErr *OpenAIWSClientCloseError
			require.ErrorAs(t, err, &closeErr)
			require.Equal(t, coderws.StatusPolicyViolation, closeErr.StatusCode())
		})
	}
}

func TestWSReplayLiveExecutionPreservesParentBinding(t *testing.T) {
	parentLane := openAIWSReplayLane{
		group: 7, user: 8, key: 11, account: 19,
		execution: "live-thread", stream: `"stream-a"`, model: "gpt-5",
		product: "openai:oauth", credential: "credential-version", transport: "http-bridge",
	}
	live := openAIWSReplayHistory{id: "resp_live", lane: parentLane}
	payload := []byte(`{"previous_response_id":"resp_live","input":"next"}`)
	service := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
	c := newOpenAIWSExecutionScopeTestContext(nil)

	for _, tc := range []struct {
		name   string
		change func(*openAIWSReplayLane)
	}{
		{name: "group", change: func(lane *openAIWSReplayLane) { lane.group++ }},
		{name: "user", change: func(lane *openAIWSReplayLane) { lane.user++ }},
		{name: "key", change: func(lane *openAIWSReplayLane) { lane.key++ }},
		{name: "account", change: func(lane *openAIWSReplayLane) { lane.account++ }},
		{name: "stream", change: func(lane *openAIWSReplayLane) { lane.stream = `"stream-b"` }},
		{name: "model", change: func(lane *openAIWSReplayLane) { lane.model = "other-model" }},
		{name: "product", change: func(lane *openAIWSReplayLane) { lane.product = "openai:apikey" }},
		{name: "credential", change: func(lane *openAIWSReplayLane) { lane.credential = "other-credential" }},
		{name: "transport", change: func(lane *openAIWSReplayLane) { lane.transport = "websocket" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			currentLane := parentLane
			currentLane.execution = "handshake-session"
			tc.change(&currentLane)
			got := live.inheritLiveExecution(currentLane, payload)
			want := currentLane
			want.execution = parentLane.execution
			require.Equal(t, want, got)

			_, err := service.wsReplayParent(context.Background(), c, live, got, live.id)
			var closeErr *OpenAIWSClientCloseError
			require.ErrorAs(t, err, &closeErr)
			require.Equal(t, coderws.StatusPolicyViolation, closeErr.StatusCode())
		})
	}
}
