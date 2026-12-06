package opaquestate

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"strconv"
	"sync/atomic"
	"unicode/utf8"
)

// Locating a rejected item has three contracts, each with its own evidence
// and its own source label; a label is never stronger than the evidence
// behind it:
//
//  1. Named ID (VerifyNamedID): the upstream error named an item ID
//     (NamedItemFromError). Exactly one item of the dispatch body carries
//     that ID, the item proves the family (see evidence.go) and an index the
//     error also gave points at the same item. The result is
//     NegativeEvidence, the only value that may back learned=true
//     (Recorder.RecordLearnedAction) or a negative-evidence write. Source
//     named_id. It is learning grade: it also requires the very body slice
//     the dispatch started with, the dispatch's account and full credential,
//     a trusted tenant, a body that passes a full JSON and UTF-8 check within
//     MaxLearnBodyBytes and, for an index, a single-level input[i]; anything
//     it cannot establish yields no evidence.
//  2. Named index (LocationCandidate.Verify, VerifyMissing): the error named
//     a position. Verification proves only that the position exists in the
//     dispatch body and that the item there proves the family. Source
//     named_index; never evidence for learning.
//  3. Weak candidate (SoleCandidate): nothing usable was named; the
//     dispatch body is searched and exactly one item proves the family.
//     Source sole_candidate (or unmatched_name when a named ID is absent from
//     the body). Diagnostics only.
//
// Every verified Locator is bound to the dispatch it was verified against
// (the recorder, the dispatch sequence number and the family); a recorder
// refuses a Locator of another dispatch. A Locator that did not come from a
// verification has no position: the zero value, or SourceLocator(LocatorNone).

// DispatchRoot says where the logical request sits in the bytes a dispatch
// actually sent: the request object itself, or a transport envelope around
// it. Verification reads the request inside the envelope the transport
// really uses, and nowhere else.
type DispatchRoot struct {
	_ tag[DispatchRoot]
	enum
}

var (
	// DispatchRootRequest: the body is the request object (HTTP).
	DispatchRootRequest = DispatchRoot{enum: enum{"request"}}
	// DispatchRootWSResponseCreate: a Responses WebSocket frame
	// {"type":"response.create",...}; the request is its "response" object
	// when it has one, the frame itself otherwise.
	DispatchRootWSResponseCreate = DispatchRoot{enum: enum{"ws_response_create"}}
	// DispatchRootGeminiRequest: an envelope {"request":{...},...} around a
	// Gemini request (the internal v1 wrapper of the Antigravity path).
	DispatchRootGeminiRequest = DispatchRoot{enum: enum{"gemini_request"}}
)

var dispatchRoots = newRegistry(DispatchRootRequest, DispatchRootWSResponseCreate, DispatchRootGeminiRequest)

func DispatchRoots() []DispatchRoot                   { return dispatchRoots.list() }
func ParseDispatchRoot(s string) (DispatchRoot, bool) { return dispatchRoots.parse(s) }

// DispatchBody is the body of one actual dispatch of the turn pinned to a
// context, as the verification functions read it. Build it with Dispatched
// (or DispatchedIn) right where the rejection is handled; it is not kept. It
// never prints or serializes the body.
type DispatchBody struct {
	rec        uint64 // the recorder that issued seq
	seq        int
	body       []byte
	root       DispatchRoot
	tenant     TenantDigester
	account    int64
	credential CredentialDigest
	sameBody   bool // body is the very slice the dispatch started with
}

// sentFacts is what a recorder knows about one of its dispatches.
type sentFacts struct {
	rec        uint64
	account    int64
	credential CredentialDigest
	sameBody   bool
}

// Dispatched is DispatchedIn with DispatchRootRequest: body is the request
// object itself.
func Dispatched(ctx context.Context, seq int, body []byte) DispatchBody {
	return DispatchedIn(ctx, seq, body, DispatchRootRequest)
}

