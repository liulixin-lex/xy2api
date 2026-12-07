//go:build unit

package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

type budgetReplayFixture struct {
	BudgetSource
	BudgetStore
	offline bool
	counted map[string]bool
}

func (f *budgetReplayFixture) BudgetControlV0(context.Context, int64, time.Time, time.Time) (int64, error) {
	return 0, nil
}

func (f *budgetReplayFixture) CountBudgetTerminal(_ context.Context, e BudgetTerminal, _ resilience.ErrorBudgetSettings, _ int64) ([]BudgetCrossing, error) {
	if f.offline {
		return nil, errors.New("offline")
	}
	f.counted[e.RequestID] = true
	return nil, nil
}

func TestErrorBudgetOfflineReplay(t *testing.T) {
	now := time.Now()
	f := &budgetReplayFixture{offline: true, counted: map[string]bool{}}
	w := budgetWorker{source: f, store: f}
	rows := []BudgetTerminal{{RequestID: "synthetic-a", GroupID: 3, At: now, Outcome: opaquestate.FinalFailed}, {RequestID: "synthetic-b", GroupID: 3, At: now, Outcome: opaquestate.FinalFailed}}
	read := func(_ context.Context, visit func(BudgetTerminal) error) error {
		for _, e := range rows {
			if err := visit(e); err != nil {
				return err
			}
		}
		return nil
	}
	require.Error(t, w.scan(t.Context(), now, read))
	require.Error(t, w.scan(t.Context(), now, read))
	require.EqualValues(t, 2, w.pending.Load(), "repeated observations do not inflate pending count")
	f.offline = false
	empty := func(context.Context, func(BudgetTerminal) error) error { return nil }
	require.NoError(t, w.scan(t.Context(), now, empty))
	require.Zero(t, w.pending.Load())
	require.Len(t, f.counted, 2)
	// Reconstruct a process without the old cursor or local buffer. The row
	// owner already stored both requests before the first attempted flush.
	restarted := budgetWorker{source: f, store: f}
	require.NoError(t, restarted.scan(t.Context(), now, read))
	require.Len(t, f.counted, 2)
}
