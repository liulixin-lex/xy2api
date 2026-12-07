//go:build unit

package resilience

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/require"
)

func ptr[T any](v T) *T { return &v }

func TestLegacyEncryptedStateSettingsKeepPreviousBehavior(t *testing.T) {
	d := LegacyEncryptedStateSettings()
	require.False(t, d.GeminiBridgeProvenance)
	require.Equal(t, CompactionLegacyOmit, d.CompactionOnReject)
	require.Equal(t, CurrentTaskLegacyMarker, d.CurrentTaskOnReject)
	require.Equal(t, GeminiBridgeSentinelOff, d.GeminiBridgeSentinel)
	require.Equal(t, GeminiNativeSentinel, d.GeminiNativeMissingSignature)
	require.Equal(t, GrokCompactLegacyCompleted, d.GrokCompactFailedStatus)
	require.Equal(t, ClaudeSignatureClockFixed10s, d.ClaudeSignatureClock)
	require.Equal(t, OriginRetryShadow, d.OriginRetry)
	require.Equal(t, CollabLosslessSendOff, d.CollabLosslessSend)
	require.Equal(t, EncryptedClassifierLegacy, d.Classifier)
	require.True(t, d.MarkerDetection)
	require.Equal(t, 100, d.RolloutPercent)
	require.Zero(t, d.CompactionHoldoutPercent)
	require.Zero(t, d.CurrentTaskHoldoutPercent)
	require.Equal(t, 3600, d.NegativeTTLSeconds)
	require.Equal(t, 4096, d.NegativeTenantMaxItems)
	require.Equal(t, 65536, d.NegativeGlobalMaxItems)
	require.Equal(t, 3600, d.CompactionNoticeTTLSeconds)
	require.Equal(t, 5, d.IssuerWaitSeconds)
	require.Equal(t, ErrorBudgetSettings{Mode: ErrorBudgetObserve, WindowSeconds: 604800, MaxNewVisiblePerGroup: 5,
		MaxGroupShareOfBaseline: 0.10, MaxChildTerminalPerGroup: 20}, d.ErrorBudget)
	require.NotNil(t, d.GroupOverrides)
	require.NotNil(t, d.LossyGrants)
	s := Defaults()
	s.EncryptedState = d
	require.NoError(t, s.Validate())
}

func TestEncryptedStateDefaults(t *testing.T) {
	d := Defaults()
	require.Equal(t, EncryptedStateSettings{
		GroupOverrides:               map[int64]EncryptedStateOverride{},
		RolloutPercent:               100,
		CompactionHoldoutPercent:     0,
		CurrentTaskHoldoutPercent:    0,
		MarkerDetection:              true,
		Classifier:                   EncryptedClassifierShadow,
		NegativeTTLSeconds:           3600,
		NegativeTenantMaxItems:       4096,
		NegativeGlobalMaxItems:       65536,
		CompactionOnReject:           CompactionInformThenOmit,
		CompactionNoticeTTLSeconds:   3600,
		CurrentTaskOnReject:          CurrentTaskFail,
		GeminiBridgeProvenance:       true,
		GeminiBridgeSentinel:         GeminiBridgeSentinelLegacy,
		GeminiNativeMissingSignature: GeminiNativePreserve,
		GrokCompactFailedStatus:      GrokCompactAsUpstream,
		ClaudeSignatureClock:         ClaudeSignatureClockRequestBudget,
		OriginRetry:                  OriginRetryShadow,
		IssuerWaitSeconds:            5,
		CollabLosslessSend:           CollabLosslessSendOn,
		ErrorBudget: ErrorBudgetSettings{Mode: ErrorBudgetObserve, WindowSeconds: 604800, MaxNewVisiblePerGroup: 5,
			MaxGroupShareOfBaseline: 0.10, MaxChildTerminalPerGroup: 20},
		LossyGrants: []LossyGrant{},
	}, d.EncryptedState)
	require.True(t, d.CollaborationPlaintext.ObserveCoverage)
	require.NoError(t, d.Validate())

	raw, err := json.Marshal(d)
	require.NoError(t, err)
	require.Contains(t, string(raw), `"encrypted_state":{"group_overrides":{},"rollout_percent":100`)
	require.Contains(t, string(raw), `"lossy_grants":[]`)
	parsed, err := Parse(string(raw))
	require.NoError(t, err)
	require.Equal(t, Defaults(), parsed)

	// A document stored before the section existed keeps every other value
	// and gets the defaults.
	old, err := Parse(`{"enabled":true,"budget":{"max_attempts":3}}`)
	require.NoError(t, err)
	require.Equal(t, 3, old.Budget.MaxAttempts)
	require.Equal(t, DefaultEncryptedStateSettings(), old.EncryptedState)
	require.True(t, old.CollaborationPlaintext.ObserveCoverage)

	d.CollaborationPlaintext.ObserveCoverage = false
	d.EncryptedState.GeminiBridgeProvenance = false
	raw, err = json.Marshal(d)
	require.NoError(t, err)
	parsed, err = Parse(string(raw))
	require.NoError(t, err)
	require.Equal(t, d, parsed, "explicit opt-outs survive a reload")

	// The master switch does not change encrypted_state.
	off := Defaults()
	off.Enabled = false
	off.EncryptedState.OriginRetry = OriginRetryOff
	require.Equal(t, OriginRetryOff, off.EncryptedStateFor(0, "").OriginRetry)
}

func TestEncryptedStatePartialDocumentAndUnknownKeys(t *testing.T) {
	s, err := Parse(`{"encrypted_state":{"classifier":"legacy","future_key":1,"group_overrides":{"7":{"origin_retry":"on","future":true}}}}`)
	require.NoError(t, err, "stored documents tolerate unknown keys from newer versions")
	require.Equal(t, EncryptedClassifierLegacy, s.EncryptedState.Classifier)
	require.Equal(t, CompactionInformThenOmit, s.EncryptedState.CompactionOnReject)
	require.Equal(t, OriginRetryOn, *s.EncryptedState.GroupOverrides[7].OriginRetry)
	require.Nil(t, s.EncryptedState.GroupOverrides[7].Classifier)

	_, err = Parse(`{"encrypted_state":{"classifier":"bogus"}}`)
	require.ErrorContains(t, err, "encrypted_state.classifier must be legacy or shadow")
	_, err = Parse(`{"encrypted_state":{"group_overrides":{"abc":{}}}}`)
	require.Error(t, err)
}

