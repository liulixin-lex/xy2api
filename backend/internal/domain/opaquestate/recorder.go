package opaquestate

import (
	"context"
	"encoding/json"
	"sync"
	"sync/atomic"
	"unsafe"
)

// Record limits. Exceeding one drops the entry, counts it in Dropped and
// marks the record truncated; counts saturate at MaxCount and mark the record
// truncated when they do.
const (
	MaxDispatches           = 32
	MaxRejections           = 32
	MaxActions              = 64
	MaxShadows              = 64
	MaxConvPerDispatch      = 16
	MaxAppliedPerDispatch   = 16
	MaxClassifyDiffs        = 16
	MaxClassifyMatches      = 16
	MaxUnknownRejections    = 16
	MaxLateSignatures       = 8
	MaxOriginClues          = 8
	MaxContinuationFailures = 8
	MaxAssignments          = 8
	maxLocatorIndices       = 3
	maxLocatorIndex         = 1_000_000
	maxRetryAfterSeconds    = 86_400
	maxElapsedMS            = 3_600_000
)

// Recorder collects the observation record of one logical turn: one HTTP
// request, or one WebSocket turn. It is safe for concurrent use. Every method
// is a no-op on a nil *Recorder, so call sites never check for one:
//
//	rec := opaquestate.FromContext(ctx)
//	seq := rec.BeginDispatch(opaquestate.DispatchStart{AccountID: id})
//	rec.FinishDispatch(seq, opaquestate.DispatchResult{Outcome: opaquestate.OutcomeOK})
//
// Steps noted while a dispatch body is prepared belong to that body's
// Attempt (NewAttempt), never to the recorder, so concurrent attempts on one
// recorder cannot take each other's steps.
type Recorder struct {
	mu sync.Mutex

	id                uint64 // identity verified locators and evidence are bound to
	sealed            bool   // exported: later writes are dropped (Seal)
	classifierState   atomic.Uint64
	classifierDropped atomic.Uint64
	classifierExport  classifierCompleteness // guarded by mu
	classifierFrozen  bool                   // guarded by mu
	nextSeq           int
	nextAction        int
	sampled           bool
	unknown           bool
	truncated         bool
	rejected          bool // latched by the first rejection of a kind other than none
	dropped           int
	invalid           int

	census            *Census
	platform          Platform
	chain             Chain
	session           SessionSource
	assignments       []Assignment
	assigned          bool // the assignment set was written (once, at the turn's freeze)
	notSent           int
	dispatch          []Dispatch
	rejections        []Rejection
	actions           []Action
	shadow            []Shadow
	out               Output
	markers           *Markers
	placeholders      PlaceholderCounts
	matches           []ClassifyDiff
	unknownRejections []UnknownRejection
	diffs             []ClassifyDiff
	late              []LateSignature
	clues             []OriginClue
	plaintext         *PlaintextEntry
	continuation      []ContinuationFailure
	final             *Final
	learned           []uint64 // serials of the NegativeEvidence already used (single use)
}

// recorderIDs numbers recorders, so a verified locator names the recorder
// whose dispatch it was verified against.
var recorderIDs atomic.Uint64

// NewRecorder returns an empty recorder.
func NewRecorder() *Recorder { return &Recorder{id: recorderIDs.Add(1)} }

// identLocked returns the recorder's identity (a recorder not built by
// NewRecorder gets one on first use).
func (r *Recorder) identLocked() uint64 {
	if r.id == 0 {
		r.id = recorderIDs.Add(1)
	}
	return r.id
}

