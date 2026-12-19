package service

import (
	"context"
	"fmt"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
	"github.com/tidwall/gjson"
)

// SetResilienceService attaches the resilience runtime (optional).
func (s *RateLimitService) SetResilienceService(r *ResilienceService) {
	if s != nil {
		s.resilience = r
	}
}

// resilienceBalanceEligible reports whether a balance failure pauses the
// account (design §3.2): API-key style accounts outside the providers that
// already have their own recoverable balance path.
func resilienceBalanceEligible(account *Account) bool {
	if account == nil {
		return false
	}
	if account.Type != AccountTypeAPIKey && account.Type != AccountTypeUpstream {
		return false
	}
	if account.IsCNProvider() || account.IsOpenCodeZen() || account.IsCommandCode() || account.IsCline() || account.IsOpenCodeGo() {
		return false
	}
	return account.Platform != PlatformAntigravity
}

// resilienceCountedAuthEligible reports whether a 401, or a non-balance 403,
// cools the account down and only disables it when it repeats (design §3.3).
// The credential of these accounts is a key, which no refresh can repair, for
// an upstream that may be a relay.
func resilienceCountedAuthEligible(account *Account) bool {
	if account == nil || !resilience.Current().FailureOn() {
		return false
	}
	if account.Type != AccountTypeAPIKey && account.Type != AccountTypeUpstream {
		return false
	}
	return account.Platform != PlatformAntigravity
}

// classifyUpstreamHTTP classifies an upstream HTTP error response.
func classifyUpstreamHTTP(statusCode int, headers http.Header, body []byte, upstreamMsg string) resilience.Result {
	return classifyUpstreamOutcome(resilience.Outcome{
		Source:     resilience.SourceHTTP,
		StatusCode: statusCode,
		Message:    upstreamMsg,
		Body:       body,
		Headers:    headers,
	})
}

// classifyUpstreamOutcome is shared by HTTP, stream ops and handler failover.
func classifyUpstreamOutcome(outcome resilience.Outcome) resilience.Result {
	outcome.Code = firstNonEmpty(outcome.Code, extractUpstreamErrorCode(outcome.Body),
		gjson.GetBytes(outcome.Body, "response.error.code").String())
	outcome.Type = firstNonEmpty(outcome.Type, gjson.GetBytes(outcome.Body, "error.type").String(),
		gjson.GetBytes(outcome.Body, "response.error.type").String())
	outcome.Message = firstNonEmpty(outcome.Message, extractUpstreamErrorMessage(outcome.Body),
		gjson.GetBytes(outcome.Body, "response.error.message").String())
	return resilience.ClassifyWithSettings(outcome, resilience.Current())
}

// opsHTTPResilienceCategory retains header-only reset evidence before the
// response is reduced to the optional scrubbed ops body.
func opsHTTPResilienceCategory(status int, headers http.Header, body []byte, message string, accounts ...*Account) string {
	if !resilience.Current().FailureOn() {
		return ""
	}
	if len(accounts) > 0 && accounts[0] != nil && accounts[0].Platform == PlatformOpenAI && isOpenAIDeviceBindingRequired(status, body) {
		return string(resilience.CategoryAuth)
	}
	if len(accounts) > 0 && isGrokTemporaryUnavailable422(accounts[0], status, body) {
		return string(resilience.CategoryTransient)
	}
	category := classifyUpstreamHTTP(status, headers, body, message).Category
	if category == resilience.CategoryFirstOutputTimeout {
		category = resilience.CategoryTransient
	}
	return string(category)
}

