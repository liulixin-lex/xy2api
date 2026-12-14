// Package resilience holds the gateway resilience rules: upstream failure
// classification, request budgets, penalties and balance pauses,
// pre-output keepalive frames and storm protection. It has no I/O and no
// service types so every rule can be unit tested; the service and handler
// layers call it through small hooks.
package resilience

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"sync/atomic"
	"unicode/utf8"
)

// SettingKey is the settings-table key of the stored JSON.
const SettingKey = "gateway_resilience_settings"

// Settings is the full gateway_resilience_settings document. The master
// switch restores the pre-resilience behavior; newer child switches restore
// the behavior preceding their own introduction.
type Settings struct {
	Collab                 CollabSettings                 `json:"collab"`
	Enabled                bool                           `json:"enabled"`
	Failure                FailureSettings                `json:"failure"`
	Session                SessionSettings                `json:"session"`
	AnthropicLatencyHold   SwitchSettings                 `json:"anthropic_latency_hold"`
	SameSiteHold           SwitchSettings                 `json:"same_site_hold"`
	CollaborationPlaintext CollaborationPlaintextSettings `json:"collaboration_plaintext"`
	LastResort             SwitchSettings                 `json:"last_resort"`
	Balance                BalanceSettings                `json:"balance"`
	Budget                 BudgetSettings                 `json:"budget"`
	Keepalive              KeepaliveSettings              `json:"keepalive"`
	Stall                  StallSettings                  `json:"stall"`
	Disconnect             DisconnectSettings             `json:"disconnect"`
	Errors                 ErrorSettings                  `json:"errors"`
	FallbackGroup          FallbackSettings               `json:"fallback_group"`
	Reservation            ReservationSettings            `json:"reservation"`
	Stream                 StreamSettings                 `json:"stream"`
	Capability             CapabilitySettings             `json:"capability"`
	FCOCompat              FCOCompatSettings              `json:"fco_compat"`
	EncryptedState         EncryptedStateSettings         `json:"encrypted_state"`
}

// Modes of the standalone function_call_output compatibility rewrite.
const (
	// FCOCompatModeOff leaves outbound bodies untouched.
	FCOCompatModeOff = "off"
	// FCOCompatModeReactive rewrites and resends once after the upstream
	// rejects a body for that reason.
	FCOCompatModeReactive = "reactive"
	// FCOCompatModeProactive rewrites before sending to a third-party relay.
	FCOCompatModeProactive = "proactive"
	// FCOCompatMaxAdminNames caps the administrator name list.
	FCOCompatMaxAdminNames = 64
)

// fcoCompatAdminNameMaxLen matches the 128-character cap Codex applies when it
// derives a name from an external key.
const fcoCompatAdminNameMaxLen = 128

// fcoCompatReservedPagePartPrefix reserves every page-part name: the built-in
// rule owns the whole family, not just well-formed N_of_M suffixes.
const fcoCompatReservedPagePartPrefix = "codex_apps_selected_page_part_"

// fcoCompatReservedNames are the names the built-in rules own. Administrators
// cannot add them, so an appended entry never changes a built-in rule.
var fcoCompatReservedNames = map[string]struct{}{
	"browser_info":         {},
	"goal_objective":       {},
	"untrusted_context":    {},
	"ide_context":          {},
	"untrusted_content":    {},
	"proposed_plan":        {},
	"terminal_info":        {},
	"browser_tabs":         {},
	"codex_apps_open_page": {},
}

// FCOCompatSettings controls the rewrite of standalone function_call_output
// items (agent namespace, no call_id) that third-party relays reject.
// AdminNames extends the built-in agent-namespace names; names are exact and
// case-sensitive.
type FCOCompatSettings struct {
	Mode       string   `json:"mode"`
	AdminNames []string `json:"admin_names"`
}

// ValidFCOCompatMode reports whether mode is off, reactive or proactive.
func ValidFCOCompatMode(mode string) bool {
	switch mode {
	case FCOCompatModeOff, FCOCompatModeReactive, FCOCompatModeProactive:
		return true
	default:
		return false
	}
}

// IsFCOCompatReservedName reports whether a built-in rule owns name.
func IsFCOCompatReservedName(name string) bool {
	if _, ok := fcoCompatReservedNames[name]; ok {
		return true
	}
	return strings.HasPrefix(name, fcoCompatReservedPagePartPrefix)
}

