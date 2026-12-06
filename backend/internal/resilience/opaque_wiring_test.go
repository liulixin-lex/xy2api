//go:build unit

package resilience

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/require"
)

func installTestOpaqueDigester(t *testing.T) {
	t.Helper()
	d, err := opaquestate.NewDigester([]byte("synthetic-opaque-wiring-secret"))
	require.NoError(t, err)
	opaquestate.SetDefaultDigester(d)
	t.Cleanup(func() { opaquestate.SetDefaultDigester(nil) })
}

type storedFinal struct {
	Platform string          `json:"platform"`
	In       json.RawMessage `json:"in"`
	Session  string          `json:"session_source"`
	Final    *struct {
		Outcome  string `json:"outcome"`
		Delivery string `json:"delivery"`
	} `json:"final"`
	Chain *struct {
		Session string `json:"session"`
		Body    string `json:"body"`
	} `json:"chain"`
	Shadow []struct {
		Would string `json:"would"`
	} `json:"shadow"`
	NotSent int `json:"not_sent"`
}

// deliveredDispatch records one dispatch whose reader established a
// completely delivered response.
func deliveredDispatch(rec *opaquestate.Recorder) {
	seq := rec.BeginDispatch(opaquestate.DispatchStart{AccountID: 7})
	rec.FinishDispatch(seq, opaquestate.DispatchResult{HTTPStatus: 200, Outcome: opaquestate.OutcomeOK, Delivery: opaquestate.DeliveryCompleted})
}

func decodeStored(t *testing.T, raw json.RawMessage) storedFinal {
	t.Helper()
	require.NotNil(t, raw)
	var s storedFinal
	require.NoError(t, json.Unmarshal(raw, &s))
	return s
}