// DispatchedIn binds body, the bytes actually sent by dispatch seq, to the
// recorder and the tenant digester pinned to ctx; root says where the
// request sits in those bytes. It is unusable (every verification fails)
// when ctx has no recorder, seq is not a dispatch that recorder issued or
// root is not a declared value. Named-ID verification further needs body to
// be the very slice passed in DispatchStart.Body when the dispatch started
// (same array and length; the caller must not modify it in place after
// sending), and the dispatch's AccountID and Credential; without them the
// diagnostic contracts still work, but no NegativeEvidence is produced.
func DispatchedIn(ctx context.Context, seq int, body []byte, root DispatchRoot) DispatchBody {
	b := BindingFromContext(ctx)
	if b == nil || !dispatchRoots.valid(root) {
		return DispatchBody{}
	}
	f, ok := b.OpaqueRecorder().dispatchFacts(seq, body)
	if !ok {
		return DispatchBody{}
	}
	return DispatchBody{rec: f.rec, seq: seq, body: body, root: root, tenant: b.OpaqueDigester(),
		account: f.account, credential: f.credential, sameBody: f.sameBody}
}

// IsZero reports whether the body is unusable.
func (d DispatchBody) IsZero() bool { return d.rec == 0 }

// Seq returns the dispatch the body belongs to.
func (d DispatchBody) Seq() SeqRef { return SeqRef(d.seq) }

// Root returns where the request sits in the body.
func (d DispatchBody) Root() DispatchRoot { return d.root }

// Format prints a placeholder for every verb: the body never prints.
func (d DispatchBody) Format(f fmt.State, verb rune) {
	placeholder(f, verb, "opaquestate.DispatchBody")
}

// MarshalJSON writes null: the body is never serialized.
func (d DispatchBody) MarshalJSON() ([]byte, error) { return []byte("null"), nil }

// learnable reports whether named-ID evidence may come from this body: the
// body is the one the dispatch started with, and the dispatch's account,
// full credential and trusted tenant are known.
func (d DispatchBody) learnable() bool {
	return !d.IsZero() && d.sameBody && d.account > 0 && !d.credential.IsZero() && d.tenant.Usable()
}

func (d DispatchBody) scan() (*jsonScan, bool) {
	if d.IsZero() || len(d.body) == 0 || len(d.body) > MaxVerifyBodyBytes {
		return nil, false
	}
	return newJSONScan(d.body), true
}

func (d DispatchBody) locator(source LocatorSource, position Position, idx []int, family Family, item Digest) Locator {
	l := Locator{source: source, position: position, n: len(idx), item: item, rec: d.rec, seq: d.seq, family: family}
	copy(l.idx[:], idx)
	return l
}

// placeholder writes name for any verb (name{} for %#v).
func placeholder(f fmt.State, verb rune, name string) {
	if verb == 'v' && f.Flag('#') {
		name += "{}"
	}
	_, _ = io.WriteString(f, name)
}

// NamedItem is an item ID an upstream error named. It is evidence for
// VerifyNamedID only: it has no exported form, prints as a placeholder and
// is never written anywhere.
type NamedItem struct{ id string }

// maxNamedItemLength bounds a named ID; longer values are not item IDs.
const maxNamedItemLength = 256

// IsZero reports whether no item ID was named.
func (n NamedItem) IsZero() bool { return n.id == "" }

// String never returns the ID.
func (n NamedItem) String() string { return "opaquestate.NamedItem" }

// GoString never returns the ID.
func (n NamedItem) GoString() string { return "opaquestate.NamedItem{}" }

// Format prints a placeholder for every verb (%d, %x and %q included).
func (n NamedItem) Format(f fmt.State, verb rune) { placeholder(f, verb, "opaquestate.NamedItem") }

// MarshalJSON writes null: a named ID is never serialized.
func (n NamedItem) MarshalJSON() ([]byte, error) { return []byte("null"), nil }

// NegativeEvidence proves that the item an upstream error named by ID is
// exactly one item of the dispatch that received the error, of the family
// the rejection concerns, verified on the very bytes that dispatch started
// with. Only VerifyNamedID produces it. It is the only input that records
// learned=true (Recorder.RecordLearnedAction), and it is single use: one
// value (and its copies) backs one learned action. It carries everything a
// negative-evidence store keys an entry by (Key). It is bound to its
// dispatch.
//
// It shows that the upstream claims to reject that item; the gateway cannot
// independently confirm that the upstream reported its real reason.
type NegativeEvidence struct {
	loc        Locator
	tenant     int64
	account    int64
	credential CredentialDigest
	serial     uint64 // single-use identity of this evidence and its copies
	facts      itemFacts
}

