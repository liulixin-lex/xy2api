//go:build unit

package admin

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/adminaccess"
	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
	"github.com/liulixin-lex/xy2api/internal/pkg/pagination"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

func TestAccountHandlerListReturnsGroupPriorityOnlyForAGroupFilter(t *testing.T) {
	gin.SetMode(gin.TestMode)
	now := time.Now().UTC()
	one := 1
	adminSvc := newStubAdminService()
	adminSvc.accounts = []service.Account{
		{ID: 601, Name: "overridden-in-10", Platform: service.PlatformOpenAI, Type: service.AccountTypeOAuth, Status: service.StatusActive, Schedulable: true, Concurrency: 1, Priority: 50, GroupIDs: []int64{10, 20},
			AccountGroups: []service.AccountGroup{{AccountID: 601, GroupID: 10, PriorityOverride: &one}, {AccountID: 601, GroupID: 20}}, CreatedAt: now, UpdatedAt: now},
		{ID: 602, Name: "inherits", Platform: service.PlatformOpenAI, Type: service.AccountTypeOAuth, Status: service.StatusActive, Schedulable: true, Concurrency: 1, Priority: 20, GroupIDs: []int64{10},
			AccountGroups: []service.AccountGroup{{AccountID: 602, GroupID: 10}}, CreatedAt: now, UpdatedAt: now},
	}
	cache := &accountListGroupSlotCacheStub{totals: map[int64]int{}, groups: map[int64]map[int64]int{}}
	handler := NewAccountHandler(adminSvc, nil, nil, nil, nil, nil, nil, nil, nil, service.NewConcurrencyService(cache), nil, nil, nil, nil)
	router := gin.New()
	router.GET("/api/v1/admin/accounts", handler.List)

	list := func(query string) []map[string]any {
		t.Helper()
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/admin/accounts?page=1&page_size=20"+query, nil))
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var payload struct {
			Data struct {
				Items []map[string]any `json:"items"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &payload))
		require.Len(t, payload.Data.Items, 2)
		return payload.Data.Items
	}

	for _, query := range []string{"&group=10", "&group=10&lite=1"} {
		items := list(query)
		require.Equal(t, float64(1), items[0]["current_group_priority"], query)
		require.Equal(t, true, items[0]["current_group_priority_overridden"], query)
		require.Equal(t, float64(50), items[0]["priority"], "%s: 默认优先级不被分组值替换", query)
		require.Equal(t, float64(20), items[1]["current_group_priority"], "%s: 未覆盖时为默认优先级", query)
		require.NotContains(t, items[1], "current_group_priority_overridden", query)
	}
	items := list("&group=20&lite=1&sort_by=group_priority")
	require.Equal(t, float64(50), items[0]["current_group_priority"], "覆盖值只作用于所在分组")
	require.NotContains(t, items[0], "current_group_priority_overridden")
	require.Equal(t, "group_priority", adminSvc.lastListAccounts.sortBy)
	require.Equal(t, int64(20), adminSvc.lastListAccounts.groupID)

	for _, query := range []string{"", "&lite=1", "&group=ungrouped", "&group=ungrouped&lite=1"} {
		for _, item := range list(query) {
			require.NotContains(t, item, "current_group_priority", query)
			require.NotContains(t, item, "current_group_priority_overridden", query)
		}
	}
	require.Equal(t, 50, adminSvc.accounts[0].Priority, "绝不把分组值写回 Account.Priority")
}

type groupPriorityAdminStub struct {
	*stubAdminService
	calls []groupPriorityCall
	err   error
}

type groupPriorityCall struct {
	accountID, groupID int64
	override           *int
}

func (s *groupPriorityAdminStub) SetAccountGroupPriority(_ context.Context, accountID, groupID int64, override *int) (*service.AccountGroupPriorityResult, error) {
	s.calls = append(s.calls, groupPriorityCall{accountID: accountID, groupID: groupID, override: override})
	if s.err != nil {
		return nil, s.err
	}
	effective := 30
	if override != nil {
		effective = *override
	}
	return &service.AccountGroupPriorityResult{AccountID: accountID, GroupID: groupID, PriorityOverride: override, EffectivePriority: effective}, nil
}

func TestAccountHandlerSetGroupPriorityValidation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	five := 5
	maxPriority := service.MaxGroupPriorityOverride
	for _, tc := range []struct {
		name, path, body string
		status           int
		call             *groupPriorityCall
	}{
		{"priority", "/7/group-priority", `{"group_id":10,"priority":5}`, 200, &groupPriorityCall{7, 10, &five}},
		{"inherit", "/7/group-priority", `{"group_id":10,"inherit":true}`, 200, &groupPriorityCall{7, 10, nil}},
		{"max", "/7/group-priority", `{"group_id":10,"priority":100000}`, 200, &groupPriorityCall{7, 10, &maxPriority}},
		{"both", "/7/group-priority", `{"group_id":10,"priority":5,"inherit":true}`, 400, nil},
		{"neither", "/7/group-priority", `{"group_id":10}`, 400, nil},
		{"inherit_false", "/7/group-priority", `{"group_id":10,"inherit":false}`, 400, nil},
		{"null_priority", "/7/group-priority", `{"group_id":10,"priority":null}`, 400, nil},
		{"negative", "/7/group-priority", `{"group_id":10,"priority":-1}`, 400, nil},
		{"too_large", "/7/group-priority", `{"group_id":10,"priority":100001}`, 400, nil},
		{"fraction", "/7/group-priority", `{"group_id":10,"priority":1.5}`, 400, nil},
		{"missing_group", "/7/group-priority", `{"priority":5}`, 400, nil},
		{"zero_group", "/7/group-priority", `{"group_id":0,"priority":5}`, 400, nil},
		{"unknown_field", "/7/group-priority", `{"group_id":10,"priority":5,"pinned":true}`, 400, nil},
		{"two_objects", "/7/group-priority", `{"group_id":10,"priority":5}{}`, 400, nil},
		{"bad_account", "/0/group-priority", `{"group_id":10,"priority":5}`, 400, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc := &groupPriorityAdminStub{stubAdminService: newStubAdminService()}
			h := NewAccountHandler(svc, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
			router := gin.New()
			router.PUT("/api/v1/admin/accounts/:id/group-priority", h.SetGroupPriority)
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/v1/admin/accounts"+tc.path, strings.NewReader(tc.body)))
			require.Equal(t, tc.status, rec.Code, rec.Body.String())
			if tc.call == nil {
				require.Empty(t, svc.calls)
				return
			}
			require.Equal(t, []groupPriorityCall{*tc.call}, svc.calls)
			var payload struct {
				Data map[string]any `json:"data"`
			}
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &payload))
			require.Equal(t, float64(7), payload.Data["account_id"])
			require.Equal(t, float64(10), payload.Data["group_id"])
			require.Contains(t, payload.Data, "priority_override")
			require.Contains(t, payload.Data, "effective_priority")
			if tc.call.override == nil {
				require.Nil(t, payload.Data["priority_override"])
				require.Equal(t, float64(30), payload.Data["effective_priority"])
			}
		})
	}
	t.Run("non_member", func(t *testing.T) {
		svc := &groupPriorityAdminStub{stubAdminService: newStubAdminService(), err: infraerrors.BadRequest("INVALID_GROUP_MEMBER", "account must be a member of a live group")}
		h := NewAccountHandler(svc, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
		router := gin.New()
		router.PUT("/api/v1/admin/accounts/:id/group-priority", h.SetGroupPriority)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/v1/admin/accounts/7/group-priority", strings.NewReader(`{"group_id":99,"priority":5}`)))
		require.Equal(t, http.StatusBadRequest, rec.Code)
		require.Contains(t, rec.Body.String(), "INVALID_GROUP_MEMBER")
	})
}

// scopedGroupPriorityService 模拟 ScopedAdminWrite：在“锁内”用重新读取的账号执行 run 回调。
type scopedGroupPriorityService struct {
	groupPriorityAdminStub
	account     service.Account
	writeCalls  int
	writeAction string
	txMarker    any
}

type scopedGroupPriorityTxKey struct{}

func (s *scopedGroupPriorityService) ScopedAdminList(context.Context, pagination.PaginationParams, string, string, string, string, int64) ([]service.Account, int64, error) {
	panic("不应读取列表")
}

func (s *scopedGroupPriorityService) ScopedAdminWrite(ctx context.Context, id int64, action string, fields map[string]json.RawMessage, run func(context.Context, *service.Account) (*service.Account, error)) (*service.Account, error) {
	s.writeCalls++
	s.writeAction = action
	if id != s.account.ID || run == nil || len(fields) != 0 {
		return nil, infraerrors.BadRequest("UNEXPECTED", "unexpected scoped write")
	}
	a := s.account
	return run(context.WithValue(ctx, scopedGroupPriorityTxKey{}, "tx"), &a)
}

func (s *scopedGroupPriorityService) SetAccountGroupPriority(ctx context.Context, accountID, groupID int64, override *int) (*service.AccountGroupPriorityResult, error) {
	s.txMarker = ctx.Value(scopedGroupPriorityTxKey{})
	return s.groupPriorityAdminStub.SetAccountGroupPriority(ctx, accountID, groupID, override)
}

func TestScopedAdminSetGroupPriorityRequiresSameRule(t *testing.T) {
	gin.SetMode(gin.TestMode)
	// 规则一：accounts.schedule 覆盖分组 1；规则二：包含分组 2 但只匹配 apikey 账号。
	// 账号是 oauth 且同在 1、2 两组：分组 2 只能由两条规则拼接得到，必须拒绝。
	policy := adminaccess.Policy{Rules: []adminaccess.Rule{
		{Permissions: []string{"accounts.schedule"}, GroupIDs: []int64{1}, AccountTypes: []string{"oauth"}},
		{Permissions: []string{"accounts.schedule"}, GroupIDs: []int64{2}, AccountTypes: []string{"apikey"}},
	}}
	for _, tc := range []struct {
		name, body string
		status     int
		writes     int
		calls      int
	}{
		{"same_rule", `{"group_id":1,"priority":3}`, 200, 1, 1},
		{"inherit", `{"group_id":1,"inherit":true}`, 200, 1, 1},
		{"cross_rule", `{"group_id":2,"priority":3}`, 403, 1, 0},
		{"foreign_group", `{"group_id":3,"priority":3}`, 403, 1, 0},
		{"both", `{"group_id":1,"priority":3,"inherit":true}`, 400, 0, 0},
		{"out_of_range", `{"group_id":1,"priority":100001}`, 400, 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc := &scopedGroupPriorityService{
				groupPriorityAdminStub: groupPriorityAdminStub{stubAdminService: newStubAdminService()},
				account:                service.Account{ID: 7, Type: "oauth", Platform: "openai", GroupIDs: []int64{1, 2}, Priority: 30},
			}
			h := &AccountHandler{adminService: svc}
			r := gin.New()
			r.Use(func(c *gin.Context) {
				c.Request = c.Request.WithContext(adminaccess.WithPrincipal(c.Request.Context(), &adminaccess.Principal{Policy: policy}))
			})
			r.Use(h.ScopedAdminKeyAccounts)
			r.PUT("/api/v1/admin/accounts/:id/group-priority", func(c *gin.Context) { t.Fatal("受限 Key 不得落到完整管理员处理器") })
			w := httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(http.MethodPut, "/api/v1/admin/accounts/7/group-priority", strings.NewReader(tc.body)))
			require.Equal(t, tc.status, w.Code, w.Body.String())
			require.Equal(t, tc.writes, svc.writeCalls)
			require.Len(t, svc.calls, tc.calls)
			if tc.writes > 0 {
				require.Equal(t, "accounts.schedule", svc.writeAction)
			}
			if tc.status == 200 {
				require.Equal(t, "tx", svc.txMarker, "写入必须使用 ScopedAdminWrite 的事务 ctx")
				require.Contains(t, w.Body.String(), `"account_id":7`)
				require.Contains(t, w.Body.String(), `"group_id":1`)
				require.Contains(t, w.Body.String(), `"effective_priority"`)
			}
		})
	}
}

func TestScopedAdminAccountDTOGroupPrioritiesOnlyReadableGroups(t *testing.T) {
	two := 2
	p := adminaccess.Policy{Rules: []adminaccess.Rule{{Permissions: []string{"accounts.read"}, GroupIDs: []int64{1, 3}, AccountTypes: []string{"oauth"}}}}
	a := &service.Account{ID: 9, Type: "oauth", Priority: 40, GroupIDs: []int64{1, 2, 3}, AccountGroups: []service.AccountGroup{
		{AccountID: 9, GroupID: 1, PriorityOverride: &two},
		{AccountID: 9, GroupID: 2, PriorityOverride: &two},
		{AccountID: 9, GroupID: 3},
	}}
	body, err := json.Marshal(scopedAdminAccountDTO(a, p))
	require.NoError(t, err)
	s := string(body)
	require.Contains(t, s, `"group_ids":[1,3]`)
	require.Contains(t, s, `"group_priorities":[{"group_id":1,"priority_override":2},{"group_id":3,"priority_override":null}]`)
	require.Contains(t, s, `"priority":40`)
}