// dispatchFacts reports whether seq is a dispatch this recorder numbered,
// with the recorder's identity, the account and credential the dispatch
// started with and whether body is the very slice it started with. A
// dispatch dropped by the entry limit keeps its number but none of the rest.
func (r *Recorder) dispatchFacts(seq int, body []byte) (sentFacts, bool) {
	if r == nil {
		return sentFacts{}, false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if seq <= 0 || seq > r.nextSeq {
		return sentFacts{}, false
	}
	f := sentFacts{rec: r.identLocked()}
	if d := r.dispatchLocked(seq); d != nil {
		f.account, f.credential = d.AccountID, d.credential
		f.sameBody = d.body.matches(body)
	}
	return f, true
}

// bodyIdentity is the identity of the byte slice a dispatch started with:
// its array and its length. It is not a reference, so it keeps nothing
// alive, and it costs nothing to record; a body is verified as the dispatch's
// only when the caller passes that same slice back (and has not modified it
// in place, which the caller must not do after sending).
type bodyIdentity struct {
	ptr uintptr
	n   int
}

func identify(b []byte) bodyIdentity {
	if len(b) == 0 {
		return bodyIdentity{}
	}
	return bodyIdentity{ptr: uintptr(unsafe.Pointer(unsafe.SliceData(b))), n: len(b)}
}

func (id bodyIdentity) matches(b []byte) bool { return id.n > 0 && id == identify(b) }

// writesAfterSeal counts writes to sealed recorders, process-wide.
var writesAfterSeal atomic.Uint64

// WritesAfterSeal returns how many writes reached a recorder after it was
// sealed (exported) and were dropped, process-wide since start.
func WritesAfterSeal() uint64 { return writesAfterSeal.Load() }

// open takes the lock for a write; it is false (and holds no lock) on a nil
// recorder and on a sealed one, where the write is dropped and counted.
func (r *Recorder) open() bool {
	if r == nil {
		return false
	}
	r.mu.Lock()
	if r.sealed {
		r.mu.Unlock()
		writesAfterSeal.Add(1)
		return false
	}
	return true
}

// Seal makes the record final: every later write (a late billing or
// callback write included) is dropped and counted in WritesAfterSeal, so a
// record exported once never changes. Reading (Snapshot, JSON, Empty) still
// works. Sealing applies the export's caps and checks first, in the same
// critical section (see Export), so a sealed record never says more than
// its evidence. The turn's export seals its recorder.
func (r *Recorder) Seal() {
	if r == nil {
		return
	}
	r.mu.Lock()
	r.finalizeLocked()
	r.mu.Unlock()
}

// Sealed reports whether the record was sealed.
func (r *Recorder) Sealed() bool {
	if r == nil {
		return false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.sealed
}

// Binding is what a context carries for opaque-state observation: the
// recorder and the tenant-scoped digester of one logical turn. The gateway's
// per-turn state (resilience.OpaqueTurn) implements it. A binding is pinned
// to a context and never changes, so a context handed to billing or a queued
// task keeps the turn it was created for even after the connection starts
// another turn.
type Binding interface {
	OpaqueRecorder() *Recorder
	OpaqueDigester() TenantDigester
}

type bindingKey struct{}

// boundRecorder is the Binding of NewContext: a recorder and no tenant.
type boundRecorder struct{ r *Recorder }

func (b boundRecorder) OpaqueRecorder() *Recorder      { return b.r }
func (b boundRecorder) OpaqueDigester() TenantDigester { return TenantDigester{} }

// noBinding masks an outer binding (WithBinding with nil).
type noBinding struct{}

func (noBinding) OpaqueRecorder() *Recorder      { return nil }
func (noBinding) OpaqueDigester() TenantDigester { return TenantDigester{} }

// NewContext pins r to ctx without a tenant digester. A nil r leaves ctx
// unchanged. Gateway code pins a whole turn instead
// (resilience.WithOpaqueTurn); NewContext is for callers without one, such
// as tests.
func NewContext(ctx context.Context, r *Recorder) context.Context {
	if r == nil {
		return ctx
	}
	return context.WithValue(ctx, bindingKey{}, Binding(boundRecorder{r}))
}

// WithBinding pins b to ctx; the innermost binding wins. A nil b masks any
// outer binding: FromContext then returns nil and DigesterFromContext an
// unusable digester.
func WithBinding(ctx context.Context, b Binding) context.Context {
	if b == nil {
		b = noBinding{}
	}
	return context.WithValue(ctx, bindingKey{}, b)
}

// BindingFromContext returns the binding pinned to ctx, or nil (also when it
// was masked).
func BindingFromContext(ctx context.Context) Binding {
	if ctx == nil {
		return nil
	}
	b, _ := ctx.Value(bindingKey{}).(Binding)
	if _, masked := b.(noBinding); masked {
		return nil
	}
	return b
}

// FromContext returns the recorder pinned to ctx, or nil (every method of a
// nil *Recorder is a no-op, so callers never check).
func FromContext(ctx context.Context) *Recorder {
	if b := BindingFromContext(ctx); b != nil {
		return b.OpaqueRecorder()
	}
	return nil
}

// DigesterFromContext returns the tenant digester pinned to ctx; it is
// unusable when no trusted tenant is bound (projections then keep fixed
// reasons and lengths only).
func DigesterFromContext(ctx context.Context) TenantDigester {
	if b := BindingFromContext(ctx); b != nil {
		return b.OpaqueDigester()
	}
	return TenantDigester{}
}

// RecordCensus stores the inbound inventory; a later call replaces it.
func (r *Recorder) RecordCensus(c Census) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !c.State.IsZero() && !censusStates.valid(c.State) {
		r.noteInvalid()
		c.State = CensusUnknown
	}
	if c.State == CensusUnknown {
		c.Items, c.Protected = CategoryCounts{}, ProtectedCounts{}
	}
	r.census = &c
	r.noteSaturation(c.Items.Saturated() || c.Protected.Saturated())
}

// RecordSessionSource stores where the session key came from.
func (r *Recorder) RecordSessionSource(s SessionSource) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !sessionSources.valid(s) {
		r.noteInvalid()
		return
	}
	r.session = s
}

// ReplaceAssignments writes the turn's whole assignment set: the buckets of
// its frozen view, one per experiment. It is written once, when the turn's
// encrypted_state view is frozen (resilience.OpaqueTurn does this; no other
// code writes assignments), and replaces the set wholesale, so an empty set
// takes effect too and a bucket of an earlier, temporary resolution cannot
// remain. A later call is refused and counted as invalid. An entry without a
// declared experiment or bucket, with RuleVersion <= 0 or repeating an
// experiment is refused and counted as invalid; entries beyond
// MaxAssignments are dropped. Behavior is derived from the experiment.
func (r *Recorder) ReplaceAssignments(as []Assignment) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if r.assigned {
		r.noteInvalid()
		return
	}
	r.assigned = true
	if len(as) > MaxAssignments {
		r.drop(len(as) - MaxAssignments)
		as = as[:MaxAssignments]
	}
	out := make([]Assignment, 0, len(as))
	for _, a := range as {
		dup := false
		for _, prev := range out {
			dup = dup || prev.Experiment == a.Experiment
		}
		if dup || !experiments.valid(a.Experiment) || !buckets.valid(a.Bucket) || a.RuleVersion <= 0 {
			r.noteInvalid()
			continue
		}
		a.Behavior = a.Experiment.Behavior()
		out = append(out, a)
	}
	r.assignments = out
}

// Attempt holds what is noted about one dispatch body while it is prepared:
// its pre-send steps and lossy conversions. Each body has its own Attempt, so
// two attempts prepared concurrently on one recorder never exchange steps.
// Begin records the dispatch with them; NotSent counts a selection that did
// not send and discards them. After either, the attempt is closed and later
// notes are counted as invalid. A nil *Attempt (from a nil recorder) is a
// no-op.
type Attempt struct {
	r *Recorder

	mu     sync.Mutex
	pre    PreCounts
	conv   [MaxConvPerDispatch]Conversion
	n      int
	closed bool
}

