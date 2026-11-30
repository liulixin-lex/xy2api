package apicompat

import (
	"github.com/stretchr/testify/require"
	"testing"
)

func TestM08ToolBoundaries(t *testing.T) {
	item := ResponsesOutput{Type: "function_call", ID: "a", CallID: "ca", Name: "lookup"}
	added := ResponsesStreamEvent{Type: "response.output_item.added", Item: &item, OutputIndexPresent: true}
	for _, tc := range []struct {
		name                   string
		events                 []ResponsesStreamEvent
		badStream, badBuffered bool
	}{
		{"contradictory_index", []ResponsesStreamEvent{{Type: "response.function_call_arguments.done", ItemID: "a", OutputIndex: 1, Arguments: "{}"}}, true, true},
		{"conflicting_snapshot", []ResponsesStreamEvent{{Type: "response.function_call_arguments.delta", ItemID: "a", Delta: "[1"}, {Type: "response.function_call_arguments.done", ItemID: "a", Arguments: "[2]"}}, true, true},
		{"changed_done", []ResponsesStreamEvent{{Type: "response.function_call_arguments.done", ItemID: "a", Arguments: "1"}, {Type: "response.function_call_arguments.done", ItemID: "a", Arguments: "12"}}, true, true},
		{"identical_done", []ResponsesStreamEvent{{Type: "response.function_call_arguments.done", ItemID: "a", Arguments: "1"}, {Type: "response.function_call_arguments.done", ItemID: "a", Arguments: "1"}}, false, false},
		{"conflicting_call", []ResponsesStreamEvent{{Type: "response.completed", Response: &ResponsesResponse{Status: "completed", Output: []ResponsesOutput{{Type: "function_call", ID: "a", CallID: "other", Name: "lookup", Arguments: "{}"}}}}}, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := NewResponsesEventToChatState()
			b := NewBufferedResponseAccumulator()
			for _, ev := range append([]ResponsesStreamEvent{added}, tc.events...) {
				ResponsesEventToChatChunks(&ev, s)
				b.ProcessEvent(&ev)
			}
			t.Logf("stream_err=%v buffered_err=%v", s.Err(), b.Err())
			require.Equal(t, tc.badStream, s.Err() != nil)
			require.Equal(t, tc.badBuffered, b.Err() != nil)
		})
	}
	t.Run("truncated_eof", func(t *testing.T) {
		s := NewResponsesEventToChatState()
		ResponsesEventToChatChunks(&added, s)
		ResponsesEventToChatChunks(&ResponsesStreamEvent{Type: "response.function_call_arguments.delta", ItemID: "a", Delta: "{"}, s)
		chunks := FinalizeResponsesChatStream(s)
		t.Logf("finish_chunks=%v err=%v", chunks, s.Err())
		require.Empty(t, chunks)
		require.Error(t, s.Err())
	})
	t.Run("parallel_suffix", func(t *testing.T) {
		s := NewResponsesEventToChatState()
		other := item
		other.ID = "b"
		other.CallID = "cb"
		events := []ResponsesStreamEvent{added, {Type: added.Type, OutputIndex: 1, Item: &other}, {Type: "response.function_call_arguments.delta", ItemID: "a", Delta: "["}, {Type: "response.function_call_arguments.done", CallID: "cb", Arguments: "[2]"}, {Type: "response.function_call_arguments.done", ItemID: "a", Arguments: "[1]"}, {Type: "response.function_call_arguments.done", ItemID: "a", Arguments: "[1]"}, {Type: "response.completed", Response: &ResponsesResponse{Status: "completed"}}}
		args := map[int]string{}
		for _, ev := range events {
			for _, c := range ResponsesEventToChatChunks(&ev, s) {
				for _, call := range c.Choices[0].Delta.ToolCalls {
					args[*call.Index] += call.Function.Arguments
				}
			}
		}
		require.NoError(t, s.Err())
		require.Equal(t, map[int]string{0: "[1]", 1: "[2]"}, args)
	})
}