// itemFacts are what replaceability needs to know about the named item in
// the dispatch body.
type itemFacts struct {
	checkpoint bool // a compaction item with no later compaction item: the checkpoint
	dependent  bool // a reasoning item an identified message or call right after it depends on
	singlePart bool // the container holds exactly one encrypted part
}

// evidenceSerials numbers evidence, so a recorder can refuse a second use.
var evidenceSerials atomic.Uint64

// IsZero reports whether there is no evidence.
func (e NegativeEvidence) IsZero() bool {
	return e.loc.source != LocatorNamedID || e.loc.rec == 0 || e.serial == 0
}

// Locator returns the rejection's locator (source named_id, the item's
// input position and its tenant-scoped item digest).
func (e NegativeEvidence) Locator() Locator { return e.loc }

// Item returns the tenant-scoped DomainItemID digest of the named item. It
// is one dimension of the store key, not the key: see Key.
func (e NegativeEvidence) Item() Digest { return e.loc.item }

// Seq returns the dispatch that received the rejection.
func (e NegativeEvidence) Seq() SeqRef { return SeqRef(e.loc.seq) }

// Family returns the family the evidence was verified for.
func (e NegativeEvidence) Family() Family { return e.loc.family }

// AccountID returns the account the dispatch was sent with.
func (e NegativeEvidence) AccountID() int64 { return e.account }

// Credential returns the full credential digest the dispatch started with.
func (e NegativeEvidence) Credential() CredentialDigest { return e.credential }

// Key returns every dimension a negative-evidence store keys an entry by:
// the trusted tenant, the account, the full credential version of the
// dispatch, the tenant-scoped item digest and the family. An item digest
// alone is not a key: the same item ID in one tenant says nothing about
// another account or credential.
func (e NegativeEvidence) Key() EvidenceKey {
	if e.IsZero() {
		return EvidenceKey{}
	}
	return EvidenceKey{tenant: e.tenant, account: e.account, credential: e.credential, item: e.loc.item,
		family: e.loc.family}
}

// EvidenceKey is the key of one negative-evidence entry (NegativeEvidence.Key).
// It is comparable, so it can key a map; its fields are read-only, so a key
// comes only from evidence.
type EvidenceKey struct {
	tenant     int64
	account    int64
	credential CredentialDigest
	item       Digest
	family     Family
}

// IsZero reports whether there is no key.
func (k EvidenceKey) IsZero() bool { return k.item.IsZero() }

// Tenant returns the authenticated API key the item digest is scoped to.
func (k EvidenceKey) Tenant() int64 { return k.tenant }

// AccountID returns the account.
func (k EvidenceKey) AccountID() int64 { return k.account }

// Credential returns the full credential digest.
func (k EvidenceKey) Credential() CredentialDigest { return k.credential }

// Item returns the tenant-scoped item digest.
func (k EvidenceKey) Item() Digest { return k.item }

// Family returns the family.
func (k EvidenceKey) Family() Family { return k.family }

// Replaceable reports whether the item ev names is replaceable content that
// may be learned, given protected, the protected slots of its turn (the
// census the turn recorded). Only these families can be:
//
//	reasoning, grok_reasoning  unless an identified message or call right
//	                           after it depends on it (a required companion)
//	compaction                 unless it is the last compaction item of the
//	                           dispatch (the checkpoint)
//	agent_message,             only when the turn has no current-task slot
//	function_output            and the container holds one encrypted part
//
// collab_call, other_encrypted (collaboration call arguments and message
// ciphertext are irreplaceable) and every family outside input items are
// never replaceable. Recorder.RecordLearnedAction applies this itself; a
// store writer that has no recorder decision must not write.
func Replaceable(ev NegativeEvidence, protected ProtectedCounts) bool {
	if ev.IsZero() {
		return false
	}
	switch ev.loc.family {
	case FamilyReasoning, FamilyGrokReasoning:
		return !ev.facts.dependent
	case FamilyCompaction:
		return !ev.facts.checkpoint
	case FamilyAgentMessage, FamilyFunctionOutput:
		return ev.facts.singlePart && protected.Get(ProtectedCurrentTask) == 0
	}
	return false
}

