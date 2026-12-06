package migrate

import (
	"strings"
	"testing"

	"entgo.io/ent/schema/field"
	"github.com/liulixin-lex/xy2api/migrations"
	"github.com/stretchr/testify/require"
)

func TestOpaqueStateNullableAdditiveSchema(t *testing.T) {
	raw, err := migrations.FS.ReadFile("329_usage_opaque_state.sql")
	require.NoError(t, err)
	sql := string(raw)
	require.True(t, strings.HasPrefix(sql, "SET LOCAL lock_timeout = '1s';\nSET LOCAL statement_timeout = '5s';\n"))
	require.Contains(t, sql, "LOCK TABLE usage_logs, gateway_unbilled_requests IN ACCESS EXCLUSIVE MODE NOWAIT;")
	require.Less(t, strings.Index(sql, "LOCK TABLE"), strings.Index(sql, "ALTER TABLE"), "locks are taken before any change")
	for _, table := range []string{"usage_logs", "gateway_unbilled_requests"} {
		require.Contains(t, sql, "ALTER TABLE "+table+" ADD COLUMN IF NOT EXISTS opaque_state JSONB;")
	}
	for _, unsafe := range []string{" DEFAULT ", " NOT NULL", "CREATE INDEX", "UPDATE ", "CONCURRENTLY"} {
		require.NotContains(t, sql, unsafe)
	}
	require.Equal(t, 2, strings.Count(sql, "ADD COLUMN"))
	found := false
	for _, column := range UsageLogsColumns {
		if column.Name == "opaque_state" {
			found = true
			require.True(t, column.Nullable)
			require.Equal(t, field.TypeJSON, column.Type)
			require.Nil(t, column.Default)
			require.Equal(t, "jsonb", column.SchemaType["postgres"])
		}
	}
	require.True(t, found)
}
