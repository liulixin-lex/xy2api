package resilience

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

// Per-dispatch observation. A dispatch is one RoundTrip of a model request
// or one WebSocket request frame. Recording it never changes the request:
// the transport only commits constant-size facts at its send signals, the
// outbound census is taken only on bytes registered by the constructor that
// also sends them (NewDispatchRequest, WriteDispatchFrame), every step that
// reads a body runs against the dispatch's time budget
// (DispatchObservationBudget), every entry point is nil-safe and recovers
// its own panics.
//
// Registration. A dispatch body (opaquestate.DispatchStart.Body, the only
// basis of learning-grade evidence) is registered in exactly one way:
// registeredStart, called only by NewDispatchRequest (which builds the
// http.Request reading that same slice) and WriteDispatchFrame (which hands
// that same slice to the frame writer). A sender whose request may be
// re-encoded, re-serialized or rewritten after it is built does not use them:
// it plans an unregistered dispatch (PlanUnregisteredDispatch,
// BeginUnregisteredFrameDispatch) whose outbound count is unknown and which
// keeps only the send count and the transport's facts.
//
// Ownership: a DispatchPlan belongs to one body the sender is about to
// send. The transport numbers the plan's dispatches; whoever reads the
// response (stream terminal, rejection, delivery) records on the plan, so a
// late or concurrent attempt never writes on another attempt's dispatch. A
// plan that sent its body more than once (a redirect, a client-level
// fallback) cannot tell which dispatch's response its reader holds; readers
// then write nothing and the record is marked unknown.

// opaqueDispatchPath lists the observed transports that carry model
// requests: the shared upstream client and the ticketed Codex client.
func opaqueDispatchPath(path string) bool { return path == "direct" || path == "codex_ticket" }

// registeredStart is the only place a dispatch body is registered. Its
// callers are NewDispatchRequest and WriteDispatchFrame, which send exactly
// the slice they pass here (a static test holds this).
func registeredStart(wire []byte) opaquestate.DispatchStart {
	return opaquestate.DispatchStart{Body: wire}
}

// NewDispatchRequest builds the HTTP request that sends wire (its body reads
// exactly that slice) and, when the turn pinned to ctx records, registers the
// same slice as the dispatch body and counts it (bounded by the dispatch's
// budget). root says where the logical request sits in wire. Without a
// recorder it is http.NewRequestWithContext and reads nothing.
//
// The caller's obligation: nothing rewrites the request body after this call
// (no new reader, no GetBody, no re-encoding) and nobody modifies wire in
// place; a sender that may do either uses PlanUnregisteredDispatch.
func NewDispatchRequest(ctx context.Context, method, url string, wire []byte, root opaquestate.DispatchRoot) (*http.Request, error) {
	ctx = attachDispatchPlan(ctx, registeredStart(wire), root)
	return http.NewRequestWithContext(ctx, method, url, bytes.NewReader(wire))
}

// PlanUnregisteredDispatch attaches to ctx the plan of a body the sender
// does not register: its request may still be rewritten after it is built.
// The dispatch keeps its send count, its pre-send steps, conversions and
// carried repairs, and the transport's facts; its outbound count is unknown
// and it is never evidence.
func PlanUnregisteredDispatch(ctx context.Context) context.Context {
	return attachDispatchPlan(ctx, opaquestate.DispatchStart{}, opaquestate.DispatchRootRequest)
}

// attachDispatchPlan attaches the plan of start (a registered body when
// start.Body is set) to ctx: from the attempt's slot when there is one (its
// noted steps and repairs belong to this body), standalone otherwise.
func attachDispatchPlan(ctx context.Context, start opaquestate.DispatchStart, root opaquestate.DispatchRoot) context.Context {
	rec := opaquestate.FromContext(ctx)
	if rec == nil {
		return ctx
	}
	var p *DispatchPlan
	if slot := DispatchSlotFrom(ctx); slot != nil {
		p = slot.prepare(ctx, start, root)
	} else {
		p = newDispatchPlan(ctx, rec, rec.Platform(), nil, nil, start, root)
	}
	return WithDispatchPlan(ctx, p)
}