// LocationCandidate is an unverified structural position: parsed from an
// upstream error (ParamProjection.Candidate) or chosen by the caller
// (NewLocationCandidate). It is not persistable: it has no exported fields
// and carries no number into JSON.
type LocationCandidate struct {
	position  Position
	idx       [maxLocatorIndices]int
	n         int
	uncertain bool // a position was given but could not be interpreted
}

// NewLocationCandidate builds a candidate the caller found itself. The
// shapes are input[i], input[i].content[j], messages.{i}.content.{j} and
// contents[i].parts[j]; indices are 0-1000000. Anything else is refused.
func NewLocationCandidate(position Position, indices ...int) (LocationCandidate, bool) {
	if !locationShape(position, len(indices)) {
		return LocationCandidate{}, false
	}
	c := LocationCandidate{position: position, n: len(indices)}
	for i, v := range indices {
		if v < 0 || v > maxLocatorIndex {
			return LocationCandidate{}, false
		}
		c.idx[i] = v
	}
	return c, true
}

func locationShape(position Position, n int) bool {
	switch position {
	case PositionInputItem:
		return n == 1 || n == 2
	case PositionMessageContent, PositionGeminiPart:
		return n == 2
	}
	return false
}

// IsZero reports whether there is no usable candidate (none was given, or
// the one given could not be interpreted: see Uncertain).
func (c LocationCandidate) IsZero() bool { return c.n == 0 }

// Uncertain reports whether the error gave a position that could not be
// interpreted (ParamProjection.Candidate of an unknown_shape param). It is
// not "no position": named-ID verification yields no evidence with it.
func (c LocationCandidate) Uncertain() bool { return c.uncertain }

// Position returns the candidate's position type.
func (c LocationCandidate) Position() Position { return c.position }

// Indices returns a copy of the unverified indices.
func (c LocationCandidate) Indices() []int { return append([]int(nil), c.idx[:c.n]...) }

// Verify is the named-index contract: it checks that the candidate's
// position exists in the dispatch body and that the final layer it names
// (the input item, its content part, the Claude block or the Gemini part)
// proves family by its type and its ciphertext or signature field (see
// evidence.go). It returns a Locator with source named_index bound to the
// dispatch; false records no position. It does not prove which item the
// upstream meant beyond the index, so it never backs learning.
func (c LocationCandidate) Verify(sent DispatchBody, family Family) (Locator, bool) {
	return c.verify(sent, family, false)
}

// VerifyMissing is Verify for a rejection that reports a missing signature:
// the block or part at the position must be one that carries a signature
// and lack it (claude_thinking: a thinking block without a signature;
// gemini_signature: a functionCall part without a thoughtSignature). Other
// families have no missing-field form and are refused.
func (c LocationCandidate) VerifyMissing(sent DispatchBody, family Family) (Locator, bool) {
	return c.verify(sent, family, true)
}

func (c LocationCandidate) verify(sent DispatchBody, family Family, missing bool) (Locator, bool) {
	if c.IsZero() || !locationShape(c.position, c.n) {
		return Locator{}, false
	}
	s, ok := sent.scan()
	if !ok {
		return Locator{}, false
	}
	proven := false
	switch c.position {
	case PositionInputItem:
		if missing {
			return Locator{}, false
		}
		want := -1
		if c.n == 2 {
			want = c.idx[1]
		}
		ok = s.member(sent.root, "input", func(v int) (int, bool) {
			return s.array(v, func(n, v int) (int, bool) {
				if n != c.idx[0] {
					return s.skipValue(v)
				}
				var it respItem
				end, ok := s.respItem(v, want, &it)
				if c.n == 2 {
					proven = inputPartEvidence(family, &it)
				} else {
					proven = inputItemEvidence(family, &it)
				}
				return end, ok
			})
		})
	case PositionMessageContent:
		ok = s.member(sent.root, "messages", func(v int) (int, bool) {
			return s.array(v, func(n, v int) (int, bool) {
				if n != c.idx[0] || !s.at(v, '{') {
					return s.skipValue(v)
				}
				return s.claudeBlocks(v, func(j int, b *blockFacts) {
					if j == c.idx[1] {
						proven = (!missing && claudeEvidence(family, b)) || (missing && claudeMissing(family, b))
					}
				})
			})
		})
	case PositionGeminiPart:
		ok = s.member(sent.root, "contents", func(v int) (int, bool) {
			return s.array(v, func(n, v int) (int, bool) {
				if n != c.idx[0] || !s.at(v, '{') {
					return s.skipValue(v)
				}
				return s.geminiParts(v, func(j int, p *geminiFacts) {
					if j == c.idx[1] {
						proven = (!missing && geminiEvidence(family, p)) || (missing && geminiMissing(family, p))
					}
				})
			})
		})
	}
	if !ok || !proven {
		return Locator{}, false
	}
	return sent.locator(LocatorNamedIndex, c.position, c.idx[:c.n], family, Digest{}), true
}

