//go:build unit

package resilience

import (
	"context"
	"sync"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/require"
)

// Two turns begun at once: the one that has no predecessor (as the returned
// previous turns show) is the first turn and gets the ingress snapshot; the
// other gets the settings current at its start. Deciding "first", reading
// the group, installing the turn and sealing the previous one are one step.
func TestOpaqueTurnConcurrentBeginFirstTurn(t *testing.T) {
	t.Cleanup(func() { Publish(Defaults()) })
	withGrok := func(v GrokCompactFailedStatusMode) Settings {
		s := Defaults()
		s.EncryptedState.GroupOverrides[4] = EncryptedStateOverride{GrokCompactFailedStatus: ptr(v)}
		return s
	}
	rounds := 1500
	if testing.Short() {
		rounds = 200
	}
	wrong := 0
	for i := 0; i < rounds; i++ {
		Publish(withGrok(GrokCompactLegacyCompleted))
		st := NewRequestState() // ingress snapshot: legacy_completed
		st.SetGroup(4)
		Publish(withGrok(GrokCompactAsUpstream)) // current settings differ
		var turns, previous [2]*OpaqueTurn
		var wg sync.WaitGroup
		start := make(chan struct{})
		for j := range turns {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				turns[j], previous[j] = st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
			}()
		}
		close(start)
		wg.Wait()
		first := 0
		if previous[0] != nil {
			first = 1
		}
		require.Nil(t, previous[first])
		require.Same(t, turns[first], previous[1-first], "the other turn followed the first")
		if turns[first].EncryptedState().GrokCompactFailedStatus != GrokCompactLegacyCompleted ||
			turns[1-first].EncryptedState().GrokCompactFailedStatus != GrokCompactAsUpstream {
			wrong++
		}
		require.Equal(t, int64(4), turns[0].EncryptedState().GroupID)
		require.Equal(t, int64(4), turns[1].EncryptedState().GroupID)
	}
	t.Logf("ingress snapshot given to the later turn: %d/%d rounds", wrong, rounds)
	require.Zero(t, wrong, "rounds where the ingress snapshot went to the later turn, of %d", rounds)
}

// A selection lands in exactly one turn: the one current when the selection
// was stored. When a turn begins at the same moment, either the old turn is
// sealed with the session or the new turn takes it; never neither, never
// both, and the old turn never seals without it while the new turn has it
// from a selection stored before the new turn began.
func TestOpaqueTurnSelectionLandsInOneTurn(t *testing.T) {
	t.Cleanup(func() { Publish(Defaults()) })
	s := Defaults()
	s.EncryptedState.CollabLosslessSend = CollabLosslessSendOn
	s.EncryptedState.RolloutPercent = 50
	Publish(s)
	rounds := 1000
	if testing.Short() {
		rounds = 200
	}
	for i := 0; i < rounds; i++ {
		st := NewRequestState()
		st.SetGroup(3)
		old, _ := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
		var next *OpaqueTurn
		var wg sync.WaitGroup
		start := make(chan struct{})
		wg.Add(2)
		go func() {
			defer wg.Done()
			<-start
			st.SetSession(3, "selected", nil)
		}()
		go func() {
			defer wg.Done()
			<-start
			next, _ = st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
		}()
		close(start)
		wg.Wait()
		old.mu.Lock()
		oldHas := old.sessionKnown && old.session == "selected"
		old.mu.Unlock()
		next.mu.Lock()
		nextHas := next.sessionKnown && next.session == "selected"
		next.mu.Unlock()
		require.True(t, oldHas != nextHas, "round %d: the selection is in exactly one turn (old %v, new %v)", i, oldHas, nextHas)
	}
}

// Export is final. Without a recorder it still freezes the view; with one it
// seals the recorder, so a write that arrives after the export (late
// billing) is dropped and counted, and a second export is identical.
func TestOpaqueTurnExportIsFinal(t *testing.T) {
	t.Cleanup(func() { Publish(Defaults()) })
	st := NewRequestState()
	st.SetGroup(3)
	bare, _ := st.BeginOpaqueTurn(nil, opaquestate.TenantDigester{})
	raw, err := bare.Export()
	require.NoError(t, err)
	require.Nil(t, raw)
	st.SetGroup(7)
	require.Equal(t, int64(3), bare.EncryptedState().GroupID, "exported without a recorder: frozen")

	st2 := NewRequestState()
	st2.SetGroup(3)
	rec := opaquestate.NewRecorder()
	turn, _ := st2.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
	billing := CarryOpaqueTurn(context.Background(), WithOpaqueTurn(context.Background(), turn))
	opaquestate.FromContext(billing).AddOutputItems(opaquestate.CategoryReasoning, 1)
	first, err := turn.Export()
	require.NoError(t, err)
	require.NotNil(t, first)
	before := opaquestate.WritesAfterSeal()
	opaquestate.FromContext(billing).AddOutputItems(opaquestate.CategoryReasoning, 1) // late billing
	opaquestate.FromContext(billing).RecordFinal(opaquestate.Final{Outcome: opaquestate.FinalCompleted})
	require.Equal(t, uint64(2), opaquestate.WritesAfterSeal()-before)
	second, err := turn.Export()
	require.NoError(t, err)
	require.Equal(t, string(first), string(second))
	require.True(t, rec.Sealed())
}
