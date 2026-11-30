package service

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestUnifiedStreamTailTracksEveryTextPart(t *testing.T) {
	for _, slot := range []string{`"item_id":"B","content_index":0`, `"item_id":"A","content_index":1`} {
		var e openAIStreamTailEvidence
		e.observe([]byte(`{"item_id":"A","content_index":0,"delta":"a"}`), "response.output_text.delta")
		e.observe([]byte(`{`+slot+`,"delta":"b"}`), "response.output_text.delta")
		e.observe([]byte(`{"item_id":"A","content_index":0,"text":"a"}`), "response.output_text.done")
		require.False(t, e.complete(), slot)
		e.observe([]byte(`{`+slot+`,"text":"b"}`), "response.output_text.done")
		require.True(t, e.complete(), slot)
	}
	var legacy openAIStreamTailEvidence
	legacy.observe([]byte(`{"delta":"ok"}`), "response.output_text.delta")
	legacy.observe([]byte(`{"text":"ok","output_index":0,"content_index":0}`), "response.output_text.done")
	require.True(t, legacy.complete())
}
