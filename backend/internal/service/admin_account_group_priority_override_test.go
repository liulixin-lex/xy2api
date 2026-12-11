//go:build unit

package service

import (
	"context"
	"database/sql"
	"errors"
	"testing"

	"entgo.io/ent/dialect"
	entsql "entgo.io/ent/dialect/sql"
	dbent "github.com/liulixin-lex/xy2api/ent"
	dbaccountgroup "github.com/liulixin-lex/xy2api/ent/accountgroup"
	"github.com/liulixin-lex/xy2api/ent/enttest"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

func groupPriorityOverride(v int) *int { return &v }

func TestDuplicateAccountGroupsCopiesPriorityOverride(t *testing.T) {
	source := &Account{AccountGroups: []AccountGroup{
		{GroupID: 7, Pinned: true, PriorityOverride: groupPriorityOverride(0)},
		{GroupID: 3, PriorityOverride: groupPriorityOverride(12)},
		{GroupID: 5},
	}}

	groups, groupIDs := duplicateAccountGroups(source)

	require.Equal(t, []int64{7, 3, 5}, groupIDs)
	require.Len(t, groups, 3)
	require.True(t, groups[0].Pinned)
	require.NotNil(t, groups[0].PriorityOverride)
	require.Equal(t, 0, *groups[0].PriorityOverride, "0 是合法覆盖值，必须原样复制")
	require.Equal(t, 12, *groups[1].PriorityOverride)
	require.Nil(t, groups[2].PriorityOverride, "继承的分组保持 nil")
	// 复制的是值，不共享源账号的指针。
	require.NotSame(t, source.AccountGroups[1].PriorityOverride, groups[1].PriorityOverride)
	*groups[1].PriorityOverride = 99
	require.Equal(t, 12, *source.AccountGroups[1].PriorityOverride)
}

func TestDuplicateAccountCarriesGroupPriorityOverride(t *testing.T) {
	ctx := context.Background()
	repo := newDuplicateAccountRepoStub()
	svc := &adminServiceImpl{accountRepo: repo, accountDuplicateRepo: repo, groupRepo: &groupRepoStubForAdmin{getByID: &Group{Platform: PlatformAnthropic}}}
	source := &Account{
		Name:        "override-source",
		Platform:    PlatformAnthropic,
		Type:        AccountTypeAPIKey,
		Credentials: map[string]any{"api_key": "secret"},
		Priority:    50,
		GroupIDs:    []int64{7, 3},
		AccountGroups: []AccountGroup{
			{GroupID: 7, PriorityOverride: groupPriorityOverride(2)},
			{GroupID: 3},
		},
	}
	require.NoError(t, repo.Create(ctx, source))

	duplicate, err := svc.DuplicateAccount(ctx, source.ID, "admin:1", "")

	require.NoError(t, err)
	stored := repo.accountGroupsOf[duplicate.ID]
	require.Len(t, stored, 2)
	require.Equal(t, int64(7), stored[0].GroupID)
	require.NotNil(t, stored[0].PriorityOverride)
	require.Equal(t, 2, *stored[0].PriorityOverride)
	require.Nil(t, stored[1].PriorityOverride)
	require.Equal(t, 50, duplicate.Priority, "分组覆盖值绝不写进 Account.Priority")
	require.Equal(t, 2, duplicate.PriorityIn(7))
	require.Equal(t, 50, duplicate.PriorityIn(3))
}

// sparkShadowOverrideRepoStub 把 BindGroups 写进 sqlite 的 account_groups，
// 记录是否在 ctx 的事务内执行，用来验证 BindGroups 与覆盖值复制同属一个事务。
type sparkShadowOverrideRepoStub struct {
	*sparkShadowRepoStub
	client    *dbent.Client
	bindInTx  []bool
	bindError error
}

func (s *sparkShadowOverrideRepoStub) BindGroups(ctx context.Context, accountID int64, groupIDs []int64) error {
	client := s.client
	tx := dbent.TxFromContext(ctx)
	if tx != nil {
		client = tx.Client()
	}
	s.bindInTx = append(s.bindInTx, tx != nil)
	for _, groupID := range groupIDs {
		if err := client.AccountGroup.Create().SetAccountID(accountID).SetGroupID(groupID).Exec(ctx); err != nil {
			return err
		}
	}
	if s.bindError != nil {
		return s.bindError
	}
	return s.sparkShadowRepoStub.BindGroups(ctx, accountID, groupIDs)
}

func newSparkShadowOverrideTestClient(t *testing.T, name string) *dbent.Client {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+name+"?mode=memory&cache=shared&_fk=1")
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	_, err = db.Exec("PRAGMA foreign_keys = ON")
	require.NoError(t, err)
	drv := entsql.OpenDB(dialect.SQLite, db)
	client := enttest.NewClient(t, enttest.WithOptions(dbent.Driver(drv)))
	t.Cleanup(func() { _ = client.Close() })
	return client
}

func loadSparkShadowOverrides(t *testing.T, client *dbent.Client, accountID int64) map[int64]*int {
	t.Helper()
	rows, err := client.AccountGroup.Query().Where(dbaccountgroup.AccountIDEQ(accountID)).All(context.Background())
	require.NoError(t, err)
	out := make(map[int64]*int, len(rows))
	for _, row := range rows {
		out[row.GroupID] = row.PriorityOverride
	}
	return out
}