// DispatchPlan is one dispatch body: the recorder of its turn, the attempt
// holding its pre-send steps and conversions, the outbound census of a
// registered body, and the repairs the body carries. It records the sequence
// numbers of the dispatches made with it.
type DispatchPlan struct {
	rec      *opaquestate.Recorder
	tenant   opaquestate.TenantDigester
	turn     *OpaqueTurn
	platform opaquestate.Platform
	attempt  *opaquestate.Attempt
	out      opaquestate.CategoryCounts
	outState opaquestate.CensusState
	applied  []opaquestate.ActionID
	start    opaquestate.DispatchStart // the registered body (registeredStart), or zero
	root     opaquestate.DispatchRoot  // where the request sits in the registered body
	budget   *opaquestate.Budget

	mu         sync.Mutex
	seq        int  // the latest dispatch made with this plan
	sends      int  // dispatches made with this plan
	notSent    bool // the attempt was closed as not sent
	rejected   bool // a rejection was recorded on seq
	plugin     bool // the latest dispatch was a plugin's own request (not the registered bytes)
	ambiguous  bool // several dispatches, or a redirect: a reader cannot tell which response it read
	markedOnce bool
}

const maxPlanApplied = opaquestate.MaxAppliedPerDispatch

func newDispatchPlan(ctx context.Context, rec *opaquestate.Recorder, platform opaquestate.Platform, attempt *opaquestate.Attempt,
	applied []opaquestate.ActionID, start opaquestate.DispatchStart, root opaquestate.DispatchRoot) (p *DispatchPlan) {
	defer func() {
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultPlan)
			p = nil
		}
	}()
	p = &DispatchPlan{rec: rec, tenant: opaquestate.DigesterFromContext(ctx), turn: OpaqueTurnFrom(ctx), platform: platform,
		attempt: attempt, root: root, budget: opaquestate.NewBudget(DispatchObservationBudget), outState: opaquestate.CensusUnknown}
	if p.attempt == nil {
		p.attempt = rec.NewAttempt()
	}
	if start.Body != nil {
		c := opaquestate.TakeCensus(start.Body, platform, root, p.budget)
		p.out, p.outState, p.start = c.Items, c.State, start
	}
	if len(applied) > maxPlanApplied {
		applied = applied[:maxPlanApplied]
	}
	p.applied = append([]opaquestate.ActionID(nil), applied...)
	return p
}

type dispatchPlanKey struct{}

// WithDispatchPlan attaches p to the context of the request that sends its
// body; the observed transport finds it there.
func WithDispatchPlan(ctx context.Context, p *DispatchPlan) context.Context {
	if p == nil || ctx == nil {
		return ctx
	}
	return context.WithValue(ctx, dispatchPlanKey{}, p)
}

func dispatchPlanFrom(ctx context.Context) *DispatchPlan {
	if ctx == nil {
		return nil
	}
	p, _ := ctx.Value(dispatchPlanKey{}).(*DispatchPlan)
	return p
}

// DispatchPlanFrom returns the plan attached to a request context (nil when
// none: every method of a nil plan is a no-op).
func DispatchPlanFrom(ctx context.Context) *DispatchPlan { return dispatchPlanFrom(ctx) }

// begin numbers a dispatch of p. The first takes the attempt's steps; a
// later one (a redirect or fallback resending the same body) carries the
// same counts and repairs and makes p ambiguous for its readers. registered
// is false when the bytes sent are not p's registered slice (a plugin builds
// and sends its own request from it): without physical evidence of the
// bytes the dispatch registers nothing and its outbound count is unknown
// (the plan's count of the slice it was handed is not restored).
func (p *DispatchPlan) begin(sent opaquestate.DispatchStart, registered bool) int {
	p.mu.Lock()
	defer p.mu.Unlock()
	d := p.start // the registered body, set only by registeredStart
	d.Out, d.OutState = p.out, p.outState
	if !registered {
		d = opaquestate.DispatchStart{OutState: opaquestate.CensusUnknown}
	}
	d.AccountID, d.Credential, d.Sent = sent.AccountID, sent.Credential, sent.Sent
	d.Applied = p.applied
	var seq int
	if p.sends == 0 && !p.notSent {
		seq = p.attempt.Begin(d)
	} else {
		seq = p.rec.BeginDispatch(d)
	}
	if d.Body != nil {
		noteRegisteredBody(d.Body)
	}
	p.sends++
	p.seq, p.rejected, p.plugin = seq, false, !registered
	p.ambiguous = p.sends > 1
	return seq
}

