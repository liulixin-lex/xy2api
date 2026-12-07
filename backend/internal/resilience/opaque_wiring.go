package resilience

import (
	"encoding/json"
	"sync"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"go.uber.org/zap"
)

// Opaque-state observation wiring: where a logical turn begins, what the
// ingress contributes, how the turn settles, and how its record is exported
// exactly once.
//
// Ownership (see the foundation's turn model): an HTTP request begins its
// turn when it is admitted as a gateway request (after authentication, so
// the tenant digester is the authenticated API key's); a WebSocket
// connection begins one per admitted turn. The turn is bound to the gateway
// request record of that turn. The record's one row owner (billing, or the
// unbilled tail) runs the turn's settlement and export at one synchronous
// point, in a fixed order: downstream writes have ended (the owner runs
// after the forwarder returned); the open dispatches settle (OnSettle
// hooks: the outcome or cancellation their producers know now); the waiver
// and the row's ownership are decided (before the owner calls the export);
// the record is exported once; the row is handed to persistence. Nothing
// here changes a request: every entry point is nil-safe and recovers its own
// panics.

// OpaqueStateLogComponent marks opaque-state events so the system log sink
// keeps them.
const OpaqueStateLogComponent = "opaque_state"

// Observation budgets: the wall time observation may add to a request,
// independent of the body's size (see opaquestate.Budget). Every step that
// reads a body runs against one of them and stops when it is spent, leaving
// its result partial or unknown instead of waiting.
//
// IngressObservationBudget covers everything ingress observes for one
// logical turn: the inbound census and the chain digest (the platform and
// the session provenance read no body). DispatchObservationBudget covers
// everything one dispatch observes: the outbound census of a registered body
// and, after a rejection, locating the rejected item.
//
// One millisecond each: on the development machine (8 cores) the census
// walks an ordinary agent history at roughly 3.5 GB/s (plain text faster)
// and the SHA-256 chain digest runs at roughly 3 GB/s, so a budget of 1 ms
// counts and digests a typical body (up to about 1.5 MiB) completely at
// ingress, counts one of up to about 3.5 MiB completely per dispatch, counts
// much larger bodies partially, and is small next to the first-output and
// stall timeouts a request is subject to. A larger body is marked partial or
// unknown rather than delaying the request.
const (
	IngressObservationBudget  = time.Millisecond
	DispatchObservationBudget = time.Millisecond
)

// OpaqueIngress is what ingress learned from the inbound body before a turn
// existed: the census, the platform it was taken for and the body
// fingerprint for the logical-turn chain. It holds no part of the body.
type OpaqueIngress struct {
	Platform opaquestate.Platform
	Census   opaquestate.Census
	Taken    bool // a census was attempted (a JSON inference body)
	Body     opaquestate.BodyFingerprint
}

// TakeOpaqueIngress counts the inbound body as root declares it and
// fingerprints it, both against one IngressObservationBudget (the census
// first; the fingerprint only exists when the budget reached the body's
// end). It never fails: a panic leaves an unknown census.
func TakeOpaqueIngress(body []byte, platform opaquestate.Platform, root opaquestate.DispatchRoot) (in OpaqueIngress) {
	in.Platform, in.Taken = platform, true
	defer func() {
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultIngress)
			in.Census, in.Body = opaquestate.Census{State: opaquestate.CensusUnknown}, opaquestate.BodyFingerprint{}
		}
	}()
	budget := opaquestate.NewBudget(IngressObservationBudget)
	in.Census = opaquestate.TakeCensus(body, platform, root, budget)
	in.Body = opaquestate.FingerprintBody(body, budget)
	return in
}

// OpaqueObservationEnabled reports whether new turns get a recorder. When it
// is false nothing reads a body for observation (ingress takes no census).
// Production always records; unit tests can turn it off.
func OpaqueObservationEnabled() bool { return opaqueRecordingEnabled() }

// StartOpaqueTurn counts the admission of the current gateway request
// record (once per record, before anything can fail), begins the request
// state's next logical turn with a fresh recorder and the authenticated API
// key's tenant digester, records what ingress learned, binds the turn to the
// record and counts how the admission ended (a turn, or none). It returns
// the turn to pin to the turn's context (nil when s is nil, a collaboration
// child, or the observation failed).
func (s *RequestState) StartOpaqueTurn(apiKeyID int64, in OpaqueIngress) *OpaqueTurn {
	admitted := s.countOpaqueAdmission(in.Platform)
	turn := s.startOpaqueTurn(apiKeyID, in)
	if admitted {
		countOpaqueAdmissionResult(in.Platform, turn)
	}
	return turn
}

