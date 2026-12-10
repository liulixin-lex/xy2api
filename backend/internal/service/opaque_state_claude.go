package service

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"unsafe"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// Opaque-state records of the Claude main forwarding path (counting only:
// the path behaves exactly as before).

// sameSlice reports whether a and b are the same slice (same backing array
// and length): a rewrite that returns its input unchanged returns the same
// slice. Comparing identities reads no body.
func sameSlice(a, b []byte) bool {
	return len(a) == len(b) && (len(a) == 0 || unsafe.SliceData(a) == unsafe.SliceData(b))
}

// recordClaudeRectifyTrigger records, on the dispatch whose response the
// gateway decided to rectify, the refusal that triggered it: the kind the
// error confirms (a classified signature template or code), otherwise
// unconfirmed; an operator's custom keyword is always unconfirmed (it is
// not a vendor diagnosis). It reads only the error body and calls no
// logging predicate. Once per dispatch.
func recordClaudeRectifyTrigger(ctx context.Context, account *Account, respBody []byte, custom bool) {
	defer opaqueGuard()
	plan := resilience.DispatchSlotFrom(ctx).Current()
	if plan == nil {
		return
	}
	rej := opaquestate.Rejection{Platform: opaqueAccountPlatform(account), Carrier: opaquestate.CarrierHTTP, HTTPStatus: 400,
		Delivery: opaquestate.DeliveryNone, Attribution: opaquestate.AttributionRequestScoped}
	locateOpaqueRejection(ctx, opaquestate.DispatchBody{}, plan.Budget(), respBody, nil, &rej)
	if custom || rej.Kind.IsZero() || rej.Kind == opaquestate.KindNone {
		rej.Kind = opaquestate.KindUnconfirmed
	}
	plan.RecordRejection(rej)
}

// noteClaudeRectify records a rectifier rewrite as an executed lossy action
// of the rejection on the current dispatch, carried by the next body, only
// when the rewrite returned a new body (a rewrite that changes nothing
// returns its input). It returns a function that records the rectified
// placeholder text once the retry was sent.
func noteClaudeRectify(ctx context.Context, code opaquestate.ActionCode, before, after []byte) func() {
	defer opaqueGuard()
	slot := resilience.DispatchSlotFrom(ctx)
	trigger := slot.Current()
	rec := trigger.Recorder()
	if rec == nil || sameSlice(before, after) {
		return func() {}
	}
	slot.NoteApplied(rec.RecordAction(opaquestate.Action{TriggerSeq: opaquestate.SeqRef(trigger.Seq()), Code: code,
		Scope: opaquestate.ScopeRequest, Count: 1, Family: opaquestate.FamilyClaudeThinking}))
	kind := opaquestate.PlaceholderClaudeRetryText
	if code == opaquestate.ActionClaudeToolText {
		kind = opaquestate.PlaceholderClaudeToolText
	}
	return func() {
		defer opaqueGuard()
		if retry := slot.Current(); retry != trigger && retry.Seq() > 0 {
			rec.RecordPlaceholder(kind, 1)
		}
	}
}

// finishClaudeDispatch records the delivery of the dispatch whose response
// the Claude path forwarded to the end. A stream reader returns without an
// error only after the upstream's terminal event, so a relayed stream is
// also completed in-stream.
func finishClaudeDispatch(ctx context.Context, stream, clientDisconnect bool) {
	defer opaqueGuard()
	res := opaquestate.DispatchResult{Outcome: opaquestate.OutcomeOK, Delivery: opaquestate.DeliveryCompleted}
	if stream {
		res.StreamStatus = opaquestate.StreamCompleted
	}
	if clientDisconnect {
		res = opaquestate.DispatchResult{Outcome: opaquestate.OutcomeCanceled}
	}
	resilience.DispatchSlotFrom(ctx).Current().Finish(res)
}

// finishClaudeStreamFailure records how a Claude stream (main or API-key
// passthrough path) ended when its reader returned an error, as far as the
// error establishes it: an upstream error event is an in-stream error; a
// client that left is a cancellation; a broken connection is a transport
// error. Any other break (the stream ended without its terminal event, a
// gateway deadline, a failover the reader chose) leaves the outcome unknown
// and the stream status unrecorded. err is the reader's own error, before
// any mapping.
func finishClaudeStreamFailure(ctx context.Context, result *streamingResult, err error) {
	defer opaqueGuard()
	res := opaquestate.DispatchResult{Outcome: opaquestate.OutcomeUnknown}
	var eventErr *sseStreamErrorEventError
	switch {
	case errors.As(err, &eventErr):
		res.StreamStatus, res.Outcome = opaquestate.StreamError, opaquestate.OutcomeUpstreamError
	case errors.Is(err, context.DeadlineExceeded):
		// The gateway's own deadline or the client's: not established here.
	case result != nil && result.clientDisconnect, errors.Is(err, context.Canceled):
		res.Outcome = opaquestate.OutcomeCanceled
	case errors.Is(err, io.ErrUnexpectedEOF), isOpaqueNetError(err):
		res.Outcome = opaquestate.OutcomeTransportError
	}
	resilience.DispatchSlotFrom(ctx).Current().Finish(res)
}

func isOpaqueNetError(err error) bool {
	var netErr net.Error
	return errors.As(err, &netErr)
}

