//go:build unit

package opaquestate

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
)

func roundTrip[T enumValue](t *testing.T, values []T, parse func(string) (T, bool)) {
	t.Helper()
	require.NotEmpty(t, values)
	seen := map[string]bool{}
	for _, v := range values {
		name := v.String()
		require.NotEmpty(t, name)
		require.False(t, seen[name], "duplicate %s", name)
		seen[name] = true
		got, ok := parse(name)
		require.True(t, ok, name)
		require.Equal(t, v, got)
	}
	_, ok := parse("not-a-declared-value")
	require.False(t, ok)
	_, ok = parse("")
	require.False(t, ok)
}

func TestOpaqueStateEnumsRoundTrip(t *testing.T) {
	roundTrip(t, Categories(), ParseCategory)
	roundTrip(t, ProtectedSlots(), ParseProtectedSlot)
	roundTrip(t, RecordStates(), ParseRecordState)
	roundTrip(t, SentStates(), ParseSentState)
	roundTrip(t, StreamStatuses(), ParseStreamStatus)
	roundTrip(t, DispatchOutcomes(), ParseDispatchOutcome)
	roundTrip(t, Deliveries(), ParseDelivery)
	roundTrip(t, Carriers(), ParseCarrier)
	roundTrip(t, Kinds(), ParseKind)
	roundTrip(t, Families(), ParseFamily)
	roundTrip(t, Forms(), ParseForm)
	roundTrip(t, LocatorSources(), ParseLocatorSource)
	roundTrip(t, Positions(), ParsePosition)
	roundTrip(t, Permissions(), ParsePermission)
	roundTrip(t, Attributions(), ParseAttribution)
	roundTrip(t, ClientRetries(), ParseClientRetry)
	roundTrip(t, ActionScopes(), ParseActionScope)
	roundTrip(t, NoticeCarriers(), ParseNoticeCarrier)
	roundTrip(t, ActionReasons(), ParseActionReason)
	roundTrip(t, GrantPhases(), ParseGrantPhase)
	roundTrip(t, PreSteps(), ParsePreStep)
	roundTrip(t, PlaceholderKinds(), ParsePlaceholderKind)
	roundTrip(t, ShadowPolicies(), ParseShadowPolicy)
	roundTrip(t, Woulds(), ParseWould)
	roundTrip(t, FinalOutcomes(), ParseFinalOutcome)
	roundTrip(t, Behaviors(), ParseBehavior)
	roundTrip(t, SessionSources(), ParseSessionSource)
	roundTrip(t, Buckets(), ParseBucket)
	roundTrip(t, LateStages(), ParseLateStage)
	roundTrip(t, LateSkips(), ParseLateSkip)
	roundTrip(t, OriginProofs(), ParseOriginProof)
	roundTrip(t, PlaintextClasses(), ParsePlaintextClass)
	roundTrip(t, PlaintextSkips(), ParsePlaintextSkip)
	roundTrip(t, ContinuationFailures(), ParseContinuationFailure)
	roundTrip(t, ConvActions(), ParseConvAction)
	roundTrip(t, ActionCodes(), ParseActionCode)
	roundTrip(t, TemplateIDs(), ParseTemplateID)
	roundTrip(t, TextReasons(), ParseTextReason)
	roundTrip(t, DigestDomains(), ParseDigestDomain)
	roundTrip(t, DigestScopes(), ParseDigestScope)
	roundTrip(t, ConvFields(), ParseConvField)
	roundTrip(t, Experiments(), ParseExperiment)

	require.LessOrEqual(t, len(Categories()), maxCountKeys)
	require.LessOrEqual(t, len(PreSteps()), maxCountKeys)
	require.LessOrEqual(t, len(PlaceholderKinds()), maxCountKeys)
	require.LessOrEqual(t, len(Keywords()), 16)
}

func TestOpaqueStateZeroValuesWriteNull(t *testing.T) {
	out, err := json.Marshal(struct {
		Kind   Kind         `json:"kind"`
		Status StreamStatus `json:"stream_status"`
		Seq    SeqRef       `json:"seq"`
		ID     ActionID     `json:"id"`
		Digest Digest       `json:"digest"`
		Short  ShortDigest  `json:"cv8"`
		Omit   Family       `json:"family,omitzero"`
	}{})
	require.NoError(t, err)
	require.JSONEq(t, `{"kind":null,"stream_status":null,"seq":null,"id":null,"digest":null,"cv8":null}`, string(out))
}