// readSeq is the dispatch a reader of the response writes on: the plan's
// only dispatch. With several dispatches, or after a redirect (the response
// the reader holds is a later hop's, not this dispatch's), the response
// cannot be attributed; the record is marked unknown (once) and 0 is
// returned.
func (p *DispatchPlan) readSeq() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.ambiguous {
		return p.seq
	}
	if !p.markedOnce {
		p.markedOnce = true
		p.rec.MarkUnknown()
	}
	return 0
}

// Seq returns the dispatch a reader of the response writes on (0 before a
// dispatch, or when several dispatches make it ambiguous).
func (p *DispatchPlan) Seq() int {
	if p == nil {
		return 0
	}
	return p.readSeq()
}

// NotSent counts a selection that did not send p's body (a pre-send
// failure) and discards the attempt's notes. It does nothing once a
// dispatch was made.
func (p *DispatchPlan) NotSent() {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.sends == 0 && !p.notSent {
		p.notSent = true
		p.attempt.NotSent()
	}
}

// Finish records how p's dispatch ended, as far as the reader knows it.
// Zero fields keep what is recorded; nothing is recorded before a dispatch
// or when the dispatch is ambiguous.
func (p *DispatchPlan) Finish(res opaquestate.DispatchResult) {
	if p == nil {
		return
	}
	if seq := p.readSeq(); seq > 0 {
		p.rec.FinishDispatch(seq, res)
	}
}

// NoteConversions notes the conversions a sender's rewrite of the request it
// already built made on this body, before any dispatch of it.
func (p *DispatchPlan) NoteConversions(convs ...opaquestate.Conversion) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.sends > 0 || p.notSent {
		return
	}
	for _, c := range convs {
		p.attempt.NoteConversion(c)
	}
}

// Sent binds the bytes p's dispatch sent (the registered slice), within the
// request root the sender declared, to the turn pinned to ctx for
// verification (opaquestate.DispatchedIn). It is unusable for an
// unregistered body, a plugin's own request, before a dispatch, and when the
// dispatch is ambiguous: no position is then claimed.
func (p *DispatchPlan) Sent(ctx context.Context) opaquestate.DispatchBody {
	if p == nil {
		return opaquestate.DispatchBody{}
	}
	seq := p.readSeq()
	p.mu.Lock()
	body, root, plugin := p.start.Body, p.root, p.plugin
	p.mu.Unlock()
	if seq <= 0 || body == nil || plugin {
		return opaquestate.DispatchBody{}
	}
	return opaquestate.DispatchedIn(ctx, seq, body, root)
}

// Budget returns the dispatch's observation budget (what is left of it is
// shared by every later step: locating a rejection).
func (p *DispatchPlan) Budget() *opaquestate.Budget {
	if p == nil {
		return nil
	}
	return p.budget
}

// Recorder returns the plan's recorder (nil for a nil plan).
func (p *DispatchPlan) Recorder() *opaquestate.Recorder {
	if p == nil {
		return nil
	}
	return p.rec
}

// OnSettle registers fn to run at the settlement of p's turn, before its
// export (see OpaqueTurn.onSettle).
func (p *DispatchPlan) OnSettle(fn func()) {
	if p != nil {
		p.turn.onSettle(fn)
	}
}

// RecordRejection records rej on p's dispatch (the one whose response
// carried it), once per dispatch: reading the same refusal again on another
// path does not count it twice. It reports whether it recorded.
func (p *DispatchPlan) RecordRejection(rej opaquestate.Rejection) bool {
	if p == nil {
		return false
	}
	seq := p.readSeq()
	p.mu.Lock()
	done := p.rejected
	if seq > 0 && !done {
		p.rejected = true
	}
	p.mu.Unlock()
	if seq <= 0 || done {
		return false
	}
	rej.Seq = opaquestate.SeqRef(seq)
	p.rec.RecordRejection(rej)
	if rej.Kind != opaquestate.KindNone {
		p.rec.FinishDispatch(seq, opaquestate.DispatchResult{Outcome: opaquestate.OutcomeRejected})
	}
	return true
}

