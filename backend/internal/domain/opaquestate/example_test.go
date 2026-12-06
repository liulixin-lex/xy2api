//go:build unit

package opaquestate_test

import (
	"context"
	"fmt"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

// testBinding pins a recorder and a tenant digester, as a gateway turn
// (resilience.OpaqueTurn) does.
type testBinding struct {
	rec    *opaquestate.Recorder
	tenant opaquestate.TenantDigester
}

func (b testBinding) OpaqueRecorder() *opaquestate.Recorder      { return b.rec }
func (b testBinding) OpaqueDigester() opaquestate.TenantDigester { return b.tenant }

// One logical turn: start-up installs the digester, the turn records a
// census, a rejected dispatch, a repair and the repaired dispatch, then the
// record is exported. The interface notes quote this code.
func Example_record() {
	// Start-up: install the process digester once.
	d, err := opaquestate.NewDigester([]byte("server-jwt-secret"))
	if err != nil {
		panic(err)
	}
	opaquestate.SetDefaultDigester(d)
	defer opaquestate.SetDefaultDigester(nil)

	// Gateway code pins a turn (resilience.BeginOpaqueTurn and
	// resilience.WithOpaqueTurn): its recorder and the authenticated API
	// key's tenant digester.
	ctx := opaquestate.WithBinding(context.Background(),
		testBinding{rec: opaquestate.NewRecorder(), tenant: opaquestate.ForTenant(42)})
	rec := opaquestate.FromContext(ctx)
	tenant := opaquestate.DigesterFromContext(ctx)

	// Census of the frozen inbound request.
	var c opaquestate.Census
	c.Items.Add(opaquestate.CategoryReasoning, 3)
	c.Protected.Add(opaquestate.ProtectedCheckpoint, 1)
	rec.RecordCensus(c)

	// One dispatch body: notes go to its attempt, then the attempt sends.
	attempt := rec.NewAttempt()
	attempt.NotePre(opaquestate.PreStoreFalseNormalize, 2)
	if conv, ok := opaquestate.ConversionFromNotice("tools[0].strict", "omit"); ok {
		attempt.NoteConversion(conv)
	}
	var out opaquestate.CategoryCounts
	out.Add(opaquestate.CategoryReasoning, 3)
	cred := opaquestate.Credential(opaquestate.IntPart(101), opaquestate.StringPart("v1"))
	sent := []byte(`{"input":[{"role":"user","content":"hi"},{"type":"reasoning","encrypted_content":"x"}]}`)
	seq := attempt.Begin(opaquestate.DispatchStart{AccountID: 101, Credential: cred, Out: out, Body: sent})
	rec.FinishDispatch(seq, opaquestate.DispatchResult{HTTPStatus: 400, Outcome: opaquestate.OutcomeRejected,
		Delivery: opaquestate.DeliveryNone, UpstreamRequestID: tenant.UpstreamRequestID("req_synthetic")})

	// The rejection: project the error body, then verify the position it
	// names against the body that dispatch actually sent (the same slice).
	body := []byte(`{"error":{"code":"invalid_encrypted_content","param":"input[1].encrypted_content",` +
		`"message":"The encrypted content could not be verified."}}`)
	proj := opaquestate.ProjectUpstreamError(body, tenant)
	loc, ok := proj.Param.Candidate().Verify(opaquestate.Dispatched(ctx, seq, sent), opaquestate.FamilyReasoning)
	if !ok {
		loc = opaquestate.SourceLocator(opaquestate.LocatorNone)
	}
	rec.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(seq), Platform: opaquestate.PlatformOpenAI,
		Kind: proj.Code.Kind(false), Family: opaquestate.FamilyReasoning, Form: opaquestate.FormNamedIndex,
		Carrier: opaquestate.CarrierHTTP, HTTPStatus: 400, Code: proj.Code, Template: proj.Message.Template,
		Locator: loc})

	// The repair (a named index is not evidence: not learned), then the
	// dispatch that carries it.
	id := rec.RecordAction(opaquestate.Action{TriggerSeq: opaquestate.SeqRef(seq), Code: opaquestate.ActionReasoningOmit,
		Scope: opaquestate.ScopeItem, Count: 1})
	retry := rec.NewAttempt()
	seq2 := retry.Begin(opaquestate.DispatchStart{AccountID: 101, Credential: cred, Applied: []opaquestate.ActionID{id}})
	rec.FinishDispatch(seq2, opaquestate.DispatchResult{HTTPStatus: 200, Outcome: opaquestate.OutcomeOK,
		Delivery: opaquestate.DeliveryCompleted})
	rec.RecordShadow(opaquestate.Shadow{Seq: opaquestate.SeqRef(seq), Policy: opaquestate.PolicyM3Strict,
		Would: opaquestate.WouldNotTrigger})
	rec.RecordFinal(opaquestate.Final{Outcome: opaquestate.FinalCompleted, Delivery: opaquestate.DeliveryCompleted,
		HTTPStatus: 200})

	// Export: a record with only integrity information is exported too.
	if !rec.Empty() {
		raw, err := rec.JSON()
		if err != nil {
			panic(err)
		}
		_ = raw // usage_logs.opaque_state
	}
	s := rec.Snapshot()
	fmt.Println(len(s.Dispatch), s.Rejections[0].Locator.Source(), s.Rejections[0].Locator.Indices(),
		s.Actions[0].Learned(), s.Final.Rejected, s.Dispatch[0].Conv[0].Field())
	// Output: 2 named_index [1] false true tools[].strict
}

