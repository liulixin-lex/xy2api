//go:build unit

package resilience

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestAuthCooldownRounds(t *testing.T) {
	require.Equal(t, 3, AuthCooldownLimit)
	require.Equal(t, []time.Duration{2 * time.Minute, 2 * time.Minute, 10 * time.Minute, 10 * time.Minute},
		[]time.Duration{AuthCooldownFor(0), AuthCooldownFor(1), AuthCooldownFor(2), AuthCooldownFor(9)})
	for round := 1; round < AuthCooldownLimit; round++ {
		reason := AuthCooldownReason(round, "rejected")
		require.Equal(t, round, AuthCooldownRound(reason))
		require.Equal(t, TierSoft, TempUnschedTier(reason))
	}
	for _, reason := range []string{"", "manual", Reason401Cooldown, Reason401Cooldown + "[round=", Reason401Cooldown + "[round=x]: a", Reason401Cooldown + "[round=0]: a",
		Reason401Cooldown + "[round=3]: a", Reason403Cooldown + " (1/3): a", BalancePauseReason("a")} {
		require.Zero(t, AuthCooldownRound(reason), reason)
	}
}
