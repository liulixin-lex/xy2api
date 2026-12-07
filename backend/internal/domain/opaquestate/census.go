package opaquestate

import (
	"bytes"
	"crypto/sha256"
)

// CensusState says how complete a count of opaque items is. The zero value
// is a complete count and is left out of the record.
type CensusState struct {
	_ tag[CensusState]
	enum
}

var (
	// CensusPartial: the counts are lower bounds ("at least N seen"), and
	// no protected slot is reported. The scan stopped at its budget, or an
	// object on a protocol position was ambiguous (a key repeated, also
	// under another spelling, an item ID included) and was not counted.
	CensusPartial = CensusState{enum: enum{"partial"}}
	// CensusUnknown: the body was not counted (bytes not in hand, too large,
	// not JSON (unbalanced brackets included), the logical request not where
	// its root says, a container of the request named twice or holding a
	// shape the protocol does not define); the counts say nothing.
	CensusUnknown = CensusState{enum: enum{"unknown"}}
)

var censusStates = newRegistry(CensusPartial, CensusUnknown)

func CensusStates() []CensusState                   { return censusStates.list() }
func ParseCensusState(s string) (CensusState, bool) { return censusStates.parse(s) }

// Census limits. Counting is one in-place pass over the body: it never
// decodes the body into a tree, never searches the whole text, never
// decodes a value longer than a protocol name, and its allocations do not
// grow with the body. Time is bounded by the caller's Budget: the pass reads
// the clock after every censusBlock bytes and every censusOpsBlock visits,
// and stops (CensusPartial) when the budget is spent. A body beyond
// MaxCensusBodyBytes is CensusUnknown without being read.
const (
	// MaxCensusBodyBytes is the largest body counted: the gateway's text
	// request limit.
	MaxCensusBodyBytes = 32 << 20
	// MaxCensusEntries bounds the array elements and object members one
	// census visits.
	MaxCensusEntries = 1 << 17
	// censusBlock is the most bytes the pass advances between two clock
	// reads; censusOpsBlock the most visits.
	censusBlock    = 32 << 10
	censusOpsBlock = 512
	// maxNameLen is the longest protocol name compared; maxNameRaw the
	// longest raw spelling (every character escaped as \uXXXX) that can
	// still decode to such a name. A longer key or value is not a protocol
	// name and is never decoded.
	maxNameLen = 32
	maxNameRaw = 6 * maxNameLen
	// maxSkipDepth is the deepest nesting a skipped value may have: the
	// brackets of a skipped container are matched on a fixed stack, and a
	// deeper value is not counted (unknown).
	maxSkipDepth = 1024
)

// TakeCensus counts the opaque items of one request body: Responses input
// items, Anthropic message blocks and Gemini parts, of the logical request
// root declares (the same declaration as DispatchedIn: the body itself, the
// request of a response.create frame, or the request of a Gemini envelope).
// Only protocol-defined positions are read; tool arguments, text and user
// JSON are skipped, and no value is kept. platform only decides the category
// of Responses reasoning items (xAI issues its own encrypted reasoning).
// The step runs against budget (nil: nothing is read). The result's State
// says whether the counts are complete.
//
// The same function counts the frozen inbound request and every outbound
// body whose bytes the sender registered, so in and out use one definition.
func TakeCensus(body []byte, platform Platform, root DispatchRoot, budget *Budget) Census {
	var c Census
	if len(body) > MaxCensusBodyBytes {
		c.State = CensusUnknown
		return c
	}
	clk := budget.Step()
	defer clk.Done()
	if clk.Over() {
		c.State = CensusUnknown
		return c
	}
	s := censusScan{b: body, entries: MaxCensusEntries, clk: &clk, platform: platform}
	ok := s.root(&c, root)
	switch {
	case s.exhausted:
		// The counts so far are lower bounds; the protected slots are not
		// known (the tail of the request was not read).
		c.Protected = ProtectedCounts{}
		c.State = CensusPartial
	case !ok:
		c = Census{State: CensusUnknown}
	case s.ambiguous:
		// An ambiguous object was not counted: the counts are lower bounds
		// and no protected slot is reported (the uncounted object may have
		// been one, or may have ended a tail).
		c.Protected = ProtectedCounts{}
		c.State = CensusPartial
	}
	return c
}