// resilienceHandleUpstreamError applies the resilience penalties to an
// upstream error response. It returns handled=true when the default status
// handling must be skipped. Rate limits, capacity shedding, credentials and
// client errors keep their existing handling, except content-safety refusals,
// which leave the account untouched.
func (s *RateLimitService) resilienceHandleUpstreamError(ctx context.Context, account *Account, statusCode int, headers http.Header, responseBody []byte, upstreamMsg string) (handled bool, shouldDisable bool) {
	if statusCode == http.StatusForbidden && isCloudflareBotBlockResponse(responseBody) {
		return true, false
	}
	cfg := resilience.Current()
	if !cfg.FailureOn() || account == nil {
		return false, false
	}
	res := classifyUpstreamHTTP(statusCode, headers, responseBody, upstreamMsg)
	logUnclassified(ctx, account, statusCode, responseBody, upstreamMsg, res)
	switch res.Category {
	case resilience.CategoryUpstreamRequestRestriction:
		return true, false
	case resilience.CategoryBalance:
		if !cfg.BalanceOn() || !resilienceBalanceEligible(account) {
			return false, false
		}
		evidence := fmt.Sprintf("HTTP %d: %s", statusCode, logredact.OpaqueErrorBody(responseBody, opaquestate.DigesterFromContext(ctx)))
		s.applyBalancePause(ctx, account, evidence)
		return true, true
	case resilience.CategoryTransient:
		if statusCode < 500 && statusCode != http.StatusRequestTimeout {
			return false, false
		}
		// OpenAI-family accounts keep their model-scoped transient block
		// (openai_account_model_transient.go). A relay that states how long
		// it is down (retry_after) is down for every model, so only then is
		// the account cooled down as a whole.
		if isOpenAIAccount(account) && (account.Type != AccountTypeAPIKey || res.RetryAfter <= 0) {
			return false, false
		}
		if !account.IsOpenAICompatible() && res.RetryAfter <= 0 {
			s.resilience.recordModelBreakerFailure(ctx, account)
			return false, false
		}
		s.applyTransientCooldown(ctx, account, res, fmt.Sprintf("HTTP %d", statusCode))
		return false, false
	case resilience.CategoryClientError:
		// A content-safety refusal judges the request, not the account: it
		// takes no 403 strike, cooldown or error state.
		if res.ContentPolicy() {
			slog.Info("resilience.content_policy_refusal",
				"account_id", account.ID,
				"platform", account.Platform,
				"status", statusCode,
				"message", logredact.OpaqueText(upstreamMsg, opaquestate.DigesterFromContext(ctx)),
			)
			return true, false
		}
	}
	return false, false
}

// resilienceHandleGrokUpstreamError routes balance-worded failures of API-key
// Grok accounts to the balance pause (design §3.2) before the Grok handler
// installs a quota-window rate limit from the relay's headers. In production
// one relay 429 "insufficient balance" locked a single-account Grok group for
// about 28 minutes. OAuth and pool-mode accounts keep the Grok handling. It
// reports whether the Grok handling must be skipped.
func (s *RateLimitService) resilienceHandleGrokUpstreamError(ctx context.Context, account *Account, statusCode int, headers http.Header, body []byte) bool {
	if s == nil || account == nil || account.IsGrokOAuth() || account.IsPoolMode() {
		return false
	}
	upstreamMsg := sanitizeUpstreamErrorMessage(extractUpstreamErrorMessage(body))
	if classifyUpstreamHTTP(statusCode, headers, body, upstreamMsg).Category != resilience.CategoryBalance {
		return false
	}
	handled, _ := s.resilienceHandleUpstreamError(ctx, account, statusCode, headers, body, upstreamMsg)
	return handled
}

// ApplyResilienceOutcome applies the account side of an outcome observed
// outside an HTTP error response: in-stream failures, first-output timeouts
// and stalls. It never changes failover or the client response.
func (s *RateLimitService) ApplyResilienceOutcome(ctx context.Context, account *Account, res resilience.Result, evidence string) {
	cfg := resilience.Current()
	if s == nil || account == nil || !cfg.FailureOn() {
		return
	}
	switch {
	case res.Category == resilience.CategoryBalance:
		if cfg.BalanceOn() && resilienceBalanceEligible(account) {
			s.applyBalancePause(ctx, account, evidence)
		}
	case res.Category.SoftCooldown():
		if !account.IsOpenAICompatible() && res.RetryAfter <= 0 {
			s.resilience.recordModelBreakerFailure(ctx, account)
		} else {
			s.applyTransientCooldown(ctx, account, res, evidence)
		}
	}
}

// applyTransientCooldown writes the soft transient cooldown: the configured
// default, or the upstream retry_after bounded by the cap (design §3.4).
func (s *RateLimitService) applyTransientCooldown(ctx context.Context, account *Account, res resilience.Result, evidence string) {
	s.applyTransientCooldownAs(ctx, account, res, string(res.Category), evidence)
}

