package opaquestate

import (
	"bytes"
	"encoding/json"
	"errors"
	"regexp"
)

// Storage of a record (usage_logs.opaque_state and
// gateway_unbilled_requests.opaque_state, PostgreSQL JSONB).
//
// A record reaches storage as JSON: exported from a turn, carried in request
// metadata and billing commands, read back from the database. At every
// boundary it goes through NormalizeRecord, which decodes it into the typed
// storage schema below, validates every field against this package's
// vocabularies and ranges, and encodes the typed value again. Whatever the
// input, the output therefore holds only declared keys, registered
// enumeration names, digests in hex, and integers within their limits: no
// free text, no NUL or lone surrogate escapes, no number PostgreSQL cannot
// represent, a fixed nesting depth and at most MaxRecordBytes. A record that
// does not fit the schema is refused as a whole (it is stored as SQL NULL
// and counted by the caller), never stored in part.

// MaxRecordBytes bounds a stored record. A record at every entry limit is
// well below it.
const MaxRecordBytes = 128 << 10

// maxRecordInputBytes bounds the input NormalizeRecord reads: PostgreSQL
// writes jsonb with a space after every separator, so a stored record reads
// back somewhat longer than it was written.
const maxRecordInputBytes = 4 * MaxRecordBytes

// maxJSONSafeInt is the largest integer a JSON consumer can hold exactly.
const maxJSONSafeInt = 1<<53 - 1

// Errors of NormalizeRecord.
var (
	ErrRecordEmpty   = errors.New("opaquestate: empty record")
	ErrRecordSize    = errors.New("opaquestate: record exceeds the size limit")
	ErrRecordDecode  = errors.New("opaquestate: record does not decode into the storage schema")
	ErrRecordInvalid = errors.New("opaquestate: record field outside its vocabulary or range")
)

// NormalizeRecord returns the storable form of raw, or an error when raw is
// not a record of this schema version. The result never aliases raw.
func NormalizeRecord(raw []byte) (json.RawMessage, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || bytes.Equal(raw, []byte("null")) {
		return nil, ErrRecordEmpty
	}
	if len(raw) > maxRecordInputBytes {
		return nil, ErrRecordSize
	}
	var w wireRecord
	if err := json.Unmarshal(raw, &w); err != nil {
		return nil, ErrRecordDecode
	}
	if !w.valid() {
		return nil, ErrRecordInvalid
	}
	out, err := json.Marshal(&w)
	if err != nil {
		return nil, ErrRecordDecode
	}
	if len(out) > MaxRecordBytes {
		return nil, ErrRecordSize
	}
	return out, nil
}

// NormalizeJSON is NormalizeRecord without the reason: nil when raw is not a
// storable record.
func NormalizeJSON(raw []byte) json.RawMessage {
	out, err := NormalizeRecord(raw)
	if err != nil {
		return nil
	}
	return out
}

// The storage schema. Field names and shapes are those of Snapshot's JSON.
// Enumerations are kept as their wire names and validated against the
// registries; zero values are written as null (always-present fields) or
// left out (optional fields), as Snapshot writes them.

type nullName string // enumeration written as null when unset

func (n nullName) MarshalJSON() ([]byte, error) {
	if n == "" {
		return []byte("null"), nil
	}
	return json.Marshal(string(n))
}

type wireCounts map[string]int

type wireCensus struct {
	items     wireCounts
	protected wireCounts
	// unreported: the census is not complete, so its protected slots are
	// written as null (not known), never as an empty set.
	unreported bool
}

func (c *wireCensus) UnmarshalJSON(b []byte) error {
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		return err
	}
	c.items = wireCounts{}
	for k, v := range m {
		if k == "protected" {
			if err := json.Unmarshal(v, &c.protected); err != nil {
				return err
			}
			continue
		}
		var n int
		if err := json.Unmarshal(v, &n); err != nil {
			return err
		}
		c.items[k] = n
	}
	return nil
}

func (c wireCensus) MarshalJSON() ([]byte, error) {
	m := make(map[string]any, len(c.items)+1)
	for k, n := range c.items {
		m[k] = n
	}
	p := c.protected
	if p == nil {
		p = wireCounts{}
	}
	m["protected"] = p
	if c.unreported {
		m["protected"] = nil
	}
	return json.Marshal(m)
}

