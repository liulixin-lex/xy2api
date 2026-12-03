package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/handler/admin"
	"github.com/liulixin-lex/xy2api/internal/pkg/pagination"
	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
	middleware2 "github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// Round 17: the user usage page's rolling "last 24 hours" sends start_time / end_time (RFC3339) instead of the dates.
// They take precedence over start_date / end_date; the dates alone are read exactly as before.

type userWindowRepo struct {
	service.UsageLogRepository
	list, stats                  usagestats.UsageLogFilters
	modelStart, modelEnd         time.Time
	groupStart, groupEnd         time.Time
	trendStart, trendEnd         time.Time
	listCalls, statsCalls, reads int
}

func (r *userWindowRepo) ListWithFilters(_ context.Context, params pagination.PaginationParams, filters usagestats.UsageLogFilters) ([]service.UsageLog, *pagination.PaginationResult, error) {
	r.listCalls++
	r.list = filters
	return []service.UsageLog{}, &pagination.PaginationResult{Page: params.Page, PageSize: params.PageSize}, nil
}

func (r *userWindowRepo) GetStatsWithFilters(_ context.Context, filters usagestats.UsageLogFilters) (*usagestats.UsageStats, error) {
	r.statsCalls++
	r.stats = filters
	return &usagestats.UsageStats{}, nil
}

func (r *userWindowRepo) GetModelStatsWithUsageFiltersBySource(_ context.Context, start, end time.Time, _ usagestats.UsageLogFilters, _ string) ([]usagestats.ModelStat, error) {
	r.reads++
	r.modelStart, r.modelEnd = start, end
	return []usagestats.ModelStat{}, nil
}

func (r *userWindowRepo) GetGroupStatsWithUsageFilters(_ context.Context, start, end time.Time, _ usagestats.UsageLogFilters) ([]usagestats.GroupStat, error) {
	r.reads++
	r.groupStart, r.groupEnd = start, end
	return []usagestats.GroupStat{}, nil
}

func (r *userWindowRepo) GetUsageTrendWithUsageFilters(_ context.Context, start, end time.Time, _ string, _ usagestats.UsageLogFilters) ([]usagestats.TrendDataPoint, error) {
	r.reads++
	r.trendStart, r.trendEnd = start, end
	return []usagestats.TrendDataPoint{}, nil
}

// The error view's switch on; only GetMultiple is read.
type userWindowSettings struct{ service.SettingRepository }

func (userWindowSettings) GetMultiple(_ context.Context, keys []string) (map[string]string, error) {
	out := map[string]string{}
	for _, k := range keys {
		if k == service.SettingKeyAllowUserViewErrorRequests {
			out[k] = "true"
		}
	}
	return out, nil
}

type userWindowOpsRepo struct {
	service.OpsRepository
	filter *service.OpsErrorLogFilter
}

func (r *userWindowOpsRepo) ListErrorLogs(_ context.Context, f *service.OpsErrorLogFilter) (*service.OpsErrorLogList, error) {
	r.filter = f
	return &service.OpsErrorLogList{Page: f.Page, PageSize: f.PageSize}, nil
}

func newUserWindowRouter(repo *userWindowRepo, ops *userWindowOpsRepo) *gin.Engine {
	gin.SetMode(gin.TestMode)
	settings := service.NewSettingService(userWindowSettings{}, nil)
	opsSvc := service.NewOpsService(ops, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
	h := NewUsageHandler(service.NewUsageService(repo, nil, nil, nil), nil, opsSvc, settings)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(string(middleware2.ContextKeyUser), middleware2.AuthSubject{UserID: 7})
		c.Next()
	})
	router.GET("/usage", h.List)
	router.GET("/usage/stats", h.Stats)
	router.GET("/usage/errors", h.ListErrors)
	router.GET("/usage/dashboard/models", h.DashboardModels)
	router.GET("/usage/dashboard/snapshot-v2", h.DashboardSnapshotV2)
	return router
}

func userWindowQuery(pairs ...string) string {
	q := url.Values{}
	for i := 0; i+1 < len(pairs); i += 2 {
		q.Set(pairs[i], pairs[i+1])
	}
	return q.Encode()
}

func userServe(router *gin.Engine, path string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec
}

func at(t *testing.T, s string) time.Time {
	t.Helper()
	v, err := time.Parse(time.RFC3339Nano, s)
	require.NoError(t, err)
	return v
}

