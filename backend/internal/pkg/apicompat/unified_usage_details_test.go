package apicompat

import (
	"encoding/json"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"testing"
)

func TestUnifiedChatUsageDetailsRoundTrip(t *testing.T) {
	for _, tc := range []struct{ name, details string }{
		{"counts", `{"reasoning_tokens":2,"audio_tokens":3,"accepted_prediction_tokens":4,"rejected_prediction_tokens":1}`},
		{"explicit_zero", `{"reasoning_tokens":0}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var usage ChatUsage
			require.NoError(t, json.Unmarshal([]byte(`{"prompt_tokens":10,"completion_tokens":14,"total_tokens":24,"completion_tokens_details":`+tc.details+`}`), &usage))
			res := ChatUsageToResponsesUsage(&usage)
			wire, err := json.Marshal(res)
			require.NoError(t, err)
			require.JSONEq(t, tc.details, gjson.GetBytes(wire, "output_tokens_details").Raw)
			require.Equal(t, 24, res.TotalTokens)
			back := chatUsageFromResponsesUsage(res)
			wire, err = json.Marshal(back)
			require.NoError(t, err)
			require.JSONEq(t, tc.details, gjson.GetBytes(wire, "completion_tokens_details").Raw)
		})
	}
}

func TestUnifiedUsageDetailsMissingRemainMissing(t *testing.T) {
	var usage ChatUsage
	require.NoError(t, json.Unmarshal([]byte(`{"prompt_tokens":10,"completion_tokens":4,"total_tokens":14}`), &usage))
	res := ChatUsageToResponsesUsage(&usage)
	require.Nil(t, res.OutputTokensDetails)
	require.Equal(t, 14, res.TotalTokens)
}
