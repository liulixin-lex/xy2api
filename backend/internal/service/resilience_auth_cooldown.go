package service

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// authCooldown is a 401 round as it is stored on the account.
type authCooldown struct {
	reason string
	until  time.Time
}

// authCooldownOf returns the last 401 round on record when this copy of the
// account was read, also when the copy was made for last-resort use. Whatever
// the copy was used for began after that round.
func authCooldownOf(account *Account) *authCooldown {
	if account.lastResortAuthCooldown != nil {
		return account.lastResortAuthCooldown
	}
	if account.TempUnschedulableUntil == nil || resilience.AuthCooldownRound(account.TempUnschedulableReason) == 0 {
		return nil
	}
	return &authCooldown{reason: account.TempUnschedulableReason, until: *account.TempUnschedulableUntil}
}

func (c *authCooldown) is(other *authCooldown) bool {
	return c != nil && other != nil && c.reason == other.reason && c.until.Equal(other.until)
}

// handleCounted401 cools an API-key account down after a 401 and puts it in
// error only when consecutive rounds end the same way. A relay that loses one
// of its own accounts answers 401 too, while the key goes on working.
//
// A round is one cooldown. Requests that were on their way when it began may
// fail during or after it without adding a round: only an attempt whose account
// was selected with the last round on record does. A success in between takes
// the record away (liftAuthCooldown).
func (s *RateLimitService) handleCounted401(ctx context.Context, account *Account, message string) {
	// The usage of a WebSocket turn that ended this way is recorded like that of
	// any other turn; it is no success.
	resilience.StateFrom(ctx).MarkAccountFailed(account.ID)
	stateCtx, cancel := resilienceStateContext(ctx)
	defer cancel()
	fresh, err := s.accountRepo.GetByID(stateCtx, account.ID)
	if err != nil || fresh == nil {
		// Nothing can be counted, so nothing is concluded.
		slog.Warn("resilience.auth_cooldown_read_failed", "account_id", account.ID, "error", err)
		return
	}
	if !fresh.IsActive() {
		// Another request of the same batch, or an administrator, came first.
		return
	}
	now := time.Now()
	round, recorded := 1, authCooldownOf(fresh)
	if recorded != nil {
		if now.Before(recorded.until) {
			s.notifyAccountSchedulingBlocked(account, recorded.until, "auth_401_cooldown")
			return
		}
		round = resilience.AuthCooldownRound(recorded.reason)
		if recorded.is(authCooldownOf(account)) {
			round++
		}
	}
	if round >= resilience.AuthCooldownLimit {
		s.handleAuthError(stateCtx, account, fmt.Sprintf("%s | consecutive_401=%d", message, round), gatewayAccountReason)
		// An account that is switched on again starts over.
		s.clearAuthCooldown(stateCtx, account, recorded)
		return
	}
	until := now.Add(resilience.AuthCooldownFor(round))
	written, err := s.writeTempPenalty(stateCtx, account.ID, until, resilience.AuthCooldownReason(round, message))
	if err != nil {
		slog.Warn("resilience.auth_cooldown_write_failed", "account_id", account.ID, "error", err)
		return
	}
	if !written {
		// An active hard pause or a longer soft cooldown stays.
		return
	}
	s.notifyAccountSchedulingBlocked(account, until, "auth_401_cooldown")
	s.resilience.invalidateAccountGroups(account)
	slog.Warn("resilience.auth_cooldown", "account_id", account.ID, "platform", account.Platform,
		"round", round, "limit", resilience.AuthCooldownLimit, "cooldown", until.Sub(now).String())
}

// liftAuthCooldown ends the count of 401 rounds after a success of a request
// whose account was selected with a round on record. A later round goes as
// well: a 401 of the same batch came back before the success and counted as
// consecutive. A new first round stays, since it claims nothing of the kind.
func (s *RateLimitService) liftAuthCooldown(ctx context.Context, account *Account) {
	carried := authCooldownOf(account)
	if s == nil || s.accountRepo == nil || carried == nil {
		return
	}
	stateCtx, cancel := resilienceStateContext(ctx)
	defer cancel()
	fresh, err := s.accountRepo.GetByID(stateCtx, account.ID)
	if err != nil || fresh == nil {
		return
	}
	recorded := authCooldownOf(fresh)
	if recorded == nil || !recorded.is(carried) && resilience.AuthCooldownRound(recorded.reason) == 1 {
		return
	}
	if s.clearAuthCooldown(stateCtx, account, recorded) {
		slog.Info("resilience.auth_cooldown_lifted", "account_id", account.ID)
	}
}

// clearAuthCooldown clears this round only; a newer state stays.
func (s *RateLimitService) clearAuthCooldown(ctx context.Context, account *Account, recorded *authCooldown) bool {
	store, ok := s.accountRepo.(ResiliencePenaltyStore)
	if !ok || recorded == nil {
		return false
	}
	cleared, err := store.ClearTempUnschedulableIf(ctx, account.ID, recorded.reason, recorded.until)
	if err != nil {
		slog.Warn("resilience.auth_cooldown_lift_failed", "account_id", account.ID, "error", err)
		return false
	}
	if cleared {
		s.resilience.invalidateAccountGroups(account)
	}
	return cleared
}
