//go:build unit

package opaquestate

import (
	"context"
	"encoding/json"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestOpaqueStateNilRecorderIsNoOp(t *testing.T) {
	var r *Recorder
	require.Nil(t, FromContext(context.Background()))
	require.Nil(t, FromContext(nil)) //nolint:staticcheck // nil context is part of the contract
	ctx := NewContext(context.Background(), nil)
	require.Nil(t, FromContext(ctx))
	require.False(t, DigesterFromContext(ctx).Usable())

	r.RecordCensus(Census{})
	r.RecordSessionSource(SessionHeader)
	r.ReplaceAssignments([]Assignment{{Experiment: ExperimentOriginRetry, Bucket: BucketTrial, RuleVersion: 1}})
	a := r.NewAttempt()
	require.Nil(t, a)
	a.NotePre(PreNegativeHit, 1)
	a.NoteConversion(Conversion{})
	require.Zero(t, a.Begin(DispatchStart{AccountID: 1}))
	a.NotSent()
	var zero Attempt // not from a recorder: also a no-op
	zero.NotePre(PreNegativeHit, 1)
	require.Zero(t, zero.Begin(DispatchStart{}))
	zero.NotSent()
	r.RecordNotSent()
	require.Zero(t, r.BeginDispatch(DispatchStart{AccountID: 1}))
	r.AddReceipts(1, 1)
	r.FinishDispatch(1, DispatchResult{Outcome: OutcomeOK})
	r.RecordRejection(Rejection{Kind: KindItemMissing})
	require.Zero(t, r.RecordAction(Action{Code: ActionReasoningOmit}))
	require.Zero(t, r.RecordLearnedAction(LearnedAction{Code: ActionReasoningOmit}, NegativeEvidence{}))
	require.False(t, r.Learned(1))
	r.Seal()
	require.False(t, r.Sealed())
	r.RecordShadow(Shadow{Policy: PolicyClassifier, Would: WouldFailClassifier})
	r.AddOutputItems(CategoryReasoning, 1)
	r.AddMergeRestored(1)
	r.AddMergeIdentityConflict(1)
	r.RecordPlaceholder(PlaceholderM3, 1)
	r.RecordMarkers(Markers{})
	r.RecordClassifyDiff(ClassifyDiff{})
	r.RecordLateSignature(LateSignature{Stage: LateEligible})
	r.AdvanceLateSignature(1, LateSent)
	r.RecordOriginClue(OriginClue{Proof: ProofNone})
	r.RecordPlaintextEntry(PlaintextEntry{Class: PlaintextDeclared})
	r.RecordContinuationFailure(ContinuationCacheError)
	require.False(t, r.RecordFinal(Final{Outcome: FinalCompleted}))
	r.MarkSampled()
	r.MarkUnknown()
	require.True(t, r.Empty())
	require.Equal(t, Snapshot{}, r.Snapshot())
	out, err := r.JSON()
	require.NoError(t, err)
	require.Nil(t, out)
}

type testBinding struct {
	r *Recorder
	d TenantDigester
}

func (b testBinding) OpaqueRecorder() *Recorder      { return b.r }
func (b testBinding) OpaqueDigester() TenantDigester { return b.d }

// A binding is pinned to a context: the innermost one wins, and a nil
// binding masks an outer one.
func TestOpaqueStateBindingContext(t *testing.T) {
	outer := testBinding{r: NewRecorder(), d: testTenant(t, 3)}
	ctx := WithBinding(context.Background(), outer)
	require.Same(t, outer.r, FromContext(ctx))
	require.Equal(t, int64(3), DigesterFromContext(ctx).Tenant())
	require.Equal(t, Binding(outer), BindingFromContext(ctx))

	explicit := NewRecorder()
	inner := NewContext(ctx, explicit)
	require.Same(t, explicit, FromContext(inner), "the innermost binding wins")
	require.False(t, DigesterFromContext(inner).Usable(), "NewContext pins no tenant")

	masked := WithBinding(ctx, nil)
	require.Nil(t, FromContext(masked))
	require.Nil(t, BindingFromContext(masked))
	require.False(t, DigesterFromContext(masked).Usable())
	require.Same(t, outer.r, FromContext(WithBinding(masked, outer)))
}

// The worked example of the record format: first dispatch times out, the
// second is rejected in-stream naming an item by ID, the third carries a
// single-item repair and succeeds. The named ID matches exactly one item of
// the second dispatch body, so the repair may record learned=true.
func TestOpaqueStateRecorderWorkedExample(t *testing.T) {
	d := testDigester(t)
	tenant := testTenant(t, 42)
	credA := d.Credential(IntPart(101), StringPart("v1"))
	credB := d.Credential(IntPart(202), StringPart("v3"))
	upstream := tenant.UpstreamRequestID("req_synthetic")

	r := NewRecorder()
	ctx := WithBinding(context.Background(), testBinding{r: r, d: tenant})
	rec := FromContext(ctx)
	require.Same(t, r, rec)

	var in Census
	in.Items.Add(CategoryReasoning, 3)
	in.Items.Add(CategoryCompaction, 1)
	in.Items.Add(CategoryAgentMessage, 1)
	in.Protected.Add(ProtectedCheckpoint, 1)
	rec.RecordCensus(in)
	rec.RecordSessionSource(SessionHeader)

	var out CategoryCounts
	out.Add(CategoryReasoning, 3)
	out.Add(CategoryCompaction, 1)

	first := rec.NewAttempt()
	first.NotePre(PreStoreFalseNormalize, 2)
	seq1 := first.Begin(DispatchStart{AccountID: 101, Credential: credA, Out: out})
	rec.FinishDispatch(seq1, DispatchResult{Outcome: OutcomeFirstOutputTimeout, Delivery: DeliveryNone})

	var pre PreCounts
	pre.Add(PreStoreFalseNormalize, 2)
	// The error names item rs_b: input[4] of the second dispatch body, the
	// only item carrying that ID, a reasoning item with ciphertext. The
	// dispatch starts with that very body slice.
	sent := []byte(`{"input":[{"role":"user","content":"a"},` +
		`{"type":"reasoning","id":"rs_a","encrypted_content":"c1"},` +
		`{"type":"message","role":"assistant","content":[{"type":"output_text","text":"x"}]},` +
		`{"type":"compaction","id":"cmp_a","encrypted_content":"c2"},` +
		`{"type":"reasoning","id":"rs_b","encrypted_content":"c3"}]}`)
	seq2 := rec.BeginDispatch(DispatchStart{AccountID: 202, Credential: credB, Out: out, Pre: pre, Body: sent})
	rec.FinishDispatch(seq2, DispatchResult{HTTPStatus: 200, StreamStatus: StreamFailed, Outcome: OutcomeRejected,
		Delivery: DeliveryHeadersCommitted, UpstreamRequestID: upstream})
	failed := []byte(`{"type":"response.failed","response":{"error":{"code":"invalid_encrypted_content",` +
		`"message":"The encrypted content for item rs_b could not be verified."}}}`)
	ev, ok := VerifyNamedID(Dispatched(ctx, seq2, sent), FamilyReasoning, NamedItemFromError(failed), LocationCandidate{})
	require.True(t, ok)
	item := tenant.Sum(DomainItemID, StringPart("rs_b"))
	require.True(t, ev.Item().Equal(item))
	rec.RecordRejection(Rejection{Seq: SeqRef(seq2), Kind: KindCiphertextUnverifiable, Family: FamilyReasoning,
		Form: FormNamedID, Carrier: CarrierSSEFailed, HTTPStatus: 200, StreamStatus: StreamFailed,
		Delivery: DeliveryHeadersCommitted, Locator: ev.Locator()})
	a1 := rec.RecordLearnedAction(LearnedAction{TriggerSeq: SeqRef(seq2), Code: ActionReasoningOmit, Scope: ScopeItem, Count: 1}, ev)
	require.True(t, rec.Learned(a1))
	require.Equal(t, EvidenceKey{tenant: 42, account: 202, credential: credB, item: item, family: FamilyReasoning}, ev.Key())
	rec.RecordShadow(Shadow{Seq: SeqRef(seq2), Policy: PolicyM3Strict, Would: WouldNotTrigger})

	var repaired CategoryCounts
	repaired.Add(CategoryReasoning, 2)
	repaired.Add(CategoryCompaction, 1)
	third := rec.NewAttempt()
	third.NotePre(PreStoreFalseNormalize, 2)
	seq3 := third.Begin(DispatchStart{AccountID: 202, Credential: credB, Out: repaired, Applied: []ActionID{a1}})
	rec.FinishDispatch(seq3, DispatchResult{HTTPStatus: 200, StreamStatus: StreamCompleted, Outcome: OutcomeOK,
		Delivery: DeliveryCompleted, UpstreamRequestID: upstream})
	rec.AddOutputItems(CategoryReasoning, 2)
	rec.RecordMarkers(Markers{OutputScannable: true})
	require.True(t, rec.RecordFinal(Final{Outcome: FinalCompleted, Delivery: DeliveryCompleted, HTTPStatus: 200, StreamStatus: StreamCompleted}))
	require.False(t, rec.RecordFinal(Final{Outcome: FinalFailed}), "one terminal per record")

	require.Equal(t, []int{1, 2, 3}, []int{seq1, seq2, seq3})
	require.Equal(t, ActionID(1), a1)
	require.True(t, rec.Snapshot().DispatchLossy(3))
	require.False(t, rec.Snapshot().DispatchLossy(2))
	require.True(t, rec.Snapshot().Dispatch[1].Credential().Equal(credB))

	got, err := rec.JSON()
	require.NoError(t, err)
	want := `{
	  "v": 1, "record": "complete", "session_source": "header",
	  "in": {"reasoning":3,"compaction":1,"agent_message":1,"protected":{"checkpoint":1}},
	  "not_sent": 0,
	  "dispatch": [
	    {"seq":1,"account_id":101,"cv8":"` + credA.Short() + `","sent":"yes","receipts":1,"receipts_exact":true,"out":{"reasoning":3,"compaction":1},"pre":{"store_false_normalize":2},"applied":[],"conv":[],"vendor_dropped":null,"http_status":0,"stream_status":null,"outcome":"first_output_timeout","delivery":"none"},
	    {"seq":2,"account_id":202,"cv8":"` + credB.Short() + `","sent":"yes","receipts":1,"receipts_exact":true,"out":{"reasoning":3,"compaction":1},"pre":{"store_false_normalize":2},"applied":[],"conv":[],"vendor_dropped":null,"http_status":200,"stream_status":"failed","outcome":"rejected","delivery":"headers_committed","upstream_request_id_hash":"` + upstream.Digest().Hex() + `"},
	    {"seq":3,"account_id":202,"cv8":"` + credB.Short() + `","sent":"yes","receipts":1,"receipts_exact":true,"out":{"reasoning":2,"compaction":1},"pre":{"store_false_normalize":2},"applied":["a1"],"conv":[],"vendor_dropped":null,"http_status":200,"stream_status":"completed","outcome":"ok","delivery":"completed","upstream_request_id_hash":"` + upstream.Digest().Hex() + `"}
	  ],
	  "rejections": [{"seq":2,"kind":"ciphertext_unverifiable","family":"reasoning","form":"named_id","carrier":"sse_failed","http_status":200,"stream_status":"failed","delivery":"headers_committed","locator":{"source":"named_id","position":"input_item","idx":[4],"item":"` + item.Hex() + `"}}],
	  "actions": [{"id":"a1","trigger_seq":2,"applied_seq":3,"action":"reasoning_omit","scope":"item","count":1,"lossy":true,"learned":true,"family":"reasoning"}],
	  "shadow": [{"seq":2,"policy":"m3_strict","would":"not_trigger"}],
	  "out": {"opaque_items":{"reasoning":2},"merge_restored":0,"merge_identity_conflict":0},
	  "markers": {"output_scannable":true,"in_history":0,"first_output":0,"user_quoted":0},
	  "placeholders": {},
	  "final": {"outcome":"completed","delivery":"completed","http_status":200,"stream_status":"completed","rejected":true}
	}`
	require.JSONEq(t, want, string(got))
}

func TestOpaqueStateRecorderAttemptsAndNotSent(t *testing.T) {
	r := NewRecorder()
	conv, ok := NewConversion(ConvFieldInputEncryptedContent, ConvOmit)
	require.True(t, ok)
	rejected := r.NewAttempt()
	rejected.NotePre(PreNegativeHit, 1)
	rejected.NoteConversion(conv)
	rejected.NotSent() // admission failed: the prepared body was never sent
	seq := r.BeginDispatch(DispatchStart{AccountID: 7})
	require.Equal(t, 1, seq, "only actual sends are numbered")
	s := r.Snapshot()
	require.Equal(t, 1, s.NotSent)
	require.True(t, s.Dispatch[0].Pre.IsZero())
	require.Empty(t, s.Dispatch[0].Conv)

	a := r.NewAttempt()
	a.NotePre(PreM3Derive, 2)
	a.NoteConversion(conv)
	var extra PreCounts
	extra.Add(PreM3Derive, 1)
	seq = a.Begin(DispatchStart{AccountID: 7, Pre: extra, Sent: SentUncertain})
	r.AddReceipts(seq, 1)
	r.FinishDispatch(seq, DispatchResult{ReceiptsInexact: true})
	s = r.Snapshot()
	require.Equal(t, 3, s.Dispatch[1].Pre.Get(PreM3Derive))
	require.Len(t, s.Dispatch[1].Conv, 1)
	require.Equal(t, SentUncertain, s.Dispatch[1].Sent)
	require.Equal(t, 2, s.Dispatch[1].Receipts)
	require.False(t, s.Dispatch[1].ReceiptsExact)
	require.True(t, s.Dispatch[1].Lossy())

	// A closed attempt takes no more notes and cannot dispatch twice.
	a.NotePre(PreM3Derive, 1)
	require.Zero(t, a.Begin(DispatchStart{}))
	rejected.NotSent()
	s = r.Snapshot()
	require.Len(t, s.Dispatch, 2)
	require.Equal(t, 1, s.NotSent)
	require.Equal(t, 3, s.Invalid)
}

// Concurrent attempts on one recorder each keep their own notes, whatever
// the order of their calls (A notes, B begins, A begins; B not sent).
func TestOpaqueStateAttemptsDoNotShareNotes(t *testing.T) {
	r := NewRecorder()
	conv, _ := NewConversion(ConvFieldStreamOptions, ConvOmit)
	a, b := r.NewAttempt(), r.NewAttempt()
	a.NotePre(PreNegativeHit, 1)
	a.NoteConversion(conv)
	seqB := b.Begin(DispatchStart{AccountID: 2})
	c := r.NewAttempt()
	c.NotePre(PreModelMap, 1)
	c.NotSent() // another attempt's admission failure clears only its own notes
	seqA := a.Begin(DispatchStart{AccountID: 1})
	s := r.Snapshot()
	require.Equal(t, 1, seqB)
	require.Equal(t, 2, seqA)
	require.True(t, s.Dispatch[0].Pre.IsZero(), "B has none of A's steps")
	require.Empty(t, s.Dispatch[0].Conv)
	require.Equal(t, 1, s.Dispatch[1].Pre.Get(PreNegativeHit))
	require.Zero(t, s.Dispatch[1].Pre.Get(PreModelMap))
	require.Len(t, s.Dispatch[1].Conv, 1)

	var wg sync.WaitGroup
	r = NewRecorder()
	for g := 1; g <= 8; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 3; i++ {
				at := r.NewAttempt()
				at.NotePre(PreModelMap, g)
				at.Begin(DispatchStart{AccountID: int64(g)})
			}
		}()
	}
	wg.Wait()
	for _, d := range r.Snapshot().Dispatch {
		require.Equal(t, int(d.AccountID), d.Pre.Get(PreModelMap), "each dispatch carries its own attempt's steps")
	}
}