type wireAssignment struct {
	Experiment  string `json:"experiment"`
	Behavior    string `json:"behavior,omitempty"`
	Bucket      string `json:"bucket"`
	RuleVersion int64  `json:"rule_version,omitempty"`
}

type wireConversion struct {
	Field  string  `json:"field"`
	Idx    []int64 `json:"idx,omitempty"`
	Action string  `json:"action"`
}

type wireDispatch struct {
	Seq               int64            `json:"seq"`
	AccountID         int64            `json:"account_id"`
	CV8               *string          `json:"cv8"`
	Sent              string           `json:"sent"`
	Receipts          int64            `json:"receipts"`
	ReceiptsExact     bool             `json:"receipts_exact"`
	Out               *wireCounts      `json:"out"`
	OutState          string           `json:"out_state,omitempty"`
	Pre               wireCounts       `json:"pre"`
	Applied           []string         `json:"applied"`
	Conv              []wireConversion `json:"conv"`
	VendorDropped     *wireCounts      `json:"vendor_dropped"`
	HTTPStatus        int64            `json:"http_status"`
	StreamStatus      nullName         `json:"stream_status"`
	Outcome           nullName         `json:"outcome"`
	Delivery          nullName         `json:"delivery"`
	UpstreamRequestID string           `json:"upstream_request_id_hash,omitempty"`
}

type wireLocator struct {
	Source   nullName `json:"source"`
	Position string   `json:"position,omitempty"`
	Idx      []int64  `json:"idx,omitempty"`
	Item     string   `json:"item,omitempty"`
}

type wireRejection struct {
	Seq               *int64       `json:"seq"`
	Platform          string       `json:"platform,omitempty"`
	Kind              string       `json:"kind"`
	Family            string       `json:"family,omitempty"`
	Form              string       `json:"form,omitempty"`
	Carrier           string       `json:"carrier,omitempty"`
	HTTPStatus        int64        `json:"http_status"`
	StreamStatus      nullName     `json:"stream_status"`
	Delivery          string       `json:"delivery,omitempty"`
	Locator           *wireLocator `json:"locator,omitempty"`
	Protected         string       `json:"protected,omitempty"`
	Code              string       `json:"code,omitempty"`
	Template          string       `json:"template,omitempty"`
	Permission        string       `json:"permission,omitempty"`
	Attribution       string       `json:"attribution,omitempty"`
	ClientRetry       string       `json:"client_retry,omitempty"`
	RetryAfterSeconds int64        `json:"retry_after_seconds,omitempty"`
}

type wireAction struct {
	ID           *string `json:"id"`
	TriggerSeq   *int64  `json:"trigger_seq"`
	AppliedSeq   *int64  `json:"applied_seq"`
	Code         string  `json:"action"`
	Scope        string  `json:"scope,omitempty"`
	Count        int64   `json:"count"`
	Lossy        bool    `json:"lossy"`
	Learned      bool    `json:"learned"`
	Late         bool    `json:"late,omitempty"`
	Family       string  `json:"family,omitempty"`
	Protected    string  `json:"protected,omitempty"`
	Carrier      string  `json:"carrier,omitempty"`
	Reason       string  `json:"reason,omitempty"`
	GrantVersion int64   `json:"grant_version,omitempty"`
	GrantPhase   string  `json:"grant_phase,omitempty"`
	RuleVersion  int64   `json:"rule_version,omitempty"`
}

type wireShadow struct {
	Seq         *int64 `json:"seq"`
	Policy      string `json:"policy"`
	Would       string `json:"would"`
	RuleVersion int64  `json:"rule_version,omitempty"`
}

type wireOutput struct {
	OpaqueItems           wireCounts `json:"opaque_items"`
	MergeRestored         int64      `json:"merge_restored"`
	MergeIdentityConflict int64      `json:"merge_identity_conflict"`
}

type wireMarkers struct {
	OutputScannable bool   `json:"output_scannable"`
	InHistory       *int64 `json:"in_history"`
	FirstOutput     *int64 `json:"first_output"`
	UserQuoted      *int64 `json:"user_quoted"`
	Indeterminate   *int64 `json:"indeterminate,omitempty"`
}

