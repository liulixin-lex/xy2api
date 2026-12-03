package admin

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/operatoraccess"
	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// Round 17 review: the snapshot's stats section and dashboard:view, the rates read under usage:view, cache keys with
// fractional seconds and the timezone, and the echoed end_date of a window.

type reviewDashboardRepo struct {
	service.UsageLogRepository
	statsCalls, trendCalls, modelCalls int
	rates                              *usagestats.UsageRates
	ratesUserIDs                       []int64
}

func (r *reviewDashboardRepo) GetDashboardStats(context.Context) (*usagestats.DashboardStats, error) {
	r.statsCalls++
	return &usagestats.DashboardStats{TotalUsers: 42, Rpm: 9, Tpm: 900}, nil
}

func (r *reviewDashboardRepo) GetUsageTrendWithUsageFilters(context.Context, time.Time, time.Time, string, usagestats.UsageLogFilters) ([]usagestats.TrendDataPoint, error) {
	r.trendCalls++
	return []usagestats.TrendDataPoint{{Date: "2026-12-02 10:00", Requests: 3}}, nil
}

func (r *reviewDashboardRepo) GetModelStatsWithUsageFiltersBySource(context.Context, time.Time, time.Time, usagestats.UsageLogFilters, string) ([]usagestats.ModelStat, error) {
	r.modelCalls++
	return []usagestats.ModelStat{{Model: "m", Requests: 3}}, nil
}

func (r *reviewDashboardRepo) GetUserBreakdownStats(context.Context, time.Time, time.Time, usagestats.UserBreakdownDimension, int) ([]usagestats.UserBreakdownItem, error) {
	return []usagestats.UserBreakdownItem{}, nil
}

func (r *reviewDashboardRepo) GetRecentRates(_ context.Context, userID int64) (*usagestats.UsageRates, error) {
	r.ratesUserIDs = append(r.ratesUserIDs, userID)
	return r.rates, nil
}

// operatorRouter serves path through AdminPermission (the catalog) as an operator holding perms; perms nil serves it
// as a super admin (no operator scope; AdminPermission is skipped, it only lets the admin role through).
func operatorRouter(perms map[operatoraccess.Module]operatoraccess.Level, path string, h gin.HandlerFunc) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	if perms == nil {
		router.GET(path, h)
		return router
	}
	router.Use(func(c *gin.Context) {
		scope := &operatoraccess.Scope{UserID: 7, Perms: operatoraccess.Permissions{Modules: perms}}
		c.Request = c.Request.WithContext(operatoraccess.WithScope(c.Request.Context(), scope))
		c.Next()
	})
	router.GET(path, middleware.AdminPermission(), h)
	return router
}

type snapshotBody struct {
	Data struct {
		StartDate string            `json:"start_date"`
		EndDate   string            `json:"end_date"`
		Stats     *json.RawMessage  `json:"stats"`
		Trend     []json.RawMessage `json:"trend"`
		Models    []json.RawMessage `json:"models"`
	} `json:"data"`
}

func decodeSnapshot(t *testing.T, rec *httptest.ResponseRecorder) snapshotBody {
	t.Helper()
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var body snapshotBody
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	return body
}

const snapshotPath = "/api/v1/admin/dashboard/snapshot-v2"

var (
	usageOnly     = map[operatoraccess.Module]operatoraccess.Level{operatoraccess.ModuleUsage: operatoraccess.LevelView}
	dashboardOnly = map[operatoraccess.Module]operatoraccess.Level{operatoraccess.ModuleDashboard: operatoraccess.LevelView}
)

