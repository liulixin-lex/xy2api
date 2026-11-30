package httputil

import (
	"errors"
	"strings"

	"github.com/tidwall/gjson"
)

var ErrAmbiguousContinuationControl = errors.New("ambiguous previous_response_id control")

// NormalizeContinuationControl makes the exact pointer checked by ownership
// validation the only pointer sent upstream. Other fields remain raw, including
// nested business values and unrelated duplicate keys.
func NormalizeContinuationControl(body []byte) ([]byte, error) {
	if !gjson.ValidBytes(body) {
		return body, nil
	}
	root := gjson.ParseBytes(body)
	if !root.IsObject() {
		return body, nil
	}
	count, nulls := 0, 0
	noncanonical, invalid := false, false
	var last gjson.Result
	root.ForEach(func(k, v gjson.Result) bool {
		if strings.EqualFold(k.String(), "previous_response_id") {
			count++
			last = v
			noncanonical = noncanonical || k.Raw != `"previous_response_id"`
			if v.Type == gjson.Null {
				nulls++
			} else if v.Type != gjson.String {
				invalid = true
			}
		}
		return true
	})
	if invalid || (nulls > 0 && nulls != count) {
		return nil, ErrAmbiguousContinuationControl
	}
	if count == 0 || (count == 1 && !noncanonical) {
		return body, nil
	}
	out := make([]byte, 0, len(body))
	out = append(out, '{')
	fields, seen := 0, 0
	root.ForEach(func(k, v gjson.Result) bool {
		control := strings.EqualFold(k.String(), "previous_response_id")
		if control {
			seen++
			if seen != count {
				return true
			}
		}
		if fields > 0 {
			out = append(out, ',')
		}
		fields++
		if control {
			out = append(out, `"previous_response_id":`...)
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