type wireClassifyDiff struct {
	Seq               *int64 `json:"seq"`
	Platform          string `json:"platform,omitempty"`
	Carrier           string `json:"carrier,omitempty"`
	LegacyVersion     int64  `json:"legacy_version"`
	PolicyVersion     int64  `json:"policy_version"`
	LegacyTakeover    bool   `json:"legacy_takeover"`
	Takeover          bool   `json:"takeover"`
	Kind              string `json:"kind,omitempty"`
	Family            string `json:"family,omitempty"`
	Form              string `json:"form,omitempty"`
	ClientRetry       string `json:"client_retry,omitempty"`
	RetryAfterSeconds int64  `json:"retry_after_seconds,omitempty"`
}

type wireUnknownRejection struct {
	Seq          *int64     `json:"seq"`
	Platform     string     `json:"platform,omitempty"`
	Carrier      string     `json:"carrier,omitempty"`
	HTTPStatus   int64      `json:"http_status"`
	StreamStatus string     `json:"stream_status,omitempty"`
	Code         string     `json:"code,omitempty"`
	CodeLength   int64      `json:"code_len,omitempty"`
	CodeDigest   string     `json:"code_digest,omitempty"`
	Keywords     []string   `json:"keywords"`
	MessageLen   int64      `json:"message_len"`
	BodyPrefix   bool       `json:"body_prefix,omitempty"`
	MessageHash  string     `json:"message_hash,omitempty"`
	UpstreamHost string     `json:"upstream_host_hash,omitempty"`
	Items        wireCounts `json:"items"`
}

type wireLate struct {
	Seq             *int64 `json:"seq"`
	ElapsedMS       int64  `json:"elapsed_ms"`
	PastFixedWindow bool   `json:"past_fixed_window"`
	Builtin         bool   `json:"builtin"`
	CustomPattern   bool   `json:"custom_pattern"`
	Bucket          string `json:"bucket,omitempty"`
	Stage           string `json:"stage"`
	Skip            string `json:"skip,omitempty"`
}

type wireOriginClue struct {
	Seq                *int64 `json:"seq"`
	Protected          string `json:"protected,omitempty"`
	Proof              string `json:"proof"`
	GatePassed         bool   `json:"gate_passed"`
	OriginAccountID    int64  `json:"origin_account_id,omitempty"`
	CandidateAccountID int64  `json:"candidate_account_id,omitempty"`
	WouldWait          bool   `json:"would_wait,omitempty"`
	Would              string `json:"would,omitempty"`
}

type wirePlaintext struct {
	Class   string `json:"class"`
	Applied bool   `json:"applied"`
	Skip    string `json:"skip,omitempty"`
}

type wireChain struct {
	Session string `json:"session,omitempty"`
	Body    string `json:"body,omitempty"`
	Trusted bool   `json:"trusted"`
}

type wireFinal struct {
	Outcome      string   `json:"outcome"`
	Delivery     string   `json:"delivery,omitempty"`
	HTTPStatus   int64    `json:"http_status"`
	StreamStatus nullName `json:"stream_status"`
	Action       string   `json:"action,omitempty"`
	Behavior     string   `json:"behavior,omitempty"`
	RuleVersion  int64    `json:"rule_version,omitempty"`
	Child        bool     `json:"child,omitempty"`
	Rejected     bool     `json:"rejected"`
}

type wireRecord struct {
	V                 int64                  `json:"v"`
	Record            string                 `json:"record"`
	Platform          string                 `json:"platform,omitempty"`
	In                *wireCensus            `json:"in"`
	InState           string                 `json:"in_state,omitempty"`
	SessionSource     string                 `json:"session_source,omitempty"`
	Assignments       []wireAssignment       `json:"assignments,omitempty"`
	NotSent           int64                  `json:"not_sent"`
	Dispatch          []wireDispatch         `json:"dispatch"`
	Rejections        []wireRejection        `json:"rejections"`
	Actions           []wireAction           `json:"actions"`
	Shadow            []wireShadow           `json:"shadow"`
	Out               wireOutput             `json:"out"`
	Markers           *wireMarkers           `json:"markers,omitempty"`
	Placeholders      wireCounts             `json:"placeholders"`
	ClassifyMatches   []wireClassifyDiff     `json:"classify_match,omitempty"`
	UnknownRejections []wireUnknownRejection `json:"unknown_rejection,omitempty"`
	ClassifyDiffs     []wireClassifyDiff     `json:"classify_diff,omitempty"`
	LateSignatures    []wireLate             `json:"late_signature,omitempty"`
	OriginClues       []wireOriginClue       `json:"origin_clues,omitempty"`
	Plaintext         *wirePlaintext         `json:"plaintext,omitempty"`
	Continuation      []string               `json:"continuation,omitempty"`
	Chain             *wireChain             `json:"chain,omitempty"`
	Final             *wireFinal             `json:"final,omitempty"`
	Dropped           int64                  `json:"dropped,omitempty"`
	Invalid           int64                  `json:"invalid,omitempty"`
}