// VerifyNamedID is the named-ID contract, at learning grade. named is the
// item ID the upstream error named (NamedItemFromError); index is a position
// the same error gave, or the zero candidate. It succeeds only when all of
// these hold, and yields no evidence whenever one cannot be established:
//
//   - the body is the very slice the dispatch started with, and the
//     dispatch's account, full credential and trusted tenant are known
//     (DispatchedIn);
//   - the body is at most MaxLearnBodyBytes, valid UTF-8 and valid JSON
//     (encoding/json.Valid), before the in-place walk;
//   - exactly one top-level input item of the request (inside the envelope
//     the body's root names) carries the ID, compared decoded and exactly;
//     an item with a repeated ID key makes the whole match ambiguous;
//   - that item proves family (see evidence.go), with no registered field
//     repeated in it;
//   - index, when given, is a single-level input[i] that points at the same
//     item; a two-level input[i].content[j], another protocol's position or
//     a position the error gave but that could not be interpreted
//     (LocationCandidate.Uncertain) yields no evidence.
//
// The item digest is computed here, with the tenant digester of the
// dispatch's turn; the evidence also carries the account, the credential
// and what Replaceable needs to know about the item.
func VerifyNamedID(sent DispatchBody, family Family, named NamedItem, index LocationCandidate) (NegativeEvidence, bool) {
	if named.IsZero() || !inputFamily(family) || !sent.learnable() {
		return NegativeEvidence{}, false
	}
	if index.uncertain || (!index.IsZero() && (index.position != PositionInputItem || index.n != 1)) {
		return NegativeEvidence{}, false
	}
	if len(sent.body) > MaxLearnBodyBytes || !utf8.Valid(sent.body) || !json.Valid(sent.body) {
		return NegativeEvidence{}, false
	}
	s, ok := sent.scan()
	if !ok {
		return NegativeEvidence{}, false
	}
	matches, at, ambiguous := 0, -1, false
	var found, next respItem
	nextSeen, laterCompaction := false, false
	ok = s.member(sent.root, "input", func(v int) (int, bool) {
		return s.array(v, func(n, v int) (int, bool) {
			var it respItem
			end, ok := s.respItem(v, -1, &it)
			if it.keys.dup && it.keys.seen&keyID != 0 {
				ambiguous = true // an item with two IDs could be either
			}
			if matches > 0 && n == at+1 {
				next, nextSeen = it, true
			}
			if matches > 0 && n > at && compactionType(it.typ) && it.encrypted == fieldValid && !it.keys.dup {
				laterCompaction = true
			}
			if it.hasID() && rawEqual(it.id, named.id) {
				matches++
				at, found = n, it
				nextSeen, laterCompaction = false, false
			}
			return end, ok
		})
	})
	if !ok || ambiguous || matches != 1 || !inputItemEvidence(family, &found) {
		return NegativeEvidence{}, false
	}
	if !index.IsZero() && index.idx[0] != at {
		return NegativeEvidence{}, false
	}
	item := sent.tenant.Sum(DomainItemID, StringPart(named.id))
	if item.IsZero() {
		return NegativeEvidence{}, false
	}
	facts := itemFacts{
		checkpoint: compactionType(found.typ) && !laterCompaction,
		dependent:  found.typ == "reasoning" && nextSeen && dependsOnPrevious(&next),
		singlePart: (found.typ == "agent_message" && found.contentEnc == 1) ||
			(found.typ == "function_call_output" && found.outputEnc == 1),
	}
	return NegativeEvidence{loc: sent.locator(LocatorNamedID, PositionInputItem, []int{at}, family, item),
		tenant: sent.tenant.Tenant(), account: sent.account, credential: sent.credential,
		serial: evidenceSerials.Add(1), facts: facts}, true
}

