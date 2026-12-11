//go:build unit

package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestResilienceExplainShowsGroupPriority(t *testing.T) {
	r, _, accounts, _ := newFallbackFixture(t)
	ctx := context.Background()
	zero := 0
	plain := softAccount(1)
	plain.Priority = 1
	plain.AccountGroups = []AccountGroup{{GroupID: 10}}
	overridden := softAccount(3)
	overridden.Priority = 5
	overridden.AccountGroups = []AccountGroup{{GroupID: 10, PriorityOverride: &zero}, {GroupID: 20}}
	accounts.byGroup[10] = []Account{plain, overridden}

	out, err := r.Explain(ctx, 10, "", "")
	require.NoError(t, err)
	require.Len(t, out.Accounts, 2)
	require.Equal(t, int64(3), out.Accounts[0].AccountID, "accounts are ordered by the group's effective priority")
	require.Equal(t, 0, out.Accounts[0].Priority)
	require.Equal(t, 1, out.Accounts[1].Priority)
	require.NotNil(t, out.LastResort)
	require.Equal(t, int64(3), out.LastResort.AccountID, "last resort follows the group's effective priority")
	require.Equal(t, 5, accounts.byGroup[10][1].Priority, "shared account list is never mutated")

	// 没有覆盖值时与原行为一致。
	overridden.AccountGroups = []AccountGroup{{GroupID: 10}}
	accounts.byGroup[10] = []Account{plain, overridden}
	out, err = r.Explain(ctx, 10, "", "")
	require.NoError(t, err)
	require.Equal(t, int64(1), out.Accounts[0].AccountID)
	require.Equal(t, 5, out.Accounts[1].Priority)
	require.Equal(t, int64(1), out.LastResort.AccountID)
}

func TestBatchImagePublicService_SelectAccountUsesOwnerGroupPriority(t *testing.T) {
	const groupID int64 = 7
	zero := 0
	for _, tt := range []struct {
		name   string
		owner  BatchImageOwner
		wantID int64
	}{
		{name: "owner group override wins", owner: BatchImageOwner{UserID: 11, APIKeyID: 22, GroupID: func() *int64 { id := groupID; return &id }()}, wantID: 202},
		{name: "other group keeps default", owner: BatchImageOwner{UserID: 11, APIKeyID: 22, GroupID: func() *int64 { id := int64(8); return &id }()}, wantID: 101},
		{name: "no group keeps default", owner: testBatchImageOwner(), wantID: 101},
	} {
		t.Run(tt.name, func(t *testing.T) {
			svc, _, _, _, _ := newTestBatchImagePublicService(true)
			first := testBatchImageAccount(202, AccountTypeAPIKey)
			first.AccountGroups = []AccountGroup{{GroupID: groupID, PriorityOverride: &zero}, {GroupID: 8}}
			second := testBatchImageAccount(101, AccountTypeAPIKey)
			second.AccountGroups = []AccountGroup{{GroupID: groupID}, {GroupID: 8}}
			svc.AccountRepo = &publicBatchImageAccountRepo{accounts: []Account{first, second}}

			_, account, err := svc.selectProviderAndAccount(context.Background(), tt.owner, BatchImageProviderGeminiAPI, "gemini-2.5-flash-image")
			require.NoError(t, err)
			require.NotNil(t, account)
			require.Equal(t, tt.wantID, account.ID)
			require.Equal(t, int(account.ID), account.Priority, "Account.Priority keeps the default value")
		})
	}
}

func TestGatewayLegacySelectionUsesGroupPriority(t *testing.T) {
	ctx := context.Background()
	zero := 0
	newSvc := func() (*GatewayService, *mockAccountRepoForPlatform) {
		repo := &mockAccountRepoForPlatform{
			accounts: []Account{
				{ID: 1, Platform: PlatformAnthropic, Priority: 1, Status: StatusActive, Schedulable: true, AccountGroups: []AccountGroup{{GroupID: 10}, {GroupID: 20}}},
				{ID: 2, Platform: PlatformAnthropic, Priority: 5, Status: StatusActive, Schedulable: true, AccountGroups: []AccountGroup{{GroupID: 10, PriorityOverride: &zero}, {GroupID: 20}}},
			},
			accountsByID: map[int64]*Account{},
		}
		for i := range repo.accounts {
			repo.accountsByID[repo.accounts[i].ID] = &repo.accounts[i]
		}
		return &GatewayService{accountRepo: repo, cache: &mockGatewayCacheForPlatform{}, cfg: testConfig()}, repo
	}
	groupA, groupB := int64(10), int64(20)
	for _, tc := range []struct {
		name    string
		groupID *int64
		wantID  int64
	}{
		{name: "overridden group", groupID: &groupA, wantID: 2},
		{name: "other group keeps default", groupID: &groupB, wantID: 1},
		{name: "no group keeps default", groupID: nil, wantID: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, repo := newSvc()
			ctx := ctx
			if tc.groupID != nil {
				ctx = svc.withGroupContext(ctx, &Group{ID: *tc.groupID, Platform: PlatformAnthropic, Status: StatusActive, Hydrated: true})
			}
			acc, err := svc.selectAccountForModelWithPlatform(ctx, tc.groupID, "", "claude-3-5-sonnet-20241022", nil, PlatformAnthropic)
			require.NoError(t, err)
			require.Equal(t, tc.wantID, acc.ID)

			acc, err = svc.selectAccountWithMixedScheduling(ctx, tc.groupID, "", "claude-3-5-sonnet-20241022", nil, PlatformAnthropic)
			require.NoError(t, err)
			require.Equal(t, tc.wantID, acc.ID)
			require.Equal(t, 5, repo.accountsByID[2].Priority)
		})
	}
}

func TestSchedAdminDetailShowsGroupEffectivePriority(t *testing.T) {
	s, _, r := schedAdminFixture()
	r.rows[1].Priority = 50
	r.rows[1].GroupIDs = []int64{1, 2}
	r.rows[1].Groups = []*Group{{ID: 1, Name: "group", Platform: PlatformOpenAI}, {ID: 2, Name: "other", Platform: PlatformOpenAI}}
	one := 1
	r.rows[1].AccountGroups = []AccountGroup{{AccountID: 1, GroupID: 1, PriorityOverride: &one}, {AccountID: 1, GroupID: 2}}

	out, err := s.Detail(context.Background(), 1)
	require.NoError(t, err)
	require.Equal(t, 50, out.Account.Priority, "account-level priority stays the default")
	require.Len(t, out.Groups, 2)
	require.Equal(t, int64(1), out.Groups[0].GroupID)
	require.Equal(t, 1, out.Groups[0].Priority, "overridden group shows its override")
	require.Equal(t, int64(2), out.Groups[1].GroupID)
	require.Equal(t, 50, out.Groups[1].Priority, "inheriting group shows the default")
	require.Equal(t, 50, r.rows[1].Priority)
}
