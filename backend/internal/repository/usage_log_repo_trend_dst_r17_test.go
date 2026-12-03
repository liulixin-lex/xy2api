package repository

import (
	"context"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/liulixin-lex/xy2api/internal/pkg/timezone"
	"github.com/stretchr/testify/require"
)

// Round 17 review: the aggregate trend at DST bounds. A fall-back repeats a local hour and the hourly aggregates keep
// both occurrences in one bucket, so a window that ends (or starts) on the repeated hour reads usage_logs; the daily
// read binds its bounds as the aggregation zone's dates.

// useAggregationZone makes name the aggregation timezone (timezone.Location / Name) for the test, as the server's
// configured timezone would, and puts the previous one back afterwards.
func useAggregationZone(t *testing.T, name string) *time.Location {
	t.Helper()
	prevLocal, prevName := time.Local, timezone.Name()
	require.NoError(t, timezone.Init(name))
	t.Cleanup(func() {
		time.Local = prevLocal // Init("Local") reloads time.Local: give it the original first
		_ = timezone.Init(prevName)
		time.Local = prevLocal
	})
	return timezone.Location()
}

func loadZone(t *testing.T, name string) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation(name)
	if err != nil {
		t.Skipf("zone %s not available: %v", name, err)
	}
	return loc
}

func utc(year int, month time.Month, day, hour int) time.Time {
	return time.Date(year, month, day, hour, 0, 0, 0, time.UTC)
}

func TestAggregateBoundShifted(t *testing.T) {
	la := loadZone(t, "America/Los_Angeles")
	berlin := loadZone(t, "Europe/Berlin")
	cases := []struct {
		name    string
		loc     *time.Location
		bound   time.Time
		shifted bool
	}{
		// Los Angeles falls back at 2026-11-01 09:00 UTC (02:00 PDT → 01:00 PST): 01:00 occurs twice.
		{"LA, the first 01:00 (PDT)", la, utc(2026, 11, 1, 8), true},
		{"LA, the second 01:00 (PST)", la, utc(2026, 11, 1, 9), true},
		{"LA, 02:00 PST after the repeat", la, utc(2026, 11, 1, 10), false},
		{"LA, 00:00 PDT before it", la, utc(2026, 11, 1, 7), false},
		// Los Angeles springs forward at 2026-03-08 10:00 UTC (02:00 PST → 03:00 PDT): 02:00 does not exist.
		{"LA, 03:00 PDT after the skipped hour", la, utc(2026, 3, 8, 10), true},
		{"LA, 01:00 PST before it", la, utc(2026, 3, 8, 9), false},
		{"LA, 04:00 PDT", la, utc(2026, 3, 8, 11), false},
		{"LA, the spring-forward day's midnight", la, utc(2026, 3, 8, 8), false},
		// Berlin falls back at 2026-10-25 01:00 UTC (03:00 CEST → 02:00 CET): 02:00 occurs twice.
		{"Berlin, the first 02:00 (CEST)", berlin, utc(2026, 10, 25, 0), true},
		{"Berlin, the second 02:00 (CET)", berlin, utc(2026, 10, 25, 1), true},
		{"Berlin, 03:00 CET", berlin, utc(2026, 10, 25, 2), false},
		{"Berlin, the fall-back day's midnight", berlin, utc(2026, 10, 24, 22), false},
		{"UTC never shifts", time.UTC, utc(2026, 11, 1, 9), false},
	}
	for _, tc := range cases {
		require.Equal(t, tc.shifted, aggregateBoundShifted(tc.bound, tc.loc), tc.name)
	}

	// A two-hour fall-back (Antarctica/Troll, UTC+2 → UTC+0 at 01:00 UTC): 01:00 and 02:00 both repeat.
	if troll, err := time.LoadLocation("Antarctica/Troll"); err == nil {
		require.True(t, aggregateBoundShifted(utc(2026, 10, 25, 2), troll), "Troll, the second 02:00")
		require.True(t, aggregateBoundShifted(utc(2026, 10, 25, 1), troll), "Troll, the second 01:00")
		require.False(t, aggregateBoundShifted(utc(2026, 10, 25, 3), troll), "Troll, 03:00 after both repeats")
	}
}

func TestTrendBoundsOnAggregateBucketsAtFallBack(t *testing.T) {
	la := loadZone(t, "America/Los_Angeles")
	midnight := utc(2026, 11, 1, 7) // 00:00 PDT
	// Ending on the second 01:00 splits the one stored 01:00 bucket: usage_logs.
	require.False(t, trendBoundsOnAggregateBucketsIn(midnight, utc(2026, 11, 1, 9), "hour", la))
	// Starting on it, too.
	require.False(t, trendBoundsOnAggregateBucketsIn(utc(2026, 11, 1, 9), utc(2026, 11, 1, 12), "hour", la))
	// Ending after both 01:00s takes the whole bucket: the aggregates are exact.
	require.True(t, trendBoundsOnAggregateBucketsIn(midnight, utc(2026, 11, 1, 10), "hour", la))
	// Whole days around the 25-hour day stay on the daily aggregates.
	require.True(t, trendBoundsOnAggregateBucketsIn(midnight, utc(2026, 11, 2, 8), "day", la))
}

