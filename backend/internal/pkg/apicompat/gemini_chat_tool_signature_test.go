//go:build unit

package apicompat

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestGeminiChatToolSignatureAssociation(t *testing.T) {
	const input = `{"model":"gemini","messages":[{"role":"assistant","tool_calls":[
		{"id":"same","type":"function","function":{"name":"one","arguments":"{}"},"extra_content":{"google":{"thought_signature":"signature-one"}}},
		{"id":"same","type":"function","function":{"name":"two","arguments":"{}"},"extra_content":{"google":{"thought_signature":"signature-two"}}}
	]},{"role":"tool","tool_call_id":"same","content":"fixture"}]}`
	for _, tc := range []struct {
		name, replacement, first string
	}{
		{"literal", input, "signature-one"},
		{"escaped key", strings.Replace(input, "thought_signature", `thought_\u0073ignature`, 1), "signature-one"},
		{"duplicate extension", strings.Replace(input, `"extra_content":`, `"extra_content":{},"extra_content":`, 1), ""},
		{"duplicate function", strings.Replace(input, `"function":`, `"function":{},"function":`, 1), ""},
		{"placeholder", strings.Replace(input, "signature-one", "skip_thought_signature_validator", 1), "skip_thought_signature_validator"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var chat ChatCompletionsRequest
			require.NoError(t, json.Unmarshal([]byte(tc.replacement), &chat))
			require.True(t, chat.ReadGeminiToolSignatures([]byte(tc.replacement)))
			intermediate, err := ChatCompletionsToResponses(&chat)
			require.NoError(t, err)
			require.NotContains(t, string(intermediate.Input), "signature-")
			claude, err := ResponsesToAnthropicRequest(intermediate)
			require.NoError(t, err)
			wire, err := json.Marshal(claude)
			require.NoError(t, err)
			require.Equal(t, "one", gjson.GetBytes(wire, "messages.0.content.0.name").Str)
			require.Equal(t, tc.first, gjson.GetBytes(wire, "messages.0.content.0.signature").Str)
			require.Equal(t, "two", gjson.GetBytes(wire, "messages.0.content.1.name").Str)
			require.Equal(t, "signature-two", gjson.GetBytes(wire, "messages.0.content.1.signature").Str)
		})
	}
}