func TestEncryptedStateValidation(t *testing.T) {
	cases := map[string]string{
		`{"rollout_percent":101}`:                                                        "encrypted_state.rollout_percent must be 0-100",
		`{"compaction_holdout_percent":11}`:                                              "encrypted_state.compaction_holdout_percent must be 0-10",
		`{"current_task_holdout_percent":-1}`:                                            "encrypted_state.current_task_holdout_percent must be 0-10",
		`{"group_overrides":{"3":{"current_task_holdout_percent":11}}}`:                  "group_overrides[3].current_task_holdout_percent must be 0-10",
		`{"negative_ttl_seconds":10}`:                                                    "encrypted_state.negative_ttl_seconds must be 60-86400",
		`{"negative_tenant_max_items":0}`:                                                "encrypted_state.negative_tenant_max_items must be 1-",
		`{"negative_tenant_max_items":70000}`:                                            "must not be below negative_tenant_max_items",
		`{"compaction_on_reject":"fail"}`:                                                "fail and omit are group overrides only",
		`{"compaction_on_reject":"omit"}`:                                                "fail and omit are group overrides only",
		`{"compaction_on_reject":""}`:                                                    "encrypted_state.compaction_on_reject must be",
		`{"current_task_on_reject":"marker"}`:                                            "marker is a group override only",
		`{"gemini_bridge_sentinel":"invalid"}`:                                           "gemini_bridge_sentinel must be off or legacy_bridge",
		`{"gemini_native_missing_signature":"x"}`:                                        "gemini_native_missing_signature must be preserve or sentinel",
		`{"grok_compact_failed_status":"completed"}`:                                     "grok_compact_failed_status must be as_upstream or legacy_completed",
		`{"claude_signature_clock":"10s"}`:                                               "claude_signature_clock must be request_budget or fixed_10s",
		`{"origin_retry":"yes"}`:                                                         "origin_retry must be off or shadow",
		`{"issuer_wait_seconds":31}`:                                                     "issuer_wait_seconds must be 0-30",
		`{"collab_lossless_send":"shadow"}`:                                              "collab_lossless_send must be off or on",
		`{"compaction_notice_ttl_seconds":59}`:                                           "compaction_notice_ttl_seconds must be 60-86400",
		`{"error_budget":{"mode":"lock"}}`:                                               "error_budget.mode must be observe or enforce",
		`{"error_budget":{"window_seconds":3600}}`:                                       "error_budget.window_seconds must be 604800 (the rolling last 7 days: 168 hourly counts",
		`{"error_budget":{"window_seconds":601200}}`:                                     "error_budget.window_seconds must be 604800",
		`{"error_budget":{"window_seconds":3601}}`:                                       "error_budget.window_seconds must be 604800",
		`{"error_budget":{"window_seconds":608400}}`:                                     "error_budget.window_seconds must be 604800",
		`{"error_budget":{"window_seconds":2592000}}`:                                    "error_budget.window_seconds must be 604800",
		`{"error_budget":{"max_group_share_of_baseline":1.5}}`:                           "error_budget.max_group_share_of_baseline must be 0-1",
		`{"error_budget":{"max_new_visible_per_group":-1}}`:                              "error_budget.max_new_visible_per_group must be 0-1000000",
		`{"group_overrides":{"0":{}}}`:                                                   "group_overrides keys must be positive group IDs",
		`{"group_overrides":{"3":{"compaction_on_reject":"never"}}}`:                     "group_overrides[3].compaction_on_reject must be",
		`{"group_overrides":{"3":{"rollout_percent":-1}}}`:                               "group_overrides[3].rollout_percent must be 0-100",
		`{"group_overrides":{"3":{"negative_tenant_max_items":70000}}}`:                  "group_overrides[3].negative_tenant_max_items must not exceed",
		`{"group_overrides":{"3":{"error_budget":{"max_child_terminal_per_group":-2}}}}`: "group_overrides[3].error_budget.max_child_terminal_per_group",
		`{"lossy_grants":[{"group_id":0,"category":"compaction_omit","max_count":1,"expires_at":"2030-01-01T00:00:00Z","reviewer":"r","end_condition":"e","version":1}]}`:                "lossy_grants[0].group_id",
		`{"lossy_grants":[{"group_id":1,"category":"reasoning_omit","max_count":1,"expires_at":"2030-01-01T00:00:00Z","reviewer":"r","end_condition":"e","version":1}]}`:                 "lossy_grants[0].category",
		`{"lossy_grants":[{"group_id":1,"category":"compaction_omit","max_count":0,"expires_at":"2030-01-01T00:00:00Z","reviewer":"r","end_condition":"e","version":1}]}`:                "lossy_grants[0].max_count",
		`{"lossy_grants":[{"group_id":1,"category":"compaction_omit","max_count":1,"reviewer":"r","end_condition":"e","version":1}]}`:                                                    "lossy_grants[0].expires_at is required",
		`{"lossy_grants":[{"group_id":1,"category":"compaction_omit","max_count":1,"expires_at":"2030-01-01T00:00:00Z","reviewer":" ","end_condition":"e","version":1}]}`:                "lossy_grants[0].reviewer",
		`{"lossy_grants":[{"group_id":1,"category":"compaction_omit","max_count":1,"expires_at":"2030-01-01T00:00:00Z","reviewer":"r","end_condition":"a\nb","version":1}]}`:             "lossy_grants[0].end_condition",
		`{"lossy_grants":[{"group_id":1,"category":"compaction_omit","max_count":1,"expires_at":"2030-01-01T00:00:00Z","reviewer":"r","end_condition":"e","version":0}]}`:                "lossy_grants[0].version must be positive",
		`{"lossy_grants":[{"group_id":9007199254740993,"category":"compaction_omit","max_count":1,"expires_at":"2030-01-01T00:00:00Z","reviewer":"r","end_condition":"e","version":1}]}`: "lossy_grants[0].group_id must be a positive group ID of at most 9007199254740991",
		`{"lossy_grants":[{"group_id":1,"category":"compaction_omit","max_count":1,"expires_at":"2030-01-01T00:00:00Z","reviewer":"r","end_condition":"e","version":9007199254740992}]}`: "lossy_grants[0].version must be positive and at most 9007199254740991",
	}
	for doc, want := range cases {
		_, err := Parse(`{"encrypted_state":` + doc + `}`)
		require.ErrorContains(t, err, want, doc)
	}

	grant := `{"group_id":1,"category":"compaction_omit","max_count":1,"expires_at":"2030-01-01T00:00:00Z","reviewer":"r","end_condition":"e","version":1}`
	// The largest safe integers and the 7-day window are accepted.
	_, err := Parse(`{"encrypted_state":{"error_budget":{"window_seconds":604800},"lossy_grants":[{"group_id":9007199254740991,"category":"compaction_omit","max_count":1,"expires_at":"2030-01-01T00:00:00Z","reviewer":"r","end_condition":"e","version":9007199254740991}]}}`)
	require.NoError(t, err)
	_, err = Parse(`{"encrypted_state":{"lossy_grants":[` + grant + `,` + grant + `]}}`)
	require.ErrorContains(t, err, "lossy_grants[1].repeats group_id, category and version")

	tooMany := make(map[string]any, EncryptedStateMaxGroupOverrides+1)
	for i := 1; i <= EncryptedStateMaxGroupOverrides+1; i++ {
		tooMany[fmt.Sprint(i)] = map[string]any{}
	}
	raw, _ := json.Marshal(map[string]any{"encrypted_state": map[string]any{"group_overrides": tooMany}})
	_, err = Parse(string(raw))
	require.ErrorContains(t, err, "group_overrides allows at most")

	// Group-only values are accepted in overrides.
	s, err := Parse(`{"encrypted_state":{"group_overrides":{"3":{"compaction_on_reject":"fail","current_task_on_reject":"marker","gemini_bridge_sentinel":"legacy_bridge","claude_signature_clock":"request_budget"},"4":{"compaction_on_reject":"omit"}},"lossy_grants":[` + grant + `]}}`)
	require.NoError(t, err)
	require.Equal(t, CompactionFail, *s.EncryptedState.GroupOverrides[3].CompactionOnReject)
	require.Len(t, s.EncryptedState.LossyGrants, 1)

	// Every problem is reported at once.
	_, err = Parse(`{"encrypted_state":{"rollout_percent":-1,"origin_retry":"x"}}`)
	var verr *ValidationError
	require.ErrorAs(t, err, &verr)
	require.GreaterOrEqual(t, len(verr.Problems), 2)
}

