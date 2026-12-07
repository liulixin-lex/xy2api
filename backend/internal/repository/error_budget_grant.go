package repository

import (
	"context"

	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/redis/go-redis/v9"
)

const grantManifest = budgetPrefix + "grants"

// Disable old spenders before a document is saved. Only the writer of this
// token can publish the replacement manifest after the database commits.
func (s *resilienceStore) BeginBudgetGrants(ctx context.Context) (string, error) {
	token := uuid.NewString()
	err := s.rdb.Set(ctx, grantManifest+":write", token, 0).Err()
	return token, err
}

var publishGrants = redis.NewScript(`
if redis.call('GET',KEYS[2])~=ARGV[1] then return 0 end
redis.call('XADD',KEYS[3],'*','action','publish_grants','mode',ARGV[2],'actor',ARGV[3],'review',ARGV[4])
redis.call('DEL',KEYS[1])
redis.call('HSET',KEYS[1],'mode',ARGV[2])
redis.call('DEL',KEYS[2])
return 1`)

func (s *resilienceStore) PublishBudgetGrants(ctx context.Context, token string, mode resilience.ErrorBudgetMode, actor, review int64) (bool, error) {
	return publishGrants.Run(ctx, s.rdb, []string{grantManifest, grantManifest + ":write", budgetPrefix + "audit"}, token, string(mode), actor, review).Bool()
}

// TakeLossyGrantUse selects the protective fallback even with a stale local
// snapshot or a restored Redis counter. Grant records are administrative only.
func (*gatewayCache) TakeLossyGrantUse(context.Context, resilience.LossyGrant) (bool, error) {
	return false, nil
}
