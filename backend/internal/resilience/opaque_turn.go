package resilience

import (
	"context"
	"sync"
	"sync/atomic"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

// OpaqueTurn is one logical gateway turn's opaque-state context: the
// observation recorder, the tenant-scoped digester, the settings snapshot
// the turn's encrypted_state values are resolved from, and the turn's own
// configuration group and session. An HTTP request has one turn; a
// WebSocket connection begins one per turn. Retries and collaboration
// attempts of the turn share it.
//
// The group and session belong to the turn: the request state passes them
// to its current turn when they are set (SetGroup, MarkFallback,
// SetSession), a new turn starts without a session, and a turn is sealed —
// its view frozen, with "no session" when none was set — when the state
// begins another turn or ends it. A late reader of a turn (billing, a queued
// task) therefore sees that turn's final view, never a later turn's group or
// session.
//
// A turn holds no reference to the request state: a context that carries it
// to billing or a queue keeps alive only the recorder, the digester, the
// shared settings snapshot and a small owner token, not the request's
// bodies or mutable state.
//
// A turn reaches code through a context it is pinned to (WithOpaqueTurn),
// never through the request state: a context keeps the turn it was pinned
// with even after the connection begins another turn.
type OpaqueTurn struct {
	owner             *opaqueOwner // identifies the root request the turn belongs to
	recorder          *opaquestate.Recorder
	digester          opaquestate.TenantDigester
	settings          *Settings
	classifierEnabled atomic.Bool

	mu           sync.Mutex
	group        atomic.Int64
	session      string
	sessionKnown bool
	frozen       atomic.Pointer[EncryptedStateView]

	// settlers are the turn's settlement hooks (opaque-state wiring,
	// opaque_wiring.go): they run once, before the turn's export.
	settlers opaqueSettlers
}

// opaqueOwner is the small identity token of a root request state. Turns
// compare it instead of holding the state.
type opaqueOwner struct{ _ byte }

// OpaqueRecorder returns the turn's recorder (nil when it records nothing).
// It implements opaquestate.Binding.
func (t *OpaqueTurn) OpaqueRecorder() *opaquestate.Recorder {
	if t == nil {
		return nil
	}
	return t.recorder
}

// OpaqueDigester returns the turn's tenant-scoped digester (unusable when
// the turn has no trusted tenant). It implements opaquestate.Binding.
func (t *OpaqueTurn) OpaqueDigester() opaquestate.TenantDigester {
	if t == nil {
		return opaquestate.TenantDigester{}
	}
	return t.digester
}

// Settings returns the settings snapshot the turn resolves encrypted_state
// from. Do not modify it.
func (t *OpaqueTurn) Settings() *Settings {
	if t == nil {
		return nil
	}
	return t.settings
}

var _ opaquestate.Binding = (*OpaqueTurn)(nil)

// BeginOpaqueTurn starts a logical turn on a request state and makes it the
// state's current turn; it returns the new turn and the previous current one
// (nil when none), which the caller exports. The previous turn is sealed
// first: its view is frozen as it stands (without a session when none was
// set during it). rec may be nil (nothing is recorded); tenant is the
// digester of the authenticated API key (opaquestate.ForTenant(apiKeyID)) or
// the zero value when there is none.
//
// The first turn of a state uses the state's ingress settings snapshot, so
// an HTTP request resolves encrypted_state from the same snapshot as every
// other section; each later turn (WebSocket) takes the settings current at
// its start. The new turn takes the state's configuration group and starts
// without a session: the session comes from a selection made during the
// turn (SetSession), or from ReuseSessionForTurn when the turn keeps the
// connection's session without selecting again. A collaboration child state
// never begins a turn: its attempts belong to the parent's turn, and
// BeginOpaqueTurn returns nil, nil.
//
// Pin the turn to the turn's context with WithOpaqueTurn; beginning a turn
// does not change contexts that already exist.
func (s *RequestState) BeginOpaqueTurn(rec *opaquestate.Recorder, tenant opaquestate.TenantDigester) (turn, previous *OpaqueTurn) {
	if s == nil || s.collabParent != nil {
		return nil, nil
	}
	// Whether this is the first turn, the group it takes, installing it and
	// sealing the previous one happen in one step: two turns begun at once
	// get the ingress snapshot exactly for the one that has no predecessor,
	// and a group or selection handed over meanwhile lands in one of them.
	unlock := s.lockOpaqueTurns()
	defer unlock()
	s.mu.Lock()
	first := !s.opaqueTurnBegun
	s.opaqueTurnBegun = true
	s.mu.Unlock()
	settings := Current()
	if first {
		settings = s.CollabSettingsSnapshot()
	}
	turn = &OpaqueTurn{owner: s.opaqueOwnerToken(), recorder: rec, digester: tenant, settings: settings}
	turn.group.Store(s.EncryptedStateGroup())
	turn.updateClassifierMode()
	previous = s.opaqueTurn.Swap(turn)
	previous.seal()
	return turn, previous
}

// OpaqueTurn returns the state's current turn (nil when none was begun or the
// last one ended). Use it to export the turn at the end of a request or
// connection; code that records uses the turn pinned to its context.
func (s *RequestState) OpaqueTurn() *OpaqueTurn {
	if s == nil {
		return nil
	}
	return s.opaqueTurn.Load()
}

// EndOpaqueTurn clears the state's current turn, seals it (freezing its view
// as it stands) and returns it for export (nil when none). Contexts pinned to
// it keep it.
func (s *RequestState) EndOpaqueTurn() *OpaqueTurn {
	if s == nil {
		return nil
	}
	unlock := s.lockOpaqueTurns()
	defer unlock()
	t := s.opaqueTurn.Swap(nil)
	t.seal()
	return t
}

// ReuseSessionForTurn gives the current turn the session the request state
// already holds: a WebSocket turn that keeps its connection's account and
// session without selecting again calls it right after BeginOpaqueTurn. A
// turn that selects again gets its session from that selection instead.
// The turn's view is frozen with it.
func (s *RequestState) ReuseSessionForTurn() {
	if s == nil || s.collabParent != nil {
		return
	}
	unlock := s.lockOpaqueTurns()
	defer unlock()
	_, session := s.SessionIdentity()
	s.opaqueTurn.Load().noteSession(session)
}

// lockOpaqueTurns orders turn changes with the group and session handed to
// turns (root states only; a collaboration child never has turns). It
// returns the unlock function.
func (s *RequestState) lockOpaqueTurns() func() {
	if s.collabParent != nil {
		return func() {}
	}
	s.opaqueMu.Lock()
	return s.opaqueMu.Unlock
}

// opaqueOwnerToken returns the state's owner token, creating it once.
func (s *RequestState) opaqueOwnerToken() *opaqueOwner {
	if o := s.opaqueOwner.Load(); o != nil {
		return o
	}
	s.opaqueOwner.CompareAndSwap(nil, &opaqueOwner{})
	return s.opaqueOwner.Load()
}

// noteTurnGroup passes the configuration group to the current turn (root
// states only); a frozen turn keeps its group.
func (s *RequestState) noteTurnGroup() {
	if s == nil || s.collabParent != nil {
		return
	}
	if t := s.opaqueTurn.Load(); t != nil {
		t.noteGroup(s.EncryptedStateGroup())
	}
}

// noteTurnSession passes a selection's session to the current turn (root
// states only) and freezes its view: the selection is the moment the turn's
// group and session are settled.
func (s *RequestState) noteTurnSession(session string) {
	if s == nil || s.collabParent != nil {
		return
	}
	s.opaqueTurn.Load().noteSession(session)
}

func (t *OpaqueTurn) noteGroup(group int64) {
	if t == nil {
		return
	}
	t.mu.Lock()
	if t.frozen.Load() == nil {
		t.group.Store(group)
		t.updateClassifierMode()
	}
	t.mu.Unlock()
}

// updateClassifierMode follows the turn's group until it freezes.
// Classifier mode has no session bucket and can be read without locking.
func (t *OpaqueTurn) updateClassifierMode() {
	if t.recorder == nil {
		return
	}
	settings := t.settings.EncryptedState
	mode := settings.Classifier
	if group := t.group.Load(); group > 0 {
		if override := settings.GroupOverrides[group].Classifier; override != nil {
			mode = *override
		}
	}
	t.classifierEnabled.Store(mode == EncryptedClassifierShadow)
}

func (t *OpaqueTurn) noteSession(session string) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.frozen.Load() != nil {
		return
	}
	t.session, t.sessionKnown = session, true
	t.freezeLocked()
}