func TestEncryptedStateCloneSharesNothing(t *testing.T) {
	s := Defaults()
	s.EncryptedState.GroupOverrides[5] = EncryptedStateOverride{
		OriginRetry: ptr(OriginRetryOn),
		ErrorBudget: &ErrorBudgetOverride{MaxNewVisiblePerGroup: ptr(3)},
	}
	s.EncryptedState.LossyGrants = append(s.EncryptedState.LossyGrants, LossyGrant{GroupID: 5, Category: LossyGrantCompactionOmit, Version: 1})
	c := s.Clone()
	*c.EncryptedState.GroupOverrides[5].OriginRetry = OriginRetryOff
	*c.EncryptedState.GroupOverrides[5].ErrorBudget.MaxNewVisiblePerGroup = 9
	c.EncryptedState.GroupOverrides[6] = EncryptedStateOverride{}
	c.EncryptedState.LossyGrants[0].Version = 2
	require.Equal(t, OriginRetryOn, *s.EncryptedState.GroupOverrides[5].OriginRetry)
	require.Equal(t, 3, *s.EncryptedState.GroupOverrides[5].ErrorBudget.MaxNewVisiblePerGroup)
	require.NotContains(t, s.EncryptedState.GroupOverrides, int64(6))
	require.Equal(t, int64(1), s.EncryptedState.LossyGrants[0].Version)

	Publish(s)
	t.Cleanup(func() { Publish(Defaults()) })
	*s.EncryptedState.GroupOverrides[5].OriginRetry = OriginRetryOff
	require.Equal(t, OriginRetryOn, *Current().EncryptedState.GroupOverrides[5].OriginRetry, "the published snapshot is a deep copy")
}

// Every override field is copied by clone, including keys added later.
func TestEncryptedStateOverrideCloneCoversEveryField(t *testing.T) {
	var o EncryptedStateOverride
	v := reflect.ValueOf(&o).Elem()
	for i := 0; i < v.NumField(); i++ {
		f := v.Field(i)
		require.Equal(t, reflect.Pointer, f.Kind(), v.Type().Field(i).Name)
		f.Set(reflect.New(f.Type().Elem()))
	}
	c := o.clone()
	cv := reflect.ValueOf(c)
	for i := 0; i < v.NumField(); i++ {
		name := v.Type().Field(i).Name
		require.False(t, cv.Field(i).IsNil(), "%s is cloned", name)
		require.NotEqual(t, v.Field(i).Pointer(), cv.Field(i).Pointer(), "%s is not shared", name)
	}
}

