//go:build unit

package resilience

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"runtime"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/require"
)

func turnTenant(t *testing.T, tenant int64) opaquestate.TenantDigester {
	t.Helper()
	d, err := opaquestate.NewDigester([]byte("unit-test-secret-not-a-real-key"))
	require.NoError(t, err)
	return d.ForTenant(tenant)
}

// A turn is pinned to contexts. A context keeps its turn after the
// connection begins another one, so billing, policy records and queued work
// that captured a turn's context keep writing to that turn.
func TestOpaqueTurnOwnership(t *testing.T) {
	bg := context.Background()
	st := NewRequestState()
	ctx := WithRequestState(bg, st)
	require.Nil(t, opaquestate.FromContext(ctx), "no turn pinned")

	recA := opaquestate.NewRecorder()
	turnA, prev := st.BeginOpaqueTurn(recA, turnTenant(t, 77))
	require.Nil(t, prev)
	require.Same(t, turnA, st.OpaqueTurn())
	ctxA := WithOpaqueTurn(ctx, turnA)
	require.Same(t, recA, opaquestate.FromContext(ctxA))
	require.Equal(t, int64(77), opaquestate.DigesterFromContext(ctxA).Tenant())
	require.Same(t, turnA, OpaqueTurnFrom(ctxA))
	require.Nil(t, opaquestate.FromContext(ctx), "beginning a turn changes no existing context")

	// Handoffs made during turn A.
	billingA := CarryOpaqueTurn(WithRequestState(bg, st), ctxA)
	child := NewCollabChildState(st)
	childCtx := WithRequestState(ctxA, child)
	require.Same(t, recA, opaquestate.FromContext(childCtx), "a collaboration attempt shares the turn")
	cc, cp := child.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	require.Nil(t, cc, "a child never begins a turn")
	require.Nil(t, cp)
	require.Nil(t, opaquestate.FromContext(WithRequestState(bg, st)), "a rebuilt context without CarryOpaqueTurn records nothing")

	// The connection begins turn B.
	st.BeginGatewayTurn(time.Now())
	recB := opaquestate.NewRecorder()
	turnB, prev := st.BeginOpaqueTurn(recB, turnTenant(t, 77))
	require.Same(t, turnA, prev, "the previous turn is returned for export")
	ctxB := WithOpaqueTurn(ctx, turnB)

	require.Same(t, recA, opaquestate.FromContext(ctxA))
	require.Same(t, recA, opaquestate.FromContext(billingA))
	require.Same(t, recA, opaquestate.FromContext(childCtx))
	rebuilt := CarryOpaqueTurn(WithRequestState(bg, StateFrom(ctxA)), ctxA)
	require.Same(t, recA, opaquestate.FromContext(rebuilt), "rebuilt from the old parent after the switch")
	require.Same(t, recB, opaquestate.FromContext(ctxB))
	opaquestate.FromContext(billingA).RecordNotSent()
	require.Equal(t, 1, recA.Snapshot().NotSent)
	require.True(t, recB.Empty())

	// A temporary state attached for a probe does not record into the turn.
	require.Nil(t, opaquestate.FromContext(WithRequestState(ctxA, NewRequestState())))
	require.False(t, opaquestate.DigesterFromContext(WithRequestState(ctxA, NewRequestState())).Usable())
	require.Nil(t, opaquestate.FromContext(WithRequestState(opaquestate.NewContext(bg, opaquestate.NewRecorder()), NewRequestState())))
	require.Nil(t, opaquestate.FromContext(WithOpaqueTurn(ctxA, nil)), "a nil turn masks")

	// The last turn is exported at the end; contexts still hold it.
	require.Same(t, turnB, st.EndOpaqueTurn())
	require.Nil(t, st.OpaqueTurn())
	require.Same(t, recB, opaquestate.FromContext(ctxB))

	var none *RequestState
	nt, np := none.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	require.Nil(t, nt)
	require.Nil(t, np)
	require.Nil(t, none.OpaqueTurn())
	require.Nil(t, none.EndOpaqueTurn())
	var nilTurn *OpaqueTurn
	require.Nil(t, nilTurn.OpaqueRecorder())
	require.False(t, nilTurn.OpaqueDigester().Usable())
	require.Nil(t, nilTurn.Settings())
}