// live reports whether a belongs to a recorder (NewAttempt); a nil or
// zero-value Attempt is a no-op.
func (a *Attempt) live() bool { return a != nil && a.r != nil }

// NewAttempt starts noting the next dispatch body (nil on a nil recorder).
func (r *Recorder) NewAttempt() *Attempt {
	if r == nil {
		return nil
	}
	return &Attempt{r: r}
}

// NotePre counts a pre-send step on this body (n > 0).
func (a *Attempt) NotePre(step PreStep, n int) {
	if !a.live() {
		return
	}
	a.mu.Lock()
	ok := !a.closed && preSteps.valid(step) && n > 0
	if ok {
		a.pre.Add(step, n)
	}
	saturated := a.pre.Saturated()
	a.mu.Unlock()
	if !ok {
		a.r.invalidInput()
		return
	}
	if saturated {
		a.r.markTruncated()
	}
}

// NoteConversion records a lossy protocol conversion on this body. At most
// MaxConvPerDispatch are kept; a further one is dropped at once and the
// record marked truncated.
func (a *Attempt) NoteConversion(c Conversion) {
	if !a.live() {
		return
	}
	a.mu.Lock()
	switch {
	case a.closed || c.IsZero():
		a.mu.Unlock()
		a.r.invalidInput()
	case a.n >= MaxConvPerDispatch:
		a.mu.Unlock()
		a.r.dropEntries(1)
	default:
		a.conv[a.n] = c
		a.n++
		a.mu.Unlock()
	}
}

// close returns the noted steps and conversions and closes the attempt.
func (a *Attempt) close() (PreCounts, []Conversion, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.closed {
		return PreCounts{}, nil, false
	}
	a.closed = true
	return a.pre, append([]Conversion(nil), a.conv[:a.n]...), true
}

// Begin records the dispatch of this body: d with this attempt's steps and
// conversions added. It returns the sequence number (0 when the attempt was
// already closed or the recorder is nil).
func (a *Attempt) Begin(d DispatchStart) int {
	if !a.live() {
		return 0
	}
	pre, conv, ok := a.close()
	if !ok {
		a.r.invalidInput()
		return 0
	}
	return a.r.beginDispatch(d, pre, conv)
}

// NotSent counts a selection that did not send this body (admission
// failure, cancellation, pending recovery lease) and discards its notes.
func (a *Attempt) NotSent() {
	if !a.live() {
		return
	}
	if _, _, ok := a.close(); !ok {
		a.r.invalidInput()
		return
	}
	a.r.RecordNotSent()
}

// RecordNotSent counts a selection that did not send. Notes of the body
// belong to its Attempt; Attempt.NotSent discards them and counts.
func (r *Recorder) RecordNotSent() {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	r.notSent = r.add(r.notSent, 1)
}

// BeginDispatch records an actual dispatch and returns its sequence number
// (1, 2, ...; 0 on a nil recorder). Only actual sends are numbered. The
// caller passes the body's steps and conversions in d (or prepares the body
// with an Attempt and calls Attempt.Begin).
func (r *Recorder) BeginDispatch(d DispatchStart) int {
	if r == nil {
		return 0
	}
	return r.beginDispatch(d, PreCounts{}, nil)
}

func (r *Recorder) beginDispatch(d DispatchStart, pre PreCounts, conv []Conversion) int {
	if !r.open() {
		return 0
	}
	defer r.mu.Unlock()
	r.nextSeq++
	seq := r.nextSeq
	if len(r.dispatch) >= MaxDispatches {
		r.drop(1)
		return seq
	}
	pre.Merge(d.Pre)
	sent := d.Sent
	if sent.IsZero() {
		sent = SentYes
	} else if !sentStates.valid(sent) {
		r.noteInvalid()
		sent = SentUncertain
	}
	outState := d.OutState
	if !outState.IsZero() && !censusStates.valid(outState) {
		r.noteInvalid()
		outState = CensusUnknown
	}
	out := d.Out
	if outState == CensusUnknown {
		out = CategoryCounts{}
	}
	// Capacity hint without adding the two lengths: one batch is usually
	// empty, and anything else is capped at MaxConvPerDispatch anyway.
	convCap := MaxConvPerDispatch
	if len(conv) == 0 && len(d.Conv) < MaxConvPerDispatch {
		convCap = len(d.Conv)
	} else if len(d.Conv) == 0 && len(conv) < MaxConvPerDispatch {
		convCap = len(conv)
	}
	rec := Dispatch{
		Seq:           seq,
		AccountID:     max(d.AccountID, 0),
		CV8:           d.Credential.d.ShortForm(),
		Sent:          sent,
		Receipts:      1,
		ReceiptsExact: true,
		Out:           out,
		OutState:      outState,
		Pre:           pre,
		Applied:       []ActionID{},
		Conv:          make([]Conversion, 0, convCap),
		credential:    d.Credential,
		body:          identify(d.Body),
	}
	r.noteSaturation(out.Saturated() || pre.Saturated())
	// Batches are trimmed before anything is copied: only the first
	// MaxConvPerDispatch conversions and MaxAppliedPerDispatch action IDs are
	// read; the rest are counted as dropped without being visited.
	r.appendConv(&rec, conv)
	r.appendConv(&rec, d.Conv)
	applied := d.Applied
	if len(applied) > MaxAppliedPerDispatch {
		r.drop(len(applied) - MaxAppliedPerDispatch)
		applied = applied[:MaxAppliedPerDispatch]
	}
	for _, id := range applied {
		a := r.actionLocked(id)
		if a == nil {
			r.noteInvalid()
			continue
		}
		rec.Applied = append(rec.Applied, id)
		if a.AppliedSeq == 0 {
			a.AppliedSeq = SeqRef(seq)
		}
	}
	r.dispatch = append(r.dispatch, rec)
	return seq
}

