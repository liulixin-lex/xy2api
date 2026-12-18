package service

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sort"
	"strings"
	"time"

	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

func schedAdminTempSource(reason string) string {
	var v struct {
		Source         string `json:"source"`
		MatchedKeyword string `json:"matched_keyword"`
	}
	_ = json.Unmarshal([]byte(reason), &v)
	switch {
	case IsAccountSchedulingThresholdReason(reason):
		return "usage"
	case resilience.IsBalancePause(reason):
		return "balance"
	case strings.Contains(reason, "POST_OUTPUT"):
		return "post_output"
	case strings.Contains(reason, resilience.Reason403Cooldown) || strings.Contains(reason, "403_cooldown"):
		return "403"
	case v.MatchedKeyword == "stream_timeout":
		return "stream_timeout"
	case strings.HasPrefix(reason, resilience.ReasonPrefixTransient):
		return "transient"
	case v.Source == "auth" || strings.HasPrefix(reason, "auth:"):
		return "auth"
	case v.Source == "transient" || v.Source == "post_output" || v.Source == "balance" || v.Source == "usage" || v.Source == "403" || v.Source == "stream_timeout":
		return v.Source
	case v.MatchedKeyword != "" || strings.HasPrefix(strings.TrimSpace(reason), "{"):
		return "rule"
	default:
		return "rule"
	}
}
func schedAdminLimitUntil(v any) *time.Time {
	m, ok := v.(map[string]any)
	if !ok {
		return nil
	}
	raw, _ := m["rate_limit_reset_at"].(string)
	t, e := time.Parse(time.RFC3339Nano, raw)
	if e != nil {
		return nil
	}
	return &t
}
func (s *SchedAdminService) AutoStates(ctx context.Context, id int64) ([]SchedAutoState, error) {
	a, e := s.account(ctx, id)
	if e != nil {
		return nil, e
	}
	return s.autoStates(ctx, a, s.d.Now())
}
func (s *SchedAdminService) autoStates(ctx context.Context, a *Account, now time.Time) ([]SchedAutoState, error) {
	out := []SchedAutoState{}
	add := func(key, kind string, until *time.Time, clear bool, why string) {
		out = append(out, SchedAutoState{Key: key, Kind: kind, Scope: "account", Until: until, Clearable: clear, Why: why})
	}
	if a.Status == StatusError {
		add("error", "error", nil, true, "")
	}
	if a.RateLimitResetAt != nil && now.Before(*a.RateLimitResetAt) {
		add("rate_limit", "rate_limit", a.RateLimitResetAt, true, "")
	}
	if a.OverloadUntil != nil && now.Before(*a.OverloadUntil) {
		add("overload", "overload", a.OverloadUntil, true, "")
	}
	if a.TempUnschedulableUntil != nil && now.Before(*a.TempUnschedulableUntil) {
		source := schedAdminTempSource(a.TempUnschedulableReason)
		add("temp", "temp_"+source, a.TempUnschedulableUntil, true, "")
	}
	if limits, ok := a.Extra["model_rate_limits"].(map[string]any); ok {
		for key, v := range limits {
			until := schedAdminLimitUntil(v)
			if a.Platform == PlatformGemini {
				until = a.modelRateLimitResetAt(key)
			}
			iq := strings.HasPrefix(key, "iq:")
			if !iq && (until == nil || !now.Before(*until)) {
				continue
			}
			kind, why, stateKey := "model_limit", "", "model_limit:"+key
			if iq {
				kind, why, stateKey = "iq_gate", "iq_gate", key
			}
			scope, model := "model", strings.TrimPrefix(key, "iq:")
			if state, ok := geminiCooldownState(a, key); ok && geminiCooldownLimitMatches(a, key, state) {
				why = "gemini_" + state.Reason
				if state.LeaseUntil.After(now) {
					why = "gemini_recovery"
				}
				if key == GeminiAccountCooldownScope {
					scope, model = "account", ""
				}
			}
			out = append(out, SchedAutoState{Key: stateKey, Kind: kind, Scope: scope, Model: model, Until: until, Clearable: !iq, Why: why})
		}
	}
	if s.d.Transient != nil {
		for _, v := range s.d.Transient.List(a.ID) {
			out = append(out, SchedAutoState{Key: v.Key, Kind: v.Kind, Scope: v.Scope, Model: v.Model, Until: v.Until, Clearable: true})
		}
	}
	if s.d.Resilience != nil {
		out = append(out, s.d.Resilience.schedAdminLocalStates(a, now)...)
	}
	learned := a.CapabilityLearned(now)
	if len(learned) > 0 {
		until := learned[0].ExpiresAt
		for _, v := range learned {
			if v.ExpiresAt.After(until) {
				until = v.ExpiresAt
			}
		}
		add("capability_learned", "capability_learned", &until, true, "")
	}
	var markedUntil, persistentUntil time.Time
	for key, value := range a.Extra {
		if !strings.HasPrefix(key, CapabilityMarksExtraKey+"_") {
			continue
		}
		mark := capabilityMarkFromExtra(value)
		if mark == nil || mark.Fingerprint != capabilityFingerprint(a) || !mark.ExpiresAt.After(now) {
			continue
		}
		until := &markedUntil
		if mark.Reason == persistentEffortMarkReason {
			until = &persistentUntil
		}
		if mark.ExpiresAt.After(*until) {
			*until = mark.ExpiresAt
		}
	}
	if !persistentUntil.IsZero() {
		add("persistent_cooldown", "persistent_cooldown", &persistentUntil, true, "")
	}
	if !markedUntil.IsZero() {
		add("capability_marked", "capability_marked", &markedUntil, true, "")
	}
	if !a.Schedulable || a.Status == StatusDisabled || a.Status == StatusInactive {
		add("manual_off", "manual_off", nil, false, "manual_off")
	}
	if a.AutoPauseOnExpired && a.ExpiresAt != nil && !now.Before(*a.ExpiresAt) {
		add("expired", "expired", a.ExpiresAt, false, "expired")
	}
	if a.IsAPIKeyOrBedrock() && a.IsQuotaExceeded() {
		add("quota", "quota", nil, false, "quota")
	}
	var thresholds map[string]int
	if s.d.Thresholds != nil {
		thresholds = s.d.Thresholds(ctx)
	}
	if d := EvaluateAccountSchedulingThreshold(a, thresholds, now); d.ShouldPause {
		add("quota_auto_pause", "quota_auto_pause", d.Until, false, "quota_auto_pause")
	}
	if g := s.d.Gateway; g != nil && g.openAICodexTicketEnabledContext(ctx) {
		cfg := g.openAICodexTicketConfig()
		cfg.Enabled = true
		for _, st := range OpenAICodexTicketStatuses(a, cfg, now) {
			if st.Blocked || g.codexQualityBlocks(a, st.Model) {
				out = append(out, SchedAutoState{Key: "codex_ticket:" + st.Model, Kind: "codex_ticket", Scope: "model", Model: st.Model, Until: st.ExpiresAt, Why: "codex_ticket"})
			}
		}
	}
	if a.ParentAccountID != nil {
		parent, e := s.d.Accounts.GetByID(ctx, *a.ParentAccountID)
		if e != nil && !errors.Is(e, ErrAccountNotFound) {
			return nil, e
		}
		if !parentHealthyForShadow(a, func(int64) *Account { return parent }) {
			add(fmt.Sprintf("parent_blocked:%d", *a.ParentAccountID), "parent_blocked", nil, false, "parent")
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out, nil
}
func (s *SchedAdminService) ClearAutoState(ctx context.Context, id int64, key string, op int64) (bool, error) {
	a, e := s.account(ctx, id)
	if e != nil {
		return false, e
	}
	states, e := s.autoStates(ctx, a, s.d.Now())
	if e != nil {
		return false, e
	}
	for _, v := range states {
		if v.Key == key {
			if !v.Clearable {
				return false, infraerrors.BadRequest("STATE_READ_ONLY", v.Why)
			}
			ok, e := s.clearState(ctx, a, key)
			if e != nil {
				return false, e
			}
			if !ok {
				return false, infraerrors.Conflict("STATE_CHANGED", "State has changed")
			}
			return true, nil
		}
	}
	return false, infraerrors.NotFound("AUTO_STATE_NOT_FOUND", "Automatic state not found")
}
func (s *SchedAdminService) clearState(ctx context.Context, a *Account, key string) (bool, error) {
	switch key {
	case "error":
		ok, e := s.d.Accounts.SchedAdminClearError(ctx, a.ID, a.ErrorMessage)
		if e != nil || !ok {
			return ok, e
		}
		if r := s.d.RateLimit; r != nil && r.tokenCacheInvalidator != nil && a.IsOAuth() {
			if err := r.tokenCacheInvalidator.InvalidateToken(ctx, a); err != nil {
				slog.Warn("recover_account_state_invalidate_token_failed", "account_id", a.ID, "error", err)
			}
		}
		if strings.Contains(strings.ToLower(a.ErrorMessage), "403") {
			e = s.schedAdminCounters(ctx, a.ID, "403")
		}
		if strings.Contains(strings.ToLower(a.ErrorMessage), "timeout") {
			e = errors.Join(e, s.schedAdminCounters(ctx, a.ID, "stream_timeout"))
		}
		return true, e
	case "rate_limit":
		return s.d.Accounts.SchedAdminClear429(ctx, a.ID, a.RateLimitedAt, a.RateLimitResetAt)
	case "overload":
		return s.d.Accounts.SchedAdminClearOverload(ctx, a.ID, a.OverloadUntil)
	case "temp":
		ok, e := s.d.Accounts.SchedAdminClearTemp(ctx, a.ID, a.TempUnschedulableReason, a.TempUnschedulableUntil)
		if e != nil || !ok {
			return ok, e
		}
		cacheErr := s.clearTempCache(ctx, a)
		counterErr := s.schedAdminCounters(ctx, a.ID, schedAdminTempSource(a.TempUnschedulableReason))
		return cacheErr == nil && counterErr == nil, errors.Join(cacheErr, counterErr)
	case "same_site":
		return s.d.Resilience.schedAdminClearSameSite(a.ID), nil
	case "post_output":
		return s.d.Resilience.schedAdminClearPostOutput(a.ID), nil
	case "capability_learned", "capability_marked", "persistent_cooldown":
		if s.d.Capability == nil {
			return false, infraerrors.ServiceUnavailable("CAPABILITY_UNAVAILABLE", "Capability service is unavailable")
		}
		switch key {
		case "capability_marked":
			return true, s.d.Capability.ClearAccountCapabilityMarks(ctx, a.ID)
		case "persistent_cooldown":
			return true, s.d.Capability.ClearAccountPersistentCooldown(ctx, a.ID)
		}
		return true, s.d.Capability.ClearAccountStreamOnlyLearning(ctx, a.ID)
	}
	if strings.HasPrefix(key, "model_limit:") {
		raw := strings.TrimPrefix(key, "model_limit:")
		if strings.HasPrefix(raw, "iq:") {
			return false, infraerrors.BadRequest("STATE_READ_ONLY", "iq_gate")
		}
		limits, _ := a.Extra["model_rate_limits"].(map[string]any)
		original, ok := limits[raw]
		if !ok {
			return false, nil
		}
		return s.d.Accounts.SchedAdminClearModelLimit(ctx, a.ID, raw, original)
	}
	if strings.HasPrefix(key, "model_transient:") && s.d.Transient != nil {
		return s.d.Transient.Clear(a.ID, strings.TrimPrefix(key, "model_transient:")), nil
	}
	return false, nil
}
func (s *SchedAdminService) clearTempCache(ctx context.Context, a *Account) error {
	if s.d.RateLimit == nil || s.d.RateLimit.tempUnschedCache == nil {
		return nil
	}
	cache := s.d.RateLimit.tempUnschedCache
	conditional, ok := cache.(interface {
		SchedAdminDeleteTempIf(context.Context, int64, string, *time.Time) (bool, error)
	})
	if !ok {
		return infraerrors.ServiceUnavailable("CONDITIONAL_CACHE_REQUIRED", "Conditional temporary state cache is required")
	}
	cleared, err := conditional.SchedAdminDeleteTempIf(ctx, a.ID, a.TempUnschedulableReason, a.TempUnschedulableUntil)
	if err != nil || cleared {
		return err
	}
	current, err := s.account(ctx, a.ID)
	if err != nil {
		return err
	}
	if current.TempUnschedulableUntil != nil || current.TempUnschedulableReason != "" {
		return infraerrors.Conflict("STATE_CHANGED", "State has changed")
	}
	return cache.DeleteTempUnsched(ctx, a.ID)
}

func (s *SchedAdminService) Reset(ctx context.Context, id, op int64) (SchedAdminReset, error) {
	out := SchedAdminReset{AccountID: id, Cleared: []string{}, Kept: []SchedAdminResetKept{}, Failed: []SchedAdminResetFailed{}}
	a, e := s.account(ctx, id)
	if e != nil {
		return out, e
	}
	failed := map[string]bool{}
	finish := func(kind string, ok bool, err error) {
		if err != nil {
			if !failed[kind] {
				out.Failed = append(out.Failed, SchedAdminResetFailed{Kind: kind})
				failed[kind] = true
			}
			out.Cleared = slices.DeleteFunc(out.Cleared, func(v string) bool { return v == kind })
		} else if ok && !failed[kind] && !slices.Contains(out.Cleared, kind) {
			out.Cleared = append(out.Cleared, kind)
		}
	}
	// Capture local entries before Reset invokes this instance's ClearLocal callback.
	states := []SchedAutoState{}
	if a.Status == StatusError {
		states = append(states, SchedAutoState{Key: "error", Kind: "error"})
	}
	if a.RateLimitedAt != nil || a.RateLimitResetAt != nil {
		states = append(states, SchedAutoState{Key: "rate_limit", Kind: "rate_limit"})
	}
	if a.OverloadUntil != nil {
		states = append(states, SchedAutoState{Key: "overload", Kind: "overload"})
	}
	if a.TempUnschedulableUntil != nil || a.TempUnschedulableReason != "" {
		states = append(states, SchedAutoState{Key: "temp", Kind: "temp_" + schedAdminTempSource(a.TempUnschedulableReason)})
	}
	if limits, ok := a.Extra["model_rate_limits"].(map[string]any); ok {
		for raw := range limits {
			if !strings.HasPrefix(raw, "iq:") {
				states = append(states, SchedAutoState{Key: "model_limit:" + raw, Kind: "model_limit"})
			}
		}
	}
	if s.d.Transient != nil {
		for _, v := range s.d.Transient.List(id) {
			states = append(states, SchedAutoState{Key: v.Key, Kind: v.Kind})
		}
	}
	states = append(states, s.d.Resilience.schedAdminResetLocalStates(id)...)
	if a.Extra[capabilityLearnedResponsesKey] != nil || a.Extra[capabilityLearnedChatKey] != nil {
		states = append(states, SchedAutoState{Key: "capability_learned", Kind: "capability_learned"})
	}
	marks := map[string]bool{}
	for key, value := range a.Extra {
		if strings.HasPrefix(key, CapabilityMarksExtraKey+"_") && value != nil {
			if isPersistentCooldownMark(value) {
				marks["persistent_cooldown"] = true
			} else {
				marks["capability_marked"] = true
			}
		}
	}
	for kind := range marks {
		states = append(states, SchedAutoState{Key: kind, Kind: kind})
	}
	sort.Slice(states, func(i, j int) bool { return states[i].Key < states[j].Key })
	resetAt, e := s.d.Engine.Reset(ctx, id)
	if errors.Is(e, sql.ErrNoRows) || errors.Is(e, ErrAccountNotFound) {
		return out, ErrAccountNotFound
	}
	finish("quality", e == nil, e)
	if e == nil {
		out.ResetAt = schedAdminTime(resetAt)
		finish("session_avoid", true, nil)
	}
	for _, v := range states {
		ok, e := s.clearState(ctx, a, v.Key)
		if v.Kind == "model_transient" || v.Kind == "same_site" || v.Kind == "post_output" {
			ok = e == nil
		}
		if e == nil && !ok {
			e = infraerrors.Conflict("STATE_CHANGED", "State has changed")
		}
		finish(v.Kind, ok, e)
	}
	for _, source := range []string{"403", "stream_timeout"} {
		if err := s.schedAdminCounters(ctx, id, source); err != nil {
			kind := "temp_" + source
			if a.Status == StatusError && ((source == "403" && strings.Contains(a.ErrorMessage, "403")) || (source == "stream_timeout" && strings.Contains(strings.ToLower(a.ErrorMessage), "timeout"))) {
				kind = "error"
			}
			finish(kind, false, err)
		}
	}
	s.ClearLocal(id, resetAt)
	states, e = s.AutoStates(ctx, id)
	if e != nil {
		finish("auto_states", false, e)
	} else {
		for _, v := range states {
			if !v.Clearable {
				item := SchedAdminResetKept{Kind: v.Kind}
				if v.Until != nil {
					item.Until = schedAdminTime(*v.Until)
				}
				duplicate := slices.ContainsFunc(out.Kept, func(x SchedAdminResetKept) bool {
					return x.Kind == item.Kind && ((x.Until == nil && item.Until == nil) || (x.Until != nil && item.Until != nil && *x.Until == *item.Until))
				})
				if !duplicate {
					out.Kept = append(out.Kept, item)
				}
			}
		}
	}

	return out, nil
}