// Limits apply when a note arrives, and batch inputs are trimmed before they
// are copied.
func TestOpaqueStateAttemptLimitsApplyAtEntry(t *testing.T) {
	r := NewRecorder()
	conv, _ := NewConversion(ConvFieldStop, ConvOmit)
	a := r.NewAttempt()
	for i := 0; i < MaxConvPerDispatch+1; i++ {
		a.NoteConversion(conv)
	}
	s := r.Snapshot()
	require.Equal(t, RecordTruncated, s.Record, "the overflow is marked before the dispatch")
	require.Equal(t, 1, s.Dropped)
	a.Begin(DispatchStart{AccountID: 1, Conv: []Conversion{conv}})
	s = r.Snapshot()
	require.Len(t, s.Dispatch[0].Conv, MaxConvPerDispatch)
	require.Equal(t, 2, s.Dropped)

	r = NewRecorder()
	id := r.RecordAction(Action{Code: ActionReasoningOmit})
	many := make([]Conversion, 10_000)
	for i := range many {
		many[i] = conv
	}
	applied := make([]ActionID, 1_000)
	for i := range applied {
		applied[i] = id
	}
	r.BeginDispatch(DispatchStart{AccountID: 1, Conv: many, Applied: applied})
	s = r.Snapshot()
	require.Len(t, s.Dispatch[0].Conv, MaxConvPerDispatch)
	require.Len(t, s.Dispatch[0].Applied, MaxAppliedPerDispatch)
	require.Equal(t, len(many)-MaxConvPerDispatch+len(applied)-MaxAppliedPerDispatch, s.Dropped)
	require.Equal(t, RecordTruncated, s.Record)
}