// Locating a rejected item: the named-ID contract first (the only one that
// may back negative evidence), then the named index, then a sole candidate
// for diagnostics; each result is used in its own branch. Learning is a
// write permit: the dispatch started with this very body slice, an account
// and a credential; the turn recorded its census; the rejection is recorded
// with the evidence's locator; RecordLearnedAction then decides, once.
func Example_locate() {
	d, _ := opaquestate.NewDigester([]byte("server-jwt-secret"))
	rec := opaquestate.NewRecorder()
	ctx := opaquestate.WithBinding(context.Background(), testBinding{rec: rec, tenant: d.ForTenant(42)})
	rec.RecordCensus(opaquestate.Census{}) // the turn's protected slots (none here)
	sentBody := []byte(`{"input":[{"type":"reasoning","id":"rs_1","encrypted_content":"a"},` +
		`{"type":"reasoning","id":"rs_2","encrypted_content":"b"}]}`)
	seq := rec.BeginDispatch(opaquestate.DispatchStart{AccountID: 101,
		Credential: d.Credential(opaquestate.IntPart(101), opaquestate.StringPart("v1")), Body: sentBody})
	errBody := []byte(`{"error":{"code":"invalid_encrypted_content","item_id":"rs_2","param":"input[1]"}}`)

	sent := opaquestate.Dispatched(ctx, seq, sentBody) // the same slice the dispatch started with
	family := opaquestate.FamilyReasoning
	proj := opaquestate.ProjectUpstreamError(errBody, opaquestate.DigesterFromContext(ctx))
	named := opaquestate.NamedItemFromError(errBody)
	rej := opaquestate.Rejection{Seq: opaquestate.SeqRef(seq), Kind: proj.Code.Kind(false), Family: family}
	learn := opaquestate.LearnedAction{TriggerSeq: opaquestate.SeqRef(seq), Code: opaquestate.ActionReasoningOmit,
		Scope: opaquestate.ScopeItem, Count: 1}
	repair := opaquestate.Action{TriggerSeq: opaquestate.SeqRef(seq), Code: opaquestate.ActionReasoningOmit,
		Scope: opaquestate.ScopeItem, Count: 1}
	stored := map[opaquestate.EvidenceKey]bool{} // stands in for a negative-evidence store

	if ev, ok := opaquestate.VerifyNamedID(sent, family, named, proj.Param.Candidate()); ok {
		// Named ID: the only way to negative evidence and learned=true.
		rej.Form, rej.Locator = opaquestate.FormNamedID, ev.Locator()
		rec.RecordRejection(rej)
		if id := rec.RecordLearnedAction(learn, ev); rec.Learned(id) {
			stored[ev.Key()] = true // tenant, account, credential, item, family
		}
	} else if loc, ok := proj.Param.Candidate().Verify(sent, family); ok {
		// Named index: the position is proven, the item is not.
		rej.Form, rej.Locator = opaquestate.FormNamedIndex, loc
		rec.RecordRejection(rej)
		rec.RecordAction(repair)
	} else if loc, ok := opaquestate.SoleCandidate(sent, family, named); ok ||
		loc.Source() == opaquestate.LocatorUnmatchedName {
		// Weak: diagnostics only (a named ID absent from the body keeps its
		// digest even without a single candidate).
		rej.Form, rej.Locator = opaquestate.FormSoleCandidate, loc
		rec.RecordRejection(rej)
	} else {
		rej.Locator = opaquestate.SourceLocator(opaquestate.LocatorNone)
		rec.RecordRejection(rej)
	}

	s := rec.Snapshot()
	fmt.Println(s.Rejections[0].Locator.Source(), s.Rejections[0].Locator.Indices(), s.Actions[0].Learned(), len(stored))
	// Output: named_id [1] true 1
}

