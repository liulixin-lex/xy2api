//go:build unit || integration

package repository

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"

	dbent "github.com/liulixin-lex/xy2api/ent"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

type copiedGroupMember struct {
	override sql.NullInt64
	pinned   bool
}

func loadCopiedGroupMembers(t *testing.T, ctx context.Context, exec sqlExecutor, groupID int64) map[int64]copiedGroupMember {
	t.Helper()
	rows, err := exec.QueryContext(ctx, `SELECT account_id, priority_override, pinned FROM account_groups WHERE group_id=$1`, groupID)
	require.NoError(t, err)
	defer func() { _ = rows.Close() }()
	out := make(map[int64]copiedGroupMember)
	for rows.Next() {
		var id sql.NullInt64
		var member copiedGroupMember
		require.NoError(t, rows.Scan(&id, &member.override, &member.pinned))
		require.True(t, id.Valid, "account_id must never be NULL")
		out[id.Int64] = member
	}
	require.NoError(t, rows.Err())
	return out
}

func requireCopiedOverride(t *testing.T, members map[int64]copiedGroupMember, accountID int64, want *int, msg string) {
	t.Helper()
	member, ok := members[accountID]
	require.True(t, ok, "account %d missing: %s", accountID, msg)
	if want == nil {
		require.False(t, member.override.Valid, "account %d should inherit (NULL): %s", accountID, msg)
		return
	}
	require.True(t, member.override.Valid, "account %d should carry override %d: %s", accountID, *want, msg)
	require.EqualValues(t, *want, member.override.Int64, msg)
}

func overrideValue(v int) *int { return &v }

