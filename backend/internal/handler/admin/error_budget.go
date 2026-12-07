package admin

import (
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/response"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
)

func budgetApproval(c *gin.Context) service.BudgetApproval {
	subject, _ := middleware.GetAuthSubjectFromContext(c)
	review, _ := strconv.ParseInt(c.GetHeader("X-Budget-Review-ID"), 10, 64)
	return service.BudgetApproval{Actor: subject.UserID, Record: review, BothColors: c.GetHeader("X-Budget-Deployment") == "both-supported", Emergency: c.GetHeader("X-Budget-Override") == "emergency"}
}

func (h *ResilienceHandler) GetErrorBudget(c *gin.Context) {
	group, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || group < 1 {
		response.BadRequest(c, "Invalid group ID")
		return
	}
	st, err := h.svc.ErrorBudgetStatus(c.Request.Context(), group)
	if !response.ErrorFrom(c, err) {
		response.Success(c, st)
	}
}

func (h *ResilienceHandler) UnlockErrorBudget(c *gin.Context) {
	group, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || group < 1 {
		response.BadRequest(c, "Invalid group ID")
		return
	}
	var in struct {
		Behavior    string `json:"behavior"`
		RuleVersion int    `json:"rule_version"`
		ReviewID    int64  `json:"review_id"`
	}
	if !decodeStrictJSON(c, &in) {
		return
	}
	b, _ := opaquestate.ParseBehavior(in.Behavior)
	subject, _ := middleware.GetAuthSubjectFromContext(c)
	err = h.svc.UnlockErrorBudget(c.Request.Context(), group, b, in.RuleVersion, subject.UserID, in.ReviewID)
	if !response.ErrorFrom(c, err) {
		response.Success(c, gin.H{"rule_version": in.RuleVersion + 1})
	}
}

func (h *ResilienceHandler) GetErrorBudgetReport(c *gin.Context) {
	group, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || group < 1 {
		response.BadRequest(c, "Invalid group ID")
		return
	}
	var baseline *time.Time
	if value := c.Query("baseline_week_start"); value != "" {
		at, err := time.Parse(time.RFC3339, value)
		if err != nil {
			response.BadRequest(c, "Invalid reference week timestamp")
			return
		}
		baseline = &at
	}
	report, err := h.svc.ErrorBudgetReport(c.Request.Context(), group, baseline)
	if !response.ErrorFrom(c, err) {
		response.Success(c, report)
	}
}