// applyTransientCooldownAs writes the transient soft cooldown with the
// reason "transient:<label> <evidence>" and reports whether it was written.
func (s *RateLimitService) applyTransientCooldownAs(ctx context.Context, account *Account, res resilience.Result, label, evidence string) bool {
	if s == nil || s.accountRepo == nil || account == nil || account.IsPoolMode() {
		return false
	}
	cfg := resilience.Current()
	cooldown := time.Duration(cfg.Failure.TransientCooldownSeconds) * time.Second
	if res.RetryAfter > 0 {
		cooldown = res.RetryAfter
		if limit := time.Duration(cfg.Failure.RetryAfterCapSeconds) * time.Second; cooldown > limit {
			cooldown = limit
		}
	}
	if cooldown <= 0 {
		return false
	}
	startedAt := time.Now()
	until := startedAt.Add(cooldown)
	reason := transientCooldownReason(label, evidence, startedAt)
	stateCtx, cancel := resilienceStateContext(ctx)
	defer cancel()
	written, err := s.writeTempPenalty(stateCtx, account.ID, until, reason)
	if err != nil {
		slog.Warn("resilience.transient_cooldown_failed", "account_id", account.ID, "error", err)
		return false
	}
	if !written {
		// An active hard pause or a longer soft cooldown stays.
		return false
	}
	// The next request's fallback decision and Retry-After must see the
	// cooldown, not a group snapshot taken before it.
	s.resilience.invalidateAccountGroups(account)
	slog.Info("resilience.transient_cooldown",
		"account_id", account.ID,
		"platform", account.Platform,
		"category", string(res.Category),
		"reason", res.Reason,
		"cooldown", cooldown.String(),
	)
	return true
}

// The timestamp belongs to this exact cooldown version, not the account's
// UpdatedAt (which also changes for usage/quota writes). Keep the reason prefix
// intact for existing tier classification and diagnostics.
func transientCooldownReason(label, evidence string, startedAt time.Time) string {
	return resilience.ReasonPrefixTransient + label + " " + truncateString(evidence, 160) +
		" [set_at=" + strconv.FormatInt(startedAt.UnixNano(), 10) + "]"
}

func transientCooldownStartedAt(reason string) time.Time {
	const marker = " [set_at="
	pos := strings.LastIndex(reason, marker)
	if pos < 0 || !strings.HasSuffix(reason, "]") {
		return time.Time{}
	}
	nanos, err := strconv.ParseInt(reason[pos+len(marker):len(reason)-1], 10, 64)
	if err != nil || nanos <= 0 {
		return time.Time{}
	}
	return time.Unix(0, nanos)
}

// DisplayTempUnschedulableReason removes internal cooldown version metadata
// only at presentation boundaries; repository/CAS values remain unchanged.
func DisplayTempUnschedulableReason(reason string) string {
	if strings.HasPrefix(reason, resilience.ReasonPrefixTransient) && !transientCooldownStartedAt(reason).IsZero() {
		return reason[:strings.LastIndex(reason, " [set_at=")]
	}
	return reason
}

// applyBalancePause pauses an account whose relay reported an exhausted
// balance for balance.pause_seconds (design §3.2). It is a hard penalty while
// it lasts; real traffic retries the account afterwards, and a balance
// failure then pauses it again for the same time. It replaces an active soft
// cooldown even when that one lasts longer (keeping the later end, review
// R01); a longer hard pause of another kind stays.
func (s *RateLimitService) applyBalancePause(ctx context.Context, account *Account, evidence string) {
	if s == nil || s.accountRepo == nil || account == nil {
		return
	}
	basePause := time.Duration(resilience.Current().Balance.PauseSeconds) * time.Second
	now := time.Now().UTC()
	attemptStart := resilience.StateFrom(ctx).AttemptProfile()
	if attemptStart.AccountID != account.ID {
		attemptStart.AttemptStart = time.Time{}
	}
	stateCtx, cancel := resilienceStateContext(ctx)
	defer cancel()
	var update BalancePauseWrite
	var err error
	if store, ok := s.accountRepo.(BalancePauseStore); ok {
		update, err = store.SetBalancePauseTiered(stateCtx, account.ID, basePause, attemptStart.AttemptStart, now, evidence)
	} else {
		update.Until = now.Add(basePause)
		update.Reason = resilience.BalancePauseReason(evidence)
		update.Step = 1
		update.Changed, err = s.writeTempPenalty(stateCtx, account.ID, update.Until, update.Reason)
	}
	if err != nil {
		slog.Warn("resilience.balance_pause_failed", "account_id", account.ID, "error", err)
		return
	}
	if !update.Changed {
		// A longer hard pause of another kind stays; nothing changed.
		return
	}
	s.notifyAccountSchedulingBlocked(account, update.Until, "balance_exhausted")
	s.resilience.invalidateAccountGroups(account)
	slog.Warn("resilience.balance_paused",
		"account_id", account.ID,
		"account_name", account.Name,
		"platform", account.Platform,
		"pause", update.Until.Sub(now).String(),
		"step", update.Step,
		"evidence", truncateString(evidence, 300),
	)
}

