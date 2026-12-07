//go:build unit

package repository

import (
	"context"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

func TestGatewayCacheCompactionNotice(t *testing.T) {
	cache, redis := collabBoundaryRedis(t)
	ctx := context.Background()
	key := "xy:enc:cmpnotice:00000000000000000000000000000000"
	now := time.Unix(1800000000, 0)
	const ttl = time.Hour

	state, err := cache.GetCompactionNotice(ctx, key)
	require.NoError(t, err)
	require.Empty(t, state)
	require.NoError(t, cache.RecordCompactionNotice(ctx, key, "notified_stream", ttl, now))
	state, err = cache.GetCompactionNotice(ctx, key)
	require.NoError(t, err)
	require.Equal(t, "notified_stream", state)
	refreshed, err := cache.RefreshCompactionNotice(ctx, key, ttl)
	require.NoError(t, err)
	require.False(t, refreshed)

	redis.FastForward(time.Minute)
	require.NoError(t, cache.RecordCompactionNotice(ctx, key, "informed", ttl, now.Add(time.Minute)))
	require.NoError(t, cache.RecordCompactionNotice(ctx, key, "notified_stream", ttl, now.Add(2*time.Minute)))
	state, err = cache.GetCompactionNotice(ctx, key)
	require.NoError(t, err)
	require.Equal(t, "informed", state, "a concurrent stream notice cannot undo an HTTP notice")
	require.Equal(t, "3", redis.HGet(key, "n"))
	require.Equal(t, "1800000000000", redis.HGet(key, "t0"))
	require.Equal(t, "1800000120000", redis.HGet(key, "t1"))
	redis.FastForward(2 * time.Minute)
	require.Equal(t, 58*time.Minute, redis.TTL(key), "reading state cannot refresh it")
	refreshed, err = cache.RefreshCompactionNotice(ctx, key, ttl)
	require.NoError(t, err)
	require.True(t, refreshed)
	require.Equal(t, ttl, redis.TTL(key))
	redis.FastForward(ttl)
	state, err = cache.GetCompactionNotice(ctx, key)
	require.NoError(t, err)
	require.Empty(t, state)
}

func TestGatewayCacheCompactionGrantDoesNotConsumeUnconfirmedGrant(t *testing.T) {
	cache, redis := collabBoundaryRedis(t)
	grant := resilience.LossyGrant{GroupID: 3, Category: resilience.LossyGrantCompactionOmit, MaxCount: 1, Version: 1, ExpiresAt: time.Now().Add(time.Minute)}
	taken, err := cache.TakeLossyGrantUse(context.Background(), grant)
	require.NoError(t, err)
	require.False(t, taken)
	require.Empty(t, redis.Keys())
}
