//go:build unit

package repository

import (
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
)

func TestUpstreamFingerprintCacheSharedReservationAndTTL(t *testing.T) {
	store := miniredis.RunT(t)
	first := redis.NewClient(&redis.Options{Addr: store.Addr()})
	second := redis.NewClient(&redis.Options{Addr: store.Addr()})
	t.Cleanup(func() {
		_ = first.Close()
		_ = second.Close()
	})
	a, b := NewUpstreamFingerprintCache(first), NewUpstreamFingerprintCache(second)
	const host, interval, retention = "relay.example.test", 24 * time.Hour, 7 * 24 * time.Hour
	ctx := t.Context()
	raw, err := b.Read(ctx, host)
	require.NoError(t, err)
	require.Nil(t, raw)
	ok, err := a.Reserve(ctx, host, interval)
	require.NoError(t, err)
	require.True(t, ok)
	ok, err = b.Reserve(ctx, host, interval)
	require.NoError(t, err)
	require.False(t, ok)
	require.NoError(t, a.Write(ctx, host, []byte(`{"family":"unknown"}`), retention))
	require.Equal(t, retention, store.TTL(upstreamFingerprintKey(host)))
	store.FastForward(interval)
	ok, err = b.Reserve(ctx, host, interval)
	require.NoError(t, err)
	require.True(t, ok)
	raw, err = b.Read(ctx, host)
	require.NoError(t, err)
	require.Equal(t, `{"family":"unknown"}`, string(raw))
	store.FastForward(retention - interval)
	raw, err = a.Read(ctx, host)
	require.NoError(t, err)
	require.Nil(t, raw)
}
