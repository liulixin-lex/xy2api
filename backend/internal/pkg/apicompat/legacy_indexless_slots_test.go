package apicompat

import (
	"encoding/json"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestUnifiedLegacyIndexlessCallsRemainIndependent(t *testing.T) {
	state := NewChatCompletionsToResponsesStreamState("fixture")
	frames := []string{
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"id":"a","function":{"name":"lookup","arguments":"{\"n\":"}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"id":"b","function":{"name":"lookup","arguments":"{\"n\":2}"}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"id":"a","function":{"arguments":"1}"}}]}}]}`,
		`{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}`,
	}
	var events []ResponsesStreamEvent
	for _, frame := range frames {
		var chunk ChatCompletionsChunk
		require.NoError(t, json.Unmarshal([]byte(frame), &chunk))
		events = append(events, ChatCompletionsChunkToResponsesEvents(&chunk, state)...)
	}
	require.NoError(t, state.ValidateToolCallArguments())
	events = append(events, FinalizeChatCompletionsResponsesStream(state)...)
	calls := map[string]string{}
	for _, event := range events {
		if event.Type == "response.output_item.done" && event.Item != nil && event.Item.Type == "function_call" {
			calls[event.Item.CallID] = event.Item.Arguments
		}
	}
	require.Equal(t, map[string]string{"a": `{"n":1}`, "b": `{"n":2}`}, calls)
}

func TestUnifiedLegacyIndexlessAnonymousContinuation(t *testing.T) {
	state := NewChatCompletionsToResponsesStreamState("fixture")
	state.ToolCalls[0] = &ChatToolCall{ID: "first"}
	state.ToolCalls[1] = &ChatToolCall{ID: "second"}
	state.lastLegacyToolSlot = 1
	require.Equal(t, 1, legacyChatToolSlot(state, ChatToolCall{}))
	require.Equal(t, 0, legacyChatToolSlot(state, ChatToolCall{ID: "first"}))
	require.Equal(t, 0, legacyChatToolSlot(state, ChatToolCall{}))
}