func TestOpaqueTurnExportedOnceByItsRowOwner(t *testing.T) {
	installTestOpaqueDigester(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	st := NewRequestState()
	st.InitDelivery(ctx, time.Now(), func() int64 { return 0 })
	st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	in := TakeOpaqueIngress([]byte(`{"input":[{"type":"reasoning","encrypted_content":"x"}]}`), opaquestate.PlatformOpenAI, opaquestate.DispatchRootRequest)
	turn := st.StartOpaqueTurn(42, in)
	require.NotNil(t, turn)
	turnCtx := WithOpaqueTurn(ctx, turn)
	opaquestate.FromContext(turnCtx).RecordSessionSource(opaquestate.SessionHeader)
	deliveredDispatch(turn.OpaqueRecorder())
	st.SetSession(1, "session-key", nil)
	st.NoteGatewaySend(7)
	st.CompleteGatewayForward(true, false)

	// The billing claim freezes the row's facts but does not export: billing
	// exports when its row is decided, so a callback in between still lands.
	meta, write := st.ClaimGatewayRequest(true)
	require.False(t, write)
	require.False(t, turn.OpaqueRecorder().Sealed())
	opaquestate.FromContext(turnCtx).RecordNotSent()
	raw := meta.ExportOpaqueState()
	got := decodeStored(t, raw)
	require.Equal(t, "openai", got.Platform)
	require.JSONEq(t, `{"reasoning":1,"protected":{}}`, string(got.In))
	require.Equal(t, "completed", got.Final.Outcome)
	require.Equal(t, "completed", got.Final.Delivery)
	require.Equal(t, 1, got.NotSent, "a write before the owner's export is exported")
	require.NotNil(t, got.Chain)
	require.NotEmpty(t, got.Chain.Body)
	require.NotEmpty(t, got.Chain.Session)
	require.NotContains(t, string(raw), "session-key")
	require.True(t, turn.OpaqueRecorder().Sealed(), "the export seals the recorder")

	// After the export the record is final: a late write is dropped and
	// counted, the end-of-request claim returns the same bytes.
	before := opaquestate.WritesAfterSeal()
	opaquestate.FromContext(turnCtx).RecordNotSent()
	require.GreaterOrEqual(t, opaquestate.WritesAfterSeal()-before, uint64(1))
	again, _ := st.ClaimGatewayRequest(false)
	require.Equal(t, string(raw), string(again.ExportOpaqueState()))
	require.Equal(t, string(raw), string(meta.ExportOpaqueState()))
	require.Equal(t, 1, decodeStored(t, again.ExportOpaqueState()).NotSent, "a write after the export is not exported")
}

func TestOpaqueTurnEndClaimExportsTurnsWithoutARow(t *testing.T) {
	installTestOpaqueDigester(t)
	st := NewRequestState()
	st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
	turnCtx := WithOpaqueTurn(context.Background(), turn)
	st.NoteGatewaySend(7)
	st.CompleteGatewayForward(true, false)
	// Billing claims the row and returns without writing it (no export).
	_, _ = st.ClaimGatewayRequest(true)
	// An end-of-turn callback still lands: nothing was exported yet.
	opaquestate.FromContext(turnCtx).RecordNotSent()
	meta, write := st.ClaimGatewayRequest(false)
	require.False(t, write, "billing owns the row")
	require.True(t, turn.OpaqueRecorder().Sealed(), "the end-of-request claim exported the turn")
	require.Equal(t, 1, decodeStored(t, meta.ExportOpaqueState()).NotSent)
}

func TestOpaqueTurnConcurrentClaimsShareOneExport(t *testing.T) {
	installTestOpaqueDigester(t)
	for range 20 {
		st := NewRequestState()
		st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
		turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
		opaquestate.FromContext(WithOpaqueTurn(context.Background(), turn)).RecordNotSent()
		var wg sync.WaitGroup
		results := make([]json.RawMessage, 4)
		for i := range results {
			wg.Add(1)
			go func() {
				defer wg.Done()
				meta, _ := st.ClaimGatewayRequest(i%2 == 0)
				results[i] = meta.ExportOpaqueState()
			}()
		}
		wg.Wait()
		for _, raw := range results {
			require.NotNil(t, raw, "every claim sees the one export")
			require.Equal(t, string(results[0]), string(raw))
		}
	}
}

func TestOpaqueTurnLateWaiverKeepsRecordAndRowTogether(t *testing.T) {
	installTestOpaqueDigester(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	st := NewRequestState()
	st.InitDelivery(ctx, time.Now(), func() int64 { return 0 })
	st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
	st.NoteGatewaySend(7)
	st.CompleteGatewayForward(false, false)
	before, _ := st.ClaimGatewayRequest(true)
	require.Equal(t, RequestFailed, before.Result)
	// Billing declines the row (an undelivered waiver) before exporting.
	require.False(t, turn.OpaqueRecorder().Sealed())
	cancel()
	st.ResolveDisconnect()
	st.NoteUndeliveredUsage([]byte(`{"input_tokens":7}`), 0, false)
	after, write := st.ClaimGatewayRequest(false)
	require.True(t, write)
	require.Equal(t, RequestCanceled, after.Result)
	require.Equal(t, "canceled", decodeStored(t, after.ExportOpaqueState()).Final.Outcome, "the record follows the row's result")
	require.Equal(t, string(after.ExportOpaqueState()), string(before.ExportOpaqueState()), "one export, whoever asks")

	// A waiver that would arrive after the export cannot change the record:
	// it keeps what it exported and the mismatch is counted.
	e := &opaqueExport{turn: st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI}),
		facts: opaqueClaimFacts{result: RequestFailed}}
	e.turn.OpaqueRecorder().RecordNotSent()
	raw := e.run()
	e.waive(RequestCanceled)
	require.Equal(t, RequestFailed, e.facts.result)
	require.Equal(t, string(raw), string(e.run()))
	require.Positive(t, FlushOpaqueStateHealth()["late_waiver"])
}

