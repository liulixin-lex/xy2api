package service

import (
	"fmt"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestUnifiedSourceObservationsSeparateResponses(t *testing.T) {
	c := &gin.Context{}
	recordResponsesSourceObservation(c, []byte(`{"type":"response.incomplete","response":{"id":"resp_a","status":"incomplete","output":[{"type":"reasoning","summary":[{"type":"summary_text","text":"private"}]}]}}`), "response.incomplete")
	recordResponsesSourceObservation(c, []byte(`{"type":"response.completed","response":{"id":"resp_b","status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"answer"}]}]}}`), "response.completed")
	facts := ResponsesSourceHistoryFrom(c)
	require.Len(t, facts, 2)
	require.Equal(t, "incomplete", facts[0].SourceTerminal)
	require.Equal(t, "absent", facts[0].ReasonPresence)
	require.Equal(t, "reasoning_summary", facts[0].AnswerOrigin)
	require.Equal(t, "completed", facts[1].SourceTerminal)
	require.Equal(t, "output_text", facts[1].AnswerOrigin)
}

func TestUnifiedSourceObservationsSeparateAttempts(t *testing.T) {
	c := &gin.Context{}
	beginResponsesSourceObservation(c)
	recordResponsesSourceObservation(c, []byte(`{"type":"response.incomplete","response":{"id":"same","status":"incomplete"}}`), "response.incomplete")
	beginResponsesSourceObservation(c)
	recordResponsesSourceObservation(c, []byte(`{"type":"response.output_text.delta","delta":"new"}`), "response.output_text.delta")
	current, ok := ResponsesSourceFactsFrom(c)
	require.True(t, ok)
	require.Empty(t, current.SourceTerminal)
	require.Empty(t, current.ResponseID)
	recordResponsesSourceObservation(c, []byte(`{"type":"response.completed","response":{"id":"same","status":"completed"}}`), "response.completed")
	facts := ResponsesSourceHistoryFrom(c)
	require.Len(t, facts, 3)
	require.Equal(t, "incomplete", facts[0].SourceTerminal)
	require.Empty(t, facts[1].SourceTerminal)
	require.Equal(t, "completed", facts[2].SourceTerminal)
	for i := 0; i < 20; i++ {
		beginResponsesSourceObservation(c)
		recordResponsesSourceObservation(c, []byte(`{"type":"response.created","response":{"id":"same"}}`), "response.created")
	}
	require.Len(t, ResponsesSourceHistoryFrom(c), 16)
}

func TestUnifiedSourceObservationsIgnoreNonterminalStatus(t *testing.T) {
	for _, status := range []string{"queued", "in_progress"} {
		for _, stream := range []bool{false, true} {
			c := &gin.Context{}
			payload := []byte(fmt.Sprintf("{\"id\":\"resp_pending\",\"status\":%q}", status))
			event := ""
			if stream {
				event = "response." + status
				payload = []byte(fmt.Sprintf("{\"type\":%q,\"response\":%s}", event, payload))
			}
			recordResponsesSourceObservation(c, payload, event)
			facts, ok := ResponsesSourceFactsFrom(c)
			require.True(t, ok)
			require.Equal(t, "resp_pending", facts.ResponseID)
			require.Empty(t, facts.SourceTerminal)
			require.Empty(t, facts.ReasonPresence)
		}
	}
}