// Validation helpers. known checks an enumeration value: empty is allowed
// only where the field is optional.

func known[T enumValue](reg registry[T], s string, optional bool) bool {
	if s == "" {
		return optional
	}
	_, ok := reg.parse(s)
	return ok
}

func inRange(n, lo, hi int64) bool { return n >= lo && n <= hi }

func count(n int64) bool { return inRange(n, 0, MaxCount) }

func optCount(p *int64) bool { return p == nil || count(*p) }

func seqRef(p *int64) bool { return p == nil || inRange(*p, 0, maxJSONSafeInt) }

var (
	hex32 = regexp.MustCompile(`^[0-9a-f]{32}$`)
	hex8  = regexp.MustCompile(`^[0-9a-f]{8}$`)
	actID = regexp.MustCompile(`^a[1-9][0-9]{0,8}$`)
)

func digestHex(s string) bool { return s == "" || hex32.MatchString(s) }

func counts[T countable](reg registry[T], c wireCounts) bool {
	if len(c) > maxCountKeys {
		return false
	}
	for k, n := range c {
		if !known(reg, k, false) || !count(int64(n)) {
			return false
		}
	}
	return true
}

// trimZero drops zero counts, as Counts writes only non-zero ones.
func (c wireCounts) trimZero() wireCounts {
	out := wireCounts{}
	for k, n := range c {
		if n != 0 {
			out[k] = n
		}
	}
	return out
}

func indices(idx []int64) bool {
	if len(idx) > maxConvIndices {
		return false
	}
	for _, i := range idx {
		if !inRange(i, 0, maxLocatorIndex) {
			return false
		}
	}
	return true
}

