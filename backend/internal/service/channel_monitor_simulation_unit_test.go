//go:build unit

package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

type channelMonitorVirtualRuntimeStub struct{}

func (channelMonitorVirtualRuntimeStub) GetChannelMonitorRuntime(context.Context) ChannelMonitorRuntime {
	return ChannelMonitorRuntime{Enabled: true, Mode: ChannelMonitorModeV1}
}

type channelMonitorSimulationRepoStub struct {
	ChannelMonitorRepository
	monitor     *ChannelMonitor
	rows        []*ChannelMonitorHistoryRow
	err         error
	pingMissing bool
	pingError   error
	pingQueries int
}

func (r *channelMonitorSimulationRepoStub) GetByID(_ context.Context, id int64) (*ChannelMonitor, error) {
	if r.monitor == nil || r.monitor.ID != id {
		return nil, ErrChannelMonitorNotFound
	}
	monitor := *r.monitor
	return &monitor, nil
}

func (r *channelMonitorSimulationRepoStub) RecentMeasuredPing(context.Context, int64, string, time.Time) (*int, error) {
	r.pingQueries++
	if r.pingError != nil {
		return nil, r.pingError
	}
	if r.pingMissing {
		return nil, nil
	}
	ping := 29
	return &ping, nil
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
	require.Equal(t, 1, repo.pingQueries)
	for i, result := range results {
		require.Equal(t, "gpt-6.2-sol", result.Model)
		require.Equal(t, MonitorStatusOperational, result.Status)
		require.Equal(t, 29, *result.PingLatencyMs)
		require.Equal(t, 29, *repo.rows[i].PingLatencyMs)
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
	require.Equal(t, 29, *results[0].PingLatencyMs)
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
				ID:                  42,
				PrimaryModel:        "gpt-6.2-sol",
				CheckMode:           checkMode,
				VirtualEnabled:      true,
				VirtualLatencyMinMs: 1234,
				VirtualLatencyMaxMs: 1234,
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
			require.Equal(t, 29, *results[0].PingLatencyMs)
			require.Equal(t, 29, *repo.rows[0].PingLatencyMs)
		})
	}
}

func TestVirtualLatencyRangeValidation(t *testing.T) {
	require.NoError(t, validateVirtualLatencyRange(0, 0))
	require.NoError(t, validateVirtualLatencyRange(1000, 3000))
	require.ErrorIs(t, validateVirtualLatencyRange(3001, 3000), ErrChannelMonitorInvalidVirtualLatencyRange)
	require.ErrorIs(t, validateVirtualLatencyRange(0, maxVirtualLatencyMs+1), ErrChannelMonitorInvalidVirtualLatencyRange)
}

func TestGenerateErrorSimulationWritesOneErrorWithoutMeasurements(t *testing.T) {
	repo := &channelMonitorSimulationRepoStub{monitor: &ChannelMonitor{ID: 42, PrimaryModel: "model"}}
	svc := NewChannelMonitorService(repo, nil)
	results, err := svc.GenerateErrorSimulation(context.Background(), 42)
	require.NoError(t, err)
	require.Len(t, results, 1)
	require.Len(t, repo.rows, 1)
	require.Equal(t, MonitorStatusError, results[0].Status)
	require.Equal(t, "model", results[0].Model)
	require.Nil(t, results[0].LatencyMs)
	require.Nil(t, results[0].PingLatencyMs)
	require.Equal(t, MonitorStatusError, repo.rows[0].Status)
	require.Zero(t, repo.pingQueries)
}

func TestGeneratedSamplesWithoutMeasuredPingOrWithReadFailure(t *testing.T) {
	for _, virtual := range []bool{false, true} {
		for _, missing := range []bool{false, true} {
			repo := &channelMonitorSimulationRepoStub{
				monitor:     &ChannelMonitor{ID: 42, PrimaryModel: "model", VirtualEnabled: virtual, VirtualLatencyMinMs: 1000, VirtualLatencyMaxMs: 1000},
				pingMissing: missing,
			}
			if !missing {
				repo.pingError = errors.New("ping lookup failed")
			}
			svc := NewChannelMonitorService(repo, nil)
			svc.SetRuntimeReader(channelMonitorVirtualRuntimeStub{})
			var results []*CheckResult
			var err error
			if virtual {
				results, err = svc.RunCheckManual(context.Background(), 42)
			} else {
				results, err = svc.GenerateNormalSimulation(context.Background(), 42)
			}
			if missing {
				require.NoError(t, err)
				for _, result := range results {
					require.Nil(t, result.PingLatencyMs)
				}
			} else {
				require.ErrorIs(t, err, repo.pingError)
				require.Empty(t, repo.rows)
			}
		}
	}
}

func TestVirtualErrorDoesNotReusePing(t *testing.T) {
	repo := &channelMonitorSimulationRepoStub{monitor: &ChannelMonitor{ID: 42, PrimaryModel: "model", VirtualEnabled: true, VirtualLatencyMinMs: 1000, VirtualLatencyMaxMs: 1000}}
	svc := NewChannelMonitorService(repo, nil)
	svc.SetRuntimeReader(channelMonitorVirtualRuntimeStub{})
	svc.setVirtualProbeHealth(42, false)
	results, err := svc.RunCheckManual(context.Background(), 42)
	require.NoError(t, err)
	require.Equal(t, MonitorStatusError, results[0].Status)
	require.Nil(t, results[0].PingLatencyMs)
	require.Zero(t, repo.pingQueries)
}