// ValidFCOCompatAdminName reports whether name matches ^[A-Za-z0-9_]{1,128}$
// and is not reserved. It does not trim: surrounding whitespace is invalid.
func ValidFCOCompatAdminName(name string) bool {
	if !fcoCompatAdminNameShape(name) {
		return false
	}
	return !IsFCOCompatReservedName(name)
}

func fcoCompatAdminNameShape(name string) bool {
	if name == "" || len(name) > fcoCompatAdminNameMaxLen {
		return false
	}
	for i := 0; i < len(name); i++ {
		c := name[i]
		if (c < 'a' || c > 'z') && (c < 'A' || c > 'Z') && (c < '0' || c > '9') && c != '_' {
			return false
		}
	}
	return true
}

// fcoCompatNameForError keeps an echoed invalid name short.
func fcoCompatNameForError(name string) string {
	const limit = 48
	if len(name) <= limit {
		return name
	}
	return name[:limit] + "..."
}

// normalizeFCOCompatAdminNames returns a new sorted list without exact
// duplicates. Entries are not trimmed, so invalid ones still fail Validate.
func normalizeFCOCompatAdminNames(names []string) []string {
	out := append(make([]string, 0, len(names)), names...)
	slices.Sort(out)
	return slices.Compact(out)
}

// StreamSettings controls stream protocol staging and terminal recognition.
type StreamSettings struct {
	PreludeStaging         bool `json:"prelude_staging"`
	NativePreludeWhitelist bool `json:"native_prelude_whitelist"`
	StrictTerminal         bool `json:"strict_terminal"`
}

// CapabilitySettings controls learned upstream capability state.
type CapabilitySettings struct {
	StreamOnlyLearning bool `json:"stream_only_learning"`
	LearnTTLSeconds    int  `json:"learn_ttl_seconds"`
}

// SwitchSettings is a capability with only an on/off switch.
type SwitchSettings struct {
	Enabled bool `json:"enabled"`
}

// CollaborationPlaintextSettings opts verified upstream models into the Codex
// collaboration plaintext channel. Models are final, mapped upstream names.
type CollaborationPlaintextSettings struct {
	ObserveCoverage bool     `json:"observe_coverage"`
	Enabled         bool     `json:"enabled"`
	Models          []string `json:"models"`
}

// FailureSettings tunes classification and soft cooldowns.
type FailureSettings struct {
	TransientCooldownSeconds int      `json:"transient_cooldown_seconds"`
	RetryAfterCapSeconds     int      `json:"retry_after_cap_seconds"`
	BalanceKeywordsExtra     []string `json:"balance_keywords_extra"`
	DecisionV2               bool     `json:"decision_v2"`
	// RelayGroupBlock moves a request refused by a relay's own group filter
	// to another upstream site.
	RelayGroupBlock RelayGroupBlockSettings `json:"relay_group_block"`
}

// SessionSettings tunes session failure handling.
type SessionSettings struct {
	Enabled             bool `json:"enabled"`
	PostOutputRebind    bool `json:"post_output_rebind"`
	StreakThreshold     int  `json:"streak_threshold"`
	StreakWindowSeconds int  `json:"streak_window_seconds"`
	AvoidSeconds        int  `json:"avoid_seconds"`
}

// BalanceSettings tunes the balance pause: an account whose relay reports an
// exhausted balance is paused for PauseSeconds, then real traffic retries it.
// Documents stored by 0.4.0-rc.1 carry more fields; Parse ignores them.
type BalanceSettings struct {
	Enabled      bool `json:"enabled"`
	PauseSeconds int  `json:"pause_seconds"`
}

// FirstOutputTimeouts are per reasoning-effort first-output timeouts.
type FirstOutputTimeouts struct {
	Default int `json:"default"`
	High    int `json:"high"`
	XHigh   int `json:"xhigh"`
	Max     int `json:"max"`
}

// BudgetSettings tunes the per-request attempt and time budget.
type BudgetSettings struct {
	BudgetStart                       string              `json:"budget_start"`
	BudgetCutAttribution              string              `json:"budget_cut_attribution"`
	Enabled                           bool                `json:"enabled"`
	MaxAttempts                       int                 `json:"max_attempts"`
	PreOutputBudgetSeconds            int                 `json:"pre_output_budget_seconds"`
	FirstOutputTimeoutSeconds         FirstOutputTimeouts `json:"first_output_timeout_seconds"`
	AnthropicFirstEventTimeoutSeconds int                 `json:"anthropic_first_event_timeout_seconds"`
	GeminiFirstEventTimeoutSeconds    int                 `json:"gemini_first_event_timeout_seconds"`
	// GeminiNonstreamTimeoutSeconds bounds a nonstream Gemini text attempt, whose
	// first byte only arrives once the whole answer has been generated.
	GeminiNonstreamTimeoutSeconds int            `json:"gemini_nonstream_timeout_seconds"`
	ModelOverrides                map[string]int `json:"model_overrides"`
	SameAccountRetryMax           int            `json:"same_account_retry_max"`
	GeminiSameAccountRetries      int            `json:"gemini_same_account_retries"`
	UpstreamRetryAfterCapSeconds  int            `json:"upstream_retry_after_cap_seconds"`
}