func TestOpaqueStateRecorderValidation(t *testing.T) {
	r := NewRecorder()
	seq := r.BeginDispatch(DispatchStart{AccountID: 1})
	r.RecordRejection(Rejection{Seq: 1})                        // no kind
	r.RecordRejection(Rejection{Seq: 9, Kind: KindItemMissing}) // unknown seq: kept, seq cleared
	r.RecordRejection(Rejection{Kind: KindItemMissing, HTTPStatus: 1234, RetryAfterSeconds: -1})
	require.Zero(t, r.RecordAction(Action{}))
	id := r.RecordAction(Action{Code: ActionReasoningOmit, Reason: ReasonFirst, Carrier: NoticeHTTP, Count: -3, Lossy: false})
	notice := r.RecordAction(Action{Code: ActionCompactionNotice, Carrier: NoticeStream, Reason: ReasonStreamPending, TriggerSeq: SeqRef(seq)})
	r.RecordShadow(Shadow{Policy: PolicyClassifier})
	r.FinishDispatch(5, DispatchResult{Outcome: OutcomeOK})
	r.RecordFinal(Final{})
	r.RecordPlaintextEntry(PlaintextEntry{Class: PlaintextDeclared, Applied: true, Skip: PlaintextSkipCompact})
	r.AdvanceLateSignature(3, LateSent)
	r.RecordMarkers(Markers{OutputScannable: true, InHistory: -1})
	r.RecordOriginClue(OriginClue{Proof: ProofVerifiedOrigin, OriginAccountID: -1})
	_, ok := NewConversion(ConvFieldInputEncryptedContent, ConvAction{})
	require.False(t, ok)
	r.BeginDispatch(DispatchStart{Applied: []ActionID{99}})

	s := r.Snapshot()
	require.Len(t, s.Rejections, 2)
	require.Zero(t, s.Rejections[0].Seq)
	require.Zero(t, s.Rejections[1].HTTPStatus)
	require.Zero(t, s.Rejections[1].RetryAfterSeconds)
	require.True(t, s.Rejections[1].Locator.IsZero())
	require.Len(t, s.Actions, 2)
	require.Equal(t, id, s.Actions[0].ID)
	require.True(t, s.Actions[0].Lossy, "lossy is derived from the code")
	require.True(t, s.Actions[0].Reason.IsZero())
	require.True(t, s.Actions[0].Carrier.IsZero())
	require.Zero(t, s.Actions[0].Count)
	require.Equal(t, notice, s.Actions[1].ID)
	require.Equal(t, NoticeStream, s.Actions[1].Carrier)
	require.Equal(t, ReasonStreamPending, s.Actions[1].Reason)
	require.Empty(t, s.Shadow)
	require.Nil(t, s.Final)
	require.Nil(t, s.Plaintext)
	require.Nil(t, s.Markers)
	require.Empty(t, s.OriginClues)
	require.Empty(t, s.Dispatch[1].Applied)
	require.Equal(t, 16, s.Invalid)
	require.Equal(t, RecordComplete, s.Record, "refused inputs do not truncate the record")
}