// Complete reports whether the counts are exact ("only N"); otherwise they
// are lower bounds ("N seen") or say nothing, and Protected is not reported.
func (c Census) Complete() bool { return c.State.IsZero() }

// censusScan walks one body in place. Every method takes the offset of a
// value and returns the offset just after it; ok is false on malformed
// input, a refused shape, or when the budget ran out (exhausted).
type censusScan struct {
	b         []byte
	entries   int
	ops       int
	checked   int // offset at the latest clock read
	clk       *Clock
	exhausted bool
	ambiguous bool
	platform  Platform
	name      [maxNameLen]byte
	open      [maxSkipDepth / 64]uint64 // object (1) or array (0) per depth of a skipped container
}

// tick accounts for the work up to offset i: it reads the clock once
// censusBlock bytes or censusOpsBlock visits have passed since the latest
// read, and reports false once the budget is spent.
func (s *censusScan) tick(i int) bool {
	if s.exhausted {
		return false
	}
	s.ops++
	if i-s.checked < censusBlock && s.ops < censusOpsBlock {
		return true
	}
	s.checked, s.ops = i, 0
	if s.clk.Over() {
		s.exhausted = true
	}
	return !s.exhausted
}

// visit charges one array element or object member.
func (s *censusScan) visit(i int) bool {
	s.entries--
	if s.entries < 0 {
		s.exhausted = true
		return false
	}
	return s.tick(i)
}

func (s *censusScan) ws(i int) int {
	for i < len(s.b) {
		switch s.b[i] {
		case ' ', '\t', '\n', '\r':
			i++
			if i-s.checked >= censusBlock && !s.tick(i) {
				return i
			}
		default:
			return i
		}
	}
	return i
}

// at reports whether the value at i starts with c (never once the budget is
// spent, so every walk unwinds).
func (s *censusScan) at(i int, c byte) bool {
	return !s.exhausted && i < len(s.b) && s.b[i] == c
}

// skipString skips the string starting at i (an opening quote), one block
// at a time: a backslash skips the byte it escapes, and the closing quote is
// only searched before the next backslash, so the work is linear.
func (s *censusScan) skipString(i int) (int, bool) {
	j, n := i+1, len(s.b)
	for j < n {
		if !s.tick(j) {
			return j, false
		}
		w := s.b[j:min(j+censusBlock, n)]
		esc := bytes.IndexByte(w, '\\')
		quoteIn := w
		if esc >= 0 {
			quoteIn = w[:esc]
		}
		if q := bytes.IndexByte(quoteIn, '"'); q >= 0 {
			return j + q + 1, true
		}
		if esc >= 0 {
			j += esc + 2
			continue
		}
		j += len(w)
	}
	return n, false
}

// skipValue skips any value at i.
func (s *censusScan) skipValue(i int) (int, bool) {
	i = s.ws(i)
	if s.exhausted || i >= len(s.b) {
		return i, false
	}
	switch s.b[i] {
	case '"':
		return s.skipString(i)
	case '{', '[':
		// Brackets are matched on a fixed stack: a closing bracket of the
		// other kind, or nesting deeper than maxSkipDepth, is refused.
		depth := 0
		for i < len(s.b) {
			if i-s.checked >= censusBlock && !s.tick(i) {
				return i, false
			}
			c := s.b[i]
			if !structural[c] {
				i++
				continue
			}
			switch c {
			case '"':
				end, ok := s.skipString(i)
				if !ok {
					return end, false
				}
				i = end
				continue
			case '{', '[':
				if depth >= maxSkipDepth {
					return i, false
				}
				bit := uint64(1) << (depth % 64)
				if c == '{' {
					s.open[depth/64] |= bit
				} else {
					s.open[depth/64] &^= bit
				}
				depth++
			default:
				depth--
				object := s.open[depth/64]&(uint64(1)<<(depth%64)) != 0
				if object != (c == '}') {
					return i, false
				}
				if depth == 0 {
					return i + 1, true
				}
			}
			i++
		}
		return i, false
	default:
		j := i
		for j < len(s.b) {
			c := s.b[j]
			if c == ',' || c == '}' || c == ']' || c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == ':' || c == '"' {
				break
			}
			j++
			if j-s.checked >= censusBlock && !s.tick(j) {
				return j, false
			}
		}
		return j, j > i && scalarToken(s.b[i:j])
	}
}