func TestEncryptedStateForGroupOverrides(t *testing.T) {
	s := Defaults()
	s.EncryptedState = LegacyEncryptedStateSettings()
	s.EncryptedState.GroupOverrides[9] = EncryptedStateOverride{
		MarkerDetection:              ptr(false),
		Classifier:                   ptr(EncryptedClassifierLegacy),
		NegativeTTLSeconds:           ptr(120),
		CompactionNoticeTTLSeconds:   ptr(600),
		GeminiNativeMissingSignature: ptr(GeminiNativePreserve),
		GrokCompactFailedStatus:      ptr(GrokCompactAsUpstream),
		GeminiBridgeSentinel:         ptr(GeminiBridgeSentinelLegacy),
		IssuerWaitSeconds:            ptr(2),
		ErrorBudget:                  &ErrorBudgetOverride{MaxNewVisiblePerGroup: ptr(2), MaxGroupShareOfBaseline: ptr(0.05)},
	}
	v := s.EncryptedStateFor(9, "")
	require.Equal(t, int64(9), v.GroupID)
	require.False(t, v.MarkerDetection)
	require.Equal(t, EncryptedClassifierLegacy, v.Classifier)
	require.Equal(t, 120, v.NegativeTTLSeconds)
	require.Equal(t, 600, v.CompactionNoticeTTLSeconds)
	require.Equal(t, GeminiNativePreserve, v.GeminiNativeMissingSignature)
	require.Equal(t, GrokCompactAsUpstream, v.GrokCompactFailedStatus)
	require.Equal(t, GeminiBridgeSentinelLegacy, v.GeminiBridgeSentinel)
	require.Equal(t, 2, v.IssuerWaitSeconds)
	require.Equal(t, 2, v.ErrorBudget.MaxNewVisiblePerGroup)
	require.Equal(t, 0.05, v.ErrorBudget.MaxGroupShareOfBaseline)
	require.Equal(t, 20, v.ErrorBudget.MaxChildTerminalPerGroup, "unset thresholds inherit")
	require.Equal(t, ErrorBudgetObserve, v.ErrorBudget.Mode)

	other := s.EncryptedStateFor(10, "")
	require.True(t, other.MarkerDetection)
	require.Equal(t, GeminiNativeSentinel, other.GeminiNativeMissingSignature)
	require.Equal(t, other, s.EncryptedStateFor(10, "any-session"), "no experiments configured: sessions do not matter")

	var none *Settings
	defaults := Defaults()
	require.Equal(t, defaults.EncryptedStateFor(0, ""), none.EncryptedStateFor(0, ""))
}

func sessionsIn(t *testing.T, s Settings, group int64, pick func(EncryptedStateView) bool) int {
	t.Helper()
	n := 0
	for i := 0; i < 1000; i++ {
		if pick(s.EncryptedStateFor(group, fmt.Sprintf("session-%d", i))) {
			n++
		}
	}
	return n
}

func TestEncryptedStateExperimentBuckets(t *testing.T) {
	s := Defaults()
	s.EncryptedState = LegacyEncryptedStateSettings()
	s.EncryptedState.GroupOverrides[64] = EncryptedStateOverride{
		ClaudeSignatureClock: ptr(ClaudeSignatureClockRequestBudget),
		OriginRetry:          ptr(OriginRetryOn),
		CollabLosslessSend:   ptr(CollabLosslessSendOn),
		RolloutPercent:       ptr(20),
	}
	trial := func(v EncryptedStateView) bool { return v.ClaudeSignatureClock == ClaudeSignatureClockRequestBudget }
	n := sessionsIn(t, s, 64, trial)
	require.InDelta(t, 200, n, 60, "about 20%% of sessions are in the trial bucket")

	a := s.EncryptedStateFor(64, "session-x")
	require.Equal(t, a, s.EncryptedStateFor(64, "session-x"), "a session always lands in the same bucket")
	for i := 0; i < 1000; i++ {
		v := s.EncryptedStateFor(64, fmt.Sprintf("session-%d", i))
		if trial(v) {
			require.Equal(t, opaquestate.BucketTrial, v.ClaudeSignatureClockBucket)
		} else {
			require.Equal(t, ClaudeSignatureClockFixed10s, v.ClaudeSignatureClock)
			require.Equal(t, opaquestate.BucketControl, v.ClaudeSignatureClockBucket)
		}
		require.Equal(t, OriginRetryShadow, v.OriginRetry, "a stored origin_retry=on runs as shadow")
		require.True(t, v.OriginRetryBucket.IsZero(), "and takes part in no trial")
		if v.CollabLosslessSend != CollabLosslessSendOn {
			require.Equal(t, CollabLosslessSendOff, v.CollabLosslessSend)
		}
	}
	same := 0
	for i := 0; i < 1000; i++ {
		v := s.EncryptedStateFor(64, fmt.Sprintf("session-%d", i))
		if trial(v) == (v.CollabLosslessSend == CollabLosslessSendOn) {
			same++
		}
	}
	require.Less(t, same, 900, "experiments are salted per key")

	noSession := s.EncryptedStateFor(64, "")
	require.Equal(t, ClaudeSignatureClockFixed10s, noSession.ClaudeSignatureClock, "no session key: control")
	require.Equal(t, opaquestate.BucketControl, noSession.ClaudeSignatureClockBucket)

	full := s.Clone()
	o := full.EncryptedState.GroupOverrides[64]
	o.RolloutPercent = ptr(100)
	full.EncryptedState.GroupOverrides[64] = o
	require.Equal(t, ClaudeSignatureClockRequestBudget, full.EncryptedStateFor(64, "").ClaudeSignatureClock, "full rollout needs no session")
	o.RolloutPercent = ptr(0)
	full.EncryptedState.GroupOverrides[64] = o
	require.Zero(t, sessionsIn(t, full, 64, trial))

	// The configured control value never has a bucket.
	defaults := Defaults()
	defaults.EncryptedState = LegacyEncryptedStateSettings()
	require.True(t, defaults.EncryptedStateFor(64, "s").ClaudeSignatureClockBucket.IsZero())
	off := Defaults()
	off.EncryptedState.OriginRetry = OriginRetryOff
	require.True(t, off.EncryptedStateFor(0, "s").OriginRetryBucket.IsZero())
}

