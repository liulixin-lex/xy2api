package repository

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/liulixin-lex/xy2api/internal/repository/opaquestatequeries"
)

//go:embed error_budget_report.sql
var budgetComparisonSQL string

// Reuse the reporting queries with the caller's group, including requests
// served by an availability fallback. The outer CTEs only expose the columns
// read by these four reports.
func budgetGroupTables(parameter int) string {
	return fmt.Sprintf(`WITH usage_logs AS (SELECT id,gateway_request_id,api_key_id,created_at,client_family,opaque_state,COALESCE(origin_group_id,group_id) group_id FROM usage_logs WHERE COALESCE(origin_group_id,group_id)=$%d AND created_at >= $1 AND created_at < $2),
 gateway_unbilled_requests AS (SELECT * FROM gateway_unbilled_requests WHERE group_id=$%d AND created_at >= $1 AND created_at < $2)
 `, parameter, parameter)
}

// The existing V0, logical-turn and V3 definitions run unchanged over the
// group's rows, inside the same read-only snapshot as the comparison.
func (r *resilienceRepository) BudgetReport(ctx context.Context, group int64, start, end time.Time, baseline *time.Time) (map[string]json.RawMessage, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	report := map[string]json.RawMessage{}
	var raw []byte
	if err = tx.QueryRowContext(ctx, budgetComparisonSQL, start, end, group, baseline).Scan(&raw); err != nil {
		return nil, err
	}
	if err = json.Unmarshal(raw, &report); err != nil {
		return nil, err
	}
	for _, name := range []string{"b13_v0", "b13_terminals_by_rule", "b14_logical_turns", "b15_v3_stop_line_lossy"} {
		groupArg := 3
		args := []any{start, end}
		if name == "b14_logical_turns" {
			groupArg = 4
			args = append(args, 300)
		}
		args = append(args, group)
		scoped := budgetGroupTables(groupArg) + "SELECT COALESCE(jsonb_agg(to_jsonb(series)),'[]') FROM ("
		query := scoped + strings.TrimSuffix(strings.TrimSpace(opaquestatequeries.Get(name)), ";") + "\n) series"
		var doc json.RawMessage
		if err = tx.QueryRowContext(ctx, query, args...).Scan(&doc); err != nil {
			return nil, err
		}
		report[name] = doc
	}
	return report, tx.Commit()
}