// dependsOnPrevious reports whether an input item may need the reasoning
// item right before it: an item that carries an ID (a message or call the
// upstream identifies, or any item whose ID could not be read cleanly) can
// lose its required predecessor when that reasoning item is removed, so the
// reasoning item is treated as a required companion. Another reasoning item
// needs no predecessor.
func dependsOnPrevious(it *respItem) bool {
	return it.typ != "reasoning" && it.idState != fieldAbsent
}

// SoleCandidate is the weak contract: it counts the items of the dispatch
// body that prove family and, when there is exactly one, returns its
// position with source sole_candidate, or unmatched_name when named is an
// ID absent from the body. The result is diagnostic only: it is never
// evidence for learning. It returns false when there is no single candidate
// or when named is in the body (a named ID that VerifyNamedID could not
// prove points at that item, not at a guess). For a named ID absent from the
// body without a single candidate, the returned Locator still records source
// unmatched_name and the named ID's tenant digest (position item_digest).
func SoleCandidate(sent DispatchBody, family Family, named NamedItem) (Locator, bool) {
	s, ok := sent.scan()
	if !ok {
		return Locator{}, false
	}
	count, namedFound := 0, false
	var at [2]int
	position := familyPosition(family)
	switch position {
	case PositionInputItem:
		ok = s.member(sent.root, "input", func(v int) (int, bool) {
			return s.array(v, func(n, v int) (int, bool) {
				var it respItem
				end, ok := s.respItem(v, -1, &it)
				if !named.IsZero() && it.hasID() && rawEqual(it.id, named.id) {
					namedFound = true
				}
				if inputItemEvidence(family, &it) {
					count++
					at[0] = n
				}
				return end, ok
			})
		})
	case PositionMessageContent:
		ok = s.member(sent.root, "messages", func(v int) (int, bool) {
			return s.array(v, func(i, v int) (int, bool) {
				if !s.at(v, '{') {
					return s.skipValue(v)
				}
				return s.claudeBlocks(v, func(j int, b *blockFacts) {
					if claudeEvidence(family, b) {
						count++
						at = [2]int{i, j}
					}
				})
			})
		})
	case PositionGeminiPart:
		ok = s.member(sent.root, "contents", func(v int) (int, bool) {
			return s.array(v, func(i, v int) (int, bool) {
				if !s.at(v, '{') {
					return s.skipValue(v)
				}
				return s.geminiParts(v, func(j int, p *geminiFacts) {
					if geminiEvidence(family, p) {
						count++
						at = [2]int{i, j}
					}
				})
			})
		})
	default:
		return Locator{}, false
	}
	if !ok || namedFound {
		return Locator{}, false
	}
	source := LocatorSoleCandidate
	if !named.IsZero() {
		source = LocatorUnmatchedName
	}
	if count == 1 {
		n := 2
		if position == PositionInputItem {
			n = 1
		}
		return sent.locator(source, position, at[:n], family, Digest{}), true
	}
	if named.IsZero() {
		return Locator{}, false
	}
	item := sent.tenant.Sum(DomainItemID, StringPart(named.id))
	if item.IsZero() {
		return sent.locator(source, Position{}, nil, family, Digest{}), false
	}
	return sent.locator(source, PositionItemDigest, nil, family, item), false
}

// inputFamily reports whether family is located among input items.
func inputFamily(f Family) bool { return familyPosition(f) == PositionInputItem }

// familyPosition is the position a family's items are found at (zero when
// the family names no item).
func familyPosition(f Family) Position {
	switch f {
	case FamilyReasoning, FamilyGrokReasoning, FamilyCompaction, FamilyAgentMessage, FamilyFunctionOutput,
		FamilyCollabCall, FamilyOtherEncrypted:
		return PositionInputItem
	case FamilyClaudeThinking, FamilyClaudeSearch:
		return PositionMessageContent
	case FamilyGeminiSignature:
		return PositionGeminiPart
	}
	return Position{}
}