func TestSnapshotV2StatsRequireDashboardView(t *testing.T) {
	// Each case its own window: the snapshot cache is package-wide.
	cases := []struct {
		name      string
		perms     map[operatoraccess.Module]operatoraccess.Level
		window    string
		wantStats bool
	}{
		{"usage:view only", usageOnly, "2026-11-02T01:00:00Z", false},
		{"usage:view + dashboard:view", map[operatoraccess.Module]operatoraccess.Level{operatoraccess.ModuleUsage: operatoraccess.LevelView, operatoraccess.ModuleDashboard: operatoraccess.LevelView}, "2026-11-02T02:00:00Z", true},
		{"dashboard:view only", dashboardOnly, "2026-11-02T03:00:00Z", true},
		{"super admin", nil, "2026-11-02T04:00:00Z", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := &reviewDashboardRepo{}
			h := NewDashboardHandler(service.NewDashboardService(repo, nil, nil, nil), nil)
			start := mustRFC3339(t, tc.window)
			// include_stats is left at its default (true), as a caller that does not ask for it explicitly would.
			rec := serve(operatorRouter(tc.perms, snapshotPath, h.GetSnapshotV2), snapshotPath+"?"+windowQuery(
				"start_time", start.Format(time.RFC3339), "end_time", start.Add(time.Hour).Format(time.RFC3339)))
			body := decodeSnapshot(t, rec)
			require.Equal(t, tc.wantStats, body.Data.Stats != nil, rec.Body.String())
			if tc.wantStats {
				require.Equal(t, 1, repo.statsCalls)
			} else {
				require.Zero(t, repo.statsCalls, "the dashboard stats are not even read")
			}
			// The usage sections stay.
			require.Len(t, body.Data.Trend, 1)
			require.Len(t, body.Data.Models, 1)
		})
	}
}

func TestSnapshotV2UsageOnlyCallerNeverGetsCachedStats(t *testing.T) {
	repo := &reviewDashboardRepo{}
	h := NewDashboardHandler(service.NewDashboardService(repo, nil, nil, nil), nil)
	q := snapshotPath + "?" + windowQuery("start_time", "2026-11-03T01:00:00Z", "end_time", "2026-11-03T02:00:00Z", "include_stats", "true")

	// A dashboard viewer fills the cache for this exact query first.
	body := decodeSnapshot(t, serve(operatorRouter(dashboardOnly, snapshotPath, h.GetSnapshotV2), q))
	require.NotNil(t, body.Data.Stats)

	body = decodeSnapshot(t, serve(operatorRouter(usageOnly, snapshotPath, h.GetSnapshotV2), q))
	require.Nil(t, body.Data.Stats, "a usage-only operator must not be served the cached stats")
	require.Len(t, body.Data.Trend, 1)
}

func TestDashboardStatsStillDeniedToUsageOnly(t *testing.T) {
	repo := &reviewDashboardRepo{}
	h := NewDashboardHandler(service.NewDashboardService(repo, nil, nil, nil), nil)
	const path = "/api/v1/admin/dashboard/stats"
	rec := serve(operatorRouter(usageOnly, path, h.GetStats), path)
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
}