// Each turn has its own settings snapshot: the first one is the request's
// ingress snapshot, a later turn takes the settings current when it begins,
// and a turn keeps its snapshot after newer settings are published.
func TestOpaqueTurnSettingsSnapshots(t *testing.T) {
	t.Cleanup(func() { Publish(Defaults()) })
	withGrok := func(v GrokCompactFailedStatusMode) Settings {
		s := Defaults()
		s.EncryptedState.GroupOverrides[4] = EncryptedStateOverride{GrokCompactFailedStatus: ptr(v)}
		return s
	}
	Publish(withGrok(GrokCompactLegacyCompleted))
	st := NewRequestState() // ingress snapshot
	st.SetGroup(4)
	ctx := WithRequestState(context.Background(), st)
	Publish(withGrok(GrokCompactAsUpstream))

	first, _ := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	ctx1 := WithOpaqueTurn(ctx, first)
	require.Equal(t, GrokCompactLegacyCompleted, EncryptedStateFrom(ctx1).GrokCompactFailedStatus, "the first turn uses the ingress snapshot")

	st.BeginGatewayTurn(time.Now())
	second, _ := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	ctx2 := WithOpaqueTurn(ctx, second)
	require.Equal(t, GrokCompactAsUpstream, EncryptedStateFrom(ctx2).GrokCompactFailedStatus, "a new turn takes the current settings")

	Publish(withGrok(GrokCompactLegacyCompleted))
	require.Equal(t, GrokCompactLegacyCompleted, EncryptedStateFrom(ctx1).GrokCompactFailedStatus)
	require.Equal(t, GrokCompactAsUpstream, EncryptedStateFrom(ctx2).GrokCompactFailedStatus)
	require.Same(t, second.Settings(), OpaqueTurnFrom(ctx2).Settings())
}

// A collaboration child follows its request's frozen view (configuration
// group and session buckets); the group serving the child only schedules and
// bills it.
func TestOpaqueTurnChildFollowsTheRequestView(t *testing.T) {
	t.Cleanup(func() { Publish(Defaults()) })
	s := Defaults()
	s.EncryptedState.GroupOverrides[11] = EncryptedStateOverride{
		CompactionOnReject:   ptr(CompactionFail),
		ClaudeSignatureClock: ptr(ClaudeSignatureClockRequestBudget),
		RolloutPercent:       ptr(50),
	}
	Publish(s)
	now := time.Now()

	// Find a session in the trial bucket of group 11.
	session := ""
	for i := 0; session == ""; i++ {
		key := fmt.Sprintf("child-%d", i)
		if s.EncryptedStateFor(11, key).ClaudeSignatureClockBucket == opaquestate.BucketTrial {
			session = key
		}
	}

	st := NewRequestState()
	st.SetGroup(11)
	turn, _ := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	ctx := WithOpaqueTurn(WithRequestState(context.Background(), st), turn)
	st.SetSession(11, session, nil)
	parent := EncryptedStateFrom(ctx)
	require.Equal(t, int64(11), parent.GroupID)
	require.Equal(t, CompactionFail, parent.CompactionOnRejectAt(now).Mode)
	require.Equal(t, ClaudeSignatureClockRequestBudget, parent.ClaudeSignatureClock)

	// The request falls back to group 12; a collaboration attempt is served there.
	st.MarkFallback(11)
	st.SetGroup(12)
	child := NewCollabChildState(st)
	require.Equal(t, int64(12), child.GroupID(), "scheduling and billing use the serving group")
	require.Equal(t, int64(11), child.EncryptedStateGroup())
	require.Equal(t, parent, EncryptedStateFrom(WithRequestState(ctx, child)), "the pinned turn's frozen view")

	// Without a pinned turn the child still resolves its request's group and session.
	detached := EncryptedStateFrom(WithRequestState(context.Background(), child))
	require.Equal(t, int64(11), detached.GroupID)
	require.Equal(t, CompactionFail, detached.CompactionOnRejectAt(now).Mode)
	require.Equal(t, opaquestate.BucketTrial, detached.ClaudeSignatureClockBucket)

	// The frozen view does not change when the session changes later.
	st.SetSession(12, "another-session", nil)
	require.Equal(t, parent, EncryptedStateFrom(ctx))
	require.Equal(t, parent, turn.EncryptedState())

	// FreezeEncryptedState freezes without a session.
	other := NewRequestState()
	other.SetGroup(11)
	t2, _ := other.BeginOpaqueTurn(nil, opaquestate.TenantDigester{})
	frozen := t2.FreezeEncryptedState()
	other.SetSession(11, session, nil)
	require.Equal(t, frozen, t2.EncryptedState())
	require.Equal(t, opaquestate.BucketControl, frozen.ClaudeSignatureClockBucket, "frozen before the session was known")
}