func (r *Recorder) appendConv(rec *Dispatch, conv []Conversion) {
	room := MaxConvPerDispatch - len(rec.Conv)
	if len(conv) > room {
		r.drop(len(conv) - room)
		conv = conv[:room]
	}
	for _, c := range conv {
		if c.IsZero() {
			r.noteInvalid()
			continue
		}
		rec.Conv = append(rec.Conv, c)
	}
}

// AddReceipts adds upstream receipts observed within the same dispatch
// (transport-level resends inside one RoundTrip). n <= 0 is ignored (not
// counted as invalid). A count capped at MaxCount is no longer exact, so
// receipts_exact turns false as well as the record being truncated.
func (r *Recorder) AddReceipts(seq, n int) {
	if n <= 0 || !r.open() {
		return
	}
	defer r.mu.Unlock()
	if d := r.dispatchLocked(seq); d != nil {
		if d.Receipts >= MaxCount || n > MaxCount-d.Receipts {
			d.ReceiptsExact = false
		}
		d.Receipts = r.add(d.Receipts, n)
	}
}

// FinishDispatch stores how dispatch seq ended. Zero fields keep the
// current value; a later call can refine an earlier one.
func (r *Recorder) FinishDispatch(seq int, res DispatchResult) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if seq <= 0 || seq > r.nextSeq {
		r.noteInvalid()
		return
	}
	d := r.dispatchLocked(seq)
	if d == nil {
		return // dropped by the limit
	}
	if !res.Sent.IsZero() {
		if sentStates.valid(res.Sent) {
			d.Sent = res.Sent
		} else {
			r.noteInvalid()
		}
	}
	if res.Receipts > 0 {
		if res.Receipts > MaxCount {
			d.ReceiptsExact = false // capped: no longer the observed count
		}
		d.Receipts = r.capped(res.Receipts)
	}
	if res.ReceiptsInexact {
		d.ReceiptsExact = false
	}
	if res.VendorDropped != nil {
		v := *res.VendorDropped
		d.VendorDropped = &v
		r.noteSaturation(v.Saturated())
	}
	if res.HTTPStatus != 0 {
		d.HTTPStatus = r.status(res.HTTPStatus)
	}
	if !res.StreamStatus.IsZero() {
		d.StreamStatus = res.StreamStatus
	}
	if !res.Outcome.IsZero() {
		d.Outcome = res.Outcome
	}
	if !res.Delivery.IsZero() {
		d.Delivery = res.Delivery
	}
	if !res.UpstreamRequestID.IsZero() {
		d.UpstreamRequestID = res.UpstreamRequestID.d
	}
}

// RecordRejection records a classified rejection. Kind is required; Seq must
// be a dispatch of this record (or 0). A rejection of a kind other than none
// is latched before the entry limit applies, so Final.Rejected stays true
// even when the entry itself is dropped. A verified Locator must have been
// verified against this recorder's dispatch Seq for the rejection's Family;
// any other Locator (another turn's, another dispatch's, another family's)
// is dropped and counted as invalid, and the rejection is kept without it.
func (r *Recorder) RecordRejection(rej Rejection) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !kinds.valid(rej.Kind) {
		r.noteInvalid()
		return
	}
	if rej.Kind != KindNone {
		r.rejected = true
	}
	rej.Seq = r.seqRef(rej.Seq)
	if !rej.Locator.IsZero() && !r.ownsLocatorLocked(rej.Locator, rej.Seq, rej.Family) {
		r.noteInvalid()
		rej.Locator = Locator{}
	}
	rej.HTTPStatus = r.status(rej.HTTPStatus)
	if rej.RetryAfterSeconds < 0 || rej.RetryAfterSeconds > maxRetryAfterSeconds {
		r.noteInvalid()
		rej.RetryAfterSeconds = 0
	}
	if len(r.rejections) >= MaxRejections {
		r.drop(1)
		return
	}
	r.rejections = append(r.rejections, rej)
}

// ownsLocatorLocked reports whether l may be recorded on a rejection of seq
// and family: a verified locator must come from this recorder's dispatch seq
// and the same family; an unbound one may only say "not located".
func (r *Recorder) ownsLocatorLocked(l Locator, seq SeqRef, family Family) bool {
	if l.rec == 0 {
		return l.source == LocatorNone && l.position.IsZero() && l.n == 0 && l.item.IsZero()
	}
	return l.rec == r.identLocked() && SeqRef(l.seq) == seq && seq > 0 && l.family == family
}

// RecordAction records an action and returns its ID (0 when refused or on a
// nil recorder). Lossy is derived from the code; a reason or notice carrier
// the code does not accept is dropped and counted as invalid. Pass the ID in
// DispatchStart.Applied of the dispatch that carries the edit. An action
// recorded here never says learned; an action that wrote negative evidence
// is recorded with RecordLearnedAction.
func (r *Recorder) RecordAction(a Action) ActionID {
	if !r.open() {
		return 0
	}
	defer r.mu.Unlock()
	return r.recordActionLocked(a, false)
}

// LearnedAction is an item repair backed by NegativeEvidence
// (Recorder.RecordLearnedAction). It has no protected-slot field: whether
// the item is replaceable is decided from the evidence and the turn's
// census, never reported by the caller. The family is the evidence's.
type LearnedAction struct {
	TriggerSeq  SeqRef      // the dispatch that received the rejection (ev.Seq())
	Code        ActionCode  // reasoning_omit, compaction_omit or m3_marker, matching the evidence's family
	Scope       ActionScope // ScopeItem: the repair covers the named item only
	Count       int         // 1
	RuleVersion int
}

