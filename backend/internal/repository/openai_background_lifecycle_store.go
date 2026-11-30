package repository

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"

	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
)

var _ service.BackgroundStore = (*gatewayCache)(nil)

func backgroundKey(id string) string {
	return fmt.Sprintf("openai:background:v1:%x", sha256.Sum256([]byte(id)))
}
func (c *gatewayCache) BackgroundReady(ctx context.Context) error { return c.rdb.Ping(ctx).Err() }

var backgroundTransition = redis.NewScript(
	scriptBackgroundTransition)

const scriptBackgroundTransition = `
local binding=redis.call('HGET',KEYS[1],'binding')
if not binding then
 if ARGV[3]~='create' then return -1 end
 redis.call('HSET',KEYS[1],'binding',ARGV[1],'state',ARGV[2]); redis.call('EXPIRE',KEYS[1],86400); return 1
end
if binding~=ARGV[1] then return 0 end
local old=redis.call('HGET',KEYS[1],'state'); local new=ARGV[2]
if old==new then return 1 end
if ARGV[3]=='create' then return 0 end
if old=='queued' or (old=='in_progress' and new~='queued') then redis.call('HSET',KEYS[1],'state',new); return 1 end
if new=='queued' or new=='in_progress' then return 2 end
return 0
`

func (c *gatewayCache) backgroundWrite(ctx context.Context, b service.BackgroundBinding, state, op string) error {
	data, err := json.Marshal(b)
	if err != nil {
		return err
	}
	n, err := backgroundTransition.Run(ctx, c.rdb, []string{backgroundKey(b.ID)}, data, state, op).Int()
	if err != nil {
		return err
	}
	switch n {
	case 1:
		return nil
	case -1:
		return service.ErrBackgroundMissing
	case 2:
		return service.ErrBackgroundStale
	default:
		return service.ErrBackgroundConflict
	}
}
func (c *gatewayCache) CreateBackground(ctx context.Context, b service.BackgroundBinding, state string) error {
	return c.backgroundWrite(ctx, b, state, "create")
}
func (c *gatewayCache) AdvanceBackground(ctx context.Context, b service.BackgroundBinding, state string) error {
	return c.backgroundWrite(ctx, b, state, "advance")
}
func (c *gatewayCache) ReadBackground(ctx context.Context, id string) (b service.BackgroundBinding, state string, err error) {
	vals, err := c.rdb.HMGet(ctx, backgroundKey(id), "binding", "state").Result()
	if err != nil {
		return b, "", err
	}
	if vals[0] == nil && vals[1] == nil {
		return b, "", service.ErrBackgroundMissing
	}
	data, ok := vals[0].(string)
	state, ok2 := vals[1].(string)
	if !ok || !ok2 {
		return b, "", service.ErrBackgroundConflict
	}
	err = json.Unmarshal([]byte(data), &b)
	return b, state, err
}
