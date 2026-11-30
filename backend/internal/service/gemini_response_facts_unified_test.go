package service

import (
	"context"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestUnifiedGeminiResponseFacts(t *testing.T) {
	var f geminiObservedFacts
	f.observe([]byte(`{"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":3}}`), "sse")
	require.True(t, f.usagePresent)
	require.False(t, f.terminalSeen)
	f.observe([]byte(`{"response":{"candidates":[{"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":4}}}`), "sse")
	require.True(t, f.terminalSeen)
	require.True(t, f.terminalValid)
	require.Equal(t, "upstream_sse_terminal", f.source)
	g := &geminiAttempt{parent: context.Background(), facts: f}
	out := &ForwardResult{}
	g.finishFacts(nil, nil, out)
	require.True(t, out.ResponseFactsKnown)
	require.True(t, out.UsagePresent)
	require.Equal(t, 0, out.Usage.InputTokens, "observation must not rewrite metering")
}

func TestUnifiedGeminiFactsZeroMissingAndDone(t *testing.T) {
	var missing geminiObservedFacts
	missing.observe([]byte("[DONE]"), "sse")
	require.False(t, missing.known)
	require.False(t, missing.terminalSeen)
	missing.observe([]byte(`{"candidates":[{"finishReason":"STOP"}]}`), "json")
	require.True(t, missing.known)
	require.False(t, missing.usagePresent)
	require.Equal(t, "missing", missing.source)
	var zero geminiObservedFacts
	zero.observe([]byte(`{"usageMetadata":{"promptTokenCount":0},"candidates":[{"finishReason":"STOP"}]}`), "json")
	require.True(t, zero.usagePresent)
	require.False(t, zero.terminalValid)
}