func TestOpaqueTurnWebSocketTurnsExportSeparately(t *testing.T) {
	installTestOpaqueDigester(t)
	st := NewRequestState()
	// The connection's first turn begins before admission; admission binds
	// it and counts its entry.
	first := st.StartOpaqueTurnBeforeAdmission(42, TakeOpaqueIngress([]byte(`{"input":[{"type":"reasoning","encrypted_content":"a"}]}`), opaquestate.PlatformOpenAI, opaquestate.DispatchRootRequest))
	deliveredDispatch(first.OpaqueRecorder())
	st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	st.BindOpaqueTurn(first)
	st.BeginGatewayTurn(time.Now()) // the admission record is replaced before any claim: same turn
	firstCtx := WithOpaqueTurn(context.Background(), first)
	st.SetSession(1, "conn-session", nil)
	st.NoteGatewaySend(7)
	st.CompleteGatewayForward(true, false)
	m1, _ := st.ClaimGatewayRequest(false)
	r1 := decodeStored(t, m1.ExportOpaqueState())
	require.Equal(t, "completed", r1.Final.Outcome)
	require.JSONEq(t, `{"reasoning":1,"protected":{}}`, string(r1.In))

	st.BeginGatewayTurn(time.Now())
	second := st.StartOpaqueConnectionTurn(42, TakeOpaqueIngress([]byte(`{"type":"response.create","input":[]}`), opaquestate.PlatformOpenAI, opaquestate.DispatchRootWSResponseCreate))
	require.NotSame(t, first, second)
	// A late callback of the first turn writes into the first turn only.
	opaquestate.FromContext(firstCtx).RecordNotSent()
	st.NoteGatewaySend(7)
	st.CompleteGatewayForward(false, false)
	m2, _ := st.ClaimGatewayRequest(false)
	r2 := decodeStored(t, m2.ExportOpaqueState())
	require.Zero(t, r2.NotSent, "turn A's late write never reaches turn B")
	require.Equal(t, "failed", r2.Final.Outcome)
	require.JSONEq(t, `{"protected":{}}`, string(r2.In))
	require.NotEqual(t, string(m1.ExportOpaqueState()), string(m2.ExportOpaqueState()))
}

// The denominator counts every admission once, before the turn is built,
// and how it ended: a turn (with what its census found) or none.
func TestOpaqueStateDenominatorCounts(t *testing.T) {
	installTestOpaqueDigester(t)
	FlushOpaqueStateCounts()
	st := NewRequestState()
	st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	st.StartOpaqueTurn(42, TakeOpaqueIngress([]byte(`{"input":[{"type":"reasoning","encrypted_content":"a"}]}`), opaquestate.PlatformGrok, opaquestate.DispatchRootRequest))
	st.ClaimGatewayRequest(false)
	other := NewRequestState()
	other.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	other.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformGrok}) // no census taken
	other.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformGrok}) // replaces the unclaimed turn; same admission
	// An admission whose turn gets no recorder is still in the denominator.
	restore := SetOpaqueRecordingForTest(false)
	off := NewRequestState()
	off.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	off.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformGrok})
	restore()
	var grok map[string]int64
	for _, c := range FlushOpaqueStateCounts() {
		if c.Platform == "grok" {
			grok = c.Counts
		}
	}
	require.Equal(t, int64(3), grok["entries"], "one entry per admitted record")
	require.Equal(t, int64(1), grok["turn_failed"])
	require.Equal(t, int64(1), grok["with_opaque"])
	require.Equal(t, int64(1), grok["census_none"])
	require.Equal(t, int64(1), grok["exported"])
	require.Equal(t, int64(1), grok["dropped"])
}

