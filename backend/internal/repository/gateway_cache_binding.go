package repository

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
)

var readSessionBindingScript = newStickyBindingScript(`
local owner = redis.call('GET', KEYS[1])
if not owner then return nil end
local generation = redis.call('GET', KEYS[2])
if not generation then
  generation = ARGV[1]
  redis.call('SET', KEYS[2], generation)
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl >= 0 then redis.call('PEXPIRE', KEYS[2], ttl) end
end
return {owner, generation}
`)

func (c *gatewayCache) GetSessionBinding(ctx context.Context, groupID int64, sessionHash string) (service.StickySessionBinding, error) {
	values, err := c.runStickyBinding(ctx, readSessionBindingScript, sessionBindingKeys(groupID, sessionHash), uuid.NewString()).StringSlice()
	if errors.Is(err, redis.Nil) {
		return service.StickySessionBinding{}, service.ErrStickySessionNotFound
	}
	if err != nil {
		return service.StickySessionBinding{}, err
	}
	owner, err := strconv.ParseInt(values[0], 10, 64)
	return service.StickySessionBinding{AccountID: owner, Generation: values[1]}, err
}

// The primary is authoritative. If an alias exists, both halves must still
// describe the generation observed together by ResolveSessionBinding.
const bindingAliasMatchesLua = `
local function aliasMatches()
  if #KEYS < 4 then return true end
  local alias = redis.call('GET', KEYS[3])
  return not alias or (alias == ARGV[1] and redis.call('GET', KEYS[4]) == ARGV[2])
end
`

var commitSessionBindingScript = newStickyBindingScript(bindingAliasMatchesLua + `
local bindingKeys = tonumber(ARGV[7])
local owner = redis.call('GET', KEYS[1])
local observed = redis.call('GET', KEYS[2]) or ''
if ARGV[1] == '0' then
  if owner then return {'binding_changed', observed, ''} end
  if bindingKeys == 4 and redis.call('EXISTS', KEYS[3]) == 1 then
    return {'binding_changed', redis.call('GET', KEYS[4]) or '', ''}
  end
elseif owner ~= ARGV[1] or observed ~= ARGV[2] or (bindingKeys == 4 and not aliasMatches()) then
  return {'binding_changed', observed, ''}
end
if ARGV[9] == '1' then
  local expiry = tonumber(redis.call('ZSCORE', KEYS[#KEYS-1], ARGV[3]))
  if expiry then
    local now = tonumber(ARGV[11])
    local reset = tonumber(ARGV[10])
    local written = tonumber(redis.call('HGET', KEYS[#KEYS], ARGV[3])) or 0
    if expiry >= now and written >= reset then return {'target_avoided', observed, ''} end
  end
end
if ARGV[8] == '1' then
  local ztype = redis.call('TYPE', KEYS[bindingKeys + 1]).ok
  local htype = redis.call('TYPE', KEYS[bindingKeys + 2]).ok
  if (ztype ~= 'none' and ztype ~= 'zset') or (htype ~= 'none' and htype ~= 'hash') then
    return redis.error_reply('invalid sticky failure scope type')
  end
end
redis.call('SET', KEYS[1], ARGV[3], 'PX', ARGV[5])
redis.call('SET', KEYS[2], ARGV[4], 'PX', ARGV[5])
if bindingKeys == 4 and (ARGV[12] == '1' or redis.call('EXISTS', KEYS[3]) == 1) then
  redis.call('SET', KEYS[3], ARGV[3], 'PX', ARGV[6])
  redis.call('SET', KEYS[4], ARGV[4], 'PX', ARGV[6])
end
if ARGV[8] == '1' then
  redis.call('ZREM', KEYS[bindingKeys + 1], ARGV[3])
  redis.call('HDEL', KEYS[bindingKeys + 2], ARGV[3])
end
return {'committed', observed, ARGV[4]}
`)

func (c *gatewayCache) CommitSessionBinding(ctx context.Context, groupID int64, sessionHash string, expected service.StickySessionBinding, target int64, ttl time.Duration, options service.BindingCommitOptions) (service.BindingCommitResult, error) {
	if expected.AccountID < 0 || (expected.AccountID == 0) != (expected.Generation == "") || target <= 0 || sessionHash == "" || ttl.Milliseconds() <= 0 {
		return service.BindingCommitResult{Status: service.BindingCommitError}, errors.New("invalid versioned sticky binding replacement")
	}
	if expected.AccountID == 0 && expected.LegacyKey != "" && !expected.BothKeysMissing {
		return service.BindingCommitResult{Status: service.BindingChanged}, nil
	}
	keys := bindingKeysWithAlias(groupID, sessionHash, expected)
	bindingKeys := len(keys)
	for _, scope := range []string{options.FailureScope, options.RejectScope} {
		if scope != "" {
			keys = append(keys, sessionKey(resilienceSessionAvoidPrefix, groupID, scope), sessionKey(resilienceSessionAvoidWrittenPrefix, groupID, scope))
		}
	}
	values, err := c.runStickyBinding(ctx, commitSessionBindingScript, keys, expected.AccountID, expected.Generation, target, uuid.NewString(),
		ttl.Milliseconds(), min(ttl, 10*time.Minute).Milliseconds(), bindingKeys, options.FailureScope != "", options.RejectScope != "", avoidResetMillis([]time.Time{options.TargetResetAt}), time.Now().UnixMilli(), options.CreateAlias).StringSlice()
	if err != nil {
		return service.BindingCommitResult{Status: service.BindingCommitError}, err
	}
	return service.BindingCommitResult{Status: service.BindingCommitStatus(values[0]), ObservedGen: values[1], NewGen: values[2]}, nil
}

