package admin

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// Round 17 review: a cleanup task ends at the last microsecond of its end_date in the request's timezone, on 23- and
// 25-hour DST days too, and never on the next day's midnight once PostgreSQL rounds it to its microsecond precision.

func createCleanupTaskFor(t *testing.T, maxDays int, startDate, endDate, tz string) (*httptest.ResponseRecorder, *cleanupRepoStub) {
	t.Helper()
	repo := &cleanupRepoStub{}
	cfg := &config.Config{UsageCleanup: config.UsageCleanupConfig{Enabled: true, MaxRangeDays: maxDays}}
	router := setupCleanupRouter(service.NewUsageCleanupService(repo, nil, nil, cfg), 99)
	body, err := json.Marshal(map[string]any{"start_date": startDate, "end_date": endDate, "timezone": tz})
	require.NoError(t, err)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/usage/cleanup-tasks", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, req)
	return recorder, repo
}

func TestCleanupEndIsTheLastMicrosecondOfTheLocalDay(t *testing.T) {
	la, err := time.LoadLocation("America/Los_Angeles")
	require.NoError(t, err)
	berlin, err := time.LoadLocation("Europe/Berlin")
	require.NoError(t, err)

	cases := []struct {
		name      string
		endDate   string
		tz        string
		loc       *time.Location
		dayLength time.Duration
	}{
		{"spring forward, a 23-hour day", "2026-03-08", "America/Los_Angeles", la, 23 * time.Hour},
		{"fall back, a 25-hour day", "2026-11-01", "America/Los_Angeles", la, 25 * time.Hour},
		{"Berlin fall back", "2026-10-25", "Europe/Berlin", berlin, 25 * time.Hour},
		{"an ordinary day", "2026-11-20", "America/Los_Angeles", la, 24 * time.Hour},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			recorder, repo := createCleanupTaskFor(t, 31, tc.endDate, tc.endDate, tc.tz)
			require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
			repo.mu.Lock()
			defer repo.mu.Unlock()
			require.Len(t, repo.created, 1)
			filters := repo.created[0].Filters

			dayStart, err := time.ParseInLocation("2006-01-02", tc.endDate, tc.loc)
			require.NoError(t, err)
			nextMidnight := dayStart.AddDate(0, 0, 1)
			require.Equal(t, tc.dayLength, nextMidnight.Sub(dayStart), "the case must be the DST day it names")
			require.True(t, filters.StartTime.Equal(dayStart))
			require.True(t, filters.EndTime.Equal(nextMidnight.Add(-time.Microsecond)), "end %s", filters.EndTime)

			// The end reads as the same day's 23:59:59.999999 in the request's zone, and PostgreSQL (microseconds)
			// keeps it there: rounding it to a microsecond must not reach the next midnight.
			local := filters.EndTime.In(tc.loc)
			require.Equal(t, tc.endDate, local.Format("2006-01-02"))
			require.Equal(t, "23:59:59.999999", local.Format("15:04:05.000000"))
			require.Zero(t, filters.EndTime.Nanosecond()%int(time.Microsecond), "the bound is a whole microsecond")
			require.True(t, filters.EndTime.Round(time.Microsecond).Before(nextMidnight))
		})
	}
}

func TestCleanupRangeLimitCountsCalendarDays(t *testing.T) {
	// 31 whole days in Los Angeles that take in the 25-hour 2026-11-01: 31 × 24 h + 1 h, still 31 days.
	recorder, _ := createCleanupTaskFor(t, 31, "2026-10-15", "2026-11-14", "America/Los_Angeles")
	require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())

	// One day more is refused.
	recorder, _ = createCleanupTaskFor(t, 31, "2026-10-15", "2026-11-15", "America/Los_Angeles")
	require.Equal(t, http.StatusBadRequest, recorder.Code, recorder.Body.String())
	require.Contains(t, recorder.Body.String(), "USAGE_CLEANUP_RANGE_TOO_LARGE")
}
