package service

import (
	"github.com/tidwall/gjson"
)

// normalizeKnownToolSearchArguments repairs only the known object-valued
// tool_search_call slot. Function arguments and custom input remain strings.
// Reusing the narrow reactive repair also makes proactive normalization idempotent.
func normalizeKnownToolSearchArguments(body []byte) ([]byte, bool, error) {
	input := gjson.GetBytes(body, "input")
	if !input.IsArray() {
		return body, false, nil
	}
	changedAny := false
	for index, item := range input.Array() {
		if item.Get("type").String() != "tool_search_call" {
			continue
		}
		if _, ok := openAIResponsesJSONStringObjectArguments(item.Get("arguments")); !ok {
			continue
		}
		normalized, _, changed, err := convertOpenAIResponsesToolSearchCallArguments(body, index)
		if err != nil {
			return nil, false, err
		}
		if changed {
			body, changedAny = normalized, true
		}
	}
	return body, changedAny, nil
}
