package resilience

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"go.uber.org/zap"
)

const (
	RequestSuccess            int16 = 1
	RequestRescued            int16 = 2
	RequestFailed             int16 = 3
	RequestCanceled           int16 = 4
	RequestLocalEnded         int16 = 5
	RequestLocalUndeliverable int16 = 6
)

// GatewayRequestMetadata is frozen before arranging billing. It must survive a
// later websocket turn and client cancellation without consulting mutable state.
type GatewayRequestMetadata struct {
	CollabObservation        json.RawMessage
	ProfitBasis              *ProfitBasis
	CompensationProfitPolicy CompensationProfitPolicy
	RequestScope             GatewayRequestScope
	ConversionNotices        []apicompat.ConversionNotice `json:"degradations,omitempty"`
	UsageObserved            *bool
	UsageSource              *string
	TerminalEventSeen        *bool
	TerminalEventValid       *bool
	ResponseBodyType         *string

	RequestID                                         string
	Result                                            int16
	Switches                                          int16
	Fallback, Takeover                                bool
	StartedAt                                         time.Time
	AccountID                                         int64
	AccountChangedAt                                  *time.Time
	AccountChangedFrom                                *int64
	HadFailedAttempt                                  bool
	CompensationKey                                   string
	FirstOutputMs                                     *int64
	DurationMs                                        int
	ErrorClass                                        string
	InputTokens, CacheReadTokens, CacheCreationTokens *int

	// opaque is the single export of the turn this record belongs to (nil
	// when the turn records nothing). Copies of the metadata share it, so
	// whichever owner runs it first exports and every caller gets the same
	// bytes (ExportOpaqueState).
	opaque *opaqueExport
}

// ExportOpaqueState returns the turn's opaque-state record in its storage
// form, for the row about to be written (nil when the turn recorded
// nothing). The first call, made by the row's owner once its row content is
// final (billing after its undelivered decision, or the unbilled tail),
// exports the turn and seals its recorder; every later call returns the same
// bytes. The result is the caller's own copy.
func (m *GatewayRequestMetadata) ExportOpaqueState() json.RawMessage {
	if m == nil {
		return nil
	}
	raw := m.opaque.run()
	if raw == nil {
		return nil
	}
	return append(json.RawMessage(nil), raw...)
}

type gatewayRequestTrace struct {
	profit             *profitTrace
	RequestScope       GatewayRequestScope
	ConversionNotices  []apicompat.ConversionNotice `json:"degradations,omitempty"`
	UsageObserved      *bool
	UsageSource        *string
	TerminalEventSeen  *bool
	TerminalEventValid *bool
	ResponseBodyType   *string
	excluded           bool

	started                    time.Time
	sends                      int
	failedBeforeSend           bool
	currentFailed              bool
	lastAccount                int64
	accountChangedAt           time.Time
	accountChangedFrom         int64
	switches                   int16
	fallback, takeover         bool
	failed, complete, canceled bool
	errorClass                 string
	input, read, creation      *int
	final                      *GatewayRequestMetadata
	billing, claimed           bool

	// opaque is the logical turn this record belongs to; the claim that
	// freezes the record hands it to the frozen metadata as its export.
	opaque *OpaqueTurn
	// opaqueAdmitted: the record's admission was counted (once).
	opaqueAdmitted bool
}

// EnableGatewayRequest is called only after ingress validation, before account
// selection. The legacy single-argument call enables text statistics.
func (s *RequestState) EnableGatewayRequest(at time.Time, scopes ...GatewayRequestScope) {
	if s == nil {
		return
	}
	scope := GatewayRequestScopeText
	if len(scopes) > 1 {
		return
	}
	if len(scopes) == 1 {
		scope = scopes[0]
	}
	switch scope {
	case GatewayRequestScopeText, GatewayRequestScopeImage, GatewayRequestScopeEmbedding, GatewayRequestScopeSearch:
	default:
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gatewayRecord == nil {
		s.d.mu.Lock()
		if !s.d.started.IsZero() {
			at = s.d.started
		}
		s.d.mu.Unlock()
		s.gatewayAdmissionScope = scope
		s.gatewayRecord = &gatewayRequestTrace{started: at, RequestScope: scope}
	}
}

// ExcludeGatewayRequest disables text statistics while preserving correlation
// and facts for a trace that has already been admitted.
func (s *RequestState) ExcludeGatewayRequest() {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if r := s.gatewayRecord; r != nil && r.final == nil {
		r.excluded = true
		if r.RequestScope == GatewayRequestScopeText {
			r.RequestScope = ""
		}
	}
}

func (s *RequestState) GatewayRequestEnabled() bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.gatewayRecord
	return r != nil && !r.excluded && (r.RequestScope == "" || r.RequestScope == GatewayRequestScopeText)
}

