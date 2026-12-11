//go:build unit

package repository

import (
	"testing"

	"entgo.io/ent/dialect"
	entsql "entgo.io/ent/dialect/sql"
	"github.com/liulixin-lex/xy2api/internal/pkg/pagination"
	"github.com/stretchr/testify/require"
)

func accountListOrderSQL(t *testing.T, sortBy, sortOrder string) string {
	t.Helper()
	return accountListOrderSQLInGroup(t, sortBy, sortOrder, 0)
}

func accountListOrderSQLInGroup(t *testing.T, sortBy, sortOrder string, groupID int64) string {
	t.Helper()
	selector := entsql.Dialect(dialect.Postgres).Select("*").From(entsql.Table("accounts"))
	for _, order := range accountListOrder(pagination.PaginationParams{SortBy: sortBy, SortOrder: sortOrder}, groupID) {
		order(selector)
	}
	query, _ := selector.Query()
	return query
}

// The admin account list defaults to "last used, newest first"; accounts that were never used
// (last_used_at NULL) must not be pushed to the top by PostgreSQL's default NULLS FIRST for DESC.
func TestAccountListOrderPutsNeverUsedAccountsLast(t *testing.T) {
	require.Equal(t, `SELECT * FROM "accounts" ORDER BY "accounts"."last_used_at" DESC NULLS LAST, "accounts"."id" DESC`,
		accountListOrderSQL(t, "last_used_at", "desc"))
	require.Equal(t, `SELECT * FROM "accounts" ORDER BY "accounts"."last_used_at" NULLS LAST, "accounts"."id" ASC`,
		accountListOrderSQL(t, "last_used_at", "asc"))
	require.Equal(t, `SELECT * FROM "accounts" ORDER BY "accounts"."name" ASC, "accounts"."id" ASC`,
		accountListOrderSQL(t, "name", "asc"))
}

// group_priority 只在具体分组下按 COALESCE(覆盖值, 默认值) 排序；列名必须带表前缀（两表都有 priority）。
// 不筛分组或筛“未分配分组”时回落为按默认优先级排序。
func TestAccountListOrderGroupPriority(t *testing.T) {
	require.Equal(t, `SELECT * FROM "accounts" LEFT JOIN "account_groups" AS "ag_list_sort" ON "ag_list_sort"."account_id" = "accounts"."id" AND "ag_list_sort"."group_id" = $1 ORDER BY COALESCE("ag_list_sort"."priority_override", "accounts"."priority") ASC, "accounts"."id" ASC`,
		accountListOrderSQLInGroup(t, "group_priority", "asc", 7))
	require.Equal(t, `SELECT * FROM "accounts" LEFT JOIN "account_groups" AS "ag_list_sort" ON "ag_list_sort"."account_id" = "accounts"."id" AND "ag_list_sort"."group_id" = $1 ORDER BY COALESCE("ag_list_sort"."priority_override", "accounts"."priority") DESC, "accounts"."id" DESC`,
		accountListOrderSQLInGroup(t, "group_priority", "desc", 7))
	for _, groupID := range []int64{0, -1} {
		require.Equal(t, accountListOrderSQLInGroup(t, "priority", "asc", groupID), accountListOrderSQLInGroup(t, "group_priority", "asc", groupID))
		require.Equal(t, accountListOrderSQLInGroup(t, "priority", "desc", groupID), accountListOrderSQLInGroup(t, "group_priority", "desc", groupID))
	}
	require.Equal(t, `SELECT * FROM "accounts" ORDER BY "accounts"."priority" ASC, "accounts"."id" ASC`, accountListOrderSQLInGroup(t, "group_priority", "asc", 0))
}