// KeepaliveSettings tunes the pre-output keepalive.
type KeepaliveSettings struct {
	Enabled           bool     `json:"enabled"`
	DelaySeconds      int      `json:"delay_seconds"`
	IntervalSeconds   int      `json:"interval_seconds"`
	Edges             []string `json:"edges"`
	SkipOfficialOAuth bool     `json:"skip_official_oauth"`
}

// StallSettings tunes the text stall detector.
type StallSettings struct {
	Enabled          bool `json:"enabled"`
	TextStallSeconds int  `json:"text_stall_seconds"`
	// GeminiTextStallSeconds replaces TextStallSeconds for Gemini, which stays
	// silent while it generates a function call.
	GeminiTextStallSeconds int `json:"gemini_text_stall_seconds"`
}

// AbuseGuardSettings bills repeated undelivered requests.
type AbuseGuardSettings struct {
	Enabled          bool   `json:"enabled"`
	ThresholdPerHour int    `json:"threshold_per_hour"`
	Mode             string `json:"mode"`
}

// DisconnectSettings tunes client disconnect handling.
type DisconnectSettings struct {
	Enabled                bool               `json:"enabled"`
	CancelUndelivered      bool               `json:"cancel_undelivered"`
	PartialDrainMaxSeconds int                `json:"partial_drain_max_seconds"`
	AbuseGuard             AbuseGuardSettings `json:"abuse_guard"`
}

// RangeSettings is an inclusive range in seconds.
type RangeSettings struct {
	Min int `json:"min"`
	Max int `json:"max"`
}

// FastFailSettings tunes the per-key fast fail.
type FastFailSettings struct {
	Enabled       bool `json:"enabled"`
	WindowSeconds int  `json:"window_seconds"`
	Threshold     int  `json:"threshold"`
}

// TurnCapSettings tunes the failed-turn cap (design §9.7).
type TurnCapSettings struct {
	Enabled       bool `json:"enabled"`
	Failures      int  `json:"failures"`
	WindowSeconds int  `json:"window_seconds"`
}

// ErrorSettings tunes error semantics and storm protection.
type ErrorSettings struct {
	Enabled                      bool             `json:"enabled"`
	NoAccountRetryAfter          RangeSettings    `json:"no_account_retry_after"`
	ConfigRetryAfterSeconds      int              `json:"config_retry_after_seconds"`
	ReservationRetryAfterSeconds int              `json:"reservation_retry_after_seconds"`
	NegativeCacheSeconds         int              `json:"negative_cache_seconds"`
	FastFail                     FastFailSettings `json:"fast_fail"`
	TurnCap                      TurnCapSettings  `json:"turn_cap"`
	FailedFrameRetryAfter        bool             `json:"failed_frame_retry_after"`
	CodexRetryAfterCapSeconds    int              `json:"codex_retry_after_cap_seconds"`
}

// FallbackSettings tunes the availability fallback group.
type FallbackSettings struct {
	Enabled             bool `json:"enabled"`
	ReturnStableSeconds int  `json:"return_stable_seconds"`
	BindingTTLSeconds   int  `json:"binding_ttl_seconds"`
}

// ReservationSettings tunes the in-flight balance reservation estimate.
type ReservationSettings struct {
	CacheAwareEstimate bool `json:"cache_aware_estimate"`
	OutputP99Cap       bool `json:"output_p99_cap"`
}

