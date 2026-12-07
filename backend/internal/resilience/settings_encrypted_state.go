package resilience

import (
	"context"
	"fmt"
	"hash/fnv"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

// EncryptedStateSettings configures how the gateway handles opaque upstream
// state (encrypted reasoning, compaction checkpoints, thinking and thought
// signatures). Every default keeps the behavior that preceded the setting;
// a new behavior is enabled per group (group_overrides) or by changing the
// global value once every group has moved.
//
// Unlike the other sections, encrypted_state does not follow the master
// switch: several values correct behavior that must not silently return
// (for example a failed compaction reported as completed), so each key is
// rolled back on its own.
type EncryptedStateSettings struct {
	GroupOverrides               map[int64]EncryptedStateOverride `json:"group_overrides"`
	RolloutPercent               int                              `json:"rollout_percent"`
	CompactionHoldoutPercent     int                              `json:"compaction_holdout_percent"`
	CurrentTaskHoldoutPercent    int                              `json:"current_task_holdout_percent"`
	MarkerDetection              bool                             `json:"marker_detection"`
	Classifier                   EncryptedClassifierMode          `json:"classifier"`
	NegativeTTLSeconds           int                              `json:"negative_ttl_seconds"`
	NegativeTenantMaxItems       int                              `json:"negative_tenant_max_items"`
	NegativeGlobalMaxItems       int                              `json:"negative_global_max_items"`
	CompactionOnReject           CompactionOnRejectMode           `json:"compaction_on_reject"`
	CompactionNoticeTTLSeconds   int                              `json:"compaction_notice_ttl_seconds"`
	CurrentTaskOnReject          CurrentTaskOnRejectMode          `json:"current_task_on_reject"`
	GeminiBridgeSentinel         GeminiBridgeSentinelMode         `json:"gemini_bridge_sentinel"`
	GeminiNativeMissingSignature GeminiNativeMissingSignatureMode `json:"gemini_native_missing_signature"`
	GrokCompactFailedStatus      GrokCompactFailedStatusMode      `json:"grok_compact_failed_status"`
	ClaudeSignatureClock         ClaudeSignatureClockMode         `json:"claude_signature_clock"`
	OriginRetry                  OriginRetryMode                  `json:"origin_retry"`
	IssuerWaitSeconds            int                              `json:"issuer_wait_seconds"`
	CollabLosslessSend           CollabLosslessSendMode           `json:"collab_lossless_send"`
	ErrorBudget                  ErrorBudgetSettings              `json:"error_budget"`
	LossyGrants                  []LossyGrant                     `json:"lossy_grants"`
}

// EncryptedStateOverride overrides keys for one group. A nil field inherits
// the global value. negative_global_max_items (a per-process cap), the
// error budget mode and window, and lossy_grants are global only.
type EncryptedStateOverride struct {
	GeminiBridgeProvenance       *bool                             `json:"gemini_bridge_provenance,omitempty"`
	RolloutPercent               *int                              `json:"rollout_percent,omitempty"`
	CompactionHoldoutPercent     *int                              `json:"compaction_holdout_percent,omitempty"`
	CurrentTaskHoldoutPercent    *int                              `json:"current_task_holdout_percent,omitempty"`
	MarkerDetection              *bool                             `json:"marker_detection,omitempty"`
	Classifier                   *EncryptedClassifierMode          `json:"classifier,omitempty"`
	NegativeTTLSeconds           *int                              `json:"negative_ttl_seconds,omitempty"`
	NegativeTenantMaxItems       *int                              `json:"negative_tenant_max_items,omitempty"`
	CompactionOnReject           *CompactionOnRejectMode           `json:"compaction_on_reject,omitempty"`
	CompactionNoticeTTLSeconds   *int                              `json:"compaction_notice_ttl_seconds,omitempty"`
	CurrentTaskOnReject          *CurrentTaskOnRejectMode          `json:"current_task_on_reject,omitempty"`
	GeminiBridgeSentinel         *GeminiBridgeSentinelMode         `json:"gemini_bridge_sentinel,omitempty"`
	GeminiNativeMissingSignature *GeminiNativeMissingSignatureMode `json:"gemini_native_missing_signature,omitempty"`
	GrokCompactFailedStatus      *GrokCompactFailedStatusMode      `json:"grok_compact_failed_status,omitempty"`
	ClaudeSignatureClock         *ClaudeSignatureClockMode         `json:"claude_signature_clock,omitempty"`
	OriginRetry                  *OriginRetryMode                  `json:"origin_retry,omitempty"`
	IssuerWaitSeconds            *int                              `json:"issuer_wait_seconds,omitempty"`
	CollabLosslessSend           *CollabLosslessSendMode           `json:"collab_lossless_send,omitempty"`
	ErrorBudget                  *ErrorBudgetOverride              `json:"error_budget,omitempty"`
}

// ErrorBudgetSettings is the per-group trial stop line for protective
// behaviors that can add visible errors.
type ErrorBudgetSettings struct {
	Mode                     ErrorBudgetMode `json:"mode"`
	WindowSeconds            int             `json:"window_seconds"`
	MaxNewVisiblePerGroup    int             `json:"max_new_visible_per_group"`
	MaxGroupShareOfBaseline  float64         `json:"max_group_share_of_baseline"`
	MaxChildTerminalPerGroup int             `json:"max_child_terminal_per_group"`
}

// ErrorBudgetOverride overrides the stop-line thresholds for one group.
type ErrorBudgetOverride struct {
	MaxNewVisiblePerGroup    *int     `json:"max_new_visible_per_group,omitempty"`
	MaxGroupShareOfBaseline  *float64 `json:"max_group_share_of_baseline,omitempty"`
	MaxChildTerminalPerGroup *int     `json:"max_child_terminal_per_group,omitempty"`
}

// LossyGrant is an administrator's explicit, bounded authorization for one
// group to continue lossily where the default protects content. Counting the
// uses happens in shared storage; an exhausted, expired or uncountable grant
// means protection. GroupID and Version are JSON numbers and are limited to
// MaxJSONSafeInteger so the admin page round-trips them exactly.
type LossyGrant struct {
	GroupID      int64              `json:"group_id"`
	Category     LossyGrantCategory `json:"category"`
	MaxCount     int                `json:"max_count"`
	ExpiresAt    time.Time          `json:"expires_at"`
	Reviewer     string             `json:"reviewer"`
	EndCondition string             `json:"end_condition"`
	Version      int64              `json:"version"`
}

// EncryptedClassifierMode selects the unified rejection classifier mode.
type EncryptedClassifierMode string

const (
	EncryptedClassifierLegacy EncryptedClassifierMode = "legacy" // do not run the unified classifier
	EncryptedClassifierShadow EncryptedClassifierMode = "shadow" // run it alongside and record differences
)

// CompactionOnRejectMode is the last resort for a rejected only compaction
// checkpoint after the lossless layers.
type CompactionOnRejectMode string

const (
	// CompactionLegacyOmit keeps the behavior before checkpoint protection:
	// repair paths may remove the checkpoint.
	CompactionLegacyOmit CompactionOnRejectMode = "legacy_omit"
	// CompactionInformThenOmit returns one notice per session and checkpoint;
	// sending the same checkpoint again removes it and continues.
	CompactionInformThenOmit CompactionOnRejectMode = "inform_then_omit"
	// CompactionFail always returns the error (group overrides only).
	CompactionFail CompactionOnRejectMode = "fail"
	// CompactionOmit removes without notice (group overrides only, and only
	// with a valid lossy grant; otherwise inform_then_omit applies).
	CompactionOmit CompactionOnRejectMode = "omit"
)

// CurrentTaskOnRejectMode is the last resort for a sub-agent's unreadable
// current task.
type CurrentTaskOnRejectMode string

const (
	// CurrentTaskLegacyMarker keeps the behavior before current-task
	// protection: the slot is replaced with a short marker.
	CurrentTaskLegacyMarker CurrentTaskOnRejectMode = "legacy_marker"
	// CurrentTaskFail never replaces; the sub-agent request ends with a
	// dedicated error.
	CurrentTaskFail CurrentTaskOnRejectMode = "fail"
	// CurrentTaskMarker replaces with a marker (group overrides only, and only
	// with a valid lossy grant; otherwise fail applies).
	CurrentTaskMarker CurrentTaskOnRejectMode = "marker"
)

// GeminiBridgeSentinelMode controls the Gemini legacy-bridge placeholder
// exception.
type GeminiBridgeSentinelMode string

const (
	GeminiBridgeSentinelOff    GeminiBridgeSentinelMode = "off"
	GeminiBridgeSentinelLegacy GeminiBridgeSentinelMode = "legacy_bridge" // group overrides only
)

// GeminiNativeMissingSignatureMode handles native Gemini calls that lack a
// thought signature of unknown origin.
type GeminiNativeMissingSignatureMode string

const (
	// GeminiNativePreserve keeps the original and records the gap.
	GeminiNativePreserve GeminiNativeMissingSignatureMode = "preserve"
	// GeminiNativeSentinel keeps the existing unconditional placeholder
	// (transitional; removed once every group has moved to preserve).
	GeminiNativeSentinel GeminiNativeMissingSignatureMode = "sentinel"
)

// GrokCompactFailedStatusMode handles failed or incomplete Grok compactions.
type GrokCompactFailedStatusMode string

const (
	// GrokCompactAsUpstream passes the upstream failure or incompleteness on.
	GrokCompactAsUpstream GrokCompactFailedStatusMode = "as_upstream"
	// GrokCompactLegacyCompleted keeps the existing completed status
	// (transitional; removed once every group has moved).
	GrokCompactLegacyCompleted GrokCompactFailedStatusMode = "legacy_completed"
)

// ClaudeSignatureClockMode selects the clock for late Claude thinking
// signature rejections.
type ClaudeSignatureClockMode string

const (
	ClaudeSignatureClockRequestBudget ClaudeSignatureClockMode = "request_budget" // at most one late recovery within the request budget
	ClaudeSignatureClockFixed10s      ClaudeSignatureClockMode = "fixed_10s"      // the existing fixed retry window
)

// OriginRetryMode controls the lossless retry layer for rejected
// irreplaceable content.
type OriginRetryMode string

const (
	OriginRetryOff    OriginRetryMode = "off"
	OriginRetryShadow OriginRetryMode = "shadow"
	// OriginRetryOn is reserved: this version has no execution for it. A
	// stored on is read (a document that holds it still loads) and evaluated
	// as shadow; a save may not write it (CheckEncryptedStateTransition).
	OriginRetryOn OriginRetryMode = "on"
)

// CollabLosslessSendMode gates the single verbatim collaboration lossless send.
type CollabLosslessSendMode string

const (
	CollabLosslessSendOff CollabLosslessSendMode = "off"
	CollabLosslessSendOn  CollabLosslessSendMode = "on"
)

// ErrorBudgetMode selects whether the stop line only counts or also locks.
type ErrorBudgetMode string

const (
	ErrorBudgetObserve ErrorBudgetMode = "observe"
	ErrorBudgetEnforce ErrorBudgetMode = "enforce"
)

// LossyGrantCategory is the lossy value a grant authorizes.
type LossyGrantCategory string

const (
	LossyGrantCompactionOmit      LossyGrantCategory = "compaction_omit"        // compaction_on_reject=omit
	LossyGrantM3MarkerCurrentTask LossyGrantCategory = "m3_marker_current_task" // current_task_on_reject=marker
)

// Limits of the encrypted_state section.
const (
	EncryptedStateMaxGroupOverrides = 4096
	EncryptedStateMaxLossyGrants    = 256
	EncryptedStateMaxHoldoutPercent = 10
	lossyGrantReviewerMaxRunes      = 64
	lossyGrantEndConditionMaxRunes  = 256
	// ErrorBudgetWindowSeconds is the stop-line window and its only valid
	// value: the rolling last 7 days, summed from 168 hourly counts that are
	// kept 8 days. ErrorBudgetMaxWindowSeconds is the same value.
	ErrorBudgetWindowSeconds    = 7 * 86400
	ErrorBudgetWindowHours      = ErrorBudgetWindowSeconds / 3600
	ErrorBudgetMaxWindowSeconds = ErrorBudgetWindowSeconds
	// MaxJSONSafeInteger is the largest integer a JavaScript client (the
	// admin page) round-trips exactly. Grant group IDs and versions are JSON
	// numbers, so larger values are refused rather than silently rounded.
	MaxJSONSafeInteger = 1<<53 - 1
)

// DefaultEncryptedStateSettings returns the defaults: every behavior as it
// was before this section existed, shadow observation on.
func DefaultEncryptedStateSettings() EncryptedStateSettings {
	return EncryptedStateSettings{
		GroupOverrides:               map[int64]EncryptedStateOverride{},
		RolloutPercent:               100,
		CompactionHoldoutPercent:     0,
		CurrentTaskHoldoutPercent:    0,
		MarkerDetection:              true,
		Classifier:                   EncryptedClassifierLegacy,
		NegativeTTLSeconds:           3600,
		NegativeTenantMaxItems:       4096,
		NegativeGlobalMaxItems:       65536,
		CompactionOnReject:           CompactionLegacyOmit,
		CompactionNoticeTTLSeconds:   3600,
		CurrentTaskOnReject:          CurrentTaskLegacyMarker,
		GeminiBridgeSentinel:         GeminiBridgeSentinelOff,
		GeminiNativeMissingSignature: GeminiNativeSentinel,
		GrokCompactFailedStatus:      GrokCompactLegacyCompleted,
		ClaudeSignatureClock:         ClaudeSignatureClockFixed10s,
		OriginRetry:                  OriginRetryShadow,
		IssuerWaitSeconds:            5,
		CollabLosslessSend:           CollabLosslessSendOff,
		ErrorBudget: ErrorBudgetSettings{
			Mode:                     ErrorBudgetObserve,
			WindowSeconds:            ErrorBudgetWindowSeconds,
			MaxNewVisiblePerGroup:    5,
			MaxGroupShareOfBaseline:  0.10,
			MaxChildTerminalPerGroup: 20,
		},
		LossyGrants: []LossyGrant{},
	}
}

func (e *EncryptedStateSettings) normalize() {
	if e.GroupOverrides == nil {
		e.GroupOverrides = map[int64]EncryptedStateOverride{}
	}
	if e.LossyGrants == nil {
		e.LossyGrants = []LossyGrant{}
	}
}

func (e EncryptedStateSettings) clone() EncryptedStateSettings {
	c := e
	c.GroupOverrides = make(map[int64]EncryptedStateOverride, len(e.GroupOverrides))
	for group, o := range e.GroupOverrides {
		c.GroupOverrides[group] = o.clone()
	}
	c.LossyGrants = append([]LossyGrant(nil), e.LossyGrants...)
	c.normalize()
	return c
}

func clonePtr[T any](p *T) *T {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

func (o EncryptedStateOverride) clone() EncryptedStateOverride {
	c := EncryptedStateOverride{
		GeminiBridgeProvenance:       clonePtr(o.GeminiBridgeProvenance),
		RolloutPercent:               clonePtr(o.RolloutPercent),
		CompactionHoldoutPercent:     clonePtr(o.CompactionHoldoutPercent),
		CurrentTaskHoldoutPercent:    clonePtr(o.CurrentTaskHoldoutPercent),
		MarkerDetection:              clonePtr(o.MarkerDetection),
		Classifier:                   clonePtr(o.Classifier),
		NegativeTTLSeconds:           clonePtr(o.NegativeTTLSeconds),
		NegativeTenantMaxItems:       clonePtr(o.NegativeTenantMaxItems),
		CompactionOnReject:           clonePtr(o.CompactionOnReject),
		CompactionNoticeTTLSeconds:   clonePtr(o.CompactionNoticeTTLSeconds),
		CurrentTaskOnReject:          clonePtr(o.CurrentTaskOnReject),
		GeminiBridgeSentinel:         clonePtr(o.GeminiBridgeSentinel),
		GeminiNativeMissingSignature: clonePtr(o.GeminiNativeMissingSignature),
		GrokCompactFailedStatus:      clonePtr(o.GrokCompactFailedStatus),
		ClaudeSignatureClock:         clonePtr(o.ClaudeSignatureClock),
		OriginRetry:                  clonePtr(o.OriginRetry),
		IssuerWaitSeconds:            clonePtr(o.IssuerWaitSeconds),
		CollabLosslessSend:           clonePtr(o.CollabLosslessSend),
	}
	if o.ErrorBudget != nil {
		c.ErrorBudget = &ErrorBudgetOverride{
			MaxNewVisiblePerGroup:    clonePtr(o.ErrorBudget.MaxNewVisiblePerGroup),
			MaxGroupShareOfBaseline:  clonePtr(o.ErrorBudget.MaxGroupShareOfBaseline),
			MaxChildTerminalPerGroup: clonePtr(o.ErrorBudget.MaxChildTerminalPerGroup),
		}
	}
	return c
}

// encryptedEnum reports whether v is one of allowed.
func encryptedEnum[T ~string](v T, allowed ...T) bool {
	for _, a := range allowed {
		if v == a {
			return true
		}
	}
	return false
}

func quoted[T ~string](values ...T) string {
	parts := make([]string, len(values))
	for i, v := range values {
		parts[i] = string(v)
	}
	return strings.Join(parts, ", ")
}

// validate appends every problem of the section; prefix names the field path.
func (e EncryptedStateSettings) validate(check func(bool, string, ...any)) {
	in := func(v, lo, hi int) bool { return v >= lo && v <= hi }
	const p = "encrypted_state."
	check(in(e.RolloutPercent, 0, 100), p+"rollout_percent must be 0-100")
	check(in(e.CompactionHoldoutPercent, 0, EncryptedStateMaxHoldoutPercent), p+"compaction_holdout_percent must be 0-%d", EncryptedStateMaxHoldoutPercent)
	check(in(e.CurrentTaskHoldoutPercent, 0, EncryptedStateMaxHoldoutPercent), p+"current_task_holdout_percent must be 0-%d", EncryptedStateMaxHoldoutPercent)
	check(encryptedEnum(e.Classifier, EncryptedClassifierLegacy, EncryptedClassifierShadow), p+"classifier must be legacy or shadow")
	check(in(e.NegativeTTLSeconds, 60, 86400), p+"negative_ttl_seconds must be 60-86400")
	check(in(e.NegativeTenantMaxItems, 1, 1<<20), p+"negative_tenant_max_items must be 1-%d", 1<<20)
	check(in(e.NegativeGlobalMaxItems, 1, 1<<24), p+"negative_global_max_items must be 1-%d", 1<<24)
	check(e.NegativeGlobalMaxItems >= e.NegativeTenantMaxItems, p+"negative_global_max_items must not be below negative_tenant_max_items")
	globalCompaction := []CompactionOnRejectMode{CompactionLegacyOmit, CompactionInformThenOmit}
	check(encryptedEnum(e.CompactionOnReject, globalCompaction...), p+"compaction_on_reject must be %s (fail and omit are group overrides only)", quoted(globalCompaction...))
	check(in(e.CompactionNoticeTTLSeconds, 60, 86400), p+"compaction_notice_ttl_seconds must be 60-86400")
	globalTask := []CurrentTaskOnRejectMode{CurrentTaskLegacyMarker, CurrentTaskFail}
	check(encryptedEnum(e.CurrentTaskOnReject, globalTask...), p+"current_task_on_reject must be %s (marker is a group override only)", quoted(globalTask...))
	check(e.GeminiBridgeSentinel == GeminiBridgeSentinelOff, p+"gemini_bridge_sentinel must be off (legacy_bridge is a group override only)")
	check(encryptedEnum(e.GeminiNativeMissingSignature, GeminiNativePreserve, GeminiNativeSentinel), p+"gemini_native_missing_signature must be preserve or sentinel")
	check(encryptedEnum(e.GrokCompactFailedStatus, GrokCompactAsUpstream, GrokCompactLegacyCompleted), p+"grok_compact_failed_status must be as_upstream or legacy_completed")
	check(encryptedEnum(e.ClaudeSignatureClock, ClaudeSignatureClockRequestBudget, ClaudeSignatureClockFixed10s), p+"claude_signature_clock must be request_budget or fixed_10s")
	check(encryptedEnum(e.OriginRetry, OriginRetryOff, OriginRetryShadow, OriginRetryOn), p+"origin_retry must be off or shadow")
	check(in(e.IssuerWaitSeconds, 0, 30), p+"issuer_wait_seconds must be 0-30")
	check(encryptedEnum(e.CollabLosslessSend, CollabLosslessSendOff, CollabLosslessSendOn), p+"collab_lossless_send must be off or on")

	b := e.ErrorBudget
	check(encryptedEnum(b.Mode, ErrorBudgetObserve, ErrorBudgetEnforce), p+"error_budget.mode must be observe or enforce")
	check(b.WindowSeconds == ErrorBudgetWindowSeconds, p+"error_budget.window_seconds must be %d (the rolling last 7 days: %d hourly counts, kept 8 days)", ErrorBudgetWindowSeconds, ErrorBudgetWindowHours)
	check(in(b.MaxNewVisiblePerGroup, 0, 1_000_000), p+"error_budget.max_new_visible_per_group must be 0-1000000")
	check(b.MaxGroupShareOfBaseline >= 0 && b.MaxGroupShareOfBaseline <= 1, p+"error_budget.max_group_share_of_baseline must be 0-1")
	check(in(b.MaxChildTerminalPerGroup, 0, 1_000_000), p+"error_budget.max_child_terminal_per_group must be 0-1000000")

	check(len(e.GroupOverrides) <= EncryptedStateMaxGroupOverrides, p+"group_overrides allows at most %d groups", EncryptedStateMaxGroupOverrides)
	for group, o := range e.GroupOverrides {
		g := fmt.Sprintf(p+"group_overrides[%d].", group)
		check(group > 0, p+"group_overrides keys must be positive group IDs")
		o.validate(g, check)
		if o.NegativeTenantMaxItems != nil {
			check(*o.NegativeTenantMaxItems <= e.NegativeGlobalMaxItems, g+"negative_tenant_max_items must not exceed negative_global_max_items")
		}
	}

	check(len(e.LossyGrants) <= EncryptedStateMaxLossyGrants, p+"lossy_grants allows at most %d entries", EncryptedStateMaxLossyGrants)
	type grantKey struct {
		group    int64
		category LossyGrantCategory
		version  int64
	}
	seen := make(map[grantKey]bool, len(e.LossyGrants))
	for i, grant := range e.LossyGrants {
		g := fmt.Sprintf(p+"lossy_grants[%d].", i)
		check(grant.GroupID > 0 && grant.GroupID <= MaxJSONSafeInteger, g+"group_id must be a positive group ID of at most %d", MaxJSONSafeInteger)
		check(encryptedEnum(grant.Category, LossyGrantCompactionOmit, LossyGrantM3MarkerCurrentTask), g+"category must be compaction_omit or m3_marker_current_task")
		check(in(grant.MaxCount, 1, 1_000_000), g+"max_count must be 1-1000000")
		check(!grant.ExpiresAt.IsZero(), g+"expires_at is required")
		check(validGrantText(grant.Reviewer, lossyGrantReviewerMaxRunes), g+"reviewer must be 1-%d characters without control characters", lossyGrantReviewerMaxRunes)
		check(validGrantText(grant.EndCondition, lossyGrantEndConditionMaxRunes), g+"end_condition must be 1-%d characters without control characters", lossyGrantEndConditionMaxRunes)
		check(grant.Version > 0 && grant.Version <= MaxJSONSafeInteger, g+"version must be positive and at most %d", MaxJSONSafeInteger)
		key := grantKey{grant.GroupID, grant.Category, grant.Version}
		check(!seen[key], g+"repeats group_id, category and version of an earlier grant")
		seen[key] = true
	}
}

func (o EncryptedStateOverride) validate(g string, check func(bool, string, ...any)) {
	in := func(p *int, lo, hi int) bool { return p == nil || (*p >= lo && *p <= hi) }
	check(in(o.RolloutPercent, 0, 100), g+"rollout_percent must be 0-100")
	check(in(o.CompactionHoldoutPercent, 0, EncryptedStateMaxHoldoutPercent), g+"compaction_holdout_percent must be 0-%d", EncryptedStateMaxHoldoutPercent)
	check(in(o.CurrentTaskHoldoutPercent, 0, EncryptedStateMaxHoldoutPercent), g+"current_task_holdout_percent must be 0-%d", EncryptedStateMaxHoldoutPercent)
	check(o.Classifier == nil || encryptedEnum(*o.Classifier, EncryptedClassifierLegacy, EncryptedClassifierShadow), g+"classifier must be legacy or shadow")
	check(in(o.NegativeTTLSeconds, 60, 86400), g+"negative_ttl_seconds must be 60-86400")
	check(in(o.NegativeTenantMaxItems, 1, 1<<20), g+"negative_tenant_max_items must be 1-%d", 1<<20)
	check(o.CompactionOnReject == nil || encryptedEnum(*o.CompactionOnReject, CompactionLegacyOmit, CompactionInformThenOmit, CompactionFail, CompactionOmit), g+"compaction_on_reject must be legacy_omit, inform_then_omit, fail or omit")
	check(in(o.CompactionNoticeTTLSeconds, 60, 86400), g+"compaction_notice_ttl_seconds must be 60-86400")
	check(o.CurrentTaskOnReject == nil || encryptedEnum(*o.CurrentTaskOnReject, CurrentTaskLegacyMarker, CurrentTaskFail, CurrentTaskMarker), g+"current_task_on_reject must be legacy_marker, fail or marker")
	check(o.GeminiBridgeSentinel == nil || encryptedEnum(*o.GeminiBridgeSentinel, GeminiBridgeSentinelOff, GeminiBridgeSentinelLegacy), g+"gemini_bridge_sentinel must be off or legacy_bridge")
	check(o.GeminiNativeMissingSignature == nil || encryptedEnum(*o.GeminiNativeMissingSignature, GeminiNativePreserve, GeminiNativeSentinel), g+"gemini_native_missing_signature must be preserve or sentinel")
	check(o.GrokCompactFailedStatus == nil || encryptedEnum(*o.GrokCompactFailedStatus, GrokCompactAsUpstream, GrokCompactLegacyCompleted), g+"grok_compact_failed_status must be as_upstream or legacy_completed")
	check(o.ClaudeSignatureClock == nil || encryptedEnum(*o.ClaudeSignatureClock, ClaudeSignatureClockRequestBudget, ClaudeSignatureClockFixed10s), g+"claude_signature_clock must be request_budget or fixed_10s")
	check(o.OriginRetry == nil || encryptedEnum(*o.OriginRetry, OriginRetryOff, OriginRetryShadow, OriginRetryOn), g+"origin_retry must be off or shadow")
	check(in(o.IssuerWaitSeconds, 0, 30), g+"issuer_wait_seconds must be 0-30")
	check(o.CollabLosslessSend == nil || encryptedEnum(*o.CollabLosslessSend, CollabLosslessSendOff, CollabLosslessSendOn), g+"collab_lossless_send must be off or on")
	if b := o.ErrorBudget; b != nil {
		check(in(b.MaxNewVisiblePerGroup, 0, 1_000_000), g+"error_budget.max_new_visible_per_group must be 0-1000000")
		check(b.MaxGroupShareOfBaseline == nil || (*b.MaxGroupShareOfBaseline >= 0 && *b.MaxGroupShareOfBaseline <= 1), g+"error_budget.max_group_share_of_baseline must be 0-1")
		check(in(b.MaxChildTerminalPerGroup, 0, 1_000_000), g+"error_budget.max_child_terminal_per_group must be 0-1000000")
	}
}

func validGrantText(s string, maxRunes int) bool {
	if strings.TrimSpace(s) == "" || utf8.RuneCountInString(s) > maxRunes {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) {
			return false
		}
	}
	return true
}

// EncryptedStateView is one request's (or WebSocket turn's) effective
// encrypted_state values: the group override applied, then the session's
// experiment buckets. It is a value; resolve it once per turn
// (EncryptedStateFrom) and pass it along.
//
// The two last-resort policies keep the administrator's value apart from the
// trial state: their values are reachable only through CompactionOnRejectAt
// and CurrentTaskOnRejectAt, which apply the concurrent holdout and the lossy
// grants and return a decision. There is no field to compare against omit or
// marker directly.
type EncryptedStateView struct {
	GeminiBridgeProvenance       bool
	GeminiNativePreserveForGroup bool
	GroupID                      int64
	MarkerDetection              bool
	Classifier                   EncryptedClassifierMode
	NegativeTTLSeconds           int
	NegativeTenantMaxItems       int
	NegativeGlobalMaxItems       int
	CompactionNoticeTTLSeconds   int
	GeminiBridgeSentinel         GeminiBridgeSentinelMode
	GeminiNativeMissingSignature GeminiNativeMissingSignatureMode
	GrokCompactFailedStatus      GrokCompactFailedStatusMode
	ClaudeSignatureClock         ClaudeSignatureClockMode
	ClaudeSignatureClockBucket   opaquestate.Bucket
	OriginRetry                  OriginRetryMode
	OriginRetryBucket            opaquestate.Bucket
	IssuerWaitSeconds            int
	CollabLosslessSend           CollabLosslessSendMode
	CollabLosslessSendBucket     opaquestate.Bucket
	ErrorBudget                  ErrorBudgetSettings

	compactionOnReject  CompactionOnRejectMode  // the administrator's value
	compactionTrial     opaquestate.Bucket      // holdout or trial of the protective default
	currentTaskOnReject CurrentTaskOnRejectMode // the administrator's value
	currentTaskTrial    opaquestate.Bucket      // holdout or trial of the protective default
	grants              []LossyGrant
}

// EncryptedStateBucketRuleVersion is the version of the bucketing rules
// (which values take part in a concurrent comparison and how sessions are
// placed). Assignments carry it, so a change of the rules starts a new
// comparison. Bump it when experiment or protectiveTrial changes.
const EncryptedStateBucketRuleVersion = 1

// EncryptedStateFor resolves the effective values for a group (0 = no group:
// global values) and a session key. The session key only places the session
// in experiment and holdout buckets; the same key always lands in the same
// bucket. Without a session key a partial rollout resolves to the control
// value and a holdout does not apply. A nil receiver uses the defaults.
func (s *Settings) EncryptedStateFor(groupID int64, sessionKey string) EncryptedStateView {
	e := DefaultEncryptedStateSettings()
	if s != nil {
		e = s.EncryptedState
	}
	eff, rollout := e.effective(groupID)
	v := EncryptedStateView{
		GroupID:                      groupID,
		MarkerDetection:              eff.MarkerDetection,
		Classifier:                   eff.Classifier,
		NegativeTTLSeconds:           eff.NegativeTTLSeconds,
		NegativeTenantMaxItems:       eff.NegativeTenantMaxItems,
		NegativeGlobalMaxItems:       eff.NegativeGlobalMaxItems,
		CompactionNoticeTTLSeconds:   eff.CompactionNoticeTTLSeconds,
		GeminiBridgeSentinel:         eff.GeminiBridgeSentinel,
		GeminiNativeMissingSignature: eff.GeminiNativeMissingSignature,
		GrokCompactFailedStatus:      eff.GrokCompactFailedStatus,
		ClaudeSignatureClock:         eff.ClaudeSignatureClock,
		OriginRetry:                  eff.OriginRetry,
		IssuerWaitSeconds:            eff.IssuerWaitSeconds,
		CollabLosslessSend:           eff.CollabLosslessSend,
		ErrorBudget:                  eff.ErrorBudget,
		compactionOnReject:           eff.CompactionOnReject,
		currentTaskOnReject:          eff.CurrentTaskOnReject,
	}
	if o, ok := e.GroupOverrides[groupID]; ok && groupID > 0 {
		v.GeminiBridgeProvenance = o.GeminiBridgeProvenance != nil && *o.GeminiBridgeProvenance
		v.GeminiNativePreserveForGroup = o.GeminiNativeMissingSignature != nil && *o.GeminiNativeMissingSignature == GeminiNativePreserve
	}
	for _, g := range e.LossyGrants {
		if g.GroupID == groupID && groupID > 0 {
			v.grants = append(v.grants, g)
		}
	}

	// Experiment switches: sessions outside the rollout get the previous behavior.
	v.ClaudeSignatureClock, v.ClaudeSignatureClockBucket = claudeSignatureExperiment(v.ClaudeSignatureClock, sessionKey, rollout)
	// origin_retry=on has no execution in this version: a stored on is
	// evaluated as shadow, so it runs and is bucketed exactly like shadow
	// (no trial of a behavior that does not exist).
	if v.OriginRetry == OriginRetryOn {
		v.OriginRetry = OriginRetryShadow
	}
	originControl := OriginRetryShadow
	if v.OriginRetry == OriginRetryOff {
		originControl = OriginRetryOff
	}
	v.OriginRetry, v.OriginRetryBucket = experiment(v.OriginRetry, originControl, "origin_retry", sessionKey, rollout)
	v.CollabLosslessSend, v.CollabLosslessSendBucket = experiment(v.CollabLosslessSend, CollabLosslessSendOff, "collab_lossless_send", sessionKey, rollout)
	// Protective defaults under trial: a small held-out share keeps the
	// previous behavior as a concurrent control. Each behavior has its own
	// holdout, so a group can trial one and pin the other: a behavior takes
	// part only when its value is the protective default (inform_then_omit;
	// fail for the current task) and its own holdout is above 0. A value the
	// administrator pinned (compaction fail, omit, marker, or the protective
	// default with its holdout at 0) never does.
	v.compactionTrial = protectiveTrial(v.compactionOnReject == CompactionInformThenOmit, "compaction_on_reject", sessionKey, eff.CompactionHoldoutPercent)
	v.currentTaskTrial = protectiveTrial(v.currentTaskOnReject == CurrentTaskFail, "current_task_on_reject", sessionKey, eff.CurrentTaskHoldoutPercent)
	return v
}

// effective returns the section's values with the group's override applied
// (the global values for group 0 or a group without an override), and the
// group's rollout percentage.
func (e EncryptedStateSettings) effective(groupID int64) (out EncryptedStateSettings, rollout int) {
	out = e
	out.GroupOverrides, out.LossyGrants = nil, nil
	rollout = e.RolloutPercent
	o, ok := e.GroupOverrides[groupID]
	if !ok || groupID <= 0 {
		return out, rollout
	}
	set(&rollout, o.RolloutPercent)
	set(&out.CompactionHoldoutPercent, o.CompactionHoldoutPercent)
	set(&out.CurrentTaskHoldoutPercent, o.CurrentTaskHoldoutPercent)
	set(&out.MarkerDetection, o.MarkerDetection)
	set(&out.Classifier, o.Classifier)
	set(&out.NegativeTTLSeconds, o.NegativeTTLSeconds)
	set(&out.NegativeTenantMaxItems, o.NegativeTenantMaxItems)
	set(&out.CompactionOnReject, o.CompactionOnReject)
	set(&out.CompactionNoticeTTLSeconds, o.CompactionNoticeTTLSeconds)
	set(&out.CurrentTaskOnReject, o.CurrentTaskOnReject)
	set(&out.GeminiBridgeSentinel, o.GeminiBridgeSentinel)
	set(&out.GeminiNativeMissingSignature, o.GeminiNativeMissingSignature)
	set(&out.GrokCompactFailedStatus, o.GrokCompactFailedStatus)
	set(&out.ClaudeSignatureClock, o.ClaudeSignatureClock)
	set(&out.OriginRetry, o.OriginRetry)
	set(&out.IssuerWaitSeconds, o.IssuerWaitSeconds)
	set(&out.CollabLosslessSend, o.CollabLosslessSend)
	if b := o.ErrorBudget; b != nil {
		set(&out.ErrorBudget.MaxNewVisiblePerGroup, b.MaxNewVisiblePerGroup)
		set(&out.ErrorBudget.MaxGroupShareOfBaseline, b.MaxGroupShareOfBaseline)
		set(&out.ErrorBudget.MaxChildTerminalPerGroup, b.MaxChildTerminalPerGroup)
	}
	return out, rollout
}

func set[T any](dst *T, p *T) {
	if p != nil {
		*dst = *p
	}
}

// encryptedBucket places a session in 0-99 for one key; keys are salted so
// experiments do not share the same sessions.
func encryptedBucket(salt, key, sessionKey string) int {
	h := fnv.New64a()
	_, _ = h.Write([]byte("xy2api/encrypted-state/" + salt + "\x00" + key + "\x00" + sessionKey))
	return int(h.Sum64() % 100)
}

func experiment[T comparable](value, control T, key, sessionKey string, percent int) (T, opaquestate.Bucket) {
	if value == control {
		return value, opaquestate.Bucket{}
	}
	if percent >= 100 || (percent > 0 && sessionKey != "" && encryptedBucket("rollout", key, sessionKey) < percent) {
		return value, opaquestate.BucketTrial
	}
	return control, opaquestate.BucketControl
}

// protectiveTrial places a session of a group whose value is the protective
// default under a concurrent trial (that behavior's holdout percent > 0):
// BucketHoldout for the held-out share, BucketTrial otherwise (including
// sessions without a key, which cannot be held out). Anything else has no
// bucket.
func protectiveTrial(protectiveDefault bool, key, sessionKey string, percent int) opaquestate.Bucket {
	if !protectiveDefault || percent <= 0 {
		return opaquestate.Bucket{}
	}
	if sessionKey != "" && encryptedBucket("holdout", key, sessionKey) < percent {
		return opaquestate.BucketHoldout
	}
	return opaquestate.BucketTrial
}

// ActiveLossyGrant returns this group's unexpired grant of category with the
// highest version. It does not count uses: the caller must still take one
// use from shared storage and fall back to protection when that fails.
func (v EncryptedStateView) ActiveLossyGrant(category LossyGrantCategory, now time.Time) (LossyGrant, bool) {
	var best LossyGrant
	found := false
	for _, g := range v.grants {
		if g.Category != category || !now.Before(g.ExpiresAt) {
			continue
		}
		if !found || g.Version > best.Version {
			best, found = g, true
		}
	}
	return best, found
}

// CompactionDecision is what to do with a rejected only compaction
// checkpoint at a given time. The administrator's value (Configured) and the
// trial state (Trial) are separate fields; Mode is the behavior to run.
type CompactionDecision struct {
	// Mode is legacy_omit (the group still has the legacy value, or the
	// session is held out of the protective trial), inform_then_omit, fail,
	// or omit (only together with Grant).
	Mode CompactionOnRejectMode
	// Configured is the group's value as the administrator set it.
	Configured CompactionOnRejectMode
	// Trial is BucketHoldout or BucketTrial when Configured is the
	// protective default under a concurrent trial; zero otherwise.
	Trial opaquestate.Bucket
	// Grant admits Mode == omit. Before removing the checkpoint the caller
	// takes one use of it from shared storage; when that fails it runs
	// WithoutGrant().Mode instead.
	Grant LossyGrant
}

// WithoutGrant is the decision when the grant's use cannot be taken (used
// up, revoked, storage unavailable): protection, never a legacy value.
func (d CompactionDecision) WithoutGrant() CompactionDecision {
	if d.Mode == CompactionOmit {
		d.Mode, d.Grant = CompactionInformThenOmit, LossyGrant{}
	}
	return d
}

// CompactionOnRejectAt decides the last resort for a rejected only
// compaction checkpoint: omit needs an unexpired grant of this group and
// otherwise protects with inform_then_omit; only the protective default
// inform_then_omit is subject to the concurrent holdout; a pinned fail is
// never changed.
func (v EncryptedStateView) CompactionOnRejectAt(now time.Time) CompactionDecision {
	d := CompactionDecision{Mode: v.compactionOnReject, Configured: v.compactionOnReject, Trial: v.compactionTrial}
	switch {
	case d.Configured == CompactionOmit:
		if g, ok := v.ActiveLossyGrant(LossyGrantCompactionOmit, now); ok {
			d.Grant = g
		} else {
			d.Mode = CompactionInformThenOmit
		}
	case d.Trial == opaquestate.BucketHoldout:
		d.Mode = CompactionLegacyOmit
	}
	return d
}

// CurrentTaskDecision is what to do with a sub-agent's unreadable current
// task at a given time; see CompactionDecision.
type CurrentTaskDecision struct {
	// Mode is legacy_marker (the group still has the legacy value, or the
	// session is held out of the protective trial), fail, or marker (only
	// together with Grant).
	Mode       CurrentTaskOnRejectMode
	Configured CurrentTaskOnRejectMode
	Trial      opaquestate.Bucket
	Grant      LossyGrant
}

// WithoutGrant is the decision when the grant's use cannot be taken: fail.
func (d CurrentTaskDecision) WithoutGrant() CurrentTaskDecision {
	if d.Mode == CurrentTaskMarker {
		d.Mode, d.Grant = CurrentTaskFail, LossyGrant{}
	}
	return d
}

// CurrentTaskOnRejectAt decides the last resort for a sub-agent's unreadable
// current task: marker needs an unexpired grant of this group and otherwise
// protects with fail; only the protective default fail is subject to the
// concurrent holdout.
func (v EncryptedStateView) CurrentTaskOnRejectAt(now time.Time) CurrentTaskDecision {
	d := CurrentTaskDecision{Mode: v.currentTaskOnReject, Configured: v.currentTaskOnReject, Trial: v.currentTaskTrial}
	switch {
	case d.Configured == CurrentTaskMarker:
		if g, ok := v.ActiveLossyGrant(LossyGrantM3MarkerCurrentTask, now); ok {
			d.Grant = g
		} else {
			d.Mode = CurrentTaskFail
		}
	case d.Trial == opaquestate.BucketHoldout:
		d.Mode = CurrentTaskLegacyMarker
	}
	return d
}

// Assignments lists the view's buckets, one per bucketed experiment, for the
// observation record: they are the denominator of the concurrent comparison
// and are recorded even when nothing else happens.
func (v EncryptedStateView) Assignments() []opaquestate.Assignment {
	var out []opaquestate.Assignment
	add := func(e opaquestate.Experiment, b opaquestate.Bucket) {
		if !b.IsZero() {
			out = append(out, opaquestate.Assignment{Experiment: e, Bucket: b, RuleVersion: EncryptedStateBucketRuleVersion})
		}
	}
	add(opaquestate.ExperimentCompactionOnReject, v.compactionTrial)
	add(opaquestate.ExperimentCurrentTaskOnReject, v.currentTaskTrial)
	add(opaquestate.ExperimentClaudeSignatureClock, v.ClaudeSignatureClockBucket)
	add(opaquestate.ExperimentOriginRetry, v.OriginRetryBucket)
	add(opaquestate.ExperimentCollabLosslessSend, v.CollabLosslessSendBucket)
	return out
}

// EncryptedStateGroup is the group whose encrypted_state configuration a
// request follows: the group it was made for, even after an availability
// fallback moved it. A collaboration child follows its request's group; the
// group that serves the child is for scheduling and billing only.
func (s *RequestState) EncryptedStateGroup() int64 {
	if r := s.root(); r != nil {
		return r.encryptedStateGroup.Load()
	}
	return 0
}

// compactionConfigured reads only the group policy from the settings snapshot.
func (s *Settings) compactionConfigured(group int64) bool {
	mode := s.EncryptedState.CompactionOnReject
	if group > 0 {
		set(&mode, s.EncryptedState.GroupOverrides[group].CompactionOnReject)
	}
	return mode != CompactionLegacyOmit
}

// CompactionProtectionEnabled resolves session settings only for groups that
// have opted into protection.
func CompactionProtectionEnabled(ctx context.Context) bool {
	if turn := OpaqueTurnFrom(ctx); turn != nil {
		return turn.CompactionProtectionEnabled()
	}
	if st := StateFrom(ctx); st != nil {
		root := st.root()
		if !root.CollabSettingsSnapshot().compactionConfigured(root.EncryptedStateGroup()) {
			return false
		}
	} else if !Current().compactionConfigured(0) {
		return false
	}
	return EncryptedStateFrom(ctx).CompactionOnRejectAt(time.Time{}).Mode != CompactionLegacyOmit
}

// EncryptedStateFrom returns the view of the turn pinned to ctx (see
// OpaqueTurn.EncryptedState: the turn's settings snapshot, its configuration
// group and session; frozen once the turn's selection set the session, or
// when the turn is frozen, replaced or ended). The turn records its
// assignments itself, once, when the view is frozen; resolving does not
// record. A context without a pinned turn resolves from the request state's
// ingress snapshot (a collaboration child from its request's group and
// session) and records nothing; a context without a request state resolves
// the current global values. Call it after the session is known: before
// that a turn returns a temporary view without a session.
func EncryptedStateFrom(ctx context.Context) EncryptedStateView {
	if t := OpaqueTurnFrom(ctx); t != nil {
		return t.EncryptedState()
	}
	st := StateFrom(ctx)
	if st == nil {
		return Current().EncryptedStateFor(0, "")
	}
	root := st.root()
	_, session := root.SessionIdentity()
	return root.CollabSettingsSnapshot().EncryptedStateFor(root.EncryptedStateGroup(), session)
}

// GeminiSignatureViewFrom reads the frozen request policy when the turn has
// resolved its session. Other callers use the normal settings snapshot.
func GeminiSignatureViewFrom(ctx context.Context) EncryptedStateView {
	if turn := OpaqueTurnFrom(ctx); turn != nil {
		if view := turn.frozen.Load(); view != nil {
			return *view
		}
	}
	return EncryptedStateFrom(ctx)
}

// ClaudeSignatureClockFrom reads the clock selected by the request or turn.
// A frozen selection requires no session lookup or encrypted-state resolution.
func ClaudeSignatureClockFrom(ctx context.Context) (ClaudeSignatureClockMode, opaquestate.Bucket) {
	if turn := OpaqueTurnFrom(ctx); turn != nil {
		if view := turn.frozen.Load(); view != nil {
			return view.ClaudeSignatureClock, view.ClaudeSignatureClockBucket
		}
		return turn.settings.EncryptedState.claudeSignatureClockFor(turn.group.Load(), "")
	}
	if st := StateFrom(ctx); st != nil {
		switch st.root().claudeSignatureBucket.Load() {
		case claudeSignatureTrial:
			return ClaudeSignatureClockRequestBudget, opaquestate.BucketTrial
		case claudeSignatureControl:
			return ClaudeSignatureClockFixed10s, opaquestate.BucketControl
		default:
			return ClaudeSignatureClockFixed10s, opaquestate.Bucket{}
		}
	}
	return Current().EncryptedState.claudeSignatureClockFor(0, "")
}

const (
	claudeSignatureControl = iota + 1
	claudeSignatureTrial
)

func (e *EncryptedStateSettings) claudeSignatureClockFor(group int64, session string) (ClaudeSignatureClockMode, opaquestate.Bucket) {
	mode, rollout := e.ClaudeSignatureClock, e.RolloutPercent
	if group > 0 {
		override := e.GroupOverrides[group]
		set(&mode, override.ClaudeSignatureClock)
		set(&rollout, override.RolloutPercent)
	}
	return claudeSignatureExperiment(mode, session, rollout)
}

func claudeSignatureExperiment(mode ClaudeSignatureClockMode, session string, rollout int) (ClaudeSignatureClockMode, opaquestate.Bucket) {
	return experiment(mode, ClaudeSignatureClockFixed10s, "claude_signature_clock", session, rollout)
}

// updateClaudeSignatureBucketLocked publishes the effective clock as group
// and session are selected under the existing request state lock.
func (s *RequestState) updateClaudeSignatureBucketLocked(snapshot *Settings) {
	if snapshot == nil || (snapshot.EncryptedState.ClaudeSignatureClock == ClaudeSignatureClockFixed10s &&
		len(snapshot.EncryptedState.GroupOverrides) == 0) {
		return
	}
	group := s.originGroupID
	if group <= 0 {
		group = s.groupID
	}
	_, bucket := snapshot.EncryptedState.claudeSignatureClockFor(group, s.sessionHash)
	switch bucket {
	case opaquestate.BucketTrial:
		s.claudeSignatureBucket.Store(claudeSignatureTrial)
	case opaquestate.BucketControl:
		s.claudeSignatureBucket.Store(claudeSignatureControl)
	default:
		s.claudeSignatureBucket.Store(0)
	}
}

// CheckEncryptedStateTransition reports the encrypted_state changes an
// administrator's save may not make, by comparing each group's effective
// value before (prev, the live settings) and after (next). Every way of
// changing a group's effective value counts: writing the override, changing
// the global value it inherits, deleting the override, and replacing the
// whole override map. A deployment where every group still has the legacy
// values has nothing to compare and is unaffected. It also reports the values
// a save may not write although a stored document may hold them.
//
//   - grok_compact_failed_status: a group that reports failed compactions
//     as_upstream cannot return to legacy_completed (a false success is not a
//     rollback value; only a binary rollback restores it).
//   - compaction_on_reject and current_task_on_reject: a group that left
//     legacy_omit or legacy_marker cannot select it again; lossy continuation
//     is omit or marker with a lossy grant.
//   - origin_retry: on is not provided by this version, globally or in a
//     group override, even when the live settings already hold it (a stored
//     on loads and runs as shadow; a save must write off or shadow).
func CheckEncryptedStateTransition(prev, next Settings) error {
	var p []string
	pe, ne := prev.EncryptedState, next.EncryptedState
	p = append(p, unsavableOriginRetry(ne)...)
	groups := map[int64]bool{0: true}
	for g := range pe.GroupOverrides {
		groups[g] = true
	}
	for g := range ne.GroupOverrides {
		groups[g] = true
	}
	ids := make([]int64, 0, len(groups))
	for g := range groups {
		ids = append(ids, g)
	}
	slices.Sort(ids)
	for _, g := range ids {
		if g < 0 {
			continue
		}
		before, _ := pe.effective(g)
		after, _ := ne.effective(g)
		who := fmt.Sprintf("group %d", g)
		if g == 0 {
			who = "groups without an override"
		}
		if before.GrokCompactFailedStatus == GrokCompactAsUpstream && after.GrokCompactFailedStatus == GrokCompactLegacyCompleted {
			p = append(p, fmt.Sprintf("encrypted_state.grok_compact_failed_status: %s already report failed compactions as_upstream; legacy_completed cannot return", who))
		}
		if before.CompactionOnReject != CompactionLegacyOmit && after.CompactionOnReject == CompactionLegacyOmit {
			p = append(p, fmt.Sprintf("encrypted_state.compaction_on_reject: %s already left legacy_omit; continue lossily with omit and a lossy grant instead", who))
		}
		if before.CurrentTaskOnReject != CurrentTaskLegacyMarker && after.CurrentTaskOnReject == CurrentTaskLegacyMarker {
			p = append(p, fmt.Sprintf("encrypted_state.current_task_on_reject: %s already left legacy_marker; continue lossily with marker and a lossy grant instead", who))
		}
	}
	if len(p) > 0 {
		return &ValidationError{Problems: p}
	}
	return nil
}

// unsavableOriginRetry names each origin_retry=on in a document to be saved.
func unsavableOriginRetry(e EncryptedStateSettings) []string {
	const why = "origin_retry must be off or shadow: on is not provided by this version (it has no execution yet; a stored on runs as shadow)"
	var p []string
	if e.OriginRetry == OriginRetryOn {
		p = append(p, "encrypted_state."+why)
	}
	groups := make([]int64, 0, len(e.GroupOverrides))
	for g, o := range e.GroupOverrides {
		if o.OriginRetry != nil && *o.OriginRetry == OriginRetryOn {
			groups = append(groups, g)
		}
	}
	slices.Sort(groups)
	for _, g := range groups {
		p = append(p, fmt.Sprintf("encrypted_state.group_overrides[%d].%s", g, why))
	}
	return p
}
