package managementmcp

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/operatoraccess"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

func catalogToolByName(t *testing.T, name string) ToolSpec {
	t.Helper()
	for _, spec := range ToolCatalog() {
		if spec.Name == name {
			return spec
		}
	}
	t.Fatalf("tool %s not found", name)
	return ToolSpec{}
}

func TestToolCatalogAccountGroupPriority(t *testing.T) {
	spec := catalogToolByName(t, "admin_set_account_group_priority")
	require.Equal(t, "PUT", spec.Method)
	require.Equal(t, "/api/v1/admin/accounts/:id/group-priority", spec.Path)
	require.True(t, spec.Admin)
	require.False(t, spec.ReadOnly)
	body := catalogTestObject(t, catalogTestObject(t, spec.InputSchema["properties"])["body"])
	require.Equal(t, []string{"group_id"}, body["required"], "priority 与 inherit 二选一由 handler 校验")
	fields := catalogTestObject(t, body["properties"])
	require.Len(t, fields, 3)
	require.Equal(t, "integer", catalogTestObject(t, fields["group_id"])["type"])
	priority := catalogTestObject(t, fields["priority"])
	require.Equal(t, "integer", priority["type"])
	require.Equal(t, int64(0), priority["minimum"])
	require.Equal(t, int64(100000), priority["maximum"])
	require.Equal(t, "boolean", catalogTestObject(t, fields["inherit"])["type"])
	_, ok := operatoraccess.Lookup("PUT " + strings.TrimPrefix(spec.Path, "/api/v1/admin"))
	require.True(t, ok, "MCP 工具对应的路由必须在 operator 目录中")

	update := catalogToolByName(t, "admin_update_account")
	updateBody := catalogTestObject(t, catalogTestObject(t, update.InputSchema["properties"])["body"])
	description, isString := catalogTestObject(t, catalogTestObject(t, updateBody["properties"])["priority"])["description"].(string)
	require.True(t, isString, "admin_update_account 的 priority 必须带说明")
	require.Contains(t, description, "默认优先级")
	require.Contains(t, description, "Default scheduling priority used by groups without a per-group override")
}

func TestMCPAccountGroupPriorityDispatchAndOperatorVisibility(t *testing.T) {
	gin.SetMode(gin.TestMode)
	inner := gin.New()
	var received map[string]any
	calls := 0
	inner.PUT("/api/v1/admin/accounts/:id/group-priority", DispatchAuth(true), middleware.AdminPermission(), func(c *gin.Context) {
		calls++
		raw, err := io.ReadAll(c.Request.Body)
		require.NoError(t, err)
		require.NoError(t, json.Unmarshal(raw, &received))
		require.Equal(t, "7", c.Param("id"))
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"account_id": 7, "group_id": 3, "priority_override": 2, "effective_priority": 2}})
	})
	endpoint, auth := newTestEndpoint(inner)

	_, result := rpc(t, endpoint, "admin", "tools/call", map[string]any{
		"name": "admin_set_account_group_priority", "arguments": map[string]any{"id": 7, "body": map[string]any{"group_id": 3, "priority": 2}},
	})
	require.Contains(t, fmt.Sprint(result), `"http_status":200`)
	require.Equal(t, 1, calls)
	require.Equal(t, map[string]any{"group_id": float64(3), "priority": float64(2)}, received)

	_, result = rpc(t, endpoint, "admin", "tools/call", map[string]any{
		"name": "admin_set_account_group_priority", "arguments": map[string]any{"id": 7, "body": map[string]any{"group_id": 3, "priority": 100001}},
	})
	requireMCPRejected(t, result)
	require.Equal(t, 1, calls, "超出范围的参数在 MCP 层即被拒绝")

	_, listed := rpc(t, endpoint, "admin-reader", "tools/list", map[string]any{})
	require.NotContains(t, toolNames(t, listed), "admin_set_account_group_priority")

	for level, visible := range map[operatoraccess.Level]bool{operatoraccess.LevelView: false, operatoraccess.LevelManage: true} {
		auth.principals["operator"] = &service.MCPPrincipal{UserID: 7, Role: service.RoleOperator, Scope: service.MCPScopeAdmin, GrantID: "operator-grant",
			OperatorScope: &operatoraccess.Scope{UserID: 7, Perms: operatoraccess.Permissions{Modules: map[operatoraccess.Module]operatoraccess.Level{operatoraccess.ModuleAccounts: level}}}}
		_, listed = rpc(t, endpoint, "operator", "tools/list", map[string]any{})
		if visible {
			require.Contains(t, toolNames(t, listed), "admin_set_account_group_priority")
		} else {
			require.NotContains(t, toolNames(t, listed), "admin_set_account_group_priority")
		}
	}
}