func TestUserUsageReads_TimeWindow(t *testing.T) {
	repo, ops := &userWindowRepo{}, &userWindowOpsRepo{}
	router := newUserWindowRouter(repo, ops)
	window := []string{"start_time", "2026-12-02T10:15:00+08:00", "end_time", "2026-12-03T02:15:00.250Z", "timezone", "Asia/Shanghai"}
	start, end := at(t, "2026-12-02T02:15:00Z"), at(t, "2026-12-03T02:15:00.250Z")

	rec := userServe(router, "/usage?"+userWindowQuery(window...))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.list.StartTime.Equal(start))
	require.True(t, repo.list.EndTime.Equal(end))
	require.Equal(t, int64(7), repo.list.UserID)
	require.Equal(t, "Asia/Shanghai", repo.list.StartTime.Location().String())

	rec = userServe(router, "/usage/stats?"+userWindowQuery(window...))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.stats.StartTime.Equal(start))
	require.True(t, repo.stats.EndTime.Equal(end))

	rec = userServe(router, "/usage/dashboard/models?"+userWindowQuery(window...))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.modelStart.Equal(start))
	require.True(t, repo.modelEnd.Equal(end))

	rec = userServe(router, "/usage/dashboard/snapshot-v2?"+userWindowQuery(append(window, "include_trend", "false", "include_model_stats", "false", "include_group_stats", "true")...))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.groupStart.Equal(start))
	require.True(t, repo.groupEnd.Equal(end))

	rec = userServe(router, "/usage/errors?"+userWindowQuery(window...))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.NotNil(t, ops.filter)
	require.True(t, ops.filter.StartTime.Equal(start))
	require.True(t, ops.filter.EndTime.Equal(end))
}

func TestUserUsageReads_TimeWindowTakesPrecedenceOverDates(t *testing.T) {
	repo, ops := &userWindowRepo{}, &userWindowOpsRepo{}
	router := newUserWindowRouter(repo, ops)
	q := userWindowQuery("start_date", "2026-11-01", "end_date", "2026-11-30", "timezone", "UTC",
		"start_time", "2026-12-02T06:00:00Z", "end_time", "2026-12-03T06:00:00Z")

	for _, path := range []string{"/usage", "/usage/stats", "/usage/errors"} {
		rec := userServe(router, path+"?"+q)
		require.Equal(t, http.StatusOK, rec.Code, "%s: %s", path, rec.Body.String())
	}
	require.True(t, repo.list.StartTime.Equal(at(t, "2026-12-02T06:00:00Z")))
	require.True(t, repo.list.EndTime.Equal(at(t, "2026-12-03T06:00:00Z")))
	require.True(t, repo.stats.StartTime.Equal(at(t, "2026-12-02T06:00:00Z")))
	require.True(t, repo.stats.EndTime.Equal(at(t, "2026-12-03T06:00:00Z")))
	require.True(t, ops.filter.StartTime.Equal(at(t, "2026-12-02T06:00:00Z")))
	require.True(t, ops.filter.EndTime.Equal(at(t, "2026-12-03T06:00:00Z")))
}

func TestUserUsageReads_TimeWindowRejectsBadInput(t *testing.T) {
	cases := map[string][]string{
		"start not RFC3339":  {"start_time", "1733190900", "end_time", "2026-12-03T10:15:00Z"},
		"end not RFC3339":    {"start_time", "2026-12-02T10:15:00Z", "end_time", "2026-12-03T10:15"},
		"start only":         {"start_time", "2026-12-02T10:15:00Z"},
		"end only":           {"end_time", "2026-12-03T10:15:00Z", "start_date", "2026-12-01"},
		"end before start":   {"start_time", "2026-12-03T10:15:00Z", "end_time", "2026-12-02T10:15:00Z"},
		"end equal to start": {"start_time", "2026-12-03T10:15:00Z", "end_time", "2026-12-03T10:15:00Z"},
	}
	paths := []string{"/usage", "/usage/stats", "/usage/errors", "/usage/dashboard/models", "/usage/dashboard/snapshot-v2"}
	for name, pairs := range cases {
		for _, path := range paths {
			repo, ops := &userWindowRepo{}, &userWindowOpsRepo{}
			rec := userServe(newUserWindowRouter(repo, ops), path+"?"+userWindowQuery(pairs...))
			require.Equal(t, http.StatusBadRequest, rec.Code, "%s %s: %s", name, path, rec.Body.String())
			require.Zero(t, repo.listCalls+repo.statsCalls+repo.reads, "%s %s: nothing is read", name, path)
			require.Nil(t, ops.filter, "%s %s: nothing is read", name, path)
		}
	}
}

