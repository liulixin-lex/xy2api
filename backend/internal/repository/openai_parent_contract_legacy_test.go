package repository

import (
	"context"
	"crypto/sha256"
	"fmt"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
)

// Uses only the pre-migration API, so exactly this test can run against the
// frozen baseline and the restored source. No running Redis is required.
func TestOpenAIParentLegacyProbe(t *testing.T) {
	ctx := context.Background()
	fixture := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: fixture.Addr()})
	defer func() { _ = client.Close() }()
	cache := NewGatewayCache(client)
	const group = 4
	const id = "resp_old"
	ttl := time.Minute
	writer := service.NewOpenAIWSStateStore(cache)
	require.NoError(t, writer.BindHTTPResponseOwner(ctx, group, id, 7, 10, ttl))
	require.NoError(t, writer.BindResponseAccount(ctx, group, id, 99, ttl))
	reader := service.NewOpenAIWSStateStore(cache)
	u, k, ok, err := reader.GetHTTPResponseOwner(ctx, group, id)
	require.NoError(t, err)
	require.True(t, ok)
	require.EqualValues(t, 7, u)
	require.EqualValues(t, 10, k)
	t.Logf("user=%d key=%d local-store=cold", u, k)
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte(id)))
	require.NoError(t, cache.DeleteSessionAccountID(ctx, group, "openai:http-response-owner:user:"+hash))
	u, k, ok, err = service.NewOpenAIWSStateStore(cache).GetHTTPResponseOwner(ctx, group, id)
	t.Logf("key-only user=%d key=%d found=%t error=%v", u, k, ok, err)
	fixture.FastForward(time.Minute)
	u, k, ok, err = reader.GetHTTPResponseOwner(ctx, group, id)
	t.Logf("after shared expiry user=%d key=%d found=%t error=%v", u, k, ok, err)
}
