//go:build unit

package admin

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

type channelMonitorSimulationHandlerRepoStub struct {
	service.ChannelMonitorRepository
	monitor *service.ChannelMonitor
	rows    []*service.ChannelMonitorHistoryRow
}

func (r *channelMonitorSimulationHandlerRepoStub) GetByID(_ context.Context, id int64) (*service.ChannelMonitor, error) {
	if r.monitor == nil || r.monitor.ID != id {
		return nil, service.ErrChannelMonitorNotFound
	}
	monitor := *r.monitor
	return &monitor, nil
}

func (r *channelMonitorSimulationHandlerRepoStub) InsertHistoryBatch(_ context.Context, rows []*service.ChannelMonitorHistoryRow) error {
	r.rows = append(r.rows, rows...)
	return nil
}

func TestChannelMonitorSimulationHandlersGenerateSamplesAndRejectInvalidID(t *testing.T) {
	gin.SetMode(gin.TestMode)
	repo := &channelMonitorSimulationHandlerRepoStub{monitor: &service.ChannelMonitor{ID: 42, PrimaryModel: "gpt-6.2-sol"}}
	handler := NewChannelMonitorHandler(service.NewChannelMonitorService(repo, nil))
	router := gin.New()
	router.POST("/admin/channel-monitors/:id/simulations/normal-batch", handler.GenerateNormalSimulation)
	router.POST("/admin/channel-monitors/:id/simulations/degraded-session", handler.GenerateDegradedSimulation)

	normal := httptest.NewRecorder()
	router.ServeHTTP(normal, httptest.NewRequest(http.MethodPost, "/admin/channel-monitors/42/simulations/normal-batch", nil))
	require.Equal(t, http.StatusOK, normal.Code)
	require.Contains(t, normal.Body.String(), `"count":20`)
	require.Contains(t, normal.Body.String(), `"status":"operational"`)
	require.Len(t, repo.rows, 20)

	degraded := httptest.NewRecorder()
	router.ServeHTTP(degraded, httptest.NewRequest(http.MethodPost, "/admin/channel-monitors/42/simulations/degraded-session", nil))
	require.Equal(t, http.StatusOK, degraded.Code)
	require.Contains(t, degraded.Body.String(), `"count":1`)
	require.Contains(t, degraded.Body.String(), `"status":"degraded"`)
	require.Len(t, repo.rows, 21)

	invalid := httptest.NewRecorder()
	router.ServeHTTP(invalid, httptest.NewRequest(http.MethodPost, "/admin/channel-monitors/not-an-id/simulations/normal-batch", nil))
	require.Equal(t, http.StatusBadRequest, invalid.Code)
	require.True(t, strings.Contains(invalid.Body.String(), "INVALID_MONITOR_ID"))
	require.Len(t, repo.rows, 21)
}