// Rejected reports whether a rejection was recorded on p's dispatch.
func (p *DispatchPlan) Rejected() bool {
	if p == nil {
		return false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.rejected
}

// DispatchSlot is the dispatch state of one account attempt of a sender
// that may send several bodies in turn (a same-account repair resends a
// changed body): the steps noted for the next body, the repairs it carries,
// and the plan of the latest body sent. Each attempt has its own slot, so
// concurrent attempts never share one.
type DispatchSlot struct {
	rec      *opaquestate.Recorder
	platform opaquestate.Platform

	mu      sync.Mutex
	next    *opaquestate.Attempt
	applied []opaquestate.ActionID
	conv    []opaquestate.Conversion // noted on next, for deduplication
	current *DispatchPlan
}

type dispatchSlotKey struct{}

// WithDispatchSlot gives the attempt running with ctx its own slot (none
// without a recorder). platform is the upstream platform of the attempt's
// account (it selects census categories).
func WithDispatchSlot(ctx context.Context, platform opaquestate.Platform) context.Context {
	rec := opaquestate.FromContext(ctx)
	if rec == nil {
		return ctx
	}
	return context.WithValue(ctx, dispatchSlotKey{}, &DispatchSlot{rec: rec, platform: platform})
}

// WithDispatchSlotOf attaches an attempt's slot to dst (an observation
// handle only: a reader that works on another context, such as the
// request's own, records on that attempt's dispatch). Nothing but the
// observation reads it.
func WithDispatchSlotOf(dst context.Context, slot *DispatchSlot) context.Context {
	if slot == nil || dst == nil {
		return dst
	}
	return context.WithValue(dst, dispatchSlotKey{}, slot)
}

// DispatchSlotFrom returns the attempt's slot (nil outside one; every
// method of a nil slot is a no-op).
func DispatchSlotFrom(ctx context.Context) *DispatchSlot {
	if ctx == nil {
		return nil
	}
	s, _ := ctx.Value(dispatchSlotKey{}).(*DispatchSlot)
	return s
}

// Platform is the slot's account platform.
func (s *DispatchSlot) Platform() opaquestate.Platform {
	if s == nil {
		return opaquestate.Platform{}
	}
	return s.platform
}

// Next returns the attempt that notes the steps of the next body.
func (s *DispatchSlot) Next() *opaquestate.Attempt {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.next == nil {
		s.next = s.rec.NewAttempt()
	}
	return s.next
}

// NoteConversion records a lossy protocol conversion made while preparing
// the next body, once per body.
func (s *DispatchSlot) NoteConversion(c opaquestate.Conversion) {
	if s == nil || c.IsZero() {
		return
	}
	s.mu.Lock()
	for _, old := range s.conv {
		if old == c {
			s.mu.Unlock()
			return
		}
	}
	if len(s.conv) < opaquestate.MaxConvPerDispatch {
		s.conv = append(s.conv, c)
	}
	if s.next == nil {
		s.next = s.rec.NewAttempt()
	}
	next := s.next
	s.mu.Unlock()
	next.NoteConversion(c)
}

// NoteApplied marks a repair the next body carries (bounded).
func (s *DispatchSlot) NoteApplied(ids ...opaquestate.ActionID) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, id := range ids {
		if id > 0 && len(s.applied) < maxPlanApplied {
			s.applied = append(s.applied, id)
		}
	}
}

// prepare turns the next body into a plan and makes it current. The steps
// and repairs noted so far belong to this body; the next body starts clean.
func (s *DispatchSlot) prepare(ctx context.Context, start opaquestate.DispatchStart, root opaquestate.DispatchRoot) *DispatchPlan {
	s.mu.Lock()
	next, applied := s.next, s.applied
	s.next, s.applied, s.conv = nil, nil, nil
	s.mu.Unlock()
	p := newDispatchPlan(ctx, s.rec, s.platform, next, applied, start, root)
	s.mu.Lock()
	s.current = p
	s.mu.Unlock()
	return p
}

// Current returns the plan of the latest body prepared in the slot.
func (s *DispatchSlot) Current() *DispatchPlan {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.current
}

