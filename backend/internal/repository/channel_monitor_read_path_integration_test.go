//go:build integration

package repository

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// 读路径（LATERAL）与跨实例认领在真实 PostgreSQL 上的行为。

func newReadPathMonitor(t *testing.T, repo service.ChannelMonitorRepository, primary string, extras []string) *service.ChannelMonitor {
	t.Helper()
	ctx := context.Background()
	m := &service.ChannelMonitor{
		Name:             "read-path-" + primary,
		Provider:         service.MonitorProviderOpenAI,
		APIMode:          service.MonitorAPIModeChatCompletions,
		Endpoint:         "https://api.openai.com",
		APIKey:           "encrypted",
		PrimaryModel:     primary,
		ExtraModels:      extras,
		Enabled:          true,
		IntervalSeconds:  60,
		BodyOverrideMode: service.MonitorBodyOverrideModeOff,
	}
	require.NoError(t, repo.Create(ctx, m))
	t.Cleanup(func() { _ = repo.Delete(ctx, m.ID) })
	return m
}

func TestChannelMonitorReadPathReturnsConfiguredModelsNewestFirst(t *testing.T) {
	ctx := context.Background()
	repo := NewChannelMonitorRepository(integrationEntClient, integrationDB)
	m := newReadPathMonitor(t, repo, "rp-primary", []string{"rp-extra", "rp-primary"})

	base := time.Now().Add(-time.Hour).UTC().Truncate(time.Second)
	var rows []*service.ChannelMonitorHistoryRow
	for i := 0; i < 5; i++ {
		lat := 100 + i
		for _, model := range []string{"rp-primary", "rp-extra", "rp-removed"} {
			rows = append(rows, &service.ChannelMonitorHistoryRow{
				MonitorID: m.ID, Model: model, Status: service.MonitorStatusOperational,
				LatencyMs: &lat, CheckedAt: base.Add(time.Duration(i) * time.Minute),
			})
		}
	}
	require.NoError(t, repo.InsertHistoryBatch(ctx, rows))

	latest, err := repo.ListLatestForMonitorIDs(ctx, []int64{m.ID})
	require.NoError(t, err)
	got := map[string]int{}
	for _, l := range latest[m.ID] {
		require.NotNil(t, l.LatencyMs)
		got[l.Model] = *l.LatencyMs
	}
	require.Equal(t, map[string]int{"rp-primary": 104, "rp-extra": 104}, got,
		"newest row per configured model; a duplicated model once; removed models are gone")

	perModel, err := repo.ListLatestPerModel(ctx, m.ID)
	require.NoError(t, err)
	require.Len(t, perModel, 2)

	timeline, err := repo.ListRecentHistoryForMonitors(ctx, []int64{m.ID}, map[int64]string{m.ID: "rp-primary"}, 3)
	require.NoError(t, err)
	require.Len(t, timeline[m.ID], 3)
	require.True(t, timeline[m.ID][0].CheckedAt.After(timeline[m.ID][1].CheckedAt), "newest first")
	require.Equal(t, 104, *timeline[m.ID][0].LatencyMs)
}

func TestChannelMonitorReadPathRetainsLatestMeasuredPingAcrossGeneratedRows(t *testing.T) {
	ctx := context.Background()
	repo := NewChannelMonitorRepository(integrationEntClient, integrationDB)
	m := newReadPathMonitor(t, repo, "rp-ping-primary", nil)

	checkedAt := time.Now().UTC().Truncate(time.Second)
	ping := 29
	latestLatency := 1200
	manualLatency := 1300
	measuredLatency := 1400
	require.NoError(t, repo.InsertHistoryBatch(ctx, []*service.ChannelMonitorHistoryRow{
		{
			MonitorID: m.ID, Model: m.PrimaryModel, Status: service.MonitorStatusOperational,
			LatencyMs: &measuredLatency, PingLatencyMs: &ping, CheckedAt: checkedAt,
		},
		{
			MonitorID: m.ID, Model: m.PrimaryModel, Status: service.MonitorStatusOperational,
			LatencyMs: &manualLatency, Message: "Generated simulation sample", CheckedAt: checkedAt.Add(time.Minute),
		},
		{
			MonitorID: m.ID, Model: m.PrimaryModel, Status: service.MonitorStatusOperational,
			LatencyMs: &latestLatency, Message: "Generated virtual monitor sample", CheckedAt: checkedAt.Add(2 * time.Minute),
		},
	}))

	latest, err := repo.ListLatestForMonitorIDs(ctx, []int64{m.ID})
	require.NoError(t, err)
	require.Len(t, latest[m.ID], 1)
	require.NotNil(t, latest[m.ID][0].PingLatencyMs)
	require.Equal(t, ping, *latest[m.ID][0].PingLatencyMs)

	history, err := repo.ListHistory(ctx, m.ID, m.PrimaryModel, 1)
	require.NoError(t, err)
	require.Len(t, history, 1)
	require.Equal(t, ping, *history[0].PingLatencyMs, "historical tips use the bounded fallback too")
	timeline, err := repo.ListRecentHistoryForMonitors(ctx, []int64{m.ID}, map[int64]string{m.ID: m.PrimaryModel}, 3)
	require.NoError(t, err)
	require.Len(t, timeline[m.ID], 3)
	for _, point := range timeline[m.ID] {
		require.Equal(t, ping, *point.PingLatencyMs)
	}
	var storedPing *int
	require.NoError(t, integrationDB.QueryRowContext(ctx, `SELECT ping_latency_ms FROM channel_monitor_histories WHERE monitor_id=$1 ORDER BY checked_at DESC LIMIT 1`, m.ID).Scan(&storedPing))
	require.Nil(t, storedPing, "old history is enriched when read")
}