// learnedCode reports whether code is the item repair a learned family
// takes.
func learnedCode(code ActionCode, f Family) bool {
	switch code {
	case ActionReasoningOmit:
		return f == FamilyReasoning || f == FamilyGrokReasoning
	case ActionCompactionOmit:
		return f == FamilyCompaction
	case ActionM3Marker:
		return f == FamilyAgentMessage || f == FamilyFunctionOutput
	}
	return false
}

// RecordLearnedAction records an item repair that may write negative
// evidence. The record says learned=true, and the evidence is used up, only
// when every part of the write permit holds:
//
//   - ev is NegativeEvidence verified against this recorder's dispatch
//     a.TriggerSeq, not used before (each evidence backs one learned action;
//     a copy is the same evidence);
//   - a rejection with ev's locator was recorded for that dispatch
//     (RecordRejection with ev.Locator());
//   - the turn recorded a complete census (not partial or unknown), and the
//     item is replaceable given the census's protected slots (Replaceable);
//   - a.Code is the item repair of ev's family, a.Scope is ScopeItem and
//     a.Count is 1.
//
// Otherwise the action is still recorded, without learned, and the claim is
// counted as invalid. Learned reports the outcome for the returned ID; a
// negative-evidence store writes only when it is true.
func (r *Recorder) RecordLearnedAction(a LearnedAction, ev NegativeEvidence) ActionID {
	if !r.open() {
		return 0
	}
	defer r.mu.Unlock()
	act := Action{TriggerSeq: a.TriggerSeq, Code: a.Code, Scope: a.Scope, Count: a.Count, RuleVersion: a.RuleVersion}
	learned := r.permitLocked(a, ev)
	if !ev.IsZero() && ev.loc.rec == r.identLocked() {
		act.Family = ev.loc.family
	}
	if learned {
		r.learned = append(r.learned, ev.serial)
	} else if actionCodes.valid(a.Code) {
		r.noteInvalid()
	}
	id := r.recordActionLocked(act, learned)
	if id == 0 && learned {
		r.learned = r.learned[:len(r.learned)-1] // dropped by the limit: nothing was learned
		return 0
	}
	return id
}

// permitLocked checks the write permit of RecordLearnedAction.
func (r *Recorder) permitLocked(a LearnedAction, ev NegativeEvidence) bool {
	if ev.IsZero() || ev.loc.rec != r.identLocked() || a.TriggerSeq <= 0 || a.TriggerSeq != SeqRef(ev.loc.seq) ||
		int(a.TriggerSeq) > r.nextSeq {
		return false
	}
	if !learnedCode(a.Code, ev.loc.family) || a.Scope != ScopeItem || a.Count != 1 {
		return false
	}
	// A census cut short (partial: its counts are lower bounds) or not taken
	// (unknown) does not say which slots are protected.
	if r.census == nil || !r.census.State.IsZero() || !Replaceable(ev, r.census.Protected) || len(r.learned) >= MaxActions {
		return false
	}
	for _, used := range r.learned {
		if used == ev.serial {
			return false
		}
	}
	for _, rej := range r.rejections {
		if rej.Seq == a.TriggerSeq && rej.Family == ev.loc.family && rej.Locator == ev.loc {
			return true
		}
	}
	return false
}

// Learned reports whether the action with id was recorded learned=true
// (RecordLearnedAction granted the write permit).
func (r *Recorder) Learned(id ActionID) bool {
	if r == nil {
		return false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	a := r.actionLocked(id)
	return a != nil && a.learned
}

func (r *Recorder) recordActionLocked(a Action, learned bool) ActionID {
	if !actionCodes.valid(a.Code) {
		r.noteInvalid()
		return 0
	}
	a.ID = 0
	a.learned = learned
	a.TriggerSeq = r.seqRef(a.TriggerSeq)
	a.AppliedSeq = r.seqRef(a.AppliedSeq)
	a.Lossy = a.Code.Lossy()
	if a.Count < 0 {
		r.noteInvalid()
		a.Count = 0
	}
	a.Count = r.capped(a.Count)
	if !a.Code.AllowsReason(a.Reason) {
		r.noteInvalid()
		a.Reason = ActionReason{}
	}
	if !a.Carrier.IsZero() && a.Code != ActionCompactionNotice {
		r.noteInvalid()
		a.Carrier = NoticeCarrier{}
	}
	if a.GrantVersion < 0 {
		r.noteInvalid()
		a.GrantVersion = 0
	}
	if a.RuleVersion < 0 {
		r.noteInvalid()
		a.RuleVersion = 0
	}
	if len(r.actions) >= MaxActions {
		r.drop(1)
		return 0
	}
	r.nextAction++
	a.ID = ActionID(r.nextAction)
	r.actions = append(r.actions, a)
	return a.ID
}

// RecordShadow records what a shadow policy would have done.
func (r *Recorder) RecordShadow(s Shadow) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	r.recordShadowLocked(s)
}

func (r *Recorder) recordShadowLocked(s Shadow) {
	if !shadowPolicies.valid(s.Policy) || !woulds.valid(s.Would) {
		r.noteInvalid()
		return
	}
	if s.RuleVersion < 0 {
		r.noteInvalid()
		s.RuleVersion = 0
	}
	s.Seq = r.seqRef(s.Seq)
	if len(r.shadow) >= MaxShadows {
		r.drop(1)
		return
	}
	r.shadow = append(r.shadow, s)
}