func (w *wireRecord) valid() bool {
	if w.V != SchemaVersion || !known(recordStates, w.Record, false) || !known(platforms, w.Platform, true) ||
		!known(censusStates, w.InState, true) || !known(sessionSources, w.SessionSource, true) ||
		!count(w.NotSent) || !count(w.Dropped) || !count(w.Invalid) {
		return false
	}
	if w.In != nil {
		if !counts(categories, w.In.items) || !counts(protectedSlots, w.In.protected) {
			return false
		}
		w.In.items, w.In.protected = w.In.items.trimZero(), w.In.protected.trimZero()
		if w.InState != "" {
			w.In.protected, w.In.unreported = nil, true
		}
	}
	if len(w.Assignments) > MaxAssignments || len(w.Dispatch) > MaxDispatches || len(w.Rejections) > MaxRejections ||
		len(w.Actions) > MaxActions || len(w.Shadow) > MaxShadows || len(w.ClassifyDiffs) > MaxClassifyDiffs ||
		len(w.ClassifyMatches) > MaxClassifyMatches || len(w.UnknownRejections) > MaxUnknownRejections ||
		len(w.LateSignatures) > MaxLateSignatures || len(w.OriginClues) > MaxOriginClues ||
		len(w.Continuation) > MaxContinuationFailures {
		return false
	}
	for i := range w.Assignments {
		a := &w.Assignments[i]
		e, ok := experiments.parse(a.Experiment)
		if !ok || !known(buckets, a.Bucket, false) || !inRange(a.RuleVersion, 1, MaxCount) {
			return false
		}
		a.Behavior = e.Behavior().String() // derived, as the recorder does
	}
	for i := range w.Dispatch {
		if !w.Dispatch[i].valid() {
			return false
		}
	}
	for i := range w.Rejections {
		if !w.Rejections[i].valid() {
			return false
		}
	}
	for i := range w.Actions {
		if !w.Actions[i].valid() {
			return false
		}
	}
	for _, s := range w.Shadow {
		if !seqRef(s.Seq) || !known(shadowPolicies, s.Policy, false) || !known(woulds, s.Would, false) ||
			!inRange(s.RuleVersion, 0, MaxCount) {
			return false
		}
	}
	if !counts(categories, w.Out.OpaqueItems) || !count(w.Out.MergeRestored) || !count(w.Out.MergeIdentityConflict) {
		return false
	}
	w.Out.OpaqueItems = w.Out.OpaqueItems.trimZero()
	if m := w.Markers; m != nil {
		if !optCount(m.InHistory) || !optCount(m.FirstOutput) || !optCount(m.UserQuoted) || !optCount(m.Indeterminate) {
			return false
		}
		if !m.OutputScannable {
			m.InHistory, m.FirstOutput, m.UserQuoted = nil, nil, nil
		}
		if !m.OutputScannable || m.Indeterminate != nil && *m.Indeterminate == 0 {
			m.Indeterminate = nil
		}
	}
	if !counts(placeholderKinds, w.Placeholders) {
		return false
	}
	w.Placeholders = w.Placeholders.trimZero()
	for _, entries := range [][]wireClassifyDiff{w.ClassifyDiffs, w.ClassifyMatches} {
		for _, d := range entries {
			if !d.valid() {
				return false
			}
		}
	}
	for i := range w.UnknownRejections {
		if !w.UnknownRejections[i].valid() {
			return false
		}
	}
	for _, l := range w.LateSignatures {
		if !seqRef(l.Seq) || !inRange(l.ElapsedMS, 0, maxElapsedMS) || !known(buckets, l.Bucket, true) ||
			!known(lateStages, l.Stage, false) || !known(lateSkips, l.Skip, true) {
			return false
		}
	}
	for _, c := range w.OriginClues {
		if !seqRef(c.Seq) || !known(protectedSlots, c.Protected, true) || !known(originProofs, c.Proof, false) ||
			!inRange(c.OriginAccountID, 0, maxJSONSafeInt) || !inRange(c.CandidateAccountID, 0, maxJSONSafeInt) ||
			!known(woulds, c.Would, true) {
			return false
		}
	}
	if p := w.Plaintext; p != nil {
		if !known(plaintextClasses, p.Class, false) || !known(plaintextSkips, p.Skip, true) || p.Applied && p.Skip != "" {
			return false
		}
	}
	for _, f := range w.Continuation {
		if !known(continuationFailures, f, false) {
			return false
		}
	}
	if c := w.Chain; c != nil {
		if !digestHex(c.Session) || !digestHex(c.Body) {
			return false
		}
		c.Trusted = c.Trusted && c.Session != ""
	}
	if f := w.Final; f != nil {
		if !known(finalOutcomes, f.Outcome, false) || !known(deliveries, f.Delivery, true) ||
			!inRange(f.HTTPStatus, 0, 999) || !known(streamStatuses, string(f.StreamStatus), true) ||
			!known(actionCodes, f.Action, true) || !known(behaviors, f.Behavior, true) ||
			!inRange(f.RuleVersion, 0, MaxCount) {
			return false
		}
	}
	return true
}

func (d wireClassifyDiff) valid() bool {
	return seqRef(d.Seq) && known(platforms, d.Platform, true) && known(carriers, d.Carrier, true) &&
		inRange(d.LegacyVersion, 0, MaxCount) && inRange(d.PolicyVersion, 0, MaxCount) &&
		known(kinds, d.Kind, true) && known(families, d.Family, true) && known(forms, d.Form, true) &&
		known(clientRetries, d.ClientRetry, true) && inRange(d.RetryAfterSeconds, 0, maxRetryAfterSeconds)
}

func (u *wireUnknownRejection) valid() bool {
	if !seqRef(u.Seq) || !known(platforms, u.Platform, true) || !known(carriers, u.Carrier, true) ||
		!inRange(u.HTTPStatus, 0, 999) || !known(streamStatuses, u.StreamStatus, true) || !known(errorCodes, u.Code, true) ||
		!inRange(u.CodeLength, 0, maxJSONSafeInt) || !inRange(u.MessageLen, 0, maxJSONSafeInt) ||
		!digestHex(u.CodeDigest) || !digestHex(u.MessageHash) || !digestHex(u.UpstreamHost) ||
		len(u.Keywords) == 0 || len(u.Keywords) > len(keywords.all) || !counts(categories, u.Items) {
		return false
	}
	var seen KeywordSet
	for _, name := range u.Keywords {
		keyword, ok := keywords.parse(name)
		if !ok || seen.Has(keyword) {
			return false
		}
		seen.bits |= 1 << keywords.ordinal(keyword)
	}
	u.Items = u.Items.trimZero()
	return true
}

