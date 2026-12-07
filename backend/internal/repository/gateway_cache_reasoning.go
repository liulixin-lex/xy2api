package repository

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
)

const (
	reasoningContentPrefix       = "xy:enc:rtext:"
	legacyReasoningContentPrefix = "reasoning_content:"
	reasoningContentTTL          = 7 * 24 * time.Hour
	reasoningContentConflict     = "!"
)

var (
	errReasoningCacheUnavailable = errors.New("gateway cache unavailable")
	errInvalidReasoningContent   = errors.New("invalid cached reasoning content")
)

var _ service.ResponsesReasoningCache = (*gatewayCache)(nil)

func reasoningContentRedisKey(key service.ReasoningContentKey) string {
	return reasoningContentPrefix + hex.EncodeToString(key[:])
}

// Compare and write in one Redis operation. Keep a conflicting entry unusable
// for an entire TTL after the conflict is first observed.
var setReasoningContentScript = redis.NewScript(`
local current = redis.call('GET', KEYS[1])
if current == ARGV[2] then return 0 end
if current and current ~= ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[3])
return 1
`)

func (c *gatewayCache) SetReasoningContent(ctx context.Context, key service.ReasoningContentKey, parts []string) error {
	if c == nil || c.rdb == nil {
		return errReasoningCacheUnavailable
	}
	if key == (service.ReasoningContentKey{}) || !apicompat.ReasoningCachePartsFit(parts) {
		return nil
	}
	value, err := json.Marshal(parts)
	if err != nil {
		return err
	}
	stored, err := setReasoningContentScript.Run(ctx, c.rdb, []string{reasoningContentRedisKey(key)}, value, reasoningContentConflict, reasoningContentTTL.Milliseconds()).Int()
	if err == nil && stored == 0 {
		return service.ErrReasoningContentConflict
	}
	return err
}

// Check each value's length atomically with the read. The result ends at the
// first value that would exceed the remaining serialized byte allowance.
const getReasoningContentsScript = `
local remaining = tonumber(ARGV[1])
local scoped = ARGV[2] == 'scoped'
local results = {}
for i, key in ipairs(KEYS) do
  if remaining == 0 then break end
  local size = redis.pcall('STRLEN', key)
  local value = size
  if type(size) == 'number' then
    if size > remaining then break end
    if size == 0 and scoped then
      local exists = redis.pcall('EXISTS', key)
      if exists == 0 then value = false
      elseif type(exists) == 'table' then value = exists
      else value = '' end
    elseif size == 0 then
      value = false
    else
      value = redis.pcall('GET', key)
      if type(value) == 'string' then remaining = remaining - #value end
    end
  end
  results[i] = value
end
return results
`

func (c *gatewayCache) GetReasoningContents(ctx context.Context, keys []service.ReasoningContentKey, budget *service.ReasoningCacheReadBytes) map[service.ReasoningContentKey]service.ReasoningContentResult {
	results := make(map[service.ReasoningContentKey]service.ReasoningContentResult, len(keys))
	var redisKeys []string
	var requested []service.ReasoningContentKey
	for _, key := range keys {
		if key != (service.ReasoningContentKey{}) {
			redisKeys = append(redisKeys, reasoningContentRedisKey(key))
			requested = append(requested, key)
		}
	}
	values, err := c.readReasoningContents(ctx, redisKeys, budget, "scoped")
	if err != nil {
		for _, key := range requested {
			results[key] = service.ReasoningContentResult{Err: err}
		}
		return results
	}
	for i, value := range values {
		if value != nil {
			results[requested[i]] = decodeReasoningContent(value)
		}
	}
	return results
}

func decodeReasoningContent(reply any) service.ReasoningContentResult {
	if err, ok := reply.(error); ok {
		return service.ReasoningContentResult{Err: err}
	}
	value, ok := reply.(string)
	if value == reasoningContentConflict {
		return service.ReasoningContentResult{Err: service.ErrReasoningContentConflict}
	}
	var parts []string
	if ok && utf8.ValidString(value) &&
		json.Unmarshal([]byte(value), &parts) == nil && apicompat.ReasoningCachePartsFit(parts) {
		return service.ReasoningContentResult{Parts: parts}
	}
	return service.ReasoningContentResult{Err: errInvalidReasoningContent}
}

// GetLegacyReasoningContents reads the previous plain-string format. Its
// existing expiration is preserved by a read-only Redis script.
func (c *gatewayCache) GetLegacyReasoningContents(ctx context.Context, itemIDs []string, budget *service.ReasoningCacheReadBytes) map[string]string {
	var redisKeys, requested []string
	for _, itemID := range itemIDs {
		if id := strings.TrimSpace(itemID); id != "" {
			redisKeys = append(redisKeys, legacyReasoningContentPrefix+id)
			requested = append(requested, itemID)
		}
	}
	values, err := c.readReasoningContents(ctx, redisKeys, budget, "legacy")
	if err != nil {
		return nil
	}
	results := make(map[string]string, len(values))
	for i, reply := range values {
		if value, ok := reply.(string); ok && value != "" {
			results[requested[i]] = value
		}
	}
	return results
}

func (c *gatewayCache) readReasoningContents(ctx context.Context, keys []string, budget *service.ReasoningCacheReadBytes, namespace string) ([]any, error) {
	if len(keys) == 0 || budget.Remaining == 0 {
		return nil, nil
	}
	if c == nil || c.rdb == nil {
		return nil, errReasoningCacheUnavailable
	}
	values, err := c.rdb.EvalRO(ctx, getReasoningContentsScript, keys, budget.Remaining, namespace).Slice()
	if err != nil {
		return nil, err
	}
	if len(values) < len(keys) {
		budget.Remaining = 0
	} else {
		for _, value := range values {
			if text, ok := value.(string); ok {
				budget.Remaining -= len(text)
			}
		}
	}
	return values, nil
}