func TestEncryptedStateHoldoutAndGrants(t *testing.T) {
	now := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	s := Defaults()
	s.EncryptedState = LegacyEncryptedStateSettings()
	s.EncryptedState.GroupOverrides[3] = EncryptedStateOverride{
		CompactionOnReject:        ptr(CompactionInformThenOmit),
		CurrentTaskOnReject:       ptr(CurrentTaskFail),
		CompactionHoldoutPercent:  ptr(10),
		CurrentTaskHoldoutPercent: ptr(10),
	}
	held := sessionsIn(t, s, 3, func(v EncryptedStateView) bool { return v.CompactionOnRejectAt(now).Mode == CompactionLegacyOmit })
	require.InDelta(t, 100, held, 40)
	for i := 0; i < 200; i++ {
		d := s.EncryptedStateFor(3, fmt.Sprintf("session-%d", i)).CompactionOnRejectAt(now)
		require.Equal(t, CompactionInformThenOmit, d.Configured, "the administrator's value never changes")
		if d.Mode == CompactionLegacyOmit {
			require.Equal(t, opaquestate.BucketHoldout, d.Trial)
		} else {
			require.Equal(t, CompactionInformThenOmit, d.Mode)
			require.Equal(t, opaquestate.BucketTrial, d.Trial)
		}
	}
	noSession := s.EncryptedStateFor(3, "").CompactionOnRejectAt(now)
	require.Equal(t, CompactionInformThenOmit, noSession.Mode, "no session: protected")
	require.Equal(t, opaquestate.BucketTrial, noSession.Trial)
	legacy := s.EncryptedStateFor(4, "s").CompactionOnRejectAt(now)
	require.Equal(t, CompactionLegacyOmit, legacy.Mode)
	require.True(t, legacy.Trial.IsZero(), "legacy value: no bucket")
	noHoldout := Defaults()
	noHoldout.EncryptedState.GroupOverrides[3] = EncryptedStateOverride{CompactionOnReject: ptr(CompactionInformThenOmit)}
	require.True(t, noHoldout.EncryptedStateFor(3, "s").CompactionOnRejectAt(now).Trial.IsZero(), "no concurrent trial without a holdout")

	s.EncryptedState.LossyGrants = []LossyGrant{
		{GroupID: 4, Category: LossyGrantCompactionOmit, MaxCount: 5, ExpiresAt: now.Add(time.Hour), Reviewer: "r", EndCondition: "e", Version: 1},
		{GroupID: 4, Category: LossyGrantCompactionOmit, MaxCount: 5, ExpiresAt: now.Add(2 * time.Hour), Reviewer: "r", EndCondition: "e", Version: 3},
		{GroupID: 4, Category: LossyGrantM3MarkerCurrentTask, MaxCount: 5, ExpiresAt: now, Reviewer: "r", EndCondition: "e", Version: 1},
		{GroupID: 5, Category: LossyGrantCompactionOmit, MaxCount: 5, ExpiresAt: now.Add(time.Hour), Reviewer: "r", EndCondition: "e", Version: 9},
	}
	s.EncryptedState.GroupOverrides[4] = EncryptedStateOverride{CompactionOnReject: ptr(CompactionOmit), CurrentTaskOnReject: ptr(CurrentTaskMarker)}
	require.NoError(t, s.Validate())
	v := s.EncryptedStateFor(4, "")
	g, ok := v.ActiveLossyGrant(LossyGrantCompactionOmit, now)
	require.True(t, ok)
	require.Equal(t, int64(3), g.Version, "the highest unexpired version")
	d := v.CompactionOnRejectAt(now)
	require.Equal(t, CompactionOmit, d.Mode)
	require.Equal(t, int64(3), d.Grant.Version)
	require.Equal(t, CompactionInformThenOmit, d.WithoutGrant().Mode, "a use that cannot be taken protects")
	require.Zero(t, d.WithoutGrant().Grant.Version)
	require.Equal(t, CompactionInformThenOmit, v.CompactionOnRejectAt(now.Add(3*time.Hour)).Mode, "expired grants protect")
	require.Equal(t, CurrentTaskFail, v.CurrentTaskOnRejectAt(now).Mode, "a grant expiring now is expired")
	_, ok = s.EncryptedStateFor(0, "").ActiveLossyGrant(LossyGrantCompactionOmit, now)
	require.False(t, ok, "ungrouped requests have no grants")
}

