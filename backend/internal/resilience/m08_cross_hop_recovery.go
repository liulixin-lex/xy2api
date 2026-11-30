package resilience

import (
	"context"
	"time"
)

// CrossHopReplayScope identifies one physical dispatch at the peer. A future
// authenticated connector must bind every field and atomically reserve a send
// from the same end-to-end budget. Public request headers are not evidence.
type CrossHopReplayScope struct {
	RequestDigest              [32]byte
	AccountID                  int64
	ParentID, Owner, AttemptID string
	Deadline                   time.Time
}

// CrossHopReplayVerifier is deliberately unconfigured. No existing local retry
// consults this interface. The peer owns provider-level attempts.
type CrossHopReplayVerifier interface {
	ReserveVerifiedReplay(context.Context, CrossHopReplayScope) bool
}

// ReserveCrossHopReplay is only for a new cross-hop replay with affirmative
// non-acceptance or verified idempotency at the peer. Never replay visible output.
func ReserveCrossHopReplay(ctx context.Context, verifier CrossHopReplayVerifier, scope CrossHopReplayScope, committed bool) bool {
	if committed || verifier == nil || ctx == nil || ctx.Err() != nil || scope.Owner != "xcpa" || scope.AccountID <= 0 || scope.AttemptID == "" || scope.RequestDigest == [32]byte{} || !time.Now().Before(scope.Deadline) {
		return false
	}
	ctx, cancel := context.WithDeadline(ctx, scope.Deadline)
	defer cancel()
	return verifier.ReserveVerifiedReplay(ctx, scope) && ctx.Err() == nil
}