// newSparkShadowOverrideFixture 在 sqlite 里建好母账号、影子账号占位行和两个分组，
// 内存桩分配的账号 ID（母=1，影子=2）与 sqlite 行一一对应。
// 母账号在 g1 有覆盖值 3，在 g2 继承。
func newSparkShadowOverrideFixture(t *testing.T, name string) (*sparkShadowOverrideRepoStub, *dbent.Client, *Account, int64, int64) {
	t.Helper()
	ctx := context.Background()
	client := newSparkShadowOverrideTestClient(t, name)
	g1, err := client.Group.Create().SetName(name + "-g1").SetPlatform(PlatformOpenAI).Save(ctx)
	require.NoError(t, err)
	g2, err := client.Group.Create().SetName(name + "-g2").SetPlatform(PlatformOpenAI).Save(ctx)
	require.NoError(t, err)
	for i := 0; i < 2; i++ {
		_, err := client.Account.Create().SetName(name).SetPlatform(PlatformOpenAI).SetType(AccountTypeOAuth).SetCredentials(map[string]any{}).Save(ctx)
		require.NoError(t, err)
	}
	repo := &sparkShadowOverrideRepoStub{sparkShadowRepoStub: newSparkShadowRepoStub(), client: client}
	parent := &Account{
		Name: "override-parent", Platform: PlatformOpenAI, Type: AccountTypeOAuth,
		Status: StatusActive, Priority: 30, GroupIDs: []int64{g1.ID, g2.ID},
		AccountGroups: []AccountGroup{
			{GroupID: g1.ID, PriorityOverride: groupPriorityOverride(3)},
			{GroupID: g2.ID},
		},
		Credentials: map[string]any{"chatgpt_account_id": "org-override"},
	}
	require.NoError(t, repo.sparkShadowRepoStub.Create(ctx, parent))
	require.EqualValues(t, 1, parent.ID)
	require.NoError(t, client.AccountGroup.Create().SetAccountID(parent.ID).SetGroupID(g1.ID).SetPriorityOverride(3).Exec(ctx))
	require.NoError(t, client.AccountGroup.Create().SetAccountID(parent.ID).SetGroupID(g2.ID).Exec(ctx))
	return repo, client, parent, g1.ID, g2.ID
}

func TestCreateShadowCopiesGroupPriorityOverrideWhenInheritingPriority(t *testing.T) {
	ctx := context.Background()
	repo, client, parent, g1, g2 := newSparkShadowOverrideFixture(t, "spark_shadow_override_inherit")
	svc := &adminServiceImpl{accountRepo: repo, entClient: client}

	shadow, err := svc.CreateShadow(ctx, parent.ID, ShadowOptions{Name: "inherit-shadow"})

	require.NoError(t, err)
	require.Equal(t, []bool{true}, repo.bindInTx, "BindGroups 必须与覆盖值复制在同一事务内")
	require.Equal(t, 30, shadow.Priority, "影子继承母账号默认优先级，不吸收分组覆盖值")
	overrides := loadSparkShadowOverrides(t, client, shadow.ID)
	require.Len(t, overrides, 2)
	require.NotNil(t, overrides[g1])
	require.Equal(t, 3, *overrides[g1])
	require.Nil(t, overrides[g2], "母账号继承的分组，影子也继承")
}

func TestCreateShadowKeepsInheritanceWhenPriorityExplicit(t *testing.T) {
	ctx := context.Background()
	repo, client, parent, g1, g2 := newSparkShadowOverrideFixture(t, "spark_shadow_override_explicit")
	svc := &adminServiceImpl{accountRepo: repo, entClient: client}

	shadow, err := svc.CreateShadow(ctx, parent.ID, ShadowOptions{Name: "explicit-shadow", Priority: 7})

	require.NoError(t, err)
	require.Equal(t, []bool{false}, repo.bindInTx, "显式优先级不开事务，行为与原来相同")
	require.Equal(t, 7, shadow.Priority)
	overrides := loadSparkShadowOverrides(t, client, shadow.ID)
	require.Len(t, overrides, 2)
	require.Nil(t, overrides[g1], "显式优先级不复制覆盖值，以免覆盖管理员的选择")
	require.Nil(t, overrides[g2])
}

func TestCreateShadowWithoutParentOverrideSkipsTransaction(t *testing.T) {
	ctx := context.Background()
	repo, client, parent, g1, g2 := newSparkShadowOverrideFixture(t, "spark_shadow_override_none")
	repo.accounts[parent.ID].AccountGroups = []AccountGroup{{GroupID: g1}, {GroupID: g2}}
	// entClient 为 nil 也能成功：母账号没有覆盖值时与原来的流程完全相同。
	svc := &adminServiceImpl{accountRepo: repo}

	shadow, err := svc.CreateShadow(ctx, parent.ID, ShadowOptions{Name: "plain-shadow"})

	require.NoError(t, err)
	require.Equal(t, []bool{false}, repo.bindInTx)
	overrides := loadSparkShadowOverrides(t, client, shadow.ID)
	require.Len(t, overrides, 2)
	require.Nil(t, overrides[g1])
	require.Nil(t, overrides[g2])
}

func TestCreateShadowOverrideCopyRollsBackWithBindFailure(t *testing.T) {
	ctx := context.Background()
	repo, client, parent, _, _ := newSparkShadowOverrideFixture(t, "spark_shadow_override_rollback")
	repo.bindError = errors.New("bind failed")
	svc := &adminServiceImpl{accountRepo: repo, entClient: client}

	_, err := svc.CreateShadow(ctx, parent.ID, ShadowOptions{Name: "rollback-shadow"})

	require.Error(t, err)
	require.Equal(t, []bool{true}, repo.bindInTx)
	shadows, err := repo.ListShadowsByParent(ctx, parent.ID)
	require.NoError(t, err)
	require.Empty(t, shadows, "绑组失败仍补偿删除影子")
	count, err := client.AccountGroup.Query().Where(dbaccountgroup.AccountIDNEQ(parent.ID)).Count(ctx)
	require.NoError(t, err)
	require.Zero(t, count, "事务回滚后不残留影子的分组行")
}