func TestOpaqueStateRecorderLimitsTruncate(t *testing.T) {
	r := NewRecorder()
	for i := 0; i < MaxDispatches+3; i++ {
		seq := r.BeginDispatch(DispatchStart{AccountID: int64(i)})
		r.FinishDispatch(seq, DispatchResult{Outcome: OutcomeUpstreamError})
	}
	// A reference to a dropped dispatch keeps its sequence number.
	r.RecordRejection(Rejection{Seq: SeqRef(MaxDispatches + 2), Kind: KindItemMissing})
	for i := 0; i < MaxActions+1; i++ {
		r.RecordAction(Action{Code: ActionRelayBusyWait})
	}
	s := r.Snapshot()
	require.Equal(t, RecordTruncated, s.Record)
	require.Len(t, s.Dispatch, MaxDispatches)
	require.Len(t, s.Actions, MaxActions)
	require.Equal(t, 4, s.Dropped)
	require.Equal(t, SeqRef(MaxDispatches+2), s.Rejections[0].Seq)
	require.Zero(t, s.Invalid)

	r = NewRecorder()
	r.AddOutputItems(CategoryReasoning, MaxCount+1)
	require.Equal(t, RecordTruncated, r.Snapshot().Record)

	r = NewRecorder()
	r.MarkSampled()
	require.Equal(t, RecordSampled, r.Snapshot().Record)
	r.MarkUnknown()
	require.Equal(t, RecordUnknown, r.Snapshot().Record)
}

