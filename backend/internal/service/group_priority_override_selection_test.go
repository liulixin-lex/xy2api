package service

import (
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

// 分组优先级覆盖：同一账号在 A 组（groupPriorityTestGroupA）被覆盖为更优先，
// 在 B 组（groupPriorityTestGroupB）以及不带分组时仍按默认优先级排序。
const (
	groupPriorityTestGroupA int64 = 10
	groupPriorityTestGroupB int64 = 20
)

// groupPriorityTestAccounts 返回：
//   - 1：默认优先级 1，两组都继承
//   - 2：默认优先级 5，在 A 组覆盖为 0
//   - 3：默认优先级 3，两组都继承
func groupPriorityTestAccounts() []*Account {
	zero := 0
	return []*Account{
		{ID: 1, Priority: 1, AccountGroups: []AccountGroup{{GroupID: groupPriorityTestGroupA}, {GroupID: groupPriorityTestGroupB}}},
		{ID: 2, Priority: 5, AccountGroups: []AccountGroup{{GroupID: groupPriorityTestGroupA, PriorityOverride: &zero}, {GroupID: groupPriorityTestGroupB}}},
		{ID: 3, Priority: 3, AccountGroups: []AccountGroup{{GroupID: groupPriorityTestGroupA}, {GroupID: groupPriorityTestGroupB}}},
	}
}

func groupPriorityAccountIDs(accounts []*Account) []int64 {
	ids := make([]int64, 0, len(accounts))
	for _, a := range accounts {
		ids = append(ids, a.ID)
	}
	return ids
}

func requireGroupPriorityDefaultsUntouched(t *testing.T, accounts []*Account) {
	t.Helper()
	want := map[int64]int{1: 1, 2: 5, 3: 3}
	for _, a := range accounts {
		require.Equal(t, want[a.ID], a.Priority, "Account.Priority must never receive a group value")
	}
}

func TestGatewaySortHelpersUseGroupPriority(t *testing.T) {
	for _, tc := range []struct {
		name    string
		groupID int64
		want    []int64
	}{
		{name: "overridden group", groupID: groupPriorityTestGroupA, want: []int64{2, 1, 3}},
		{name: "other group keeps default", groupID: groupPriorityTestGroupB, want: []int64{1, 3, 2}},
		{name: "no group keeps default", groupID: 0, want: []int64{1, 3, 2}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			accounts := groupPriorityTestAccounts()
			sortAccountsByPriorityAndLastUsed(accounts, false, tc.groupID)
			require.Equal(t, tc.want, groupPriorityAccountIDs(accounts))
			requireGroupPriorityDefaultsUntouched(t, accounts)

			accounts = groupPriorityTestAccounts()
			sortAccountsByPriorityOnly(accounts, false, tc.groupID)
			require.Equal(t, tc.want, groupPriorityAccountIDs(accounts))

			svc := &GatewayService{}
			for _, mode := range []string{"random", "last_used"} {
				accounts = groupPriorityTestAccounts()
				svc.sortCandidatesForFallback(accounts, false, mode, tc.groupID)
				require.Equal(t, tc.want, groupPriorityAccountIDs(accounts), mode)
				requireGroupPriorityDefaultsUntouched(t, accounts)
			}
		})
	}
}

func TestGatewayFilterByMinPriorityUsesGroupPriority(t *testing.T) {
	accounts := groupPriorityTestAccounts()
	items := make([]accountWithLoad, 0, len(accounts))
	for _, a := range accounts {
		items = append(items, accountWithLoad{account: a, loadInfo: &AccountLoadInfo{AccountID: a.ID}})
	}
	got := filterByMinPriority(items, groupPriorityTestGroupA)
	require.Len(t, got, 1)
	require.Equal(t, int64(2), got[0].account.ID)

	for _, groupID := range []int64{groupPriorityTestGroupB, 0} {
		got = filterByMinPriority(items, groupID)
		require.Len(t, got, 1)
		require.Equal(t, int64(1), got[0].account.ID)
	}
	requireGroupPriorityDefaultsUntouched(t, accounts)
}

func TestGatewaySameSortGroupUsesGroupPriority(t *testing.T) {
	one := 1
	now := time.Now()
	a := &Account{ID: 1, Priority: 1, LastUsedAt: &now, AccountGroups: []AccountGroup{{GroupID: groupPriorityTestGroupA}}}
	b := &Account{ID: 2, Priority: 7, LastUsedAt: &now, AccountGroups: []AccountGroup{{GroupID: groupPriorityTestGroupA, PriorityOverride: &one}}}
	require.True(t, sameAccountGroup(a, b, groupPriorityTestGroupA))
	require.False(t, sameAccountGroup(a, b, groupPriorityTestGroupB))
	require.False(t, sameAccountGroup(a, b, 0))

	load := &AccountLoadInfo{LoadRate: 10}
	la, lb := accountWithLoad{account: a, loadInfo: load}, accountWithLoad{account: b, loadInfo: load}
	require.True(t, sameAccountWithLoadGroup(la, lb, groupPriorityTestGroupA))
	require.False(t, sameAccountWithLoadGroup(la, lb, groupPriorityTestGroupB))

	// shuffleWithinPriority 的分段同样按分组有效值：A 组里 1、2 同段，只能互换，3 始终在最后。
	for i := 0; i < 20; i++ {
		accounts := []*Account{a, b, {ID: 3, Priority: 2}}
		shuffleWithinPriority(accounts, groupPriorityTestGroupA)
		require.Equal(t, int64(3), accounts[2].ID)
		require.ElementsMatch(t, []int64{1, 2}, []int64{accounts[0].ID, accounts[1].ID})
	}
	require.Equal(t, 7, b.Priority)
}