func TestOpaqueExposureShadowsNeedDeliveredCarrier(t *testing.T) {
	rec := opaquestate.NewRecorder()
	id := rec.RecordAction(opaquestate.Action{Code: opaquestate.ActionCompactionOmit, Count: 1})
	failed := rec.BeginDispatch(opaquestate.DispatchStart{AccountID: 1, Applied: []opaquestate.ActionID{id}})
	rec.FinishDispatch(failed, opaquestate.DispatchResult{HTTPStatus: 503, Outcome: opaquestate.OutcomeUpstreamError})
	other := rec.BeginDispatch(opaquestate.DispatchStart{AccountID: 2})
	rec.FinishDispatch(other, opaquestate.DispatchResult{HTTPStatus: 200, Outcome: opaquestate.OutcomeOK, Delivery: opaquestate.DeliveryCompleted})
	require.Empty(t, recordExposureShadows(rec.Snapshot()), "the lossy body failed; another dispatch completed")

	carried := rec.BeginDispatch(opaquestate.DispatchStart{AccountID: 1, Applied: []opaquestate.ActionID{id}})
	rec.FinishDispatch(carried, opaquestate.DispatchResult{Outcome: opaquestate.OutcomeOK, Delivery: opaquestate.DeliveryCompleted})
	shadows := recordExposureShadows(rec.Snapshot())
	require.Len(t, shadows, 1)
	require.Equal(t, opaquestate.WouldRefuseCheckpoint, shadows[0].Would)
	require.Equal(t, opaquestate.SeqRef(carried), shadows[0].Seq)
	rec.RecordShadow(shadows[0])
	require.Empty(t, recordExposureShadows(rec.Snapshot()), "an existing shadow is not derived again")
}

func TestOpaqueExposureShadowsUseFinalExportSnapshot(t *testing.T) {
	installTestOpaqueDigester(t)
	newTurn := func() (*OpaqueTurn, int) {
		st := NewRequestState()
		st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
		turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
		rec := turn.OpaqueRecorder()
		trigger := rec.BeginDispatch(opaquestate.DispatchStart{AccountID: 1})
		rec.FinishDispatch(trigger, opaquestate.DispatchResult{Outcome: opaquestate.OutcomeRejected})
		rec.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(trigger), Kind: opaquestate.KindCiphertextUnverifiable,
			Family: opaquestate.FamilyCompaction})
		action := rec.RecordAction(opaquestate.Action{TriggerSeq: opaquestate.SeqRef(trigger), Code: opaquestate.ActionCompactionOmit,
			Scope: opaquestate.ScopeFamily, Count: 1, Family: opaquestate.FamilyCompaction})
		carried := rec.BeginDispatch(opaquestate.DispatchStart{AccountID: 2, Applied: []opaquestate.ActionID{action}})
		rec.FinishDispatch(carried, opaquestate.DispatchResult{Outcome: opaquestate.OutcomeOK, Delivery: opaquestate.DeliveryCompleted})
		return turn, carried
	}

	completeTurn, _ := newTurn()
	complete := decodeStored(t, exportOpaqueTurn(completeTurn, opaqueClaimFacts{result: RequestSuccess}))
	require.Len(t, complete.Shadow, 1, "a completed action carrier produces its exposure shadow")
	require.Equal(t, "refuse_checkpoint", complete.Shadow[0].Would)

	downgradedTurn, carried := newTurn()
	rec := downgradedTurn.OpaqueRecorder()
	staleCandidates := recordExposureShadows(rec.Snapshot())
	require.Len(t, staleCandidates, 1, "the earlier completion would have produced a shadow")
	rec.FinishDispatch(carried, opaquestate.DispatchResult{Outcome: opaquestate.OutcomeUnknown, Delivery: opaquestate.DeliverySemanticOutput})
	downgraded := decodeStored(t, exportOpaqueTurn(downgradedTurn, opaqueClaimFacts{result: RequestSuccess}))
	require.Empty(t, downgraded.Shadow, "export derives shadows after the final delivery downgrade")
	require.Equal(t, "unknown", downgraded.Final.Outcome)
	require.Equal(t, "semantic_output", downgraded.Final.Delivery)
}

