package resilience

import "github.com/liulixin-lex/xy2api/internal/domain/opaquestate"

// BudgetExpansion names a change in exposure, including inherited changes
// after an override is removed. Group zero covers groups without overrides.
type BudgetExpansion struct {
	GroupID  int64
	Behavior opaquestate.Behavior
}

func ErrorBudgetExpansions(prev, next EncryptedStateSettings) []BudgetExpansion {
	groups := map[int64]bool{0: true}
	for id := range prev.GroupOverrides {
		groups[id] = true
	}
	for id := range next.GroupOverrides {
		groups[id] = true
	}
	var changes []BudgetExpansion
	seen := map[BudgetExpansion]bool{}
	add := func(g int64, b opaquestate.Behavior) {
		v := BudgetExpansion{g, b}
		if !seen[v] {
			seen[v] = true
			changes = append(changes, v)
		}
	}
	for g := range groups {
		p, previousRollout := prev.effective(g)
		n, rollout := next.effective(g)
		p, n = budgetProtection(p), budgetProtection(n)
		if (n.CompactionOnReject == CompactionFail && p.CompactionOnReject != CompactionFail) ||
			(n.CompactionOnReject == CompactionInformThenOmit && (p.CompactionOnReject == CompactionLegacyOmit ||
				(p.CompactionOnReject == CompactionInformThenOmit && n.CompactionHoldoutPercent < p.CompactionHoldoutPercent))) {
			add(g, opaquestate.BehaviorCheckpointProtection)
		}
		if n.CurrentTaskOnReject == CurrentTaskFail && (p.CurrentTaskOnReject != CurrentTaskFail || n.CurrentTaskHoldoutPercent < p.CurrentTaskHoldoutPercent) {
			add(g, opaquestate.BehaviorCurrentTaskProtection)
			add(g, opaquestate.BehaviorRootSlotProtection)
		}
		if p.GrokCompactFailedStatus != n.GrokCompactFailedStatus && n.GrokCompactFailedStatus == GrokCompactAsUpstream {
			add(g, opaquestate.BehaviorGrokCompactTerminal)
		}
		if p.GeminiNativeMissingSignature != n.GeminiNativeMissingSignature && n.GeminiNativeMissingSignature == GeminiNativePreserve {
			add(g, opaquestate.BehaviorGeminiNativeMissingSignature)
		}
		if p.GeminiBridgeSentinel != n.GeminiBridgeSentinel && n.GeminiBridgeSentinel == GeminiBridgeSentinelOff {
			add(g, opaquestate.BehaviorGeminiBridgeMissingSignature)
		}
		if n.ClaudeSignatureClock == ClaudeSignatureClockRequestBudget && rollout > 0 && (p.ClaudeSignatureClock != n.ClaudeSignatureClock || rollout > previousRollout) {
			add(g, opaquestate.BehaviorClaudeLateSignature)
		}
	}
	return changes
}

// Without a grant debit, omit runs the notice policy and marker runs fail.
// These two overrides are pinned, so neither uses the legacy holdout.
func budgetProtection(e EncryptedStateSettings) EncryptedStateSettings {
	if e.CompactionOnReject == CompactionOmit {
		e.CompactionOnReject, e.CompactionHoldoutPercent = CompactionInformThenOmit, 0
	}
	if e.CurrentTaskOnReject == CurrentTaskMarker {
		e.CurrentTaskOnReject, e.CurrentTaskHoldoutPercent = CurrentTaskFail, 0
	}
	return e
}