func TestAnthropicLatencyPartitionSegmentsByGroupPriority(t *testing.T) {
	old := *resilience.Current()
	t.Cleanup(func() { resilience.Publish(old) })
	resilience.Publish(resilience.Defaults())
	svc := &GatewayService{}
	now := time.Now()
	one := 1
	held := &Account{ID: 1, Priority: 1, Type: AccountTypeAPIKey, AccountGroups: []AccountGroup{{GroupID: groupPriorityTestGroupA}}}
	overridden := &Account{ID: 2, Priority: 5, Type: AccountTypeAPIKey, AccountGroups: []AccountGroup{{GroupID: groupPriorityTestGroupA, PriorityOverride: &one}}}
	tail := &Account{ID: 3, Priority: 2, Type: AccountTypeAPIKey, AccountGroups: []AccountGroup{{GroupID: groupPriorityTestGroupA}}}
	for i := 0; i < 6; i++ {
		svc.recordAnthropicAccountLatencySample(held, "model", 11*time.Second, now)
	}
	require.True(t, svc.anthropicLatencyHoldSnapshot(held, "model", now).Held)

	// A 组排序后的顺序：1(1) 2(覆盖为 1) 3(2)。分段键与排序键一致时 1、2 同段，延迟保持的 1 后移。
	accounts := []*Account{held, overridden, tail}
	got := svc.partitionAnthropicLatencyHeldAccounts(accounts, "model", groupPriorityTestGroupA)
	require.Equal(t, []int64{2, 1, 3}, groupPriorityAccountIDs(got))
	items := []accountWithLoad{{account: held}, {account: overridden}, {account: tail}}
	gotLoad := svc.partitionAnthropicLatencyHeldLoad(items, "model", groupPriorityTestGroupA)
	require.Equal(t, []int64{2, 1, 3}, []int64{gotLoad[0].account.ID, gotLoad[1].account.ID, gotLoad[2].account.ID})

	// 不带分组时 1 与 2 默认优先级不同，各自成段，顺序不变。
	got = svc.partitionAnthropicLatencyHeldAccounts([]*Account{held, overridden, tail}, "model", 0)
	require.Equal(t, []int64{1, 2, 3}, groupPriorityAccountIDs(got))
	require.Equal(t, 5, overridden.Priority)
}

func TestGeminiBetterAccountUsesGroupPriority(t *testing.T) {
	svc := &GeminiMessagesCompatService{}
	zero := 0
	now := time.Now()
	current := &Account{ID: 1, Priority: 1, LastUsedAt: &now, AccountGroups: []AccountGroup{{GroupID: groupPriorityTestGroupA}, {GroupID: groupPriorityTestGroupB}}}
	candidate := &Account{ID: 2, Priority: 5, LastUsedAt: &now, AccountGroups: []AccountGroup{{GroupID: groupPriorityTestGroupA, PriorityOverride: &zero}, {GroupID: groupPriorityTestGroupB}}}

	require.True(t, svc.isBetterGeminiAccount(candidate, current, groupPriorityTestGroupA))
	require.False(t, svc.isBetterGeminiAccount(current, candidate, groupPriorityTestGroupA))
	require.False(t, svc.isBetterGeminiAccount(candidate, current, groupPriorityTestGroupB))
	// 强制平台回落（不限分组）传 0：按默认优先级比较。
	require.False(t, svc.isBetterGeminiAccount(candidate, current, 0))
	require.True(t, svc.isBetterGeminiAccount(current, candidate, 0))
	require.Equal(t, 5, candidate.Priority)
}

func TestPickLastResortUsesGroupPriority(t *testing.T) {
	build := func() []lastResortCandidate {
		accounts := groupPriorityTestAccounts()
		cands := make([]lastResortCandidate, 0, len(accounts))
		for _, a := range accounts {
			cands = append(cands, lastResortCandidate{account: a})
		}
		return cands
	}
	ids := func(cands []lastResortCandidate) []int64 {
		out := make([]int64, 0, len(cands))
		for _, c := range cands {
			out = append(out, c.account.ID)
		}
		return out
	}
	require.Equal(t, []int64{2, 1, 3}, ids(pickLastResort(build(), groupPriorityTestGroupA)))
	require.Equal(t, []int64{1, 3, 2}, ids(pickLastResort(build(), groupPriorityTestGroupB)))

	// 会话未回避的账号仍排在前面，分组优先级只在同一档内生效。
	cands := build()
	cands[1].avoided = true // 账号 2
	picked := pickLastResort(cands, groupPriorityTestGroupA)
	require.Equal(t, []int64{1, 3, 2}, ids(picked))
	for _, c := range picked {
		require.Equal(t, map[int64]int{1: 1, 2: 5, 3: 3}[c.account.ID], c.account.Priority)
	}
}
