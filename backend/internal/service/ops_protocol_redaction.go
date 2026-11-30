package service

import (
	"encoding/json"
	"strings"
)

// Error diagnostics can contain echoed request fields. Remove opaque protocol
// payloads before queueing without changing the request or error classification.
func redactOpsProtocolJSON(raw string) string {
	var value any
	if decodeOpenAIJSONUseNumber([]byte(raw), &value) != nil {
		return raw
	}
	var redact func(any, int) any
	redact = func(value any, depth int) any {
		if depth >= 32 {
			return "[REDACTED]"
		}
		switch node := value.(type) {
		case map[string]any:
			for key, child := range node {
				private := isSensitiveKey(key)
				switch strings.ToLower(strings.TrimSpace(key)) {
				case "arguments", "grammar", "encrypted_content", "file_data", "input", "messages", "contents", "prompt", "instructions":
					private = true
				}
				if private {
					node[key] = "[REDACTED]"
				} else {
					node[key] = redact(child, depth+1)
				}
			}
			return node
		case []any:
			for index, child := range node {
				node[index] = redact(child, depth+1)
			}
			return node
		case string:
			// Some providers encode their nested error object as a JSON string.
			trimmed := strings.TrimSpace(node)
			if len(trimmed) > 1 && (trimmed[0] == '{' || trimmed[0] == '[') {
				var nested any
				if decodeOpenAIJSONUseNumber([]byte(trimmed), &nested) == nil {
					if encoded, err := json.Marshal(redact(nested, depth+1)); err == nil {
						return string(encoded)
					}
				}
			}
		}
		return value
	}
	encoded, err := json.Marshal(redact(value, 0))
	if err != nil {
		return "[REDACTED]"
	}
	return string(encoded)
}