// BeginGatewayTurn starts an admitted logical turn, not a new connection. All
// asynchronous consumers of the preceding turn already own a frozen snapshot.
func (s *RequestState) BeginGatewayTurn(at time.Time) {
	if s == nil {
		return
	}
	s.mu.Lock()
	s.requestID = uuid.NewString()
	s.resetDiagnosticTurnLocked()
	s.stickyChange = nil
	s.voluntarySwitchVetoLogged = false
	// A WebSocket turn remains pinned to the account selected for its
	// connection. Its fallback standing is recalculated by the handler for each
	// admitted turn; takeover is a one-time binding change and must not leak.
	s.selectionFlags.takeover = false
	s.currentAttempt = nil
	s.turnStartSendSeq = s.upstreamSendSeq
	s.ownerCutoff = OwnerFirstOutputCutoff{}
	s.ownerAvoidConfirmed = false
	s.schedSelection.HTTPStreamText = false
	var opaque *OpaqueTurn
	if prev := s.gatewayRecord; prev != nil && prev.final == nil {
		// Nothing claimed the replaced record (the connection's admission
		// record before its first turn): its turn is this turn's.
		opaque = prev.opaque
	}
	s.gatewayRecord = &gatewayRequestTrace{started: at, RequestScope: s.gatewayAdmissionScope, opaque: opaque}
	s.timing = timingTrace{}
	s.firstOutput = time.Time{}
	s.firstOutputNoted.Store(false)
	s.mu.Unlock()
	s.d.mu.Lock()
	s.d.started, s.d.semanticOutput = at, time.Time{}
	s.d.mu.Unlock()
}

func (s *RequestState) noteGatewaySendLocked(accountID int64) {
	// A later send (including a WebSocket turn) cannot inherit HTTP headers
	// from the preceding attempt, even when request statistics are disabled.
	if accountID > 0 {
		s.upstreamHTTPAccount, s.upstreamHTTPStatus = accountID, 0
		s.sessionDispatch.requestID = s.requestID
		s.sessionDispatch.accountID = accountID
		s.sessionDispatch.at = time.Now()
	}
	r := s.gatewayRecord
	if r == nil || r.final != nil || accountID <= 0 {
		return
	}
	if r.lastAccount != 0 && r.lastAccount != accountID {
		if r.switches < 32767 {
			r.switches++
		}
		if r.accountChangedAt.IsZero() {
			r.accountChangedAt = time.Now()
			r.accountChangedFrom = r.lastAccount
		}
	}
	r.lastAccount = accountID
	r.profit.noteSend(accountID)
	r.fallback = s.selectionFlags.accountID == accountID && s.selectionFlags.fallback
	r.takeover = s.selectionFlags.accountID == accountID && s.selectionFlags.takeover
	if r.sends > 0 && r.currentFailed {
		r.failedBeforeSend = true
	}
	r.currentFailed = false
	r.sends++
	r.complete = false
	r.UsageObserved, r.UsageSource = nil, nil
	r.TerminalEventSeen, r.TerminalEventValid, r.ResponseBodyType = nil, nil, nil
}

// NoteGatewaySend also serves native WS sends, which have no HTTP boundary.
// SetAccountSwitchObserver installs a billing-only observer, called outside
// the state mutex. It never decides whether a send is allowed.
func (s *RequestState) SetAccountSwitchObserver(observer func(int64, int64)) {
	if s == nil {
		return
	}
	s.mu.Lock()
	s.accountSwitchObserver = observer
	s.mu.Unlock()
}

func (s *RequestState) NoteGatewaySend(accountID int64) {
	if s == nil {
		return
	}
	s.mu.Lock()
	from, observer := s.accountSwitchObservationLocked(accountID)
	s.noteGatewaySendLocked(accountID)
	s.mu.Unlock()
	if observer != nil {
		observer(from, accountID)
	}
}