// The documented action codes, shadow counters and event names are the shared
// interface; a rename here breaks every consumer and stored query.
func TestOpaqueStateDocumentedNamesAreDeclared(t *testing.T) {
	for _, name := range []string{
		"reasoning_omit", "compaction_omit", "compaction_refused", "m3_marker", "m3_marker_current_task",
		"current_task_refused", "claude_drop_suffix", "claude_drop_block", "claude_to_text", "claude_tool_text",
		"claude_thinking_disabled", "gemini_sentinel_bridge", "gemini_sentinel_migration",
		"gemini_unknown_block_text", "grok_compact_truncated", "reasoning_placeholder", "relay_busy_wait",
		"compact_added_only_supplemented", "compact_supplement_refused", "claude_late_retry_text",
		"origin_retry", "origin_retry_rejected", "collab_lossless_first", "collab_record_routed",
		"opaque_refused", "gemini_corrupted_refused", "gemini_sentinel_native_unknown",
		"grok_compact_nonterminal", "capacity_exit_origin_busy", "candidate_retry",
		"candidate_retry_rejected", "collab_lossless_send", "compaction_notice", "compaction_omit_informed",
		"compaction_notice_state_error", "budget_locked", "lossy_grant_used", "claude_retry_text",
		"gemini_missing_signature_native", "gemini_missing_signature_bridge",
	} {
		_, ok := ParseActionCode(name)
		require.True(t, ok, name)
	}
	counters := map[string]bool{}
	for _, w := range Woulds() {
		counters[w.Counter()] = true
	}
	for _, name := range []string{"would_refuse_checkpoint", "would_refuse_current_task",
		"would_fail_missing_signature_native", "would_fail_grok_compact", "would_fail_m3_strict",
		"would_fail_classifier", "would_exceed_limit_then_succeed", "would_not_trigger"} {
		require.True(t, counters[name], name)
	}
	require.Equal(t, "", Would{}.Counter())
	require.Contains(t, EventNames(), "opaque_state.entry_count")
	require.Len(t, EventNames(), 11)
}

func TestOpaqueStateActionTables(t *testing.T) {
	for _, a := range ActionCodes() {
		if a.Terminal() {
			require.False(t, a.Lossy(), "%s: a refusal or notice does not remove content", a)
			if a != ActionOpaqueRefused {
				require.False(t, a.Behavior().IsZero(), "%s has no behavior", a)
			}
		}
	}
	require.True(t, ActionCompactionOmitInformed.Lossy())
	require.True(t, ActionClaudeLateRetryText.Lossy())
	require.False(t, ActionClaudeLateRetryText.Terminal())
	require.Equal(t, BehaviorClaudeLateSignature, ActionClaudeLateRetryText.Behavior())
	require.Equal(t, BehaviorCheckpointProtection, ActionCompactionNotice.Behavior())
	require.True(t, BehaviorCurrentTaskProtection.ChildTerminal())
	require.False(t, BehaviorCheckpointProtection.ChildTerminal())
	require.True(t, ActionCompactionNotice.AllowsReason(ReasonFirst))
	require.False(t, ActionCompactionNotice.AllowsReason(ReasonUpstreamFailed))
	require.True(t, ActionReasoningOmit.AllowsReason(ActionReason{}))
	require.False(t, ActionReasoningOmit.AllowsReason(ReasonFirst))
	require.True(t, PreNegativeHit.Lossy())
	require.False(t, PreStoreFalseNormalize.Lossy())
	require.False(t, PreNegativeHitProtectedSkip.Lossy())
	require.True(t, LocatorNamedID.Learnable())
	require.False(t, LocatorNamedIndex.Learnable(), "a named index proves a position, not the item")
	require.False(t, LocatorSoleCandidate.Learnable())
	require.False(t, LocatorUnmatchedName.Learnable())
	require.True(t, SessionHeader.Trusted())
	require.False(t, SessionContentSeed.Trusted())
	require.Equal(t, PlatformOther, ParsePlatform("kimi"))
	require.Equal(t, PlatformGemini, ParsePlatform("gemini"))
	require.True(t, ParsePlatform("").IsZero())
}

func TestOpaqueStateCountsSaturateAndMarshal(t *testing.T) {
	var c CategoryCounts
	c.Add(CategoryReasoning, 3)
	c.Add(CategoryReasoning, -1)
	c.Add(Category{}, 5)
	c.Add(CategoryGeminiSignature, MaxCount+10)
	require.Equal(t, 3, c.Get(CategoryReasoning))
	require.Equal(t, MaxCount, c.Get(CategoryGeminiSignature))
	require.True(t, c.Saturated())
	out, err := json.Marshal(c)
	require.NoError(t, err)
	require.JSONEq(t, `{"reasoning":3,"gemini_signature":65535}`, string(out))

	copied := c
	copied.Add(CategoryReasoning, 1)
	require.Equal(t, 3, c.Get(CategoryReasoning), "counts are plain values")

	var merged PreCounts
	merged.Add(PreNegativeHit, 1)
	var other PreCounts
	other.Add(PreNegativeHit, 2)
	other.Add(PreM3Derive, 1)
	merged.Merge(other)
	require.Equal(t, 3, merged.Get(PreNegativeHit))
	require.Equal(t, 4, merged.Total())

	census, err := json.Marshal(Census{})
	require.NoError(t, err)
	require.JSONEq(t, `{"protected":{}}`, string(census))
}