// handleCounted403 applies the OpenAI 403 policy (HTML/Cloudflare pages
// exempt, counted soft cooldowns, error on the third strike) with a
// platform-neutral reason.
func (s *RateLimitService) handleCounted403(ctx context.Context, account *Account, upstreamMsg string, responseBody []byte, diagnostic string) bool {
	return s.handleCounted403WithReason(ctx, account, upstreamMsg, responseBody, resilience.Reason403Cooldown, diagnostic)
}

// ResiliencePenaltyStore is the tiered temp_unschedulable storage of the
// account repository (review R01/R02); its SetTempUnschedulable writes by
// tier too while failure handling is on, which covers every other caller.
// Repositories without it (test stubs) keep the legacy writes:
// SetTempUnschedulable only extends, and the lift clears unconditionally.
type ResiliencePenaltyStore interface {
	SetTempUnschedulableTiered(ctx context.Context, id int64, until time.Time, reason string, hard, keepLaterEnd bool, softPrefixes []string) (bool, error)
	ClearTempUnschedulableIf(ctx context.Context, id int64, reason string, until time.Time) (bool, error)
}

type BalancePauseWrite struct {
	Changed bool
	Until   time.Time
	Reason  string
	Step    int
}

type BalancePauseStore interface {
	SetBalancePauseTiered(ctx context.Context, id int64, basePause time.Duration, attemptStart, startedAt time.Time, evidence string) (BalancePauseWrite, error)
}

// writeTempPenalty writes a temp_unschedulable penalty by tier: a hard
// reason replaces an active soft cooldown of any length, a soft reason never
// replaces an active hard pause. A balance pause keeps the later end of the
// soft cooldown it replaces (review R01: the account must stay out of last
// resort while either applies). It reports whether the pause was written.
func (s *RateLimitService) writeTempPenalty(ctx context.Context, accountID int64, until time.Time, reason string) (bool, error) {
	if store, ok := s.accountRepo.(ResiliencePenaltyStore); ok {
		hard := resilience.TempUnschedTier(reason) == resilience.TierHard
		return store.SetTempUnschedulableTiered(ctx, accountID, until, accountReasonForStorage(ctx, reason, gatewayAccountReason), hard, resilience.IsBalancePause(reason), resilience.SoftReasonPrefixes())
	}
	return true, s.accountRepo.SetTempUnschedulable(ctx, accountID, until, accountReasonForStorage(ctx, reason, gatewayAccountReason))
}

func resilienceStateContext(ctx context.Context) (context.Context, context.CancelFunc) {
	base := context.Background()
	if ctx != nil {
		base = context.WithoutCancel(ctx)
	}
	return context.WithTimeout(base, openAIAccountStateUpdateTimeout)
}