// Conversions use registered fields; notices of the bridges map in with
// their own action, including the unvalidated projection.
func Example_conversion() {
	rec := opaquestate.NewRecorder()
	attempt := rec.NewAttempt()
	if conv, ok := opaquestate.NewConversion(opaquestate.ConvFieldInputEncryptedContent, opaquestate.ConvOmit); ok {
		attempt.NoteConversion(conv)
	}
	if conv, ok := opaquestate.ConversionFromNotice("tools.parameters", "legacy_projection_unvalidated"); ok {
		attempt.NoteConversion(conv)
	}
	seq := attempt.Begin(opaquestate.DispatchStart{AccountID: 1})

	// A body that was selected but never sent: its notes are discarded.
	dropped := rec.NewAttempt()
	dropped.NotePre(opaquestate.PreNegativeHit, 1)
	dropped.NotSent()

	s := rec.Snapshot()
	fmt.Println(seq, s.Dispatch[0].Conv[0].Field(), s.Dispatch[0].Conv[1].Action(), s.NotSent)
	// Output: 1 input[].encrypted_content legacy_projection_unvalidated 1
}

// Digests: tenant-scoped values come from the turn's tenant digester (none
// without a trusted tenant); credentials from the process digester.
func Example_digests() {
	d, _ := opaquestate.NewDigester([]byte("server-jwt-secret"))
	opaquestate.SetDefaultDigester(d)
	defer opaquestate.SetDefaultDigester(nil)
	ctx := opaquestate.WithBinding(context.Background(),
		testBinding{rec: opaquestate.NewRecorder(), tenant: opaquestate.ForTenant(42)})

	tenant := opaquestate.DigesterFromContext(ctx)
	proj := opaquestate.ProjectUpstreamError([]byte(`{"error":{"code":"weird","item_id":"rs_1"}}`), tenant)
	upstream := tenant.UpstreamRequestID("req_synthetic")
	cred := opaquestate.Credential(opaquestate.IntPart(101), opaquestate.StringPart("v1"))
	anonymous := opaquestate.TenantDigester{}.UpstreamRequestID("req_synthetic")

	fmt.Println(proj.Item.IsZero(), upstream.IsZero(), cred.IsZero(), anonymous.IsZero())
	// Output: false false false true
}

// A stop-line operation records its own rule version on the action it
// produced; the assignment set (the comparison's denominator) is written by
// the turn alone.
func Example_budgetLock() {
	rec := opaquestate.NewRecorder()
	const operationVersion = 3
	rec.RecordAction(opaquestate.Action{Code: opaquestate.ActionBudgetLocked, Reason: opaquestate.ReasonBehaviorLimit,
		RuleVersion: operationVersion})
	s := rec.Snapshot()
	fmt.Println(s.Actions[0].Code, s.Actions[0].RuleVersion, len(s.Assignments))
	// Output: budget_locked 3 0
}
