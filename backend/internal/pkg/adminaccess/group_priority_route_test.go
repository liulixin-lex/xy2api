//go:build unit

package adminaccess

import (
	"testing"

	"github.com/stretchr/testify/require"
)

// 分组优先级写入归入 accounts.schedule；只读或其他写权限不能放行。
func TestGroupPriorityRouteRequiresAccountsSchedule(t *testing.T) {
	route := "/api/v1/admin/accounts/:id/group-priority"
	rule := func(permissions ...string) Policy {
		return Policy{Rules: []Rule{{Permissions: permissions, GroupIDs: []int64{1}, AccountTypes: []string{"oauth"}}}}
	}
	require.True(t, RouteAllowed(rule("accounts.schedule"), "PUT", route))
	for _, permission := range []string{"accounts.read", "accounts.status", "accounts.groups", "accounts.update"} {
		require.False(t, RouteAllowed(rule(permission), "PUT", route), permission)
	}
	require.False(t, RouteAllowed(rule("accounts.schedule"), "POST", route))
}