func TestOpaqueStateRecorderFinalAndFunnels(t *testing.T) {
	r := NewRecorder()
	seq := SeqRef(r.BeginDispatch(DispatchStart{AccountID: 3}))
	r.RecordRejection(Rejection{Seq: seq, Kind: KindSignatureInvalid, Family: FamilyClaudeThinking})
	r.RecordLateSignature(LateSignature{Seq: seq, ElapsedMS: 25_100, PastFixedWindow: true, Builtin: true, Bucket: BucketTrial, Stage: LateEligible})
	r.AdvanceLateSignature(seq, LateSent)
	r.RecordOriginClue(OriginClue{Seq: seq, Protected: ProtectedCheckpoint, Proof: ProofPriorDispatch, CandidateAccountID: 4, Would: WouldCandidateRetry})
	r.RecordPlaintextEntry(PlaintextEntry{Class: PlaintextDeclared, Skip: PlaintextSkipModelNotListed})
	r.RecordContinuationFailure(ContinuationLaneConflict)
	r.RecordClassifyDiff(ClassifyDiff{Seq: seq, Carrier: CarrierHTTP, LegacyVersion: 2, PolicyVersion: 1, LegacyTakeover: true})
	r.RecordPlaceholder(PlaceholderClaudeRetryText, 1)
	r.AddMergeRestored(2)
	r.AddMergeIdentityConflict(1)
	r.RecordMarkers(Markers{OutputScannable: false, FirstOutput: 3})
	r.RecordFinal(Final{Outcome: FinalFailed, Action: ActionCompactionNotice, HTTPStatus: 400, RuleVersion: 2})

	s := r.Snapshot()
	require.Equal(t, LateSent, s.LateSignatures[0].Stage)
	require.Equal(t, BehaviorCheckpointProtection, s.Final.Behavior)
	require.True(t, s.Final.Rejected)
	out, err := json.Marshal(s)
	require.NoError(t, err)
	var doc map[string]any
	require.NoError(t, json.Unmarshal(out, &doc))
	markers, ok := doc["markers"].(map[string]any)
	require.True(t, ok)
	require.Nil(t, markers["first_output"], "not scannable: counts are null, not zero")
	require.Equal(t, false, markers["output_scannable"])
	require.Equal(t, map[string]any{"claude_retry_text": float64(1)}, doc["placeholders"])
	require.Equal(t, []any{"lane_conflict"}, doc["continuation"])
	require.Equal(t, map[string]any{"class": "declared", "applied": false, "skip": "model_not_listed"}, doc["plaintext"])
	require.NotNil(t, doc["late_signature"])
	require.NotNil(t, doc["origin_clues"])
	require.NotNil(t, doc["classify_diff"])

	// A rejection of kind none (an excluded error) does not mark the final.
	r = NewRecorder()
	r.RecordRejection(Rejection{Kind: KindNone, Form: FormUnrelated})
	r.RecordFinal(Final{Outcome: FinalFailed})
	require.False(t, r.Snapshot().Final.Rejected)
}

