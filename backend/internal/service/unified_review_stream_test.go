package service

import (
	"context"
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
)

func TestUnifiedReviewReaderRequiresEveryTextItemDone(t *testing.T) {
	for _, complete := range []bool{false, true} {
		wire := "data: {\"type\":\"response.output_text.delta\",\"item_id\":\"A\",\"delta\":\"a\"}\n\n" +
			"data: {\"type\":\"response.output_text.delta\",\"item_id\":\"B\",\"delta\":\"b\"}\n\n" +
			"data: {\"type\":\"response.output_text.done\",\"item_id\":\"A\",\"text\":\"a\"}\n\n"
		if complete {
			wire += "data: {\"type\":\"response.output_text.done\",\"item_id\":\"B\",\"text\":\"b\"}\n\n"
		}
		wire += "data: [DONE]\n\n"
		recorder := newOpenAIResponseFlushRecorder()
		result, err := runOpenAIResponseFlushTest(recorder, io.NopCloser(strings.NewReader(wire)), config.GatewayConfig{})
		require.NotNil(t, result)
		if complete {
			require.NoError(t, err)
		} else {
			require.Error(t, err)
		}
		got, _ := recorder.snapshot()
		require.Contains(t, got, "\"delta\":\"a\"")
		require.Contains(t, got, "\"delta\":\"b\"")
		require.NotContains(t, got, "response.completed")
	}
	recorder := newOpenAIResponseFlushRecorder()
	_, err := runOpenAIResponseFlushTest(recorder, io.NopCloser(strings.NewReader("data: {\"type\":\"response.output_text.delta\",\"delta\":\"ok\"}\n\ndata: {\"type\":\"response.output_text.done\",\"text\":\"ok\"}\n\ndata: [DONE]\n\n")), config.GatewayConfig{})
	require.NoError(t, err)
}

type unifiedReviewStaleStore struct {
	backgroundTestStore
	observations int
}

func (s *unifiedReviewStaleStore) AdvanceBackground(_ context.Context, b BackgroundBinding, status string) error {
	s.observations++
	if b != s.binding {
		return ErrBackgroundConflict
	}
	if s.status == "completed" && status == "in_progress" {
		return ErrBackgroundStale
	}
	s.status = status
	return nil
}

func TestUnifiedReviewStaleCreateObservationPreservesConcurrentTerminal(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/responses", nil)
	b := BackgroundBinding{ID: "resp_fixture", Model: "fixture", SourceModel: "fixture-v1", User: 1, Group: 2, Key: 3, Account: 4}
	store := &unifiedReviewStaleStore{backgroundTestStore: backgroundTestStore{binding: b, status: "queued"}}
	svc := &OpenAIGatewayService{cache: store}
	c.Set(bgRequestKey, &backgroundRequest{sent: true, binding: b, status: "queued"})
	// A newer poll commits first. The delayed create observation follows it.
	require.NoError(t, store.AdvanceBackground(c.Request.Context(), b, "completed"))
	require.NoError(t, svc.observeBackground(c, []byte("{\"type\":\"response.in_progress\",\"response\":{\"object\":\"response\",\"id\":\"resp_fixture\",\"background\":true,\"model\":\"fixture-v1\",\"status\":\"in_progress\"}}"), "response.in_progress", true))
	require.Equal(t, "completed", store.status)
	require.Equal(t, 2, store.observations)
}
