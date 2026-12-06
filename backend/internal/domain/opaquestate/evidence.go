package opaquestate

// The facts a verification reads about the item a location points at, and
// the evidence each family needs there. A family is proven by the final
// layer the location names (the input item, its content part, the Claude
// block or the Gemini part), by its type and by the field that carries the
// opaque value, never by "there is an object here":
//
//	reasoning, grok_reasoning  input item of type reasoning with a non-empty encrypted_content
//	compaction                 input item of type compaction, compaction_summary or
//	                           context_compaction with a non-empty encrypted_content
//	agent_message              input item of type agent_message whose content holds an
//	                           encrypted part; at input[i].content[j] that part itself
//	function_output            input item of type function_call_output whose output holds
//	                           an encrypted part
//	collab_call                input item of type function_call or custom_tool_call whose
//	                           encrypted_function_args is a non-empty list of non-empty
//	                           parameter names (an ordinary call has none; [] is the
//	                           plaintext marker)
//	other_encrypted            any other input item with a non-empty encrypted_content or
//	                           an encrypted part; at input[i].content[j] an encrypted part
//	                           of an item that is not an agent_message
//	claude_thinking            block thinking with a non-empty signature, or
//	                           redacted_thinking with non-empty data; a missing
//	                           signature (VerifyMissing): block thinking with no
//	                           signature key at all
//	claude_search              block web_search_tool_result whose results carry a
//	                           non-empty encrypted_content
//	gemini_signature           part with a non-empty thoughtSignature; a missing
//	                           signature (VerifyMissing): a functionCall part with no
//	                           signature key at all
//
// An encrypted part is an object of type encrypted_content with a non-empty
// encrypted_content.
//
// Each evidence field is read in one of three states: absent, valid (a
// non-empty string; for encrypted_function_args a non-empty array of
// non-empty strings, the parameter names the protocol defines; for a Gemini
// functionCall an object) and invalid (present with another type, empty or
// null). Only valid fields prove a family, and a missing-signature form
// (VerifyMissing) needs the field truly absent: a signature that is present
// but empty, null or not a string is an anomaly, not a missing signature. A
// registered field repeated in an inspected object (the keys listed at
// keyType..keyFunctionCall, and encrypted_content within a search result)
// makes it ambiguous, and an ambiguous object proves nothing; keys the
// evidence does not read are not tracked.

// itemTypes are the type values verification distinguishes; anything else
// is typeOther.
var itemTypes = []string{
	"reasoning", "compaction", "compaction_summary", "context_compaction", "agent_message",
	"function_call_output", "custom_tool_call_output", "function_call", "custom_tool_call", "message",
	"encrypted_content", "thinking", "redacted_thinking", "web_search_tool_result",
}

const typeOther = "?"

func knownType(raw []byte, isString bool) string {
	if !isString {
		return ""
	}
	for _, t := range itemTypes {
		if rawEqual(raw, t) {
			return t
		}
	}
	return typeOther
}

// keySet tracks the keys of one object to detect repeats.
type keySet struct {
	seen uint32
	dup  bool
}

func (k *keySet) mark(bit uint32) {
	if k.seen&bit != 0 {
		k.dup = true
	}
	k.seen |= bit
}

// fieldState is the state of one evidence field.
type fieldState uint8

const (
	fieldAbsent  fieldState = iota
	fieldValid              // the field's protocol type with a usable value
	fieldInvalid            // present with another type, empty or null
)

// stringField reads a field whose valid form is a non-empty string; it
// returns the raw content (escapes in place) of a string.
func (s *jsonScan) stringField(v int) (fieldState, []byte, int, bool) {
	if !s.at(v, '"') {
		end, ok := s.skipValue(v)
		return fieldInvalid, nil, end, ok
	}
	end, ok := s.skipString(v)
	if !ok {
		return fieldInvalid, nil, end, false
	}
	raw := s.b[v+1 : end-1]
	if len(raw) == 0 {
		return fieldInvalid, raw, end, true
	}
	return fieldValid, raw, end, true
}