type dispatchAccountKey struct{}

// WithDispatchAccount marks the account a send through the shared upstream
// client is made for. The upstream client sets it before every send; the
// dispatch record reads it.
func WithDispatchAccount(ctx context.Context, accountID int64) context.Context {
	if ctx == nil {
		return ctx
	}
	return context.WithValue(ctx, dispatchAccountKey{}, accountID)
}

// noteRedirect marks p's response as not attributable: the client followed
// a redirect, so the response its reader will hold answers a later hop.
func (p *DispatchPlan) noteRedirect() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.ambiguous = true
}

// transportDispatch is the observation of one RoundTrip.
type transportDispatch struct {
	plan       *DispatchPlan
	account    int64
	credential opaquestate.CredentialDigest
	seq        int
	done       bool // finish ran: a late write signal changes nothing
}

// beginTransportDispatch prepares the observation of a model RoundTrip
// (constant work: no body is read). It returns nil for anything that is
// not one: no recorder, a side request, no account.
func beginTransportDispatch(req *http.Request, path string) (d *transportDispatch) {
	defer func() {
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultTransport)
			d = nil
		}
	}()
	if req == nil || !opaqueDispatchPath(path) {
		return nil
	}
	ctx := req.Context()
	if req.Response != nil {
		// A redirect the client follows (net/http sets Response on the
		// request it creates for the next hop): the dispatch whose plan this
		// is got a redirect, and the response its reader will hold is this
		// hop's. Its status and delivery stay unknown.
		dispatchPlanFrom(ctx).noteRedirectIfAny()
	}
	if req.Method == http.MethodGet || req.Method == http.MethodHead {
		return nil
	}
	account, _ := ctx.Value(dispatchAccountKey{}).(int64)
	if account <= 0 {
		return nil
	}
	plan := dispatchPlanFrom(ctx)
	if plan == nil {
		// The sender built the request without a plan: the dispatch is
		// recorded with its outbound count unknown. Gateway-originated probes
		// (the ticket path) hand over none and are not model dispatches.
		rec := opaquestate.FromContext(ctx)
		if rec == nil || path != "direct" {
			return nil
		}
		plan = newDispatchPlan(ctx, rec, opaquestate.Platform{}, nil, nil, opaquestate.DispatchStart{}, opaquestate.DispatchRootRequest)
		if plan == nil {
			return nil
		}
	}
	return &transportDispatch{plan: plan, account: account, credential: wireCredentialDigest(account, req.Header)}
}

// sent numbers the dispatch at its first write signal (constant work).
func (d *transportDispatch) sent(state opaquestate.SentState) {
	if d == nil || d.seq != 0 || d.done {
		return
	}
	defer func() {
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultTransport)
		}
	}()
	d.seq = d.plan.begin(opaquestate.DispatchStart{AccountID: d.account, Credential: d.credential, Sent: state}, true)
}

// finish stores what the transport knows when RoundTrip returns: the
// outer HTTP status, the upstream request ID digest, transport errors and
// cancellation, the number of writes. A RoundTrip that never wrote did not
// send: the selection is counted not sent. Stream terminals, delivery and
// classified rejections are recorded on the plan by the reader of the
// response.
func (d *transportDispatch) finish(ctx context.Context, writes int, traced bool, resp *http.Response, err error) {
	if d == nil || d.done {
		return
	}
	defer func() {
		d.done = true
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultTransport)
		}
	}()
	if traced && writes == 0 && d.seq == 0 {
		// The connection or dial failed before any byte was written.
		d.plan.NotSent()
		return
	}
	if d.seq == 0 {
		d.sent(opaquestate.SentUncertain)
	}
	if d.seq <= 0 {
		return
	}
	res := opaquestate.DispatchResult{}
	if traced {
		if writes > 1 {
			res.Receipts = writes // transport resends inside one RoundTrip
		}
		if writes != 1 || resp == nil {
			res.ReceiptsInexact = true
		}
	} else {
		res.ReceiptsInexact = true // the transport does not report writes
	}
	switch {
	case err != nil:
		res.Sent = opaquestate.SentUncertain // bytes may have left, no response came back
		res.ReceiptsInexact = true
		res.Outcome = opaquestate.OutcomeTransportError
		if errors.Is(err, context.Canceled) || ctx.Err() != nil && errors.Is(ctx.Err(), context.Canceled) {
			res.Outcome = opaquestate.OutcomeCanceled
		}
	case resp != nil && followableRedirect(resp):
		// The client may follow it (and then the response a reader holds is
		// a later hop's): the status is not recorded as this dispatch's.
		res.Sent = opaquestate.SentYes
	case resp != nil:
		res.Sent = opaquestate.SentYes
		res.HTTPStatus = resp.StatusCode
		if resp.StatusCode >= 400 {
			res.Outcome = opaquestate.OutcomeUpstreamError
		}
		res.UpstreamRequestID = upstreamRequestIDDigest(d.plan.tenant, resp.Header)
	}
	d.plan.rec.FinishDispatch(d.seq, res)
}