// StartOpaqueTurnBeforeAdmission begins a turn before the gateway request
// record exists (a WebSocket connection's first turn, begun before its
// admission so the session provenance lands on it). Its admission is counted
// when the record binds it (BindOpaqueTurn).
func (s *RequestState) StartOpaqueTurnBeforeAdmission(apiKeyID int64, in OpaqueIngress) *OpaqueTurn {
	return s.startOpaqueTurn(apiKeyID, in)
}

func (s *RequestState) startOpaqueTurn(apiKeyID int64, in OpaqueIngress) (turn *OpaqueTurn) {
	if s == nil {
		return nil
	}
	defer func() {
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultTurn)
			turn = nil
		}
	}()
	s.mu.Lock()
	if r := s.gatewayRecord; r != nil && r.final == nil && r.opaque != nil {
		// The record's turn is replaced before anything claimed it.
		countOpaqueTurn(r.opaque.OpaqueRecorder().Platform(), countDropped)
		r.opaque = nil
	}
	s.mu.Unlock()
	rec := newOpaqueTurnRecorder()
	turn, previous := s.BeginOpaqueTurn(rec, opaquestate.ForTenant(apiKeyID))
	_ = previous // sealed by BeginOpaqueTurn; exported (or counted dropped) through its record
	if turn == nil {
		return nil
	}
	rec.RecordPlatform(in.Platform)
	if in.Taken {
		rec.RecordCensus(in.Census)
	}
	rec.RecordChainBody(turn.OpaqueDigester(), in.Body)
	s.mu.Lock()
	if r := s.gatewayRecord; r != nil && r.final == nil {
		r.opaque = turn
	}
	s.mu.Unlock()
	return turn
}

// BindOpaqueTurn counts the admission of the current gateway request record
// and binds t to it when the record has no turn yet and is not frozen (a
// WebSocket connection begins its first turn before its admission creates
// the record).
func (s *RequestState) BindOpaqueTurn(t *OpaqueTurn) {
	if s == nil {
		return
	}
	platform := t.OpaqueRecorder().Platform()
	admitted := s.countOpaqueAdmission(platform)
	s.mu.Lock()
	if r := s.gatewayRecord; t != nil && r != nil && r.final == nil && r.opaque == nil {
		r.opaque = t
	}
	s.mu.Unlock()
	if admitted {
		countOpaqueAdmissionResult(platform, t)
	}
}

// StartOpaqueConnectionTurn begins a WebSocket turn that keeps the
// connection's account and session without selecting again: the turn takes
// the connection's session (ReuseSessionForTurn). A turn that selects again
// uses StartOpaqueTurn and gets its session from that selection.
func (s *RequestState) StartOpaqueConnectionTurn(apiKeyID int64, in OpaqueIngress) *OpaqueTurn {
	turn := s.StartOpaqueTurn(apiKeyID, in)
	if turn != nil {
		s.ReuseSessionForTurn()
	}
	return turn
}

// countOpaqueAdmission counts an entry for the current gateway request
// record once (it reports whether this call counted). It runs first at
// admission, so a turn that then fails to be built is still in the
// denominator (as turn_failed).
func (s *RequestState) countOpaqueAdmission(platform opaquestate.Platform) bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	r := s.gatewayRecord
	if r == nil || r.opaqueAdmitted {
		s.mu.Unlock()
		return false
	}
	r.opaqueAdmitted = true
	s.mu.Unlock()
	countOpaqueTurn(platform, countEntry)
	return true
}

// countOpaqueAdmissionResult counts how an admission ended: no turn, or a
// turn and what its inbound census found.
func countOpaqueAdmissionResult(platform opaquestate.Platform, turn *OpaqueTurn) {
	rec := turn.OpaqueRecorder()
	if rec == nil {
		countOpaqueTurn(platform, countTurnFailed)
		return
	}
	c, taken := rec.Census()
	switch {
	case !taken:
		countOpaqueTurn(platform, countCensusNone)
	case c.State == opaquestate.CensusUnknown:
		countOpaqueTurn(platform, countCensusUnknown)
	default:
		if c.State == opaquestate.CensusPartial {
			countOpaqueTurn(platform, countCensusPartial)
		}
		if !c.Items.IsZero() {
			countOpaqueTurn(platform, countCensusOpaque)
		}
	}
}

