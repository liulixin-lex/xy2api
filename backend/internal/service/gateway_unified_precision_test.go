package service

import (
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedGatewayWrapperPrecision(t *testing.T) {
	input := []byte(`{"contents":[{"role":"model","parts":[{"functionCall":{"name":"read","args":{"serial":9007199254740993,"ratio":0.10000000000000001,"exponent":1.2300e-12}}}]}],"tools":[{"googleSearch":{}},{"functionDeclarations":[{"name":"read","parameters":{"type":"object","properties":{"serial":{"const":9007199254740993}}}}]}]}`)
	identity, err := injectIdentityPatchToGeminiRequest(input)
	require.NoError(t, err)
	mixed, err := enableMixedGeminiToolInvocations(identity)
	require.NoError(t, err)
	wrapped, err := (&AntigravityGatewayService{}).wrapV1InternalRequest("fixture-project", "gemini-3.1-pro", mixed)
	require.NoError(t, err)
	for _, tc := range []struct {
		name, prefix string
		body         []byte
	}{{"identity", "", identity}, {"mixed", "", mixed}, {"wrapper", "request.", wrapped}} {
		t.Run(tc.name, func(t *testing.T) {
			path := tc.prefix + "contents.0.parts.0.functionCall.args."
			require.Equal(t, "9007199254740993", gjson.GetBytes(tc.body, path+"serial").Raw)
			require.Equal(t, "0.10000000000000001", gjson.GetBytes(tc.body, path+"ratio").Raw)
			require.Equal(t, "1.2300e-12", gjson.GetBytes(tc.body, path+"exponent").Raw)
		})
	}
	require.False(t, gjson.GetBytes(mixed, "tools.0.googleSearch").Exists())
	require.Equal(t, "9007199254740993", gjson.GetBytes(mixed, "tools.0.functionDeclarations.0.parameters.properties.serial.const").Raw)
}

func TestUnifiedGatewayRepairPrecision(t *testing.T) {
	input := []byte(`{"model":"claude-sonnet-4-5","thinking":{"type":"enabled"},"metadata":{"serial":9007199254740993},"messages":[{"role":"assistant","content":[{"type":"thinking","thinking":"planning"},{"type":"text","text":""},{"type":"tool_use","id":"c1","name":"read","input":{"serial":9007199254740993,"ratio":0.10000000000000001,"exponent":1.2300e-12}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"c1","content":"done"}]}]}`)
	for _, tc := range []struct {
		name string
		fn   func([]byte) []byte
	}{
		{"empty text", StripEmptyTextBlocks},
		{"thinking filter", func(b []byte) []byte { return filterThinkingBlocksInternal(b, false) }},
		{"thinking retry", func(b []byte) []byte { return FilterThinkingBlocksForRetry(b, "claude-sonnet-4-5") }},
		{"tool retry", func(b []byte) []byte { return FilterSignatureSensitiveBlocksForRetry(b, "claude-sonnet-4-5") }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := tc.fn(input)
			require.True(t, gjson.ValidBytes(got))
			require.NotEqual(t, string(input), string(got), "exercise an actual rewrite")
			require.Equal(t, "9007199254740993", gjson.GetBytes(got, "metadata.serial").Raw)
			// The last legacy retry projects tool inputs to text. Their exact
			// numeric tokens must survive in both that text and structured forms.
			for _, token := range []string{"9007199254740993", "0.10000000000000001", "1.2300e-12"} {
				require.Contains(t, gjson.GetBytes(got, "messages").Raw, token)
			}
		})
	}
}
