package repository

import (
	"context"
	"github.com/alicebob/miniredis/v2"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
	"os"
	"testing"
	"time"
)

func TestF15BackgroundStore(t *testing.T) {
	opts := redis.Options{}
	if sock := os.Getenv("F15_TEST_REDIS_SOCKET"); sock != "" {
		opts.Network = "unix"
		opts.Addr = sock
	} else {
		mini := miniredis.RunT(t)
		opts.Addr = mini.Addr()
	}
	db := redis.NewClient(&opts)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	reader := redis.NewClient(&opts)
	t.Cleanup(func() { require.NoError(t, reader.Close()) })
	c := &gatewayCache{rdb: db}
	cold := &gatewayCache{rdb: reader}
	ctx := context.Background()
	b := service.BackgroundBinding{ID: "resp_private_fixture", User: 3, Group: 2, Account: 5, Key: 9, Product: "openai", Model: "fixture", Generation: "test"}
	require.NoError(t, c.CreateBackground(ctx, b, "queued"))
	other := b
	other.User++
	require.ErrorIs(t, c.CreateBackground(ctx, other, "queued"), service.ErrBackgroundConflict)
	require.NoError(t, db.PExpire(ctx, backgroundKey(b.ID), time.Minute).Err())
	for _, v := range []string{"in_progress", "cancelled", "cancelled"} {
		require.NoError(t, c.AdvanceBackground(ctx, b, v))
	}
	require.ErrorIs(t, c.AdvanceBackground(ctx, b, "completed"), service.ErrBackgroundConflict)
	require.ErrorIs(t, c.AdvanceBackground(ctx, other, "cancelled"), service.ErrBackgroundConflict)
	got, state, err := cold.ReadBackground(ctx, b.ID)
	require.NoError(t, err)
	require.Equal(t, b, got)
	require.Equal(t, "cancelled", state)
	ttl := db.PTTL(ctx, backgroundKey(b.ID)).Val()
	require.Positive(t, ttl)
	require.LessOrEqual(t, ttl, time.Minute)
	require.NoError(t, db.PExpire(ctx, backgroundKey(b.ID), 0).Err())
	require.ErrorIs(t, c.AdvanceBackground(ctx, b, "completed"), service.ErrBackgroundMissing)
	t.Log("queued -> in_progress -> cancelled; cold reader preserves owner; conflict and expiry rejected")
}