// followableRedirect reports whether net/http's client would follow resp
// (a redirect status with a Location).
func followableRedirect(resp *http.Response) bool {
	switch resp.StatusCode {
	case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther, http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
		return resp.Header.Get("Location") != ""
	}
	return false
}

// noteRedirectIfAny is noteRedirect on a plan that may be nil.
func (p *DispatchPlan) noteRedirectIfAny() {
	if p != nil {
		p.noteRedirect()
	}
}

// wireCredentialDigest binds the account and the credential actually
// presented on this send, read from the header map as written on the wire
// (some senders store a lower-case key directly, which Header.Get would not
// find). Only the process-scoped digest (shown as cv8) leaves it.
func wireCredentialDigest(accountID int64, h http.Header) opaquestate.CredentialDigest {
	for _, name := range []string{"Authorization", "X-Api-Key", "X-Goog-Api-Key", "Api-Key"} {
		for key, values := range h {
			if len(values) > 0 && values[0] != "" && strings.EqualFold(key, name) {
				return opaquestate.Credential(opaquestate.IntPart(accountID), opaquestate.StringPart(name), opaquestate.StringPart(values[0]))
			}
		}
	}
	return opaquestate.CredentialDigest{}
}

func upstreamRequestIDDigest(t opaquestate.TenantDigester, h http.Header) opaquestate.UpstreamRequestDigest {
	for _, name := range []string{"X-Request-Id", "Request-Id"} {
		if v := h.Get(name); v != "" {
			return t.UpstreamRequestID(v)
		}
	}
	return opaquestate.UpstreamRequestDigest{}
}

// FrameSend is the connection facts of a WebSocket request frame: the
// account it is written for, the headers the connection was dialed with
// (nil when unknown) and the account's platform. The credential digest is
// taken from the headers only when a recorder records the frame.
type FrameSend struct {
	AccountID   int64
	DialHeaders http.Header
	Platform    opaquestate.Platform
}

// FrameDispatch is the observation of one WebSocket request frame.
//
// Its write has one owner at a time. Until the writer returns (Written),
// the write is pending; the turn's synchronous settlement claims a pending
// write: the frame stays recorded as sent but unconfirmed
// (SentUncertain, counted OpaqueCountFrameWriteUnconfirmed), and a writer
// that returns after the claim records nothing (counted
// OpaqueCountFrameWriteClaimedLate, not as a write after the seal). A
// writer that returns before the settlement records its facts, and the
// settlement then finds nothing to claim. Both sides decide under the
// frame's lock, so exactly one of them writes.
type FrameDispatch struct {
	turn   *OpaqueTurn
	rec    *opaquestate.Recorder
	seq    int
	body   []byte // the registered frame (nil when unregistered)
	budget *opaquestate.Budget

	mu       sync.Mutex
	rejected bool
	written  bool // the writer returned and its facts were recorded
	claimed  bool // the settlement claimed the pending write
}

// opaqueFrameTurn is the turn a frame is written for: the turn pinned to the
// frame's context, or, on a WebSocket connection whose context carries no
// turn, the turn the connection is processing. Frames are written on the
// connection's forwarding goroutine while their turn is current, and turns
// of one connection never overlap, so the current turn at the write is the
// frame's turn.
func opaqueFrameTurn(ctx context.Context) *OpaqueTurn {
	if t := OpaqueTurnFrom(ctx); t != nil {
		return t
	}
	if opaquestate.BindingFromContext(ctx) != nil || opaquestate.BindingMasked(ctx) {
		return nil // a bare recorder or a masked binding: not a gateway turn
	}
	if st := StateFrom(ctx); st != nil {
		return st.root().OpaqueTurn()
	}
	return nil
}

