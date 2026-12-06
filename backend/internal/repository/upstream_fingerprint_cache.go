package repository

import (
	"context"
	"errors"
	"time"

	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
)

type upstreamFingerprintCache struct {
	client *redis.Client
}

func NewUpstreamFingerprintCache(client *redis.Client) service.UpstreamFingerprintCache {
	return &upstreamFingerprintCache{client: client}
}

func upstreamFingerprintKey(host string) string {
	return "xy:upstream:fp:{" + host + "}"
}

func (c *upstreamFingerprintCache) Reserve(ctx context.Context, host string, interval time.Duration) (bool, error) {
	// A reservation lives for the full interval, independent of the result
	// and of any process finishing or giving up its current probe.
	return c.client.SetNX(ctx, upstreamFingerprintKey(host)+":probe", "1", interval).Result()
}

func (c *upstreamFingerprintCache) Read(ctx context.Context, host string) ([]byte, error) {
	raw, err := c.client.Get(ctx, upstreamFingerprintKey(host)).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	}
	return raw, err
}

func (c *upstreamFingerprintCache) Write(ctx context.Context, host string, value []byte, ttl time.Duration) error {
	return c.client.Set(ctx, upstreamFingerprintKey(host), value, ttl).Err()
}
