package resilience

import (
	"testing"

	"github.com/stretchr/testify/require"
)

// A document stored before the fields existed keeps its own values, even with a
// pre-output budget below the new nonstream default, and gets the defaults.
func TestGeminiTimeoutSettingsFromOlderDocuments(t *testing.T) {
	s, err := Parse(`{"budget":{"pre_output_budget_seconds":100,"max_attempts":7},"stall":{"text_stall_seconds":90}}`)
	require.NoError(t, err)
	require.Equal(t, 7, s.Budget.MaxAttempts)
	require.Equal(t, 150, s.Budget.GeminiNonstreamTimeoutSeconds)
	require.Equal(t, 90, s.Stall.TextStallSeconds)
	require.Equal(t, 240, s.Stall.GeminiTextStallSeconds)
	for _, raw := range []string{
		`{"budget":{"gemini_nonstream_timeout_seconds":4}}`, `{"budget":{"gemini_nonstream_timeout_seconds":291}}`,
		`{"stall":{"gemini_text_stall_seconds":29}}`, `{"stall":{"gemini_text_stall_seconds":281}}`,
	} {
		_, err := Parse(raw)
		require.Error(t, err, raw)
	}
}
