package opaquestate

import "encoding/json"

// Census is the read-only inventory of the frozen inbound request: opaque
// items per category and protected slots. It is taken once, before any
// dispatch body is derived.
type Census struct {
	Items     CategoryCounts
	Protected ProtectedCounts
	// State says whether the counts are complete (zero), lower bounds
	// (CensusPartial) or unknown (CensusUnknown). It is written as the
	// record's in_state, not inside "in".
	State CensusState
}

// MarshalJSON writes {"reasoning":3,...,"protected":{"checkpoint":1}}. A
// census that is not complete writes "protected":null: its protected slots
// are not reported (null is "not known", never "none"), and its counts are
// lower bounds or nothing, as its state says.
func (c Census) MarshalJSON() ([]byte, error) {
	items, err := c.Items.MarshalJSON()
	if err != nil {
		return nil, err
	}
	protected := []byte("null")
	if c.Complete() {
		if protected, err = c.Protected.MarshalJSON(); err != nil {
			return nil, err
		}
	}
	out := append([]byte(nil), items[:len(items)-1]...)
	if len(items) > 2 {
		out = append(out, ',')
	}
	out = append(out, `"protected":`...)
	out = append(out, protected...)
	return append(out, '}'), nil
}

// DispatchStart describes one dispatch the gateway approved and sent: one
// HTTP RoundTrip or one WebSocket request frame. Selection without sending
// (admission failure, cancellation, pending recovery lease) is RecordNotSent.
type DispatchStart struct {
	AccountID  int64
	Credential CredentialDigest // the frozen credential version (Digester.Credential); stored as cv8 only
	Sent       SentState        // zero means SentYes
	Out        CategoryCounts   // opaque items in the actual outbound body
	Pre        PreCounts        // pre-send steps of this body (merged with those noted on its Attempt)
	Applied    []ActionID       // repairs whose edits this body carries; at most MaxAppliedPerDispatch are read
	Conv       []Conversion     // lossy conversions of this body; at most MaxConvPerDispatch are read
	// Body is the very byte slice this dispatch sends. Only its identity
	// (array and length) is recorded, never the bytes, and nothing is kept
	// alive by it. Named-ID verification (VerifyNamedID) yields evidence
	// only for this same slice passed back to Dispatched; do not modify it
	// in place after sending. Optional: without it there is no evidence.
	Body []byte

	// OutState says how complete Out is: zero when the sender counted the
	// bytes it sent, CensusPartial when the count stopped at its budget,
	// CensusUnknown when the bytes were not in hand (Out is then ignored and
	// written as null).
	OutState CensusState
}

// DispatchResult is how a dispatch ended. Zero fields leave the current value.
type DispatchResult struct {
	Sent              SentState
	Receipts          int  // observed upstream receipts when known (> 0)
	ReceiptsInexact   bool // the transport only reports "committed"
	VendorDropped     *CategoryCounts
	HTTPStatus        int
	StreamStatus      StreamStatus
	Outcome           DispatchOutcome
	Delivery          Delivery
	UpstreamRequestID UpstreamRequestDigest // tenant-scoped (TenantDigester.UpstreamRequestID)
}

// Dispatch is the record of one actual dispatch.
type Dispatch struct {
	Seq               int             `json:"seq"`
	AccountID         int64           `json:"account_id"`
	CV8               ShortDigest     `json:"cv8"`
	Sent              SentState       `json:"sent"`
	Receipts          int             `json:"receipts"`
	ReceiptsExact     bool            `json:"receipts_exact"`
	Out               CategoryCounts  `json:"out"`
	Pre               PreCounts       `json:"pre"`
	Applied           []ActionID      `json:"applied"`
	Conv              []Conversion    `json:"conv"`
	VendorDropped     *CategoryCounts `json:"vendor_dropped"`
	HTTPStatus        int             `json:"http_status"`
	StreamStatus      StreamStatus    `json:"stream_status"`
	Outcome           DispatchOutcome `json:"outcome"`
	Delivery          Delivery        `json:"delivery"`
	UpstreamRequestID Digest          `json:"upstream_request_id_hash,omitzero"`
	OutState          CensusState     `json:"out_state,omitzero"`

	credential CredentialDigest
	body       bodyIdentity
}