func (s *RequestState) accountSwitchObservationLocked(accountID int64) (int64, func(int64, int64)) {
	r := s.gatewayRecord
	if r == nil || r.final != nil || accountID <= 0 || r.lastAccount <= 0 || r.lastAccount == accountID {
		return 0, nil
	}
	return r.lastAccount, s.accountSwitchObserver
}

func (s *RequestState) NoteGatewayAttempt(success bool, detail string, input, read, creation *int) {
	s.NoteGatewayAttemptForRequest("", success, detail, input, read, creation)
}

// NoteGatewayAttemptForRequest prevents a late previous-turn capture from
// adding failure or usage facts to a new WebSocket request. An empty ID denotes
// the synchronous current-request callers of NoteGatewayAttempt.
func (s *RequestState) NoteGatewayAttemptForRequest(requestID string, success bool, detail string, input, read, creation *int) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.gatewayRecord
	if r == nil || r.final != nil || requestID != "" && requestID != s.requestID {
		return
	}
	if !success {
		r.failed = true
		r.currentFailed = true
		r.errorClass = detail
	}
	addKnown := func(dst **int, value *int) {
		if value == nil {
			return
		}
		if *dst == nil {
			*dst = new(int)
		}
		**dst += max(*value, 0)
	}
	addKnown(&r.input, input)
	addKnown(&r.read, read)
	addKnown(&r.creation, creation)
}

// CompleteGatewayForward consumes actual forwarding/delivery evidence. Wire
// status and presence of a bill are deliberately absent from this decision.
func (s *RequestState) CompleteGatewayForward(complete, canceled bool) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.gatewayRecord
	if r == nil || r.final != nil {
		return
	}
	r.complete, r.canceled = complete && !canceled, canceled
	if !complete && r.sends > 0 {
		r.failed = true
		r.currentFailed = true
	}
}

// ClaimGatewayRequest picks the sole row owner. Billing writes keep ownership
// even if persistence later fails; the deferred tail must not write a second row.
// GatewayRequestFinalized reports whether billing or the unbilled record has
// already claimed and frozen this request.
func (s *RequestState) GatewayRequestFinalized() bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.gatewayRecord != nil && s.gatewayRecord.final != nil
}

func (s *RequestState) ClaimGatewayRequest(billing bool) (*GatewayRequestMetadata, bool) {
	compensationKey := s.TurnKey()
	if s == nil {
		return nil, false
	}
	first := s.EndToEndFirstOutputMs()
	canceled := s.ClientCanceled()
	waived := false
	if !billing {
		s.d.mu.Lock()
		// Only billing's explicit undelivered waiver records usage with billed=false.
		// Neither an unattempted/failed bill nor a zero-cost usage row is a waiver.
		waived = s.d.disconnected && !s.d.delivered && !s.d.abuse && len(s.d.usageJSON) > 0 && !s.d.billed
		s.d.mu.Unlock()
	}
	// Facts the turn's export freezes with the record (read before taking
	// the state lock: they take their own locks).
	semantic := !s.SemanticOutputAt().IsZero()
	_, session := s.SessionIdentity()
	meta, writeUnbilled := s.claimGatewayRequest(billing, canceled, waived, compensationKey, first, semantic, session)
	if !billing && meta != nil {
		// The end-of-request claim runs after the handler's end callbacks:
		// a turn no billing row exported is exported now (and sealed), so
		// every claimed turn is exported exactly once. When this claim
		// writes the unbilled row, the row takes this same export.
		meta.opaque.run()
	}
	return meta, writeUnbilled
}