// FamilyItemTypes lists the item or block types a family can locate at a
// position: input item types for input_item, content block types for
// message_content. An empty, non-nil list means any type (other_encrypted
// input items and Gemini parts); nil means the family names nothing there.
// The type is necessary, not sufficient: verification also requires the
// ciphertext or signature field the family is about (see evidence.go).
func FamilyItemTypes(f Family, position Position) []string {
	switch position {
	case PositionInputItem:
		switch f {
		case FamilyReasoning, FamilyGrokReasoning:
			return []string{"reasoning"}
		case FamilyCompaction:
			return []string{"compaction", "compaction_summary", "context_compaction"}
		case FamilyAgentMessage:
			return []string{"agent_message"}
		case FamilyFunctionOutput:
			return []string{"function_call_output"}
		case FamilyCollabCall:
			return []string{"function_call", "custom_tool_call"}
		case FamilyOtherEncrypted:
			return []string{}
		}
	case PositionMessageContent:
		switch f {
		case FamilyClaudeThinking:
			return []string{"thinking", "redacted_thinking"}
		case FamilyClaudeSearch:
			return []string{"web_search_tool_result"}
		}
	case PositionGeminiPart:
		if f == FamilyGeminiSignature {
			return []string{}
		}
	}
	return nil
}

// Locator says where a rejected item is. Only the verification functions
// build one with a position (VerifyNamedID through NegativeEvidence.Locator,
// LocationCandidate.Verify and VerifyMissing, SoleCandidate), and each is
// bound to the recorder, dispatch and family it was verified for:
// Recorder.RecordRejection drops a Locator of another dispatch or family.
// The zero value records nothing; SourceLocator(LocatorNone) records that the
// item could not be located.
type Locator struct {
	source   LocatorSource
	position Position
	idx      [maxLocatorIndices]int
	n        int
	item     Digest
	rec      uint64
	seq      int
	family   Family
}

// SourceLocator records that the item was not located: only LocatorNone is
// accepted. Every other source needs its evidence and comes from a
// verification function; for them SourceLocator returns the zero Locator,
// which records nothing.
func SourceLocator(source LocatorSource) Locator {
	if source != LocatorNone {
		return Locator{}
	}
	return Locator{source: source}
}

// Source returns how the item was located.
func (l Locator) Source() LocatorSource { return l.source }

// Position returns the position type (zero when none).
func (l Locator) Position() Position { return l.position }

// Indices returns a copy of the verified indices.
func (l Locator) Indices() []int { return append([]int(nil), l.idx[:l.n]...) }

// Item returns the item digest (unavailable when none).
func (l Locator) Item() Digest { return l.item }

// Seq returns the dispatch the locator was verified against (0 when none).
func (l Locator) Seq() SeqRef { return SeqRef(l.seq) }

// Family returns the family the locator was verified for (zero when none).
func (l Locator) Family() Family { return l.family }

// IsZero reports whether no locator was recorded.
func (l Locator) IsZero() bool {
	return l.source.IsZero() && l.position.IsZero() && l.n == 0 && l.item.IsZero()
}

// MarshalJSON writes {"source":...,"position":...,"idx":[...],"item":...},
// leaving out an unset position, empty indices and an unavailable digest.
func (l Locator) MarshalJSON() ([]byte, error) {
	out := []byte(`{"source":`)
	src, err := l.source.MarshalJSON()
	if err != nil {
		return nil, err
	}
	out = append(out, src...)
	if !l.position.IsZero() {
		out = append(out, `,"position":`...)
		out = strconv.AppendQuote(out, l.position.name)
	}
	if l.n > 0 {
		out = append(out, `,"idx":[`...)
		for i, v := range l.idx[:l.n] {
			if i > 0 {
				out = append(out, ',')
			}
			out = strconv.AppendInt(out, int64(v), 10)
		}
		out = append(out, ']')
	}
	if !l.item.IsZero() {
		out = append(out, `,"item":"`...)
		out = append(out, l.item.Hex()...)
		out = append(out, '"')
	}
	return append(out, '}'), nil
}
