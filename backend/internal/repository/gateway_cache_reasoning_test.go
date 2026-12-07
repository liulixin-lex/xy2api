package repository

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
)

func TestGatewayCacheReasoningContent(t *testing.T) {
	mr := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = client.Close() })
	cache, ok := NewGatewayCache(client).(service.ResponsesReasoningCache)
	require.True(t, ok)
	ctx := context.Background()

	first, otherTenant, invalid, conflicted := service.ReasoningContentKey{1}, service.ReasoningContentKey{2}, service.ReasoningContentKey{3}, service.ReasoningContentKey{4}
	legacyKey := "reasoning_content:item_abc"
	require.NoError(t, client.Set(ctx, legacyKey, "legacy\nreasoning", reasoningContentTTL).Err())
	mr.FastForward(2 * time.Hour)
	legacyTTL := mr.TTL(legacyKey)
	require.Equal(t, map[string]string{" item_abc ": "legacy\nreasoning"},
		cache.GetLegacyReasoningContents(ctx, []string{" item_abc ", "missing", " "}, fullReasoningReadBudget()))
	require.NoError(t, cache.SetReasoningContent(ctx, service.ReasoningContentKey{}, []string{"no scoped key"}))
	require.NoError(t, cache.SetReasoningContent(ctx, first, nil))
	require.Empty(t, cache.GetReasoningContents(ctx, []service.ReasoningContentKey{first}, fullReasoningReadBudget()))
	parts := []string{"  first\t\n", "", "   ", "second\r\n"}
	require.NoError(t, cache.SetReasoningContent(ctx, first, parts))
	require.NoError(t, cache.SetReasoningContent(ctx, first, parts))
	require.Equal(t, reasoningContentTTL, mr.TTL(reasoningContentRedisKey(first)))
	require.ElementsMatch(t, []string{legacyKey, reasoningContentRedisKey(first)}, mr.Keys())
	legacy, err := mr.Get(legacyKey)
	require.NoError(t, err)
	require.Equal(t, "legacy\nreasoning", legacy)
	require.Equal(t, legacyTTL, mr.TTL(legacyKey))

	// Changing only the native boundaries also makes the value ambiguous.
	require.NoError(t, cache.SetReasoningContent(ctx, conflicted, []string{"first", "second"}))
	require.ErrorIs(t, cache.SetReasoningContent(ctx, conflicted, []string{"firstsecond"}), service.ErrReasoningContentConflict)
	require.ErrorIs(t, cache.SetReasoningContent(ctx, conflicted, []string{"first", "second"}), service.ErrReasoningContentConflict)
	require.NoError(t, client.LPush(ctx, reasoningContentRedisKey(invalid), "wrong type").Err())

	results := cache.GetReasoningContents(ctx, []service.ReasoningContentKey{first, otherTenant, invalid, conflicted}, fullReasoningReadBudget())
	require.Equal(t, service.ReasoningContentResult{Parts: parts}, results[first])
	require.NotContains(t, results, otherTenant)
	require.Error(t, results[invalid].Err)
	require.ErrorIs(t, results[conflicted].Err, service.ErrReasoningContentConflict)
	require.Empty(t, results[conflicted].Parts)
	mr.FastForward(reasoningContentTTL)
	require.Empty(t, cache.GetReasoningContents(ctx, []service.ReasoningContentKey{first, conflicted}, fullReasoningReadBudget()))
	require.Empty(t, cache.GetLegacyReasoningContents(ctx, []string{"item_abc"}, fullReasoningReadBudget()))
	require.NoError(t, cache.SetReasoningContent(ctx, conflicted, parts))
}

func TestGatewayCacheReasoningContentConcurrentConflict(t *testing.T) {
	mr := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = client.Close() })
	cache, ok := NewGatewayCache(client).(service.ResponsesReasoningCache)
	require.True(t, ok)
	ctx := context.Background()
	key := service.ReasoningContentKey{1}
	var writers sync.WaitGroup
	errs := make(chan error, 2)
	for _, text := range []string{"first", "second"} {
		writers.Go(func() { errs <- cache.SetReasoningContent(ctx, key, []string{text}) })
	}
	writers.Wait()
	close(errs)
	var conflicts int
	for err := range errs {
		if err != nil {
			require.ErrorIs(t, err, service.ErrReasoningContentConflict)
			conflicts++
		}
	}
	require.Equal(t, 1, conflicts)
	require.ErrorIs(t, cache.GetReasoningContents(ctx, []service.ReasoningContentKey{key}, fullReasoningReadBudget())[key].Err, service.ErrReasoningContentConflict)
}

