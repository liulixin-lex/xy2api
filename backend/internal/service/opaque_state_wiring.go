package service

import (
	"context"
	"errors"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// Opaque-state observation wiring of the forwarding paths. Every function
// here only records: none changes a request body, a response, a routing or
// repair decision, and each one recovers its own panics.

func opaqueAccountPlatform(account *Account) opaquestate.Platform {
	if account == nil {
		return opaquestate.Platform{}
	}
	return opaquestate.ParsePlatform(account.Platform)
}

// withOpaqueAttempt gives one account attempt of a forwarding path its own
// dispatch slot: the pre-send steps it notes, the repairs a resend carries
// and the plan of the latest body it sent.
func withOpaqueAttempt(ctx context.Context, account *Account) context.Context {
	return resilience.WithDispatchSlot(ctx, opaqueAccountPlatform(account))
}

// noteOpaquePre counts a pre-send step on the next body of the attempt.
func noteOpaquePre(ctx context.Context, step opaquestate.PreStep, n int) {
	if n > 0 {
		resilience.DispatchSlotFrom(ctx).Next().NotePre(step, n)
	}
}

func opaqueGuard() {
	if recover() != nil {
		resilience.NoteOpaqueStateCounter(resilience.OpaqueFaultService)
	}
}

// opaqueStreamStatus maps an upstream terminal event to the in-stream status.
func opaqueStreamStatus(event string) opaquestate.StreamStatus {
	switch event {
	case "response.completed", "response.done":
		return opaquestate.StreamCompleted
	case "response.failed":
		return opaquestate.StreamFailed
	case "response.incomplete":
		return opaquestate.StreamIncomplete
	case "error":
		return opaquestate.StreamError
	}
	return opaquestate.StreamStatus{}
}

// openAIEncryptedFamilies are the families an OpenAI encrypted-content
// rejection can name, in the order the locator tries them.
var openAIEncryptedFamilies = []opaquestate.Family{
	opaquestate.FamilyReasoning, opaquestate.FamilyCompaction, opaquestate.FamilyAgentMessage,
	opaquestate.FamilyFunctionOutput, opaquestate.FamilyCollabCall, opaquestate.FamilyOtherEncrypted,
}

// MaxLocateBodyBytes is the largest dispatch body a rejection is located
// in. Locating runs after the rejection was read, inside the dispatch's
// observation budget (resilience.DispatchObservationBudget): every
// verification call is one bounded unit of work (the learning-grade one
// checks the whole body's syntax first, which is not interruptible), the
// budget is checked before each call, and the cap keeps one call within the
// order of the budget. A larger body is not located (no position), and a
// call the budget no longer covers is not made.
const MaxLocateBodyBytes = 256 << 10

// locateOpaqueRejection places a rejection on the body its dispatch sent
// (body: the registered slice within its request root, from the dispatch
// handle's Sent), with the strongest contract the evidence supports (named
// ID, named index, sole candidate; otherwise no position). Every step runs
// within the dispatch's budget: the error projection (bounded by its own
// 64 KiB input limit) only when the budget has time left, then each
// verification call. The kind and template come from the error alone; when
// the budget did not reach the projection they stay what the caller set
// (the caller's own classification, or none). The family is the one the
// located item proves; without a position it is the family the error text
// implies. An unusable body (an unregistered dispatch) claims no position.
func locateOpaqueRejection(ctx context.Context, body opaquestate.DispatchBody, budget *opaquestate.Budget, errBody []byte, families []opaquestate.Family, rej *opaquestate.Rejection) opaquestate.NegativeEvidence {
	rej.Locator = opaquestate.SourceLocator(opaquestate.LocatorNone)
	clk := budget.Step()
	defer clk.Done()
	if clk.Over() {
		return opaquestate.NegativeEvidence{}
	}
	proj := opaquestate.ProjectUpstreamError(errBody, opaquestate.DigesterFromContext(ctx))
	rej.Code, rej.Template = proj.Code, proj.Message.Template
	if k := proj.Code.Kind(false); !k.IsZero() {
		rej.Kind = k
	} else if k := proj.Message.Template.Kind(); !k.IsZero() {
		rej.Kind = k
	}
	if f := proj.Message.Template.Family(); !f.IsZero() {
		rej.Family = f
	}
	if body.IsZero() || body.Len() > MaxLocateBodyBytes || len(families) == 0 || clk.Over() {
		return opaquestate.NegativeEvidence{}
	}
	named := opaquestate.NamedItemFromError(errBody)
	candidate := proj.Param.Candidate()
	if !named.IsZero() {
		for _, family := range families {
			if clk.Over() {
				return opaquestate.NegativeEvidence{}
			}
			if ev, ok := opaquestate.VerifyNamedID(body, family, named, candidate); ok {
				rej.Family, rej.Form, rej.Locator = family, opaquestate.FormNamedID, ev.Locator()
				return ev
			}
		}
	}
	if !candidate.IsZero() {
		for _, family := range families {
			if clk.Over() {
				return opaquestate.NegativeEvidence{}
			}
			if loc, ok := candidate.Verify(body, family); ok {
				rej.Family, rej.Form, rej.Locator = family, opaquestate.FormNamedIndex, loc
				return opaquestate.NegativeEvidence{}
			}
		}
	}
	for _, family := range families {
		if clk.Over() {
			return opaquestate.NegativeEvidence{}
		}
		if loc, ok := opaquestate.SoleCandidate(body, family, named); ok {
			rej.Family, rej.Form, rej.Locator = family, opaquestate.FormSoleCandidate, loc
			return opaquestate.NegativeEvidence{}
		}
	}
	return opaquestate.NegativeEvidence{}
}

// recordOpenAIEncryptedRejection records an encrypted-content rejection on
// the dispatch whose response carried it, when it is read: before the
// gateway decides whether to repair it or end the request, so a repaired
// request keeps the rejection that triggered the repair. It is recorded
// once per dispatch, and located only against the bytes that dispatch sent
// (the plan's registered slice), never against the caller's copy.
func recordOpenAIEncryptedRejection(ctx context.Context, account *Account, payload []byte, status int, carrier opaquestate.Carrier, delivery opaquestate.Delivery) {
	defer opaqueGuard()
	plan := resilience.DispatchSlotFrom(ctx).Current()
	if plan == nil {
		return
	}
	rej := opaquestate.Rejection{Platform: opaqueAccountPlatform(account), Kind: opaquestate.KindCiphertextUnverifiable,
		Family: opaquestate.FamilyReasoning, Carrier: carrier, HTTPStatus: status, Delivery: delivery,
		Attribution: opaquestate.AttributionRequestScoped}
	if carrier == opaquestate.CarrierSSEFailed {
		rej.StreamStatus = opaquestate.StreamFailed
	}
	locateOpaqueRejection(ctx, plan.Sent(ctx), plan.Budget(), payload, openAIEncryptedFamilies, &rej)
	if plan.RecordRejection(rej) && rej.StreamStatus == opaquestate.StreamFailed {
		plan.Finish(opaquestate.DispatchResult{StreamStatus: opaquestate.StreamFailed})
	}
}

// recordOpenAIWSEncryptedRejection records an encrypted-content error event
// of a WebSocket turn on the request frame that carried it, located within
// that frame's response.create request when the frame was registered. It
// only records: the error is relayed as before.
func recordOpenAIWSEncryptedRejection(account *Account, frame *resilience.FrameDispatch, event []byte, delivered bool) {
	defer opaqueGuard()
	if frame == nil {
		return
	}
	rej := opaquestate.Rejection{Platform: opaqueAccountPlatform(account), Kind: opaquestate.KindCiphertextUnverifiable,
		Family: opaquestate.FamilyReasoning, Carrier: opaquestate.CarrierWSError, StreamStatus: opaquestate.StreamError,
		Delivery: opaquestate.DeliveryNone, Attribution: opaquestate.AttributionRequestScoped}
	if delivered {
		rej.Delivery = opaquestate.DeliverySemanticOutput
	}
	locateOpaqueRejection(frame.Context(), frame.Sent(), frame.Budget(), event, openAIEncryptedFamilies, &rej)
	if frame.RecordRejection(rej) {
		frame.Finish(opaquestate.DispatchResult{StreamStatus: opaquestate.StreamError})
	}
}

// recordOpaqueRepairTrigger records, on the current dispatch, the rejection
// a repair is about to answer, unless that dispatch already recorded one
// when its response was read. The kind comes from the error when it
// confirms one; otherwise it is unconfirmed (the gateway acted on a pattern
// that is not a vendor diagnosis). It is called where the gateway decided
// to repair, before the repair's action is recorded, so every repair has
// its trigger.
func recordOpaqueRepairTrigger(ctx context.Context, account *Account, errBody []byte, status int, family opaquestate.Family) {
	defer opaqueGuard()
	plan := resilience.DispatchSlotFrom(ctx).Current()
	if plan == nil || plan.Rejected() {
		return
	}
	rej := opaquestate.Rejection{Platform: opaqueAccountPlatform(account), Family: family, Carrier: opaquestate.CarrierHTTP,
		HTTPStatus: status, Delivery: opaquestate.DeliveryNone, Attribution: opaquestate.AttributionRequestScoped}
	locateOpaqueRejection(ctx, opaquestate.DispatchBody{}, plan.Budget(), errBody, nil, &rej)
	if rej.Kind.IsZero() || rej.Kind == opaquestate.KindNone {
		rej.Kind = opaquestate.KindUnconfirmed
	}
	if !family.IsZero() {
		rej.Family = family // the repair's own classification, not a guess from the wording
	}
	plan.RecordRejection(rej)
}

// recordOpenAIEncryptedRepair records a same-account repair of an encrypted
// rejection as executed actions, from what the repair itself selected (no
// body is read for it): the uniquely located item (one reasoning_omit or
// compaction_omit by its type), or every top-level encrypted item it
// cleared at once (family scope, counted by type). The resend carries them.
func recordOpenAIEncryptedRepair(ctx context.Context, plan httpEncryptedRepairPlan) {
	defer opaqueGuard()
	slot := resilience.DispatchSlotFrom(ctx)
	trigger := slot.Current()
	rec := trigger.Recorder()
	if rec == nil {
		return
	}
	if !plan.CheckpointOmit.IsZero() {
		seq := opaquestate.SeqRef(trigger.Seq())
		if plan.GrantVersion > 0 {
			rec.RecordAction(opaquestate.Action{TriggerSeq: seq, Code: opaquestate.ActionLossyGrantUsed,
				GrantVersion: plan.GrantVersion, GrantPhase: opaquestate.GrantPreDelete})
		}
		slot.NoteApplied(rec.RecordAction(opaquestate.Action{TriggerSeq: seq, Code: plan.CheckpointOmit,
			Scope: opaquestate.ScopeItem, Count: 1, Family: opaquestate.FamilyCompaction,
			Protected: opaquestate.ProtectedCheckpoint, GrantVersion: plan.GrantVersion}))
		return
	}
	kindCounts := plan.KindCounts
	scope := opaquestate.ScopeFamily
	if !plan.Bulk {
		kindCounts = httpEncryptedItemKindCounts{}
		kindCounts.add(plan.Selected.family)
		scope = opaquestate.ScopeItem
	}
	seq := opaquestate.SeqRef(trigger.Seq())
	if kindCounts.reasoning > 0 {
		slot.NoteApplied(rec.RecordAction(opaquestate.Action{TriggerSeq: seq, Code: opaquestate.ActionReasoningOmit, Scope: scope,
			Count: kindCounts.reasoning, Family: opaquestate.FamilyReasoning}))
	}
	if kindCounts.compaction > 0 {
		slot.NoteApplied(rec.RecordAction(opaquestate.Action{TriggerSeq: seq, Code: opaquestate.ActionCompactionOmit, Scope: scope,
			Count: kindCounts.compaction, Family: opaquestate.FamilyCompaction}))
	}
}

// opaqueDispatchResult is a dispatch an attempt capture finishes: an HTTP
// dispatch plan or a WebSocket request frame. Both are nil-safe.
type opaqueDispatchResult interface {
	Finish(opaquestate.DispatchResult)
	OnSettle(func())
}

// finishOpaqueSchedDispatch records how an OpenAI attempt's dispatch ended,
// from the attempt capture's own facts: the stream terminal it read, and
// delivery or outcome only when the capture established them.
func finishOpaqueSchedDispatch(plan opaqueDispatchResult, terminalEvent string, success, canceled bool, timeout opaquestate.DispatchOutcome) {
	if plan == nil {
		return
	}
	defer opaqueGuard()
	res := opaquestate.DispatchResult{StreamStatus: opaqueStreamStatus(terminalEvent)}
	switch {
	case canceled:
		res.Outcome = opaquestate.OutcomeCanceled
	case !timeout.IsZero():
		res.Outcome = timeout
	case success:
		res.Outcome, res.Delivery = opaquestate.OutcomeOK, opaquestate.DeliveryCompleted
	}
	plan.Finish(res)
}

// opaqueContinuationFailure separates why a stored continuation could not
// be used, only where the error says so; anything else is unknown. The
// client-facing error does not change. An owner mismatch is an
// authorization result, not a continuation fault, and is not recorded.
func opaqueContinuationFailure(err error) (opaquestate.ContinuationFailure, bool) {
	switch {
	case err == nil, errors.Is(err, ErrOpenAIParentOwner):
		return opaquestate.ContinuationFailure{}, false
	case errors.Is(err, ErrOpenAIParentExpired):
		return opaquestate.ContinuationRecordExpired, true
	case errors.Is(err, ErrOpenAIParentConflict):
		return opaquestate.ContinuationLaneConflict, true
	case errors.Is(err, ErrOpenAIParentUnsupported), errors.Is(err, ErrOpenAIParentRoute):
		return opaquestate.ContinuationUnsupported, true
	}
	return opaquestate.ContinuationUnknown, true
}

func recordOpaqueContinuationFailure(ctx context.Context, err error) {
	if reason, ok := opaqueContinuationFailure(err); ok {
		opaquestate.FromContext(ctx).RecordContinuationFailure(reason)
	}
}

// fcoOpaqueConversion is the conversion a function_call_output rewrite
// makes on its body.
func fcoOpaqueConversion() []opaquestate.Conversion {
	c, ok := opaquestate.ConversionFromNotice("input[].function_call_output", "map")
	if !ok {
		return nil
	}
	return []opaquestate.Conversion{c}
}
