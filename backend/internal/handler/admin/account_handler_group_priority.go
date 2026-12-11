package admin

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
	"github.com/liulixin-lex/xy2api/internal/pkg/response"
	"github.com/liulixin-lex/xy2api/internal/service"
)

// SetAccountGroupPriorityRequest 二选一：{"group_id":G,"priority":N} 或 {"group_id":G,"inherit":true}。
// 不用 null 表示恢复继承，免得区分“没传”和“传 null”，MCP 也能直接表达。
type SetAccountGroupPriorityRequest struct {
	GroupID  *int64 `json:"group_id"`
	Priority *int   `json:"priority"`
	Inherit  *bool  `json:"inherit"`
}

// parseAccountGroupPriorityRequest 解析并校验分组优先级写入请求，返回分组 ID 与覆盖值（nil 表示恢复继承）。
// 完整管理员与受限 Key 两条路径共用，保证校验规则一致。
func parseAccountGroupPriorityRequest(c *gin.Context) (int64, *int, error) {
	var req SetAccountGroupPriorityRequest
	decoder := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		return 0, nil, infraerrors.BadRequest("INVALID_GROUP_PRIORITY", "invalid request body")
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return 0, nil, infraerrors.BadRequest("INVALID_GROUP_PRIORITY", "only one request object is allowed")
	}
	if req.GroupID == nil || *req.GroupID <= 0 {
		return 0, nil, infraerrors.BadRequest("INVALID_GROUP_PRIORITY", "group_id must be a positive integer")
	}
	hasPriority := req.Priority != nil
	inherit := req.Inherit != nil && *req.Inherit
	if req.Inherit != nil && !*req.Inherit {
		return 0, nil, infraerrors.BadRequest("INVALID_GROUP_PRIORITY", "inherit must be true when provided")
	}
	if hasPriority == inherit {
		return 0, nil, infraerrors.BadRequest("INVALID_GROUP_PRIORITY", "provide exactly one of priority or inherit")
	}
	if inherit {
		return *req.GroupID, nil, nil
	}
	if *req.Priority < 0 || *req.Priority > service.MaxGroupPriorityOverride {
		return 0, nil, infraerrors.BadRequest("INVALID_GROUP_PRIORITY", fmt.Sprintf("priority must be between 0 and %d", service.MaxGroupPriorityOverride))
	}
	value := *req.Priority
	return *req.GroupID, &value, nil
}

// SetGroupPriority 只改账号在某个分组内的优先级覆盖值；Account.Priority（默认优先级）不变。
// PUT /api/v1/admin/accounts/:id/group-priority
func (h *AccountHandler) SetGroupPriority(c *gin.Context) {
	accountID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || accountID <= 0 {
		response.BadRequest(c, "Invalid account ID")
		return
	}
	groupID, override, err := parseAccountGroupPriorityRequest(c)
	if response.ErrorFrom(c, err) {
		return
	}
	svc, ok := h.adminService.(service.GroupMemberPriorityAdmin)
	if !ok {
		response.Error(c, http.StatusServiceUnavailable, "group member service unavailable")
		return
	}
	result, err := svc.SetAccountGroupPriority(c.Request.Context(), accountID, groupID, override)
	if response.ErrorFrom(c, err) {
		return
	}
	response.Success(c, result)
}