// The concurrent holdout applies only to the protective default under
// trial; a pinned value and a lossy value without a valid grant never fall
// back to a legacy value. Matrix: value × in/out of the holdout bucket ×
// grant valid / none / expired.
func TestEncryptedStateHoldoutOnlyAppliesToTheProtectiveDefault(t *testing.T) {
	now := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	const group = int64(8)
	grant := func(category LossyGrantCategory, expires time.Time) LossyGrant {
		return LossyGrant{GroupID: group, Category: category, MaxCount: 5, ExpiresAt: expires, Reviewer: "r", EndCondition: "e", Version: 2}
	}
	grants := map[string]func(LossyGrantCategory) []LossyGrant{
		"valid":   func(c LossyGrantCategory) []LossyGrant { return []LossyGrant{grant(c, now.Add(time.Hour))} },
		"none":    func(LossyGrantCategory) []LossyGrant { return nil },
		"expired": func(c LossyGrantCategory) []LossyGrant { return []LossyGrant{grant(c, now.Add(-time.Hour))} },
	}
	// A held-out session and one in the trial share, found by the hash.
	sessionIn := func(s Settings, wantHoldout bool, trial func(EncryptedStateView) opaquestate.Bucket) string {
		for i := 0; i < 10_000; i++ {
			key := fmt.Sprintf("matrix-%d", i)
			if (trial(s.EncryptedStateFor(group, key)) == opaquestate.BucketHoldout) == wantHoldout {
				return key
			}
		}
		t.Fatal("no session found")
		return ""
	}
	compactionTrial := func(v EncryptedStateView) opaquestate.Bucket { return v.CompactionOnRejectAt(now).Trial }
	taskTrial := func(v EncryptedStateView) opaquestate.Bucket { return v.CurrentTaskOnRejectAt(now).Trial }
	probe := Defaults()
	probe.EncryptedState.GroupOverrides[group] = EncryptedStateOverride{CompactionOnReject: ptr(CompactionInformThenOmit), CurrentTaskOnReject: ptr(CurrentTaskFail),
		CompactionHoldoutPercent: ptr(10), CurrentTaskHoldoutPercent: ptr(10)}
	heldC, trialC := sessionIn(probe, true, compactionTrial), sessionIn(probe, false, compactionTrial)
	heldT, trialT := sessionIn(probe, true, taskTrial), sessionIn(probe, false, taskTrial)

	compaction := []struct {
		value      CompactionOnRejectMode
		held, rest CompactionOnRejectMode // per grant state below
		withGrant  CompactionOnRejectMode
	}{
		{CompactionFail, CompactionFail, CompactionFail, CompactionFail},
		{CompactionOmit, CompactionInformThenOmit, CompactionInformThenOmit, CompactionOmit},
		{CompactionInformThenOmit, CompactionLegacyOmit, CompactionInformThenOmit, CompactionInformThenOmit},
	}
	for _, c := range compaction {
		for grantName, makeGrants := range grants {
			s := Defaults()
			s.EncryptedState.GroupOverrides[group] = EncryptedStateOverride{CompactionOnReject: ptr(c.value), CompactionHoldoutPercent: ptr(10)}
			s.EncryptedState.LossyGrants = makeGrants(LossyGrantCompactionOmit)
			for _, session := range []struct {
				key  string
				held bool
			}{{heldC, true}, {trialC, false}} {
				d := s.EncryptedStateFor(group, session.key).CompactionOnRejectAt(now)
				want := c.rest
				if session.held && c.value == CompactionInformThenOmit {
					want = c.held
				}
				if grantName == "valid" && c.value == CompactionOmit {
					want = c.withGrant
				}
				require.Equal(t, want, d.Mode, "%s / held=%v / grant %s", c.value, session.held, grantName)
				require.Equal(t, c.value, d.Configured)
				if c.value != CompactionInformThenOmit {
					require.NotEqual(t, CompactionLegacyOmit, d.Mode, "%s never falls back to legacy", c.value)
					require.True(t, d.Trial.IsZero(), "%s is not under the trial", c.value)
				}
			}
		}
	}

	task := []struct {
		value     CurrentTaskOnRejectMode
		held      CurrentTaskOnRejectMode
		rest      CurrentTaskOnRejectMode
		withGrant CurrentTaskOnRejectMode
	}{
		{CurrentTaskFail, CurrentTaskLegacyMarker, CurrentTaskFail, CurrentTaskFail},
		{CurrentTaskMarker, CurrentTaskFail, CurrentTaskFail, CurrentTaskMarker},
	}
	for _, c := range task {
		for grantName, makeGrants := range grants {
			s := Defaults()
			s.EncryptedState.GroupOverrides[group] = EncryptedStateOverride{CurrentTaskOnReject: ptr(c.value), CurrentTaskHoldoutPercent: ptr(10)}
			s.EncryptedState.LossyGrants = makeGrants(LossyGrantM3MarkerCurrentTask)
			for _, session := range []struct {
				key  string
				held bool
			}{{heldT, true}, {trialT, false}} {
				d := s.EncryptedStateFor(group, session.key).CurrentTaskOnRejectAt(now)
				want := c.rest
				if session.held && c.value == CurrentTaskFail {
					want = c.held
				}
				if grantName == "valid" && c.value == CurrentTaskMarker {
					want = c.withGrant
				}
				require.Equal(t, want, d.Mode, "%s / held=%v / grant %s", c.value, session.held, grantName)
				require.Equal(t, c.value, d.Configured)
				if c.value == CurrentTaskMarker {
					require.True(t, d.Trial.IsZero())
					require.Equal(t, CurrentTaskFail, d.WithoutGrant().Mode)
				}
			}
		}
	}
}

// Each protective behavior says on its own whether the group takes part in
// the concurrent comparison: one behavior can be pinned (its holdout at 0)
// while the other is under trial, in both directions, and changing one
// behavior's holdout never moves the other.
func TestEncryptedStateHoldoutIsPerBehavior(t *testing.T) {
	now := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	const group = int64(9)
	buckets := func(s Settings) (compaction, task map[opaquestate.Bucket]int) {
		compaction, task = map[opaquestate.Bucket]int{}, map[opaquestate.Bucket]int{}
		for i := 0; i < 400; i++ {
			v := s.EncryptedStateFor(group, fmt.Sprintf("per-behavior-%d", i))
			compaction[v.CompactionOnRejectAt(now).Trial]++
			task[v.CurrentTaskOnRejectAt(now).Trial]++
		}
		return compaction, task
	}

	// Checkpoint protection under trial; the current task pinned to fail.
	s := Defaults()
	s.EncryptedState.GroupOverrides[group] = EncryptedStateOverride{
		CompactionOnReject: ptr(CompactionInformThenOmit), CompactionHoldoutPercent: ptr(10),
		CurrentTaskOnReject: ptr(CurrentTaskFail), CurrentTaskHoldoutPercent: ptr(0),
	}
	compaction, task := buckets(s)
	require.Positive(t, compaction[opaquestate.BucketHoldout])
	require.Positive(t, compaction[opaquestate.BucketTrial])
	require.Equal(t, 400, task[opaquestate.Bucket{}], "the pinned current task never takes part")
	for i := 0; i < 400; i++ {
		require.Equal(t, CurrentTaskFail, s.EncryptedStateFor(group, fmt.Sprintf("per-behavior-%d", i)).CurrentTaskOnRejectAt(now).Mode)
	}

	// The reverse: the current task under trial, checkpoint protection pinned.
	s = Defaults()
	s.EncryptedState.GroupOverrides[group] = EncryptedStateOverride{
		CompactionOnReject: ptr(CompactionInformThenOmit), CompactionHoldoutPercent: ptr(0),
		CurrentTaskOnReject: ptr(CurrentTaskFail), CurrentTaskHoldoutPercent: ptr(10),
	}
	compaction, task = buckets(s)
	require.Equal(t, 400, compaction[opaquestate.Bucket{}], "the pinned checkpoint protection never takes part")
	require.Positive(t, task[opaquestate.BucketHoldout])
	require.Positive(t, task[opaquestate.BucketTrial])
	for i := 0; i < 400; i++ {
		require.Equal(t, CompactionInformThenOmit, s.EncryptedStateFor(group, fmt.Sprintf("per-behavior-%d", i)).CompactionOnRejectAt(now).Mode)
	}

	// A global holdout is inherited per behavior; the group pins one by
	// writing 0 for it, without touching the other.
	s = Defaults()
	s.EncryptedState.CompactionHoldoutPercent, s.EncryptedState.CurrentTaskHoldoutPercent = 10, 10
	s.EncryptedState.GroupOverrides[group] = EncryptedStateOverride{
		CompactionOnReject: ptr(CompactionInformThenOmit), CurrentTaskOnReject: ptr(CurrentTaskFail),
		CurrentTaskHoldoutPercent: ptr(0),
	}
	require.NoError(t, s.Validate())
	compaction, task = buckets(s)
	require.Positive(t, compaction[opaquestate.BucketHoldout], "inherited")
	require.Equal(t, 400, task[opaquestate.Bucket{}], "pinned in the group")
}

