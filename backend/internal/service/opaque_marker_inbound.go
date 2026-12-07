package service

import (
	"bytes"
	"math/bits"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

const (
	// Synthetic long histories scan in a few milliseconds per MiB. Allow
	// headroom for slower hosts and escaped strings while bounding the time
	// settlement can hold concurrency slots and delay response completion.
	opaqueMarkerInboundPerMiB    = 12 * time.Millisecond
	opaqueMarkerInboundMinBudget = 5 * time.Millisecond
	opaqueMarkerInboundMaxBudget = 150 * time.Millisecond
	opaqueMarkerMiB              = 1 << 20
	opaqueMarkerClockInterval    = 1024
	opaqueMarkerInboundMaxDepth  = 64
)

type opaqueMarkerInbound struct {
	found                 uint16
	partialHistory        bool
	ambiguousContinuation bool
	counts                opaquestate.Markers
}

func scanOpaqueMarkerInbound(body []byte) opaqueMarkerInbound {
	size := min(len(body), opaqueMarkerMiB*int(opaqueMarkerInboundMaxBudget/opaqueMarkerInboundPerMiB+1))
	budget := time.Duration(size) * opaqueMarkerInboundPerMiB / opaqueMarkerMiB
	if budget < opaqueMarkerInboundMinBudget {
		budget = opaqueMarkerInboundMinBudget
	}
	budget = min(budget, opaqueMarkerInboundMaxBudget)
	return scanOpaqueMarkerInboundUntil(body, time.Now().Add(budget))
}

func scanOpaqueMarkerInboundUntil(body []byte, deadline time.Time) opaqueMarkerInbound {
	scan := opaqueMarkerInboundScanner{body: body, deadline: deadline, valid: true}
	root := scan.value(markerRoot, 0, false)
	if !scan.valid || scan.peek() != 0 || scan.pos != len(body) || scan.expired() {
		return opaqueMarkerInbound{partialHistory: true, counts: opaquestate.Markers{InboundRolesUnscannable: true}}
	}
	input := opaqueMarkerInbound{found: scan.found, partialHistory: !root.inlineHistory || root.kind != '{', ambiguousContinuation: root.ambiguousContinuation}
	if len(body) > opaqueMarkerScanBytes {
		input.counts.InboundRolesUnscannable = true
	} else {
		input.counts.InHistory, input.counts.UserQuoted = root.history, root.quoted
	}
	return input
}

// The matcher sees one lexical JSON stream. There is no decoded string or
// copied window, and neither the matching state nor the parser stack grows
// with request size. Budget checks also run inside long strings and tokens.
type opaqueMarkerInboundScanner struct {
	body     []byte
	deadline time.Time
	pos      int
	checkAt  int
	found    uint16
	valid    bool
}

type opaqueMarkerPath byte

const (
	markerOther opaqueMarkerPath = iota
	markerRoot
	markerInput
	markerMessages
	markerInputItem
	markerMessage
	markerContent
	markerPart
	markerMedia
	markerDataURL
	markerAudio
)

type opaqueMarkerValue struct {
	kind                  byte
	word                  string
	nonblank, nonempty    bool
	found                 uint16
	history, quoted       int
	inlineHistory         bool
	ambiguousContinuation bool
}

type opaqueMarkerObject struct {
	input, messages, continuation, conversation, role, typ, content, text      opaqueMarkerValue
	system, imageURL, file, fileData, source, url, data, output                opaqueMarkerValue
	execution                                                                  opaqueMarkerValue
	hiddenInput, externalMedia                                                 bool
	contentCount                                                               int
	inputCount, messagesCount, conversationCount, typeCount                    int
	continuationString, continuationNull, invalidContinuation, anyContinuation bool
}

// A request proves history visibility only with a recognized inline input
// and no state pointer. The HTTP normalizer keeps the last continuation
// string. WebSocket callers also treat conflicting pointers as incomplete.
func opaqueMarkerHasCompleteHistory(o *opaqueMarkerObject) bool {
	return !o.hiddenInput && (o.system.kind == 0 || o.system.kind == 'n' || o.system.inlineHistory) &&
		o.typeCount <= 1 && (o.typ.kind == 0 || o.typ.word == "response.create") &&
		!o.invalidContinuation && (!o.continuationString || !o.continuationNull) &&
		!opaqueMarkerHistoryPointer(o.continuation) &&
		(o.conversation.kind == 0 || o.conversation.kind == 'n' || (o.conversation.kind == '"' && !o.conversation.nonempty)) &&
		o.conversationCount <= 1 &&
		((o.inputCount == 1 && o.messagesCount == 0 && o.input.inlineHistory) ||
			(o.messagesCount == 1 && o.inputCount == 0 && o.messages.inlineHistory))
}

func (o *opaqueMarkerObject) finish(path opaqueMarkerPath) opaqueMarkerValue {
	out := opaqueMarkerValue{kind: '{'}
	switch path {
	case markerRoot:
		out.ambiguousContinuation = o.anyContinuation && !opaqueMarkerHistoryPointer(o.continuation)
		out.history = o.input.history + o.messages.history
		out.quoted = o.input.quoted + o.messages.quoted
		out.inlineHistory = opaqueMarkerHasCompleteHistory(o)
	case markerInputItem, markerMessage:
		if o.typeCount > 1 || o.contentCount > 1 {
			break
		}
		switch o.typ.word {
		case "", "message":
			if o.typ.kind != 0 && o.typ.word == "" {
				break
			}
			contentVisible := o.content.kind == 0 || o.content.kind == 'n' || o.content.inlineHistory
			switch o.role.word {
			case "assistant":
				out.history = bits.OnesCount16(o.content.found)
				out.inlineHistory = contentVisible && !o.hiddenInput
			case "user":
				out.quoted = bits.OnesCount16(o.content.found)
				out.inlineHistory = contentVisible
			case "developer", "system", "tool", "function":
				out.inlineHistory = contentVisible
			}
		case "function_call_output", "custom_tool_call_output":
			out.inlineHistory = path == markerInputItem && o.output.inlineHistory
		case "reasoning", "compaction", "agent_message", "function_call", "custom_tool_call",
			"local_shell_call", "local_shell_call_output", "shell_call", "shell_call_output", "apply_patch_call", "apply_patch_call_output":
			out.inlineHistory = path == markerInputItem
		case "tool_search_call":
			out.inlineHistory = path == markerInputItem && o.execution.word == "client"
		}
	case markerPart:
		if o.typeCount != 1 || o.externalMedia {
			break
		}
		switch o.typ.word {
		case "text", "input_text", "output_text":
			out.found = o.text.found
			out.inlineHistory = o.text.kind == '"'
		case "refusal", "thinking", "redacted_thinking", "tool_use":
			out.inlineHistory = true
		case "tool_result":
			out.inlineHistory = o.contentCount <= 1 && (o.content.kind == 0 || o.content.inlineHistory)
		case "input_image", "image_url":
			out.inlineHistory = o.imageURL.inlineHistory
		case "input_file", "file":
			out.inlineHistory = o.fileData.nonempty || o.file.inlineHistory
		case "image", "document":
			out.inlineHistory = o.source.inlineHistory
		}
	case markerMedia:
		if o.typeCount > 1 || o.externalMedia {
			break
		}
		switch o.typ.word {
		case "base64", "text":
			out.inlineHistory = o.data.nonempty
		case "":
			out.inlineHistory = o.typ.kind == 0 && (o.url.inlineHistory || o.fileData.nonempty)
		}
	case markerAudio:
		out.nonblank = o.hiddenInput
	}
	return out
}

func opaqueMarkerHistoryPointer(v opaqueMarkerValue) bool {
	switch v.kind {
	case 0, 'n':
		return false
	case '"':
		return v.nonblank
	default:
		return true
	}
}

func (s *opaqueMarkerInboundScanner) expired() bool {
	return !s.deadline.IsZero() && !time.Now().Before(s.deadline)
}

func (s *opaqueMarkerInboundScanner) take() byte {
	if s.pos == s.checkAt {
		if s.expired() {
			s.valid = false
			return 0
		}
		s.checkAt += opaqueMarkerClockInterval
	}
	if s.pos == len(s.body) {
		return 0
	}
	b := s.body[s.pos]
	s.pos++
	return b
}

func (s *opaqueMarkerInboundScanner) peek() byte {
	for s.pos < len(s.body) {
		switch b := s.body[s.pos]; b {
		case ' ', '\t', '\r', '\n':
			if s.take() == 0 {
				return 0
			}
		default:
			return b
		}
	}
	return 0
}

func (s *opaqueMarkerInboundScanner) value(path opaqueMarkerPath, depth int, word bool) opaqueMarkerValue {
	if depth > opaqueMarkerInboundMaxDepth {
		s.valid = false
		return opaqueMarkerValue{}
	}
	switch s.peek() {
	case '{':
		return s.object(path, depth)
	case '[':
		return s.array(path, depth)
	case '"':
		inlineURL := (path == markerDataURL || path == markerMedia) && bytes.HasPrefix(s.body[s.pos+1:], []byte("data:"))
		out := s.stringValue(word, false)
		switch path {
		case markerInput:
			out.inlineHistory = true
			out.quoted = bits.OnesCount16(out.found)
		case markerContent:
			out.inlineHistory = true
		case markerDataURL, markerMedia:
			out.inlineHistory = inlineURL
		}
		return out
	case 'n':
		return s.literal("null")
	case 't':
		return s.literal("true")
	case 'f':
		return s.literal("false")
	default:
		return s.number()
	}
}

func (s *opaqueMarkerInboundScanner) object(path opaqueMarkerPath, depth int) opaqueMarkerValue {
	var out opaqueMarkerObject
	if s.take() == 0 {
		return opaqueMarkerValue{}
	}
	for delimiter := s.peek(); s.valid; delimiter = s.peek() {
		switch delimiter {
		case '}':
			s.take()
			return out.finish(path)
		case '"':
			key := s.stringValue(path == markerRoot || path == markerInputItem || path == markerMessage || path == markerPart || path == markerMedia || path == markerAudio, true).word
			if !s.valid || s.peek() != ':' || s.take() == 0 {
				s.valid = false
				break
			}
			out.field(s, path, key, depth+1)
			if !s.valid {
				break
			}
			if s.peek() == '}' {
				continue
			}
			if s.peek() == ',' && s.take() != 0 && s.peek() == '"' {
				continue
			}
			s.valid = false
		default:
			s.valid = false
		}
	}
	return opaqueMarkerValue{}
}

func (o *opaqueMarkerObject) field(s *opaqueMarkerInboundScanner, path opaqueMarkerPath, key string, depth int) {
	if path == markerRoot {
		switch key {
		case "input":
			o.input = s.value(markerInput, depth, false)
			o.inputCount++
		case "prompt", "container", "web_search_options":
			// These can hydrate context even when inline input is present.
			o.hiddenInput = s.value(markerOther, depth, false).kind != 'n' || o.hiddenInput
		case "system":
			o.system = s.value(markerContent, depth, false)
		case "messages":
			o.messages = s.value(markerMessages, depth, false)
			o.messagesCount++
		case "previous_response_id":
			o.continuation = s.value(markerOther, depth, false)
			switch o.continuation.kind {
			case '"':
				o.continuationString = true
				o.anyContinuation = o.anyContinuation || o.continuation.nonblank
			case 'n':
				o.continuationNull = true
			default:
				o.invalidContinuation = true
			}
		case "conversation":
			o.conversation = s.value(markerOther, depth, false)
			o.conversationCount++
		case "type":
			o.typeCount++
			o.typ = s.value(markerOther, depth, true)
		default:
			s.value(markerOther, depth, false)
		}
		return
	}
	if path == markerAudio {
		value := s.value(markerOther, depth, false)
		if key == "id" {
			o.hiddenInput = opaqueMarkerHistoryPointer(value) || o.hiddenInput
		}
		return
	}
	switch key {
	case "role":
		o.role = s.value(markerOther, depth, true)
	case "type":
		o.typeCount++
		o.typ = s.value(markerOther, depth, true)
	case "content":
		o.contentCount++
		o.content = s.value(markerContent, depth, false)
	case "text":
		o.text = s.value(markerOther, depth, false)
	case "output":
		o.output = s.value(markerContent, depth, false)
	case "execution":
		o.execution = s.value(markerOther, depth, true)
	case "audio":
		if path == markerMessage {
			o.hiddenInput = s.value(markerAudio, depth, false).nonblank || o.hiddenInput
		} else {
			s.value(markerOther, depth, false)
		}
	case "file_id", "file_url":
		o.externalMedia = opaqueMarkerHistoryPointer(s.value(markerOther, depth, false)) || o.externalMedia
	case "image_url":
		o.imageURL = s.value(markerMedia, depth, false)
	case "file":
		o.file = s.value(markerMedia, depth, false)
	case "file_data":
		o.fileData = s.value(markerOther, depth, false)
	case "source":
		o.source = s.value(markerMedia, depth, false)
	case "url":
		o.url = s.value(markerDataURL, depth, false)
	case "data":
		o.data = s.value(markerOther, depth, false)
	default:
		s.value(markerOther, depth, false)
	}
}

func (s *opaqueMarkerInboundScanner) array(path opaqueMarkerPath, depth int) opaqueMarkerValue {
	out := opaqueMarkerValue{kind: '[', inlineHistory: path == markerInput || path == markerMessages || path == markerContent}
	if s.take() == 0 {
		return opaqueMarkerValue{}
	}
	element := markerOther
	switch path {
	case markerInput:
		element = markerInputItem
	case markerMessages:
		element = markerMessage
	case markerContent:
		element = markerPart
	}
	if s.peek() != ']' {
		for s.valid {
			item := s.value(element, depth+1, false)
			out.inlineHistory = out.inlineHistory && item.inlineHistory
			out.history += item.history
			out.quoted += item.quoted
			if element == markerPart && item.kind == '{' {
				out.found |= item.found
			}
			if !s.valid || s.peek() != ',' || s.take() == 0 {
				break
			}
		}
	}
	if !s.valid || s.peek() != ']' || s.take() == 0 {
		s.valid = false
	}
	return out
}

func (s *opaqueMarkerInboundScanner) literal(text string) opaqueMarkerValue {
	for i := range len(text) {
		if s.take() != text[i] {
			s.valid = false
			return opaqueMarkerValue{}
		}
	}
	return opaqueMarkerValue{kind: text[0]}
}

func (s *opaqueMarkerInboundScanner) number() opaqueMarkerValue {
	// Decimal tokens cannot carry a marker. Leave validation of individual
	// numeric fields to the request parser that owns the protocol.
	start := s.pos
	for s.pos < len(s.body) {
		switch s.body[s.pos] {
		case '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '-', '+', '.', 'e', 'E':
			if s.take() != 0 {
				continue
			}
		}
		break
	}
	s.valid = s.valid && s.pos > start
	return opaqueMarkerValue{kind: '#'}
}

func (s *opaqueMarkerInboundScanner) stringValue(word, fold bool) opaqueMarkerValue {
	out := opaqueMarkerValue{kind: '"'}
	s.take()
	start := s.pos
	var markerState, wordState uint16
	for {
		b := s.take()
		switch b {
		case '"':
			out.nonempty = s.pos > start+1
			if word {
				out.word = opaqueMarkerWords[wordState].word
			}
			s.found |= out.found
			return out
		case '\\':
			b = s.escape(fold)
			if !s.valid {
				return out
			}
		default:
			if b < ' ' {
				s.valid = false
				return out
			}
			if b >= utf8.RuneSelf {
				value, size := utf8.DecodeRune(s.body[s.pos-1:])
				for range size - 1 {
					s.take()
				}
				b = opaqueMarkerInputByte(value, fold)
			}
		}
		markerByte := b
		if b == opaqueMarkerLongS {
			markerByte = 0xff
		}
		markerState = opaqueMarkerDFA[markerState].next[markerByte]
		out.found |= opaqueMarkerDFA[markerState].hits
		if word {
			keyByte := b
			if b == opaqueMarkerLongS {
				keyByte = 's'
			}
			if fold && b >= 'A' && b <= 'Z' {
				keyByte += 'a' - 'A'
			}
			wordState = opaqueMarkerWords[wordState].next[keyByte]
			word = wordState != 0
		}
		out.nonblank = out.nonblank || (b != ' ' && b != 0x80 && b != '\t' && b != '\r' && b != '\n' && b != '\v' && b != '\f')
	}
}

const opaqueMarkerLongS byte = 0x81

func opaqueMarkerInputByte(value rune, fold bool) byte {
	switch {
	case value < utf8.RuneSelf:
		return byte(value)
	case unicode.IsSpace(value):
		// Keep non-ASCII whitespace distinct from a marker's ASCII space.
		return 0x80
	case fold && value == 'ſ':
		return opaqueMarkerLongS
	default:
		return 0xff
	}
}

func (s *opaqueMarkerInboundScanner) escape(fold bool) byte {
	switch b := s.take(); b {
	case '"', '\\', '/':
		return b
	case 'b', 'f', 'n', 'r', 't':
		return mapOpaqueMarkerEscape[b]
	case 'u':
		var value rune
		for range 4 {
			digit := s.take()
			switch {
			case digit >= '0' && digit <= '9':
				value = value<<4 | rune(digit-'0')
			case digit|0x20 >= 'a' && digit|0x20 <= 'f':
				value = value<<4 | rune((digit|0x20)-'a'+10)
			default:
				s.valid = false
				return 0xff
			}
		}
		return opaqueMarkerInputByte(value, fold)
	default:
		s.valid = false
		return 0xff
	}
}

var mapOpaqueMarkerEscape = [...]byte{'b': '\b', 'f': '\f', 'n': '\n', 'r': '\r', 't': '\t'}

type opaqueMarkerState struct {
	next [256]uint16
	hits uint16
	word string
}

var opaqueMarkerWords = buildOpaqueMarkerTrie([]string{
	"input", "messages", "previous_response_id", "conversation", "type", "role", "content", "text", "system", "prompt", "container", "web_search_options",
	"image_url", "input_image", "input_file", "file", "file_id", "file_data", "file_url", "source", "image", "document", "url", "data", "base64", "output",
	"refusal", "thinking", "redacted_thinking", "tool_result", "tool_use",
	"response.create", "message", "assistant", "user", "developer", "tool", "function",
	"input_text", "output_text", "reasoning", "compaction", "agent_message", "function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output",
	"local_shell_call", "local_shell_call_output", "shell_call", "shell_call_output", "apply_patch_call", "apply_patch_call_output",
	"tool_search_call", "execution", "client", "audio", "id",
})

func buildOpaqueMarkerTrie(words []string) []opaqueMarkerState {
	states := make([]opaqueMarkerState, 1)
	for _, word := range words {
		var state uint16
		for i := range len(word) {
			b := word[i]
			if states[state].next[b] == 0 {
				states[state].next[b] = uint16(len(states))
				states = append(states, opaqueMarkerState{})
			}
			state = states[state].next[b]
		}
		states[state].word = word
	}
	return states
}

// Compile Aho–Corasick transitions once. Each byte takes one transition,
// including repeated near-matches. Failure edges never revisit input.
var opaqueMarkerDFA = func() []opaqueMarkerState {
	states := buildOpaqueMarkerTrie(opaqueMarkerText[:])
	for i, word := range opaqueMarkerText {
		var state uint16
		for j := range len(word) {
			state = states[state].next[word[j]]
		}
		states[state].hits = 1 << i
	}
	type failureEdge struct{ state, fallback uint16 }
	var pending []failureEdge
	for _, child := range states[0].next {
		if child != 0 {
			pending = append(pending, failureEdge{state: child})
		}
	}
	for i := 0; i < len(pending); i++ {
		state, fallback := pending[i].state, pending[i].fallback
		states[state].hits |= states[fallback].hits
		for b, child := range states[state].next {
			next := states[fallback].next[b]
			if child == 0 {
				states[state].next[b] = next
			} else {
				pending = append(pending, failureEdge{child, next})
			}
		}
	}
	return states
}()
