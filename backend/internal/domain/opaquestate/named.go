package opaquestate

import (
	"bytes"
	"encoding/json"
	"io"
	"strings"
)

// Two different things are read from an upstream error's wording. The
// diagnostic template match (matchTemplate, used by ProjectText) recognizes
// sentences leniently and only ever produces template IDs and digests. The
// item ID that may back learning (NamedItemFromError) is read strictly: a
// name that is not complete, unambiguous and well delimited names nothing,
// and the caller keeps its legacy handling.

// NamedItemFromError returns the item ID an upstream error body (a JSON
// error object, an SSE/WS error frame payload or plain text) names, for
// VerifyNamedID. It names an item only when every designation in the body
// agrees:
//
//   - structured: item_id or itemId of the frame, of its response object and
//     of every error object down the wrapping (nested error objects and
//     JSON-encoded messages, at most 8 levels); each must be a string ID
//     (null and "" are no designation; any other type is an anomaly);
//   - textual: an anchored sentence naming one complete ID token,
//     "The encrypted content for item <ID> could not be verified" or
//     "Encrypted content could not be verified for item <ID>", the token
//     delimited on both sides (optionally in backticks) and "for item"
//     appearing once in that text; a "for item" in any other wording is an
//     anomaly.
//
// An ID is 1-256 bytes of [A-Za-z0-9_-]. A JSON body is decoded keeping
// repeated keys: a key repeated in any object, two designations that
// differ, an anomaly, a malformed JSON body (or one that is not an object)
// and a body beyond MaxProjectedInput all name nothing. The result is
// evidence for VerifyNamedID only; it is never stored. Even a clean name
// shows only what the upstream claims it rejected.
func NamedItemFromError(body []byte) NamedItem {
	return namedItemFromError(body, maxTemplateInput)
}

func namedItemFromError(body []byte, maxText int) NamedItem {
	if len(body) > MaxProjectedInput {
		return NamedItem{}
	}
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		return NamedItem{}
	}
	c := nameCollector{maxText: maxText}
	switch trimmed[0] {
	case '{':
		root, ok := decodeStrict(trimmed)
		if !ok || root.kind != '{' {
			return NamedItem{}
		}
		c.layer(root, 0)
	case '[', '"':
		return NamedItem{} // JSON that is not an error object
	default:
		c.text(string(trimmed))
	}
	if c.bad {
		return NamedItem{}
	}
	return NamedItem{id: c.id}
}

// nameCollector gathers every designation of a body; they must agree.
type nameCollector struct {
	maxText int
	id      string
	bad     bool
}

func (c *nameCollector) note(id string) {
	switch {
	case c.bad:
	case !validItemID(id):
		c.bad = true
	case c.id == "":
		c.id = id
	case c.id != id:
		c.bad = true
	}
}

// layer notes what object o designates and follows the error wrapped in it.
func (c *nameCollector) layer(o *jnode, depth int) {
	if depth > maxUnwrapDepth {
		c.bad = true // too deep to judge
		return
	}
	for _, key := range []string{"item_id", "itemId"} {
		switch v := o.get(key); {
		case v == nil, v.kind == 'n', v.kind == '"' && v.str == "":
		case v.kind == '"':
			c.note(v.str)
		default:
			c.bad = true
		}
	}
	for _, key := range []string{"error", "response"} {
		if v := o.get(key); v != nil && v.kind == '{' {
			c.layer(v, depth+1)
		}
	}
	for _, key := range []string{"message", "error"} {
		v := o.get(key)
		if v == nil || v.kind != '"' {
			continue
		}
		if t := strings.TrimSpace(v.str); strings.HasPrefix(t, "{") {
			// A JSON-encoded wrapped error; one that cannot be read strictly
			// (a repeated key, malformed) is not reread as a sentence.
			if inner, ok := decodeStrict([]byte(t)); ok && inner.kind == '{' {
				c.layer(inner, depth+1)
			} else {
				c.bad = true
			}
			continue
		}
		c.text(v.str)
	}
}

// text notes the item a sentence names.
func (c *nameCollector) text(t string) {
	switch id, st := learnableTextID(t, c.maxText); st {
	case textNameOne:
		c.note(id)
	case textNameBad:
		c.bad = true
	}
}

const (
	textNameNone = iota
	textNameOne
	textNameBad
)

// The two anchored sentences that name an item, lower case.
const (
	namedSentenceLead    = "the encrypted content for item " // ... <ID> could not be verified
	namedSentenceLeadEnd = " could not be verified"
	namedSentenceTail    = "encrypted content could not be verified for item " // ... <ID><boundary>
)

