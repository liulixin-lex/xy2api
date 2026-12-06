package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/pagination"
	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
	middleware2 "github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

type dashboardRefreshRepo struct {
	service.UsageLogRepository
	todayOnly []bool
	userIDs   []int64
	filters   usagestats.UsageLogFilters
	pages     int
}

func (r *dashboardRefreshRepo) GetUserDashboardStats(_ context.Context, id int64, todayOnly bool) (*usagestats.UserDashboardSnapshot, error) {
	r.userIDs = append(r.userIDs, id)
	r.todayOnly = append(r.todayOnly, todayOnly)
	stats := &usagestats.UserDashboardSnapshot{UserDashboardStats: usagestats.UserDashboardStats{
		TotalAPIKeys: 7, ActiveAPIKeys: 5,
		TodayInputTokens: 11, TodayOutputTokens: 13, TodayCacheCreationTokens: 17, TodayCacheReadTokens: 19,
		TodayTokens: 60, TodayCost: 4.5, TodayActualCost: 2.25, Rpm: 3, Tpm: 23,
		ByPlatform: []usagestats.PlatformDashboardStats{
			{Platform: "openai", TodayRequests: 4, TodayTokens: 60, TodayActualCost: 2.25, TotalRequests: 8},
			{Platform: "gemini", TotalRequests: 1},
		},
	}}
	stats.TodayStart = time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)
	stats.TodayDurationSumMs, stats.TodayDurationCount = 70, 2
	stats.TotalDurationSumMs, stats.TotalDurationCount = 180, 3
	stats.TodayRequests, stats.TotalRequests = 4, 9
	return stats, nil
}

func (r *dashboardRefreshRepo) ListWithFilters(_ context.Context, _ pagination.PaginationParams, f usagestats.UsageLogFilters) ([]service.UsageLog, *pagination.PaginationResult, error) {
	r.filters = f
	return nil, &pagination.PaginationResult{Total: 9, Pages: r.pages}, nil
}

func newDashboardRefreshRouter(repo *dashboardRefreshRepo) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Set(string(middleware2.ContextKeyUser), middleware2.AuthSubject{UserID: 42}) })
	h := NewUsageHandler(service.NewUsageService(repo, nil, nil, nil), nil, nil, nil)
	r.GET("/stats", h.DashboardStats)
	r.GET("/usage", h.List)
	return r
}

func TestUserDashboardScopes(t *testing.T) {
	repo := &dashboardRefreshRepo{}
	router := newDashboardRefreshRouter(repo)
	get := func(path string) map[string]any {
		rec := userServe(router, path)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		var body struct{ Data map[string]any }
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
		return body.Data
	}
	legacy := get("/stats")
	require.Len(t, legacy, 22)
	for _, k := range []string{
		"total_api_keys", "active_api_keys", "total_requests", "total_input_tokens", "total_output_tokens",
		"total_cache_creation_tokens", "total_cache_read_tokens", "total_tokens", "total_cost", "total_actual_cost",
		"today_requests", "today_input_tokens", "today_output_tokens", "today_cache_creation_tokens",
		"today_cache_read_tokens", "today_tokens", "today_cost", "today_actual_cost",
		"average_duration_ms", "rpm", "tpm", "by_platform",
	} {
		require.Contains(t, legacy, k)
	}
	full := get("/stats?scope=full")
	require.Len(t, full, len(legacy)+6)
	require.Equal(t, 42., full["user_id"])
	require.Equal(t, "2026-12-05T00:00:00Z", full["today_start"])
	require.Equal(t, 180., full["total_duration_sum_ms"])
	require.Equal(t, 3., full["total_duration_count"])
	for k, v := range legacy {
		require.Equal(t, v, full[k], k)
	}
	today := get("/stats?scope=today")
	require.Equal(t, full["user_id"], today["user_id"])
	require.Equal(t, full["today_start"], today["today_start"])
	require.Equal(t, 70., today["today_duration_sum_ms"])
	require.Equal(t, 2., today["today_duration_count"])
	shared := []string{
		"user_id", "today_start", "today_duration_sum_ms", "today_duration_count", "total_api_keys", "active_api_keys",
		"today_requests", "today_input_tokens", "today_output_tokens", "today_cache_creation_tokens",
		"today_cache_read_tokens", "today_tokens", "today_cost", "today_actual_cost", "rpm", "tpm",
	}
	require.Len(t, today, len(shared)+1)
	for _, k := range shared {
		require.Contains(t, full, k)
		require.Equal(t, full[k], today[k], k)
	}
	require.Equal(t, []any{map[string]any{
		"platform": "openai", "today_requests": 4., "today_tokens": 60., "today_actual_cost": 2.25,
	}}, today["by_platform"])
	require.Equal(t, http.StatusBadRequest, userServe(router, "/stats?scope=invalid").Code)
	require.Equal(t, []bool{false, false, true}, repo.todayOnly)
	require.Equal(t, []int64{42, 42, 42}, repo.userIDs)
}

func TestPersonalUsageListExactTotalOption(t *testing.T) {
	repo := &dashboardRefreshRepo{pages: 2}
	router := newDashboardRefreshRouter(repo)
	for _, path := range []string{"/usage?page_size=8", "/usage?page_size=8&exact_total=true"} {
		rec := userServe(router, path)
		require.Equal(t, http.StatusOK, rec.Code)
		require.Contains(t, rec.Body.String(), `"total":9`)
		require.NotContains(t, rec.Body.String(), "has_more")
		require.True(t, repo.filters.ExactTotal)
		require.False(t, repo.filters.SkipTotal)
	}
	for _, tc := range []struct {
		path string
		more bool
	}{
		{"/usage?page_size=8&exact_total=false", true},
		{"/usage?page=2&page_size=8&exact_total=false", false},
	} {
		rec := userServe(router, tc.path)
		require.Equal(t, http.StatusOK, rec.Code)
		var body struct{ Data map[string]any }
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
		require.Equal(t, tc.more, body.Data["has_more"])
		require.NotContains(t, body.Data, "total")
		require.True(t, repo.filters.SkipTotal)
		require.False(t, repo.filters.ExactTotal)
		require.Equal(t, int64(42), repo.filters.UserID)
	}
	require.Equal(t, http.StatusBadRequest, userServe(router, "/usage?exact_total=invalid").Code)
}