// dispatchWire is Dispatch's JSON form: out is null when the outbound count
// is unknown, so "not counted" never reads as "zero items".
type dispatchWire struct {
	Seq               int             `json:"seq"`
	AccountID         int64           `json:"account_id"`
	CV8               ShortDigest     `json:"cv8"`
	Sent              SentState       `json:"sent"`
	Receipts          int             `json:"receipts"`
	ReceiptsExact     bool            `json:"receipts_exact"`
	Out               *CategoryCounts `json:"out"`
	OutState          CensusState     `json:"out_state,omitzero"`
	Pre               PreCounts       `json:"pre"`
	Applied           []ActionID      `json:"applied"`
	Conv              []Conversion    `json:"conv"`
	VendorDropped     *CategoryCounts `json:"vendor_dropped"`
	HTTPStatus        int             `json:"http_status"`
	StreamStatus      StreamStatus    `json:"stream_status"`
	Outcome           DispatchOutcome `json:"outcome"`
	Delivery          Delivery        `json:"delivery"`
	UpstreamRequestID Digest          `json:"upstream_request_id_hash,omitzero"`
}

// MarshalJSON writes the dispatch with out null when it was not counted.
func (d Dispatch) MarshalJSON() ([]byte, error) {
	w := dispatchWire{Seq: d.Seq, AccountID: d.AccountID, CV8: d.CV8, Sent: d.Sent, Receipts: d.Receipts,
		ReceiptsExact: d.ReceiptsExact, OutState: d.OutState, Pre: d.Pre, Applied: d.Applied, Conv: d.Conv,
		VendorDropped: d.VendorDropped, HTTPStatus: d.HTTPStatus, StreamStatus: d.StreamStatus, Outcome: d.Outcome,
		Delivery: d.Delivery, UpstreamRequestID: d.UpstreamRequestID}
	if d.OutState != CensusUnknown {
		out := d.Out
		w.Out = &out
	}
	return json.Marshal(w)
}

// Credential returns the full credential digest for in-process equality; it
// is never written out.
func (d Dispatch) Credential() CredentialDigest { return d.credential }

// Lossy reports whether this dispatch body carried a lossy pre-send step, a
// lossy conversion or vendor-reported drops. Applied lossy actions are
// checked by Snapshot.DispatchLossy, which can see the action list.
func (d Dispatch) Lossy() bool {
	for _, step := range preSteps.all {
		if step.Lossy() && d.Pre.Get(step) > 0 {
			return true
		}
	}
	for _, c := range d.Conv {
		if c.Action().Lossy() {
			return true
		}
	}
	return d.VendorDropped != nil && !d.VendorDropped.IsZero()
}

// Rejection is one classified upstream rejection, recorded on the dispatch
// that received it.
type Rejection struct {
	Seq               SeqRef        `json:"seq"`
	Platform          Platform      `json:"platform,omitzero"`
	Kind              Kind          `json:"kind"`
	Family            Family        `json:"family,omitzero"`
	Form              Form          `json:"form,omitzero"`
	Carrier           Carrier       `json:"carrier,omitzero"`
	HTTPStatus        int           `json:"http_status"`
	StreamStatus      StreamStatus  `json:"stream_status"`
	Delivery          Delivery      `json:"delivery,omitzero"`
	Locator           Locator       `json:"locator,omitzero"`   // from a verification of this dispatch and family, or SourceLocator(LocatorNone)
	Protected         ProtectedSlot `json:"protected,omitzero"` // the located item is irreplaceable
	Code              ErrorCode     `json:"code,omitzero"`
	Template          TemplateID    `json:"template,omitzero"`
	Permission        Permission    `json:"permission,omitzero"`
	Attribution       Attribution   `json:"attribution,omitzero"`
	ClientRetry       ClientRetry   `json:"client_retry,omitzero"`
	RetryAfterSeconds int           `json:"retry_after_seconds,omitempty"`
}

// Action is one action actually executed or refused. ID and Lossy are set
// by the recorder; AppliedSeq is set when a dispatch lists the ID in Applied.
// Whether negative evidence was written (learned) is set only by
// Recorder.RecordLearnedAction from NegativeEvidence; read it with Learned.
type Action struct {
	ID           ActionID      `json:"id"`
	TriggerSeq   SeqRef        `json:"trigger_seq"`
	AppliedSeq   SeqRef        `json:"applied_seq"`
	Code         ActionCode    `json:"action"`
	Scope        ActionScope   `json:"scope,omitzero"`
	Count        int           `json:"count"`
	Lossy        bool          `json:"lossy"`
	learned      bool          // negative evidence was written (RecordLearnedAction)
	Late         bool          `json:"late,omitempty"`
	Family       Family        `json:"family,omitzero"`
	Protected    ProtectedSlot `json:"protected,omitzero"`
	Carrier      NoticeCarrier `json:"carrier,omitzero"` // compaction_notice only
	Reason       ActionReason  `json:"reason,omitzero"`
	GrantVersion int64         `json:"grant_version,omitempty"`
	GrantPhase   GrantPhase    `json:"grant_phase,omitzero"`
	RuleVersion  int           `json:"rule_version,omitempty"`
}

