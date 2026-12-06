//go:build unit

package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"entgo.io/ent/dialect"
	entsql "entgo.io/ent/dialect/sql"
	dbent "github.com/liulixin-lex/xy2api/ent"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/pagination"
	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// opaqueStateTestRecord is a record the recorder exported.
func opaqueStateTestRecord(t *testing.T) json.RawMessage {
	t.Helper()
	r := opaquestate.NewRecorder()
	var in opaquestate.Census
	in.Items.Add(opaquestate.CategoryReasoning, 2)
	r.RecordCensus(in)
	seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 7, Out: in.Items})
	r.FinishDispatch(seq, opaquestate.DispatchResult{HTTPStatus: 200, Outcome: opaquestate.OutcomeOK})
	r.RecordFinal(opaquestate.Final{Outcome: opaquestate.FinalCompleted, HTTPStatus: 200})
	raw, err := r.JSON()
	require.NoError(t, err)
	out, err := opaquestate.NormalizeRecord(raw)
	require.NoError(t, err)
	return out
}

// Values PostgreSQL refuses in jsonb (the review's counterexamples), placed
// in fields of the record: the storage schema refuses the record.
var opaqueStateRejectedByPostgres = map[string]string{
	"lone_surrogate": `{"v":1,"record":"\ud800"}`,                        // SQLSTATE 22P02
	"numeric_range":  `{"v":1,"record":"complete","not_sent":1e1000000}`, // SQLSTATE 22003
}

// The same values under keys outside the schema: the schema keeps the rest
// of the record and drops them.
var opaqueStateStrippedKeys = map[string]string{
	"lone_surrogate": `{"v":1,"record":"complete","note":"\ud800"}`,
	"numeric_range":  `{"v":1,"record":"complete","n":1e1000000}`,
}

func opaqueStorageNullRetries() int64 {
	return resilience.OpaqueStateHealthCount(resilience.OpaqueCountStorageNullRetry)
}

func usageRowForOpaqueTest(id int64, requestID string, opaque json.RawMessage) *service.UsageLog {
	return &service.UsageLog{UserID: id, APIKeyID: id, AccountID: id, RequestID: requestID, GatewayRequestID: new(requestID), Model: "fixture",
		InputTokens: 3, OutputTokens: 4, TotalCost: 0.5, ActualCost: 0.5, RateMultiplier: 1,
		CreatedAt: time.Now().UTC(), OpaqueState: opaque}
}

func readOpaqueState(t *testing.T, db *sql.DB, table, requestID string) (stored sql.NullString, rows int) {
	t.Helper()
	q := fmt.Sprintf("SELECT opaque_state::text FROM %s WHERE request_id = $1", table)
	r, err := db.QueryContext(context.Background(), q, requestID)
	require.NoError(t, err)
	defer func() { require.NoError(t, r.Close()) }()
	for r.Next() {
		require.NoError(t, r.Scan(&stored))
		rows++
	}
	require.NoError(t, r.Err())
	return stored, rows
}

