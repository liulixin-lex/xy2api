package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/cespare/xxhash/v2"
	"github.com/gin-gonic/gin"
)

type openAILegacySessionHashContextKey struct{}

var openAILegacySessionHashKey = openAILegacySessionHashContextKey{}

var (
	openAIStickyLegacyReadFallbackTotal atomic.Int64
	openAIStickyLegacyReadFallbackHit   atomic.Int64
	openAIStickyLegacyDualWriteTotal    atomic.Int64
)

func openAIStickyCompatStats() (legacyReadFallbackTotal, legacyReadFallbackHit, legacyDualWriteTotal int64) {
	return openAIStickyLegacyReadFallbackTotal.Load(),
		openAIStickyLegacyReadFallbackHit.Load(),
		openAIStickyLegacyDualWriteTotal.Load()
}

// DeriveSessionHashFromSeed computes the current-format sticky-session hash
// from an arbitrary seed string.
func DeriveSessionHashFromSeed(seed string) string {
	currentHash, _ := deriveOpenAISessionHashes(seed)
	return currentHash
}

func deriveOpenAISessionHashes(sessionID string) (currentHash string, legacyHash string) {
	normalized := strings.TrimSpace(sessionID)
	if normalized == "" {
		return "", ""
	}

	currentHash = fmt.Sprintf("%016x", xxhash.Sum64String(normalized))
	sum := sha256.Sum256([]byte(normalized))
	legacyHash = hex.EncodeToString(sum[:])
	return currentHash, legacyHash
}

func withOpenAILegacySessionHash(ctx context.Context, legacyHash string) context.Context {
	if ctx == nil {
		return nil
	}
	trimmed := strings.TrimSpace(legacyHash)
	if trimmed == "" {
		return ctx
	}
	return context.WithValue(ctx, openAILegacySessionHashKey, trimmed)
}

func openAILegacySessionHashFromContext(ctx context.Context) string {
	if ctx == nil {
		return ""
	}
	value, _ := ctx.Value(openAILegacySessionHashKey).(string)
	return strings.TrimSpace(value)
}

func attachOpenAILegacySessionHashToGin(c *gin.Context, legacyHash string) {
	if c == nil || c.Request == nil {
		return
	}
	c.Request = c.Request.WithContext(withOpenAILegacySessionHash(c.Request.Context(), legacyHash))
}

func (s *OpenAIGatewayService) openAISessionHashReadOldFallbackEnabled() bool {
	if s == nil || s.cfg == nil {
		return true
	}
	return s.cfg.Gateway.OpenAIWS.SessionHashReadOldFallback
}

func (s *OpenAIGatewayService) openAISessionHashDualWriteOldEnabled() bool {
	if s == nil || s.cfg == nil {
		return true
	}
	return s.cfg.Gateway.OpenAIWS.SessionHashDualWriteOld
}

func (s *OpenAIGatewayService) openAISessionCacheKey(sessionHash string) string {
	normalized := strings.TrimSpace(sessionHash)
	if normalized == "" {
		return ""
	}
	return "openai:" + normalized
}

func (s *OpenAIGatewayService) openAILegacySessionCacheKey(ctx context.Context, sessionHash string) string {
	legacyHash := openAILegacySessionHashFromContext(ctx)
	if legacyHash == "" {
		return ""
	}
	legacyKey := "openai:" + legacyHash
	if legacyKey == s.openAISessionCacheKey(sessionHash) {
		return ""
	}
	return legacyKey
}

func (s *OpenAIGatewayService) stickyKey(ctx context.Context, group *int64, session string) stickyBindingKey {
	id := stickyBindingKey{group: derefGroupID(group), key: s.openAISessionCacheKey(session), legacy: s.openAILegacySessionCacheKey(ctx, session)}
	if !s.openAISessionHashReadOldFallbackEnabled() && !s.openAISessionHashDualWriteOldEnabled() {
		id.createGuard, id.legacy = id.legacy, ""
	}
	return id
}

func (s *OpenAIGatewayService) stickyRead(ctx context.Context, group *int64, session string) *stickyBindingRead {
	return observeStickyBinding(ctx, s.cache, s.stickyKey(ctx, group, session), s.openAISessionHashReadOldFallbackEnabled())
}

