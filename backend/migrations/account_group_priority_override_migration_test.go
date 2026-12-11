package migrations

import (
	"github.com/stretchr/testify/require"
	"strings"
	"testing"
)

func TestAccountGroupPriorityOverrideMigration(t *testing.T) {
	data, err := FS.ReadFile("332_account_group_priority_override.sql")
	require.NoError(t, err)
	sql := strings.Join(strings.Fields(string(data)), " ")
	upper := strings.ToUpper(sql)
	require.NotContains(t, upper, "DROP ")
	require.NotContains(t, upper, "CONCURRENTLY")
	require.NotContains(t, upper, "VALIDATE CONSTRAINT")
	require.NotContains(t, upper, "UPDATE ")
	require.Contains(t, sql, "SET LOCAL lock_timeout = '5s';")
	require.Contains(t, sql, "LOCK TABLE account_groups IN ACCESS EXCLUSIVE MODE;")
	require.NotContains(t, sql, "NOWAIT")
	require.Less(t, strings.Index(sql, "LOCK TABLE account_groups"), strings.Index(sql, "ALTER TABLE account_groups"))
	require.Contains(t, sql, "ADD COLUMN IF NOT EXISTS priority_override INT NULL;")
	require.NotContains(t, sql, "priority_override INT NULL DEFAULT")
	require.Contains(t, sql, "conname = 'account_groups_priority_override_check'")
	require.Contains(t, sql, "ADD CONSTRAINT account_groups_priority_override_check CHECK (priority_override IS NULL OR priority_override >= 0) NOT VALID;")
	require.Less(t, strings.Index(sql, "IF NOT EXISTS ( SELECT 1 FROM pg_constraint"), strings.Index(sql, "ADD CONSTRAINT"))
	require.Contains(t, sql, "COMMENT ON COLUMN account_groups.priority IS")
	require.Contains(t, sql, "DEPRECATED")
}
