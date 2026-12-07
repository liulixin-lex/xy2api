//go:build unit

package resilience

import (
	"testing"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/require"
)

func TestErrorBudgetExpansionIncludesInheritedRollout(t *testing.T) {
	prev := Defaults().EncryptedState
	next := prev.clone()
	clock := ClaudeSignatureClockRequestBudget
	lo, hi := 5, 50
	prev.GroupOverrides[7] = EncryptedStateOverride{ClaudeSignatureClock: &clock, RolloutPercent: &lo}
	next.GroupOverrides[7] = EncryptedStateOverride{ClaudeSignatureClock: &clock, RolloutPercent: &hi}
	require.Equal(t, []BudgetExpansion{{GroupID: 7, Behavior: opaquestate.BehaviorClaudeLateSignature}}, ErrorBudgetExpansions(prev, next))
	require.Empty(t, ErrorBudgetExpansions(next, prev))
	mode := CompactionInformThenOmit
	holdout := 5
	fixed := 0
	prev.GroupOverrides[7] = EncryptedStateOverride{CompactionOnReject: &mode, CompactionHoldoutPercent: &holdout}
	next.GroupOverrides[7] = EncryptedStateOverride{CompactionOnReject: &mode, CompactionHoldoutPercent: &fixed}
	require.Empty(t, ErrorBudgetExpansions(prev, next), "factory holdout is exempt")
	customHoldout := 1
	next.GroupOverrides[7] = EncryptedStateOverride{CompactionOnReject: &mode, CompactionHoldoutPercent: &customHoldout}
	require.Equal(t, []BudgetExpansion{{GroupID: 7, Behavior: opaquestate.BehaviorCheckpointProtection}}, ErrorBudgetExpansions(prev, next))
}

func TestErrorBudgetExpandsOnlyNewProtection(t *testing.T) {
	defaults := DefaultEncryptedStateSettings()
	for _, test := range []struct {
		name     string
		change   func(*EncryptedStateSettings)
		expanded []BudgetExpansion
	}{
		{"checkpoint", func(e *EncryptedStateSettings) {
			e.GroupOverrides[7] = EncryptedStateOverride{CompactionOnReject: ptr(CompactionFail)}
		}, []BudgetExpansion{{GroupID: 7, Behavior: opaquestate.BehaviorCheckpointProtection}}},
		{"current task", func(e *EncryptedStateSettings) {
			e.CurrentTaskHoldoutPercent = 1
		}, nil},
		{"native signature", func(e *EncryptedStateSettings) { e.GeminiNativeMissingSignature = GeminiNativeSentinel }, nil},
		{"grok", func(e *EncryptedStateSettings) { e.GrokCompactFailedStatus = GrokCompactLegacyCompleted }, nil},
		{"bridge", func(e *EncryptedStateSettings) { e.GeminiBridgeSentinel = GeminiBridgeSentinelOff },
			[]BudgetExpansion{{Behavior: opaquestate.BehaviorGeminiBridgeMissingSignature}}},
	} {
		t.Run(test.name, func(t *testing.T) {
			trial := defaults.clone()
			test.change(&trial)
			require.Equal(t, test.expanded, ErrorBudgetExpansions(defaults, trial))
			require.Empty(t, ErrorBudgetExpansions(trial, defaults))
			require.Empty(t, ErrorBudgetExpansions(trial, trial))
		})
	}
	require.Empty(t, ErrorBudgetExpansions(LegacyEncryptedStateSettings(), defaults))
	require.Equal(t, []BudgetExpansion{{Behavior: opaquestate.BehaviorGeminiBridgeMissingSignature}},
		ErrorBudgetExpansions(LegacyEncryptedStateSettings(), func() EncryptedStateSettings {
			strictBridge := LegacyEncryptedStateSettings()
			strictBridge.GeminiBridgeProvenance = true
			return strictBridge
		}()))
}