// RecordOpaqueTurnCensus records the census of a turn whose ingress had no
// HTTP body (a WebSocket request frame): the client's frame for this turn,
// before the gateway rewrites it. A census the turn already has is kept.
func RecordOpaqueTurnCensus(turn *OpaqueTurn, in OpaqueIngress) {
	rec := turn.OpaqueRecorder()
	if rec == nil || !in.Taken {
		return
	}
	if _, taken := rec.Census(); taken {
		return
	}
	rec.RecordPlatform(in.Platform)
	rec.RecordCensus(in.Census)
	rec.RecordChainBody(turn.OpaqueDigester(), in.Body)
}

// opaqueSettlers are the settlement hooks of a turn: producers whose
// dispatch may still be open when the turn's row owner exports (an attempt
// capture finished only by a handler-exit callback) register what they
// know, to be recorded before the export rather than after it.
type opaqueSettlers struct {
	mu   sync.Mutex
	fns  []func()
	done bool
}

// maxOpaqueSettlers bounds the hooks of one turn (a turn has at most
// opaquestate.MaxDispatches dispatches).
const maxOpaqueSettlers = 64

// onSettle registers fn to run once at t's settlement, before its export,
// and reports whether it did. A hook registered after the settlement (or
// beyond the limit) does not run: its producer must treat itself as
// already settled.
func (t *OpaqueTurn) onSettle(fn func()) bool {
	if t == nil || fn == nil || t.recorder == nil {
		return false
	}
	t.settlers.mu.Lock()
	defer t.settlers.mu.Unlock()
	if !t.settlers.done && len(t.settlers.fns) < maxOpaqueSettlers {
		t.settlers.fns = append(t.settlers.fns, fn)
		return true
	}
	return false
}

// settle runs t's hooks once, in registration order, each recovering its
// own panic.
func (t *OpaqueTurn) settle() {
	if t == nil {
		return
	}
	t.settlers.mu.Lock()
	fns := t.settlers.fns
	t.settlers.fns, t.settlers.done = nil, true
	t.settlers.mu.Unlock()
	for _, fn := range fns {
		func() {
			defer func() {
				if recover() != nil {
					noteOpaqueObservationFault(opaqueFaultSettle)
				}
			}()
			fn()
		}()
	}
}

// opaqueClaimFacts are the request-level facts the claim freezes into the
// gateway terminal of the record.
type opaqueClaimFacts struct {
	requestID string
	result    int16
	semantic  bool // usable output reached the client
	committed bool // headers or a keepalive were written
	session   string
}

// opaqueExport is the single export of a turn whose gateway request record
// was claimed. The claim that freezes the record creates it with the facts
// it froze; the record's row owner runs it once its row is decided: the
// billing path after its undelivered decision, otherwise the end-of-request
// claim (which writes the unbilled row, or exports a turn that gets no
// row). run settles the turn, exports it once and seals its recorder; every
// caller gets the same bytes.
type opaqueExport struct {
	turn *OpaqueTurn
	once sync.Once
	raw  json.RawMessage

	mu      sync.Mutex
	facts   opaqueClaimFacts
	started bool
}

// run settles and exports the turn once and returns the record (nil when it
// recorded nothing or the export failed). nil-safe.
func (e *opaqueExport) run() json.RawMessage {
	if e == nil {
		return nil
	}
	e.once.Do(func() {
		e.mu.Lock()
		e.started = true
		facts := e.facts
		e.mu.Unlock()
		e.raw = exportOpaqueTurn(e.turn, facts)
	})
	return e.raw
}