const requireBindingLua = bindingAliasMatchesLua + `
if redis.call('GET', KEYS[1]) ~= ARGV[1] or redis.call('GET', KEYS[2]) ~= ARGV[2] or
   (#KEYS == 4 and not aliasMatches()) then return 0 end
`

var renewObservedBinding = newStickyBindingScript(requireBindingLua + `
redis.call('PEXPIRE', KEYS[1], ARGV[3])
redis.call('PEXPIRE', KEYS[2], ARGV[3])
if #KEYS == 4 and (ARGV[5] == '1' or redis.call('EXISTS', KEYS[3]) == 1) then
  redis.call('SET', KEYS[3], ARGV[1], 'PX', ARGV[4])
  redis.call('SET', KEYS[4], ARGV[2], 'PX', ARGV[4])
end
return 1
`)

var deleteObservedBinding = newStickyBindingScript(requireBindingLua + `
redis.call('DEL', KEYS[1], KEYS[2])
if #KEYS == 4 then redis.call('DEL', KEYS[3], KEYS[4]) end
return 1
`)

func bindingKeysWithAlias(group int64, key string, expected service.StickySessionBinding) []string {
	keys := sessionBindingKeys(group, key)
	if expected.LegacyKey != "" && expected.LegacyKey != key {
		keys = append(keys, sessionBindingKeys(group, expected.LegacyKey)...)
	}
	return keys
}

func (c *gatewayCache) RefreshSessionBinding(ctx context.Context, group int64, key string, expected service.StickySessionBinding, ttl time.Duration, createAlias bool) (bool, error) {
	if key == "" || expected.AccountID <= 0 || expected.Generation == "" || ttl.Milliseconds() <= 0 {
		return false, errors.New("invalid sticky binding renewal")
	}
	n, err := c.runStickyBinding(ctx, renewObservedBinding, bindingKeysWithAlias(group, key, expected), expected.AccountID, expected.Generation, ttl.Milliseconds(), min(ttl, 10*time.Minute).Milliseconds(), createAlias).Int()
	return n == 1, err
}

func (c *gatewayCache) DeleteSessionBinding(ctx context.Context, group int64, key string, expected service.StickySessionBinding) (bool, error) {
	if key == "" || expected.AccountID <= 0 || expected.Generation == "" {
		return false, errors.New("invalid sticky binding deletion")
	}
	n, err := c.runStickyBinding(ctx, deleteObservedBinding, bindingKeysWithAlias(group, key, expected), expected.AccountID, expected.Generation).Int()
	return n == 1, err
}

var _ service.StickyBindingCache = (*gatewayCache)(nil)
var _ service.OpenAIStickyVersionedCache = (*gatewayCache)(nil)

// The failure and the binding check share one Redis operation, so a late
// failure cannot resurrect avoidance after a newer binding generation.
const checkFailureBindingLua = `
if redis.call('GET', KEYS[2]) ~= ARGV[4] or redis.call('GET', KEYS[3]) ~= ARGV[5] then return 0 end
`

var recordSessionBindingFailureScript = newStickyBindingScript(checkFailureBindingLua + resilienceAvoidArgsLua + resilienceAvoidStoreLua)

// Store the reset cutoff alongside this account's first-output metadata. A
// delayed writer may still carry the reset snapshot from the preceding window.
var recordFirstOutputAvoidScript = newStickyBindingScript(checkFailureBindingLua + resilienceAvoidArgsLua + `
 local resetField = 'r:' .. ARGV[1]
 reset = math.max(tonumber(redis.call('HGET', KEYS[#KEYS], resetField) or '0'), reset)
 if stamp < reset then return 0 end
 stamp = math.max(written, stamp)
 if reset > 0 then redis.call('HSET', KEYS[#KEYS], resetField, reset) end
` + resilienceAvoidStoreLua)

func (c *gatewayCache) RecordSessionBindingFailure(ctx context.Context, groupID int64, bindingKey, avoidSession string, expected service.StickySessionBinding, target int64, ttl time.Duration, resetAt ...time.Time) (int64, error) {
	if expected.AccountID <= 0 || expected.Generation == "" || target <= 0 || bindingKey == "" || avoidSession == "" || ttl <= 0 {
		return 0, errors.New("invalid versioned sticky binding failure")
	}
	keys := append([]string{sessionKey(resilienceSessionAvoidPrefix, groupID, avoidSession)}, sessionBindingKeys(groupID, bindingKey)...)
	keys = append(keys, sessionKey(resilienceSessionAvoidWrittenPrefix, groupID, avoidSession))
	now := time.Now()
	script := recordSessionBindingFailureScript
	if strings.HasPrefix(avoidSession, "first_output:") {
		script = recordFirstOutputAvoidScript
	}
	return c.runStickyBinding(ctx, script, keys, target, now.Add(ttl).UnixMilli(), now.UnixMilli(), expected.AccountID, expected.Generation, avoidResetMillis(resetAt)).Int64()
}
