package repository

import (
	"context"
	"testing"

	"entgo.io/ent/dialect"
	entsql "entgo.io/ent/dialect/sql"
	"github.com/DATA-DOG/go-sqlmock"
	dbent "github.com/liulixin-lex/xy2api/ent"
	"github.com/stretchr/testify/require"
)

func TestQueryAccountsByGroupOrdersByEffectiveGroupPriority(t *testing.T) {
	var queries []string
	matcher := sqlmock.QueryMatcherFunc(func(expected, actual string) error {
		queries = append(queries, actual)
		return sqlmock.QueryMatcherRegexp.Match(expected, actual)
	})
	db, mock, err := sqlmock.New(sqlmock.QueryMatcherOption(matcher))
	require.NoError(t, err)
	client := dbent.NewClient(dbent.Driver(entsql.OpenDB(dialect.Postgres, db)))
	t.Cleanup(func() { _ = client.Close() })
	repo := newAccountRepositoryWithSQL(client, db, nil)

	mock.ExpectQuery(`SELECT .* FROM "account_groups"`).
		WillReturnRows(sqlmock.NewRows([]string{"account_id", "group_id", "pinned", "priority_override", "created_at"}))
	accounts, err := repo.queryAccountsByGroup(context.Background(), 7, accountGroupQueryOptions{})
	require.NoError(t, err)
	require.Empty(t, accounts)
	require.NoError(t, mock.ExpectationsWereMet())
	require.Len(t, queries, 1)
	query := queries[0]
	t.Log(query)
	require.Contains(t, query, `"account_groups"."priority_override"`)
	require.Contains(t, query, `LEFT JOIN "accounts" AS "ag_order_accounts" ON "account_groups"."account_id" = "ag_order_accounts"."id"`)
	require.Contains(t, query, `ORDER BY COALESCE("account_groups"."priority_override", "ag_order_accounts"."priority"), "account_groups"."account_id"`)
}