// seal freezes the view as it stands (used when the turn is replaced or
// ended).
func (t *OpaqueTurn) seal() {
	if t == nil {
		return
	}
	t.mu.Lock()
	if t.frozen.Load() == nil {
		t.freezeLocked()
	}
	t.mu.Unlock()
}

// freezeLocked computes the final view and writes the turn's assignment set
// once, wholesale (an empty set too).
func (t *OpaqueTurn) freezeLocked() EncryptedStateView {
	session := ""
	if t.sessionKnown {
		session = t.session
	}
	v := t.settings.EncryptedStateFor(t.group.Load(), session)
	t.recorder.ReplaceAssignments(v.Assignments())
	t.frozen.Store(&v)
	return v
}

// Export makes the turn's record final and returns it as JSON, or nil when
// the turn records nothing or its record is empty. It seals the turn first
// (freezing its view and writing its assignment set if that has not
// happened, even when the turn has no recorder), then exports the recorder
// in its single critical section (opaquestate.Recorder.Export: the terminal
// is capped by the last dispatch's evidence and the repair invariant is
// checked under the same lock that seals and encodes the record); every
// later write to it is dropped and counted (opaquestate.WritesAfterSeal),
// so a second Export returns the same record. The turn's single owner calls
// it once, after billing and the end-of-turn callbacks have finished; a
// write that arrives after it is not part of the export. A record taken
// from the recorder before the turn is sealed may lack the assignment set,
// the denominator of the concurrent comparisons.
func (t *OpaqueTurn) Export() ([]byte, error) {
	_, raw, err := t.export()
	return raw, err
}

