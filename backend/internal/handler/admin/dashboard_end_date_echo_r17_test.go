package admin

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// Round 17 review: the dashboard reads that take dates only (trend, groups, API-key trend, user trend, spending
// ranking) echo end_date as timezone.InclusiveEndDate, as the window-aware reads do. end − 24 h named the day before on
// a 23-hour spring-forward end day.

type echoDashboardRepo struct {
	reviewDashboardRepo
}

func (r *echoDashboardRepo) GetGroupStatsWithUsageFilters(context.Context, time.Time, time.Time, usagestats.UsageLogFilters) ([]usagestats.GroupStat, error) {
	return []usagestats.GroupStat{}, nil
}

func (r *echoDashboardRepo) GetAPIKeyUsageTrend(context.Context, time.Time, time.Time, string, int) ([]usagestats.APIKeyUsageTrendPoint, error) {
	return []usagestats.APIKeyUsageTrendPoint{}, nil
}

func (r *echoDashboardRepo) GetUserUsageTrend(context.Context, time.Time, time.Time, string, int, string) ([]usagestats.UserUsageTrendPoint, error) {
	return []usagestats.UserUsageTrendPoint{}, nil
}

func (r *echoDashboardRepo) GetUserSpendingRanking(context.Context, time.Time, time.Time, int) (*usagestats.UserSpendingRankingResponse, error) {
	return &usagestats.UserSpendingRankingResponse{}, nil
}

func TestDateOnlyDashboardReadsEchoTheInclusiveEndDate(t *testing.T) {
	h := NewDashboardHandler(service.NewDashboardService(&echoDashboardRepo{}, nil, nil, nil), nil)
	endpoints := []struct {
		path string
		h    gin.HandlerFunc
	}{
		{"/admin/dashboard/trend", h.GetUsageTrend},
		{"/admin/dashboard/groups", h.GetGroupStats},
		{"/admin/dashboard/api-keys-trend", h.GetAPIKeyUsageTrend},
		{"/admin/dashboard/users-trend", h.GetUserUsageTrend},
		{"/admin/dashboard/users-ranking", h.GetUserSpendingRanking},
	}
	cases := []struct {
		name, startDate, endDate, tz string
	}{
		// 2026-03-08 in Los Angeles is 23 hours long: its end (03-09 00:00 PDT) − 24 h is 03-07 23:00 PST.
		{"spring-forward end day", "2026-03-02", "2026-03-08", "America/Los_Angeles"},
		{"fall-back end day", "2026-10-26", "2026-11-01", "America/Los_Angeles"},
		{"a single ordinary day", "2026-11-20", "2026-11-20", "Asia/Shanghai"},
	}
	for _, tc := range cases {
		for _, ep := range endpoints {
			rec := serve(operatorRouter(nil, ep.path, ep.h), ep.path+"?"+windowQuery(
				"start_date", tc.startDate, "end_date", tc.endDate, "timezone", tc.tz))
			require.Equal(t, http.StatusOK, rec.Code, "%s %s: %s", tc.name, ep.path, rec.Body.String())
			var body struct {
				Data struct {
					StartDate string `json:"start_date"`
					EndDate   string `json:"end_date"`
				} `json:"data"`
			}
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
			require.Equal(t, tc.startDate, body.Data.StartDate, "%s %s", tc.name, ep.path)
			require.Equal(t, tc.endDate, body.Data.EndDate, "%s %s", tc.name, ep.path)
		}
	}
}
