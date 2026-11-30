package repository

import (
	"context"
	"crypto/sha256"
	"fmt"
	"strconv"

	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
)

// These keys share the existing Redis instance and group-scoped legacy indexes.
// Work with the response id directly; session/thread inheritance is unrelated.
func openAIParentKeys(group int64, id string) []string {
	old := service.OpenAIParentLegacyKeys(id)
	return []string{fmt.Sprintf("openai:http-parent:%d:%x", group, sha256.Sum256([]byte(id))), buildSessionKey(group, old[0]), buildSessionKey(group, old[1]), buildSessionKey(group, old[2])}
}

const openAIParentLuaClock = `
local ts=redis.call('TIME')
local now=tonumber(ts[1])*1000+math.floor(tonumber(ts[2])/1000)
`

var readOpenAIParent = redis.NewScript(openAIParentLuaClock + `
local data=redis.call('HGET',KEYS[1],'data')
local account=redis.call('GET',KEYS[2]) or ''
local user=redis.call('GET',KEYS[3]) or ''
local key=redis.call('GET',KEYS[4]) or ''
if data and (account=='' or user=='' or key=='' or now >= tonumber(redis.call('HGET',KEYS[1],'expires_at'))) then return {'expired'} end
return {account,user,key,data or ''}
`)

func (c *gatewayCache) ReadOpenAIHTTPParent(ctx context.Context, group int64, id string) (service.OpenAIParentBinding, string, error) {
	var b service.OpenAIParentBinding
	row, err := readOpenAIParent.Run(ctx, c.rdb, openAIParentKeys(group, id)).StringSlice()
	if err != nil {
		return b, "", err
	}
	if len(row) == 1 && row[0] == "expired" {
		return b, "", service.ErrOpenAIParentExpired
	}
	if len(row) != 4 {
		return b, "", service.ErrOpenAIParentConflict
	}
	b.ID = id
	for i, dst := range []*int64{&b.Account, &b.User, &b.Key} {
		if row[i] != "" {
			n, err := strconv.ParseInt(row[i], 10, 64)
			if err != nil || n <= 0 {
				return b, "", service.ErrOpenAIParentConflict
			}
			*dst = n
		}
	}
	return b, row[3], nil
}

// Compare the live original bindings and both snapshots in one Redis operation.
// Integer ids are compared as decimal strings to preserve 64-bit precision.
var publishOpenAIParent = redis.NewScript(openAIParentLuaClock + `
local function bound(i,a)
 for j=0,2 do
  local value=redis.call('GET',KEYS[i+j]) or '0'
  if value~=ARGV[a+j] then return false end
 end
 return true
end
if not bound(2,1) then return 0 end
if #KEYS==8 then
 if not bound(6,5) or (redis.call('HGET',KEYS[5],'data') or '')~=ARGV[8] then return 0 end
 local expiry=redis.call('HGET',KEYS[5],'expires_at')
 if expiry and now>=tonumber(expiry) then return -1 end
end
local old=redis.call('HGET',KEYS[1],'data')
if old then
 if now>=tonumber(redis.call('HGET',KEYS[1],'expires_at')) then return -1 end
 if old==ARGV[4] then return 1 end
 return 0
end
local a=redis.call('PTTL',KEYS[2]); local u=redis.call('PTTL',KEYS[3]); local k=redis.call('PTTL',KEYS[4]); local ttl=math.min(a,u,k)
if ttl<=0 then return -1 end
redis.call('HSET',KEYS[1],'data',ARGV[4],'expires_at',string.format('%.0f',now+ttl))
redis.call('PEXPIRE',KEYS[1],math.max(a,u,k)+60000)
return 1
`)

func (c *gatewayCache) PublishOpenAIHTTPParent(ctx context.Context, group int64, child service.OpenAIParentBinding, data string, prev service.OpenAIParentBinding, previousData string) error {
	keys := openAIParentKeys(group, child.ID)
	args := []any{child.Account, child.User, child.Key, data}
	if prev.ID != "" {
		keys = append(keys, openAIParentKeys(group, prev.ID)...)
		args = append(args, prev.Account, prev.User, prev.Key, previousData)
	}
	result, err := publishOpenAIParent.Run(ctx, c.rdb, keys, args...).Int()
	if err != nil {
		return err
	}
	switch result {
	case 1:
		return nil
	case -1:
		return service.ErrOpenAIParentExpired
	default:
		return service.ErrOpenAIParentConflict
	}
}

var _ service.OpenAIHTTPParentCache = (*gatewayCache)(nil)
