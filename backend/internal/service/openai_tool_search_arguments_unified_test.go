package service

import (
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"testing"
)

func TestUnifiedKnownToolSearchArguments(t *testing.T) {
	body := []byte(`{"input":[{"type":"tool_search_call","arguments":"{\"n\":9007199254740993,\"q\":\"a\"}"},{"type":"function_call","arguments":"{\"n\":9007199254740993}"},{"type":"custom_tool_call","input":"{\"q\":\"a\"}"}]}`)
	got, changed, err := normalizeKnownToolSearchArguments(body)
	require.NoError(t, err)
	require.True(t, changed)
	require.True(t, gjson.GetBytes(got, "input.0.arguments").IsObject())
	require.Equal(t, "9007199254740993", gjson.GetBytes(got, "input.0.arguments.n").Raw)
	require.Equal(t, gjson.GetBytes(body, "input.1").Raw, gjson.GetBytes(got, "input.1").Raw)
	require.Equal(t, gjson.GetBytes(body, "input.2").Raw, gjson.GetBytes(got, "input.2").Raw)
	next, changed, err := normalizeKnownToolSearchArguments(got)
	require.NoError(t, err)
	require.False(t, changed)
	require.Equal(t, got, next)
}

func TestUnifiedKnownToolSearchArgumentsDoesNotGuess(t *testing.T) {
	for _, body := range []string{
		`{"input":[{"type":"tool_search_call","arguments":"{broken"}]}`,
		`{"input":[{"type":"tool_search_call","arguments":"[]"}]}`,
		`{"input":[{"type":"function_call","arguments":"{\"q\":\"a\"}"}]}`,
	} {
		got, changed, err := normalizeKnownToolSearchArguments([]byte(body))
		require.NoError(t, err)
		require.False(t, changed)
		require.Equal(t, body, string(got))
	}
}

func TestUnifiedKnownToolSearchArgumentsMultiple(t *testing.T) {
	body := []byte(`{"input":[{"type":"tool_search_call","arguments":"{\"n\":9007199254740993}"},{"type":"tool_search_call","arguments":"{\"limit\":0}"}]}`)
	got, changed, err := normalizeKnownToolSearchArguments(body)
	require.NoError(t, err)
	require.True(t, changed)
	require.Equal(t, "9007199254740993", gjson.GetBytes(got, "input.0.arguments.n").Raw)
	require.Equal(t, "0", gjson.GetBytes(got, "input.1.arguments.limit").Raw)
	next, changed, err := normalizeKnownToolSearchArguments(got)
	require.NoError(t, err)
	require.False(t, changed)
	require.Equal(t, got, next)
}