func TestAdminUsageRatesUnderUsageView(t *testing.T) {
	prev := usageRatesCache
	usageRatesCache = newSnapshotCache(10 * time.Second)
	t.Cleanup(func() { usageRatesCache = prev })

	repo := &reviewDashboardRepo{rates: &usagestats.UsageRates{RPM: 12, TPM: 3400}}
	h := NewUsageHandler(service.NewUsageService(repo, nil, nil, nil), nil, nil, nil)
	const path = "/api/v1/admin/usage/rates"

	rec := serve(operatorRouter(usageOnly, path, h.Rates), path)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var body struct {
		Data map[string]int64 `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.Equal(t, map[string]int64{"rpm": 12, "tpm": 3400}, body.Data)
	require.Equal(t, []int64{0}, repo.ratesUserIDs, "site-wide")

	// Shared for a few seconds: a second page does not read again.
	rec = serve(operatorRouter(nil, path, h.Rates), path)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Len(t, repo.ratesUserIDs, 1)

	// dashboard:view alone does not open the usage module's read.
	rec = serve(operatorRouter(dashboardOnly, path, h.Rates), path)
	require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
}

func TestCacheKeysKeepFractionalSeconds(t *testing.T) {
	a := mustRFC3339(t, "2026-11-04T01:00:00.100Z")
	b := mustRFC3339(t, "2026-11-04T01:00:00.900Z")
	end := a.Add(24 * time.Hour)
	endB := b.Add(24 * time.Hour)
	require.NotEqual(t,
		usageStatsCacheKey(usagestats.UsageLogFilters{StartTime: &a, EndTime: &end}),
		usageStatsCacheKey(usagestats.UsageLogFilters{StartTime: &b, EndTime: &endB}))

	// Through the handlers: two windows within one second are two reads.
	repo := &reviewDashboardRepo{}
	h := NewDashboardHandler(service.NewDashboardService(repo, nil, nil, nil), nil)
	for _, start := range []time.Time{a, b} {
		rec := serve(operatorRouter(nil, "/admin/dashboard/models", h.GetModelStats), "/admin/dashboard/models?"+windowQuery(
			"start_time", start.Format(time.RFC3339Nano), "end_time", start.Add(24*time.Hour).Format(time.RFC3339Nano)))
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	}
	require.Equal(t, 2, repo.modelCalls, "the nested model cache must not merge the two windows")

	for _, start := range []time.Time{a, b} {
		rec := serve(operatorRouter(nil, snapshotPath, h.GetSnapshotV2), snapshotPath+"?"+windowQuery(
			"start_time", start.Format(time.RFC3339Nano), "end_time", start.Add(2*time.Hour).Format(time.RFC3339Nano),
			"include_stats", "false", "include_model_stats", "false", "granularity", "hour"))
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	}
	require.Equal(t, 2, repo.trendCalls, "the snapshot and nested trend caches must not merge the two windows")
}

func TestSnapshotV2CacheKeyCarriesTimezone(t *testing.T) {
	repo := &reviewDashboardRepo{}
	h := NewDashboardHandler(service.NewDashboardService(repo, nil, nil, nil), nil)
	router := operatorRouter(nil, snapshotPath, h.GetSnapshotV2)
	// 03:00–05:00 UTC on Nov 5 is 19:00–21:00 on Nov 4 in Los Angeles.
	window := []string{"start_time", "2026-11-05T03:00:00Z", "end_time", "2026-11-05T05:00:00Z", "include_stats", "false"}

	body := decodeSnapshot(t, serve(router, snapshotPath+"?"+windowQuery(append(window, "timezone", "UTC")...)))
	require.Equal(t, "2026-11-05", body.Data.StartDate)
	require.Equal(t, "2026-11-05", body.Data.EndDate)

	body = decodeSnapshot(t, serve(router, snapshotPath+"?"+windowQuery(append(window, "timezone", "America/Los_Angeles")...)))
	require.Equal(t, "2026-11-04", body.Data.StartDate, "the Los Angeles request must not reuse the UTC labels")
	require.Equal(t, "2026-11-04", body.Data.EndDate)
}

func TestWindowEchoedEndDateNeverBeforeStartDate(t *testing.T) {
	repo := &reviewDashboardRepo{}
	h := NewDashboardHandler(service.NewDashboardService(repo, nil, nil, nil), nil)
	// Half an hour just after midnight in Shanghai: end - 24h was the day before the start.
	window := []string{"start_time", "2026-11-06T00:30:00+08:00", "end_time", "2026-11-06T01:00:00+08:00", "timezone", "Asia/Shanghai"}

	for _, tc := range []struct {
		path string
		h    gin.HandlerFunc
		q    []string
	}{
		{snapshotPath, h.GetSnapshotV2, []string{"include_stats", "false", "include_model_stats", "false"}},
		{"/admin/dashboard/models", h.GetModelStats, nil},
		{"/admin/dashboard/user-breakdown", h.GetUserBreakdown, []string{"model", "m"}},
	} {
		rec := serve(operatorRouter(nil, tc.path, tc.h), tc.path+"?"+windowQuery(append(append([]string{}, window...), tc.q...)...))
		require.Equal(t, http.StatusOK, rec.Code, "%s: %s", tc.path, rec.Body.String())
		var body struct {
			Data struct {
				StartDate string `json:"start_date"`
				EndDate   string `json:"end_date"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
		require.Equal(t, "2026-11-06", body.Data.StartDate, tc.path)
		require.Equal(t, "2026-11-06", body.Data.EndDate, tc.path)
	}

	// Date ranges keep echoing end_date.
	rec := serve(operatorRouter(nil, "/admin/dashboard/models", h.GetModelStats), "/admin/dashboard/models?"+windowQuery(
		"start_date", "2026-03-28", "end_date", "2026-03-29", "timezone", "Europe/Madrid"))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), `"end_date":"2026-03-29"`)
}
