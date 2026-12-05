package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
	middleware2 "github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// Round 17 review: the user usage page reads its RPM / TPM from GET /usage/rates (its own 5-minute figures, without the
// lifetime totals of the dashboard stats), and a window's echoed end_date is never before its start_date.

type userRatesRepo struct {
	userWindowRepo
	userIDs        []int64
	dashboardReads int
}

func (r *userRatesRepo) GetRecentRates(_ context.Context, userID int64) (*usagestats.UsageRates, error) {
	r.userIDs = append(r.userIDs, userID)
	return &usagestats.UsageRates{RPM: 4, TPM: 1200}, nil
}

func (r *userRatesRepo) GetUserDashboardStats(context.Context, int64, bool) (*usagestats.UserDashboardSnapshot, error) {
	r.dashboardReads++
	return &usagestats.UserDashboardSnapshot{}, nil
}

func TestUserUsageRatesAreTheCallersOwn(t *testing.T) {
	gin.SetMode(gin.TestMode)
	repo := &userRatesRepo{}
	h := NewUsageHandler(service.NewUsageService(repo, nil, nil, nil), nil, nil, nil)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(string(middleware2.ContextKeyUser), middleware2.AuthSubject{UserID: 7})
		c.Next()
	})
	router.GET("/usage/rates", h.Rates)

	rec := userServe(router, "/usage/rates")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var body struct {
		Data map[string]int64 `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.Equal(t, map[string]int64{"rpm": 4, "tpm": 1200}, body.Data)
	require.Equal(t, []int64{7}, repo.userIDs, "scoped to the caller, never site-wide (0)")
	require.Zero(t, repo.dashboardReads, "the lifetime dashboard stats are not read")
}

func TestUserUsageRatesRequireAuth(t *testing.T) {
	gin.SetMode(gin.TestMode)
	repo := &userRatesRepo{}
	h := NewUsageHandler(service.NewUsageService(repo, nil, nil, nil), nil, nil, nil)
	router := gin.New()
	router.GET("/usage/rates", h.Rates)
	rec := userServe(router, "/usage/rates")
	require.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())
	require.Empty(t, repo.userIDs)
}

func TestUserWindowEchoedEndDateNeverBeforeStartDate(t *testing.T) {
	repo, ops := &userWindowRepo{}, &userWindowOpsRepo{}
	router := newUserWindowRouter(repo, ops)
	router.GET("/usage/dashboard/trend", NewUsageHandler(service.NewUsageService(repo, nil, nil, nil), nil, nil, nil).DashboardTrend)
	// Half an hour just after midnight in Shanghai: end - 24h was the day before the start.
	q := userWindowQuery("start_time", "2026-11-06T00:30:00+08:00", "end_time", "2026-11-06T01:00:00+08:00", "timezone", "Asia/Shanghai")
	for _, path := range []string{"/usage/dashboard/trend", "/usage/dashboard/models", "/usage/dashboard/snapshot-v2"} {
		rec := userServe(router, path+"?"+q)
		require.Equal(t, http.StatusOK, rec.Code, "%s: %s", path, rec.Body.String())
		var body struct {
			Data struct {
				StartDate string `json:"start_date"`
				EndDate   string `json:"end_date"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
		require.Equal(t, "2026-11-06", body.Data.StartDate, path)
		require.Equal(t, "2026-11-06", body.Data.EndDate, path)
	}
}