func TestChannelMonitorClaimCheckAllowsOneClaimPerGap(t *testing.T) {
	ctx := context.Background()
	repo := NewChannelMonitorRepository(integrationEntClient, integrationDB)
	m := newReadPathMonitor(t, repo, "claim-primary", nil)
	claimer, ok := repo.(interface {
		ClaimCheck(ctx context.Context, id int64, minGap time.Duration) (bool, error)
	})
	require.True(t, ok)

	first, err := claimer.ClaimCheck(ctx, m.ID, time.Minute)
	require.NoError(t, err)
	require.True(t, first, "never checked: the first claim wins")

	second, err := claimer.ClaimCheck(ctx, m.ID, time.Minute)
	require.NoError(t, err)
	require.False(t, second, "a second instance within the gap must not claim the same round")

	forced, err := claimer.ClaimCheck(ctx, m.ID, 0)
	require.NoError(t, err)
	require.True(t, forced, "a zero gap (first round after an edit) always claims")

	loaded, err := repo.GetByID(ctx, m.ID)
	require.NoError(t, err)
	require.NotNil(t, loaded.LastCheckedAt)

	missing, err := claimer.ClaimCheck(ctx, m.ID+1_000_000, time.Minute)
	require.NoError(t, err)
	require.False(t, missing)
}

func TestChannelMonitorPingFallbackBoundariesAndFailures(t *testing.T) {
	ctx := context.Background()
	repo := NewChannelMonitorRepository(integrationEntClient, integrationDB)
	now := time.Now().UTC().Truncate(time.Second)
	ping := 29
	cases := []struct {
		name, status, message string
		sourceAt, sampleAt    time.Time
		sourceMessage         string
		directPing            *int
		wantPing              bool
		wantHistoryPing       bool
	}{
		{name: "ten-minute-boundary", status: service.MonitorStatusOperational, message: "Generated simulation sample", sourceAt: now.Add(-10 * time.Minute), sampleAt: now, wantPing: true, wantHistoryPing: true},
		{name: "expired", status: service.MonitorStatusOperational, message: "Generated virtual monitor sample", sourceAt: now.Add(-10*time.Minute - time.Second), sampleAt: now},
		{name: "future-measurement", status: service.MonitorStatusDegraded, message: "Generated simulation sample", sourceAt: now.Add(time.Second), sampleAt: now},
		{name: "copied-source", status: service.MonitorStatusOperational, message: "Generated virtual monitor sample", sourceAt: now.Add(-time.Minute), sampleAt: now, sourceMessage: "Generated simulation sample"},
		{name: "failed-request-with-ping", status: service.MonitorStatusFailed, sourceAt: now.Add(-time.Minute), sampleAt: now, directPing: &ping, wantPing: true, wantHistoryPing: true},
		{name: "failed-request-without-ping", status: service.MonitorStatusFailed, sourceAt: now.Add(-time.Minute), sampleAt: now},
		{name: "error-with-ping", status: service.MonitorStatusError, sourceAt: now.Add(-time.Minute), sampleAt: now, directPing: &ping, wantPing: true, wantHistoryPing: true},
		{name: "manual-error", status: service.MonitorStatusError, message: "Generated simulation sample", sourceAt: now.Add(-time.Minute), sampleAt: now},
		{name: "real-check-without-ping", status: service.MonitorStatusOperational, sourceAt: now.Add(-time.Minute), sampleAt: now},
		{name: "historical-tip", status: service.MonitorStatusOperational, message: "Generated virtual monitor sample", sourceAt: now.Add(-24*time.Hour - time.Minute), sampleAt: now.Add(-24 * time.Hour), wantHistoryPing: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := newReadPathMonitor(t, repo, "ping-"+tc.name, nil)
			require.NoError(t, repo.InsertHistoryBatch(ctx, []*service.ChannelMonitorHistoryRow{
				{MonitorID: m.ID, Model: m.PrimaryModel, Status: service.MonitorStatusOperational, PingLatencyMs: &ping, CheckedAt: tc.sourceAt, Message: tc.sourceMessage},
				{MonitorID: m.ID, Model: m.PrimaryModel, Status: tc.status, PingLatencyMs: tc.directPing, CheckedAt: tc.sampleAt, Message: tc.message},
			}))
			// Look at the sample's timestamp, even when a future measurement exists.
			entries, err := repo.ListHistory(ctx, m.ID, m.PrimaryModel, 2)
			require.NoError(t, err)
			for _, entry := range entries {
				if entry.CheckedAt.Equal(tc.sampleAt) {
					require.Equal(t, tc.wantHistoryPing, entry.PingLatencyMs != nil)
				}
			}
			timeline, err := repo.ListRecentHistoryForMonitors(ctx, []int64{m.ID}, map[int64]string{m.ID: m.PrimaryModel}, 2)
			require.NoError(t, err)
			for _, entry := range timeline[m.ID] {
				if entry.CheckedAt.Equal(tc.sampleAt) {
					require.Equal(t, tc.wantHistoryPing, entry.PingLatencyMs != nil)
				}
			}
			if tc.sourceAt.After(tc.sampleAt) {
				return // Latest is the future real measurement, checked separately above.
			}
			latest, err := repo.ListLatestForMonitorIDs(ctx, []int64{m.ID})
			require.NoError(t, err)
			require.Len(t, latest[m.ID], 1)
			require.Equal(t, tc.wantPing, latest[m.ID][0].PingLatencyMs != nil)
			single, err := repo.ListLatestPerModel(ctx, m.ID)
			require.NoError(t, err)
			require.Len(t, single, 1)
			require.Equal(t, tc.wantPing, single[0].PingLatencyMs != nil)
		})
	}
}