// AddOutputItems counts opaque items in the delivered output.
func (r *Recorder) AddOutputItems(c Category, n int) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !categories.valid(c) || n <= 0 {
		r.noteInvalid()
		return
	}
	r.out.OpaqueItems.Add(c, n)
	r.noteSaturation(r.out.OpaqueItems.Saturated())
}

// AddMergeRestored counts opaque fields restored from output_item.done
// while merging a streamed response.
func (r *Recorder) AddMergeRestored(n int) {
	if n <= 0 || !r.open() {
		return
	}
	defer r.mu.Unlock()
	r.out.MergeRestored = r.add(r.out.MergeRestored, n)
}

// AddMergeIdentityConflict counts merges skipped because item identity could
// not be proven.
func (r *Recorder) AddMergeIdentityConflict(n int) {
	if n <= 0 || !r.open() {
		return
	}
	defer r.mu.Unlock()
	r.out.MergeIdentityConflict = r.add(r.out.MergeIdentityConflict, n)
}

// RecordPlaceholder counts gateway placeholders written into dispatch bodies.
func (r *Recorder) RecordPlaceholder(kind PlaceholderKind, n int) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !placeholderKinds.valid(kind) || n <= 0 {
		r.noteInvalid()
		return
	}
	r.placeholders.Add(kind, n)
	r.noteSaturation(r.placeholders.Saturated())
}

// RecordMarkers stores the marker scan; a later call replaces it.
func (r *Recorder) RecordMarkers(m Markers) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if m.InHistory < 0 || m.FirstOutput < 0 || m.UserQuoted < 0 || m.Indeterminate < 0 {
		r.noteInvalid()
		return
	}
	m.InHistory, m.FirstOutput, m.UserQuoted = r.capped(m.InHistory), r.capped(m.FirstOutput), r.capped(m.UserQuoted)
	m.Indeterminate = r.capped(m.Indeterminate)
	r.markers = &m
}

// The admission counter and pending count share an atomic word with the
// export flag, so export cannot miss an admission racing with it.
const (
	classifierPendingUnit = 1 << 8
	classifierClosed      = 1 << 63
)

type classifierCompleteness struct {
	pending bool
	dropped uint64
}

// BeginClassifierObservation reserves one of the turn's observation slots.
func (r *Recorder) BeginClassifierObservation() bool {
	if r == nil {
		return false
	}
	for {
		state := r.classifierState.Load()
		if state&classifierClosed != 0 || state%classifierPendingUnit >= MaxClassifyMatches+MaxClassifyDiffs {
			return false
		}
		if r.classifierState.CompareAndSwap(state, state+classifierPendingUnit+1) {
			return true
		}
	}
}

func (r *Recorder) FinishClassifierObservation() {
	if r != nil {
		r.classifierState.Add(^uint64(classifierPendingUnit - 1))
	}
}

// ClassifierObservationsPending reports whether there is in-flight work.
func (r *Recorder) ClassifierObservationsPending() bool {
	return r != nil && classifierHasPending(r.classifierState.Load())
}

func classifierHasPending(state uint64) bool {
	return (state &^ classifierClosed) >= classifierPendingUnit
}

func (r *Recorder) DropClassifierObservation() {
	if r != nil {
		r.classifierDropped.Add(1)
	}
}

// CloseClassifierObservations freezes the comparison data and completeness
// at export. It never waits for a queued observation.
func (r *Recorder) CloseClassifierObservations() {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.closeClassifierObservationsLocked()
}

func (r *Recorder) closeClassifierObservationsLocked() {
	if !r.classifierFrozen {
		state := r.classifierState.Or(classifierClosed)
		r.classifierFrozen = true
		r.classifierExport = classifierCompleteness{
			pending: classifierHasPending(state),
			dropped: r.classifierDropped.Load(),
		}
	}
}

func (r *Recorder) classifierCompletenessLocked() classifierCompleteness {
	if r.classifierFrozen {
		return r.classifierExport
	}
	return classifierCompleteness{
		pending: r.ClassifierObservationsPending(),
		dropped: r.classifierDropped.Load(),
	}
}

// RecordClassifyDiff records a legacy-versus-unified classifier difference.
func (r *Recorder) RecordClassifyDiff(d ClassifyDiff) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !r.classifierFrozen {
		r.recordClassifierComparison(d, &r.diffs, MaxClassifyDiffs)
	}
}

// RecordClassifierObservation stores a comparison and its optional unknown
// projection together. A false return means the turn was already exported.
func (r *Recorder) RecordClassifierObservation(d ClassifyDiff, unknown *UnknownRejection) bool {
	if !r.open() {
		return false
	}
	defer r.mu.Unlock()
	if r.classifierFrozen {
		return false
	}
	if d.Takeover == d.LegacyTakeover {
		r.recordClassifierComparison(d, &r.matches, MaxClassifyMatches)
	} else {
		r.recordClassifierComparison(d, &r.diffs, MaxClassifyDiffs)
	}
	if unknown != nil {
		r.recordUnknownRejection(*unknown)
	}
	return true
}

func (r *Recorder) recordClassifierComparison(d ClassifyDiff, entries *[]ClassifyDiff, limit int) {
	if d.LegacyVersion < 0 || d.PolicyVersion < 0 || d.RetryAfterSeconds < 0 || d.RetryAfterSeconds > maxRetryAfterSeconds ||
		(!d.Platform.IsZero() && !platforms.valid(d.Platform)) || (!d.Carrier.IsZero() && !carriers.valid(d.Carrier)) ||
		(!d.Kind.IsZero() && !kinds.valid(d.Kind)) || (!d.Family.IsZero() && !families.valid(d.Family)) ||
		(!d.Form.IsZero() && !forms.valid(d.Form)) || (!d.ClientRetry.IsZero() && !clientRetries.valid(d.ClientRetry)) {
		r.noteInvalid()
		return
	}
	d.Seq = r.seqRef(d.Seq)
	if len(*entries) >= limit {
		r.drop(1)
		return
	}
	*entries = append(*entries, d)
}