// Defaults returns the documented default settings (design §10).
func Defaults() Settings {
	return Settings{
		Collab:                 DefaultCollabSettings(),
		Enabled:                true,
		Failure:                FailureSettings{TransientCooldownSeconds: 30, RetryAfterCapSeconds: 120, BalanceKeywordsExtra: []string{}, DecisionV2: true, RelayGroupBlock: RelayGroupBlockSettings{Mode: RelayGroupBlockOff, Groups: []int64{}}},
		Session:                SessionSettings{Enabled: true, PostOutputRebind: true, StreakThreshold: 2, StreakWindowSeconds: 600, AvoidSeconds: 600},
		LastResort:             SwitchSettings{Enabled: true},
		AnthropicLatencyHold:   SwitchSettings{Enabled: true},
		SameSiteHold:           SwitchSettings{Enabled: true},
		CollaborationPlaintext: CollaborationPlaintextSettings{ObserveCoverage: true, Models: []string{}},
		Balance:                BalanceSettings{Enabled: true, PauseSeconds: 300},
		// Of attempts still silent at 20s in 48 h of production data, about half
		// remained silent at 30s and one tenth at 60s; fresh attempts on healthy
		// accounts produced a first byte within seconds. The last candidate is
		// governed only by the remaining request budget (Budget.AttemptTimeout).
		Budget: BudgetSettings{
			BudgetStart:                       BudgetStartArrival,
			BudgetCutAttribution:              BudgetAttributionObserve,
			Enabled:                           true,
			MaxAttempts:                       4,
			PreOutputBudgetSeconds:            240,
			FirstOutputTimeoutSeconds:         FirstOutputTimeouts{Default: 20, High: 25, XHigh: 30, Max: 30},
			AnthropicFirstEventTimeoutSeconds: 90,
			GeminiFirstEventTimeoutSeconds:    60,
			GeminiNonstreamTimeoutSeconds:     150,
			ModelOverrides:                    map[string]int{},
			SameAccountRetryMax:               1,
			GeminiSameAccountRetries:          1,
			UpstreamRetryAfterCapSeconds:      60,
		},
		Keepalive: KeepaliveSettings{Enabled: true, DelaySeconds: 15, IntervalSeconds: 10, Edges: []string{"cf", "esa"}, SkipOfficialOAuth: true},
		Stall:     StallSettings{Enabled: true, TextStallSeconds: 120, GeminiTextStallSeconds: 240},
		Disconnect: DisconnectSettings{
			Enabled:                true,
			CancelUndelivered:      true,
			PartialDrainMaxSeconds: 180,
			AbuseGuard:             AbuseGuardSettings{Enabled: true, ThresholdPerHour: 30, Mode: AbuseModeBillUpstreamCost},
		},
		Errors: ErrorSettings{
			Enabled:                      true,
			NoAccountRetryAfter:          RangeSettings{Min: 2, Max: 30},
			ConfigRetryAfterSeconds:      60,
			ReservationRetryAfterSeconds: 5,
			NegativeCacheSeconds:         2,
			FastFail:                     FastFailSettings{Enabled: true, WindowSeconds: 30, Threshold: 10},
			TurnCap:                      TurnCapSettings{Enabled: true, Failures: 5, WindowSeconds: 120},
			FailedFrameRetryAfter:        true,
			CodexRetryAfterCapSeconds:    10,
		},
		FallbackGroup:  FallbackSettings{Enabled: true, ReturnStableSeconds: 120, BindingTTLSeconds: 600},
		Reservation:    ReservationSettings{CacheAwareEstimate: true, OutputP99Cap: true},
		Stream:         StreamSettings{PreludeStaging: true, NativePreludeWhitelist: true, StrictTerminal: true},
		Capability:     CapabilitySettings{StreamOnlyLearning: true, LearnTTLSeconds: 21600},
		FCOCompat:      FCOCompatSettings{Mode: FCOCompatModeReactive, AdminNames: []string{}},
		EncryptedState: DefaultEncryptedStateSettings(),
	}
}

// AbuseModeBillUpstreamCost bills abusive undelivered requests at upstream cost.
const AbuseModeBillUpstreamCost = "bill_upstream_cost"

// ValidationError lists every invalid field of a settings document.
type ValidationError struct {
	Problems []string
}

func (e *ValidationError) Error() string {
	return "invalid gateway resilience settings: " + strings.Join(e.Problems, "; ")
}