func TestChannelMonitorGeneratedSamplesPersistMeasuredPingAndError(t *testing.T) {
	ctx := context.Background()
	repo := NewChannelMonitorRepository(integrationEntClient, integrationDB)
	m := newReadPathMonitor(t, repo, "ping-generated", []string{"extra-model"})
	ping, extraPing := 29, 99
	now := time.Now().UTC().Add(-time.Minute)
	require.NoError(t, repo.InsertHistoryBatch(ctx, []*service.ChannelMonitorHistoryRow{
		{MonitorID: m.ID, Model: m.PrimaryModel, Status: service.MonitorStatusOperational, PingLatencyMs: &ping, CheckedAt: now},
		{MonitorID: m.ID, Model: "extra-model", Status: service.MonitorStatusOperational, PingLatencyMs: &extraPing, CheckedAt: now.Add(time.Second)},
	}))
	svc := service.NewChannelMonitorService(repo, nil)
	results, err := svc.GenerateNormalSimulation(ctx, m.ID)
	require.NoError(t, err)
	require.Len(t, results, 20)
	for _, result := range results {
		require.Equal(t, ping, *result.PingLatencyMs)
	}
	var total, pingCount int
	require.NoError(t, integrationDB.QueryRowContext(ctx, `SELECT count(*), count(ping_latency_ms) FROM channel_monitor_histories WHERE monitor_id=$1 AND message='Generated simulation sample'`, m.ID).Scan(&total, &pingCount))
	require.Equal(t, 20, total)
	require.Equal(t, 20, pingCount)
	// Batch timestamps increment by milliseconds. Read at their end to ensure
	// generated PING values are excluded as the source for the next sample.
	recent, err := repo.RecentMeasuredPing(ctx, m.ID, m.PrimaryModel, time.Now().Add(time.Second))
	require.NoError(t, err)
	require.Equal(t, ping, *recent)
	recent, err = repo.RecentMeasuredPing(ctx, m.ID, m.PrimaryModel, now.Add(11*time.Minute))
	require.NoError(t, err)
	require.Nil(t, recent, "copied samples cannot renew an expired measurement")

	generatedErrors, err := svc.GenerateErrorSimulation(ctx, m.ID)
	require.NoError(t, err)
	require.Equal(t, service.MonitorStatusError, generatedErrors[0].Status)
	latest, err := repo.ListLatestForMonitorIDs(ctx, []int64{m.ID})
	require.NoError(t, err)
	require.Len(t, latest[m.ID], 2)
	for _, model := range latest[m.ID] {
		if model.Model == m.PrimaryModel {
			require.Equal(t, service.MonitorStatusError, model.Status)
			require.Nil(t, model.PingLatencyMs)
		}
	}
	var errors int
	require.NoError(t, integrationDB.QueryRowContext(ctx, `SELECT count(*) FROM channel_monitor_histories WHERE monitor_id=$1 AND status='error'`, m.ID).Scan(&errors))
	require.Equal(t, 1, errors)
	availability, err := repo.ComputeAvailabilityForMonitors(ctx, []int64{m.ID}, 7)
	require.NoError(t, err)
	for _, model := range availability[m.ID] {
		if model.Model == m.PrimaryModel {
			require.Equal(t, 22, model.TotalChecks)
			require.Equal(t, 21, model.OperationalChecks)
		}
	}
}