// scalarToken reports whether tok is a JSON literal or number.
func scalarToken(tok []byte) bool {
	switch string(tok) {
	case "true", "false", "null":
		return true
	}
	i := 0
	if tok[i] == '-' {
		i++
	}
	digits := func() int {
		n := 0
		for i < len(tok) && tok[i] >= '0' && tok[i] <= '9' {
			i++
			n++
		}
		return n
	}
	if i >= len(tok) {
		return false
	}
	if tok[i] == '0' {
		i++
	} else if digits() == 0 {
		return false
	}
	if i < len(tok) && tok[i] == '.' {
		i++
		if digits() == 0 {
			return false
		}
	}
	if i < len(tok) && (tok[i] == 'e' || tok[i] == 'E') {
		i++
		if i < len(tok) && (tok[i] == '+' || tok[i] == '-') {
			i++
		}
		if digits() == 0 {
			return false
		}
	}
	return i == len(tok)
}

// object walks the object at i, calling fn with each key as a protocol name
// (see protocolName: nil for a key that cannot be one) and the offset of its
// value.
func (s *censusScan) object(i int, fn func(name []byte, v int) (int, bool)) (int, bool) {
	i = s.ws(i)
	if !s.at(i, '{') {
		return i, false
	}
	i = s.ws(i + 1)
	if s.at(i, '}') {
		return i + 1, true
	}
	for {
		if !s.at(i, '"') || !s.visit(i) {
			return i, false
		}
		end, ok := s.skipString(i)
		if !ok {
			return end, false
		}
		name, ok := s.protocolName(s.b[i+1 : end-1])
		if !ok {
			return end, false
		}
		i = s.ws(end)
		if !s.at(i, ':') {
			return i, false
		}
		if i, ok = fn(name, s.ws(i+1)); !ok {
			return i, false
		}
		i = s.ws(i)
		switch {
		case s.at(i, ','):
			i = s.ws(i + 1)
		case s.at(i, '}'):
			return i + 1, true
		default:
			return i, false
		}
	}
}

func (s *censusScan) array(i int, fn func(v int) (int, bool)) (int, bool) {
	i = s.ws(i)
	if !s.at(i, '[') {
		return i, false
	}
	i = s.ws(i + 1)
	if s.at(i, ']') {
		return i + 1, true
	}
	for {
		if !s.visit(i) {
			return i, false
		}
		var ok bool
		if i, ok = fn(i); !ok {
			return i, false
		}
		i = s.ws(i)
		switch {
		case s.at(i, ','):
			i = s.ws(i + 1)
		case s.at(i, ']'):
			return i + 1, true
		default:
			return i, false
		}
	}
}

// arrayOrSkip walks the value at v when it is an array and skips it
// otherwise (a protocol position holding another shape counts nothing).
func (s *censusScan) arrayOrSkip(v int, fn func(v int) (int, bool)) (int, bool) {
	if s.at(s.ws(v), '[') {
		return s.array(v, fn)
	}
	return s.skipValue(v)
}

// protocolName returns raw string content (escapes in place) as a name to
// compare with protocol names, decoding at most maxNameRaw bytes into the
// scanner's buffer without allocating: an escaped spelling of a name is the
// same name. It returns nil for content that cannot be a protocol name (too
// long, or decoding to a non-ASCII byte), and ok=false for an invalid
// escape (the document is not JSON). The result is valid until the next
// call.
func (s *censusScan) protocolName(raw []byte) (name []byte, ok bool) {
	// The length decides first: a raw spelling longer than maxNameRaw is
	// not a name whatever it contains, so a long key or value (which the
	// string skip already walked within the budget) is never scanned again.
	if len(raw) > maxNameRaw {
		return nil, true
	}
	if bytes.IndexByte(raw, '\\') < 0 {
		if len(raw) > maxNameLen {
			return nil, true
		}
		return raw, true
	}
	n, ascii := 0, true
	for i := 0; i < len(raw); i++ {
		c := raw[i]
		if c == '\\' {
			if i+1 >= len(raw) {
				return nil, false
			}
			i++
			switch raw[i] {
			case '"', '\\', '/':
				c = raw[i]
			case 'b':
				c = '\b'
			case 'f':
				c = '\f'
			case 'n':
				c = '\n'
			case 'r':
				c = '\r'
			case 't':
				c = '\t'
			case 'u':
				if i+4 >= len(raw) {
					return nil, false
				}
				r := 0
				for _, h := range raw[i+1 : i+5] {
					switch {
					case h >= '0' && h <= '9':
						r = r<<4 | int(h-'0')
					case h >= 'a' && h <= 'f':
						r = r<<4 | int(h-'a'+10)
					case h >= 'A' && h <= 'F':
						r = r<<4 | int(h-'A'+10)
					default:
						return nil, false
					}
				}
				i += 4
				if r >= 0x80 {
					ascii = false // still checked for syntax, never a name
					continue
				}
				c = byte(r)
			default:
				return nil, false
			}
		} else if c >= 0x80 {
			ascii = false
			continue
		}
		if n == maxNameLen {
			ascii = false
			continue
		}
		s.name[n] = c
		n++
	}
	if !ascii {
		return nil, true
	}
	return s.name[:n], true
}

