package repository

import (
	"context"
	"database/sql/driver"
	"fmt"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/liulixin-lex/xy2api/internal/pkg/pagination"
	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// sameInstant matches a time argument by instant, whatever its location or monotonic reading.
type sameInstant time.Time

func (s sameInstant) Match(v driver.Value) bool {
	t, ok := v.(time.Time)
	return ok && t.Equal(time.Time(s))
}

// A lifetime aggregate would still return the right today numbers on a small fixture.
// Match the source predicates and allow only the bounded queries on a tick.
func TestDashboardRefreshBounds(t *testing.T) {
	zone := useAggregationZone(t, "Asia/Shanghai")
	synctest.Test(t, func(t *testing.T) {
		// The fake clock starts on January 1 at 00:00 UTC (08:00 in Shanghai).
		midnight := time.Date(2000, 1, 2, 0, 0, 0, 0, zone)
		for _, tc := range []struct{ at, start time.Time }{
			{midnight.Add(-time.Microsecond), midnight.AddDate(0, 0, -1)},
			{midnight.Add(time.Microsecond), midnight},
		} {
			time.Sleep(time.Until(tc.at))
			db, mock := newSQLMock(t)
			repo := &usageLogRepository{sql: db}
			mock.ExpectQuery("FROM api_keys WHERE user_id").WithArgs(42, "active").
				WillReturnRows(sqlmock.NewRows([]string{"keys", "active"}).AddRow(2, 1))
			mock.ExpectQuery(`^SELECT COUNT.* FROM usage_logs WHERE user_id = \$1 AND created_at >= \$2$`).
				WithArgs(42, tc.start).
				WillReturnRows(sqlmock.NewRows([]string{"requests", "input", "output", "creation", "read", "cost", "actual", "duration", "n"}).AddRow(0, 0, 0, 0, 0, 0, 0, 0, 0))
			mock.ExpectQuery(`FROM usage_logs WHERE created_at >= \$1 AND user_id = \$2$`).
				WithArgs(sameInstant(tc.at.Add(-5*time.Minute)), 42).
				WillReturnRows(sqlmock.NewRows([]string{"requests", "tokens"}).AddRow(0, 0))
			mock.ExpectQuery(`WHERE ul.user_id = \$1 AND ul.actual_cost > 0 AND ul.created_at >= \$2 GROUP BY`).
				WithArgs(42, tc.start).WillReturnRows(sqlmock.NewRows([]string{"platform", "requests", "tokens", "cost"}))
			tick, err := repo.GetUserDashboardStats(context.Background(), 42, true)
			require.NoError(t, err)
			require.Equal(t, tc.start, tick.TodayStart)
			require.NoError(t, mock.ExpectationsWereMet())
		}
	})
}

func TestDashboardRecentPageSkipsCount(t *testing.T) {
	db, mock := newSQLMock(t)
	repo := &usageLogRepository{sql: db}
	mock.ExpectQuery(`^SELECT id, .* FROM usage_logs WHERE user_id = \$1 ORDER BY created_at DESC, id DESC LIMIT \$2 OFFSET \$3$`).
		WithArgs(42, 9, 0).WillReturnRows(sqlmock.NewRows([]string{"id"}))
	_, page, err := repo.ListWithFilters(context.Background(), pagination.PaginationParams{Page: 1, PageSize: 8, SortBy: "created_at"}, usagestats.UsageLogFilters{UserID: 42, SkipTotal: true})
	require.NoError(t, err)
	require.Zero(t, page.Total)
	require.NoError(t, mock.ExpectationsWereMet())
}

func TestDashboardRecentPageBoundary(t *testing.T) {
	for _, count := range []int{8, 9} {
		t.Run(fmt.Sprintf("%d_rows", count), func(t *testing.T) {
			db, mock := newSQLMock(t)
			repo := &usageLogRepository{sql: db}
			rows := sqlmock.NewRows(strings.Split(usageLogSelectColumns, ", "))
			for id := count; id > 0; id-- {
				row := prepareUsageLogInsert(&service.UsageLog{UserID: 42, CreatedAt: time.Unix(int64(id), 0)})
				rows.AddRow(anySliceToDriverValues(append([]any{int64(id)}, row.args...))...)
			}
			mock.ExpectQuery(`^SELECT id, .* FROM usage_logs WHERE user_id = \$1 ORDER BY created_at DESC, id DESC LIMIT \$2 OFFSET \$3$`).
				WithArgs(42, 9, 0).WillReturnRows(rows)
			params := pagination.PaginationParams{Page: 1, PageSize: 8, SortBy: "created_at"}
			logs, page, err := repo.listUsageLogsWithFastPagination(context.Background(), "WHERE user_id = $1", []any{int64(42)}, params)
			require.NoError(t, err)
			require.Len(t, logs, 8)
			for i, log := range logs {
				require.EqualValues(t, count-i, log.ID)
			}
			require.Equal(t, count == 9, page.Pages > params.Page)
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}
