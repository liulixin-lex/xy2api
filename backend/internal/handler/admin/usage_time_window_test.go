package admin

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// Round 17: the usage pages' rolling "last 24 hours" sends start_time / end_time (RFC3339) instead of the dates. They
// take precedence over start_date / end_date; the dates alone are read exactly as before.

func windowQuery(pairs ...string) string {
	q := url.Values{}
	for i := 0; i+1 < len(pairs); i += 2 {
		q.Set(pairs[i], pairs[i+1])
	}
	return q.Encode()
}

func mustRFC3339(t *testing.T, s string) time.Time {
	t.Helper()
	v, err := time.Parse(time.RFC3339Nano, s)
	require.NoError(t, err)
	return v
}

func serve(router *gin.Engine, path string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec
}

func TestAdminUsageList_TimeWindowWithOffset(t *testing.T) {
	repo := &adminUsageRepoCapture{}
	router := newAdminUsageRequestTypeTestRouter(repo)

	rec := serve(router, "/admin/usage?"+windowQuery(
		"start_time", "2026-12-02T10:15:00+08:00", "end_time", "2026-12-03T10:15:00+08:00", "timezone", "Asia/Shanghai"))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.NotNil(t, repo.listFilters.StartTime)
	require.NotNil(t, repo.listFilters.EndTime)
	require.True(t, repo.listFilters.StartTime.Equal(mustRFC3339(t, "2026-12-02T02:15:00Z")))
	require.True(t, repo.listFilters.EndTime.Equal(mustRFC3339(t, "2026-12-03T02:15:00Z")))
	// The instants are read in the user's zone, as the dates are.
	require.Equal(t, "Asia/Shanghai", repo.listFilters.StartTime.Location().String())
}

func TestAdminUsageList_TimeWindowUTCWithMilliseconds(t *testing.T) {
	repo := &adminUsageRepoCapture{}
	router := newAdminUsageRequestTypeTestRouter(repo)

	// What the browser's Date.toISOString() sends.
	rec := serve(router, "/admin/usage?"+windowQuery("start_time", "2026-12-02T02:15:07.123Z", "end_time", "2026-12-03T02:15:07.123Z"))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.listFilters.StartTime.Equal(mustRFC3339(t, "2026-12-02T02:15:07.123Z")))
	require.True(t, repo.listFilters.EndTime.Equal(mustRFC3339(t, "2026-12-03T02:15:07.123Z")))
}

func TestAdminUsageStats_TimeWindow(t *testing.T) {
	repo := &adminUsageRepoCapture{}
	router := newAdminUsageRequestTypeTestRouter(repo)

	rec := serve(router, "/admin/usage/stats?"+windowQuery(
		"start_time", "2026-12-02T03:00:00Z", "end_time", "2026-12-03T03:00:00Z", "nocache", "1"))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.statsFilters.StartTime.Equal(mustRFC3339(t, "2026-12-02T03:00:00Z")))
	require.True(t, repo.statsFilters.EndTime.Equal(mustRFC3339(t, "2026-12-03T03:00:00Z")))
}

func TestAdminUsageList_TimeWindowTakesPrecedenceOverDates(t *testing.T) {
	repo := &adminUsageRepoCapture{}
	router := newAdminUsageRequestTypeTestRouter(repo)

	rec := serve(router, "/admin/usage?"+windowQuery(
		"start_date", "2026-11-01", "end_date", "2026-11-30", "timezone", "UTC",
		"start_time", "2026-12-02T04:30:00Z", "end_time", "2026-12-03T04:30:00Z"))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.listFilters.StartTime.Equal(mustRFC3339(t, "2026-12-02T04:30:00Z")))
	require.True(t, repo.listFilters.EndTime.Equal(mustRFC3339(t, "2026-12-03T04:30:00Z")))
}

func TestAdminUsageList_TimeWindowRejectsBadInput(t *testing.T) {
	cases := map[string][]string{
		"start not RFC3339":  {"start_time", "2026-12-02 10:15", "end_time", "2026-12-03T10:15:00Z"},
		"end not RFC3339":    {"start_time", "2026-12-02T10:15:00Z", "end_time", "2026-12-03"},
		"start only":         {"start_time", "2026-12-02T10:15:00Z"},
		"end only":           {"end_time", "2026-12-03T10:15:00Z"},
		"end before start":   {"start_time", "2026-12-03T10:15:00Z", "end_time", "2026-12-02T10:15:00Z"},
		"end equal to start": {"start_time", "2026-12-03T10:15:00Z", "end_time", "2026-12-03T18:15:00+08:00"},
		"bad window + dates": {"start_date", "2026-12-01", "end_date", "2026-12-03", "start_time", "yesterday", "end_time", "now"},
	}
	for name, pairs := range cases {
		t.Run(name, func(t *testing.T) {
			for _, path := range []string{"/admin/usage", "/admin/usage/stats"} {
				repo := &adminUsageRepoCapture{}
				router := newAdminUsageRequestTypeTestRouter(repo)
				rec := serve(router, path+"?"+windowQuery(append(pairs, "nocache", "1")...))
				require.Equal(t, http.StatusBadRequest, rec.Code, "%s: %s", path, rec.Body.String())
				require.Nil(t, repo.listFilters.StartTime, "the list must not be read")
				require.Nil(t, repo.statsFilters.StartTime, "the stats must not be read")
			}
		})
	}
}