// runGroupCopyPriorityOverride 覆盖三条分组复制路径上的 priority_override：
// CreateFromSource 原样复制、CopyAccountMembers 多源合并规则与已有行保持不变，
// 以及向只允许 OAuth 的目标分组复制时（源分组混有带覆盖值的 API-key 成员）覆盖值不错位。
// 依赖 runRatefloorMemberPersistence 已建好的 scheduler_outbox。
func runGroupCopyPriorityOverride(t *testing.T, client *dbent.Client, exec sqlExecutor) {
	t.Helper()
	ctx := context.Background()
	suffix := fmt.Sprintf("%d", time.Now().UnixNano())
	newGroup := func(name string, oauthOnly bool) int64 {
		g, err := client.Group.Create().SetName("prio-copy-" + name + "-" + suffix).SetPlatform(service.PlatformOpenAI).SetRequireOauthOnly(oauthOnly).Save(ctx)
		require.NoError(t, err)
		return g.ID
	}
	newAccount := func(name, kind string, priority int) int64 {
		a, err := client.Account.Create().SetName("prio-copy-" + name).SetPlatform(service.PlatformOpenAI).SetType(kind).SetCredentials(map[string]any{}).SetPriority(priority).Save(ctx)
		require.NoError(t, err)
		return a.ID
	}
	bind := func(accountID, groupID int64, override *int, pinned bool) {
		create := client.AccountGroup.Create().SetAccountID(accountID).SetGroupID(groupID).SetPinned(pinned)
		if override != nil {
			create.SetPriorityOverride(*override)
		}
		require.NoError(t, create.Exec(ctx))
	}
	groups := newGroupRepositoryWithSQL(client, exec)

	t.Run("multi_source_merge_and_single_source_clone", func(t *testing.T) {
		srcA, srcB, target := newGroup("a", false), newGroup("b", false), newGroup("target", false)
		bothOverride := newAccount("both-override", service.AccountTypeAPIKey, 50)
		bind(bothOverride, srcA, overrideValue(5), true)
		bind(bothOverride, srcB, overrideValue(8), false)
		inheritWorse := newAccount("inherit-worse", service.AccountTypeAPIKey, 50)
		bind(inheritWorse, srcA, overrideValue(20), false)
		bind(inheritWorse, srcB, nil, false)
		inheritEqual := newAccount("inherit-equal", service.AccountTypeAPIKey, 20)
		bind(inheritEqual, srcA, overrideValue(20), false)
		bind(inheritEqual, srcB, nil, false)
		inheritBetter := newAccount("inherit-better", service.AccountTypeAPIKey, 10)
		bind(inheritBetter, srcA, overrideValue(20), false)
		bind(inheritBetter, srcB, nil, false)
		allInherit := newAccount("all-inherit", service.AccountTypeAPIKey, 50)
		bind(allInherit, srcA, nil, false)
		bind(allInherit, srcB, nil, false)
		zeroOverride := newAccount("zero-override", service.AccountTypeAPIKey, 50)
		bind(zeroOverride, srcA, overrideValue(0), false)
		existing := newAccount("existing-target", service.AccountTypeAPIKey, 50)
		bind(existing, srcA, overrideValue(1), false)
		bind(existing, target, overrideValue(7), false)

		count, err := groups.CopyAccountMembers(ctx, target, []int64{srcA, srcB}, false, false)
		require.NoError(t, err)
		require.EqualValues(t, 7, count)
		members := loadCopiedGroupMembers(t, ctx, exec, target)
		require.Len(t, members, 7)
		requireCopiedOverride(t, members, bothOverride, overrideValue(5), "MIN of non-null overrides")
		require.False(t, members[bothOverride].pinned, "CopyAccountMembers never copies pinned")
		requireCopiedOverride(t, members, inheritWorse, overrideValue(20), "inherit source but default 50 > m=20 keeps m")
		requireCopiedOverride(t, members, inheritEqual, nil, "inherit source and default 20 <= m=20 stores NULL")
		requireCopiedOverride(t, members, inheritBetter, nil, "inherit source and default 10 <= m=20 stores NULL")
		requireCopiedOverride(t, members, allInherit, nil, "all sources inherit")
		requireCopiedOverride(t, members, zeroOverride, overrideValue(0), "0 is a valid override")
		requireCopiedOverride(t, members, existing, overrideValue(7), "existing target rows are untouched")

		var priority int
		require.NoError(t, scanSingleRow(ctx, exec, `SELECT priority FROM accounts WHERE id=$1`, []any{bothOverride}, &priority))
		require.Equal(t, 50, priority, "group override never leaks into accounts.priority")

		clone := &service.Group{Name: "prio-copy-clone-" + suffix, Platform: service.PlatformOpenAI, RateMultiplier: 1, Status: "inactive", SubscriptionType: "standard"}
		require.NoError(t, groups.CreateFromSource(ctx, clone, srcA))
		require.EqualValues(t, 7, clone.AccountCount)
		cloned := loadCopiedGroupMembers(t, ctx, exec, clone.ID)
		requireCopiedOverride(t, cloned, bothOverride, overrideValue(5), "single source copies as-is")
		require.True(t, cloned[bothOverride].pinned, "CreateFromSource keeps pin")
		requireCopiedOverride(t, cloned, inheritWorse, overrideValue(20), "single source copies as-is")
		requireCopiedOverride(t, cloned, inheritBetter, overrideValue(20), "single source copies as-is even when default is better")
		requireCopiedOverride(t, cloned, allInherit, nil, "inherit stays NULL")
		requireCopiedOverride(t, cloned, zeroOverride, overrideValue(0), "0 is a valid override")
		requireCopiedOverride(t, cloned, existing, overrideValue(1), "source value, not another target's")
	})

	t.Run("oauth_only_target_with_mixed_api_key_members", func(t *testing.T) {
		source := newGroup("mixed-source", false)
		// 交错创建，使 API-key 成员夹在 OAuth 成员中间，验证压缩后覆盖值不会错位。
		apiKey1 := newAccount("mixed-api-1", service.AccountTypeAPIKey, 50)
		bind(apiKey1, source, overrideValue(1), false)
		oauth1 := newAccount("mixed-oauth-1", service.AccountTypeOAuth, 50)
		bind(oauth1, source, overrideValue(2), false)
		apiKey2 := newAccount("mixed-api-2", service.AccountTypeAPIKey, 50)
		bind(apiKey2, source, overrideValue(3), false)
		oauth2 := newAccount("mixed-oauth-2", service.AccountTypeOAuth, 50)
		bind(oauth2, source, nil, false)
		apiKey3 := newAccount("mixed-api-3", service.AccountTypeAPIKey, 50)
		bind(apiKey3, source, nil, false)
		oauth3 := newAccount("mixed-oauth-3", service.AccountTypeOAuth, 50)
		bind(oauth3, source, overrideValue(4), false)

		check := func(t *testing.T, members map[int64]copiedGroupMember) {
			t.Helper()
			require.Len(t, members, 3)
			for _, id := range []int64{apiKey1, apiKey2, apiKey3} {
				require.NotContains(t, members, id, "API-key members must not be copied into an OAuth-only group")
			}
			requireCopiedOverride(t, members, oauth1, overrideValue(2), "aligned with its own account")
			requireCopiedOverride(t, members, oauth2, nil, "aligned with its own account")
			requireCopiedOverride(t, members, oauth3, overrideValue(4), "aligned with its own account")
		}

		target := newGroup("oauth-target", true)
		count, err := groups.CopyAccountMembers(ctx, target, []int64{source}, false, false)
		require.NoError(t, err)
		require.EqualValues(t, 3, count)
		check(t, loadCopiedGroupMembers(t, ctx, exec, target))

		clone := &service.Group{Name: "prio-copy-oauth-clone-" + suffix, Platform: service.PlatformOpenAI, RateMultiplier: 1, Status: "inactive", SubscriptionType: "standard", RequireOAuthOnly: true}
		require.NoError(t, groups.CreateFromSource(ctx, clone, source))
		require.EqualValues(t, 3, clone.AccountCount)
		check(t, loadCopiedGroupMembers(t, ctx, exec, clone.ID))
	})
}