type channelMonitorReadPathRuntime struct{}

func (channelMonitorReadPathRuntime) GetChannelMonitorRuntime(context.Context) service.ChannelMonitorRuntime {
	return service.ChannelMonitorRuntime{Enabled: true, Mode: service.ChannelMonitorModeV1}
}

func TestChannelMonitorVirtualSamplePersistsPingAndUserViewShowsIt(t *testing.T) {
	ctx := context.Background()
	repo := NewChannelMonitorRepository(integrationEntClient, integrationDB)
	m := newReadPathMonitor(t, repo, "ping-virtual", nil)
	encryptor, err := NewAESEncryptor(&config.Config{Totp: config.TotpConfig{EncryptionKey: strings.Repeat("42", 32)}})
	require.NoError(t, err)
	m.APIKey, err = encryptor.Encrypt("test-key")
	require.NoError(t, err)
	m.VirtualEnabled = true
	m.VirtualLatencyMinMs, m.VirtualLatencyMaxMs = 1200, 1200
	require.NoError(t, repo.Update(ctx, m))
	ping := 29
	require.NoError(t, repo.InsertHistoryBatch(ctx, []*service.ChannelMonitorHistoryRow{{
		MonitorID: m.ID, Model: m.PrimaryModel, Status: service.MonitorStatusOperational,
		PingLatencyMs: &ping, CheckedAt: time.Now().Add(-time.Minute),
	}}))
	svc := service.NewChannelMonitorService(repo, encryptor)
	svc.SetRuntimeReader(channelMonitorReadPathRuntime{})
	generated, err := svc.RunCheckManual(ctx, m.ID)
	require.NoError(t, err)
	require.Equal(t, ping, *generated[0].PingLatencyMs)
	var storedPing int
	require.NoError(t, integrationDB.QueryRowContext(ctx, `SELECT ping_latency_ms FROM channel_monitor_histories WHERE monitor_id=$1 AND message='Generated virtual monitor sample'`, m.ID).Scan(&storedPing))
	require.Equal(t, ping, storedPing)
	views, err := svc.ListUserView(ctx)
	require.NoError(t, err)
	found := false
	for _, view := range views {
		if view.ID != m.ID {
			continue
		}
		found = true
		require.Equal(t, ping, *view.PrimaryPingLatencyMs)
		require.Equal(t, 1200, *view.PrimaryLatencyMs)
		require.Equal(t, ping, *view.Timeline[0].PingLatencyMs)
	}
	require.True(t, found)
}

func TestChannelMonitorPingLookupBoundsWorkWithThirtyDaysOfMissingPing(t *testing.T) {
	ctx := context.Background()
	repo := NewChannelMonitorRepository(integrationEntClient, integrationDB)
	m := newReadPathMonitor(t, repo, "ping-never-measured", nil)
	now := time.Now().UTC()
	// One record per minute for thirty days, with no measured PING at all.
	_, err := integrationDB.ExecContext(ctx, `
        INSERT INTO channel_monitor_histories(monitor_id, model, status, message, checked_at)
        SELECT $1, $2, 'operational', 'Generated virtual monitor sample', $3::timestamptz - n * INTERVAL '1 minute'
        FROM generate_series(1, 43200) n`, m.ID, m.PrimaryModel, now)
	require.NoError(t, err)
	ping, err := repo.RecentMeasuredPing(ctx, m.ID, m.PrimaryModel, now)
	require.NoError(t, err)
	require.Nil(t, ping)
	latest, err := repo.ListLatestForMonitorIDs(ctx, []int64{m.ID})
	require.NoError(t, err)
	require.Nil(t, latest[m.ID][0].PingLatencyMs)
	rows, err := integrationDB.QueryContext(ctx, "EXPLAIN (ANALYZE, BUFFERS) "+channelMonitorRecentMeasuredPingSQL, m.ID, m.PrimaryModel, now)
	require.NoError(t, err)
	defer rows.Close()
	var plan []string
	for rows.Next() {
		var line string
		require.NoError(t, rows.Scan(&line))
		plan = append(plan, line)
	}
	require.NoError(t, rows.Err())
	joined := strings.Join(plan, "\n")
	t.Log(joined)
	require.Contains(t, joined, "Index Cond:")
	require.Contains(t, joined, "checked_at >=")
}