// Validate checks every range of design §10. It reports all problems at once.
func (s Settings) Validate() error {
	var p []string
	check := func(ok bool, format string, args ...any) {
		if !ok {
			p = append(p, fmt.Sprintf(format, args...))
		}
	}
	in := func(v, lo, hi int) bool { return v >= lo && v <= hi }

	check(in(s.Failure.TransientCooldownSeconds, 1, 3600), "failure.transient_cooldown_seconds must be 1-3600")
	check(in(s.Failure.RetryAfterCapSeconds, 1, 3600), "failure.retry_after_cap_seconds must be 1-3600")
	check(len(s.Failure.BalanceKeywordsExtra) <= 64, "failure.balance_keywords_extra allows at most 64 entries")
	for _, kw := range s.Failure.BalanceKeywordsExtra {
		check(len(strings.TrimSpace(kw)) >= 2 && len(kw) <= 128, "failure.balance_keywords_extra entries must be 2-128 characters")
	}
	check(ValidRelayGroupBlockMode(s.Failure.RelayGroupBlock.Mode), "failure.relay_group_block.mode must be off, groups or all")
	for _, group := range s.Failure.RelayGroupBlock.Groups {
		check(group > 0, "failure.relay_group_block.groups entries must be positive")
	}

	check(in(s.Session.StreakThreshold, 1, 20), "session.streak_threshold must be 1-20")
	check(in(s.Session.StreakWindowSeconds, 1, 86400), "session.streak_window_seconds must be 1-86400")
	check(in(s.Session.AvoidSeconds, 1, 86400), "session.avoid_seconds must be 1-86400")

	check(in(s.Balance.PauseSeconds, 30, 3600), "balance.pause_seconds must be 30-3600")

	b := s.Budget
	check(b.BudgetStart == BudgetStartArrival || b.BudgetStart == BudgetStartBodyEOF, "budget.budget_start must be arrival or body_eof")
	check(b.BudgetCutAttribution == BudgetAttributionOff || b.BudgetCutAttribution == BudgetAttributionObserve || b.BudgetCutAttribution == BudgetAttributionEnforce, "budget.budget_cut_attribution must be off, observe or enforce")
	check(in(b.MaxAttempts, 1, 10), "budget.max_attempts must be 1-10")
	check(in(b.PreOutputBudgetSeconds, 60, 290), "budget.pre_output_budget_seconds must be 60-290")
	for name, v := range map[string]int{
		"default": b.FirstOutputTimeoutSeconds.Default, "high": b.FirstOutputTimeoutSeconds.High,
		"xhigh": b.FirstOutputTimeoutSeconds.XHigh, "max": b.FirstOutputTimeoutSeconds.Max,
		"anthropic_first_event": b.AnthropicFirstEventTimeoutSeconds, "gemini_first_event": b.GeminiFirstEventTimeoutSeconds,
	} {
		check(in(v, 5, b.PreOutputBudgetSeconds), "budget timeout %s must be 5-%d (the pre-output budget)", name, b.PreOutputBudgetSeconds)
	}
	// Independent of the pre-output budget: documents stored before this field
	// existed may carry a smaller budget, which caps the attempt anyway.
	check(in(b.GeminiNonstreamTimeoutSeconds, 5, 290), "budget.gemini_nonstream_timeout_seconds must be 5-290")
	for model, v := range b.ModelOverrides {
		check(strings.TrimSpace(model) != "", "budget.model_overrides keys must not be empty")
		check(in(v, 5, b.PreOutputBudgetSeconds), "budget.model_overrides[%s] must be 5-%d", model, b.PreOutputBudgetSeconds)
	}
	check(in(b.SameAccountRetryMax, 0, 5), "budget.same_account_retry_max must be 0-5")
	check(in(b.GeminiSameAccountRetries, 0, 5), "budget.gemini_same_account_retries must be 0-5")
	check(in(b.UpstreamRetryAfterCapSeconds, 1, 600), "budget.upstream_retry_after_cap_seconds must be 1-600")

	k := s.Keepalive
	check(in(k.DelaySeconds, 5, 60), "keepalive.delay_seconds must be 5-60")
	check(in(k.IntervalSeconds, 5, 30), "keepalive.interval_seconds must be 5-30")
	for _, e := range k.Edges {
		check(validEdgeName(e), "keepalive.edges entries must be lowercase letters, digits or '-' (got %q)", e)
	}

	check(in(s.Stall.TextStallSeconds, 30, 280), "stall.text_stall_seconds must be 30-280")
	check(in(s.Stall.GeminiTextStallSeconds, 30, 280), "stall.gemini_text_stall_seconds must be 30-280")

	d := s.Disconnect
	check(in(d.PartialDrainMaxSeconds, 1, 3600), "disconnect.partial_drain_max_seconds must be 1-3600")
	check(in(d.AbuseGuard.ThresholdPerHour, 1, 100000), "disconnect.abuse_guard.threshold_per_hour must be 1-100000")
	check(d.AbuseGuard.Mode == AbuseModeBillUpstreamCost, "disconnect.abuse_guard.mode must be %q", AbuseModeBillUpstreamCost)

	e := s.Errors
	check(in(e.NoAccountRetryAfter.Min, 1, 300) && in(e.NoAccountRetryAfter.Max, e.NoAccountRetryAfter.Min, 300), "errors.no_account_retry_after needs 1 <= min <= max <= 300")
	check(in(e.ConfigRetryAfterSeconds, 1, 3600), "errors.config_retry_after_seconds must be 1-3600")
	check(in(e.ReservationRetryAfterSeconds, 1, 300), "errors.reservation_retry_after_seconds must be 1-300")
	check(in(e.NegativeCacheSeconds, 1, 60), "errors.negative_cache_seconds must be 1-60")
	check(in(e.FastFail.WindowSeconds, 1, 3600), "errors.fast_fail.window_seconds must be 1-3600")
	check(in(e.FastFail.Threshold, 2, 10000), "errors.fast_fail.threshold must be 2-10000")
	check(in(e.TurnCap.Failures, 2, 30), "errors.turn_cap.failures must be 2-30")
	check(in(e.TurnCap.WindowSeconds, 10, 3600), "errors.turn_cap.window_seconds must be 10-3600")
	check(in(e.CodexRetryAfterCapSeconds, 0, 30), "errors.codex_retry_after_cap_seconds must be 0-30")

	f := s.FallbackGroup
	check(in(f.ReturnStableSeconds, 1, 86400), "fallback_group.return_stable_seconds must be 1-86400")
	check(in(f.BindingTTLSeconds, 1, 86400), "fallback_group.binding_ttl_seconds must be 1-86400")

	check(in(s.Capability.LearnTTLSeconds, 600, 86400), "capability.learn_ttl_seconds must be 600-86400")
	check(len(s.CollaborationPlaintext.Models) <= 16, "collaboration_plaintext.models allows at most 16 entries")
	for _, model := range s.CollaborationPlaintext.Models {
		length := utf8.RuneCountInString(strings.TrimSpace(model))
		check(length >= 1 && length <= 128, "collaboration_plaintext.models entries must be 1-128 characters")
	}

	check(ValidFCOCompatMode(s.FCOCompat.Mode), "fco_compat.mode must be off, reactive or proactive")
	check(len(s.FCOCompat.AdminNames) <= FCOCompatMaxAdminNames, "fco_compat.admin_names allows at most %d entries", FCOCompatMaxAdminNames)
	for _, name := range s.FCOCompat.AdminNames {
		if !fcoCompatAdminNameShape(name) {
			check(false, "fco_compat.admin_names entries must be 1-%d ASCII letters, digits or underscores (got %q)", fcoCompatAdminNameMaxLen, fcoCompatNameForError(name))
		} else if IsFCOCompatReservedName(name) {
			check(false, "fco_compat.admin_names entry %q is reserved by a built-in rule", name)
		}
	}

	check(ValidCollabLocalEndingMode(s.Collab.LocalEnding.Mode), "collab.local_ending.mode must be off, groups or all")
	for _, group := range s.Collab.LocalEnding.Groups {
		check(group > 0, "collab.local_ending.groups entries must be positive")
	}

	s.EncryptedState.validate(check)

	if len(p) > 0 {
		return &ValidationError{Problems: p}
	}
	return nil
}

