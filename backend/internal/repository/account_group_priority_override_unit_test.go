//go:build unit

package repository

import (
	"context"
	"database/sql"
	"testing"

	dbent "github.com/liulixin-lex/xy2api/ent"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/liulixin-lex/xy2api/migrations"
	"github.com/stretchr/testify/require"
)

// runAccountGroupPriorityOverridePersistence 依赖 runRatefloorMemberPersistence 已建好的 scheduler_outbox。
func runAccountGroupPriorityOverridePersistence(t *testing.T, client *dbent.Client, db *sql.DB) {
	t.Helper()
	ctx := context.Background()

	// 迁移在真实 Postgres 上可执行且可重复执行：先删掉 ent 建好的列，模拟迁移前的线上表结构。
	_, err := db.ExecContext(ctx, `ALTER TABLE account_groups DROP COLUMN priority_override`)
	require.NoError(t, err)
	migration, err := migrations.FS.ReadFile("332_account_group_priority_override.sql")
	require.NoError(t, err)
	for i := 0; i < 2; i++ {
		tx, err := db.BeginTx(ctx, nil)
		require.NoError(t, err)
		_, err = tx.ExecContext(ctx, string(migration))
		require.NoError(t, err, "migration run %d", i+1)
		require.NoError(t, tx.Commit())
	}

	g1, err := client.Group.Create().SetName("override-a").SetPlatform("openai").Save(ctx)
	require.NoError(t, err)
	g2, err := client.Group.Create().SetName("override-b").SetPlatform("openai").Save(ctx)
	require.NoError(t, err)
	repo := newAccountRepositoryWithSQL(client, db, nil)

	low, err := client.Account.Create().SetName("low-default").SetPlatform("openai").SetType("apikey").SetCredentials(map[string]any{}).SetPriority(10).Save(ctx)
	require.NoError(t, err)
	require.NoError(t, repo.BindGroups(ctx, low.ID, []int64{g1.ID, g2.ID}))

	override := 1
	created := &service.Account{Name: "overridden", Platform: "openai", Type: "apikey", Credentials: map[string]any{}, Priority: 50, Status: service.StatusActive, Schedulable: true, Concurrency: 1}
	require.NoError(t, repo.CreateWithAccountGroups(ctx, created, []service.AccountGroup{
		{GroupID: g1.ID, PriorityOverride: &override},
		{GroupID: g2.ID},
	}))

	var stored sql.NullInt64
	require.NoError(t, scanSingleRow(ctx, db, `SELECT priority_override FROM account_groups WHERE account_id=$1 AND group_id=$2`, []any{created.ID, g1.ID}, &stored))
	require.True(t, stored.Valid)
	require.EqualValues(t, 1, stored.Int64)
	require.NoError(t, scanSingleRow(ctx, db, `SELECT priority_override FROM account_groups WHERE account_id=$1 AND group_id=$2`, []any{created.ID, g2.ID}, &stored))
	require.False(t, stored.Valid, "nil override must be stored as NULL")

	loaded, err := repo.GetByID(ctx, created.ID)
	require.NoError(t, err)
	require.Equal(t, 50, loaded.Priority)
	require.Equal(t, 1, loaded.PriorityIn(g1.ID))
	require.Equal(t, 50, loaded.PriorityIn(g2.ID))

	ids := func(accounts []service.Account) []int64 {
		out := make([]int64, 0, len(accounts))
		for i := range accounts {
			out = append(out, accounts[i].ID)
		}
		return out
	}
	byA, err := repo.queryAccountsByGroup(ctx, g1.ID, accountGroupQueryOptions{})
	require.NoError(t, err)
	require.Equal(t, []int64{created.ID, low.ID}, ids(byA), "override 1 beats default 10 in group A")
	require.Equal(t, 50, byA[0].Priority, "group value must never leak into Account.Priority")
	byB, err := repo.queryAccountsByGroup(ctx, g2.ID, accountGroupQueryOptions{})
	require.NoError(t, err)
	require.Equal(t, []int64{low.ID, created.ID}, ids(byB), "group B keeps default ordering")

	_, err = db.ExecContext(ctx, `UPDATE account_groups SET priority_override=-1 WHERE account_id=$1 AND group_id=$2`, created.ID, g2.ID)
	require.Error(t, err, "negative override must violate account_groups_priority_override_check")
}
