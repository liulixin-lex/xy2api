//go:build unit

package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestForwardResponses_DeepSeekChatFallbackKeepsCachedReasoningContent(t *testing.T) {
	body := deepSeekChatHistoryWithEncryptedReasoning()
	c := newDeepSeekChatFallbackContext(t, body)
	c.Set("api_key", &APIKey{ID: 7})
	c.Request.Header.Set("Session-Id", "session-cache-hit")
	upstream := newOKChatCompletionsUpstream("rid_ds_rc_cached", deepSeekChatFallbackOKBody)
	cache := &reasoningRecordingCache{}
	svc := &OpenAIGatewayService{
		cfg:          deepSeekChatFallbackTestConfig(),
		httpUpstream: upstream,
		cache:        cache,
	}

	svc.cfg.JWT.Secret = "fixture-reasoning-cache-secret"
	key := svc.responsesReasoningCache(c.Request.Context(), c, body).key("item_enc1")
	cache.sets = map[ReasoningContentKey][]string{key: {"cached thinking"}}

	result, err := svc.Forward(context.Background(), c, openaiPlatformDeepSeekAccount(), body)
	require.NoError(t, err)
	require.NotNil(t, result)
	require.Equal(t, "cached thinking", gjson.GetBytes(upstream.lastBody, "messages.0.reasoning_content").String())
}