// opaqueStreamFacts is what a Gemini attempt's reader established about the
// response it relayed, from state the reader keeps for its own purposes
// (geminiAttempt.opaqueDelivery for the native and non-stream readers, the
// converter's finish reason for the compatible streams): whether the
// response was relayed as a stream, whether it ended with a finish reason,
// and whether content was relayed. Nothing is parsed for it.
type opaqueStreamFacts struct {
	stream   bool
	terminal bool
	relayed  bool
}

// opaqueStreamFactsKey carries an attempt's *opaqueStreamFacts to a reader
// the attempt delegates to (observation only).
type opaqueStreamFactsKey struct{}

// geminiFinishedReason reports whether a finish reason the converter read
// ends the candidate (FINISH_REASON_UNSPECIFIED does not).
func geminiFinishedReason(reason string) bool {
	return reason != "" && reason != "FINISH_REASON_UNSPECIFIED"
}

// geminiCompatStreamTerminal uses the converter's finish fact only when the
// upstream reader also established one candidate identity for the response.
// observeGeminiStream already saw each payload while the converter parsed it.
func geminiCompatStreamTerminal(resp *http.Response, convertedTerminal bool) bool {
	if !convertedTerminal {
		return false
	}
	finished, _ := geminiAttemptOf(resp).opaqueDelivery()
	return finished
}

// finishOpaqueAttemptDispatch records, when a Gemini account attempt
// returns, what its return establishes about the dispatch of its latest
// body: a client that left is a cancellation; a result without error is a
// delivered completion only when the reader established a finish (for a
// stream also completed in-stream); a stream whose reader saw content but
// no finish was delivered in part; anything the reader does not establish
// is unknown (the reader returns success for those too, so they are never
// claimed complete). An error keeps what the transport and the readers
// recorded.
func finishOpaqueAttemptDispatch(ctx context.Context, c *gin.Context, result *ForwardResult, err error, stream opaqueStreamFacts) {
	defer opaqueGuard()
	clientGone := result != nil && result.ClientDisconnect || resilience.StateFrom(ctx).ClientCanceled()
	if c != nil && c.Request != nil && c.Request.Context().Err() != nil {
		clientGone = true
	}
	var res opaquestate.DispatchResult
	var conversion *apicompat.UpstreamConversionError
	var failover *UpstreamFailoverError
	switch {
	case clientGone:
		res.Outcome = opaquestate.OutcomeCanceled
	case errors.As(err, &conversion):
		res.Outcome = opaquestate.OutcomeUnknown
	case errors.As(err, &failover):
		res.Outcome = opaquestate.OutcomeUnknown
	case err != nil || result == nil:
		return
	case stream.terminal:
		res.Outcome, res.Delivery = opaquestate.OutcomeOK, opaquestate.DeliveryCompleted
		if stream.stream {
			res.StreamStatus = opaquestate.StreamCompleted
		}
	case stream.relayed:
		res.Outcome, res.Delivery = opaquestate.OutcomeUnknown, opaquestate.DeliverySemanticOutput
	default:
		res.Outcome = opaquestate.OutcomeUnknown
	}
	resilience.DispatchSlotFrom(ctx).Current().Finish(res)
}

// noteOpaqueWebsearchFilter records the pre-send search-block filter on the
// next body when it returned a new body (the filter returns its input when
// it changes nothing). The placeholders it wrote are not counted (that would
// read the body).
func noteOpaqueWebsearchFilter(ctx context.Context, before, after []byte) {
	defer opaqueGuard()
	if sameSlice(before, after) {
		return
	}
	noteOpaquePre(ctx, opaquestate.PreWebsearchFilter, 1)
}

// noteOpaqueM3Derive records the cached M3 pre-replacement on the next body:
// slots it replaced in this body, and placeholders new to the request.
func noteOpaqueM3Derive(ctx context.Context, replaced, fresh int) {
	defer opaqueGuard()
	noteOpaquePre(ctx, opaquestate.PreM3Derive, replaced)
	if fresh > 0 {
		opaquestate.FromContext(ctx).RecordPlaceholder(opaquestate.PlaceholderM3, fresh)
	}
}

// noteOpaqueM3Replace records an M3 replacement after a rejection as an
// executed lossy action of the rejection on the current dispatch, carried by
// the replay. It never claims learning: the stored evidence is the legacy
// lineage, not a verified named item. An authorized edit covers one named task part.
func noteOpaqueM3Replace(ctx context.Context, account *Account, payload []byte, status int, family resilience.StateFamily, n int, grantVersion int64) {
	defer opaqueGuard()
	slot := resilience.DispatchSlotFrom(ctx)
	trigger := slot.Current()
	rec := opaquestate.FromContext(ctx)
	if rec == nil || n <= 0 {
		return
	}
	// The refusal the replacement answers, on the dispatch that received it.
	f, _ := opaquestate.ParseFamily(string(family))
	recordOpaqueRepairTrigger(ctx, account, payload, status, f)
	code := opaquestate.ActionM3Marker
	if grantVersion > 0 {
		code = opaquestate.ActionM3MarkerCurrentTask
		slot.NoteApplied(rec.RecordAction(opaquestate.Action{TriggerSeq: opaquestate.SeqRef(trigger.Seq()), Code: opaquestate.ActionLossyGrantUsed, Count: 1, GrantVersion: grantVersion, GrantPhase: opaquestate.GrantPreDelete}))
	}
	slot.NoteApplied(rec.RecordAction(opaquestate.Action{TriggerSeq: opaquestate.SeqRef(trigger.Seq()), Code: code,
		Scope: opaquestate.ScopeItem, Count: n, GrantVersion: grantVersion}))
	rec.RecordPlaceholder(opaquestate.PlaceholderM3, n)
}