func (s *RequestState) claimGatewayRequest(billing, canceled, waived bool, compensationKey string, first *int64, semantic bool, session string) (*GatewayRequestMetadata, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.gatewayRecord
	if r == nil {
		return nil, false
	}
	if r.final == nil {
		result := s.gatewayResultLocked(r, canceled, true)
		var opaque *opaqueExport
		if r.opaque != nil {
			opaque = &opaqueExport{turn: r.opaque, facts: opaqueClaimFacts{requestID: s.requestID, result: result,
				semantic: semantic, committed: !s.timing.keepaliveCommit.IsZero(), session: session}}
		}
		r.final = cloneGatewayRequest(&GatewayRequestMetadata{CollabObservation: freezeCollabObservationForBilling(s.collab), opaque: opaque, RequestID: s.requestID, Result: result, Switches: r.switches, Fallback: r.fallback, Takeover: r.takeover,
			CompensationProfitPolicy: s.compensationProfitPolicy, HadFailedAttempt: r.failed, CompensationKey: compensationKey, StartedAt: r.started, AccountID: r.lastAccount, AccountChangedAt: optionalTime(r.accountChangedAt), AccountChangedFrom: optionalInt64(r.accountChangedFrom), FirstOutputMs: first, DurationMs: int(time.Since(r.started).Milliseconds()),
			ErrorClass: r.errorClass, InputTokens: r.input, CacheReadTokens: r.read, CacheCreationTokens: r.creation,
			RequestScope: r.RequestScope, ConversionNotices: s.conversionNotices,
			ProfitBasis:   r.profit.snapshot(),
			UsageObserved: r.UsageObserved, UsageSource: r.UsageSource, TerminalEventSeen: r.TerminalEventSeen,
			TerminalEventValid: r.TerminalEventValid, ResponseBodyType: r.ResponseBodyType})
		r.billing = billing
	}
	if !billing && r.billing && waived && gatewayRequestWaiverTailEnabled(r.RequestScope) {
		// Inline billing has explicitly declined both settlement and a usage row.
		// Cancellation may arrive after the billing claim froze a failed write.
		// Normalize only the waived tail's result; retain all other frozen facts.
		r.final.Result = RequestCanceled
		// The stored record says the same: billing declined its row before
		// exporting, so the export, which this tail now owns, has not run
		// and freezes the canceled terminal.
		r.final.opaque.waive(RequestCanceled)
		r.billing, r.claimed = false, false
	}
	writeUnbilled := !r.billing && !r.claimed && (!r.excluded || r.RequestScope != "")
	r.claimed = true
	return cloneGatewayRequest(r.final), writeUnbilled
}

// gatewayResultLocked is the request result the claim freezes. warn logs a
// delivery capture mismatch (only the claim that freezes the record does).
func (s *RequestState) gatewayResultLocked(r *gatewayRequestTrace, canceled, warn bool) int16 {
	result := RequestFailed
	switch {
	case s.collab != nil && s.collab.LocalOutcome != 0:
		result = s.collab.LocalOutcome
	case r.canceled || !r.complete && canceled:
		result = RequestCanceled
	case r.complete && r.sends >= 2 && r.failedBeforeSend:
		result = RequestRescued
	case r.complete:
		result = RequestSuccess
		if r.failed && warn {
			logger.L().Warn("sched_quality.delivery_capture_mismatch", zap.String("component", "sched_quality"),
				zap.String("request_id", s.requestID), zap.Int("sends", r.sends), zap.String("sample_error_class", r.errorClass))
		}
	}
	return result
}

// Text and search transfer ownership only after an explicit undelivered waiver.
func gatewayRequestWaiverTailEnabled(scope GatewayRequestScope) bool {
	return scope == GatewayRequestScopeSearch || scope == GatewayRequestScopeText
}

func optionalTime(v time.Time) *time.Time {
	if v.IsZero() {
		return nil
	}
	n := v
	return &n
}

func optionalInt64(v int64) *int64 {
	if v == 0 {
		return nil
	}
	n := v
	return &n
}

func cloneGatewayRequest(in *GatewayRequestMetadata) *GatewayRequestMetadata {
	if in == nil {
		return nil
	}
	v := *in
	v.CollabObservation = NormalizeCollabObservationJSON(in.CollabObservation)
	v.ProfitBasis = CloneProfitBasis(in.ProfitBasis)
	copyInt := func(p *int) *int {
		if p == nil {
			return nil
		}
		n := *p
		return &n
	}
	v.InputTokens, v.CacheReadTokens, v.CacheCreationTokens = copyInt(in.InputTokens), copyInt(in.CacheReadTokens), copyInt(in.CacheCreationTokens)
	copyBool := func(p *bool) *bool {
		if p == nil {
			return nil
		}
		n := *p
		return &n
	}
	copyString := func(p *string) *string {
		if p == nil {
			return nil
		}
		n := *p
		return &n
	}
	v.UsageObserved = copyBool(in.UsageObserved)
	v.UsageSource = copyString(in.UsageSource)
	v.TerminalEventSeen, v.TerminalEventValid = copyBool(in.TerminalEventSeen), copyBool(in.TerminalEventValid)
	v.ResponseBodyType = copyString(in.ResponseBodyType)
	v.ConversionNotices = append([]apicompat.ConversionNotice(nil), in.ConversionNotices...)
	if in.AccountChangedAt != nil {
		n := *in.AccountChangedAt
		v.AccountChangedAt = &n
	}
	if in.AccountChangedFrom != nil {
		n := *in.AccountChangedFrom
		v.AccountChangedFrom = &n
	}
	if in.FirstOutputMs != nil {
		n := *in.FirstOutputMs
		v.FirstOutputMs = &n
	}
	return &v
}

