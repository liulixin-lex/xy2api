//go:build unit

package service

import (
	"context"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestUnifiedGeminiNativeFactsReachForwardResult(t *testing.T) {
	gin.SetMode(gin.TestMode)
	svc := newGeminiSignalService("text/event-stream", geminiSignalTestStopSSE)
	c, rec := newGeminiNativeTestContext(t)
	result, err := svc.ForwardNative(context.Background(), c, geminiSignalTestAccount(), "gemini-3.7-flash", "streamGenerateContent", true, geminiSignalTestRequest())
	require.NoError(t, err)
	require.NotNil(t, result)
	require.Equal(t, geminiSignalTestStopSSE, rec.Body.String())
	require.True(t, result.ResponseFactsKnown)
	require.True(t, result.UsagePresent)
	require.True(t, result.TerminalSeen)
	require.True(t, result.TerminalValid)
	require.Equal(t, "upstream_sse_terminal", result.UsageSource)
	require.Equal(t, 10, result.Usage.InputTokens)
	require.Equal(t, 4, result.Usage.OutputTokens)
}

func TestUnifiedGeminiChatFactsReachForwardResult(t *testing.T) {
	for _, stream := range []string{"false", "true"} {
		_, result, _ := m5ForwardChat(t, []byte(`{"model":"gemini-2.5-flash","stream":`+stream+`,"messages":[{"role":"user","content":"x"}]}`))
		require.True(t, result.ResponseFactsKnown)
		require.True(t, result.UsagePresent)
		require.Equal(t, stream == "true", result.TerminalSeen)
		require.Equal(t, stream == "true", result.TerminalValid)
		require.Equal(t, 10, result.Usage.InputTokens)
		require.Equal(t, 5, result.Usage.OutputTokens)
	}
}