// The old shared key is not read: a stored document that still has it is
// read as if it were absent (no holdout for either behavior).
func TestEncryptedStateSharedHoldoutKeyIsGone(t *testing.T) {
	s, err := Parse(`{"encrypted_state":{"holdout_percent":10,"group_overrides":{"3":{"compaction_on_reject":"inform_then_omit","holdout_percent":10}}}}`)
	require.NoError(t, err)
	require.Zero(t, s.EncryptedState.CompactionHoldoutPercent)
	require.Nil(t, s.EncryptedState.GroupOverrides[3].CompactionHoldoutPercent)
	require.True(t, s.EncryptedStateFor(3, "s").CompactionOnRejectAt(time.Now()).Trial.IsZero())
}

func TestEncryptedStateFromContext(t *testing.T) {
	t.Cleanup(func() { Publish(Defaults()) })
	s := Defaults()
	s.EncryptedState = LegacyEncryptedStateSettings()
	s.EncryptedState.GroupOverrides[11] = EncryptedStateOverride{ClaudeSignatureClock: ptr(ClaudeSignatureClockRequestBudget)}
	s.EncryptedState.GroupOverrides[12] = EncryptedStateOverride{Classifier: ptr(EncryptedClassifierShadow)}
	Publish(s)

	require.Equal(t, Current().EncryptedStateFor(0, ""), EncryptedStateFrom(context.Background()))

	st := NewRequestState()
	ctx := WithRequestState(context.Background(), st)
	st.SetGroup(11)
	st.SetSession(11, "hash-a", nil)
	v := EncryptedStateFrom(ctx)
	require.Equal(t, int64(11), v.GroupID)
	require.Equal(t, ClaudeSignatureClockRequestBudget, v.ClaudeSignatureClock)

	// Settings published after ingress do not change this request.
	replacement := Defaults()
	replacement.EncryptedState.ClaudeSignatureClock = ClaudeSignatureClockFixed10s
	Publish(replacement)
	require.Equal(t, ClaudeSignatureClockRequestBudget, EncryptedStateFrom(ctx).ClaudeSignatureClock)

	// A request moved to an availability fallback group keeps its own group's values.
	st.MarkFallback(11)
	st.SetGroup(12)
	require.Equal(t, int64(11), st.EncryptedStateGroup())
	require.Equal(t, EncryptedClassifierLegacy, EncryptedStateFrom(ctx).Classifier)
}

func TestEncryptedStateErrorMessagesNameTheSection(t *testing.T) {
	err := Defaults().Validate()
	require.NoError(t, err)
	s := Defaults()
	s.EncryptedState.ErrorBudget.Mode = ""
	err = s.Validate()
	require.Error(t, err)
	require.True(t, strings.HasPrefix(err.Error(), "invalid gateway resilience settings: encrypted_state."))
}

// Legacy values can be restored by direct writes or inheritance.
func TestEncryptedStateTransitions(t *testing.T) {
	with := func(mutate func(e *EncryptedStateSettings)) Settings {
		s := Defaults()
		s.EncryptedState = LegacyEncryptedStateSettings()
		mutate(&s.EncryptedState)
		return s
	}
	grok := func(g int64, v GrokCompactFailedStatusMode) func(e *EncryptedStateSettings) {
		return func(e *EncryptedStateSettings) {
			o := e.GroupOverrides[g]
			o.GrokCompactFailedStatus = ptr(v)
			e.GroupOverrides[g] = o
		}
	}
	none := func(*EncryptedStateSettings) {}
	cases := []struct {
		name       string
		prev, next Settings
	}{
		{"first deployment", Defaults(), Defaults()},
		{"legacy group override on a legacy deployment", with(none), with(grok(4, GrokCompactLegacyCompleted))},
		{"switch a group", with(none), with(grok(4, GrokCompactAsUpstream))},
		{"write legacy back", with(grok(4, GrokCompactAsUpstream)), with(grok(4, GrokCompactLegacyCompleted))},
		{"delete the override", with(grok(4, GrokCompactAsUpstream)), with(none)},
		{"replace the map", with(grok(4, GrokCompactAsUpstream)), with(func(e *EncryptedStateSettings) {
			e.GroupOverrides = map[int64]EncryptedStateOverride{5: {Classifier: ptr(EncryptedClassifierLegacy)}}
		})},
		{"override another key only", with(grok(4, GrokCompactAsUpstream)), with(func(e *EncryptedStateSettings) {
			e.GroupOverrides[4] = EncryptedStateOverride{Classifier: ptr(EncryptedClassifierLegacy)}
		})},
		{"global back to legacy", with(func(e *EncryptedStateSettings) { e.GrokCompactFailedStatus = GrokCompactAsUpstream }),
			with(none)},
		{"inherited value overridden with legacy", with(func(e *EncryptedStateSettings) { e.GrokCompactFailedStatus = GrokCompactAsUpstream }),
			with(func(e *EncryptedStateSettings) {
				e.GrokCompactFailedStatus = GrokCompactAsUpstream
				grok(9, GrokCompactLegacyCompleted)(e)
			})},
		{"global moves while a group keeps legacy", with(grok(4, GrokCompactLegacyCompleted)), with(func(e *EncryptedStateSettings) {
			e.GrokCompactFailedStatus = GrokCompactAsUpstream
			grok(4, GrokCompactLegacyCompleted)(e)
		})},
		{"compaction back to legacy", with(func(e *EncryptedStateSettings) {
			e.GroupOverrides[3] = EncryptedStateOverride{CompactionOnReject: ptr(CompactionInformThenOmit)}
		}), with(func(e *EncryptedStateSettings) {
			e.GroupOverrides[3] = EncryptedStateOverride{CompactionOnReject: ptr(CompactionLegacyOmit)}
		})},
		{"compaction pinned or lossy with a grant", with(func(e *EncryptedStateSettings) {
			e.GroupOverrides[3] = EncryptedStateOverride{CompactionOnReject: ptr(CompactionInformThenOmit)}
		}), with(func(e *EncryptedStateSettings) {
			e.GroupOverrides[3] = EncryptedStateOverride{CompactionOnReject: ptr(CompactionOmit)}
		})},
		{"compaction global back to legacy", with(func(e *EncryptedStateSettings) { e.CompactionOnReject = CompactionInformThenOmit }),
			with(none)},
		{"current task back to legacy", with(func(e *EncryptedStateSettings) {
			e.GroupOverrides[6] = EncryptedStateOverride{CurrentTaskOnReject: ptr(CurrentTaskMarker)}
		}), with(none)},
		{"current task to marker", with(func(e *EncryptedStateSettings) { e.CurrentTaskOnReject = CurrentTaskFail }),
			with(func(e *EncryptedStateSettings) {
				e.CurrentTaskOnReject = CurrentTaskFail
				e.GroupOverrides[6] = EncryptedStateOverride{CurrentTaskOnReject: ptr(CurrentTaskMarker)}
			})},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			require.NoError(t, c.prev.Validate())
			require.NoError(t, c.next.Validate())
			require.NoError(t, CheckEncryptedStateTransition(c.prev, c.next))
		})
	}
}

