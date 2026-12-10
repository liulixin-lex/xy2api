//go:build unit

package service

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/require"
)

type channelMonitorVirtualRuntimeStub struct{}

func (channelMonitorVirtualRuntimeStub) GetChannelMonitorRuntime(context.Context) ChannelMonitorRuntime {
	return ChannelMonitorRuntime{Enabled: true, Mode: ChannelMonitorModeV1}
}

type channelMonitorSimulationRepoStub struct {
	ChannelMonitorRepository
	monitor *ChannelMonitor
	rows    []*ChannelMonitorHistoryRow
	err     error
}

func (r *channelMonitorSimulationRepoStub) GetByID(_ context.Context, id int64) (*ChannelMonitor, error) {
	if r.monitor == nil || r.monitor.ID != id {
		return nil, ErrChannelMonitorNotFound
	}
	monitor := *r.monitor
	return &monitor, nil
}

func (r *channelMonitorSimulationRepoStub) InsertHistoryBatch(_ context.Context, rows []*ChannelMonitorHistoryRow) error {
	if r.err != nil {
		return r.err
	}
	r.rows = append(r.rows, rows...)
	return nil
}

func TestGenerateNormalSimulationWritesTwentyOrderedOperationalSamples(t *testing.T) {
	repo := &channelMonitorSimulationRepoStub{monitor: &ChannelMonitor{ID: 42, PrimaryModel: "gpt-6.2-sol"}}
	svc := NewChannelMonitorService(repo, nil)

	results, err := svc.GenerateNormalSimulation(context.Background(), 42)
	require.NoError(t, err)
	require.Len(t, results, 20)
	require.Len(t, repo.rows, 20)
	for i, result := range results {
		require.Equal(t, "gpt-6.2-sol", result.Model)
		require.Equal(t, MonitorStatusOperational, result.Status)
		require.NotNil(t, result.LatencyMs)
		require.GreaterOrEqual(t, *result.LatencyMs, 1000)
		require.LessOrEqual(t, *result.LatencyMs, 3000)
		require.Equal(t, int64(42), repo.rows[i].MonitorID)
		require.Equal(t, result.CheckedAt, repo.rows[i].CheckedAt)
		if i > 0 {
			require.True(t, results[i-1].CheckedAt.Before(result.CheckedAt))
		}
	}
}

func TestGenerateDegradedSimulationWritesOneDegradedSample(t *testing.T) {
	repo := &channelMonitorSimulationRepoStub{monitor: &ChannelMonitor{ID: 7, PrimaryModel: "claude-opus"}}
	svc := NewChannelMonitorService(repo, nil)

	results, err := svc.GenerateDegradedSimulation(context.Background(), 7)
	require.NoError(t, err)
	require.Len(t, results, 1)
	require.Len(t, repo.rows, 1)
	require.Equal(t, MonitorStatusDegraded, results[0].Status)
	require.Equal(t, "claude-opus", results[0].Model)
	require.NotNil(t, results[0].LatencyMs)
	require.GreaterOrEqual(t, *results[0].LatencyMs, 10000)
	require.LessOrEqual(t, *results[0].LatencyMs, 20000)
}

func TestGenerateSimulationRejectsMissingMonitorOrPrimaryModelAndReturnsWriteError(t *testing.T) {
	svc := NewChannelMonitorService(&channelMonitorSimulationRepoStub{}, nil)
	_, err := svc.GenerateDegradedSimulation(context.Background(), 1)
	require.ErrorIs(t, err, ErrChannelMonitorNotFound)

	repo := &channelMonitorSimulationRepoStub{monitor: &ChannelMonitor{ID: 2}}
	svc = NewChannelMonitorService(repo, nil)
	_, err = svc.GenerateNormalSimulation(context.Background(), 2)
	require.ErrorIs(t, err, ErrChannelMonitorMissingPrimaryModel)

	writeErr := errors.New("write failed")
	repo = &channelMonitorSimulationRepoStub{monitor: &ChannelMonitor{ID: 3, PrimaryModel: "model"}, err: writeErr}
	svc = NewChannelMonitorService(repo, nil)
	_, err = svc.GenerateNormalSimulation(context.Background(), 3)
	require.ErrorIs(t, err, writeErr)
}

func TestVirtualManualRunWritesConfiguredNormalSampleForEveryCheckMode(t *testing.T) {
	for _, checkMode := range []string{MonitorCheckModeProbe, MonitorCheckModeQuota, MonitorCheckModeQuotaProbe} {
		t.Run(checkMode, func(t *testing.T) {
			monitor := &ChannelMonitor{
				ID:                   42,
				PrimaryModel:         "gpt-6.2-sol",
				CheckMode:            checkMode,
				VirtualEnabled:       true,
				VirtualLatencyMinMs:  1234,
				VirtualLatencyMaxMs:  1234,
			}
			repo := &channelMonitorSimulationRepoStub{monitor: monitor}
			svc := NewChannelMonitorService(repo, nil)
			svc.SetRuntimeReader(channelMonitorVirtualRuntimeStub{})

			results, err := svc.RunCheckManual(context.Background(), monitor.ID)

			require.NoError(t, err)
			require.Len(t, results, 1)
			require.Equal(t, MonitorStatusOperational, results[0].Status)
			require.Equal(t, "gpt-6.2-sol", results[0].Model)
			require.Equal(t, 1234, *results[0].LatencyMs)
			require.Equal(t, "Generated virtual monitor sample", results[0].Message)
			require.Len(t, repo.rows, 1)
			require.Equal(t, MonitorStatusOperational, repo.rows[0].Status)
			require.Nil(t, repo.rows[0].Quota)
		})
	}
}

func TestVirtualLatencyRangeValidation(t *testing.T) {
	require.NoError(t, validateVirtualLatencyRange(0, 0))
	require.NoError(t, validateVirtualLatencyRange(1000, 3000))
	require.ErrorIs(t, validateVirtualLatencyRange(3001, 3000), ErrChannelMonitorInvalidVirtualLatencyRange)
	require.ErrorIs(t, validateVirtualLatencyRange(0, maxVirtualLatencyMs+1), ErrChannelMonitorInvalidVirtualLatencyRange)
}