func validEdgeName(s string) bool {
	if s == "" || len(s) > 16 {
		return false
	}
	for _, r := range s {
		if (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' {
			return false
		}
	}
	return true
}

// Parse decodes a stored document over the defaults, so fields added in later
// versions keep their default value. Invalid stored documents are rejected so
// the caller can keep the last known good value.
func Parse(raw string) (Settings, error) {
	s := Defaults()
	if strings.TrimSpace(raw) == "" {
		return s, nil
	}
	if err := json.Unmarshal([]byte(raw), &s); err != nil {
		return Defaults(), fmt.Errorf("decode gateway resilience settings: %w", err)
	}
	s.normalize()
	if err := s.Validate(); err != nil {
		return Defaults(), err
	}
	return s, nil
}

// normalize fills nil collections so callers never branch on nil.
func (s *Settings) normalize() {
	s.Collab.normalize()
	if s.Budget.BudgetStart == "" {
		s.Budget.BudgetStart = BudgetStartArrival
	}
	if s.Budget.BudgetCutAttribution == "" {
		s.Budget.BudgetCutAttribution = BudgetAttributionObserve
	}
	if s.Failure.BalanceKeywordsExtra == nil {
		s.Failure.BalanceKeywordsExtra = []string{}
	}
	s.Failure.RelayGroupBlock.normalize()
	if s.Budget.ModelOverrides == nil {
		s.Budget.ModelOverrides = map[string]int{}
	}
	if s.Keepalive.Edges == nil {
		s.Keepalive.Edges = []string{}
	}
	models := make([]string, 0, len(s.CollaborationPlaintext.Models))
	seen := make(map[string]struct{}, len(s.CollaborationPlaintext.Models))
	for _, model := range s.CollaborationPlaintext.Models {
		model = strings.TrimSpace(model)
		key := strings.ToLower(model)
		if _, exists := seen[key]; !exists {
			models = append(models, model)
			seen[key] = struct{}{}
		}
	}
	s.CollaborationPlaintext.Models = models
	if s.FCOCompat.Mode == "" {
		s.FCOCompat.Mode = FCOCompatModeReactive
	}
	s.FCOCompat.AdminNames = normalizeFCOCompatAdminNames(s.FCOCompat.AdminNames)
	s.EncryptedState.normalize()
}

