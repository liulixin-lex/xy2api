package service

import (
	"testing"

	"github.com/liulixin-lex/xy2api/internal/pkg/antigravity"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestCleanGeminiNativeThoughtSignatures_OnlyProtocolParts(t *testing.T) {
	input := []byte(`{"contents":[{"role":"model","parts":[{"text":"", "thoughtSignature":"sig_1"},{"functionCall":{"name":"a","args":{"signature":"keep"}},"thoughtSignature":"sig_2"}]},{"role":"user","parts":[{"functionResponse":{"response":{"thoughtSignature":"result"}}}]}],"cachedContent":{"parts":[{"thoughtSignature":"cached"}]},"tools":[{"parameters":{"properties":{"thoughtSignature":{"type":"string"}}}}]}`)
	got := CleanGeminiNativeThoughtSignatures(input)
	require.Equal(t, antigravity.DummyThoughtSignature, gjson.GetBytes(got, "contents.0.parts.0.thoughtSignature").String())
	require.Equal(t, antigravity.DummyThoughtSignature, gjson.GetBytes(got, "contents.0.parts.1.thoughtSignature").String())
	require.Equal(t, "result", gjson.GetBytes(got, "contents.1.parts.0.functionResponse.response.thoughtSignature").String())
	require.Equal(t, "cached", gjson.GetBytes(got, "cachedContent.parts.0.thoughtSignature").String())
	require.Equal(t, "string", gjson.GetBytes(got, "tools.0.parameters.properties.thoughtSignature.type").String())
	require.Equal(t, got, CleanGeminiNativeThoughtSignatures(got))
}

func TestCleanGeminiNativeThoughtSignatures_InvalidJSONReturnsOriginal(t *testing.T) {
	for _, s := range []string{`{"contents":[invalid-json]}`, `{"contents":[{"parts":[{"thoughtSignature":"sig"}]}]} trailing`, `{"contents":{"parts":[{"thoughtSignature":"business"}]}}`, `{ "contents" : [{"parts":{"thoughtSignature":"business"}}] }`} {
		require.Equal(t, []byte(s), CleanGeminiNativeThoughtSignatures([]byte(s)))
	}
}