func (r *Recorder) recordUnknownRejection(u UnknownRejection) {
	u.Seq = r.seqRef(u.Seq)
	u.HTTPStatus = r.status(u.HTTPStatus)
	if u.Keywords.IsZero() || u.MessageLen < 0 || u.CodeLength < 0 ||
		(!u.Platform.IsZero() && !platforms.valid(u.Platform)) || (!u.Carrier.IsZero() && !carriers.valid(u.Carrier)) ||
		(!u.StreamStatus.IsZero() && !streamStatuses.valid(u.StreamStatus)) || (!u.Code.IsZero() && !errorCodes.valid(u.Code)) {
		r.noteInvalid()
		return
	}
	if len(r.unknownRejections) >= MaxUnknownRejections {
		r.drop(1)
		return
	}
	r.unknownRejections = append(r.unknownRejections, u)
}

// RecordLateSignature records a signature rejection seen by the signature
// recovery path. Stage is required. ElapsedMS is clamped to one hour.
func (r *Recorder) RecordLateSignature(l LateSignature) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !lateStages.valid(l.Stage) || l.ElapsedMS < 0 {
		r.noteInvalid()
		return
	}
	l.Seq = r.seqRef(l.Seq)
	l.ElapsedMS = min(l.ElapsedMS, maxElapsedMS)
	if len(r.late) >= MaxLateSignatures {
		r.drop(1)
		return
	}
	r.late = append(r.late, l)
}

// AdvanceLateSignature moves the latest late-signature entry of seq to stage
// (eligible -> prepared -> sent -> delivered or canceled).
func (r *Recorder) AdvanceLateSignature(seq SeqRef, stage LateStage) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !lateStages.valid(stage) {
		r.noteInvalid()
		return
	}
	for i := len(r.late) - 1; i >= 0; i-- {
		if r.late[i].Seq == seq {
			r.late[i].Stage = stage
			return
		}
	}
	r.noteInvalid()
}

// RecordOriginClue records the origin evidence of a rejected irreplaceable
// item. Proof is required.
func (r *Recorder) RecordOriginClue(c OriginClue) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !originProofs.valid(c.Proof) || c.OriginAccountID < 0 || c.CandidateAccountID < 0 {
		r.noteInvalid()
		return
	}
	c.Seq = r.seqRef(c.Seq)
	if len(r.clues) >= MaxOriginClues {
		r.drop(1)
		return
	}
	r.clues = append(r.clues, c)
}

// RecordPlaintextEntry stores the collaboration plaintext coverage of the
// entry request; a later call replaces it.
func (r *Recorder) RecordPlaintextEntry(p PlaintextEntry) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !plaintextClasses.valid(p.Class) || (p.Applied && !p.Skip.IsZero()) {
		r.noteInvalid()
		return
	}
	r.plaintext = &p
}

// RecordContinuationFailure records why a continuation was unavailable.
func (r *Recorder) RecordContinuationFailure(f ContinuationFailure) {
	if !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !continuationFailures.valid(f) {
		r.noteInvalid()
		return
	}
	if len(r.continuation) >= MaxContinuationFailures {
		r.drop(1)
		return
	}
	r.continuation = append(r.continuation, f)
}

// RecordFinal stores the terminal outcome. Only the first call counts (a
// turn has at most one terminal); it reports whether this call did.
// Rejected is set by the recorder from the rejection latch.
func (r *Recorder) RecordFinal(f Final) bool {
	if !r.open() {
		return false
	}
	defer r.mu.Unlock()
	if !finalOutcomes.valid(f.Outcome) {
		r.noteInvalid()
		return false
	}
	if r.final != nil {
		return false
	}
	f.HTTPStatus = r.status(f.HTTPStatus)
	if f.Behavior.IsZero() {
		f.Behavior = f.Action.Behavior()
	}
	if f.RuleVersion < 0 {
		r.noteInvalid()
		f.RuleVersion = 0
	}
	f.Rejected = false
	r.final = &f
	return true
}

// MarkSampled marks the record as sampled.
func (r *Recorder) MarkSampled() {
	if !r.open() {
		return
	}
	r.sampled = true
	r.mu.Unlock()
}

// MarkUnknown marks the record as of unknown completeness (for example a
// path that could not observe every dispatch).
func (r *Recorder) MarkUnknown() {
	if !r.open() {
		return
	}
	r.unknown = true
	r.mu.Unlock()
}

