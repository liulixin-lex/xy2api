package opaquestate

import (
	"bytes"
	"encoding/json"
)

// Verification budgets. Locating a rejected item reads the dispatch body
// once, without decoding it: strings are skipped with a byte search and
// containers are walked in place, so the work is linear in the body and the
// allocations do not grow with it. A body or a walk beyond these budgets is
// not verified (the caller records no position), so a large or adversarial
// body cannot make a rejection expensive.
const (
	// MaxVerifyBodyBytes is the largest dispatch body that is verified. The
	// gateway's text request limit is 32 MiB; larger bodies are left
	// unverified.
	MaxVerifyBodyBytes = 32 << 20
	// MaxVerifyEntries bounds the array elements one verification visits
	// (input items, content blocks, parts and their nested parts).
	MaxVerifyEntries = 1 << 17
	// MaxLearnBodyBytes is the largest dispatch body named-ID verification
	// (VerifyNamedID, the only source of NegativeEvidence) reads. Learning
	// needs more than the in-place walk: the whole body is first checked
	// for JSON syntax (encoding/json.Valid) and UTF-8, which is linear but
	// several times slower than the walk. It runs only after an upstream
	// rejection, so milliseconds are acceptable, but it is capped: a larger
	// body yields no evidence and the caller keeps its legacy handling.
	MaxLearnBodyBytes = 16 << 20
)

// jsonScan walks a JSON document in place. Every method takes the offset of
// a value and returns the offset just after it; ok is false on malformed
// input or when the entry budget is spent.
type jsonScan struct {
	b       []byte
	entries int
}

func newJSONScan(b []byte) *jsonScan { return &jsonScan{b: b, entries: MaxVerifyEntries} }

func (s *jsonScan) ws(i int) int {
	for i < len(s.b) {
		switch s.b[i] {
		case ' ', '\t', '\n', '\r':
			i++
		default:
			return i
		}
	}
	return i
}

// at reports whether the value at i starts with c.
func (s *jsonScan) at(i int, c byte) bool { return i < len(s.b) && s.b[i] == c }

// skipString skips the string starting at i (an opening quote).
func (s *jsonScan) skipString(i int) (int, bool) {
	j := i + 1
	for {
		k := bytes.IndexByte(s.b[j:], '"')
		if k < 0 {
			return len(s.b), false
		}
		q := j + k
		n := 0
		for p := q - 1; p > i && s.b[p] == '\\'; p-- {
			n++
		}
		if n%2 == 0 {
			return q + 1, true
		}
		j = q + 1
	}
}

// structural marks the bytes the container walk stops at.
var structural = func() (t [256]bool) {
	for _, c := range []byte(`"{}[]`) {
		t[c] = true
	}
	return t
}()

// skipValue skips any value starting at i (after whitespace).
func (s *jsonScan) skipValue(i int) (int, bool) {
	i = s.ws(i)
	if i >= len(s.b) {
		return i, false
	}
	switch s.b[i] {
	case '"':
		return s.skipString(i)
	case '{', '[':
		depth := 0
		for i < len(s.b) {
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
				depth++
			default: // '}' or ']'
				depth--
				if depth == 0 {
					return i + 1, true
				}
			}
			i++
		}
		return i, false
	default: // number or literal
		j := i
		for j < len(s.b) {
			c := s.b[j]
			if c == ',' || c == '}' || c == ']' || c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == ':' || c == '"' {
				break
			}
			j++
		}
		return j, j > i
	}
}