// strName reads the string at v as a protocol name (nil for another value
// or a string that cannot be one).
func (s *censusScan) strName(v int) (name []byte, isString bool, end int, ok bool) {
	v = s.ws(v)
	if !s.at(v, '"') {
		end, ok = s.skipValue(v)
		return nil, false, end, ok
	}
	end, ok = s.skipString(v)
	if !ok {
		return nil, true, end, false
	}
	name, ok = s.protocolName(s.b[v+1 : end-1])
	return name, true, end, ok
}

// nonEmptyString reports whether the value at v is a non-empty string.
func (s *censusScan) nonEmptyString(v int) (bool, int, bool) {
	v = s.ws(v)
	if !s.at(v, '"') {
		end, ok := s.skipValue(v)
		return false, end, ok
	}
	end, ok := s.skipString(v)
	return ok && end-v > 2, end, ok
}

// nameList reads encrypted_function_args the way the verification scanner
// does: valid only as a non-empty array of non-empty strings; any other
// shape is present but invalid.
func (s *censusScan) nameList(v int) (fieldState, int, bool) {
	v = s.ws(v)
	if !s.at(v, '[') {
		end, ok := s.skipValue(v)
		return fieldInvalid, end, ok
	}
	n, valid := 0, true
	end, ok := s.array(v, func(v int) (int, bool) {
		n++
		ne, end, ok := s.nonEmptyString(v)
		valid = valid && ne
		return end, ok
	})
	if !ok {
		return fieldInvalid, end, false
	}
	if n == 0 || !valid {
		return fieldInvalid, end, true
	}
	return fieldValid, end, true
}

// mark records a key of an object on a protocol position; a key seen twice
// (in any spelling) makes the object ambiguous and the census partial.
func (s *censusScan) mark(k *keySet, bit uint32) {
	k.mark(bit)
	if k.dup {
		s.ambiguous = true
	}
}

func nameIs(name []byte, want string) bool { return name != nil && string(name) == want }

// Containers of one logical request object.
const (
	seenInput uint8 = 1 << iota
	seenMessages
	seenContents
)

// root walks the body as root declares it, following the same rules as the
// verification scanner (jsonScan.member): a malformed document, trailing
// data, a container named twice, a response.create frame of another type,
// a frame carrying the request both in "response" and at the top, and an
// envelope whose request is missing or also has a top-level "contents" are
// all refused (unknown).
func (s *censusScan) root(c *Census, root DispatchRoot) bool {
	var t responsesTail
	top := s.ws(0)
	var end int
	var ok bool
	switch root {
	case DispatchRootRequest:
		var seen uint8
		end, ok = s.object(top, func(k []byte, v int) (int, bool) { return s.requestMember(k, v, c, &t, &seen) })
	case DispatchRootWSResponseCreate:
		end, ok = s.responseCreate(top, c, &t)
	case DispatchRootGeminiRequest:
		end, ok = s.geminiEnvelope(top, c, &t)
	default:
		return false
	}
	if !ok || s.ws(end) != len(s.b) || s.exhausted {
		return false
	}
	if t.checkpoint {
		// The latest checkpoint is the only one a later compaction has not
		// superseded (older ones are replaceable): one protected slot.
		c.Protected.Add(ProtectedCheckpoint, 1)
	}
	c.Protected.Add(ProtectedCurrentTask, t.current)
	return true
}