// learnableTextID reads the item a sentence names: none, exactly one, or an
// anomaly (a "for item" that is not one clean token in an anchored
// sentence, or that appears more than once).
func learnableTextID(t string, maxText int) (string, int) {
	if len(t) > maxText {
		return "", textNameBad
	}
	lower := asciiLower(t)
	at := strings.Index(lower, "for item")
	if at < 0 {
		return "", textNameNone
	}
	if strings.Contains(lower[at+1:], "for item") {
		return "", textNameBad
	}
	// "The encrypted content for item <ID> could not be verified"
	if lead := at - len("the encrypted content "); lead >= 0 && strings.HasPrefix(lower[lead:], namedSentenceLead) &&
		wordStart(lower, lead) {
		id, end, ok := itemToken(t, lead+len(namedSentenceLead))
		if ok && strings.HasPrefix(lower[end:], namedSentenceLeadEnd) && wordEnd(lower, end+len(namedSentenceLeadEnd)) {
			return id, textNameOne
		}
		return "", textNameBad
	}
	// "Encrypted content could not be verified for item <ID>"
	if lead := at - len("encrypted content could not be verified "); lead >= 0 &&
		strings.HasPrefix(lower[lead:], namedSentenceTail) && wordStart(lower, lead) {
		id, end, ok := itemToken(t, lead+len(namedSentenceTail))
		if ok && tokenBoundary(t, end) {
			return id, textNameOne
		}
	}
	return "", textNameBad
}

// itemToken reads an ID token at i, optionally in backticks; it returns the
// ID and the offset after the token (and its closing backtick).
func itemToken(t string, i int) (string, int, bool) {
	quoted := i < len(t) && t[i] == '`'
	if quoted {
		i++
	}
	j := i
	for j < len(t) && idByte(t[j]) {
		j++
	}
	id := t[i:j]
	if quoted {
		if j >= len(t) || t[j] != '`' {
			return "", j, false
		}
		j++
	}
	return id, j, validItemID(id)
}

// tokenBoundary reports whether a token ending at i is delimited: the end
// of the text, whitespace, one of ,;:)] or a full stop that ends the text or
// is followed by whitespace.
func tokenBoundary(t string, i int) bool {
	if i >= len(t) {
		return true
	}
	switch t[i] {
	case ' ', '\t', '\n', '\r', ',', ';', ':', ')', ']':
		return true
	case '.':
		return i+1 >= len(t) || t[i+1] == ' ' || t[i+1] == '\t' || t[i+1] == '\n' || t[i+1] == '\r'
	}
	return false
}

// wordStart and wordEnd report whether an anchored phrase is not part of a
// longer word.
func wordStart(t string, i int) bool { return i == 0 || !idByte(t[i-1]) }
func wordEnd(t string, i int) bool   { return i >= len(t) || !idByte(t[i]) }

func idByte(c byte) bool {
	return c == '_' || c == '-' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
}

// validItemID reports whether id is 1-256 bytes of [A-Za-z0-9_-].
func validItemID(id string) bool {
	if id == "" || len(id) > maxNamedItemLength {
		return false
	}
	for i := 0; i < len(id); i++ {
		if !idByte(id[i]) {
			return false
		}
	}
	return true
}

func asciiLower(t string) string {
	b := []byte(t)
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + 'a' - 'A'
		}
	}
	return string(b)
}

// jnode is a JSON value decoded without losing repeated keys (an error body
// is small: at most MaxProjectedInput).
type jnode struct {
	kind byte // '{' object, '[' array, '"' string, 'n' null, 'v' other scalar
	str  string
	keys []string
	vals []*jnode
}

// get returns the member key of an object (keys are unique), or nil.
func (n *jnode) get(key string) *jnode {
	for i, k := range n.keys {
		if k == key {
			return n.vals[i]
		}
	}
	return nil
}

// maxErrorDepth bounds the nesting of an error body.
const maxErrorDepth = 64

// decodeStrict decodes one JSON document; a repeated key in any object
// (compared decoded), malformed input, nesting deeper than maxErrorDepth
// and trailing data fail.
func decodeStrict(b []byte) (*jnode, bool) {
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	n, ok := strictValue(dec, 0)
	if !ok {
		return nil, false
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, false
	}
	return n, true
}

func strictValue(dec *json.Decoder, depth int) (*jnode, bool) {
	if depth > maxErrorDepth {
		return nil, false
	}
	tok, err := dec.Token()
	if err != nil {
		return nil, false
	}
	switch t := tok.(type) {
	case json.Delim:
		switch t {
		case '{':
			n := &jnode{kind: '{'}
			seen := map[string]bool{}
			for dec.More() {
				kt, err := dec.Token()
				if err != nil {
					return nil, false
				}
				k, ok := kt.(string)
				if !ok || seen[k] {
					return nil, false // a repeated key could be read either way
				}
				seen[k] = true
				v, ok := strictValue(dec, depth+1)
				if !ok {
					return nil, false
				}
				n.keys, n.vals = append(n.keys, k), append(n.vals, v)
			}
			if end, err := dec.Token(); err != nil || end != json.Delim('}') {
				return nil, false
			}
			return n, true
		case '[':
			for dec.More() {
				if _, ok := strictValue(dec, depth+1); !ok {
					return nil, false
				}
			}
			if end, err := dec.Token(); err != nil || end != json.Delim(']') {
				return nil, false
			}
			return &jnode{kind: '['}, true
		}
		return nil, false
	case string:
		return &jnode{kind: '"', str: t}, true
	case nil:
		return &jnode{kind: 'n'}, true
	default:
		return &jnode{kind: 'v'}, true
	}
}