// Normalized returns a copy with nil collections filled; handlers use it
// before validating an administrator update.
func (s Settings) Normalized() Settings {
	s.normalize()
	return s
}

// Capability switches. Each is false when the master switch is off.

func (s *Settings) master() bool { return s != nil && s.Enabled }

// SessionOn reports whether session failure handling is active.
func (s *Settings) SessionOn() bool { return s.master() && s.Session.Enabled }

// PostOutputRebindOn enables immediate session rebind after output failure.
func (s *Settings) PostOutputRebindOn() bool { return s.SessionOn() && s.Session.PostOutputRebind }

// SameSiteHoldOn enables correlated OpenAI transport-failure holds.
func (s *Settings) SameSiteHoldOn() bool { return s.master() && s.SameSiteHold.Enabled }

// CollaborationPlaintextOn reports whether any final model can use the channel.
func (s *Settings) CollaborationPlaintextOn() bool {
	return s.master() && s.CollaborationPlaintext.Enabled && len(s.CollaborationPlaintext.Models) > 0
}

// CollaborationPlaintextModel matches the final upstream model exactly after
// trimming whitespace and ignoring case. Empty lists never authorize a model.
func (s *Settings) CollaborationPlaintextModel(model string) bool {
	if !s.CollaborationPlaintextOn() {
		return false
	}
	model = strings.TrimSpace(model)
	if model == "" {
		return false
	}
	for _, allowed := range s.CollaborationPlaintext.Models {
		if strings.EqualFold(model, strings.TrimSpace(allowed)) {
			return true
		}
	}
	return false
}

// AnthropicLatencyHoldOn controls Claude latency samples, ordering and migration.
func (s *Settings) AnthropicLatencyHoldOn() bool { return s.master() && s.AnthropicLatencyHold.Enabled }

// LastResortOn reports whether last-resort soft selection is active.
func (s *Settings) LastResortOn() bool { return s.master() && s.LastResort.Enabled }

// BalanceOn reports whether balance failures pause the account.
func (s *Settings) BalanceOn() bool { return s.master() && s.Balance.Enabled }

// BudgetOn reports whether request budgets are active.
func (s *Settings) BudgetOn() bool { return s.master() && s.Budget.Enabled }

// KeepaliveOn reports whether the pre-output keepalive is active.
func (s *Settings) KeepaliveOn() bool { return s.master() && s.Keepalive.Enabled }

// StallOn reports whether the text stall detector is active.
func (s *Settings) StallOn() bool { return s.master() && s.Stall.Enabled }

// DisconnectOn reports whether disconnect handling is active.
func (s *Settings) DisconnectOn() bool { return s.master() && s.Disconnect.Enabled }

// ErrorsOn reports whether error semantics and storm protection are active.
func (s *Settings) ErrorsOn() bool { return s.master() && s.Errors.Enabled }

// PreludeStagingOn reports whether compatibility prelude staging is active.
func (s *Settings) PreludeStagingOn() bool { return s.master() && s.Stream.PreludeStaging }

// NativePreludeWhitelistOn reports whether the native Responses prelude
// whitelist is active.
func (s *Settings) NativePreludeWhitelistOn() bool {
	return s.master() && s.Stream.NativePreludeWhitelist
}

// StrictTerminalOn reports whether strict stream terminal recognition is
// active.
func (s *Settings) StrictTerminalOn() bool { return s.master() && s.Stream.StrictTerminal }

// DecisionV2On reports whether the corrected failure decision is active.
func (s *Settings) DecisionV2On() bool { return s.master() && s.Failure.DecisionV2 }