// Snapshot returns a deep copy of the record. A nil recorder returns the
// zero Snapshot.
func (r *Recorder) Snapshot() Snapshot {
	if r == nil {
		return Snapshot{}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.snapshotLocked()
}

func (r *Recorder) snapshotLocked() Snapshot {
	s := Snapshot{
		V:             SchemaVersion,
		Record:        RecordComplete,
		SessionSource: r.session,
		Platform:      r.platform,
		NotSent:       r.notSent,
		Dispatch:      make([]Dispatch, len(r.dispatch)),
		Rejections:    append([]Rejection{}, r.rejections...),
		Actions:       append([]Action{}, r.actions...),
		Shadow:        append([]Shadow{}, r.shadow...),
		Out:           r.out,
		Placeholders:  r.placeholders,
		Dropped:       r.dropped,
		Invalid:       r.invalid,
	}
	coverage := r.classifierCompletenessLocked()
	switch {
	case coverage.pending:
		s.Record = RecordUnknown
	case r.truncated || coverage.dropped > 0:
		s.Record = RecordTruncated
	case r.unknown:
		s.Record = RecordUnknown
	case r.sampled:
		s.Record = RecordSampled
	}
	if r.census != nil {
		c := *r.census
		s.In = &c
		s.InState = c.State
	}
	if !r.chain.Session.IsZero() || !r.chain.Body.IsZero() {
		c := r.chain
		c.Trusted = r.session.Trusted() && !c.Session.IsZero()
		s.Chain = &c
	}
	if len(r.assignments) > 0 {
		s.Assignments = append([]Assignment(nil), r.assignments...)
	}
	for i, d := range r.dispatch {
		d.Applied = append([]ActionID{}, d.Applied...)
		d.Conv = append([]Conversion{}, d.Conv...)
		if d.VendorDropped != nil {
			v := *d.VendorDropped
			d.VendorDropped = &v
		}
		s.Dispatch[i] = d
	}
	if r.markers != nil {
		m := *r.markers
		s.Markers = &m
	}
	if len(r.diffs) > 0 {
		s.ClassifyDiffs = append([]ClassifyDiff(nil), r.diffs...)
	}
	if len(r.matches) > 0 {
		s.ClassifyMatches = append([]ClassifyDiff(nil), r.matches...)
	}
	if len(r.unknownRejections) > 0 {
		s.UnknownRejections = append([]UnknownRejection(nil), r.unknownRejections...)
	}
	if len(r.late) > 0 {
		s.LateSignatures = append([]LateSignature(nil), r.late...)
	}
	if len(r.clues) > 0 {
		s.OriginClues = append([]OriginClue(nil), r.clues...)
	}
	if r.plaintext != nil {
		p := *r.plaintext
		s.Plaintext = &p
	}
	if len(r.continuation) > 0 {
		s.Continuation = append([]ContinuationFailure(nil), r.continuation...)
	}
	if r.final != nil {
		f := *r.final
		f.Rejected = r.rejected
		s.Final = &f
	}
	s.Dropped += int(min(uint64(MaxCount-s.Dropped), coverage.dropped))
	return s
}

// JSON exports the record. A nil recorder exports nothing (nil, nil).
func (r *Recorder) JSON() ([]byte, error) {
	if r == nil {
		return nil, nil
	}
	return json.Marshal(r.Snapshot())
}

// Empty reports whether there is nothing to export. A record that holds
// only integrity information (sampled, unknown, truncated, dropped or
// invalid entries) is not empty: exporting it is how the loss is seen.
func (r *Recorder) Empty() bool {
	if r == nil {
		return true
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.emptyLocked()
}

func (r *Recorder) emptyLocked() bool {
	coverage := r.classifierCompletenessLocked()
	return r.census == nil && r.nextSeq == 0 && r.notSent == 0 && len(r.rejections) == 0 &&
		len(r.actions) == 0 && len(r.shadow) == 0 && r.out == (Output{}) && r.markers == nil &&
		r.placeholders.IsZero() && len(r.diffs) == 0 && len(r.matches) == 0 && len(r.unknownRejections) == 0 && len(r.late) == 0 && len(r.clues) == 0 &&
		r.plaintext == nil && len(r.continuation) == 0 && r.final == nil && r.session.IsZero() &&
		len(r.assignments) == 0 && !r.rejected && !r.sampled && !r.unknown && !r.truncated &&
		r.dropped == 0 && r.invalid == 0 && r.platform.IsZero() && r.chain == (Chain{}) && coverage.dropped == 0 && !coverage.pending
}

// add returns n + delta saturated at MaxCount (delta > 0), marking the record
// truncated when it saturates. It never overflows.
func (r *Recorder) add(n, delta int) int {
	if delta <= 0 {
		return n
	}
	if n >= MaxCount || delta > MaxCount-n {
		r.truncated = true
		return MaxCount
	}
	return n + delta
}

func (r *Recorder) drop(n int) {
	r.dropped = r.add(r.dropped, n)
	r.truncated = true
}

func (r *Recorder) noteInvalid() { r.invalid = r.add(r.invalid, 1) }

// dropEntries, invalidInput and markTruncated take the lock; Attempt uses
// them after releasing its own lock.
func (r *Recorder) dropEntries(n int) {
	if r.open() {
		r.drop(n)
		r.mu.Unlock()
	}
}

func (r *Recorder) invalidInput() {
	if r.open() {
		r.noteInvalid()
		r.mu.Unlock()
	}
}

func (r *Recorder) markTruncated() {
	if r.open() {
		r.truncated = true
		r.mu.Unlock()
	}
}

func (r *Recorder) noteSaturation(saturated bool) {
	if saturated {
		r.truncated = true
	}
}

func (r *Recorder) capped(n int) int {
	if n > MaxCount {
		r.truncated = true
		return MaxCount
	}
	return max(n, 0)
}

// seqRef keeps references to issued sequence numbers (including dispatches
// dropped by the limit) and clears anything else.
func (r *Recorder) seqRef(s SeqRef) SeqRef {
	if s < 0 || int(s) > r.nextSeq {
		r.noteInvalid()
		return 0
	}
	return s
}

func (r *Recorder) status(code int) int {
	if code < 0 || code > 999 {
		r.noteInvalid()
		return 0
	}
	return code
}

func (r *Recorder) dispatchLocked(seq int) *Dispatch {
	if seq <= 0 || seq > len(r.dispatch) {
		return nil
	}
	d := &r.dispatch[seq-1]
	if d.Seq != seq {
		return nil
	}
	return d
}

func (r *Recorder) actionLocked(id ActionID) *Action {
	if id <= 0 || int(id) > len(r.actions) {
		return nil
	}
	return &r.actions[id-1]
}