// Learned reports whether negative evidence was written for this action.
func (a Action) Learned() bool { return a.learned }

// actionWire is Action's JSON form: the struct with learned in its place.
type actionWire struct {
	ID           ActionID      `json:"id"`
	TriggerSeq   SeqRef        `json:"trigger_seq"`
	AppliedSeq   SeqRef        `json:"applied_seq"`
	Code         ActionCode    `json:"action"`
	Scope        ActionScope   `json:"scope,omitzero"`
	Count        int           `json:"count"`
	Lossy        bool          `json:"lossy"`
	Learned      bool          `json:"learned"`
	Late         bool          `json:"late,omitempty"`
	Family       Family        `json:"family,omitzero"`
	Protected    ProtectedSlot `json:"protected,omitzero"`
	Carrier      NoticeCarrier `json:"carrier,omitzero"`
	Reason       ActionReason  `json:"reason,omitzero"`
	GrantVersion int64         `json:"grant_version,omitempty"`
	GrantPhase   GrantPhase    `json:"grant_phase,omitzero"`
	RuleVersion  int           `json:"rule_version,omitempty"`
}

// MarshalJSON writes the action with its learned flag.
func (a Action) MarshalJSON() ([]byte, error) {
	return json.Marshal(actionWire{ID: a.ID, TriggerSeq: a.TriggerSeq, AppliedSeq: a.AppliedSeq, Code: a.Code,
		Scope: a.Scope, Count: a.Count, Lossy: a.Lossy, Learned: a.learned, Late: a.Late, Family: a.Family,
		Protected: a.Protected, Carrier: a.Carrier, Reason: a.Reason, GrantVersion: a.GrantVersion,
		GrantPhase: a.GrantPhase, RuleVersion: a.RuleVersion})
}

// Shadow is what a shadow policy would have done. It never changes routing,
// request bodies, client results or memory.
type Shadow struct {
	Seq         SeqRef       `json:"seq"`
	Policy      ShadowPolicy `json:"policy"`
	Would       Would        `json:"would"`
	RuleVersion int          `json:"rule_version,omitempty"`
}

// Output summarizes opaque items in the delivered output.
type Output struct {
	OpaqueItems           CategoryCounts `json:"opaque_items"`
	MergeRestored         int            `json:"merge_restored"`
	MergeIdentityConflict int            `json:"merge_identity_conflict"`
}

// Markers is the known-marker scan of the output and inbound history.
// Indeterminate counts output hits whose full model input could not be checked.
type Markers struct {
	OutputScannable         bool
	InboundRolesUnscannable bool
	InHistory               int
	FirstOutput             int
	UserQuoted              int
	Indeterminate           int
}

// MarshalJSON preserves null for unavailable counts and zero for scanned misses.
func (m Markers) MarshalJSON() ([]byte, error) {
	count := func(n int, available bool) *int {
		if !available {
			return nil
		}
		return &n
	}
	rolesScannable := m.OutputScannable && !m.InboundRolesUnscannable
	return json.Marshal(struct {
		OutputScannable bool `json:"output_scannable"`
		InHistory       *int `json:"in_history"`
		FirstOutput     *int `json:"first_output"`
		UserQuoted      *int `json:"user_quoted"`
		Indeterminate   *int `json:"indeterminate,omitempty"`
	}{
		m.OutputScannable, count(m.InHistory, rolesScannable), count(m.FirstOutput, m.OutputScannable),
		count(m.UserQuoted, rolesScannable), count(m.Indeterminate, m.OutputScannable && m.Indeterminate > 0),
	})
}

// ClassifyDiff is a difference between the legacy predicates and the unified
// classifier running in shadow. Both rule versions are recorded so narrowed
// legacy predicates remain explainable.
type ClassifyDiff struct {
	Seq               SeqRef      `json:"seq"`
	Platform          Platform    `json:"platform,omitzero"`
	Carrier           Carrier     `json:"carrier,omitzero"`
	LegacyVersion     int         `json:"legacy_version"`
	PolicyVersion     int         `json:"policy_version"`
	LegacyTakeover    bool        `json:"legacy_takeover"`
	Takeover          bool        `json:"takeover"`
	Kind              Kind        `json:"kind,omitzero"`
	Family            Family      `json:"family,omitzero"`
	Form              Form        `json:"form,omitzero"`
	ClientRetry       ClientRetry `json:"client_retry,omitzero"`
	RetryAfterSeconds int         `json:"retry_after_seconds,omitempty"`
}

