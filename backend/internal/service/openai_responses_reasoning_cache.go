package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// ReasoningContentKey binds an authenticated API Key, the explicit session
// scope (or its absence), and a gateway-issued reasoning item ID.
type ReasoningContentKey [sha256.Size]byte

var ErrReasoningContentConflict = errors.New("conflicting cached reasoning content")

// ReasoningContentResult represents a present entry or a read error. A miss
// is omitted from the result map. ErrReasoningContentConflict identifies a conflict.
type ReasoningContentResult struct {
	Parts []string
	Err   error
}

type ResponsesReasoningCache interface {
	GetReasoningContents(ctx context.Context, keys []ReasoningContentKey, bytes *ReasoningCacheReadBytes) map[ReasoningContentKey]ReasoningContentResult
	GetLegacyReasoningContents(ctx context.Context, itemIDs []string, bytes *ReasoningCacheReadBytes) map[string]string
	SetReasoningContent(ctx context.Context, key ReasoningContentKey, parts []string) error
}

const (
	responsesReasoningCacheTimeout  = 2 * time.Second
	responsesReasoningReadBudgetKey = "openai_responses_reasoning_read_budget"
	responsesReasoningReadBatchSize = 64
	// Match the default 256 MiB request body limit so cache hydration cannot
	// add more text than could have arrived in an ordinary request.
	responsesReasoningMaxReadBytes = 256 << 20
)

// ReasoningCacheReadBytes budgets Redis value bytes across all reads for a request.
// Repositories stop at the first value that would exceed Remaining and set it to zero.
type ReasoningCacheReadBytes struct {
	Remaining int
}

type reasoningCacheTimeBudget struct {
	spent time.Duration
}

func (b *reasoningCacheTimeBudget) start(parent context.Context, allowDrain bool) (context.Context, func()) {
	remaining := responsesReasoningCacheTimeout - b.spent
	started := time.Now()
	deadline := started.Add(remaining)
	if parentDeadline, ok := parent.Deadline(); ok && parentDeadline.Before(deadline) {
		deadline = parentDeadline
	}
	if allowDrain {
		// The upstream can finish while draining after a client disconnect.
		parent = context.WithoutCancel(parent)
	} else if parent.Err() != nil {
		return nil, nil
	}
	if !deadline.After(started) {
		return nil, nil
	}
	ctx, cancel := context.WithDeadline(parent, deadline)
	return ctx, func() {
		b.spent += time.Since(started)
		cancel()
	}
}

type reasoningCacheReadBudget struct {
	time  reasoningCacheTimeBudget
	bytes ReasoningCacheReadBytes
}

type scopedResponsesReasoningCache struct {
	store       ResponsesReasoningCache
	scope       ReasoningContentKey
	writeParent context.Context
	writeTime   reasoningCacheTimeBudget
}

func (s *OpenAIGatewayService) responsesReasoningCache(ctx context.Context, c *gin.Context, body []byte) *scopedResponsesReasoningCache {
	if s == nil || s.cache == nil || s.cfg == nil || s.cfg.JWT.Secret == "" {
		return nil
	}
	store, ok := s.cache.(ResponsesReasoningCache)
	apiKeyID := getAPIKeyIDFromContext(c)
	if !ok || apiKeyID <= 0 {
		return nil
	}
	session, source := explicitOpenAIRequestSession(c, body)
	// The no-session scope is distinct from every explicit source. Cache
	// writers only publish the bridge's randomly generated output item IDs.
	scope := reasoningCacheScopeDigest(s.cfg.JWT.Secret, apiKeyID, source, session)
	return &scopedResponsesReasoningCache{store: store, scope: scope, writeParent: ctx}
}

func appendReasoningKeyPart(dst []byte, kind byte, value []byte) []byte {
	dst = append(dst, kind)
	dst = binary.BigEndian.AppendUint64(dst, uint64(len(value)))
	return append(dst, value...)
}

func reasoningCacheScopeDigest(secret string, apiKeyID int64, source openAISessionSource, session string) ReasoningContentKey {
	var tenant [8]byte
	binary.BigEndian.PutUint64(tenant[:], uint64(apiKeyID))
	parts := appendReasoningKeyPart(nil, 'd', []byte("responses_reasoning_content_scope"))
	parts = appendReasoningKeyPart(parts, 't', tenant[:])
	parts = appendReasoningKeyPart(parts, byte(source), []byte(session))
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write(parts)
	var scope ReasoningContentKey
	mac.Sum(scope[:0])
	return scope
}