func TestOpaqueStateRecorderSnapshotIsIndependent(t *testing.T) {
	r := NewRecorder()
	seq := r.BeginDispatch(DispatchStart{AccountID: 1})
	id := r.RecordAction(Action{Code: ActionReasoningOmit})
	r.BeginDispatch(DispatchStart{AccountID: 1, Applied: []ActionID{id}})
	cand, _ := NewLocationCandidate(PositionInputItem, 1)
	sent := Dispatched(NewContext(context.Background(), r), seq,
		[]byte(`{"input":[{"type":"reasoning","encrypted_content":"a"},{"type":"reasoning","encrypted_content":"b"}]}`))
	loc, ok := cand.Verify(sent, FamilyReasoning)
	require.True(t, ok)
	r.RecordRejection(Rejection{Seq: SeqRef(seq), Kind: KindItemMissing, Family: FamilyReasoning, Locator: loc})
	r.ReplaceAssignments([]Assignment{{Experiment: ExperimentOriginRetry, Bucket: BucketTrial, RuleVersion: 1}})
	s := r.Snapshot()
	s.Dispatch[1].Applied[0] = 42
	s.Rejections[0].Kind = KindNone
	s.Actions[0].Count = 7
	s.Assignments[0].Bucket = BucketControl
	again := r.Snapshot()
	require.Equal(t, id, again.Dispatch[1].Applied[0])
	require.Equal(t, KindItemMissing, again.Rejections[0].Kind)
	require.Equal(t, []int{1}, again.Rejections[0].Locator.Indices())
	require.Zero(t, again.Actions[0].Count)
	require.Equal(t, BucketTrial, again.Assignments[0].Bucket)
}