// WriteDispatchFrame writes one WebSocket request frame and records it as
// one dispatch: the only way a frame is registered. write receives the frame
// handle and exactly the slice registered (and counted, bounded by the
// dispatch's budget); it must write that slice unchanged. Without a turn it
// only calls write(nil, frame).
func WriteDispatchFrame(ctx context.Context, f FrameSend, frame []byte, write func(d *FrameDispatch, frame []byte) error) error {
	d := beginFrameDispatch(ctx, f, registeredStart(frame))
	err := write(d, frame)
	frameWrittenSeam(d)
	d.Written(err)
	return err
}

// BeginUnregisteredFrameDispatch records one WebSocket request frame whose
// written bytes are not a slice the sender holds (the writer encodes the
// frame itself): one dispatch with its outbound count unknown, never
// evidence. The caller reports the write with Written.
func BeginUnregisteredFrameDispatch(ctx context.Context, f FrameSend) *FrameDispatch {
	return beginFrameDispatch(ctx, f, opaquestate.DispatchStart{})
}

func beginFrameDispatch(ctx context.Context, f FrameSend, start opaquestate.DispatchStart) (d *FrameDispatch) {
	turn := opaqueFrameTurn(ctx)
	rec := turn.OpaqueRecorder()
	if rec == nil || f.AccountID <= 0 {
		return nil
	}
	defer func() {
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultFrame)
			d = nil
		}
	}()
	budget := opaquestate.NewBudget(DispatchObservationBudget)
	start.OutState = opaquestate.CensusUnknown
	if start.Body != nil {
		c := opaquestate.TakeCensus(start.Body, f.Platform, opaquestate.DispatchRootWSResponseCreate, budget)
		start.Out, start.OutState = c.Items, c.State
	}
	start.AccountID, start.Sent = f.AccountID, opaquestate.SentUncertain
	start.Credential = wireCredentialDigest(f.AccountID, f.DialHeaders)
	seq := rec.BeginDispatch(start)
	if start.Body != nil {
		noteRegisteredBody(start.Body)
	}
	rec.FinishDispatch(seq, opaquestate.DispatchResult{ReceiptsInexact: true})
	d = &FrameDispatch{turn: turn, rec: rec, seq: seq, body: start.Body, budget: budget}
	if seq > 0 && !turn.onSettle(d.claim) {
		// The turn is settling already (or has no room for the hook): the
		// write is unconfirmed from the start.
		d.claim()
	}
	return d
}

// claim takes over a pending write at the turn's settlement: the frame is
// left sent but unconfirmed, and the writer's later return records nothing.
func (d *FrameDispatch) claim() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.written || d.claimed {
		return
	}
	d.claimed = true
	noteOpaqueCounter(OpaqueCountFrameWriteUnconfirmed)
	d.rec.FinishDispatch(d.seq, opaquestate.DispatchResult{Sent: opaquestate.SentUncertain, ReceiptsInexact: true})
}

// Sent binds the registered frame to its turn for verification, within the
// response.create frame (opaquestate.DispatchRootWSResponseCreate). It is
// unusable for an unregistered frame.
func (d *FrameDispatch) Sent() opaquestate.DispatchBody {
	if d == nil || d.seq <= 0 || d.body == nil {
		return opaquestate.DispatchBody{}
	}
	return opaquestate.DispatchedIn(d.Context(), d.seq, d.body, opaquestate.DispatchRootWSResponseCreate)
}

// Budget returns the frame dispatch's observation budget.
func (d *FrameDispatch) Budget() *opaquestate.Budget {
	if d == nil {
		return nil
	}
	return d.budget
}

// Context returns a context pinned to the frame's turn (the frame's own
// context may be the connection's, which carries no turn).
func (d *FrameDispatch) Context() context.Context {
	if d == nil {
		return WithOpaqueTurn(context.Background(), nil)
	}
	return WithOpaqueTurn(context.Background(), d.turn)
}