func TestUserUsageReads_DateParamsUnchanged(t *testing.T) {
	repo, ops := &userWindowRepo{}, &userWindowOpsRepo{}
	router := newUserWindowRouter(repo, ops)
	q := userWindowQuery("start_date", "2026-12-01", "end_date", "2026-12-03", "timezone", "Asia/Shanghai")
	start, end := at(t, "2026-12-01T00:00:00+08:00"), at(t, "2026-12-04T00:00:00+08:00")

	for _, path := range []string{"/usage", "/usage/stats", "/usage/errors", "/usage/dashboard/models"} {
		rec := userServe(router, path+"?"+q)
		require.Equal(t, http.StatusOK, rec.Code, "%s: %s", path, rec.Body.String())
	}
	require.True(t, repo.list.StartTime.Equal(start))
	require.True(t, repo.list.EndTime.Equal(end))
	require.True(t, repo.stats.StartTime.Equal(start))
	require.True(t, repo.stats.EndTime.Equal(end))
	require.True(t, repo.modelStart.Equal(start))
	require.True(t, repo.modelEnd.Equal(end))
	require.True(t, ops.filter.StartTime.Equal(start))
	require.True(t, ops.filter.EndTime.Equal(end))

	// The page's 24-hour trend keeps asking by dates: yesterday + today, whole hours.
	rec := userServe(router, "/usage/dashboard/snapshot-v2?"+userWindowQuery("start_date", "2026-12-02", "end_date", "2026-12-03",
		"timezone", "UTC", "granularity", "hour", "include_model_stats", "false"))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.trendStart.Equal(at(t, "2026-12-02T00:00:00Z")))
	require.True(t, repo.trendEnd.Equal(at(t, "2026-12-04T00:00:00Z")))

	// No range at all: the list stays open, the errors list too (as before).
	repo.list = usagestats.UsageLogFilters{}
	ops.filter = nil
	require.Equal(t, http.StatusOK, userServe(router, "/usage").Code)
	require.Nil(t, repo.list.StartTime)
	require.Nil(t, repo.list.EndTime)
	require.Equal(t, http.StatusOK, userServe(router, "/usage/errors").Code)
	require.Nil(t, ops.filter.StartTime)
	require.Nil(t, ops.filter.EndTime)

	rec = userServe(router, "/usage?start_date=12/01/2026")
	require.Equal(t, http.StatusBadRequest, rec.Code)
	require.Contains(t, rec.Body.String(), "Invalid start_date format")
}

func TestUsageExportCreate_AcceptsTimeWindow(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := UsageExportHandler{user: &UsageHandler{}, admin: admin.NewUsageHandler(nil, nil, nil, nil)}
	router := gin.New()
	auth := func(c *gin.Context) {
		c.Set(string(middleware2.ContextKeyUser), middleware2.AuthSubject{UserID: 7})
		c.Next()
	}
	router.POST("/api/v1/usage/exports", auth, h.Create)
	router.POST("/api/v1/admin/usage/exports", auth, h.Create)

	for _, path := range []string{"/api/v1/usage/exports", "/api/v1/admin/usage/exports"} {
		// The pair passes the allow-list and reaches the range parser: an inverted window is the parser's 400, not
		// "Unsupported export parameter" (a valid one goes on to the export engine).
		body := `{"start_time":"2026-12-03T10:15:00Z","end_time":"2026-12-02T10:15:00Z","timezone":"UTC"}`
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
		require.Equal(t, http.StatusBadRequest, rec.Code, path)
		require.Contains(t, rec.Body.String(), "end_time must be after start_time", path)
		require.NotContains(t, rec.Body.String(), "Unsupported export parameter", path)

		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"start_time":"2026-12-03","end_time":"2026-12-04T00:00:00Z"}`)))
		require.Equal(t, http.StatusBadRequest, rec.Code, path)
		require.Contains(t, rec.Body.String(), "Invalid start_time format", path)
	}
}