// NoteAccountSuccess records a successful upstream request: it ends the
// session's failure streak and lifts the transient cooldown of an account
// that served as a last resort.
func (r *ResilienceService) NoteAccountSuccess(ctx context.Context, account *Account) {
	if r == nil || account == nil {
		return
	}
	// Usage of a stream that broke (stall, in-stream failure) is recorded
	// too; it must not lift cooldowns.
	if resilience.StateFrom(ctx).AccountFailed(account.ID) {
		return
	}
	if !account.IsOpenAICompatible() {
		st := resilience.StateFrom(ctx)
		r.getModelBreakerState().recordSuccessAt(account.ID, st.Model(), st.Budget().Started())
	}
	now := time.Now()
	resilience.StateFrom(ctx).SessionSuccess(ctx, account.ID)
	if r.rateLimit == nil {
		return
	}
	profile := resilience.StateFrom(ctx).AttemptProfile()
	if resilience.IsBalancePause(account.TempUnschedulableReason) && profile.AccountID == account.ID && !profile.AttemptStart.IsZero() {
		r.rateLimit.liftBalancePause(ctx, account.ID, profile.AttemptStart)
	}
	r.rateLimit.liftAuthCooldown(ctx, account)
	// A last-resort account that served successfully has recovered: lift its
	// transient cooldown so normal selection uses it again (design §4.3).
	if v, ok := r.lastResortUsed.Load(account.ID); ok {
		if at, _ := v.(time.Time); now.Sub(at) >= 10*time.Minute {
			r.lastResortUsed.CompareAndDelete(account.ID, v)
		} else if profile.AccountID == account.ID {
			if r.rateLimit.liftTransientCooldown(ctx, account.ID, profile.AttemptStart) {
				r.lastResortUsed.CompareAndDelete(account.ID, v)
			}
		}
	}
}

func (s *RateLimitService) liftBalancePause(ctx context.Context, accountID int64, attemptStart time.Time) {
	if s == nil || s.accountRepo == nil || attemptStart.IsZero() {
		return
	}
	store, ok := s.accountRepo.(ResiliencePenaltyStore)
	if !ok {
		return
	}
	stateCtx, cancel := resilienceStateContext(ctx)
	defer cancel()
	fresh, err := s.accountRepo.GetByID(stateCtx, accountID)
	if err != nil || fresh == nil || fresh.TempUnschedulableUntil == nil ||
		!resilience.IsBalancePause(fresh.TempUnschedulableReason) || !attemptStart.After(*fresh.TempUnschedulableUntil) {
		return
	}
	cleared, err := store.ClearTempUnschedulableIf(stateCtx, accountID, fresh.TempUnschedulableReason, *fresh.TempUnschedulableUntil)
	if err != nil {
		slog.Warn("resilience.balance_lift_failed", "account_id", accountID, "error", err)
		return
	}
	if !cleared {
		return
	}
	s.resilience.invalidateAccountGroups(fresh)
}

// liftTransientCooldown clears a soft transient cooldown after the account
// served a request successfully; other pauses stay. Only the cooldown that
// was read is cleared: a pause written in between (balance, credentials, an
// administrator) stays (review R02). The successful attempt must have started
// after this cooldown was set; missing timing evidence leaves it to expire.
// True means the recovery marker can be consumed (cleared or no soft pause).
func (s *RateLimitService) liftTransientCooldown(ctx context.Context, accountID int64, attemptStart time.Time) bool {
	if s == nil || s.accountRepo == nil || attemptStart.IsZero() {
		return false
	}
	stateCtx, cancel := resilienceStateContext(ctx)
	defer cancel()
	fresh, err := s.accountRepo.GetByID(stateCtx, accountID)
	if err != nil {
		return false
	}
	// No recoverable cooldown remains: consume the marker instead of reading
	// the account again on every subsequent successful request.
	if fresh == nil || fresh.TempUnschedulableUntil == nil || !time.Now().Before(*fresh.TempUnschedulableUntil) ||
		!strings.HasPrefix(fresh.TempUnschedulableReason, resilience.ReasonPrefixTransient) {
		return true
	}
	startedAt := transientCooldownStartedAt(fresh.TempUnschedulableReason)
	if startedAt.IsZero() || !attemptStart.After(startedAt) {
		return false
	}
	if store, ok := s.accountRepo.(ResiliencePenaltyStore); ok {
		cleared, err := store.ClearTempUnschedulableIf(stateCtx, accountID, fresh.TempUnschedulableReason, *fresh.TempUnschedulableUntil)
		if err != nil {
			slog.Warn("resilience.transient_lift_failed", "account_id", accountID, "error", err)
			return false
		}
		if !cleared {
			return false
		}
	} else if err := s.accountRepo.ClearTempUnschedulable(stateCtx, accountID); err != nil {
		slog.Warn("resilience.transient_lift_failed", "account_id", accountID, "error", err)
		return false
	}
	s.resilience.invalidateAccountGroups(fresh)
	slog.Info("resilience.transient_lifted", "account_id", accountID)
	return true
}