// waive sets the gateway result an export that has not run freezes: an
// explicit undelivered waiver turns the row canceled after billing declined
// to write it, so the record must say the same. Billing declines before it
// exports, so the export has not run; if it had, the record keeps the
// terminal it exported and the mismatch is counted (late_waiver).
func (e *opaqueExport) waive(result int16) {
	if e == nil {
		return
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.started {
		noteOpaqueCounter(OpaqueCountLateWaiver)
		return
	}
	e.facts.result = result
}

// exportOpaqueTurn settles and exports a turn for its row: the turn's open
// dispatches settle first (their hooks); then the gateway terminal (from
// the frozen request result), the session chain digest and the derived
// exposure shadows are derived from the finalized snapshot under the
// recorder's export lock; then OpaqueTurn.export seals the view and exports
// it in that critical section, where a write that arrives in between is
// either in the checked record or dropped. The record is stored in its
// storage form and its events are written from the sealed snapshot the export
// returned. It runs outside the request state's lock, once per turn
// (opaqueExport). Any failure exports nothing and is counted; it never
// reaches the request.
func exportOpaqueTurn(turn *OpaqueTurn, f opaqueClaimFacts) (raw json.RawMessage) {
	rec := turn.OpaqueRecorder()
	if rec == nil {
		return nil
	}
	platform := rec.Platform()
	defer func() {
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultExport)
			countOpaqueTurn(platform, countExportFailed)
			raw = nil
		}
	}()
	turn.settle()
	if f.session != "" {
		rec.RecordChainSession(turn.OpaqueDigester(), f.session)
	}
	rec.RecordFinal(gatewayFinal(f))
	snap, out, err := turn.exportWithShadows(recordExposureShadows)
	if err != nil {
		countOpaqueTurn(platform, countExportFailed)
		return nil
	}
	if out == nil {
		countOpaqueTurn(platform, countExportEmpty)
		return nil
	}
	norm, err := opaquestate.NormalizeRecord(out)
	if err != nil {
		countOpaqueTurn(platform, countExportFailed)
		return nil
	}
	countOpaqueTurn(platform, countExported)
	logOpaqueRecordEvents(f.requestID, snap)
	return norm
}

// gatewayFinal is the gateway's own terminal for a turn, from the frozen
// request result: a success claims a completed delivery, a failure after
// usable output a failure after output, and the delivery the request facts
// establish otherwise. The recorder's export caps it by the last
// dispatch's delivery evidence (opaquestate.Recorder.Export), so it is
// never stronger than the dispatches. A protective path that recorded its
// own terminal keeps it (the recorder keeps the first), capped the same
// way.
func gatewayFinal(f opaqueClaimFacts) opaquestate.Final {
	out := opaquestate.Final{Outcome: opaquestate.FinalUnknown, Delivery: opaquestate.DeliveryNone}
	switch {
	case f.semantic:
		out.Delivery = opaquestate.DeliverySemanticOutput
	case f.committed:
		out.Delivery = opaquestate.DeliveryHeadersCommitted
	}
	switch f.result {
	case RequestSuccess, RequestRescued:
		out.Outcome, out.Delivery = opaquestate.FinalCompleted, opaquestate.DeliveryCompleted
	case RequestCanceled:
		out.Outcome = opaquestate.FinalCanceled
	case RequestFailed:
		out.Outcome = opaquestate.FinalFailed
		if f.semantic {
			out.Outcome = opaquestate.FinalFailedAfterOutput
		}
	}
	return out
}

// opaqueExposure maps a lossy legacy action to the protective policy that
// would have refused it.
var opaqueExposure = []struct {
	action opaquestate.ActionCode
	policy opaquestate.ShadowPolicy
	would  opaquestate.Would
}{
	{opaquestate.ActionCompactionOmit, opaquestate.PolicyCompactionOnReject, opaquestate.WouldRefuseCheckpoint},
	{opaquestate.ActionM3MarkerCurrentTask, opaquestate.PolicyCurrentTaskOnReject, opaquestate.WouldRefuseCurrentTask},
	{opaquestate.ActionGeminiSentinelBridge, opaquestate.PolicyGeminiBridgeSentinel, opaquestate.WouldFailMissingSignatureBridge},
	{opaquestate.ActionGeminiSentinelNativeUnknown, opaquestate.PolicyGeminiNativeMissingSignature, opaquestate.WouldFailMissingSignatureNative},
	{opaquestate.ActionGrokCompactNonterminal, opaquestate.PolicyGrokCompactFailedStatus, opaquestate.WouldFailGrokCompact},
}

