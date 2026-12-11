//go:build unit

package operatoraccess

import (
	"testing"

	"github.com/stretchr/testify/require"
)

// 分组优先级写入与同级账号写路由一致：accounts 模块 manage 级别，并脱敏账号。
func TestCatalogGroupPriorityRequiresAccountsManage(t *testing.T) {
	e, ok := Lookup("PUT /accounts/:id/group-priority")
	require.True(t, ok)
	require.Equal(t, KindModule, e.Kind)
	require.Equal(t, ModuleAccounts, e.Module)
	require.Equal(t, LevelManage, e.Level)
	require.Equal(t, []Redaction{"account"}, e.Redact)
	require.Empty(t, e.AnyOf)
	require.Empty(t, Decide(e, ok, Permissions{Modules: map[Module]Level{ModuleAccounts: LevelManage}}).Reason)
	require.NotEmpty(t, Decide(e, ok, Permissions{Modules: map[Module]Level{ModuleAccounts: LevelView}}).Reason)
	require.NotEmpty(t, Decide(e, ok, Permissions{Modules: map[Module]Level{ModuleGroups: LevelManage}}).Reason)
}
