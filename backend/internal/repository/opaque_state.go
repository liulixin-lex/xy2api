package repository

import (
	"context"
	"database/sql"
	"errors"

	"github.com/lib/pq"
	dbent "github.com/liulixin-lex/xy2api/ent"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// The opaque-state record is an optional observation riding on usage rows.
// Two layers keep it from ever costing a row:
//
//  1. opaqueStateSQL binds only the normalized record: it is decoded into
//     the typed storage schema and encoded again (opaquestate.NormalizeRecord),
//     so the value can only hold what PostgreSQL jsonb accepts. A record that
//     does not fit is bound as NULL and counted.
//  2. insertWithOpaqueStateFallback runs every usage write that binds a
//     record. If the database still refuses the statement with a data error
//     (SQLSTATE class 22, or 54000 for an oversized value), it runs it once
//     more with the record NULL and counts that. Inside a transaction the
//     first attempt runs under a savepoint, so the retry does not find the
//     transaction aborted.

// Records that were not stored as given are counted on the opaque-state
// health counters (fixed enumerations, never the bounded metric store):
// storage_refused_<reason> (the record did not fit the schema; stored NULL),
// storage_null_retry (the database refused the row with the record; stored
// NULL), storage_null_retry_failed (the row failed without the record too).
func noteOpaqueStateStorage(c resilience.OpaqueStateCounter) { resilience.NoteOpaqueStateCounter(c) }

// bindOpaqueState binds the record of a usage or unbilled row; tests replace
// it to reach the database fallback with values the schema would refuse.
var bindOpaqueState = opaqueStateSQL

// opaqueStateSQL binds the optional opaque-state record.
func opaqueStateSQL(raw []byte) any {
	if len(raw) == 0 {
		return nil
	}
	out, err := opaquestate.NormalizeRecord(raw)
	switch {
	case err == nil:
		return string(out)
	case errors.Is(err, opaquestate.ErrRecordEmpty):
	case errors.Is(err, opaquestate.ErrRecordSize):
		noteOpaqueStateStorage(resilience.OpaqueCountStorageRefusedSize)
	case errors.Is(err, opaquestate.ErrRecordInvalid):
		noteOpaqueStateStorage(resilience.OpaqueCountStorageRefusedInvalid)
	default:
		noteOpaqueStateStorage(resilience.OpaqueCountStorageRefusedDecode)
	}
	return nil
}

// opaqueStateDataError reports whether err is the database refusing a value
// (a data exception or an oversized value), the only kind of failure the
// optional record can cause.
func opaqueStateDataError(err error) bool {
	var pqErr *pq.Error
	if !errors.As(err, &pqErr) {
		return false
	}
	return pqErr.Code.Class() == "22" || pqErr.Code == "54000"
}

// executorInTransaction reports whether statements on sqlq run inside a
// transaction (a *sql.Tx, or an ent transaction carried by ctx).
func executorInTransaction(ctx context.Context, sqlq sqlExecutor) bool {
	switch sqlq.(type) {
	case *sql.DB:
		return false
	case *sql.Tx:
		return true
	}
	return dbent.TxFromContext(ctx) != nil
}

const opaqueStateSavepoint = "opaque_state_row"

// insertWithOpaqueStateFallback runs insert with args. When args[idx] (the
// opaque_state argument) is set and the database refuses the statement with
// a data error, it runs insert once more with that argument NULL.
func insertWithOpaqueStateFallback(ctx context.Context, sqlq sqlExecutor, args []any, idx int, insert func(args []any) error) error {
	if idx < 0 || idx >= len(args) || args[idx] == nil {
		return insert(args)
	}
	tx := executorInTransaction(ctx, sqlq)
	if tx {
		if _, err := sqlq.ExecContext(ctx, "SAVEPOINT "+opaqueStateSavepoint); err != nil {
			return insert(args)
		}
	}
	release := func() {
		if tx {
			_, _ = sqlq.ExecContext(ctx, "RELEASE SAVEPOINT "+opaqueStateSavepoint)
		}
	}
	err := insert(args)
	if err == nil {
		release()
		return nil
	}
	if !opaqueStateDataError(err) {
		return err
	}
	if tx {
		if _, rbErr := sqlq.ExecContext(ctx, "ROLLBACK TO SAVEPOINT "+opaqueStateSavepoint); rbErr != nil {
			noteOpaqueStateStorage(resilience.OpaqueCountStorageNullRetryFailed)
			return err
		}
	}
	retry := append([]any(nil), args...)
	retry[idx] = nil
	if retryErr := insert(retry); retryErr != nil {
		noteOpaqueStateStorage(resilience.OpaqueCountStorageNullRetryFailed)
		return retryErr
	}
	release()
	noteOpaqueStateStorage(resilience.OpaqueCountStorageNullRetry)
	return nil
}
