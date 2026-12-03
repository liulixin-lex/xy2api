package repository

import (
	"context"
	"database/sql/driver"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/liulixin-lex/xy2api/internal/pkg/timezone"
	"github.com/stretchr/testify/require"
)

// The unfiltered trend reads the aggregate tables only when both bounds sit on their buckets; a rolling window
// (10:15–11:15) would otherwise skip the 10:00 bucket and count the whole 11:00 one.

// newRecordingSQLMock is newSQLMock that also records every statement the repository sends, matched or not: the
// aggregate read's failure would otherwise be swallowed by its fallback to usage_logs.
func newRecordingSQLMock(t *testing.T) (*usageLogRepository, sqlmock.Sqlmock, *[]string) {
	t.Helper()
	sent := &[]string{}
	db, mock, err := sqlmock.New(sqlmock.QueryMatcherOption(sqlmock.QueryMatcherFunc(func(expected, actual string) error {
		*sent = append(*sent, actual)
		return sqlmock.QueryMatcherRegexp.Match(expected, actual)
	})))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	return &usageLogRepository{sql: db}, mock, sent
}

var trendColumns = []string{"date", "requests", "input_tokens", "output_tokens", "cache_creation_tokens", "cache_read_tokens", "total_tokens", "cost", "actual_cost"}

func TestUsageTrendOffBoundaryWindowReadsUsageLogs(t *testing.T) {
	loc := timezone.Location()
	cases := []struct {
		name        string
		granularity string
		start, end  time.Time
	}{
		{"hourly, both bounds inside an hour", "hour", time.Date(2026, 11, 20, 10, 15, 0, 0, loc), time.Date(2026, 11, 20, 11, 15, 0, 0, loc)},
		{"hourly, end inside an hour", "hour", time.Date(2026, 11, 20, 10, 0, 0, 0, loc), time.Date(2026, 11, 20, 11, 0, 0, 1, loc)},
		{"hourly, start inside an hour", "hour", time.Date(2026, 11, 20, 10, 0, 30, 0, loc), time.Date(2026, 11, 20, 11, 0, 0, 0, loc)},
		{"daily, rolling 24 hours", "day", time.Date(2026, 11, 19, 10, 15, 0, 0, loc), time.Date(2026, 11, 20, 10, 15, 0, 0, loc)},
		{"daily, whole hours but not midnight", "day", time.Date(2026, 11, 19, 10, 0, 0, 0, loc), time.Date(2026, 11, 21, 0, 0, 0, 0, loc)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo, mock, sent := newRecordingSQLMock(t)

			mock.ExpectQuery(`FROM usage_logs\s+WHERE created_at >= \$1 AND created_at < \$2`).
				WithArgs(tc.start, tc.end).
				WillReturnRows(sqlmock.NewRows(trendColumns).AddRow("2026-11-20 10:00", 3, 1, 1, 0, 0, 2, 0.1, 0.1))

			trend, err := repo.GetUsageTrendWithFilters(context.Background(), tc.start, tc.end, tc.granularity, 0, 0, 0, 0, "", nil, nil, nil)
			require.NoError(t, err)
			require.Len(t, trend, 1)
			require.NoError(t, mock.ExpectationsWereMet())
			for _, statement := range *sent {
				require.False(t, strings.Contains(statement, "usage_dashboard_"), "no aggregate table may be read: %s", statement)
			}
		})
	}
}

func TestUsageTrendOnBoundaryWindowReadsAggregates(t *testing.T) {
	loc := timezone.Location()
	cases := []struct {
		granularity, table string
		start, end         time.Time
		args               []driver.Value
	}{
		{"hour", "usage_dashboard_hourly", time.Date(2026, 11, 20, 10, 0, 0, 0, loc), time.Date(2026, 11, 20, 12, 0, 0, 0, loc),
			[]driver.Value{time.Date(2026, 11, 20, 10, 0, 0, 0, loc), time.Date(2026, 11, 20, 12, 0, 0, 0, loc)}},
		// The daily read binds the aggregation zone's dates (see TestUsageTrendDailyAggregateBindsAggregationZoneDates).
		{"day", "usage_dashboard_daily", time.Date(2026, 11, 19, 0, 0, 0, 0, loc), time.Date(2026, 11, 21, 0, 0, 0, 0, loc),
			[]driver.Value{"2026-11-19", "2026-11-21"}},
	}
	for _, tc := range cases {
		t.Run(tc.granularity, func(t *testing.T) {
			repo, mock, sent := newRecordingSQLMock(t)

			mock.ExpectQuery("FROM " + regexp.QuoteMeta(tc.table)).
				WithArgs(tc.args...).
				WillReturnRows(sqlmock.NewRows(trendColumns).AddRow("2026-11-20", 3, 1, 1, 0, 0, 2, 0.1, 0.1))

			trend, err := repo.GetUsageTrendWithFilters(context.Background(), tc.start, tc.end, tc.granularity, 0, 0, 0, 0, "", nil, nil, nil)
			require.NoError(t, err)
			require.Len(t, trend, 1)
			require.NoError(t, mock.ExpectationsWereMet())
			require.Len(t, *sent, 1, "the aggregate answered; usage_logs is not read")
		})
	}
}

func TestTrendBoundsOnAggregateBuckets(t *testing.T) {
	loc := timezone.Location()
	hour := time.Date(2026, 11, 20, 10, 0, 0, 0, loc)
	midnight := time.Date(2026, 11, 20, 0, 0, 0, 0, loc)
	require.True(t, trendBoundsOnAggregateBuckets(hour, hour.Add(time.Hour), "hour"))
	require.False(t, trendBoundsOnAggregateBuckets(hour.Add(15*time.Minute), hour.Add(time.Hour), "hour"))
	require.False(t, trendBoundsOnAggregateBuckets(hour, hour.Add(time.Hour+time.Millisecond), "hour"))
	require.True(t, trendBoundsOnAggregateBuckets(midnight, midnight.AddDate(0, 0, 2), "day"))
	require.False(t, trendBoundsOnAggregateBuckets(hour, midnight.AddDate(0, 0, 1), "day"))
	require.False(t, trendBoundsOnAggregateBuckets(midnight, midnight.Add(36*time.Hour), "day"))
}
