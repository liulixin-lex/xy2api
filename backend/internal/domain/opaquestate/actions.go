package opaquestate

// ActionCode names an action actually executed (or refused) on a request.
// Whether an action is lossy and which behavior a terminal action belongs to
// are fixed here, so callers cannot record them inconsistently.
type ActionCode struct {
	_ tag[ActionCode]
	enum
}

var (
	// OpenAI / Codex reasoning and compaction.
	ActionReasoningOmit                = ActionCode{enum: enum{"reasoning_omit"}}                // remove ciphertext, keep id and summary
	ActionCompactionOmit               = ActionCode{enum: enum{"compaction_omit"}}               // checkpoint removed without notice (grant-authorized group or legacy path)
	ActionCompactionOmitInformed       = ActionCode{enum: enum{"compaction_omit_informed"}}      // checkpoint removed after the user was informed
	ActionCompactionRefused            = ActionCode{enum: enum{"compaction_refused"}}            // checkpoint rejection returned as an error (fail group)
	ActionCompactionNotice             = ActionCode{enum: enum{"compaction_notice"}}             // the one-time notice error
	ActionCompactionNoticeStateError   = ActionCode{enum: enum{"compaction_notice_state_error"}} // notice state read or write failed
	ActionCompactAddedOnlySupplemented = ActionCode{enum: enum{"compact_added_only_supplemented"}}
	ActionCompactSupplementRefused     = ActionCode{enum: enum{"compact_supplement_refused"}}
	ActionReasoningPlaceholder         = ActionCode{enum: enum{"reasoning_placeholder"}} // single-space reasoning_content placeholder

	// Collaboration (M3) slots.
	ActionM3Marker            = ActionCode{enum: enum{"m3_marker"}}
	ActionM3MarkerCurrentTask = ActionCode{enum: enum{"m3_marker_current_task"}}
	ActionCurrentTaskRefused  = ActionCode{enum: enum{"current_task_refused"}} // sub-agent dedicated termination (V3)
	ActionOpaqueRefused       = ActionCode{enum: enum{"opaque_refused"}}       // irreplaceable content refused; with Family

	// Claude thinking.
	ActionClaudeRetryText        = ActionCode{enum: enum{"claude_retry_text"}}      // first-level rectifier (thinking to text)
	ActionClaudeLateRetryText    = ActionCode{enum: enum{"claude_late_retry_text"}} // the same, entered by a late rejection
	ActionClaudeDropSuffix       = ActionCode{enum: enum{"claude_drop_suffix"}}
	ActionClaudeDropBlock        = ActionCode{enum: enum{"claude_drop_block"}}
	ActionClaudeToText           = ActionCode{enum: enum{"claude_to_text"}}
	ActionClaudeToolText         = ActionCode{enum: enum{"claude_tool_text"}} // second-level rectifier (tool blocks to text)
	ActionClaudeThinkingDisabled = ActionCode{enum: enum{"claude_thinking_disabled"}}

	// Gemini thought signatures.
	ActionGeminiSentinelBridge         = ActionCode{enum: enum{"gemini_sentinel_bridge"}}
	ActionGeminiSentinelMigration      = ActionCode{enum: enum{"gemini_sentinel_migration"}}
	ActionGeminiSentinelNativeUnknown  = ActionCode{enum: enum{"gemini_sentinel_native_unknown"}}
	ActionGeminiUnknownBlockText       = ActionCode{enum: enum{"gemini_unknown_block_text"}}
	ActionGeminiCorruptedRefused       = ActionCode{enum: enum{"gemini_corrupted_refused"}}
	ActionGeminiMissingSignatureNative = ActionCode{enum: enum{"gemini_missing_signature_native"}}
	ActionGeminiMissingSignatureBridge = ActionCode{enum: enum{"gemini_missing_signature_bridge"}}

	// Grok compact.
	ActionGrokCompactTruncated   = ActionCode{enum: enum{"grok_compact_truncated"}}
	ActionGrokCompactNonterminal = ActionCode{enum: enum{"grok_compact_nonterminal"}} // legacy: failed or incomplete written as completed
	ActionGrokCompactAsUpstream  = ActionCode{enum: enum{"grok_compact_as_upstream"}} // upstream failure or incompleteness passed through

	// Lossless layers and routing.
	ActionRelayBusyWait          = ActionCode{enum: enum{"relay_busy_wait"}}
	ActionOriginRetry            = ActionCode{enum: enum{"origin_retry"}}
	ActionOriginRetryRejected    = ActionCode{enum: enum{"origin_retry_rejected"}}
	ActionCandidateRetry         = ActionCode{enum: enum{"candidate_retry"}}
	ActionCandidateRetryRejected = ActionCode{enum: enum{"candidate_retry_rejected"}}
	ActionCollabLosslessSend     = ActionCode{enum: enum{"collab_lossless_send"}}
	ActionCollabLosslessFirst    = ActionCode{enum: enum{"collab_lossless_first"}} // existing implementation only
	ActionCollabRecordRouted     = ActionCode{enum: enum{"collab_record_routed"}}
	ActionCapacityExitOriginBusy = ActionCode{enum: enum{"capacity_exit_origin_busy"}}

	// Stop line and grants.
	ActionBudgetLocked   = ActionCode{enum: enum{"budget_locked"}}
	ActionLossyGrantUsed = ActionCode{enum: enum{"lossy_grant_used"}}
)