// invalidateAccountGroups drops the negative-cache entries and the cached
// account lists of the account's groups after its availability changed.
func (r *ResilienceService) invalidateAccountGroups(account *Account) {
	if r == nil || account == nil {
		return
	}
	if len(account.GroupIDs) == 0 {
		r.negCache.InvalidateGroup(0)
		r.lastResortGroups.drop(0)
		return
	}
	for _, gid := range account.GroupIDs {
		r.negCache.InvalidateGroup(gid)
		r.lastResortGroups.drop(gid)
	}
}

// ClassifyFailoverError classifies a failed upstream attempt reported to the
// handler failover loop.
func ClassifyFailoverError(e *UpstreamFailoverError) resilience.Result {
	if e == nil {
		return resilience.Result{Category: resilience.CategorySuccess}
	}
	if e.Reason == OpenAIStateRepairReason {
		return resilience.Result{Category: resilience.CategoryClientError, Reason: string(OpenAIStateRepairReason)}
	}
	if e.Reason == OpenAIRelayGroupBlockReason {
		// The client sees the same content refusal whatever code or wording
		// the relay attached to it.
		return resilience.Result{Category: resilience.CategoryClientError, Reason: resilience.ReasonContentPolicy}
	}
	if e.IsOpenAIPersistentEffortRefusal() {
		return resilience.Result{Category: resilience.CategoryClientError, Reason: string(OpenAIPersistentEffortRefusedReason)}
	}
	if e.Reason == openAIUpstreamRequestRestrictionReason {
		if e.Scope == GatewayFailureScopeRequest {
			return resilience.Result{Category: resilience.CategoryClientError, Reason: string(openAIUpstreamRequestRestrictionReason)}
		}
		return resilience.Result{Category: resilience.CategoryUpstreamRequestRestriction, Reason: string(openAIUpstreamRequestRestrictionReason)}
	}
	if e.Reason == openAIModelUnavailableReason {
		if e.Scope == GatewayFailureScopeRequest {
			return resilience.Result{Category: resilience.CategoryClientError, Reason: string(openAIModelUnavailableReason)}
		}
		return resilience.Result{Category: resilience.CategoryModelUnsupported, Reason: string(openAIModelUnavailableReason)}
	}
	if e.IsCapabilityStreamOnly() {
		return resilience.Result{Category: resilience.CategoryClientError, Reason: resilience.ReasonCapabilityStreamOnly}
	}
	if e.RequestScopedTransient && !resilience.Current().DecisionV2On() {
		return resilience.Result{Category: resilience.CategoryCapacityShed, Reason: "request_scoped"}
	}
	if e.isOpenAIWrappedRequestRejection() {
		// Use the request predicates' status for text-only safety refusals, while
		// preserving the validated upstream status on the error itself.
		msg := strings.TrimSpace(extractUpstreamErrorMessage(e.ResponseBody))
		result := classifyUpstreamHTTP(http.StatusForbidden, e.ResponseHeaders, e.ResponseBody, msg)
		if result.Category != resilience.CategoryClientError {
			return resilience.Result{Category: resilience.CategoryClientError, Reason: "wrapped_request_rejection"}
		}
		return result
	}
	if e.Reason == GeminiRecoveryPendingReason {
		return resilience.Result{Category: resilience.CategoryTransient, Reason: string(GeminiRecoveryPendingReason)}
	}
	if e.IsCredentialFailure() {
		return resilience.Result{Category: resilience.CategoryAuth, Reason: "credential_failure"}
	}
	if e.Reason == OpenAIStreamForbiddenReason {
		return resilience.Result{Category: resilience.CategoryTransient, Reason: string(OpenAIStreamForbiddenReason)}
	}
	if e.Reason == OpenAIAlphaSearchE5001Reason {
		return resilience.Result{Category: resilience.CategoryTransient, Reason: string(OpenAIAlphaSearchE5001Reason)}
	}
	if isGrokTemporaryUnavailable422Failover(e) {
		return resilience.Result{Category: resilience.CategoryTransient, Reason: "grok_service_temporarily_unavailable"}
	}
	msg := strings.TrimSpace(extractUpstreamErrorMessage(e.ResponseBody))
	result := classifyUpstreamHTTP(e.StatusCode, e.ResponseHeaders, e.ResponseBody, msg)
	if !e.NonInference {
		result = classifyInferenceUpstreamHTTP(e.StatusCode, e.ResponseHeaders, e.ResponseBody, msg)
	}
	if result.Category == resilience.CategorySuccess && e.RequestScopedTransient {
		return resilience.Result{Category: resilience.CategoryTransient, Reason: "request_scoped_transient"}
	}
	return result
}

