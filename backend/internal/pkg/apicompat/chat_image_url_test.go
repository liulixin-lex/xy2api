package apicompat

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestChatImageURLAcceptsBareString(t *testing.T) {
	for raw, want := range map[string]ChatImageURL{
		`[{"type":"image_url","image_url":"https://x/y.png"}]`:                         {URL: "https://x/y.png"},
		`[{"type":"image_url","image_url":{"url":"https://x/y.png","detail":"high"}}]`: {URL: "https://x/y.png", Detail: "high"},
	} {
		parsed, err := parseChatMessageContent(json.RawMessage(raw))
		require.NoError(t, err, raw)
		require.Len(t, parsed.Parts, 1)
		require.Equal(t, want, *parsed.Parts[0].ImageURL)
	}
	_, err := parseChatMessageContent(json.RawMessage(`[{"type":"image_url","image_url":5}]`))
	require.Error(t, err)
	out, err := json.Marshal(ChatImageURL{URL: "https://x/y.png"})
	require.NoError(t, err)
	require.JSONEq(t, `{"url":"https://x/y.png"}`, string(out))
}