// UnknownRejection records only bounded projections when classification
// declines an error containing an opaque-state keyword.
type UnknownRejection struct {
	Seq          SeqRef         `json:"seq"`
	Platform     Platform       `json:"platform,omitzero"`
	Carrier      Carrier        `json:"carrier,omitzero"`
	HTTPStatus   int            `json:"http_status"`
	StreamStatus StreamStatus   `json:"stream_status,omitzero"`
	Code         ErrorCode      `json:"code,omitzero"`
	CodeLength   int            `json:"code_len,omitempty"`
	CodeDigest   Digest         `json:"code_digest,omitzero"`
	Keywords     KeywordSet     `json:"keywords"`
	MessageLen   int            `json:"message_len"`
	BodyPrefix   bool           `json:"body_prefix,omitempty"`
	MessageHash  Digest         `json:"message_hash,omitzero"`
	UpstreamHost Digest         `json:"upstream_host_hash,omitzero"`
	Items        CategoryCounts `json:"items"`
}

// LateSignature is one Claude thinking-signature rejection seen by the
// signature recovery path, with its late-recovery funnel stage.
type LateSignature struct {
	Seq             SeqRef    `json:"seq"`
	ElapsedMS       int64     `json:"elapsed_ms"` // since the upstream retry loop started
	PastFixedWindow bool      `json:"past_fixed_window"`
	Builtin         bool      `json:"builtin"`        // matched the built-in pattern
	CustomPattern   bool      `json:"custom_pattern"` // matched an account keyword
	Bucket          Bucket    `json:"bucket,omitzero"`
	Stage           LateStage `json:"stage"`
	Skip            LateSkip  `json:"skip,omitzero"`
}

// OriginClue is the evidence for where a rejected irreplaceable item came
// from, and what the lossless retry layer would do (or did) with it.
type OriginClue struct {
	Seq                SeqRef        `json:"seq"`
	Protected          ProtectedSlot `json:"protected,omitzero"`
	Proof              OriginProof   `json:"proof"`
	GatePassed         bool          `json:"gate_passed"`
	OriginAccountID    int64         `json:"origin_account_id,omitempty"`
	CandidateAccountID int64         `json:"candidate_account_id,omitempty"`
	WouldWait          bool          `json:"would_wait,omitempty"`
	Would              Would         `json:"would,omitzero"`
}

// PlaintextEntry is the collaboration plaintext coverage of an entry request.
type PlaintextEntry struct {
	Class   PlaintextClass `json:"class"`
	Applied bool           `json:"applied"`
	Skip    PlaintextSkip  `json:"skip,omitzero"`
}

// Final is the request's terminal outcome, attributed to the protective
// behavior that produced it, if any. A record has at most one Final.
type Final struct {
	Outcome      FinalOutcome `json:"outcome"`
	Delivery     Delivery     `json:"delivery,omitzero"`
	HTTPStatus   int          `json:"http_status"`
	StreamStatus StreamStatus `json:"stream_status"`
	Action       ActionCode   `json:"action,omitzero"`   // the terminal action, when the gateway chose it
	Behavior     Behavior     `json:"behavior,omitzero"` // defaults to Action.Behavior()
	RuleVersion  int          `json:"rule_version,omitempty"`
	Child        bool         `json:"child,omitempty"` // a sub-agent request (V3)
	Rejected     bool         `json:"rejected"`        // set by the recorder: a classified rejection exists
}

// Experiment is a setting whose sessions are bucketed for a concurrent
// comparison: an experiment switch (trial against control) or a protective
// default under trial (trial against holdout).
type Experiment struct {
	_ tag[Experiment]
	enum
}

var (
	ExperimentCompactionOnReject   = Experiment{enum: enum{"compaction_on_reject"}}
	ExperimentCurrentTaskOnReject  = Experiment{enum: enum{"current_task_on_reject"}}
	ExperimentClaudeSignatureClock = Experiment{enum: enum{"claude_signature_clock"}}
	ExperimentOriginRetry          = Experiment{enum: enum{"origin_retry"}}
	ExperimentCollabLosslessSend   = Experiment{enum: enum{"collab_lossless_send"}}
)