// requestMember counts one member of a logical request object. The
// container shapes are the ones the protocols and the gateway accept:
// input is an array of items, one item object (the gateway's repairs accept
// it), or text; messages and contents are arrays; null is no container.
// Any other shape is not one the census can count: refused (unknown).
func (s *censusScan) requestMember(k []byte, v int, c *Census, t *responsesTail, seen *uint8) (int, bool) {
	once := func(bit uint8) bool {
		if *seen&bit != 0 {
			return false // the same container twice: refused
		}
		*seen |= bit
		return true
	}
	switch {
	case nameIs(k, "input"):
		if !once(seenInput) {
			return v, false
		}
		v = s.ws(v)
		switch {
		case s.at(v, '['):
			return s.array(v, func(v int) (int, bool) { return s.responsesItem(v, c, t) })
		case s.at(v, '{'):
			return s.responsesItem(v, c, t)
		case s.at(v, '"'), s.at(v, 'n'):
			return s.textOrNull(v)
		}
		return v, false
	case nameIs(k, "messages"):
		if !once(seenMessages) {
			return v, false
		}
		return s.arrayOrNull(v, func(v int) (int, bool) { return s.anthropicMessage(v, c) })
	case nameIs(k, "contents"):
		if !once(seenContents) {
			return v, false
		}
		return s.arrayOrNull(v, func(v int) (int, bool) { return s.geminiContent(v, c) })
	}
	return s.skipValue(v)
}

// arrayOrNull walks the array at v, accepts null as no container, and
// refuses any other shape.
func (s *censusScan) arrayOrNull(v int, fn func(v int) (int, bool)) (int, bool) {
	v = s.ws(v)
	switch {
	case s.at(v, '['):
		return s.array(v, fn)
	case s.at(v, 'n'):
		end, ok := s.skipValue(v)
		return end, ok && string(s.b[v:end]) == "null"
	}
	return v, false
}

// textOrNull skips a string or null at v (no items) and refuses anything
// else.
func (s *censusScan) textOrNull(v int) (int, bool) {
	if s.at(v, '"') {
		return s.skipString(v)
	}
	end, ok := s.skipValue(v)
	return end, ok && string(s.b[v:end]) == "null"
}

// responseCreate walks a Responses WebSocket frame: its type must be
// response.create; the request is its "response" object when it has one,
// the frame itself otherwise, never both.
func (s *censusScan) responseCreate(i int, c *Census, t *responsesTail) (int, bool) {
	var top, inner uint8
	typeOK, typeSeen, response := false, false, false
	end, ok := s.object(i, func(k []byte, v int) (int, bool) {
		switch {
		case nameIs(k, "type"):
			if typeSeen {
				return v, false
			}
			typeSeen = true
			name, isString, end, ok := s.strName(v)
			typeOK = isString && nameIs(name, "response.create")
			return end, ok
		case nameIs(k, "response"):
			if response || !s.at(s.ws(v), '{') {
				return v, false
			}
			response = true
			return s.object(v, func(k []byte, v int) (int, bool) { return s.requestMember(k, v, c, t, &inner) })
		}
		return s.requestMember(k, v, c, t, &top)
	})
	if !ok || !typeOK || response && top != 0 {
		return end, false
	}
	return end, true
}

// geminiEnvelope walks an envelope {"request":{...},...}: the request is its
// "request" object; a top-level "contents" next to it is refused.
func (s *censusScan) geminiEnvelope(i int, c *Census, t *responsesTail) (int, bool) {
	request, contents := false, false
	end, ok := s.object(i, func(k []byte, v int) (int, bool) {
		switch {
		case nameIs(k, "request"):
			if request || !s.at(s.ws(v), '{') {
				return v, false
			}
			request = true
			var seen uint8
			return s.object(v, func(k []byte, v int) (int, bool) { return s.requestMember(k, v, c, t, &seen) })
		case nameIs(k, "contents"):
			contents = true
		}
		return s.skipValue(v)
	})
	if !ok || !request || contents {
		return end, false
	}
	return end, true
}

// responsesTail carries what the item walk needs across items: whether a
// checkpoint was seen, and the encrypted collaboration parts since the last
// item the model wrote (the current-task tail).
type responsesTail struct {
	checkpoint bool
	current    int
}