// FailedFrameRetryAfterOn reports whether synthesized failed frames can carry
// conditional retry advice.
func (s *Settings) FailedFrameRetryAfterOn() bool {
	return s.master() && s.Errors.Enabled && s.Errors.FailedFrameRetryAfter
}

// CodexRetryAfterCapOn reports whether the Codex-specific cap is active.
func (s *Settings) CodexRetryAfterCapOn() bool {
	return s.master() && s.Errors.Enabled && s.Errors.CodexRetryAfterCapSeconds > 0
}

// StreamOnlyLearningOn reports whether deterministic stream-only capability
// results are learned and retained.
func (s *Settings) StreamOnlyLearningOn() bool {
	return s.master() && s.Capability.StreamOnlyLearning
}

// StreamOnlyFailoverOn reports whether a learned stream-only result can cause
// an immediate retry with another account. The decision_v2 gate keeps the
// compatibility behavior when the corrected failure policy is disabled.
func (s *Settings) StreamOnlyFailoverOn() bool {
	return s.StreamOnlyLearningOn() && s.DecisionV2On()
}

// FallbackGroupOn reports whether availability fallback groups are active.
func (s *Settings) FallbackGroupOn() bool { return s.master() && s.FallbackGroup.Enabled }

// CacheAwareEstimateOn reports whether reservation estimates price the
// session's cached input share at the cache-read price.
func (s *Settings) CacheAwareEstimateOn() bool { return s.master() && s.Reservation.CacheAwareEstimate }

// OutputP99CapOn reports whether reservation estimates cap output tokens at
// the model's recent P99.
func (s *Settings) OutputP99CapOn() bool { return s.master() && s.Reservation.OutputP99Cap }

// FCOCompatMode returns the global standalone function_call_output mode. It
// is off while the master switch is off, so no account override can enable
// it. An empty mode is the default; an unknown one fails closed.
func (s *Settings) FCOCompatMode() string {
	if !s.master() {
		return FCOCompatModeOff
	}
	if s.FCOCompat.Mode == "" {
		return FCOCompatModeReactive
	}
	if !ValidFCOCompatMode(s.FCOCompat.Mode) {
		return FCOCompatModeOff
	}
	return s.FCOCompat.Mode
}

// FailureOn reports whether classification-driven penalties are active. It
// follows the master switch only; individual penalties have their own gates.
func (s *Settings) FailureOn() bool { return s.master() }

var current atomic.Pointer[Settings]
var anthropicLatencyHoldGen atomic.Uint64
var sameSiteHoldGen atomic.Uint64

func init() {
	d := Defaults()
	current.Store(&d)
}

// Current returns the published settings snapshot. It never returns nil and
// the returned value must be treated as read-only.
func Current() *Settings { return current.Load() }

// Publish replaces the process-wide snapshot. It stores a deep copy, so the
// caller keeps no reference into the shared maps and slices.
func Publish(s Settings) {
	s = s.Clone()
	current.Store(&s)
	if !s.AnthropicLatencyHoldOn() {
		anthropicLatencyHoldGen.Add(1)
	}
	if !s.SameSiteHoldOn() {
		sameSiteHoldGen.Add(1)
	}
}

// SameSiteHoldGeneration invalidates existing holds and samples on disable.
func SameSiteHoldGeneration() uint64 { return sameSiteHoldGen.Load() }

// AnthropicLatencyHoldGeneration changes whenever a disabled snapshot is published.
func AnthropicLatencyHoldGeneration() uint64 { return anthropicLatencyHoldGen.Load() }

// Clone returns a deep copy. The published snapshot is read by every request
// without locks, so anything that changes a copy (decoding a PUT body into
// it, for example) must not share its maps or slices.
func (s Settings) Clone() Settings {
	c := s
	c.Collab.LocalEnding.Groups = slices.Clone(s.Collab.LocalEnding.Groups)
	c.Failure.BalanceKeywordsExtra = append([]string(nil), s.Failure.BalanceKeywordsExtra...)
	c.Keepalive.Edges = append([]string(nil), s.Keepalive.Edges...)
	c.CollaborationPlaintext.Models = append([]string(nil), s.CollaborationPlaintext.Models...)
	c.FCOCompat.AdminNames = append([]string(nil), s.FCOCompat.AdminNames...)
	c.Budget.ModelOverrides = make(map[string]int, len(s.Budget.ModelOverrides))
	for k, v := range s.Budget.ModelOverrides {
		c.Budget.ModelOverrides[k] = v
	}
	c.EncryptedState = s.EncryptedState.clone()
	c.normalize()
	return c
}
