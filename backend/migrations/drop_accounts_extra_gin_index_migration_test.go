package migrations

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestDropAccountsExtraGinIndexMigration(t *testing.T) {
	data, err := FS.ReadFile("333_drop_accounts_extra_gin_index_notx.sql")
	require.NoError(t, err)
	var statements []string
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "--") {
			continue
		}
		statements = append(statements, line)
	}
	require.Equal(t, []string{"DROP INDEX CONCURRENTLY IF EXISTS idx_accounts_extra_gin;"}, statements)
	upper := strings.ToUpper(string(data))
	for _, word := range []string{"BEGIN", "COMMIT", "ROLLBACK"} {
		require.NotContains(t, upper, word, "notx migrations must not mention transaction control")
	}
}