// TestOpaqueStateStorageNeverLosesRows runs every usage write path against
// a real PostgreSQL with a valid record, with records the storage schema
// refuses (layer 1: stored NULL) and with values bound straight to the
// database past the schema (layer 2: the database refuses them, the row is
// written again without the record).
func TestOpaqueStateStorageNeverLosesRows(t *testing.T) {
	ctx := context.Background()
	db := observePostgres(t)
	require.NoError(t, ApplyMigrations(ctx, db))
	const id int64 = 9301
	for _, stmt := range []string{
		"INSERT INTO groups(id,name,platform) VALUES (9301,'fixture','openai')",
		"INSERT INTO users(id,email,password_hash) VALUES (9301,'fixture@example.test','fixture')",
		"INSERT INTO accounts(id,name,platform,type) VALUES (9301,'fixture','openai','apikey')",
		"INSERT INTO api_keys(id,user_id,key,name) VALUES (9301,9301,'synthetic-opaque','fixture')",
	} {
		_, err := db.ExecContext(ctx, stmt)
		require.NoError(t, err)
	}
	repo := newUsageLogRepositoryWithSQL(dbent.NewClient(dbent.Driver(entsql.OpenDB(dialect.Postgres, db))), db)
	good := opaqueStateTestRecord(t)
	n := 0
	next := func(path string) string {
		n++
		return fmt.Sprintf("opaque-%s-%d", path, n)
	}

	type writer struct {
		name  string
		table string
		write func(t *testing.T, requestID string, opaque json.RawMessage) error
	}
	writers := []writer{
		{"single", "usage_logs", func(t *testing.T, requestID string, opaque json.RawMessage) error {
			_, err := repo.createSingle(ctx, db, usageRowForOpaqueTest(id, requestID, opaque))
			return err
		}},
		{"batch", "usage_logs", func(t *testing.T, requestID string, opaque json.RawMessage) error {
			_, err := repo.Create(ctx, usageRowForOpaqueTest(id, requestID, opaque))
			return err
		}},
		{"best_effort_batch", "usage_logs", func(t *testing.T, requestID string, opaque json.RawMessage) error {
			return repo.CreateBestEffort(ctx, usageRowForOpaqueTest(id, requestID, opaque))
		}},
		{"no_result", "usage_logs", func(t *testing.T, requestID string, opaque json.RawMessage) error {
			return execUsageLogInsertNoResult(ctx, db, prepareUsageLogInsert(usageRowForOpaqueTest(id, requestID, opaque)))
		}},
		{"transaction", "usage_logs", func(t *testing.T, requestID string, opaque json.RawMessage) error {
			tx, err := db.BeginTx(ctx, nil)
			require.NoError(t, err)
			defer func() { _ = tx.Rollback() }()
			// The settled-billing write: a statement before and after the
			// usage row in the same transaction.
			if _, err := tx.ExecContext(ctx, "SELECT 1"); err != nil {
				return err
			}
			if _, err := (&usageLogRepository{}).createSingle(ctx, tx, usageRowForOpaqueTest(id, requestID, opaque)); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, "SELECT 1"); err != nil {
				return err
			}
			return tx.Commit()
		}},
		{"unbilled", "gateway_unbilled_requests", func(t *testing.T, requestID string, opaque json.RawMessage) error {
			return repo.CreateUnbilledRequest(ctx, &service.GatewayUnbilledRequest{RequestID: requestID, CreatedAt: time.Now().UTC(),
				UserID: id, APIKeyID: id, Model: "fixture", Result: resilience.RequestFailed, OpaqueState: opaque})
		}},
		{"billing_command", "usage_logs", func(t *testing.T, requestID string, opaque json.RawMessage) error {
			// The billing intent stores the usage snapshot in its command
			// (jsonb), and the settled row is written from the command read
			// back in a transaction.
			billing := &usageBillingRepository{db: db}
			cmd := &service.UsageBillingCommand{RequestID: requestID, APIKeyID: id, UserID: id, AccountID: id,
				RequestFingerprint: "fp-" + requestID, Usage: usageRowForOpaqueTest(id, requestID, opaque)}
			original, err := billing.prepareBillingIntent(ctx, cmd)
			if err != nil {
				return err
			}
			tx, err := db.BeginTx(ctx, nil)
			require.NoError(t, err)
			defer func() { _ = tx.Rollback() }()
			if err := persistSettledBillingUsage(ctx, tx, original, true); err != nil {
				return err
			}
			return tx.Commit()
		}},
	}

	for _, w := range writers {
		t.Run(w.name, func(t *testing.T) {
			// A valid record is stored as exported.
			requestID := next(w.name)
			require.NoError(t, w.write(t, requestID, good))
			stored, rows := readOpaqueState(t, db, w.table, requestID)
			require.Equal(t, 1, rows)
			require.True(t, stored.Valid)
			require.JSONEq(t, string(good), stored.String)

			// Layer 1: a record the schema refuses is stored NULL; the row
			// is written.
			for name, bad := range opaqueStateRejectedByPostgres {
				requestID := next(w.name + "-" + name)
				require.NoError(t, w.write(t, requestID, json.RawMessage(bad)), name)
				stored, rows := readOpaqueState(t, db, w.table, requestID)
				require.Equal(t, 1, rows, name)
				require.False(t, stored.Valid, name)
			}
			for name, doc := range opaqueStateStrippedKeys {
				requestID := next(w.name + "-strip-" + name)
				require.NoError(t, w.write(t, requestID, json.RawMessage(doc)), name)
				stored, rows := readOpaqueState(t, db, w.table, requestID)
				require.Equal(t, 1, rows, name)
				require.True(t, stored.Valid, name)
				require.NotContains(t, stored.String, "note", name)
				require.NotContains(t, stored.String, `"n"`, name)
				_, err := opaquestate.NormalizeRecord([]byte(stored.String))
				require.NoError(t, err, name)
			}

			// Layer 2: bind the values straight to the database. It refuses
			// them; the row is written again without the record.
			bindOpaqueState = func(raw []byte) any {
				if len(raw) == 0 {
					return nil
				}
				return string(raw)
			}
			snapshotBillingUsage = func(u *service.UsageLog) *service.UsageLog {
				s := service.BillingUsageSnapshot(u)
				if s != nil && u != nil {
					s.OpaqueState = append(json.RawMessage(nil), u.OpaqueState...)
				}
				return s
			}
			t.Cleanup(func() { bindOpaqueState, snapshotBillingUsage = opaqueStateSQL, service.BillingUsageSnapshot })
			for name, bad := range opaqueStateRejectedByPostgres {
				before := opaqueStorageNullRetries()
				requestID := next(w.name + "-db-" + name)
				require.NoError(t, w.write(t, requestID, json.RawMessage(bad)), name)
				stored, rows := readOpaqueState(t, db, w.table, requestID)
				require.Equal(t, 1, rows, name)
				require.False(t, stored.Valid, name)
				require.Greater(t, opaqueStorageNullRetries(), before, name)
			}
			bindOpaqueState, snapshotBillingUsage = opaqueStateSQL, service.BillingUsageSnapshot
		})
	}

	// The read side returns the normalized record.
	requestID := next("read")
	_, err := repo.createSingle(ctx, db, usageRowForOpaqueTest(id, requestID, good))
	require.NoError(t, err)
	var rowID int64
	require.NoError(t, db.QueryRowContext(ctx, "SELECT id FROM usage_logs WHERE request_id=$1", requestID).Scan(&rowID))
	log, err := repo.GetByID(ctx, rowID)
	require.NoError(t, err)
	require.JSONEq(t, string(good), string(log.OpaqueState))

	// Administrator request history returns the record of an unbilled row
	// too (and of a billed one).
	unbilledID := next("admin-unbilled")
	require.NoError(t, repo.CreateUnbilledRequest(ctx, &service.GatewayUnbilledRequest{RequestID: unbilledID,
		CreatedAt: time.Now().UTC(), UserID: id, APIKeyID: id, GroupID: new(id), Model: "fixture",
		Result: resilience.RequestFailed, OpaqueState: good}))
	from, to := time.Now().Add(-time.Hour), time.Now().Add(time.Hour)
	page, _, err := repo.ListAdminRequests(ctx, pagination.PaginationParams{PageSize: 200},
		usagestats.UsageLogFilters{StartTime: &from, EndTime: &to})
	require.NoError(t, err)
	seen := map[string]bool{}
	for _, item := range page {
		if item.GatewayRequestID == nil {
			continue
		}
		switch {
		case *item.GatewayRequestID == unbilledID:
			require.Equal(t, "unbilled", item.Source)
			require.JSONEq(t, string(good), string(item.Log.OpaqueState))
			seen["unbilled"] = true
		case strings.HasPrefix(*item.GatewayRequestID, "opaque-read"):
			require.JSONEq(t, string(good), string(item.Log.OpaqueState))
			seen["usage"] = true
		}
	}
	require.True(t, seen["unbilled"], "an unbilled row reaches the administrator history with its record")
}