func TestAdminUsageList_DateParamsUnchanged(t *testing.T) {
	repo := &adminUsageRepoCapture{}
	router := newAdminUsageRequestTypeTestRouter(repo)

	rec := serve(router, "/admin/usage?"+windowQuery("start_date", "2026-12-01", "end_date", "2026-12-03", "timezone", "Asia/Shanghai"))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	// [start of start_date, start of the day after end_date) in the request's zone.
	require.True(t, repo.listFilters.StartTime.Equal(mustRFC3339(t, "2026-12-01T00:00:00+08:00")))
	require.True(t, repo.listFilters.EndTime.Equal(mustRFC3339(t, "2026-12-04T00:00:00+08:00")))

	rec = serve(router, "/admin/usage?"+windowQuery("start_date", "2026-12-0x"))
	require.Equal(t, http.StatusBadRequest, rec.Code)
	require.Contains(t, rec.Body.String(), "Invalid start_date format")
}

/* ---- the dashboard reads the usage pages share: models, snapshot-v2 (groups), user-breakdown ---- */

type windowDashboardRepo struct {
	service.UsageLogRepository
	modelStart, modelEnd         time.Time
	groupStart, groupEnd         time.Time
	trendStart, trendEnd         time.Time
	breakdownStart, breakdownEnd time.Time
	calls                        int
}

func (r *windowDashboardRepo) GetModelStatsWithUsageFiltersBySource(_ context.Context, start, end time.Time, _ usagestats.UsageLogFilters, _ string) ([]usagestats.ModelStat, error) {
	r.calls++
	r.modelStart, r.modelEnd = start, end
	return []usagestats.ModelStat{}, nil
}

func (r *windowDashboardRepo) GetGroupStatsWithUsageFilters(_ context.Context, start, end time.Time, _ usagestats.UsageLogFilters) ([]usagestats.GroupStat, error) {
	r.calls++
	r.groupStart, r.groupEnd = start, end
	return []usagestats.GroupStat{}, nil
}

func (r *windowDashboardRepo) GetUsageTrendWithUsageFilters(_ context.Context, start, end time.Time, _ string, _ usagestats.UsageLogFilters) ([]usagestats.TrendDataPoint, error) {
	r.calls++
	r.trendStart, r.trendEnd = start, end
	return []usagestats.TrendDataPoint{}, nil
}

func (r *windowDashboardRepo) GetUserBreakdownStats(_ context.Context, start, end time.Time, _ usagestats.UserBreakdownDimension, _ int) ([]usagestats.UserBreakdownItem, error) {
	r.calls++
	r.breakdownStart, r.breakdownEnd = start, end
	return []usagestats.UserBreakdownItem{}, nil
}

func newWindowDashboardRouter(repo *windowDashboardRepo) *gin.Engine {
	gin.SetMode(gin.TestMode)
	h := NewDashboardHandler(service.NewDashboardService(repo, nil, nil, nil), nil)
	router := gin.New()
	router.GET("/admin/dashboard/models", h.GetModelStats)
	router.GET("/admin/dashboard/snapshot-v2", h.GetSnapshotV2)
	router.GET("/admin/dashboard/user-breakdown", h.GetUserBreakdown)
	return router
}