func TestOpaqueObservationNeverPanicsIntoTheRequest(t *testing.T) {
	var st *RequestState
	require.Nil(t, st.StartOpaqueTurn(1, OpaqueIngress{}))
	st.BindOpaqueTurn(nil)
	require.Nil(t, exportOpaqueTurn(nil, opaqueClaimFacts{}))
	RecordOpaqueTurnCensus(nil, OpaqueIngress{Taken: true})
	in := TakeOpaqueIngress(nil, opaquestate.PlatformOpenAI, opaquestate.DispatchRootRequest)
	require.True(t, in.Taken)
	require.True(t, in.Body.IsZero())
	// A request state without any turn claims as before.
	plain := NewRequestState()
	plain.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	meta, write := plain.ClaimGatewayRequest(false)
	require.True(t, write)
	require.Nil(t, meta.ExportOpaqueState())
}

// Writes that reach a recorder after its turn was exported are dropped by
// the seal and reported per window (opaque_state.writes_after_seal).
func TestOpaqueWritesAfterSealAreReported(t *testing.T) {
	installTestOpaqueDigester(t)
	takeOpaqueWritesAfterSeal() // start a fresh window
	st := NewRequestState()
	st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
	meta, _ := st.ClaimGatewayRequest(false)
	require.True(t, turn.OpaqueRecorder().Sealed())
	turn.OpaqueRecorder().RecordNotSent()
	turn.OpaqueRecorder().RecordPlatform(opaquestate.PlatformGrok) // appended writers follow the seal too
	n, total := takeOpaqueWritesAfterSeal()
	require.GreaterOrEqual(t, n, uint64(2))
	require.GreaterOrEqual(t, total, n)
	require.Equal(t, "openai", decodeStored(t, meta.ExportOpaqueState()).Platform, "the stored record is unchanged")
	again, _ := takeOpaqueWritesAfterSeal()
	require.Zero(t, again, "each window reports its own writes")
	WriteOpaqueStateCounts(time.Now()) // the writer itself never fails
}

// The count writer is started by the server, once; counting a turn starts no
// goroutine, so a request (or a test's synctest bubble, see the handler's
// collaboration replay tests) never owns the writer.
func TestOpaqueStateCountWriterStartsOnce(t *testing.T) {
	stop := StartOpaqueStateCountWriter()
	again := StartOpaqueStateCountWriter()
	again() // a second start is a no-op
	stop()
	stop()
}

// A completion is never stronger than the dispatch facts: the request-level
// terminal is completed only when the last dispatch delivered completely,
// and its delivery is never more than the last dispatch established
// (unknown when it established none).
func TestOpaqueFinalNeverStrongerThanTheLastDispatch(t *testing.T) {
	installTestOpaqueDigester(t)
	for _, tc := range []struct {
		name     string
		dispatch func(*opaquestate.Recorder)
		outcome  string
		delivery string
	}{
		{"delivered", deliveredDispatch, "completed", "completed"},
		{"no dispatch", func(*opaquestate.Recorder) {}, "unknown", ""},
		{"partial", func(r *opaquestate.Recorder) {
			seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 7})
			r.FinishDispatch(seq, opaquestate.DispatchResult{HTTPStatus: 200, Outcome: opaquestate.OutcomeUnknown, Delivery: opaquestate.DeliverySemanticOutput})
		}, "unknown", "semantic_output"},
		{"earlier delivered, last unknown", func(r *opaquestate.Recorder) {
			deliveredDispatch(r)
			r.BeginDispatch(opaquestate.DispatchStart{AccountID: 7})
		}, "unknown", ""},
		{"completed recorded first by another writer", func(r *opaquestate.Recorder) {
			seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 7})
			r.FinishDispatch(seq, opaquestate.DispatchResult{HTTPStatus: 200, Outcome: opaquestate.OutcomeUnknown, Delivery: opaquestate.DeliverySemanticOutput})
			r.RecordFinal(opaquestate.Final{Outcome: opaquestate.FinalCompleted, Delivery: opaquestate.DeliveryCompleted})
		}, "unknown", "semantic_output"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			st := NewRequestState()
			st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
			turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformGemini})
			tc.dispatch(turn.OpaqueRecorder())
			st.NoteGatewaySend(7)
			st.CompleteGatewayForward(true, false) // the request result is a success
			meta, _ := st.ClaimGatewayRequest(false)
			got := decodeStored(t, meta.ExportOpaqueState())
			require.Equal(t, tc.outcome, got.Final.Outcome)
			require.Equal(t, tc.delivery, got.Final.Delivery)
		})
	}
}