// opsResilienceCategory classifies an upstream error event for the ops
// record (design §2, tasks 1.2): HTTP answers by status and body, failed
// stream events (status 200) by their code and message.
func opsResilienceCategory(ev *OpsUpstreamErrorEvent) string {
	if ev == nil || !resilience.Current().FailureOn() {
		return ""
	}
	body := []byte(ev.UpstreamResponseBody)
	if ev.Kind == "first_output_timeout" {
		// Keep the historical ops category; kind/reason carry the typed cause.
		return string(resilience.CategoryTransient)
	}
	switch {
	case ev.UpstreamStatusCode == http.StatusNotFound && ev.Kind == "failover":
		return string(classifyInferenceUpstreamHTTP(ev.UpstreamStatusCode, nil, body, ev.Message).Category)
	case ev.UpstreamStatusCode >= 400:
		return opsHTTPResilienceCategory(ev.UpstreamStatusCode, nil, body, ev.Message, &Account{Platform: ev.Platform})
	case ev.UpstreamStatusCode == http.StatusOK && (len(body) > 0 || ev.Message != ""):
		// A Responses response.failed carries its error under "response".
		return string(classifyUpstreamOutcome(resilience.Outcome{
			Source:     resilience.SourceStreamEvent,
			StatusCode: http.StatusOK,
			Message:    ev.Message,
			Body:       body,
		}).Category)
	}
	return ""
}

// unclassifiedSampler limits the sampled log of upstream 4xx answers that no
// rule recognised (tasks 1.3) to about ten lines a minute per process.
var unclassifiedSampler = struct {
	mu     sync.Mutex
	tokens float64
	last   time.Time
}{tokens: unclassifiedSampleBurst}

const (
	unclassifiedSampleBurst  = 10
	unclassifiedSamplePerSec = 10.0 / 60
)

func sampleUnclassified(now time.Time) bool {
	unclassifiedSampler.mu.Lock()
	defer unclassifiedSampler.mu.Unlock()
	if !unclassifiedSampler.last.IsZero() {
		unclassifiedSampler.tokens = min(unclassifiedSampleBurst,
			unclassifiedSampler.tokens+now.Sub(unclassifiedSampler.last).Seconds()*unclassifiedSamplePerSec)
	}
	unclassifiedSampler.last = now
	if unclassifiedSampler.tokens < 1 {
		return false
	}
	unclassifiedSampler.tokens--
	return true
}

// logUnclassified writes a scrubbed, length-limited sample of an upstream 4xx
// answer that only its status code classified, so new relay wordings can be
// added to failure.balance_keywords_extra or the built-in rules.
func logUnclassified(ctx context.Context, account *Account, statusCode int, body []byte, upstreamMsg string, res resilience.Result) {
	// 401 and 402 mean what their status says; a 403 classified by status
	// alone may be a balance answer in unknown words, so it is sampled.
	if account == nil || statusCode < 400 || statusCode >= 500 || statusCode == http.StatusUnauthorized ||
		statusCode == http.StatusPaymentRequired || !res.StatusOnly() || !sampleUnclassified(time.Now()) {
		return
	}
	tenant := opaquestate.DigesterFromContext(ctx)
	message := SanitizeUpstreamErrorMessage(firstNonEmpty(upstreamMsg, ExtractUpstreamErrorMessage(body)))
	code, _ := opaquestate.ParseErrorCode(extractUpstreamErrorCode(body))
	slog.Info("resilience.unclassified",
		"account_id", account.ID,
		"platform", account.Platform,
		"status", statusCode,
		"category", string(res.Category),
		"error_type", opaquestate.ParseErrorType(strings.TrimSpace(gjson.GetBytes(body, "error.type").String())).String(),
		"error_code", code.String(),
		"message", logredact.OpaqueText(message, tenant),
	)
}