// Resolving the view records the request's buckets even when nothing else
// happens: the denominator of the same-group concurrent comparison.
func TestOpaqueTurnRecordsAssignments(t *testing.T) {
	t.Cleanup(func() { Publish(Defaults()) })
	s := Defaults()
	s.EncryptedState = LegacyEncryptedStateSettings()
	s.EncryptedState.GroupOverrides[21] = EncryptedStateOverride{
		CompactionOnReject:       ptr(CompactionInformThenOmit),
		CompactionHoldoutPercent: ptr(10),
		ClaudeSignatureClock:     ptr(ClaudeSignatureClockRequestBudget),
		RolloutPercent:           ptr(50),
	}
	Publish(s)
	find := func(want opaquestate.Bucket) string {
		for i := 0; ; i++ {
			key := fmt.Sprintf("assign-%d", i)
			if s.EncryptedStateFor(21, key).Assignments()[0].Bucket == want {
				return key
			}
		}
	}
	records := map[opaquestate.Bucket]string{}
	for _, bucket := range []opaquestate.Bucket{opaquestate.BucketHoldout, opaquestate.BucketTrial} {
		st := NewRequestState()
		st.SetGroup(21)
		rec := opaquestate.NewRecorder()
		turn, _ := st.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
		ctx := WithOpaqueTurn(WithRequestState(context.Background(), st), turn)
		st.SetSession(21, find(bucket), nil) // the selection freezes the view and records its buckets
		EncryptedStateFrom(ctx)
		EncryptedStateFrom(ctx) // resolving again records nothing more
		require.False(t, rec.Empty())
		snap := rec.Snapshot()
		require.Len(t, snap.Assignments, 2, "compaction and the claude clock are bucketed; origin retry keeps its control value")
		require.Equal(t, opaquestate.ExperimentCompactionOnReject, snap.Assignments[0].Experiment)
		require.Equal(t, bucket, snap.Assignments[0].Bucket)
		raw, err := json.Marshal(snap.Assignments[0])
		require.NoError(t, err)
		records[bucket] = string(raw)
	}
	require.JSONEq(t, `{"experiment":"compaction_on_reject","behavior":"checkpoint_protection","bucket":"holdout","rule_version":1}`, records[opaquestate.BucketHoldout])
	require.JSONEq(t, `{"experiment":"compaction_on_reject","behavior":"checkpoint_protection","bucket":"trial","rule_version":1}`, records[opaquestate.BucketTrial])

	// Defaults bucket nothing, so nothing is recorded.
	legacyDefaults := Defaults()
	legacyDefaults.EncryptedState = LegacyEncryptedStateSettings()
	Publish(legacyDefaults)
	st := NewRequestState()
	rec := opaquestate.NewRecorder()
	turn, _ := st.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
	EncryptedStateFrom(WithOpaqueTurn(WithRequestState(context.Background(), st), turn))
	require.True(t, rec.Empty())
}

