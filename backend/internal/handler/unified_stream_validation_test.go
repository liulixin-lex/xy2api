package handler

import (
	"encoding/json"
	pkghttputil "github.com/liulixin-lex/xy2api/internal/pkg/httputil"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestUnifiedStreamAdmissionMatchesTypedForward(t *testing.T) {
	for _, body := range []string{`{"stream":false,"stream":true}`, `{"stream":true,"stream":false}`, `{"stream":true,"Stream":false}`} {
		normalized, err := pkghttputil.NormalizeInferenceStream([]byte(body))
		require.NoError(t, err)
		stream, valid := parseOpenAICompatibleStream(normalized)
		require.True(t, valid)
		var forward struct{ Stream bool }
		require.NoError(t, json.Unmarshal(normalized, &forward))
		require.Equal(t, forward.Stream, stream)
	}
}

func TestUnifiedMessagesStreamTypeCompatibility(t *testing.T) {
	for _, body := range []string{"{}", `{"stream":null}`, `{"stream":false}`, `{"stream":true}`} {
		_, valid := parseAnthropicCompatibleStream([]byte(body))
		require.True(t, valid)
	}
	for _, body := range []string{`{"stream":"true"}`, `{"stream":1}`, `{"stream":[]}`, `{"stream":{}}`} {
		_, valid := parseAnthropicCompatibleStream([]byte(body))
		require.False(t, valid)
	}
}