func (d *wireDispatch) valid() bool {
	if !inRange(d.Seq, 1, maxJSONSafeInt) || !inRange(d.AccountID, 0, maxJSONSafeInt) ||
		d.CV8 != nil && !hex8.MatchString(*d.CV8) || !known(sentStates, d.Sent, false) || !count(d.Receipts) ||
		!known(censusStates, d.OutState, true) || !counts(preSteps, d.Pre) || len(d.Applied) > MaxAppliedPerDispatch ||
		len(d.Conv) > MaxConvPerDispatch || !inRange(d.HTTPStatus, 0, 999) ||
		!known(streamStatuses, string(d.StreamStatus), true) || !known(dispatchOutcomes, string(d.Outcome), true) ||
		!known(deliveries, string(d.Delivery), true) || !digestHex(d.UpstreamRequestID) {
		return false
	}
	if d.OutState == CensusUnknown.String() {
		d.Out = nil
	} else {
		if d.Out == nil {
			d.Out = &wireCounts{}
		}
		if !counts(categories, *d.Out) {
			return false
		}
		trimmed := d.Out.trimZero()
		d.Out = &trimmed
	}
	if d.VendorDropped != nil {
		if !counts(categories, *d.VendorDropped) {
			return false
		}
		trimmed := d.VendorDropped.trimZero()
		d.VendorDropped = &trimmed
	}
	d.Pre = d.Pre.trimZero()
	if d.Applied == nil {
		d.Applied = []string{}
	}
	for _, id := range d.Applied {
		if !actID.MatchString(id) {
			return false
		}
	}
	if d.Conv == nil {
		d.Conv = []wireConversion{}
	}
	for _, c := range d.Conv {
		f, ok := convFields.parse(c.Field)
		if !ok || !known(convActions, c.Action, false) || !indices(c.Idx) || len(c.Idx) != 0 && len(c.Idx) != f.Slots() {
			return false
		}
	}
	return true
}

func (r *wireRejection) valid() bool {
	if !seqRef(r.Seq) || !known(platforms, r.Platform, true) || !known(kinds, r.Kind, false) ||
		!known(families, r.Family, true) || !known(forms, r.Form, true) || !known(carriers, r.Carrier, true) ||
		!inRange(r.HTTPStatus, 0, 999) || !known(streamStatuses, string(r.StreamStatus), true) ||
		!known(deliveries, r.Delivery, true) || !known(protectedSlots, r.Protected, true) ||
		!known(errorCodes, r.Code, true) || !known(templateIDs, r.Template, true) ||
		!known(permissions, r.Permission, true) || !known(attributions, r.Attribution, true) ||
		!known(clientRetries, r.ClientRetry, true) || !inRange(r.RetryAfterSeconds, 0, maxRetryAfterSeconds) {
		return false
	}
	if l := r.Locator; l != nil {
		if !known(locatorSources, string(l.Source), false) || !known(positions, l.Position, true) ||
			len(l.Idx) > maxLocatorIndices || !digestHex(l.Item) {
			return false
		}
		for _, i := range l.Idx {
			if !inRange(i, 0, maxLocatorIndex) {
				return false
			}
		}
	}
	return true
}

func (a *wireAction) valid() bool {
	code, ok := actionCodes.parse(a.Code)
	if !ok || a.ID == nil || !actID.MatchString(*a.ID) || !seqRef(a.TriggerSeq) || !seqRef(a.AppliedSeq) ||
		!known(actionScopes, a.Scope, true) || !count(a.Count) || !known(families, a.Family, true) ||
		!known(protectedSlots, a.Protected, true) || !known(noticeCarriers, a.Carrier, true) ||
		!known(actionReasons, a.Reason, true) || !inRange(a.GrantVersion, 0, maxJSONSafeInt) ||
		!known(grantPhases, a.GrantPhase, true) || !inRange(a.RuleVersion, 0, MaxCount) {
		return false
	}
	a.Lossy = code.Lossy() // derived, as the recorder does
	return true
}