// OnSettle registers fn to run at the settlement of the frame's turn,
// before its export.
func (d *FrameDispatch) OnSettle(fn func()) {
	if d != nil {
		d.turn.onSettle(fn)
	}
}

// RecordRejection records rej on the frame's dispatch once (reading the
// same refusal again does not count it twice); it reports whether it
// recorded.
func (d *FrameDispatch) RecordRejection(rej opaquestate.Rejection) bool {
	if d == nil || d.seq <= 0 {
		return false
	}
	d.mu.Lock()
	done := d.rejected
	d.rejected = true
	d.mu.Unlock()
	if done {
		return false
	}
	rej.Seq = opaquestate.SeqRef(d.seq)
	d.rec.RecordRejection(rej)
	if rej.Kind != opaquestate.KindNone {
		d.rec.FinishDispatch(d.seq, opaquestate.DispatchResult{Outcome: opaquestate.OutcomeRejected})
	}
	return true
}

// Written stores the outcome of the frame write: written (the frame left
// the gateway; a WebSocket write has no receipt) or the write error. A
// write the settlement already claimed records nothing (see FrameDispatch).
func (d *FrameDispatch) Written(err error) {
	if d == nil || d.seq <= 0 {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.claimed {
		noteOpaqueCounter(OpaqueCountFrameWriteClaimedLate)
		return
	}
	if d.written {
		return
	}
	d.written = true
	res := opaquestate.DispatchResult{}
	switch {
	case err == nil:
		res.Sent = opaquestate.SentYes
	case errors.Is(err, context.Canceled):
		res.Outcome = opaquestate.OutcomeCanceled
	default:
		res.Outcome = opaquestate.OutcomeTransportError
	}
	d.rec.FinishDispatch(d.seq, res)
}

// Finish records how the frame's turn ended on this dispatch, as far as the
// caller knows it.
func (d *FrameDispatch) Finish(res opaquestate.DispatchResult) {
	if d == nil || d.seq <= 0 {
		return
	}
	d.rec.FinishDispatch(d.seq, res)
}

// Seq returns the frame's dispatch sequence number (0 for none).
func (d *FrameDispatch) Seq() int {
	if d == nil {
		return 0
	}
	return d.seq
}

// RecordSubmittedDispatch records a send through a transport that only
// reports whether the request was handed over (plugins): one dispatch,
// receipts inexact, the outbound count from the plan the sender attached to
// the request (unknown without one). A plugin builds and sends its own
// request from the body it was handed: the bytes it sent are not the plan's
// slice, so no body is registered. sent says whether the request was handed
// over (a request that was not is counted not sent); status is the response
// status (0 when there was none); err is the transport error when the
// request was handed over but no response came back.
func RecordSubmittedDispatch(req *http.Request, accountID int64, sent bool, status int, err error) {
	if req == nil || accountID <= 0 {
		return
	}
	ctx := req.Context()
	plan := dispatchPlanFrom(ctx)
	if plan == nil {
		rec := opaquestate.FromContext(ctx)
		if rec == nil {
			return
		}
		plan = newDispatchPlan(ctx, rec, opaquestate.Platform{}, nil, nil, opaquestate.DispatchStart{}, opaquestate.DispatchRootRequest)
	}
	if plan == nil {
		return
	}
	if !sent {
		plan.NotSent()
		return
	}
	header := req.Header
	defer func() {
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultTransport)
		}
	}()
	seq := plan.begin(opaquestate.DispatchStart{AccountID: accountID, Credential: wireCredentialDigest(accountID, header),
		Sent: opaquestate.SentUncertain}, false)
	res := opaquestate.DispatchResult{ReceiptsInexact: true, HTTPStatus: status}
	switch {
	case err != nil:
		res.Outcome = opaquestate.OutcomeTransportError
		if errors.Is(err, context.Canceled) {
			res.Outcome = opaquestate.OutcomeCanceled
		}
	case status > 0:
		res.Sent = opaquestate.SentYes
		if status >= 400 {
			res.Outcome = opaquestate.OutcomeUpstreamError
		}
	}
	plan.rec.FinishDispatch(seq, res)
}