// export is Export that also returns the sealed snapshot the JSON encodes.
func (t *OpaqueTurn) export() (opaquestate.Snapshot, []byte, error) {
	return t.exportWithShadows(nil)
}

func (t *OpaqueTurn) exportWithShadows(derive func(opaquestate.Snapshot) []opaquestate.Shadow) (opaquestate.Snapshot, []byte, error) {
	if t == nil {
		return opaquestate.Snapshot{}, nil, nil
	}
	t.seal()
	return t.recorder.ExportWithShadows(derive)
}

// WithOpaqueTurn pins t to ctx: opaquestate.FromContext,
// opaquestate.DigesterFromContext and EncryptedStateFrom then use t. A nil t
// masks a turn pinned further out.
func WithOpaqueTurn(ctx context.Context, t *OpaqueTurn) context.Context {
	if t == nil {
		return opaquestate.WithBinding(ctx, nil)
	}
	return opaquestate.WithBinding(ctx, t)
}

// OpaqueTurnFrom returns the turn pinned to ctx, or nil.
func OpaqueTurnFrom(ctx context.Context) *OpaqueTurn {
	t, _ := opaquestate.BindingFromContext(ctx).(*OpaqueTurn)
	return t
}

// CarryOpaqueTurn pins to dst exactly the binding pinned to src: a context
// rebuilt from context.Background() for billing or a queued task calls it
// with the request context it was handed, so it keeps that turn. When src
// has no binding (or masks one), dst's own binding is masked too, so dst
// never records into a turn src did not have. What is carried is the turn
// alone (recorder, tenant digester, settings snapshot, view), never the
// request state; once the turn is replaced or ended, its view is the sealed
// final view.
func CarryOpaqueTurn(dst, src context.Context) context.Context {
	return opaquestate.WithBinding(dst, opaquestate.BindingFromContext(src))
}

// maskForeignTurn masks a pinned binding that does not belong to st's
// request: a temporary state attached for a probe must not record into the
// outer request's turn, and neither into a bare recorder pinned with
// opaquestate.NewContext. A turn of the same root request (a collaboration
// child, a context rebuilt with the same state) stays pinned.
func maskForeignTurn(ctx context.Context, st *RequestState) context.Context {
	b := opaquestate.BindingFromContext(ctx)
	if b == nil {
		return ctx
	}
	if t, ok := b.(*OpaqueTurn); ok && t.owner != nil && t.owner == st.root().opaqueOwner.Load() {
		return ctx
	}
	return opaquestate.WithBinding(ctx, nil)
}

// root returns the request state a collaboration child belongs to (s itself
// for a request state).
func (s *RequestState) root() *RequestState {
	for s != nil && s.collabParent != nil {
		s = s.collabParent
	}
	return s
}

// EncryptedState returns the turn's encrypted_state view: its settings
// snapshot, its configuration group and its session. Once frozen (the
// turn's selection set the session, FreezeEncryptedState, or the turn was
// replaced or ended) every call, including those of collaboration attempts
// and of late readers, returns the frozen view. Before that it returns a
// temporary view without a session, which is never recorded.
func (t *OpaqueTurn) EncryptedState() EncryptedStateView {
	if t != nil {
		if view := t.frozen.Load(); view != nil {
			return *view
		}
	}
	return t.resolve(false)
}

// CompactionProtectionEnabled uses the connection turn's own group policy.
func (t *OpaqueTurn) CompactionProtectionEnabled() bool {
	if view := t.frozen.Load(); view != nil {
		return view.CompactionOnRejectAt(time.Time{}).Mode != CompactionLegacyOmit
	}
	return t.settings.compactionConfigured(t.group.Load()) &&
		t.EncryptedState().CompactionOnRejectAt(time.Time{}).Mode != CompactionLegacyOmit
}

// FreezeEncryptedState freezes the view now, with the session if one was set
// during the turn and without one otherwise (for example once account
// selection has finished without a sticky session), records its
// assignments, and returns it.
func (t *OpaqueTurn) FreezeEncryptedState() EncryptedStateView {
	return t.resolve(true)
}

func (t *OpaqueTurn) resolve(freeze bool) EncryptedStateView {
	if t == nil {
		return Current().EncryptedStateFor(0, "")
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if v := t.frozen.Load(); v != nil {
		return *v
	}
	if freeze || t.sessionKnown {
		return t.freezeLocked()
	}
	return t.settings.EncryptedStateFor(t.group.Load(), "")
}