type gatewayRequestMetadataKey struct{}

func WithGatewayRequestMetadata(ctx context.Context, meta *GatewayRequestMetadata) context.Context {
	return context.WithValue(ctx, gatewayRequestMetadataKey{}, cloneGatewayRequest(meta))
}

func GatewayRequestMetadataFromContext(ctx context.Context) *GatewayRequestMetadata {
	if ctx == nil {
		return nil
	}
	meta, _ := ctx.Value(gatewayRequestMetadataKey{}).(*GatewayRequestMetadata)
	return cloneGatewayRequest(meta)
}

// GatewayRequestScope separates request correlation from text statistics.
type GatewayRequestScope string

const (
	GatewayRequestScopeText      GatewayRequestScope = "text"
	GatewayRequestScopeImage     GatewayRequestScope = "image"
	GatewayRequestScopeEmbedding GatewayRequestScope = "embedding"
	GatewayRequestScopeSearch    GatewayRequestScope = "search"
)

func (s *RequestState) GatewayRequestScope() (GatewayRequestScope, bool) {
	if s == nil {
		return "", false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gatewayRecord == nil {
		return "", false
	}
	return s.gatewayRecord.RequestScope, true
}

// SetGatewayResponseFacts records only authenticated evidence for the current account.
func (s *RequestState) SetGatewayResponseFacts(accountID int64, known, usagePresent bool, usageSource string, terminalSeen, terminalValid bool, bodyKind string) bool {
	if s == nil || !known || accountID <= 0 {
		return false
	}
	switch usageSource {
	case "missing", "upstream_json", "upstream_sse_terminal", "upstream_sse_progressive":
	default:
		return false
	}
	if usagePresent == (usageSource == "missing") {
		return false
	}
	switch bodyKind {
	case "", "json", "sse":
	default:
		return false
	}
	if bodyKind != "sse" && (terminalSeen || terminalValid) || terminalValid && !terminalSeen {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.gatewayRecord
	if r == nil || r.claimed || r.final != nil || r.lastAccount != accountID {
		return false
	}
	r.UsageObserved, r.UsageSource = &usagePresent, &usageSource
	r.TerminalEventSeen, r.TerminalEventValid, r.ResponseBodyType = &terminalSeen, &terminalValid, &bodyKind
	s.noteDiagnosticFactsLocked(usageSource, terminalSeen, terminalValid, bodyKind)
	return true
}

// NoteUpstreamHTTPStatus stores only the actual response head for the active
// send. A zero status resets it before transport; semantic error projections
// must never be passed here.
func (s *RequestState) NoteUpstreamHTTPStatus(accountID int64, status int) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.upstreamHTTPAccount, s.upstreamHTTPStatus = accountID, status
}

func (s *RequestState) UpstreamHTTPStatus(accountID int64) int {
	if s == nil {
		return 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if accountID != 0 && accountID != s.upstreamHTTPAccount {
		return 0
	}
	return s.upstreamHTTPStatus
}

// NoteClientOutputBytes records confirmed client payload writes, independently
// of semantic-output eligibility. HTTP supplies Write's n; WebSocket supplies
// the payload size only after a successful frame write.
func (s *RequestState) NoteClientOutputBytes(n int) {
	if s != nil && n > 0 {
		s.clientOutputBytes.Add(int64(n))
	}
}

func (s *RequestState) ClientOutputBytes() int64 {
	if s != nil && s.collabParent != nil {
		return s.collabParent.ClientOutputBytes()
	}
	if s == nil {
		return 0
	}
	return s.clientOutputBytes.Load()
}
