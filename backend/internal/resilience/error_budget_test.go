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
	require.Equal(t, []BudgetExpansion{{GroupID: 7, Behavior: opaquestate.BehaviorCheckpointProtection}}, ErrorBudgetExpansions(prev, next))
}

func TestErrorBudgetExpandsOnlyNewProtection(t *testing.T) {
	defaults := Defaults().EncryptedState
	for _, test := range []struct {
		name   string
		change func(*EncryptedStateSettings)
	}{
		{"checkpoint", func(e *EncryptedStateSettings) { e.CompactionOnReject = CompactionInformThenOmit }},
		{"current task", func(e *EncryptedStateSettings) { e.CurrentTaskOnReject = CurrentTaskFail }},
		{"native signature", func(e *EncryptedStateSettings) { e.GeminiNativeMissingSignature = GeminiNativePreserve }},
		{"grok", func(e *EncryptedStateSettings) { e.GrokCompactFailedStatus = GrokCompactAsUpstream }},
	} {
		t.Run(test.name, func(t *testing.T) {
			trial := defaults.clone()
			test.change(&trial)
			require.NotEmpty(t, ErrorBudgetExpansions(defaults, trial))
			require.Empty(t, ErrorBudgetExpansions(trial, defaults))
			require.Empty(t, ErrorBudgetExpansions(trial, trial))
		})
	}
}
