//go:build unit || integration

package repository

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	dbent "github.com/liulixin-lex/xy2api/ent"
	adminhandler "github.com/liulixin-lex/xy2api/internal/handler/admin"
	"github.com/liulixin-lex/xy2api/internal/pkg/adminaccess"
	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
	"github.com/liulixin-lex/xy2api/internal/pkg/pagination"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// runAccountGroupPriorityWrite 覆盖分组优先级写入：自开事务提交、复用 ctx 事务不提交、
// 非成员/已删除分组返回 INVALID_GROUP_MEMBER，以及受限 Key 完整路径不自死锁。
// 依赖 scheduler_outbox 表（单元 harness 由 runRatefloorMemberPersistence 创建，集成库由迁移提供）。
func runAccountGroupPriorityWrite(t *testing.T, client *dbent.Client, db *sql.DB) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	suffix := time.Now().UnixNano()
	groupIDs := []int64{}
	newGroup := func(name, platform string) int64 {
		g, err := client.Group.Create().SetName(fmt.Sprintf("gp-write-%s-%d", name, suffix)).SetPlatform(platform).Save(ctx)
		require.NoError(t, err)
		groupIDs = append(groupIDs, g.ID)
		return g.ID
	}
	gA := newGroup("a", "openai")
	gB := newGroup("b", "anthropic") // 不限平台
	gOther := newGroup("other", "openai")
	gDeleted := newGroup("deleted", "openai")
	acc, err := client.Account.Create().SetName(fmt.Sprintf("gp-write-%d", suffix)).SetPlatform("openai").SetType("apikey").SetCredentials(map[string]any{}).SetPriority(10).Save(ctx)
	require.NoError(t, err)
	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM scheduler_outbox WHERE account_id=$1`, acc.ID)
		_, _ = db.Exec(`DELETE FROM account_groups WHERE account_id=$1`, acc.ID)
		_, _ = db.Exec(`DELETE FROM accounts WHERE id=$1`, acc.ID)
		for _, id := range groupIDs {
			_, _ = db.Exec(`DELETE FROM groups WHERE id=$1`, id)
		}
	})
	for _, gid := range []int64{gA, gB, gDeleted} {
		_, err = db.ExecContext(ctx, `INSERT INTO account_groups(account_id,group_id,created_at) VALUES($1,$2,NOW())`, acc.ID, gid)
		require.NoError(t, err)
	}
	_, err = db.ExecContext(ctx, `UPDATE groups SET deleted_at=NOW() WHERE id=$1`, gDeleted)
	require.NoError(t, err)

	groups := newGroupRepositoryWithSQL(client, db)
	readOverride := func(groupID int64) *int {
		t.Helper()
		var stored sql.NullInt64
		require.NoError(t, scanSingleRow(ctx, db, `SELECT priority_override FROM account_groups WHERE account_id=$1 AND group_id=$2`, []any{acc.ID, groupID}, &stored))
		if !stored.Valid {
			return nil
		}
		value := int(stored.Int64)
		return &value
	}
	readDefault := func() int {
		t.Helper()
		var priority int
		require.NoError(t, scanSingleRow(ctx, db, `SELECT priority FROM accounts WHERE id=$1`, []any{acc.ID}, &priority))
		return priority
	}
	outboxCount := func() int {
		t.Helper()
		var count int
		require.NoError(t, scanSingleRow(ctx, db, `SELECT COUNT(*) FROM scheduler_outbox WHERE account_id=$1 AND event_type=$2`, []any{acc.ID, service.SchedulerOutboxEventAccountGroupsChanged}, &count))
		return count
	}

	t.Run("own_tx_commits_and_keeps_default", func(t *testing.T) {
		before := outboxCount()
		one := 1
		stored, defaultPriority, err := groups.SetMemberPriorityOverride(ctx, gA, acc.ID, &one)
		require.NoError(t, err)
		require.NotNil(t, stored)
		require.Equal(t, 1, *stored)
		require.Equal(t, 10, defaultPriority)
		require.Equal(t, &one, readOverride(gA))
		require.Nil(t, readOverride(gB), "其他分组不受影响")
		require.Equal(t, 10, readDefault(), "绝不写入 accounts.priority")
		require.Equal(t, before+1, outboxCount())

		// 非 OpenAI 分组同样可写。
		seven := 7
		stored, _, err = groups.SetMemberPriorityOverride(ctx, gB, acc.ID, &seven)
		require.NoError(t, err)
		require.Equal(t, 7, *stored)

		stored, defaultPriority, err = groups.SetMemberPriorityOverride(ctx, gB, acc.ID, nil)
		require.NoError(t, err)
		require.Nil(t, stored, "恢复继承存 NULL")
		require.Equal(t, 10, defaultPriority)
		require.Nil(t, readOverride(gB))
	})

	t.Run("non_member_and_deleted_group_rejected", func(t *testing.T) {
		five := 5
		for _, gid := range []int64{gOther, gDeleted, 9_000_000_000} {
			_, _, err := groups.SetMemberPriorityOverride(ctx, gid, acc.ID, &five)
			require.Error(t, err)
			require.Equal(t, 400, infraerrors.Code(err), "group %d", gid)
			require.Equal(t, "INVALID_GROUP_MEMBER", infraerrors.Reason(err), "group %d", gid)
		}
		require.Nil(t, readOverride(gDeleted))
	})

	t.Run("reuses_context_tx_without_commit", func(t *testing.T) {
		// 模拟 scopedAdminTransaction：同一事务先对账户与成员行加 FOR UPDATE 锁。
		// 若写入另开事务，会在这些锁上等到超时（Postgres 检测不到的自死锁）。
		tx, err := client.Tx(ctx)
		require.NoError(t, err)
		defer func() { _ = tx.Rollback() }()
		_, err = tx.Client().ExecContext(ctx, `SELECT id FROM accounts WHERE id=$1 FOR UPDATE`, acc.ID)
		require.NoError(t, err)
		_, err = tx.Client().ExecContext(ctx, `SELECT account_id FROM account_groups WHERE account_id=$1 FOR UPDATE`, acc.ID)
		require.NoError(t, err)
		txctx, txCancel := context.WithTimeout(dbent.NewTxContext(ctx, tx), 5*time.Second)
		defer txCancel()
		three := 3
		stored, _, err := groups.SetMemberPriorityOverride(txctx, gA, acc.ID, &three)
		require.NoError(t, err, "必须复用 ctx 中的事务")
		require.Equal(t, 3, *stored)
		require.Equal(t, 1, *readOverride(gA), "外层事务提交前不可见：方法不能自行提交外层事务")
		require.NoError(t, tx.Rollback())
		require.Equal(t, 1, *readOverride(gA), "外层回滚后写入一并撤销")
	})

	t.Run("list_sort_by_group_priority", func(t *testing.T) {
		other, err := client.Account.Create().SetName(fmt.Sprintf("gp-write-other-%d", suffix)).SetPlatform("openai").SetType("apikey").SetCredentials(map[string]any{}).SetPriority(5).Save(ctx)
		require.NoError(t, err)
		t.Cleanup(func() {
			_, _ = db.Exec(`DELETE FROM scheduler_outbox WHERE account_id=$1`, other.ID)
			_, _ = db.Exec(`DELETE FROM account_groups WHERE account_id=$1`, other.ID)
			_, _ = db.Exec(`DELETE FROM accounts WHERE id=$1`, other.ID)
		})
		for _, gid := range []int64{gA, gB} {
			_, err = db.ExecContext(ctx, `INSERT INTO account_groups(account_id,group_id,created_at) VALUES($1,$2,NOW())`, other.ID, gid)
			require.NoError(t, err)
		}
		one := 1
		_, _, err = groups.SetMemberPriorityOverride(ctx, gA, acc.ID, &one)
		require.NoError(t, err)
		accounts := newAccountRepositoryWithSQL(client, db, nil)
		list := func(sortBy, order string, groupID int64) []int64 {
			t.Helper()
			items, _, err := accounts.ListWithFilters(ctx, pagination.PaginationParams{Page: 1, PageSize: 50, SortBy: sortBy, SortOrder: order}, "", "", "", "", groupID, "")
			require.NoError(t, err)
			ids := []int64{}
			for _, item := range items {
				ids = append(ids, item.ID)
			}
			return ids
		}
		// gA：acc 覆盖为 1，排在默认 5 的 other 前；gB 无覆盖，按默认值 other(5) 在 acc(10) 前。
		require.Equal(t, []int64{acc.ID, other.ID}, list("group_priority", "asc", gA))
		require.Equal(t, []int64{other.ID, acc.ID}, list("group_priority", "desc", gA))
		require.Equal(t, []int64{other.ID, acc.ID}, list("group_priority", "asc", gB))
		require.Equal(t, []int64{other.ID, acc.ID}, list("priority", "asc", gA), "默认优先级排序不受覆盖值影响")
		_, _, err = groups.SetMemberPriorityOverride(ctx, gA, acc.ID, nil)
		require.NoError(t, err)
	})

	t.Run("scoped_key_full_path_no_self_deadlock", func(t *testing.T) {
		gin.SetMode(gin.TestMode)
		accounts := NewAdminAccountRepository(client, db, nil)
		admin := service.NewAdminService(nil, nil, NewAdminGroupRepository(client, db), accounts, nil, nil, nil, nil, nil, nil, nil, nil, nil, client, nil, nil, nil, nil, nil, nil, nil, nil, nil)
		h := adminhandler.NewAccountHandler(admin, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
		// 规则一授权 gA；规则二包含 gB 但只匹配 oauth 账号，不能与规则一拼接授权 gB。
		principal := &adminaccess.Principal{Policy: adminaccess.Policy{Rules: []adminaccess.Rule{
			{Permissions: []string{"accounts.schedule"}, GroupIDs: []int64{gA}, AccountTypes: []string{"apikey"}},
			{Permissions: []string{"accounts.schedule"}, GroupIDs: []int64{gB}, AccountTypes: []string{"oauth"}},
		}}}
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Request = c.Request.WithContext(adminaccess.WithPrincipal(c.Request.Context(), principal))
		})
		r.Use(h.ScopedAdminKeyAccounts)
		r.PUT("/api/v1/admin/accounts/:id/group-priority", func(c *gin.Context) { t.Error("受限 Key 不得落到完整管理员处理器"); c.Status(500) })
		call := func(body string) *httptest.ResponseRecorder {
			reqCtx, reqCancel := context.WithTimeout(ctx, 10*time.Second)
			defer reqCancel()
			req := httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/v1/admin/accounts/%d/group-priority", acc.ID), strings.NewReader(body)).WithContext(reqCtx)
			w := httptest.NewRecorder()
			done := make(chan struct{})
			go func() { r.ServeHTTP(w, req); close(done) }()
			select {
			case <-done:
			case <-time.After(15 * time.Second):
				t.Fatal("受限 Key 写入挂起：疑似在 FOR UPDATE 锁下另开事务自死锁")
			}
			return w
		}

		w := call(fmt.Sprintf(`{"group_id":%d,"priority":2}`, gA))
		require.Equal(t, http.StatusOK, w.Code, w.Body.String())
		require.Contains(t, w.Body.String(), `"priority_override":2`)
		require.Contains(t, w.Body.String(), `"effective_priority":2`)
		require.Equal(t, 2, *readOverride(gA), "外层事务已提交")
		require.Equal(t, 10, readDefault())

		w = call(fmt.Sprintf(`{"group_id":%d,"inherit":true}`, gA))
		require.Equal(t, http.StatusOK, w.Code, w.Body.String())
		require.Contains(t, w.Body.String(), `"priority_override":null`)
		require.Contains(t, w.Body.String(), `"effective_priority":10`)
		require.Nil(t, readOverride(gA))

		w = call(fmt.Sprintf(`{"group_id":%d,"priority":2}`, gB))
		require.Equal(t, http.StatusForbidden, w.Code, "跨规则拼接授权必须拒绝: %s", w.Body.String())
		require.Nil(t, readOverride(gB))
	})
}
