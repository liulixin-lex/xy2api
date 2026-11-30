package apicompat

import (
	"encoding/json"
	"github.com/tidwall/gjson"
	"strings"
)

// JSONFieldPresence is an internal parse observation, never a provider capability
// or authorization signal. Consumers select their own versioned field policy.
type JSONFieldPresence struct {
	Present     bool
	Null        bool
	Occurrences int
	Raw         json.RawMessage
}

// InspectJSONControlField examines only a root control field, leaving nested
// business properties untouched and preserving exact numeric and string bytes.
func InspectJSONControlField(body []byte, name string) JSONFieldPresence {
	var out JSONFieldPresence
	root := gjson.ParseBytes(body)
	if !root.IsObject() {
		return out
	}
	root.ForEach(func(k, v gjson.Result) bool {
		if strings.EqualFold(k.String(), name) {
			out.Present = true
			out.Null = v.Type == gjson.Null
			out.Occurrences++
			out.Raw = append(json.RawMessage(nil), v.Raw...)
		}
		return true
	})
	return out
}

// OriginalToolsField exposes presence to explicit catalog policies. The legacy
// converter keeps its existing omitempty serialization and empty-batch behavior.
func (r *ResponsesRequest) OriginalToolsField() JSONFieldPresence {
	if r == nil {
		return JSONFieldPresence{}
	}
	p := r.toolsPresence
	p.Raw = append(json.RawMessage(nil), p.Raw...)
	if !p.Present && r.Tools != nil {
		p.Present = true
		p.Occurrences = 1
		p.Raw, _ = json.Marshal(r.Tools)
	}
	return p
}