// A late reader of a turn sees that turn's final view. Turn A resolves
// without a session; the connection begins turn B, which takes another group
// and selects; reading A afterwards still gives A's group and no session. B
// starts without A's session until it selects or reuses it.
func TestOpaqueTurnLateReadKeepsItsOwnView(t *testing.T) {
	t.Cleanup(func() { Publish(Defaults()) })
	s := Defaults()
	s.EncryptedState.GroupOverrides[11] = EncryptedStateOverride{
		ClaudeSignatureClock: ptr(ClaudeSignatureClockRequestBudget),
		RolloutPercent:       ptr(50),
	}
	s.EncryptedState.GroupOverrides[12] = EncryptedStateOverride{Classifier: ptr(EncryptedClassifierLegacy)}
	Publish(s)
	trialSession := ""
	for i := 0; trialSession == ""; i++ {
		key := fmt.Sprintf("late-%d", i)
		if s.EncryptedStateFor(11, key).ClaudeSignatureClockBucket == opaquestate.BucketTrial {
			trialSession = key
		}
	}

	st := NewRequestState()
	st.SetGroup(11)
	conn := WithRequestState(context.Background(), st)
	turnA, _ := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	ctxA := WithOpaqueTurn(conn, turnA)
	billingA := CarryOpaqueTurn(context.Background(), ctxA)
	early := EncryptedStateFrom(ctxA)
	require.Equal(t, int64(11), early.GroupID)
	require.Equal(t, opaquestate.BucketControl, early.ClaudeSignatureClockBucket, "no session yet")

	// Turn B: another group, a selection with a session.
	turnB, prev := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	require.Same(t, turnA, prev)
	st.SetGroup(12)
	st.SetSession(12, trialSession, nil)
	ctxB := WithOpaqueTurn(conn, turnB)
	require.Equal(t, int64(12), EncryptedStateFrom(ctxB).GroupID)

	want := s.EncryptedStateFor(11, "")
	require.Equal(t, want, EncryptedStateFrom(ctxA), "A was sealed without a session when B began")
	require.Equal(t, want, EncryptedStateFrom(billingA), "late billing reads A's final view")
	require.Equal(t, want, turnA.EncryptedState())

	// Turn C does not take B's session; it selects again or reuses it.
	turnC, _ := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	st.SetGroup(11)
	ctxC := WithOpaqueTurn(conn, turnC)
	require.Equal(t, opaquestate.BucketControl, EncryptedStateFrom(ctxC).ClaudeSignatureClockBucket,
		"the state still holds B's session, the new turn does not use it")
	st.ReuseSessionForTurn()
	require.Equal(t, opaquestate.BucketTrial, EncryptedStateFrom(ctxC).ClaudeSignatureClockBucket, "kept by the connection")
	require.Equal(t, s.EncryptedStateFor(11, trialSession), turnC.EncryptedState())

	// Ending seals too; later state changes reach no ended turn.
	turnD, _ := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	require.Same(t, turnD, st.EndOpaqueTurn())
	st.SetGroup(12)
	st.SetSession(12, trialSession, nil)
	require.Equal(t, int64(11), turnD.EncryptedState().GroupID)
	require.Equal(t, opaquestate.BucketControl, turnD.EncryptedState().ClaudeSignatureClockBucket)
}