func TestUsageTrendAtRepeatedHourReadsUsageLogs(t *testing.T) {
	useAggregationZone(t, "America/Los_Angeles")
	start, end := utc(2026, 11, 1, 7), utc(2026, 11, 1, 9) // 00:00 PDT to the second 01:00 (PST)
	repo, mock, sent := newRecordingSQLMock(t)

	// Raw rows: one request in the first 01:00 (in the window), one in the second (not). The merged aggregate
	// bucket would have counted both or neither.
	mock.ExpectQuery(`FROM usage_logs\s+WHERE created_at >= \$1 AND created_at < \$2`).
		WithArgs(start, end).
		WillReturnRows(sqlmock.NewRows(trendColumns).AddRow("2026-11-01 01:00", 1, 1, 1, 0, 0, 2, 0.1, 0.1))

	trend, err := repo.GetUsageTrendWithFilters(context.Background(), start, end, "hour", 0, 0, 0, 0, "", nil, nil, nil)
	require.NoError(t, err)
	require.Len(t, trend, 1)
	require.EqualValues(t, 1, trend[0].Requests)
	require.NoError(t, mock.ExpectationsWereMet())
	for _, statement := range *sent {
		require.False(t, strings.Contains(statement, "usage_dashboard_"), "no aggregate table may be read: %s", statement)
	}
}

func TestUsageTrendAfterRepeatedHourReadsAggregates(t *testing.T) {
	useAggregationZone(t, "America/Los_Angeles")
	start, end := utc(2026, 11, 1, 7), utc(2026, 11, 1, 10) // 00:00 PDT to 02:00 PST: both 01:00s inside
	repo, mock, sent := newRecordingSQLMock(t)

	mock.ExpectQuery("FROM "+regexp.QuoteMeta("usage_dashboard_hourly")).
		WithArgs(start, end).
		WillReturnRows(sqlmock.NewRows(trendColumns).AddRow("2026-11-01 01:00", 2, 1, 1, 0, 0, 2, 0.1, 0.1))

	trend, err := repo.GetUsageTrendWithFilters(context.Background(), start, end, "hour", 0, 0, 0, 0, "", nil, nil, nil)
	require.NoError(t, err)
	require.Len(t, trend, 1)
	require.NoError(t, mock.ExpectationsWereMet())
	require.Len(t, *sent, 1, "the aggregate answered; usage_logs is not read")
}

func TestUsageTrendDailyAggregateBindsAggregationZoneDates(t *testing.T) {
	la := loadZone(t, "America/Los_Angeles")
	shanghai := loadZone(t, "Asia/Shanghai")
	cases := []struct {
		name, zone         string
		start, end         time.Time
		startDate, endDate string
	}{
		// UTC midnights reaching the repository in the request's zone, Los Angeles: 11-04 16:00 and 11-06 16:00 there.
		// Cast with ::date as they are, they selected 11-04 to 11-06.
		{"UTC aggregation, Los Angeles request", "UTC", utc(2026, 11, 5, 0).In(la), utc(2026, 11, 7, 0).In(la), "2026-11-05", "2026-11-07"},
		// Los Angeles midnights expressed in Shanghai (11-05 16:00, 11-07 16:00 there; the dates happen to agree) and
		// across the 25-hour 11-01.
		{"Los Angeles aggregation, Shanghai request", "America/Los_Angeles", time.Date(2026, 10, 31, 0, 0, 0, 0, la).In(shanghai), time.Date(2026, 11, 3, 0, 0, 0, 0, la).In(shanghai), "2026-10-31", "2026-11-03"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			useAggregationZone(t, tc.zone)
			repo, mock, sent := newRecordingSQLMock(t)

			mock.ExpectQuery(`FROM usage_dashboard_daily\s+WHERE bucket_date >= \$1::date AND bucket_date < \$2::date`).
				WithArgs(tc.startDate, tc.endDate).
				WillReturnRows(sqlmock.NewRows(trendColumns).AddRow(tc.startDate, 3, 1, 1, 0, 0, 2, 0.1, 0.1))

			trend, err := repo.GetUsageTrendWithFilters(context.Background(), tc.start, tc.end, "day", 0, 0, 0, 0, "", nil, nil, nil)
			require.NoError(t, err)
			require.Len(t, trend, 1)
			require.NoError(t, mock.ExpectationsWereMet())
			require.Len(t, *sent, 1, "the aggregate answered; usage_logs is not read")
		})
	}
}