func TestOpaqueStateRecorderConcurrentUse(t *testing.T) {
	r := NewRecorder()
	var wg sync.WaitGroup
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 50; i++ {
				seq := r.BeginDispatch(DispatchStart{AccountID: 1})
				r.FinishDispatch(seq, DispatchResult{Outcome: OutcomeOK})
				r.RecordAction(Action{Code: ActionOriginRetry, TriggerSeq: SeqRef(seq)})
				r.AddOutputItems(CategoryReasoning, 1)
				_ = r.Snapshot()
			}
		}()
	}
	wg.Wait()
	s := r.Snapshot()
	require.Len(t, s.Dispatch, MaxDispatches)
	require.Equal(t, 400, s.Out.OpaqueItems.Get(CategoryReasoning))
	require.Equal(t, RecordTruncated, s.Record)
	require.Zero(t, s.Invalid)
}

func TestOpaqueStateMarkerIndeterminateRespectsSealAndCap(t *testing.T) {
	r := NewRecorder()
	r.RecordMarkers(Markers{Indeterminate: -1})
	require.Nil(t, r.Snapshot().Markers)
	require.Equal(t, 1, r.Snapshot().Invalid)

	r.RecordMarkers(Markers{OutputScannable: true, Indeterminate: MaxCount + 1})
	require.Equal(t, MaxCount, r.Snapshot().Markers.Indeterminate)
	require.Equal(t, RecordTruncated, r.Snapshot().Record)

	r.Seal()
	before := WritesAfterSeal()
	r.RecordMarkers(Markers{Indeterminate: -1})
	require.Equal(t, before+1, WritesAfterSeal())
	require.Equal(t, MaxCount, r.Snapshot().Markers.Indeterminate)
	require.Equal(t, 1, r.Snapshot().Invalid)
}