var experiments = newRegistry(ExperimentCompactionOnReject, ExperimentCurrentTaskOnReject,
	ExperimentClaudeSignatureClock, ExperimentOriginRetry, ExperimentCollabLosslessSend)

func Experiments() []Experiment                   { return experiments.list() }
func ParseExperiment(s string) (Experiment, bool) { return experiments.parse(s) }

// Behavior returns the stop-line behavior the experiment's protective value
// is accounted to, or the zero value when it has none.
func (e Experiment) Behavior() Behavior {
	switch e {
	case ExperimentCompactionOnReject:
		return BehaviorCheckpointProtection
	case ExperimentCurrentTaskOnReject:
		return BehaviorCurrentTaskProtection
	case ExperimentClaudeSignatureClock:
		return BehaviorClaudeLateSignature
	}
	return Behavior{}
}

// Assignment is the bucket a request (or WebSocket turn) was placed in for
// one experiment when its effective settings were frozen. It is recorded
// whether or not anything else happens, so it is the denominator of the
// concurrent comparison. Behavior is derived from the experiment;
// RuleVersion is the version of the bucketing rules (positive). The whole
// set is written once, when the turn's view is frozen
// (Recorder.ReplaceAssignments); a stop-line operation version belongs to
// the action or final that the operation produced, not here.
type Assignment struct {
	Experiment  Experiment `json:"experiment"`
	Behavior    Behavior   `json:"behavior,omitzero"`
	Bucket      Bucket     `json:"bucket"`
	RuleVersion int        `json:"rule_version,omitempty"`
}

// Snapshot is a complete, deep-copied observation record.
type Snapshot struct {
	V                 int                   `json:"v"`
	Record            RecordState           `json:"record"`
	Platform          Platform              `json:"platform,omitzero"` // ingress platform of the census
	In                *Census               `json:"in"`
	InState           CensusState           `json:"in_state,omitzero"`
	SessionSource     SessionSource         `json:"session_source,omitzero"`
	Assignments       []Assignment          `json:"assignments,omitempty"`
	NotSent           int                   `json:"not_sent"`
	Dispatch          []Dispatch            `json:"dispatch"`
	Rejections        []Rejection           `json:"rejections"`
	Actions           []Action              `json:"actions"`
	Shadow            []Shadow              `json:"shadow"`
	Out               Output                `json:"out"`
	Markers           *Markers              `json:"markers,omitempty"`
	Placeholders      PlaceholderCounts     `json:"placeholders"`
	ClassifyMatches   []ClassifyDiff        `json:"classify_match,omitempty"`
	UnknownRejections []UnknownRejection    `json:"unknown_rejection,omitempty"`
	ClassifyDiffs     []ClassifyDiff        `json:"classify_diff,omitempty"`
	LateSignatures    []LateSignature       `json:"late_signature,omitempty"`
	OriginClues       []OriginClue          `json:"origin_clues,omitempty"`
	Plaintext         *PlaintextEntry       `json:"plaintext,omitempty"`
	Continuation      []ContinuationFailure `json:"continuation,omitempty"`
	Chain             *Chain                `json:"chain,omitempty"`
	Final             *Final                `json:"final,omitempty"`
	Dropped           int                   `json:"dropped,omitempty"` // entries dropped by limits
	Invalid           int                   `json:"invalid,omitempty"` // inputs refused by validation
}

// DispatchLossy reports whether the dispatch with seq carried any lossy
// processing, including applied lossy actions.
func (s Snapshot) DispatchLossy(seq int) bool {
	for _, d := range s.Dispatch {
		if d.Seq != seq {
			continue
		}
		if d.Lossy() {
			return true
		}
		for _, id := range d.Applied {
			for _, a := range s.Actions {
				if a.ID == id && a.Lossy {
					return true
				}
			}
		}
	}
	return false
}

// Chain links the requests of one logical turn (a client resending the same
// turn after a failure) for the V1/VR proxy chain: tenant digests of the
// session key and of the inbound body's fingerprint, never the values.
// Trusted is derived by the recorder from the record's session source: true
// only when the client named the session in a request header. Body keys,
// parent response IDs, content seeds and fallback keys are not session
// evidence, so such chains are reported as unknown rather than merged.
type Chain struct {
	Session Digest `json:"session,omitzero"`
	Body    Digest `json:"body,omitzero"`
	Trusted bool   `json:"trusted"`
}
