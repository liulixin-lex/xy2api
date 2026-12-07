package testutil

import (
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/liulixin-lex/xy2api/internal/repository"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
)

// NewRedisGatewayCache returns a real Redis-backed gateway cache for tests.
func NewRedisGatewayCache(t *testing.T) service.GatewayCache {
	t.Helper()

	return NewRedisGatewayCacheAt(t, miniredis.RunT(t).Addr())
}

// NewRedisGatewayCacheAt connects the repository implementation to a test
// server. Optional hooks can count its command round trips.
func NewRedisGatewayCacheAt(t *testing.T, addr string, hooks ...redis.Hook) service.GatewayCache {
	t.Helper()
	client := redis.NewClient(&redis.Options{Addr: addr})
	t.Cleanup(func() { _ = client.Close() })
	for _, hook := range hooks {
		client.AddHook(hook)
	}
	return repository.NewGatewayCache(client)
}