func (s *OpenAIGatewayService) getStickySessionAccountID(ctx context.Context, groupID *int64, sessionHash string) (int64, error) {
	id, _, err := s.lookupStickySessionAccount(ctx, groupID, sessionHash)
	return id, err
}

// The extra result preserves absence evidence for new-session placement. Legacy
// callers keep their original ID and error even when a fallback read fails.
func (s *OpenAIGatewayService) lookupStickySessionAccount(ctx context.Context, groupID *int64, sessionHash string) (int64, bool, error) {
	if id, handled := s.qualitySticky(ctx, groupID, sessionHash); handled {
		return id, false, nil
	}
	if s == nil || s.cache == nil {
		return 0, false, nil
	}
	primaryKey := s.openAISessionCacheKey(sessionHash)
	if primaryKey == "" {
		return 0, false, nil
	}
	if b := collabBindingFor(ctx, groupID, sessionHash); b != nil {
		return b.effective(ctx)
	}
	read := s.stickyRead(ctx, groupID, sessionHash)
	b, err := read.snapshot()
	return b.AccountID, stickyLookupMissing(b.AccountID, err) && (b.LegacyKey == "" || b.BothKeysMissing), err
}

func stickyLookupMissing(id int64, err error) bool {
	return id == 0 && errors.Is(err, ErrStickySessionNotFound)
}

func (s *OpenAIGatewayService) setStickySessionAccountID(ctx context.Context, groupID *int64, sessionHash string, accountID int64, ttl time.Duration) error {
	if preservePendingOpenAIStickyBinding(ctx, groupID, sessionHash) {
		return nil
	}
	if s.qualityOwnsSticky(ctx, groupID, sessionHash) {
		return nil
	}
	// xy2api resilience: a binding kept for a soft-penalised owner is not
	// replaced by a temporary placement (design §4.2).
	if !resilienceBindAllowed(ctx, accountID) {
		return nil
	}
	if s == nil || s.cache == nil || accountID <= 0 {
		return nil
	}
	primaryKey := s.openAISessionCacheKey(sessionHash)
	if primaryKey == "" {
		return nil
	}
	if b := collabBindingFor(ctx, groupID, sessionHash); b != nil {
		return b.set(ctx, accountID, ttl)
	}

	read := s.stickyRead(ctx, groupID, sessionHash)
	atomic := openAIAtomicStickySession(sessionHash)
	promote, _ := ctx.Value(openAIStickyPromotionKey{}).(bool)
	if atomic && !promote {
		ttl = min(ttl, 30*time.Second)
	}
	return read.bind(ctx, accountID, ttl, stickyWriteOptions{replace: !atomic && !gatewayProfitControlGateActive(ctx), provisional: atomic && !promote, promote: atomic && promote, createAlias: s.openAISessionHashDualWriteOldEnabled()})
}

func (s *OpenAIGatewayService) refreshStickySessionTTL(ctx context.Context, groupID *int64, sessionHash string, ttl time.Duration, expectedOwner ...int64) error {
	if change := pendingOpenAIStickyChange(ctx); preservePendingOpenAIStickyBinding(ctx, groupID, sessionHash) && change.expected.AccountID == 0 {
		return nil
	}
	if s.qualityOwnsSticky(ctx, groupID, sessionHash) {
		return nil
	}
	if s == nil || s.cache == nil {
		return nil
	}
	primaryKey := s.openAISessionCacheKey(sessionHash)
	if primaryKey == "" {
		return nil
	}
	if b := collabBindingFor(ctx, groupID, sessionHash); b != nil {
		return b.refresh(ctx, ttl, expectedOwner...)
	}

	read := s.stickyRead(ctx, groupID, sessionHash)
	var owner int64
	if len(expectedOwner) > 0 {
		owner = expectedOwner[0]
	}
	if owner > 0 && openAIAtomicStickySession(sessionHash) {
		// A v2 owner hit confirms its reservation, including an expired claim.
		// Refresh never creates a previously absent compatibility alias.
		return read.bind(ctx, owner, ttl, stickyWriteOptions{promote: true})
	}
	return read.refresh(ctx, owner, ttl)
}