// The review's export timings at the turn level. A producer that appends a
// dispatch and an action after the settlement but before the export (here
// a settlement hook, the last moment a write can land) is in the checked
// record: the action has no refusal and the last dispatch delivered
// nothing, so the record is unknown and not completed. A producer after
// the export is dropped and counted. The public OpaqueTurn.Export applies
// the same caps and check as the row's export (a serial action without a
// refusal is unknown there too).
func TestOpaqueExportCapsAndChecksInOneSection(t *testing.T) {
	installTestOpaqueDigester(t)
	type doc struct {
		Record   string `json:"record"`
		Dispatch []struct {
			Delivery string `json:"delivery"`
		} `json:"dispatch"`
		Actions []json.RawMessage `json:"actions"`
		Final   struct {
			Outcome  string `json:"outcome"`
			Delivery string `json:"delivery"`
		} `json:"final"`
	}
	read := func(raw []byte) doc {
		var d doc
		require.NoError(t, json.Unmarshal(raw, &d))
		return d
	}
	start := func() (*RequestState, *OpaqueTurn) {
		st := NewRequestState()
		st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
		turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
		deliveredDispatch(turn.OpaqueRecorder())
		st.NoteGatewaySend(7)
		st.CompleteGatewayForward(true, false)
		return st, turn
	}
	producer := func(r *opaquestate.Recorder) {
		seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 8})
		r.RecordAction(opaquestate.Action{TriggerSeq: opaquestate.SeqRef(seq), Code: opaquestate.ActionReasoningOmit,
			Scope: opaquestate.ScopeItem, Count: 1})
	}

	st, turn := start()
	turn.onSettle(func() { producer(turn.OpaqueRecorder()) })
	meta, _ := st.ClaimGatewayRequest(false)
	got := read(meta.ExportOpaqueState())
	require.Len(t, got.Dispatch, 2)
	require.Len(t, got.Actions, 1)
	require.Equal(t, "unknown", got.Record)
	require.Equal(t, "unknown", got.Final.Outcome)
	require.Empty(t, got.Final.Delivery)

	st, turn = start()
	meta, _ = st.ClaimGatewayRequest(false)
	raw := meta.ExportOpaqueState()
	before := opaquestate.WritesAfterSeal()
	producer(turn.OpaqueRecorder())
	require.Equal(t, uint64(2), opaquestate.WritesAfterSeal()-before)
	got = read(raw)
	require.Len(t, got.Dispatch, 1)
	require.Equal(t, "complete", got.Record)
	require.Equal(t, "completed", got.Final.Outcome)
	require.Equal(t, string(raw), string(meta.ExportOpaqueState()))

	// The public export: a serial action without its refusal.
	bare := NewRequestState()
	rec := opaquestate.NewRecorder()
	public, _ := bare.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
	seq := rec.BeginDispatch(opaquestate.DispatchStart{AccountID: 7})
	rec.RecordAction(opaquestate.Action{TriggerSeq: opaquestate.SeqRef(seq), Code: opaquestate.ActionReasoningOmit,
		Scope: opaquestate.ScopeItem, Count: 1})
	rec.RecordFinal(opaquestate.Final{Outcome: opaquestate.FinalCompleted, Delivery: opaquestate.DeliveryCompleted})
	exported, err := public.Export()
	require.NoError(t, err)
	got = read(exported)
	require.Equal(t, "unknown", got.Record, "the public export checks the repair invariant")
	require.Equal(t, "unknown", got.Final.Outcome, "and caps the terminal")
}