// Responses input item types the census distinguishes.
const (
	itemOther = iota
	itemUntyped
	itemReasoning
	itemCompaction // compaction, compaction_summary
	itemContextCompaction
	itemAgentMessage
	itemFunctionOutput
	itemCollabCall // function_call, custom_tool_call
	itemMessage
	itemModelOutput // other item types the model writes
)

var itemTypeNames = []struct {
	name string
	kind int
}{
	{"reasoning", itemReasoning}, {"compaction", itemCompaction}, {"compaction_summary", itemCompaction},
	{"context_compaction", itemContextCompaction}, {"agent_message", itemAgentMessage},
	{"function_call_output", itemFunctionOutput}, {"function_call", itemCollabCall},
	{"custom_tool_call", itemCollabCall}, {"message", itemMessage},
	{"local_shell_call", itemModelOutput}, {"web_search_call", itemModelOutput},
	{"file_search_call", itemModelOutput}, {"computer_call", itemModelOutput},
	{"image_generation_call", itemModelOutput}, {"code_interpreter_call", itemModelOutput},
	{"mcp_call", itemModelOutput}, {"tool_search_call", itemModelOutput},
}

func itemKind(name []byte) int {
	for _, t := range itemTypeNames {
		if nameIs(name, t.name) {
			return t.kind
		}
	}
	return itemOther
}

// censusKeyRole marks the role key in an item's key set (the other bits are
// the verification key bits).
const censusKeyRole uint32 = 1 << 24

// responsesFacts are the facts of one input item.
type responsesFacts struct {
	kind       int
	assistant  bool
	encrypted  bool       // non-empty encrypted_content
	encArgs    fieldState // encrypted_function_args
	contentEnc int        // encrypted parts in content
	outputEnc  int        // encrypted parts in output
	keys       keySet
}

func (s *censusScan) responsesItem(v int, c *Census, t *responsesTail) (int, bool) {
	if !s.at(s.ws(v), '{') {
		return s.skipValue(v)
	}
	it := responsesFacts{kind: itemUntyped}
	end, ok := s.object(v, func(k []byte, v int) (int, bool) {
		switch {
		case nameIs(k, "type"):
			s.mark(&it.keys, keyType)
			name, isString, end, ok := s.strName(v)
			if isString {
				it.kind = itemKind(name)
			} else {
				it.kind = itemOther
			}
			return end, ok
		case nameIs(k, "role"):
			s.mark(&it.keys, censusKeyRole)
			name, isString, end, ok := s.strName(v)
			it.assistant = isString && nameIs(name, "assistant")
			return end, ok
		case nameIs(k, "id"):
			// An item naming its ID twice (in any spelling) is ambiguous,
			// as for the locator.
			s.mark(&it.keys, keyID)
			return s.skipValue(v)
		case nameIs(k, "encrypted_content"):
			s.mark(&it.keys, keyEncrypted)
			ne, end, ok := s.nonEmptyString(v)
			it.encrypted = ne
			return end, ok
		case nameIs(k, "encrypted_function_args"):
			s.mark(&it.keys, keyEncArgs)
			st, end, ok := s.nameList(v)
			it.encArgs = st
			return end, ok
		case nameIs(k, "content"):
			s.mark(&it.keys, keyContent)
			return s.encryptedParts(v, &it.contentEnc)
		case nameIs(k, "output"):
			s.mark(&it.keys, keyOutput)
			return s.encryptedParts(v, &it.outputEnc)
		}
		return s.skipValue(v)
	})
	if !ok {
		return end, false
	}
	if it.keys.dup {
		// Ambiguous: not counted, and the item may have been one the model
		// wrote or a protected one, so the tail is unknown as well.
		return end, true
	}
	if it.kind == itemModelOutput || it.kind == itemReasoning || it.kind == itemCollabCall ||
		it.assistant && (it.kind == itemMessage || it.kind == itemUntyped) {
		// An item the model wrote ends the current-task tail.
		t.current = 0
	}
	reasoning := CategoryReasoning
	if s.platform == PlatformGrok {
		reasoning = CategoryGrokReasoning
	}
	switch it.kind {
	case itemReasoning:
		if it.encrypted {
			c.Items.Add(reasoning, 1)
		}
	case itemCompaction:
		if it.encrypted {
			c.Items.Add(CategoryCompaction, 1)
			t.checkpoint = true
		}
	case itemContextCompaction:
		// The type alone is not ciphertext: clients may omit the value.
		if it.encrypted {
			c.Items.Add(CategoryContextCompaction, 1)
			t.checkpoint = true
		}
	case itemAgentMessage:
		c.Items.Add(CategoryAgentMessage, it.contentEnc)
		t.current += it.contentEnc
	case itemFunctionOutput:
		c.Items.Add(CategoryFunctionOutput, it.outputEnc)
		t.current += it.outputEnc
	case itemCollabCall:
		// As in the verification families: a call with a valid list of
		// encrypted parameter names is one collaboration call; a call with
		// the field in another shape is anomalous and counts nowhere; a
		// call without it is an ordinary item (other_encrypted below).
		switch it.encArgs {
		case fieldValid:
			c.Items.Add(CategoryCollabCall, 1)
		case fieldAbsent:
			c.Items.Add(CategoryOtherEncrypted, otherEncrypted(it))
		}
	default:
		c.Items.Add(CategoryOtherEncrypted, otherEncrypted(it))
	}
	return end, true
}

