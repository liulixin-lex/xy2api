package service_test

import (
	"context"
	"crypto/sha256"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

// A test peer can grant only the exact attempt for which it has recorded
// non-acceptance. All state is private to this verifier in this process.
type twoHopReservation struct {
	scope  resilience.CrossHopReplayScope
	unused atomic.Bool
	calls  atomic.Int32
}

func (r *twoHopReservation) ReserveVerifiedReplay(ctx context.Context, scope resilience.CrossHopReplayScope) bool {
	r.calls.Add(1)
	deadline, ok := ctx.Deadline()
	return ok && !deadline.After(r.scope.Deadline) && scope == r.scope && r.unused.CompareAndSwap(true, false)
}

func TestUnifiedTwoHopLocalReservation(t *testing.T) {
	scope := resilience.CrossHopReplayScope{RequestDigest: sha256.Sum256([]byte("local fixture")), AccountID: 21, ParentID: "parent-1", Owner: "xcpa", AttemptID: "attempt-2", Deadline: time.Now().Add(time.Minute)}
	r := &twoHopReservation{scope: scope}
	reserve := func(s resilience.CrossHopReplayScope) bool {
		return resilience.ReserveCrossHopReplay(t.Context(), r, s, false)
	}
	require.False(t, reserve(scope), "peer has no non-acceptance record")
	r.unused.Store(true)
	require.False(t, resilience.ReserveCrossHopReplay(t.Context(), nil, scope, false))
	require.False(t, resilience.ReserveCrossHopReplay(t.Context(), r, scope, true))
	canceled, cancel := context.WithCancel(t.Context())
	cancel()
	require.False(t, resilience.ReserveCrossHopReplay(canceled, r, scope, false))
	wrongOwner := scope
	wrongOwner.Owner = "xy"
	require.False(t, reserve(wrongOwner))
	require.EqualValues(t, 1, r.calls.Load(), "visible, canceled and wrong-owner requests must stop before the verifier")
	for _, change := range []func(*resilience.CrossHopReplayScope){
		func(s *resilience.CrossHopReplayScope) { s.RequestDigest = sha256.Sum256([]byte("other")) },
		func(s *resilience.CrossHopReplayScope) { s.AccountID++ },
		func(s *resilience.CrossHopReplayScope) { s.ParentID = "parent-2" },
		func(s *resilience.CrossHopReplayScope) { s.AttemptID = "attempt-3" },
		func(s *resilience.CrossHopReplayScope) { s.Deadline = s.Deadline.Add(time.Minute) },
	} {
		other := scope
		change(&other)
		require.False(t, reserve(other))
	}
	var admitted atomic.Int32
	var wg sync.WaitGroup
	start := make(chan struct{})
	for range 16 {
		wg.Go(func() {
			<-start
			if reserve(scope) {
				admitted.Add(1)
			}
		})
	}
	close(start)
	wg.Wait()
	require.EqualValues(t, 1, admitted.Load())
	require.False(t, reserve(scope))
	t.Logf("in-process fixture: contenders=16 admitted=%d provider sockets opened=0", admitted.Load())
}