// The assignment set is the final view's, written once: a temporary
// resolution with another group leaves no bucket behind, an empty final set
// takes effect, and FreezeEncryptedState records like any freeze.
func TestOpaqueTurnFinalAssignmentsReplaceTemporary(t *testing.T) {
	t.Cleanup(func() { Publish(Defaults()) })
	s := Defaults()
	s.EncryptedState = LegacyEncryptedStateSettings()
	s.EncryptedState.CompactionOnReject = CompactionInformThenOmit
	s.EncryptedState.CompactionHoldoutPercent = 10
	s.EncryptedState.GroupOverrides[5] = EncryptedStateOverride{CompactionHoldoutPercent: ptr(0)}
	Publish(s)

	st := NewRequestState() // the group is not known yet
	rec := opaquestate.NewRecorder()
	turn, _ := st.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
	ctx := WithOpaqueTurn(WithRequestState(context.Background(), st), turn)
	require.Len(t, EncryptedStateFrom(ctx).Assignments(), 1, "the temporary view of group 0 is under trial")
	require.True(t, rec.Empty(), "a temporary view records nothing")
	st.SetGroup(5)
	st.SetSession(5, "s", nil)
	require.Empty(t, EncryptedStateFrom(ctx).Assignments(), "group 5 pins the behavior")
	require.Empty(t, rec.Snapshot().Assignments, "no bucket of the temporary view remains")
	require.True(t, rec.Empty())

	rec2 := opaquestate.NewRecorder()
	st2 := NewRequestState()
	t2, _ := st2.BeginOpaqueTurn(rec2, opaquestate.TenantDigester{})
	frozen := t2.FreezeEncryptedState()
	require.Len(t, frozen.Assignments(), 1)
	got := rec2.Snapshot().Assignments
	require.Len(t, got, 1, "an explicit freeze records")
	require.Equal(t, EncryptedStateBucketRuleVersion, got[0].RuleVersion)
	require.Positive(t, got[0].RuleVersion)
	t2.FreezeEncryptedState()
	st2.EndOpaqueTurn()
	require.Len(t, rec2.Snapshot().Assignments, 1, "written once")
	require.Zero(t, rec2.Snapshot().Invalid)

	// Export seals first, so the record carries the denominator.
	st3 := NewRequestState()
	t3, _ := st3.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	raw, err := t3.Export()
	require.NoError(t, err)
	require.Contains(t, string(raw), `"assignments":[{"experiment":"compaction_on_reject"`)
	var none *OpaqueTurn
	raw, err = none.Export()
	require.NoError(t, err)
	require.Nil(t, raw)
	legacyDefaults := Defaults()
	legacyDefaults.EncryptedState = LegacyEncryptedStateSettings()
	Publish(legacyDefaults)
	st4 := NewRequestState()
	t4, _ := st4.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	raw, err = t4.Export()
	require.NoError(t, err)
	require.Nil(t, raw, "an empty record is not exported")
}

// A context handed to billing or a queue carries the turn only: it does not
// keep the request state (and what the state holds) alive.
func TestOpaqueTurnHandoffHoldsNoRequestState(t *testing.T) {
	for i := 0; i < reflect.TypeOf(OpaqueTurn{}).NumField(); i++ {
		f := reflect.TypeOf(OpaqueTurn{}).Field(i)
		require.NotEqual(t, reflect.TypeOf(&RequestState{}), f.Type, f.Name)
	}
	finalized := make(chan struct{})
	billing := func() context.Context {
		st := NewRequestState()
		st.SetGroup(11)
		runtime.SetFinalizer(st, func(*RequestState) { close(finalized) })
		turn, _ := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
		ctx := WithOpaqueTurn(WithRequestState(context.Background(), st), turn)
		st.SetSession(11, "s", nil)
		return CarryOpaqueTurn(context.Background(), ctx)
	}()
	deadline := time.After(5 * time.Second)
	for done := false; !done; {
		runtime.GC()
		select {
		case <-finalized:
			done = true
		case <-deadline:
			t.Fatal("the request state is still reachable from the handoff")
		case <-time.After(10 * time.Millisecond):
		}
	}
	require.Equal(t, int64(11), EncryptedStateFrom(billing).GroupID, "the handoff still reads the turn's view")
	opaquestate.FromContext(billing).AddOutputItems(opaquestate.CategoryReasoning, 1)
	require.False(t, opaquestate.FromContext(billing).Empty())
}