func TestGatewayCacheReasoningContentBounds(t *testing.T) {
	mr := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = client.Close() })
	cache, ok := NewGatewayCache(client).(service.ResponsesReasoningCache)
	require.True(t, ok)
	ctx := context.Background()
	key := service.ReasoningContentKey{1}
	part := strings.Repeat("a", 1<<20)
	oversized := make([]string, apicompat.ReasoningCacheMaxItemBytes/len(part)+1)
	for i := range oversized {
		oversized[i] = part
	}
	require.NoError(t, cache.SetReasoningContent(ctx, key, oversized))
	require.False(t, mr.Exists(reasoningContentRedisKey(key)))

	require.NoError(t, mr.Set(reasoningContentRedisKey(key), ""))
	require.ErrorIs(t, cache.GetReasoningContents(ctx, []service.ReasoningContentKey{key}, fullReasoningReadBudget())[key].Err, errInvalidReasoningContent)

	legacy := strings.Repeat("a", 128<<10) + "b"
	require.NoError(t, mr.Set("reasoning_content:large", legacy))
	require.Equal(t, legacy, cache.GetLegacyReasoningContents(ctx, []string{"large"}, fullReasoningReadBudget())["large"])

	// Preserve large items even when JSON has to escape every nonempty byte.
	valid := make([]string, 4097)
	valid[0] = strings.Repeat("\x00", len(legacy))
	mr.Del(reasoningContentRedisKey(key))
	require.NoError(t, cache.SetReasoningContent(ctx, key, valid))
	require.Equal(t, valid, cache.GetReasoningContents(ctx, []service.ReasoningContentKey{key}, fullReasoningReadBudget())[key].Parts)
}

func fullReasoningReadBudget() *service.ReasoningCacheReadBytes {
	return &service.ReasoningCacheReadBytes{Remaining: apicompat.ReasoningCacheMaxItemBytes}
}

func TestGatewayCacheReasoningContentBoundsBatchBeforeReply(t *testing.T) {
	mr := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: mr.Addr()})
	t.Cleanup(func() { _ = client.Close() })
	cache, ok := NewGatewayCache(client).(service.ResponsesReasoningCache)
	require.True(t, ok)
	ctx := t.Context()
	first, next, last := service.ReasoningContentKey{1}, service.ReasoningContentKey{2}, service.ReasoningContentKey{3}
	require.NoError(t, cache.SetReasoningContent(ctx, first, []string{"a"}))
	require.NoError(t, cache.SetReasoningContent(ctx, next, []string{"oversized"}))
	require.NoError(t, cache.SetReasoningContent(ctx, last, []string{"b"}))
	require.NoError(t, mr.Set("reasoning_content:keep", "old"))
	require.NoError(t, mr.Set("reasoning_content:too-large", "too long"))
	require.NoError(t, mr.Set("reasoning_content:skip", "x"))

	budget := &service.ReasoningCacheReadBytes{Remaining: 10}
	require.Equal(t, map[service.ReasoningContentKey]service.ReasoningContentResult{
		first: {Parts: []string{"a"}},
	}, cache.GetReasoningContents(ctx, []service.ReasoningContentKey{first, next, last}, budget))
	require.Zero(t, budget.Remaining)
	require.Empty(t, cache.GetLegacyReasoningContents(ctx, []string{"keep"}, budget))

	budget.Remaining = 10
	require.Len(t, cache.GetReasoningContents(ctx, []service.ReasoningContentKey{first}, budget), 1)
	require.Equal(t, 5, budget.Remaining)
	require.Equal(t, map[string]string{"keep": "old"},
		cache.GetLegacyReasoningContents(ctx, []string{"keep", "too-large", "skip"}, budget))
	require.Zero(t, budget.Remaining)

	budget.Remaining = 5
	require.Len(t, cache.GetReasoningContents(ctx, []service.ReasoningContentKey{first, next}, budget), 1)
	require.Zero(t, budget.Remaining)
}
