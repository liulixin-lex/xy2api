package service

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestAccountPriorityInFallbacks(t *testing.T) {
	override := 3
	zero := 0
	account := &Account{
		Priority: 50,
		AccountGroups: []AccountGroup{
			{GroupID: 1, PriorityOverride: &override},
			{GroupID: 2},
			{GroupID: 4, PriorityOverride: &zero},
		},
	}

	require.Equal(t, 3, account.PriorityIn(1), "override applies in its own group")
	require.Equal(t, 50, account.PriorityIn(2), "nil override inherits account priority")
	require.Equal(t, 0, account.PriorityIn(4), "zero override is honored, not treated as unset")
	require.Equal(t, 50, account.PriorityIn(3), "non-member group falls back to account priority")
	require.Equal(t, 50, account.PriorityIn(0), "no group falls back to account priority")
	require.Equal(t, 50, account.PriorityIn(-1), "invalid group falls back to account priority")
	require.Equal(t, 50, account.Priority, "PriorityIn must not mutate the default priority")

	require.Equal(t, 7, (&Account{Priority: 7}).PriorityIn(1), "account without memberships uses default priority")
	var nilAccount *Account
	require.Equal(t, 0, nilAccount.PriorityIn(1))
}

func TestAccountPriorityInIsolatedFromPinnedIn(t *testing.T) {
	override := 1
	account := &Account{
		Priority: 9,
		AccountGroups: []AccountGroup{
			{GroupID: 10, Pinned: true},
			{GroupID: 11, PriorityOverride: &override},
		},
	}
	require.Equal(t, 9, account.PriorityIn(10))
	require.True(t, account.PinnedIn(10))
	require.Equal(t, 1, account.PriorityIn(11))
	require.False(t, account.PinnedIn(11))
}