func (c *scopedResponsesReasoningCache) key(itemID string) ReasoningContentKey {
	mac := hmac.New(sha256.New, c.scope[:])
	_, _ = mac.Write(appendReasoningKeyPart(nil, 'i', []byte(itemID)))
	var key ReasoningContentKey
	mac.Sum(key[:0])
	return key
}

func (c *scopedResponsesReasoningCache) lookup(ctx context.Context, request *gin.Context, ids []string) map[string]string {
	// Account attempts share one request's operation time and byte limits.
	value, _ := request.Get(responsesReasoningReadBudgetKey)
	budget, ok := value.(*reasoningCacheReadBudget)
	if !ok {
		budget = &reasoningCacheReadBudget{bytes: ReasoningCacheReadBytes{Remaining: responsesReasoningMaxReadBytes}}
		request.Set(responsesReasoningReadBudgetKey, budget)
	}
	content := make(map[string]string)
	for chunk := range slices.Chunk(ids, responsesReasoningReadBatchSize) {
		if budget.bytes.Remaining == 0 || !c.loadChunk(ctx, chunk, content, budget) {
			break
		}
	}
	return content
}

func (c *scopedResponsesReasoningCache) loadChunk(ctx context.Context, ids []string, content map[string]string, budget *reasoningCacheReadBudget) bool {
	keys := make([]ReasoningContentKey, len(ids))
	for i, id := range ids {
		keys[i] = c.key(id)
	}
	readCtx, finish := budget.time.start(ctx, false)
	if readCtx == nil {
		return false
	}
	results := c.store.GetReasoningContents(readCtx, keys, &budget.bytes)
	finish()
	var misses []string
	for i, key := range keys {
		result, present := results[key]
		switch {
		case !present:
			misses = append(misses, ids[i])
		case errors.Is(result.Err, ErrReasoningContentConflict):
			logger.L().Debug("openai responses chat fallback: conflicting cached reasoning content")
		case result.Err != nil:
			logger.L().Debug("openai responses chat fallback: reasoning cache read failed")
		case apicompat.ReasoningCachePartsFit(result.Parts):
			// Chat Completions has one string field. Emit the exact byte stream
			// of this item without inserting separators between native deltas.
			text := strings.Join(result.Parts, "")
			// The old writer skipped whitespace-only items. Keep the same
			// projection while retaining those fragments in the scoped cache.
			if strings.TrimSpace(text) != "" {
				content[ids[i]] = text
			}
		}
	}
	// Only confirmed scoped misses qualify for a read of the expiring old keys.
	if len(misses) == 0 || budget.bytes.Remaining == 0 {
		return true
	}
	legacyCtx, finish := budget.time.start(ctx, false)
	if legacyCtx == nil {
		return false
	}
	legacy := c.store.GetLegacyReasoningContents(legacyCtx, misses, &budget.bytes)
	finish()
	for id, text := range legacy {
		content[id] = text
		resilience.Count("reasoning_cache_legacy_hit", 0, 0, "")
	}
	return true
}

func (c *scopedResponsesReasoningCache) cacheItem(item *apicompat.ResponsesOutput) {
	if c == nil || item == nil || item.Type != "reasoning" || !apicompat.ReasoningCachePartsFit(item.ChatReasoningParts) {
		return
	}
	id := strings.TrimSpace(item.ID)
	if id == "" {
		return
	}
	key := c.key(id)
	ctx, finish := c.writeTime.start(c.writeParent, true)
	if ctx == nil {
		return
	}
	err := c.store.SetReasoningContent(ctx, key, item.ChatReasoningParts)
	finish()
	if errors.Is(err, ErrReasoningContentConflict) {
		logger.L().Warn("openai responses chat fallback: conflicting reasoning content written")
	} else if err != nil {
		logger.L().Warn("openai responses chat fallback: reasoning cache write failed")
	}
}

func (c *scopedResponsesReasoningCache) cacheEvents(events []apicompat.ResponsesStreamEvent) {
	if c == nil {
		return
	}
	for _, event := range events {
		if event.Type == "response.output_item.done" {
			c.cacheItem(event.Item)
		}
	}
}
