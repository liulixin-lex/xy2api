package httputil

import (
	"errors"
	"github.com/tidwall/gjson"
	"strings"
)

var ErrAmbiguousStreamControl = errors.New("ambiguous top-level stream field")

// NormalizeInferenceStream aligns duplicate boolean controls with encoding/json's
// last-value binding before gjson-based admission and a typed converter diverge.
// Only root stream keys are touched. Business schemas and numeric lexemes stay raw.
// A single alias is canonicalized; its legacy type handling stays with the endpoint.
func NormalizeInferenceStream(body []byte) ([]byte, error) {
	if !gjson.ValidBytes(body) {
		return body, nil
	}
	root := gjson.ParseBytes(body)
	if !root.IsObject() {
		return body, nil
	}
	count := 0
	canonical := false
	invalid := false
	var last gjson.Result
	root.ForEach(func(k, v gjson.Result) bool {
		if strings.EqualFold(k.String(), "stream") {
			count++
			canonical = k.Str == "stream"
			last = v
			if v.Type != gjson.True && v.Type != gjson.False {
				invalid = true
			}
		}
		return true
	})
	if count == 0 || count == 1 && canonical {
		return body, nil
	}
	// Mixed null/type duplicates have different decoder semantics; do not guess.
	if count > 1 && invalid {
		return nil, ErrAmbiguousStreamControl
	}
	out := make([]byte, 0, len(body))
	out = append(out, '{')
	fields := 0
	seen := 0
	root.ForEach(func(k, v gjson.Result) bool {
		stream := strings.EqualFold(k.String(), "stream")
		if stream {
			seen++
			if seen != count {
				return true
			}
		}
		if fields > 0 {
			out = append(out, ',')
		}
		fields++
		if stream {
			out = append(out, []byte("\"stream\":")...)
			out = append(out, last.Raw...)
		} else {
			out = append(out, k.Raw...)
			out = append(out, ':')
			out = append(out, v.Raw...)
		}
		return true
	})
	return append(out, '}'), nil
}
