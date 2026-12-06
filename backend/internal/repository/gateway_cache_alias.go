package repository

import (
	"context"
	"errors"
	"strconv"

	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
)

// With compatibility disabled, a known alias can fence creation without
// participating in ordinary reads or writes to an existing primary.
func (c *gatewayCache) SessionBindingKeysMissing(ctx context.Context, group int64, primary, legacy string) (bool, error) {
	n, err := c.rdb.Exists(ctx, buildSessionKey(group, primary), buildSessionKey(group, legacy)).Result()
	return n == 0 && err == nil, err
}

// Read/adopt the primary and reconcile an existing alias in one operation.
// Adoption preserves the remaining lifetime, so reading is not an idle reset.
var resolveSessionBindingScript = redis.NewScript(`
local owner = redis.call('GET', KEYS[1])
local legacy = redis.call('GET', KEYS[3])
if not owner then
  if not legacy then return nil end
  if ARGV[2] ~= '1' then return {} end
  owner = legacy
  local ttl = redis.call('PTTL', KEYS[3])
  redis.call('SET', KEYS[1], owner)
  redis.call('SET', KEYS[2], ARGV[1])
  if ttl >= 0 then
    redis.call('PEXPIRE', KEYS[1], ttl)
    redis.call('PEXPIRE', KEYS[2], ttl)
  end
end
local generation = redis.call('GET', KEYS[2])
local ttl = redis.call('PTTL', KEYS[1])
if not generation then
  generation = ARGV[1]
  redis.call('SET', KEYS[2], generation)
  if ttl >= 0 then redis.call('PEXPIRE', KEYS[2], ttl) end
end
if legacy then
  local aliasTTL = redis.call('PTTL', KEYS[3])
  if ttl >= 0 and (aliasTTL < 0 or ttl < aliasTTL) then aliasTTL = ttl end
  redis.call('SET', KEYS[3], owner)
  redis.call('SET', KEYS[4], generation)
  if aliasTTL >= 0 then
    redis.call('PEXPIRE', KEYS[3], aliasTTL)
    redis.call('PEXPIRE', KEYS[4], aliasTTL)
  end
end
return {owner, generation}
`)

func (c *gatewayCache) ResolveSessionBinding(ctx context.Context, group int64, primary, legacy string, fallback bool) (service.StickySessionBinding, error) {
	flag := 0
	if fallback {
		flag = 1
	}
	keys := append(sessionBindingKeys(group, primary), sessionBindingKeys(group, legacy)...)
	values, err := resolveSessionBindingScript.Run(ctx, c.rdb, keys, uuid.NewString(), flag).StringSlice()
	if errors.Is(err, redis.Nil) {
		return service.StickySessionBinding{BothKeysMissing: true, LegacyKey: legacy}, service.ErrStickySessionNotFound
	}
	if err != nil {
		return service.StickySessionBinding{}, err
	}
	if len(values) == 0 {
		// A legacy-only owner was observed but fallback is disabled.
		return service.StickySessionBinding{LegacyKey: legacy}, service.ErrStickySessionNotFound
	}
	owner, err := strconv.ParseInt(values[0], 10, 64)
	binding := service.StickySessionBinding{AccountID: owner, Generation: values[1], LegacyKey: legacy}
	return binding, err
}

var _ service.OpenAIStickyAliasCache = (*gatewayCache)(nil)