// origin_retry=on has no execution in this version. A stored document that
// holds it (globally or in a group override) still loads, and the value runs
// and is bucketed exactly like shadow; only a save rejects it, naming the
// values it can write.
func TestEncryptedStateStoredOriginRetryOn(t *testing.T) {
	s, err := Parse(`{"encrypted_state":{"origin_retry":"on","rollout_percent":20,"group_overrides":{"7":{"origin_retry":"on","rollout_percent":100},"8":{"origin_retry":"off"}}}}`)
	require.NoError(t, err, "a stored on loads; the rest of the document is not lost")
	require.Equal(t, OriginRetryOn, s.EncryptedState.OriginRetry)
	require.Equal(t, OriginRetryOn, *s.EncryptedState.GroupOverrides[7].OriginRetry)
	shadow := s.Clone()
	shadow.EncryptedState.OriginRetry = OriginRetryShadow
	for _, g := range []int64{0, 7, 9} {
		for i := 0; i < 200; i++ {
			session := fmt.Sprintf("session-%d", i)
			v := s.EncryptedStateFor(g, session)
			require.Equal(t, OriginRetryShadow, v.OriginRetry, "group %d runs as shadow", g)
			require.True(t, v.OriginRetryBucket.IsZero(), "group %d records no origin_retry trial", g)
			require.Equal(t, shadow.EncryptedStateFor(g, session).Assignments(), v.Assignments(), "group %d is bucketed like shadow", g)
		}
	}
	require.Equal(t, OriginRetryShadow, s.EncryptedStateFor(7, "").OriginRetry, "full rollout without a session")
	require.Equal(t, OriginRetryOff, s.EncryptedStateFor(8, "s").OriginRetry)

	// Saving it, even unchanged from the live settings, is rejected.
	err = CheckEncryptedStateTransition(s, s)
	require.ErrorContains(t, err, "encrypted_state.origin_retry must be off or shadow: on is not provided by this version")
	require.ErrorContains(t, err, "encrypted_state.group_overrides[7].origin_retry must be off or shadow: on is not provided by this version")
	var verr *ValidationError
	require.ErrorAs(t, err, &verr)
	require.Len(t, verr.Problems, 2)
	next := Defaults()
	next.EncryptedState.GroupOverrides[3] = EncryptedStateOverride{OriginRetry: ptr(OriginRetryOn)}
	require.ErrorContains(t, CheckEncryptedStateTransition(Defaults(), next), "encrypted_state.group_overrides[3].origin_retry must be off or shadow")

	// Replacing it with off or shadow saves.
	fixed := s.Clone()
	fixed.EncryptedState.OriginRetry = OriginRetryShadow
	o := fixed.EncryptedState.GroupOverrides[7]
	o.OriginRetry = ptr(OriginRetryOff)
	fixed.EncryptedState.GroupOverrides[7] = o
	require.NoError(t, CheckEncryptedStateTransition(s, fixed))
}

func TestGeminiSignatureSettingsInheritGlobalPolicy(t *testing.T) {
	s, err := Parse(`{"encrypted_state":{"gemini_native_missing_signature":"preserve","gemini_bridge_provenance":true,"gemini_bridge_sentinel":"legacy_bridge","group_overrides":{
		"1":{"gemini_bridge_provenance":true,"gemini_bridge_sentinel":"legacy_bridge","gemini_native_missing_signature":"preserve"},
		"2":{"gemini_bridge_provenance":false,"gemini_bridge_sentinel":"off","gemini_native_missing_signature":"sentinel"},
		"3":{"gemini_bridge_sentinel":"legacy_bridge"}
	}}}`)
	require.NoError(t, err)
	on := s.EncryptedStateFor(1, "")
	require.True(t, on.GeminiBridgeProvenance)
	require.True(t, on.GeminiNativePreserveForGroup)
	require.Equal(t, GeminiBridgeSentinelLegacy, on.GeminiBridgeSentinel)
	for _, id := range []int64{0, 3, 4} {
		view := s.EncryptedStateFor(id, "")
		require.True(t, view.GeminiBridgeProvenance)
		require.True(t, view.GeminiNativePreserveForGroup)
		require.Equal(t, GeminiBridgeSentinelLegacy, view.GeminiBridgeSentinel)
	}
	legacy := s.EncryptedStateFor(2, "")
	require.False(t, legacy.GeminiBridgeProvenance)
	require.False(t, legacy.GeminiNativePreserveForGroup)
	require.Equal(t, GeminiBridgeSentinelOff, legacy.GeminiBridgeSentinel)
	clone := s.Clone()
	*clone.EncryptedState.GroupOverrides[1].GeminiBridgeProvenance = false
	require.True(t, s.EncryptedStateFor(1, "").GeminiBridgeProvenance)
}