// recordExposureShadows derives a would_* candidate from the final capped
// snapshot only when a dispatch carrying the action delivered the completed
// response. An action whose carrying dispatch failed or was never sent, or a
// completion delivered by another dispatch, is not an exposure. A shadow a
// path recorded itself is not repeated. This is an upper bound of what the
// protective policy would have refused, not an estimate of new terminals.
func recordExposureShadows(snap opaquestate.Snapshot) []opaquestate.Shadow {
	var shadows []opaquestate.Shadow
	for _, e := range opaqueExposure {
		recorded := false
		for _, sh := range snap.Shadow {
			recorded = recorded || sh.Policy == e.policy && sh.Would == e.would
		}
		if recorded {
			continue
		}
		if e.would == opaquestate.WouldRefuseCurrentTask {
			for _, d := range snap.Dispatch {
				if d.Delivery == opaquestate.DeliveryCompleted && d.Pre.Get(opaquestate.PreM3LegacyCurrentTask) > 0 {
					shadows = append(shadows, opaquestate.Shadow{Seq: opaquestate.SeqRef(d.Seq), Policy: e.policy, Would: e.would})
					recorded = true
					break
				}
			}
			if recorded {
				continue
			}
		}
	actions:
		for _, a := range snap.Actions {
			if a.Code != e.action {
				continue
			}
			for _, d := range snap.Dispatch {
				if d.Delivery != opaquestate.DeliveryCompleted {
					continue
				}
				for _, id := range d.Applied {
					if id == a.ID {
						shadows = append(shadows, opaquestate.Shadow{Seq: opaquestate.SeqRef(d.Seq), Policy: e.policy, Would: e.would,
							RuleVersion: a.RuleVersion})
						break actions
					}
				}
			}
		}
	}
	return shadows
}

// logOpaqueRecordEvents writes one system event per dispatch after the
// first, classified rejection, action and shadow of a frozen record, each
// with the gateway request ID. Every field comes from the record's typed
// values (enumerations, numbers and digests).
func logOpaqueRecordEvents(gatewayRequestID string, snap opaquestate.Snapshot) {
	base := func() []zap.Field {
		return []zap.Field{zap.String("component", OpaqueStateLogComponent), zap.String("gateway_request_id", gatewayRequestID)}
	}
	seq := func(s opaquestate.SeqRef) zap.Field { return zap.Int("seq", int(s)) }
	for _, d := range snap.Dispatch {
		if d.Seq <= 1 {
			continue
		}
		logger.L().Info(opaquestate.EventDispatch, append(base(), zap.Int("seq", d.Seq), zap.Int64("account_id", d.AccountID),
			zap.String("sent", d.Sent.String()), zap.Int("http_status", d.HTTPStatus), zap.String("outcome", d.Outcome.String()),
			zap.String("delivery", d.Delivery.String()), zap.String("upstream_request_id_hash", d.UpstreamRequestID.Hex()))...)
	}
	for _, r := range snap.Rejections {
		logger.L().Info(opaquestate.EventRejection, append(base(), seq(r.Seq), zap.String("platform", r.Platform.String()),
			zap.String("kind", r.Kind.String()), zap.String("family", r.Family.String()), zap.String("form", r.Form.String()),
			zap.String("carrier", r.Carrier.String()), zap.Int("http_status", r.HTTPStatus),
			zap.String("stream_status", r.StreamStatus.String()), zap.String("delivery", r.Delivery.String()),
			zap.String("locator_source", r.Locator.Source().String()), zap.String("protected", r.Protected.String()),
			zap.String("code", r.Code.String()), zap.String("template", r.Template.String()))...)
	}
	for _, a := range snap.Actions {
		logger.L().Info(opaquestate.EventAction, append(base(), zap.String("id", a.ID.String()),
			zap.Int("trigger_seq", int(a.TriggerSeq)), zap.Int("applied_seq", int(a.AppliedSeq)), zap.String("action", a.Code.String()),
			zap.String("scope", a.Scope.String()), zap.Int("count", a.Count), zap.Bool("lossy", a.Lossy), zap.Bool("learned", a.Learned()),
			zap.String("family", a.Family.String()), zap.String("protected", a.Protected.String()), zap.String("reason", a.Reason.String()),
			zap.Int("rule_version", a.RuleVersion))...)
	}
	for _, sh := range snap.Shadow {
		logger.L().Info(opaquestate.EventShadow, append(base(), seq(sh.Seq), zap.String("policy", sh.Policy.String()),
			zap.String("would", sh.Would.String()), zap.String("counter", sh.Would.Counter()), zap.Int("rule_version", sh.RuleVersion))...)
	}
}