var actionCodes = newRegistry(
	ActionReasoningOmit, ActionCompactionOmit, ActionCompactionOmitInformed, ActionCompactionRefused,
	ActionCompactionNotice, ActionCompactionNoticeStateError, ActionCompactAddedOnlySupplemented,
	ActionCompactSupplementRefused, ActionReasoningPlaceholder,
	ActionM3Marker, ActionM3MarkerCurrentTask, ActionCurrentTaskRefused, ActionOpaqueRefused,
	ActionClaudeRetryText, ActionClaudeLateRetryText, ActionClaudeDropSuffix, ActionClaudeDropBlock,
	ActionClaudeToText, ActionClaudeToolText, ActionClaudeThinkingDisabled,
	ActionGeminiSentinelBridge, ActionGeminiSentinelMigration, ActionGeminiSentinelNativeUnknown,
	ActionGeminiUnknownBlockText, ActionGeminiCorruptedRefused, ActionGeminiMissingSignatureNative,
	ActionGeminiMissingSignatureBridge,
	ActionGrokCompactTruncated, ActionGrokCompactNonterminal, ActionGrokCompactAsUpstream,
	ActionRelayBusyWait, ActionOriginRetry, ActionOriginRetryRejected, ActionCandidateRetry,
	ActionCandidateRetryRejected, ActionCollabLosslessSend, ActionCollabLosslessFirst,
	ActionCollabRecordRouted, ActionCapacityExitOriginBusy,
	ActionBudgetLocked, ActionLossyGrantUsed,
)

func ActionCodes() []ActionCode                   { return actionCodes.list() }
func ParseActionCode(s string) (ActionCode, bool) { return actionCodes.parse(s) }

// Lossy reports whether the action loses content the model would otherwise
// see (it counts in the lossy budget).
func (a ActionCode) Lossy() bool {
	switch a {
	case ActionReasoningOmit, ActionCompactionOmit, ActionCompactionOmitInformed, ActionReasoningPlaceholder,
		ActionM3Marker, ActionM3MarkerCurrentTask,
		ActionClaudeRetryText, ActionClaudeLateRetryText, ActionClaudeDropSuffix, ActionClaudeDropBlock,
		ActionClaudeToText, ActionClaudeToolText, ActionClaudeThinkingDisabled,
		ActionGeminiSentinelBridge, ActionGeminiSentinelMigration, ActionGeminiSentinelNativeUnknown,
		ActionGeminiUnknownBlockText,
		ActionGrokCompactTruncated, ActionGrokCompactNonterminal:
		return true
	}
	return false
}

// Terminal reports whether the action is itself a visible terminal error the
// gateway chose (refusals and notices). Such terminals count against the
// trial stop line of their Behavior.
func (a ActionCode) Terminal() bool {
	switch a {
	case ActionCompactionNotice, ActionCompactionRefused, ActionCurrentTaskRefused, ActionOpaqueRefused,
		ActionGeminiCorruptedRefused, ActionGeminiMissingSignatureNative, ActionGeminiMissingSignatureBridge,
		ActionGrokCompactAsUpstream:
		return true
	}
	return false
}

// Behavior returns the protective behavior an action is attributed to, or the
// zero value. opaque_refused depends on context (root-thread current task or
// content that already failed before); callers set Final.Behavior for it.
func (a ActionCode) Behavior() Behavior {
	switch a {
	case ActionCompactionNotice, ActionCompactionRefused:
		return BehaviorCheckpointProtection
	case ActionCurrentTaskRefused:
		return BehaviorCurrentTaskProtection
	case ActionGeminiMissingSignatureNative:
		return BehaviorGeminiNativeMissingSignature
	case ActionGeminiMissingSignatureBridge:
		return BehaviorGeminiBridgeMissingSignature
	case ActionGeminiCorruptedRefused:
		return BehaviorGeminiCorruptedSignature
	case ActionGrokCompactAsUpstream:
		return BehaviorGrokCompactTerminal
	case ActionClaudeLateRetryText:
		return BehaviorClaudeLateSignature
	}
	return Behavior{}
}

// AllowsReason reports whether r may refine a. The zero reason is always allowed.
func (a ActionCode) AllowsReason(r ActionReason) bool {
	if r.IsZero() {
		return true
	}
	switch a {
	case ActionCompactionNotice:
		return r == ReasonFirst || r == ReasonStateUnreadable || r == ReasonStreamPending || r == ReasonOmitNotAdmissible
	case ActionGrokCompactAsUpstream, ActionGrokCompactNonterminal:
		return r == ReasonUpstreamFailed || r == ReasonUpstreamIncomplete || r == ReasonMissingStatus || r == ReasonNoArtifact
	case ActionCompactSupplementRefused:
		return r == ReasonMultipleCandidates || r == ReasonNoCiphertext
	case ActionBudgetLocked:
		return r == ReasonBehaviorLimit || r == ReasonGroupShare || r == ReasonChildTerminal
	}
	return false
}