// otherEncrypted counts the encrypted values of an item no dedicated family
// owns: its own ciphertext and its encrypted content and output parts.
func otherEncrypted(it responsesFacts) int {
	n := it.contentEnc + it.outputEnc
	if it.encrypted {
		n++
	}
	return n
}

// encryptedParts adds the encrypted parts of a content or output array to
// *n: objects of type encrypted_content with a non-empty encrypted_content.
// Strings and other shapes count zero; an ambiguous part counts zero and
// makes the census partial.
func (s *censusScan) encryptedParts(v int, n *int) (int, bool) {
	return s.arrayOrSkip(v, func(v int) (int, bool) {
		if !s.at(s.ws(v), '{') {
			return s.skipValue(v)
		}
		var p partFacts
		var keys keySet
		end, ok := s.object(v, func(k []byte, v int) (int, bool) {
			switch {
			case nameIs(k, "type"):
				s.mark(&keys, keyType)
				name, isString, end, ok := s.strName(v)
				if isString && nameIs(name, "encrypted_content") {
					p.typ = "encrypted_content"
				}
				return end, ok
			case nameIs(k, "encrypted_content"):
				s.mark(&keys, keyEncrypted)
				ne, end, ok := s.nonEmptyString(v)
				p.encrypted = fieldInvalid
				if ne {
					p.encrypted = fieldValid
				}
				return end, ok
			}
			return s.skipValue(v)
		})
		p.dup = keys.dup
		if ok && p.encryptedPart() {
			*n++
		}
		return end, ok
	})
}

// anthropicMessage counts one message's blocks once the whole message was
// read: a message naming its content twice is ambiguous and counts nothing.
func (s *censusScan) anthropicMessage(v int, c *Census) (int, bool) {
	if !s.at(s.ws(v), '{') {
		return s.skipValue(v)
	}
	var keys keySet
	var local Census
	end, ok := s.object(v, func(k []byte, v int) (int, bool) {
		if !nameIs(k, "content") {
			return s.skipValue(v)
		}
		s.mark(&keys, keyContent)
		return s.arrayOrSkip(v, func(v int) (int, bool) { return s.anthropicBlock(v, &local) })
	})
	if ok && !keys.dup {
		c.Items.Merge(local.Items)
	}
	return end, ok
}

const (
	blockOther = iota
	blockThinking
	blockRedacted
	blockSearch
)

