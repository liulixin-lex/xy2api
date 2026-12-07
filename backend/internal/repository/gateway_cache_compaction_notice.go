package repository

import (
	"context"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"
)

const compactionNoticeRuleVersion = 1

func (c *gatewayCache) GetCompactionNotice(ctx context.Context, key string) (string, error) {
	fields, err := c.rdb.HMGet(ctx, key, "st", "rv").Result()
	if err != nil {
		return "", err
	}
	if fields[1] != fmt.Sprint(compactionNoticeRuleVersion) {
		return "", nil
	}
	state, _ := fields[0].(string)
	return state, nil
}

var recordCompactionNotice = redis.NewScript(`
local state = ARGV[1]
if redis.call('HGET', KEYS[1], 'rv') ~= ARGV[4] then
  redis.call('DEL', KEYS[1])
elseif redis.call('HGET', KEYS[1], 'st') == 'informed' then
  state = 'informed'
end
redis.call('HSETNX', KEYS[1], 't0', ARGV[2])
redis.call('HSET', KEYS[1], 'st', state, 't1', ARGV[2], 'rv', ARGV[4])
redis.call('HINCRBY', KEYS[1], 'n', 1)
return redis.call('EXPIRE', KEYS[1], ARGV[3])
`)

func (c *gatewayCache) RecordCompactionNotice(ctx context.Context, key, state string, ttl time.Duration, now time.Time) error {
	return recordCompactionNotice.Run(ctx, c.rdb, []string{key}, state, now.UnixMilli(), int64(ttl/time.Second), compactionNoticeRuleVersion).Err()
}

var refreshCompactionNotice = redis.NewScript(`
if redis.call('HGET', KEYS[1], 'rv') == ARGV[2] and redis.call('HGET', KEYS[1], 'st') == 'informed' then
  return redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return 0
`)

func (c *gatewayCache) RefreshCompactionNotice(ctx context.Context, key string, ttl time.Duration) (bool, error) {
	return refreshCompactionNotice.Run(ctx, c.rdb, []string{key}, int64(ttl/time.Second), compactionNoticeRuleVersion).Bool()
}
