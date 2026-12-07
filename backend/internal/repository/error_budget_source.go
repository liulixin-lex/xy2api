package repository

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/liulixin-lex/xy2api/internal/repository/opaquestatequeries"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/service"
)

// Only the terminal's projected enums and sequence numbers leave SQL. Prefer
// the billed row when both owners committed the same gateway UUID.
const budgetRows = `
WITH rows AS (
 SELECT gateway_request_id::text AS gw, COALESCE(origin_group_id,group_id) AS group_id, created_at, opaque_state AS doc, true AS billed
 FROM usage_logs WHERE created_at >= $1 AND created_at < $2 AND gateway_request_id IS NOT NULL AND opaque_state IS NOT NULL
 UNION ALL
 SELECT request_id, group_id, created_at, opaque_state, false
 FROM gateway_unbilled_requests WHERE created_at >= $1 AND created_at < $2 AND opaque_state IS NOT NULL
), chosen AS (
 SELECT DISTINCT ON (gw) * FROM rows WHERE gw > $3 ORDER BY gw,billed DESC,created_at
)
SELECT gw,group_id,created_at,doc->'final',doc->'actions',
 COALESCE(CASE WHEN (doc->'dispatch'->-1->>'seq') ~ '^[0-9]{1,6}$' THEN (doc->'dispatch'->-1->>'seq')::int END,0)
FROM chosen WHERE group_id>0 AND doc->'final'->>'outcome' IN ('failed','failed_after_output')
AND (doc->'final'->>'action' IS NOT NULL OR (jsonb_typeof(doc->'actions')='array' AND doc->'actions'<>'[]'::jsonb))
ORDER BY gw LIMIT 256`

type budgetAction struct {
	Code     string `json:"action"`
	Behavior string `json:"behavior"`
	Seq      int    `json:"trigger_seq"`
	Version  int    `json:"rule_version"`
	Outcome  string `json:"outcome"`
}

func projectBudgetTerminal(e *service.BudgetTerminal, final, actions []byte, last int) {
	var f budgetAction
	var list []budgetAction
	_ = json.Unmarshal(final, &f)
	_ = json.Unmarshal(actions, &list)
	e.Outcome, _ = opaquestate.ParseFinalOutcome(f.Outcome)
	if e.Outcome != opaquestate.FinalFailed && e.Outcome != opaquestate.FinalFailedAfterOutput {
		return
	}
	add := func(a budgetAction) {
		code, ok := opaquestate.ParseActionCode(a.Code)
		if !ok || !code.Terminal() {
			return
		}
		b := code.Behavior()
		if code == opaquestate.ActionOpaqueRefused && a.Behavior == opaquestate.BehaviorRootSlotProtection.String() {
			b = opaquestate.BehaviorRootSlotProtection
		}
		if !b.IsZero() && !slices.ContainsFunc(e.Attributed, func(v service.BudgetAttribution) bool { return v.Behavior == b }) {
			e.Attributed = append(e.Attributed, service.BudgetAttribution{Behavior: b, Action: code, Version: a.Version})
		}
	}
	add(f)
	for i := len(list) - 1; i >= 0; i-- {
		if list[i].Seq == last || list[i].Seq == 0 {
			add(list[i])
		}
	}
}

func (r *resilienceRepository) BudgetTerminals(ctx context.Context, start, end time.Time, visit func(service.BudgetTerminal) error) error {
	after := ""
	for {
		batch, n, last, err := r.budgetPage(ctx, budgetRows, start, end, after)
		if err != nil {
			return err
		}
		for _, e := range batch {
			if err = visit(e); err != nil {
				return err
			}
		}
		if n < 256 {
			return nil
		}
		after = last
	}
}

// Tail inserts by primary key, including long-running requests whose event
// time is far behind their commit. The event-time sweep covers transactions
// that commit out of sequence and the pre-start backlog.
func (r *resilienceRepository) BudgetRecent(ctx context.Context, cursors *[2]int64, visit func(service.BudgetTerminal) error) error {
	for i, table := range []string{"usage_logs", "gateway_unbilled_requests"} {
		var top int64
		if err := r.db.QueryRowContext(ctx, "SELECT COALESCE(MAX(id),0) FROM "+table).Scan(&top); err != nil {
			return err
		}
		gw := "gateway_request_id"
		group := "COALESCE(origin_group_id,group_id)"
		if i == 1 {
			gw = "request_id"
			group = "group_id"
		}
		if cursors[i] == 0 {
			cursors[i] = max(0, top-512)
		}
		for cursors[i] < top {
			upper := min(top, cursors[i]+4096)
			query := fmt.Sprintf(`SELECT %s,%s,created_at,opaque_state->'final',opaque_state->'actions',
   COALESCE(CASE WHEN (opaque_state->'dispatch'->-1->>'seq') ~ '^[0-9]{1,6}$' THEN (opaque_state->'dispatch'->-1->>'seq')::int END,0)
   FROM %s WHERE id>$1 AND id<=$2 AND %s IS NOT NULL AND %s>0 AND opaque_state->'final'->>'outcome' IN ('failed','failed_after_output') ORDER BY id`, gw, group, table, gw, group)
			batch, _, _, err := r.budgetPage(ctx, query, cursors[i], upper)
			if err != nil {
				return err
			}
			for _, e := range batch {
				if err = visit(e); err != nil {
					return err
				}
			}
			cursors[i] = upper
		}
	}
	return nil
}

func (r *resilienceRepository) budgetPage(ctx context.Context, query string, args ...any) ([]service.BudgetTerminal, int, string, error) {
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, "", err
	}
	defer func() { _ = rows.Close() }()
	var batch []service.BudgetTerminal
	var n int
	var last string
	for rows.Next() {
		var e service.BudgetTerminal
		var f, a []byte
		var seq int
		if err = rows.Scan(&e.RequestID, &e.GroupID, &e.At, &f, &a, &seq); err != nil {
			return nil, 0, "", err
		}
		n++
		last = e.RequestID
		projectBudgetTerminal(&e, f, a, seq)
		if id, err := uuid.Parse(e.RequestID); len(e.Attributed) > 0 && err == nil && id.String() == e.RequestID {
			batch = append(batch, e)
		}
	}
	return batch, n, last, rows.Err()
}

// Use the same confirmed-rejection and terminal definition as the published
// V0 series. Historical tables have no dedicated baseline column.
var budgetControlV0SQL = budgetGroupTables(3) + "SELECT coalesce(sum(v0),0) FROM (" + strings.TrimSuffix(strings.TrimSpace(opaquestatequeries.Get("b13_v0")), ";") + ") AS series WHERE group_id=$3"

func (r *resilienceRepository) BudgetControlV0(ctx context.Context, group int64, start, end time.Time) (int64, error) {
	var count int64
	err := r.db.QueryRowContext(ctx, budgetControlV0SQL, start, end, group).Scan(&count)
	return count, err
}