func TestAdminDashboardReads_TimeWindow(t *testing.T) {
	// Distinct windows per read: the handlers' caches are package-wide.
	t.Run("models", func(t *testing.T) {
		repo := &windowDashboardRepo{}
		rec := serve(newWindowDashboardRouter(repo), "/admin/dashboard/models?"+windowQuery(
			"start_date", "2026-12-02", "end_date", "2026-12-03",
			"start_time", "2026-12-02T05:01:00Z", "end_time", "2026-12-03T05:01:00Z"))
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.True(t, repo.modelStart.Equal(mustRFC3339(t, "2026-12-02T05:01:00Z")))
		require.True(t, repo.modelEnd.Equal(mustRFC3339(t, "2026-12-03T05:01:00Z")))
	})
	t.Run("snapshot-v2 groups", func(t *testing.T) {
		repo := &windowDashboardRepo{}
		rec := serve(newWindowDashboardRouter(repo), "/admin/dashboard/snapshot-v2?"+windowQuery(
			"start_time", "2026-12-02T05:02:00Z", "end_time", "2026-12-03T05:02:00Z",
			"include_stats", "false", "include_trend", "false", "include_model_stats", "false", "include_group_stats", "true"))
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.True(t, repo.groupStart.Equal(mustRFC3339(t, "2026-12-02T05:02:00Z")))
		require.True(t, repo.groupEnd.Equal(mustRFC3339(t, "2026-12-03T05:02:00Z")))
	})
	t.Run("user-breakdown", func(t *testing.T) {
		repo := &windowDashboardRepo{}
		rec := serve(newWindowDashboardRouter(repo), "/admin/dashboard/user-breakdown?"+windowQuery(
			"start_time", "2026-12-02T13:03:00+08:00", "end_time", "2026-12-03T13:03:00+08:00", "model", "m"))
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.True(t, repo.breakdownStart.Equal(mustRFC3339(t, "2026-12-02T05:03:00Z")))
		require.True(t, repo.breakdownEnd.Equal(mustRFC3339(t, "2026-12-03T05:03:00Z")))
	})
}

func TestAdminDashboardReads_TimeWindowRejectsBadInput(t *testing.T) {
	for _, path := range []string{"/admin/dashboard/models", "/admin/dashboard/snapshot-v2", "/admin/dashboard/user-breakdown"} {
		for name, pairs := range map[string][]string{
			"bad format": {"start_time", "2026-12-02T05:00:00", "end_time", "2026-12-03T05:00:00Z"},
			"partial":    {"end_time", "2026-12-03T05:00:00Z"},
			"inverted":   {"start_time", "2026-12-03T05:00:00Z", "end_time", "2026-12-02T05:00:00Z"},
		} {
			repo := &windowDashboardRepo{}
			rec := serve(newWindowDashboardRouter(repo), path+"?"+windowQuery(pairs...))
			require.Equal(t, http.StatusBadRequest, rec.Code, "%s %s: %s", path, name, rec.Body.String())
			require.Zero(t, repo.calls, "%s %s: nothing is read", path, name)
		}
	}
}

func TestAdminDashboardReads_DateParamsUnchanged(t *testing.T) {
	repo := &windowDashboardRepo{}
	router := newWindowDashboardRouter(repo)

	rec := serve(router, "/admin/dashboard/models?"+windowQuery("start_date", "2026-10-01", "end_date", "2026-10-02", "timezone", "Asia/Shanghai"))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.modelStart.Equal(mustRFC3339(t, "2026-10-01T00:00:00+08:00")))
	require.True(t, repo.modelEnd.Equal(mustRFC3339(t, "2026-10-03T00:00:00+08:00")))

	// The dashboard's own lenient reading stays: a malformed date still falls back instead of answering 400.
	rec = serve(router, "/admin/dashboard/user-breakdown?"+windowQuery("start_date", "not-a-date", "end_date", "2026-10-02", "timezone", "UTC"))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.breakdownEnd.Equal(mustRFC3339(t, "2026-10-03T00:00:00Z")))

	// The usage pages' 24-hour trend keeps asking by dates (yesterday + today, by hour).
	rec = serve(router, "/admin/dashboard/snapshot-v2?"+windowQuery(
		"start_date", "2026-10-01", "end_date", "2026-10-02", "timezone", "UTC", "granularity", "hour",
		"include_stats", "false", "include_trend", "true", "include_model_stats", "false", "include_group_stats", "false"))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.True(t, repo.trendStart.Equal(mustRFC3339(t, "2026-10-01T00:00:00Z")))
	require.True(t, repo.trendEnd.Equal(mustRFC3339(t, "2026-10-03T00:00:00Z")))
}

func TestSnapshotCacheSetDropsExpiredEntries(t *testing.T) {
	c := newSnapshotCache(time.Millisecond)
	for i := 0; i < 50; i++ {
		c.Set("rolling-"+time.Now().Add(time.Duration(i)*time.Second).Format(time.RFC3339Nano), i)
	}
	time.Sleep(3 * time.Millisecond)
	c.Set("latest", "v")

	c.mu.RLock()
	defer c.mu.RUnlock()
	require.Len(t, c.items, 1, "expired keys that are never read again must not pile up")
	_, ok := c.items["latest"]
	require.True(t, ok)
}
