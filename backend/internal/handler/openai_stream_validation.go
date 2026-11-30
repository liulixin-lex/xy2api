package handler

import "github.com/tidwall/gjson"

const invalidStreamFieldTypeMessage = "invalid stream field type"

func parseOpenAICompatibleStream(body []byte) (bool, bool) {
	streamResult := gjson.GetBytes(body, "stream")
	if streamResult.Exists() && streamResult.Type != gjson.True && streamResult.Type != gjson.False {
		return false, false
	}
	return streamResult.Bool(), true
}

// Anthropic's existing typed decoder accepts a single null as its false default.
// Keep that compatibility while rejecting strings/numbers before account dispatch.
func parseAnthropicCompatibleStream(body []byte) (bool, bool) {
	value := gjson.GetBytes(body, "stream")
	if value.Type == gjson.Null {
		return false, true
	}
	return parseOpenAICompatibleStream(body)
}