// nameList reads encrypted_function_args, whose protocol form is the list of
// encrypted parameter names: valid only as a non-empty array of non-empty
// strings. The empty list is the collaboration plaintext marker and null,
// scalars and objects are anomalies; none of them is evidence.
func (s *jsonScan) nameList(v int) (fieldState, int, bool) {
	if !s.at(v, '[') {
		end, ok := s.skipValue(v)
		return fieldInvalid, end, ok
	}
	n, valid := 0, true
	end, ok := s.array(v, func(_, v int) (int, bool) {
		n++
		st, _, end, ok := s.stringField(v)
		valid = valid && st == fieldValid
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

// partFacts are the facts of one content or output part.
type partFacts struct {
	typ       string
	encrypted fieldState
	dup       bool
}

func (p partFacts) encryptedPart() bool {
	return !p.dup && p.typ == "encrypted_content" && p.encrypted == fieldValid
}

// respItem are the facts of one Responses input item.
type respItem struct {
	typ        string
	id         []byte // raw ID (escapes in place)
	idState    fieldState
	encrypted  fieldState // encrypted_content
	encArgs    fieldState // encrypted_function_args
	contentEnc int        // encrypted parts in content
	outputEnc  int        // encrypted parts in output
	part       partFacts
	partFound  bool
	keys       keySet
}

// hasID reports whether the item carries a usable string ID.
func (it *respItem) hasID() bool { return it.idState == fieldValid }

const (
	keyType uint32 = 1 << iota
	keyID
	keyEncrypted
	keyEncArgs
	keyContent
	keyOutput
	keySignature
	keyData
	keyThoughtSignature
	keyFunctionCall
)

// respItem reads the input item at v; with want >= 0 it also reads
// content[want].
func (s *jsonScan) respItem(v, want int, it *respItem) (int, bool) {
	return s.object(v, func(k []byte, v int) (int, bool) {
		switch {
		case keyIs(k, "type"):
			it.keys.mark(keyType)
			raw, end, ok := s.str(v)
			it.typ = knownType(raw, s.at(v, '"'))
			return end, ok
		case keyIs(k, "id"):
			it.keys.mark(keyID)
			st, raw, end, ok := s.stringField(v)
			it.idState, it.id = st, raw
			return end, ok
		case keyIs(k, "encrypted_content"):
			it.keys.mark(keyEncrypted)
			st, _, end, ok := s.stringField(v)
			it.encrypted = st
			return end, ok
		case keyIs(k, "encrypted_function_args"):
			it.keys.mark(keyEncArgs)
			st, end, ok := s.nameList(v)
			it.encArgs = st
			return end, ok
		case keyIs(k, "content"):
			it.keys.mark(keyContent)
			return s.parts(v, want, &it.contentEnc, &it.part, &it.partFound)
		case keyIs(k, "output"):
			it.keys.mark(keyOutput)
			var p partFacts
			var found bool
			return s.parts(v, -1, &it.outputEnc, &p, &found)
		}
		return s.skipValue(v)
	})
}

// parts reads a content or output value, counting its encrypted parts: a
// string or other non-array value holds no parts.
func (s *jsonScan) parts(v, want int, encrypted *int, part *partFacts, found *bool) (int, bool) {
	if !s.at(v, '[') {
		return s.skipValue(v)
	}
	return s.array(v, func(n, v int) (int, bool) {
		if !s.at(v, '{') {
			return s.skipValue(v)
		}
		var p partFacts
		var keys keySet
		end, ok := s.object(v, func(k []byte, v int) (int, bool) {
			switch {
			case keyIs(k, "type"):
				keys.mark(keyType)
				raw, end, ok := s.str(v)
				p.typ = knownType(raw, s.at(v, '"'))
				return end, ok
			case keyIs(k, "encrypted_content"):
				keys.mark(keyEncrypted)
				st, _, end, ok := s.stringField(v)
				p.encrypted = st
				return end, ok
			}
			return s.skipValue(v)
		})
		p.dup = keys.dup
		if p.encryptedPart() {
			*encrypted++
		}
		if n == want {
			*part, *found = p, true
		}
		return end, ok
	})
}

func compactionType(t string) bool {
	return t == "compaction" || t == "compaction_summary" || t == "context_compaction"
}

func callType(t string) bool { return t == "function_call" || t == "custom_tool_call" }

// dedicated reports whether a dedicated family owns the item, so it is not
// other_encrypted. A call that carries encrypted_function_args in any form
// is a collaboration call (or an anomalous one), never other_encrypted.
func (it *respItem) dedicated() bool {
	switch {
	case it.typ == "reasoning", compactionType(it.typ), it.typ == "agent_message", it.typ == "function_call_output":
		return true
	case callType(it.typ):
		return it.encArgs != fieldAbsent
	}
	return false
}

// inputItemEvidence reports whether the input item proves family.
func inputItemEvidence(f Family, it *respItem) bool {
	if it.keys.dup {
		return false
	}
	switch f {
	case FamilyReasoning, FamilyGrokReasoning:
		return it.typ == "reasoning" && it.encrypted == fieldValid
	case FamilyCompaction:
		return compactionType(it.typ) && it.encrypted == fieldValid
	case FamilyAgentMessage:
		return it.typ == "agent_message" && it.contentEnc > 0
	case FamilyFunctionOutput:
		return it.typ == "function_call_output" && it.outputEnc > 0
	case FamilyCollabCall:
		return callType(it.typ) && it.encArgs == fieldValid
	case FamilyOtherEncrypted:
		return !it.dedicated() && (it.encrypted == fieldValid || it.contentEnc > 0 || it.outputEnc > 0)
	}
	return false
}

// inputPartEvidence reports whether content[j] of the input item proves
// family.
func inputPartEvidence(f Family, it *respItem) bool {
	if it.keys.dup || !it.partFound || !it.part.encryptedPart() {
		return false
	}
	switch f {
	case FamilyAgentMessage:
		return it.typ == "agent_message"
	case FamilyOtherEncrypted:
		return it.typ != "agent_message"
	}
	return false
}

// blockFacts are the facts of one Claude content block.
type blockFacts struct {
	typ       string
	signature fieldState
	data      fieldState
	resultEnc bool // a search result with a valid encrypted_content
	dup       bool
}

func claudeEvidence(f Family, b *blockFacts) bool {
	if b.dup {
		return false
	}
	switch f {
	case FamilyClaudeThinking:
		return (b.typ == "thinking" && b.signature == fieldValid) || (b.typ == "redacted_thinking" && b.data == fieldValid)
	case FamilyClaudeSearch:
		return b.typ == "web_search_tool_result" && b.resultEnc
	}
	return false
}

// claudeMissing: a thinking block whose signature is absent (an empty, null
// or non-string signature is an anomaly, not a missing one).
func claudeMissing(f Family, b *blockFacts) bool {
	return !b.dup && f == FamilyClaudeThinking && b.typ == "thinking" && b.signature == fieldAbsent
}

// claudeBlocks walks the content blocks of the message at v.
func (s *jsonScan) claudeBlocks(v int, fn func(j int, b *blockFacts)) (int, bool) {
	seen := false
	return s.object(v, func(k []byte, v int) (int, bool) {
		if !keyIs(k, "content") {
			return s.skipValue(v)
		}
		if seen {
			return v, false // a repeated content key is ambiguous
		}
		seen = true
		if !s.at(v, '[') {
			return s.skipValue(v)
		}
		return s.array(v, func(j, v int) (int, bool) {
			if !s.at(v, '{') {
				return s.skipValue(v)
			}
			var b blockFacts
			var keys keySet
			resultDup := false
			end, ok := s.object(v, func(k []byte, v int) (int, bool) {
				switch {
				case keyIs(k, "type"):
					keys.mark(keyType)
					raw, end, ok := s.str(v)
					b.typ = knownType(raw, s.at(v, '"'))
					return end, ok
				case keyIs(k, "signature"):
					keys.mark(keySignature)
					st, _, end, ok := s.stringField(v)
					b.signature = st
					return end, ok
				case keyIs(k, "data"):
					keys.mark(keyData)
					st, _, end, ok := s.stringField(v)
					b.data = st
					return end, ok
				case keyIs(k, "content"):
					keys.mark(keyContent)
					return s.searchResults(v, &b.resultEnc, &resultDup)
				}
				return s.skipValue(v)
			})
			b.dup = keys.dup || resultDup
			if ok {
				fn(j, &b)
			}
			return end, ok
		})
	})
}

// searchResults reads a web search result list: any result with a valid
// encrypted_content is ciphertext the gateway forwards. A result that
// repeats encrypted_content makes the block ambiguous.
func (s *jsonScan) searchResults(v int, found, dup *bool) (int, bool) {
	if !s.at(v, '[') {
		return s.skipValue(v)
	}
	return s.array(v, func(_, v int) (int, bool) {
		if !s.at(v, '{') {
			return s.skipValue(v)
		}
		var keys keySet
		end, ok := s.object(v, func(k []byte, v int) (int, bool) {
			if !keyIs(k, "encrypted_content") {
				return s.skipValue(v)
			}
			keys.mark(keyEncrypted)
			st, _, end, ok := s.stringField(v)
			if st == fieldValid {
				*found = true
			}
			return end, ok
		})
		if keys.dup {
			*dup = true
		}
		return end, ok
	})
}

// geminiFacts are the facts of one Gemini part.
type geminiFacts struct {
	signature    fieldState // thoughtSignature (or thought_signature)
	functionCall fieldState // a functionCall object
	dup          bool
}

func geminiEvidence(f Family, p *geminiFacts) bool {
	return !p.dup && f == FamilyGeminiSignature && p.signature == fieldValid
}

// geminiMissing: a functionCall part whose signature is absent.
func geminiMissing(f Family, p *geminiFacts) bool {
	return !p.dup && f == FamilyGeminiSignature && p.functionCall == fieldValid && p.signature == fieldAbsent
}

// geminiParts walks the parts of the content at v.
func (s *jsonScan) geminiParts(v int, fn func(j int, p *geminiFacts)) (int, bool) {
	seen := false
	return s.object(v, func(k []byte, v int) (int, bool) {
		if !keyIs(k, "parts") {
			return s.skipValue(v)
		}
		if seen {
			return v, false // a repeated parts key is ambiguous
		}
		seen = true
		if !s.at(v, '[') {
			return s.skipValue(v)
		}
		return s.array(v, func(j, v int) (int, bool) {
			if !s.at(v, '{') {
				return s.skipValue(v)
			}
			var p geminiFacts
			var keys keySet
			end, ok := s.object(v, func(k []byte, v int) (int, bool) {
				switch {
				case keyIs(k, "thoughtSignature"), keyIs(k, "thought_signature"):
					keys.mark(keyThoughtSignature)
					st, _, end, ok := s.stringField(v)
					p.signature = st
					return end, ok
				case keyIs(k, "functionCall"), keyIs(k, "function_call"):
					keys.mark(keyFunctionCall)
					p.functionCall = fieldInvalid
					if s.at(v, '{') {
						p.functionCall = fieldValid
					}
					return s.skipValue(v)
				}
				return s.skipValue(v)
			})
			p.dup = keys.dup
			if ok {
				fn(j, &p)
			}
			return end, ok
		})
	})
}