// A repair always has the refusal that triggered it: a record whose action
// points at no recorded rejection is exported as unknown.
func TestOpaqueExportMarksRepairsWithoutTriggerUnknown(t *testing.T) {
	installTestOpaqueDigester(t)
	export := func(edit func(*opaquestate.Recorder)) string {
		st := NewRequestState()
		st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
		turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
		edit(turn.OpaqueRecorder())
		meta, _ := st.ClaimGatewayRequest(false)
		var doc struct {
			Record string `json:"record"`
		}
		require.NoError(t, json.Unmarshal(meta.ExportOpaqueState(), &doc))
		return doc.Record
	}
	require.Equal(t, "unknown", export(func(r *opaquestate.Recorder) {
		seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 7})
		r.RecordAction(opaquestate.Action{TriggerSeq: opaquestate.SeqRef(seq), Code: opaquestate.ActionReasoningOmit, Scope: opaquestate.ScopeItem, Count: 1})
	}), "an action without its rejection")
	require.Equal(t, "unknown", export(func(r *opaquestate.Recorder) {
		r.RecordAction(opaquestate.Action{Code: opaquestate.ActionM3Marker, Scope: opaquestate.ScopeItem, Count: 1})
	}), "an action without a trigger")
	require.Equal(t, "complete", export(func(r *opaquestate.Recorder) {
		seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 7})
		r.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(seq), Kind: opaquestate.KindUnconfirmed})
		r.RecordAction(opaquestate.Action{TriggerSeq: opaquestate.SeqRef(seq), Code: opaquestate.ActionClaudeRetryText, Scope: opaquestate.ScopeRequest, Count: 1})
	}), "an action with its rejection")
}

// The open dispatches settle at the export, before it, in one place: what
// a producer knows then is in the record, and its later finish writes
// nothing after the seal.
func TestOpaqueSettlementRunsBeforeTheExport(t *testing.T) {
	installTestOpaqueDigester(t)
	st := NewRequestState()
	st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
	ctx := WithDispatchAccount(WithOpaqueTurn(WithRequestState(context.Background(), st), turn), 7)
	req, err := NewDispatchRequest(ctx, "POST", "http://upstream.invalid/", []byte(`{"input":[]}`), opaquestate.DispatchRootRequest)
	require.NoError(t, err)
	plan := DispatchPlanFrom(req.Context())
	base := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
	})
	resp, err := ObserveDispatchTransport(base, "direct").RoundTrip(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	settled := false
	plan.OnSettle(func() {
		settled = true
		plan.Finish(opaquestate.DispatchResult{Outcome: opaquestate.OutcomeCanceled})
	})
	before := opaquestate.WritesAfterSeal()
	meta, _ := st.ClaimGatewayRequest(false)
	require.True(t, settled)
	raw := meta.ExportOpaqueState()
	require.Contains(t, string(raw), `"outcome":"canceled"`, "the settled outcome is exported")
	plan.OnSettle(func() { t.Fatal("a hook registered after the settlement never runs") })
	require.Equal(t, before, opaquestate.WritesAfterSeal(), "nothing wrote after the seal")
}

// The observation's own counters are fixed enumerations: none of them takes
// a detail key from the bounded metric store.
func TestOpaqueCountersNeverUseTheMetricStore(t *testing.T) {
	keys := func() map[MetricKey]bool {
		out := map[MetricKey]bool{}
		for _, row := range Snapshot(time.Hour) {
			out[row.MetricKey] = true
		}
		return out
	}
	before := keys()
	for c := OpaqueStateCounter(0); c < numOpaqueStateCounters; c++ {
		NoteOpaqueStateCounter(c)
	}
	noteOpaqueObservationFault(opaqueFaultExport)
	(&opaqueExport{started: true}).waive(RequestCanceled)
	require.Equal(t, before, keys())
	health := FlushOpaqueStateHealth()
	require.Len(t, health, int(numOpaqueStateCounters))
	require.EqualValues(t, 2, health["fault_export"])
	require.EqualValues(t, 2, health["late_waiver"])
}
