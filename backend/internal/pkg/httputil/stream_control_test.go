package httputil

import (
	"encoding/json"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"testing"
)

func TestUnifiedStreamControls(t *testing.T) {
	for _, body := range []string{
		`{"Stream":true,"n":9007199254740993,"tools":[{"stream":"business"}]}`,
		`{"STREAM":false,"n":9007199254740993,"tools":[{"stream":"business"}]}`,
		`{"stream":false,"stream":true,"n":9007199254740993,"tools":[{"stream":"business"}]}`,
		`{"stream":true,"stream":false,"n":9007199254740993,"tools":[{"stream":"business"}]}`,
		`{"stream":false,"Stream":true,"n":9007199254740993,"tools":[{"stream":"business"}]}`,
	} {
		var old struct{ Stream bool }
		require.NoError(t, json.Unmarshal([]byte(body), &old))
		got, err := NormalizeInferenceStream([]byte(body))
		require.NoError(t, err)
		require.Equal(t, old.Stream, gjson.GetBytes(got, "stream").Bool())
		require.Equal(t, "9007199254740993", gjson.GetBytes(got, "n").Raw)
		require.Equal(t, "business", gjson.GetBytes(got, "tools.0.stream").String())
		var typed struct{ Stream bool }
		require.NoError(t, json.Unmarshal(got, &typed))
		require.Equal(t, old.Stream, typed.Stream)
		again, err := NormalizeInferenceStream(got)
		require.NoError(t, err)
		require.Equal(t, got, again)
	}
}

func TestUnifiedStreamSingleAliasKeepsEndpointTypePolicy(t *testing.T) {
	for _, value := range []string{`null`, `"true"`, `1`, `{}`} {
		got, err := NormalizeInferenceStream([]byte(`{"Stream":` + value + `}`))
		require.NoError(t, err)
		require.Equal(t, `{"stream":`+value+`}`, string(got))
	}
}

func TestUnifiedStreamControlsPreserveSingleAndRejectAmbiguity(t *testing.T) {
	for _, body := range []string{`{"stream":true}`, `{"stream":null}`, `{"stream":"true"}`, `{"tools":[{"stream":false,"stream":true}]}`} {
		got, err := NormalizeInferenceStream([]byte(body))
		require.NoError(t, err)
		require.Equal(t, body, string(got))
	}
	_, err := NormalizeInferenceStream([]byte(`{"stream":true,"stream":null}`))
	require.ErrorIs(t, err, ErrAmbiguousStreamControl)
}
