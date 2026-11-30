package httputil

import (
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedContinuationControl(t *testing.T) {
	for _, tc := range []struct {
		input, want string
		invalid     bool
	}{
		{`{"previous_response_id":"a","previous_response_id":"b"}`, "b", false},
		{`{"Previous_Response_ID":"b"}`, "b", false},
		{`{"previous_response_id":"b","previous_response_id":"a"}`, "a", false},
		{`{"previous_response_id":null}`, "", false},
		{`{"previous_response_id":null,"previous_response_id":null}`, "", false},
		{`{"previous_response_id":"a","previous_response_id":null}`, "", true},
		{`{"previous_response_id":null,"previous_response_id":"a"}`, "", true},
		{`{"previous_response_id":1}`, "", true},
	} {
		got, err := NormalizeContinuationControl([]byte(tc.input))
		if tc.invalid {
			require.ErrorIs(t, err, ErrAmbiguousContinuationControl)
			continue
		}
		require.NoError(t, err)
		require.Equal(t, tc.want, gjson.GetBytes(got, "previous_response_id").String())
		again, err := NormalizeContinuationControl(got)
		require.NoError(t, err)
		require.Equal(t, got, again)
	}
	input := []byte(`{"previous_response_id":"a","Previous_Response_ID":"b","metadata":{"previous_response_id":"business","serial":9007199254740993},"other":1,"other":2}`)
	got, err := NormalizeContinuationControl(input)
	require.NoError(t, err)
	require.Equal(t, `{"previous_response_id":"b","metadata":{"previous_response_id":"business","serial":9007199254740993},"other":1,"other":2}`, string(got))
}