func (s *censusScan) anthropicBlock(v int, c *Census) (int, bool) {
	if !s.at(s.ws(v), '{') {
		return s.skipValue(v)
	}
	kind, signed, data, results := blockOther, false, false, 0
	var keys keySet
	end, ok := s.object(v, func(k []byte, v int) (int, bool) {
		switch {
		case nameIs(k, "type"):
			s.mark(&keys, keyType)
			name, isString, end, ok := s.strName(v)
			switch {
			case !isString:
			case nameIs(name, "thinking"):
				kind = blockThinking
			case nameIs(name, "redacted_thinking"):
				kind = blockRedacted
			case nameIs(name, "web_search_tool_result"):
				kind = blockSearch
			}
			return end, ok
		case nameIs(k, "signature"):
			s.mark(&keys, keySignature)
			ne, end, ok := s.nonEmptyString(v)
			signed = ne
			return end, ok
		case nameIs(k, "data"):
			s.mark(&keys, keyData)
			ne, end, ok := s.nonEmptyString(v)
			data = ne
			return end, ok
		case nameIs(k, "content"):
			s.mark(&keys, keyContent)
			return s.arrayOrSkip(v, func(v int) (int, bool) {
				if !s.at(s.ws(v), '{') {
					return s.skipValue(v)
				}
				var result keySet
				encrypted := false
				end, ok := s.object(v, func(k []byte, v int) (int, bool) {
					if !nameIs(k, "encrypted_content") {
						return s.skipValue(v)
					}
					s.mark(&result, keyEncrypted)
					ne, end, ok := s.nonEmptyString(v)
					encrypted = ne
					return end, ok
				})
				if ok && encrypted && !result.dup {
					results++
				}
				return end, ok
			})
		}
		return s.skipValue(v)
	})
	if !ok || keys.dup {
		return end, ok
	}
	switch {
	case kind == blockThinking && signed:
		c.Items.Add(CategoryClaudeThinking, 1)
	case kind == blockRedacted && data:
		c.Items.Add(CategoryClaudeRedacted, 1)
	case kind == blockSearch:
		c.Items.Add(CategoryClaudeSearch, results)
	}
	return end, true
}

// geminiContent counts one content's parts once the whole content was read:
// a content naming its parts twice is ambiguous and counts nothing.
func (s *censusScan) geminiContent(v int, c *Census) (int, bool) {
	if !s.at(s.ws(v), '{') {
		return s.skipValue(v)
	}
	var keys keySet
	var local Census
	end, ok := s.object(v, func(k []byte, v int) (int, bool) {
		if !nameIs(k, "parts") {
			return s.skipValue(v)
		}
		s.mark(&keys, keyContent)
		return s.arrayOrSkip(v, func(v int) (int, bool) {
			if !s.at(s.ws(v), '{') {
				return s.skipValue(v)
			}
			signed := false
			var part keySet
			end, ok := s.object(v, func(k []byte, v int) (int, bool) {
				if !nameIs(k, "thoughtSignature") && !nameIs(k, "thought_signature") {
					return s.skipValue(v)
				}
				// Both spellings name the same signature: two of them in
				// one part are ambiguous.
				s.mark(&part, keyThoughtSignature)
				ne, end, ok := s.nonEmptyString(v)
				signed = signed || ne
				return end, ok
			})
			if ok && signed && !part.dup {
				local.Items.Add(CategoryGeminiSignature, 1)
			}
			return end, ok
		})
	})
	if ok && !keys.dup {
		c.Items.Merge(local.Items)
	}
	return end, ok
}

// BodyFingerprint identifies a request body for the logical-turn chain
// without keeping it: the SHA-256 of every byte. It is computed in blocks
// against a Budget and exists only when the whole body was hashed; it is
// only ever stored as a tenant digest (Recorder.RecordChainBody), never
// itself.
type BodyFingerprint struct {
	sum [sha256.Size]byte
	ok  bool
}

// fingerprintBlock is the most bytes hashed between two clock reads.
const fingerprintBlock = 64 << 10

// FingerprintBody hashes body against budget. An empty or oversized body
// (MaxCensusBodyBytes), or one the budget does not cover to its end, has no
// fingerprint: a chain is then unknown, never linked by a weaker digest.
func FingerprintBody(body []byte, budget *Budget) BodyFingerprint {
	var f BodyFingerprint
	if len(body) == 0 || len(body) > MaxCensusBodyBytes {
		return f
	}
	clk := budget.Step()
	defer clk.Done()
	h := sha256.New()
	for i := 0; i < len(body); i += fingerprintBlock {
		if clk.Over() {
			return BodyFingerprint{}
		}
		_, _ = h.Write(body[i:min(i+fingerprintBlock, len(body))])
	}
	h.Sum(f.sum[:0])
	f.ok = true
	return f
}

// IsZero reports whether there is no fingerprint.
func (f BodyFingerprint) IsZero() bool { return !f.ok }

// String never prints the fingerprint.
func (f BodyFingerprint) String() string { return "opaquestate.BodyFingerprint" }