// object walks the object at i, calling fn with each key (without quotes,
// escapes decoded once here, so an escaped spelling of a key is the same key)
// and the offset of its value; fn returns the offset after the value.
func (s *jsonScan) object(i int, fn func(key []byte, v int) (int, bool)) (int, bool) {
	i = s.ws(i)
	if !s.at(i, '{') {
		return i, false
	}
	i = s.ws(i + 1)
	if s.at(i, '}') {
		return i + 1, true
	}
	for {
		if !s.at(i, '"') {
			return i, false
		}
		end, ok := s.skipString(i)
		if !ok {
			return end, false
		}
		key := s.b[i+1 : end-1]
		if bytes.IndexByte(key, '\\') >= 0 {
			if key, ok = decodeString(key); !ok {
				return end, false
			}
		}
		i = s.ws(end)
		if !s.at(i, ':') {
			return i, false
		}
		if i, ok = fn(key, s.ws(i+1)); !ok {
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

// array walks the array at i, calling fn with each element's index and
// offset. Every element spends one entry of the budget.
func (s *jsonScan) array(i int, fn func(n, v int) (int, bool)) (int, bool) {
	i = s.ws(i)
	if !s.at(i, '[') {
		return i, false
	}
	i = s.ws(i + 1)
	if s.at(i, ']') {
		return i + 1, true
	}
	for n := 0; ; n++ {
		if s.entries <= 0 {
			return i, false
		}
		s.entries--
		var ok bool
		if i, ok = fn(n, i); !ok {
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

// str returns the raw content of the string at i (without quotes; escapes
// left in place).
func (s *jsonScan) str(i int) ([]byte, int, bool) {
	if !s.at(i, '"') {
		end, ok := s.skipValue(i)
		return nil, end, ok
	}
	end, ok := s.skipString(i)
	if !ok {
		return nil, end, false
	}
	return s.b[i+1 : end-1], end, true
}

// decodeString decodes raw string content (escapes in place).
func decodeString(raw []byte) ([]byte, bool) {
	var decoded string
	if json.Unmarshal(append(append([]byte{'"'}, raw...), '"'), &decoded) != nil {
		return nil, false
	}
	return []byte(decoded), true
}

// rawEqual reports whether raw string content (escapes in place) equals name.
// Only an escaped value is decoded (and allocates, in proportion to its
// length).
func rawEqual(raw []byte, name string) bool {
	if bytes.IndexByte(raw, '\\') < 0 {
		return string(raw) == name
	}
	decoded, ok := decodeString(raw)
	return ok && string(decoded) == name
}

// keyIs compares an object key as object passes it (already decoded).
func keyIs(key []byte, name string) bool { return string(key) == name }

// member walks the logical request object of the body, as root says where
// it sits, and calls fn on the value of key. The document must be one
// well-formed top-level object; a key repeated on the way, an envelope
// that is missing or of the wrong type, the request in two places and
// trailing data all refuse.
//
//	DispatchRootRequest           the body is the request object
//	DispatchRootWSResponseCreate  a frame {"type":"response.create",...}: the
//	                              request is its "response" object when it has
//	                              one, the frame itself otherwise
//	DispatchRootGeminiRequest     an envelope {"request":{...},...}: the request
//	                              is its "request" object
func (s *jsonScan) member(root DispatchRoot, key string, fn func(v int) (int, bool)) bool {
	top := s.ws(0)
	switch root {
	case DispatchRootRequest:
		return s.objectMember(top, key, fn, true)
	case DispatchRootWSResponseCreate:
		offs, end, ok := s.members(top, "type", "response", key)
		if !ok || s.ws(end) != len(s.b) || offs[0] < 0 || !s.at(offs[0], '"') {
			return false
		}
		raw, _, ok := s.str(offs[0])
		if !ok || !rawEqual(raw, "response.create") {
			return false
		}
		if offs[1] >= 0 {
			if offs[2] >= 0 {
				return false // the request in two places
			}
			return s.objectMember(offs[1], key, fn, false)
		}
		if offs[2] < 0 {
			return false
		}
		_, ok = fn(offs[2])
		return ok
	case DispatchRootGeminiRequest:
		offs, end, ok := s.members(top, "request", key)
		if !ok || s.ws(end) != len(s.b) || offs[0] < 0 || offs[1] >= 0 {
			return false
		}
		return s.objectMember(offs[0], key, fn, false)
	}
	return false
}

// objectMember walks the object at i and calls fn on the value of key; a
// repeated key or a malformed object refuses. With whole, the object must be
// the entire document.
func (s *jsonScan) objectMember(i int, key string, fn func(v int) (int, bool), whole bool) bool {
	found := false
	end, ok := s.object(i, func(k []byte, v int) (int, bool) {
		if !keyIs(k, key) {
			return s.skipValue(v)
		}
		if found {
			return v, false // the same container twice is ambiguous
		}
		found = true
		return fn(v)
	})
	return ok && found && (!whole || s.ws(end) == len(s.b))
}

// members walks the object at i and returns the value offsets of keys (-1
// for a key that is absent) and the offset after the object; a repeated key
// among them refuses.
func (s *jsonScan) members(i int, keys ...string) ([3]int, int, bool) {
	offs := [3]int{-1, -1, -1}
	end, ok := s.object(i, func(k []byte, v int) (int, bool) {
		for n, key := range keys {
			if keyIs(k, key) {
				if offs[n] >= 0 {
					return v, false
				}
				offs[n] = v
			}
		}
		return s.skipValue(v)
	})
	return offs, end, ok
}
