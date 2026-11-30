package apicompat

import (
	"encoding/json"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestUnifiedToolsPresence(t *testing.T) {
	for _, tc := range []struct {
		body          string
		present, null bool
		count         int
		raw           string
	}{
		{`{"input":"x"}`, false, false, 0, ""},
		{`{"input":"x","tools":null}`, true, true, 1, "null"},
		{`{"input":"x","tools":[]}`, true, false, 1, "[]"},
		{`{"input":"x","tools":[],"tools":[]}`, true, false, 2, "[]"},
	} {
		var req ResponsesRequest
		require.NoError(t, json.Unmarshal([]byte(tc.body), &req))
		p := req.OriginalToolsField()
		require.Equal(t, tc.present, p.Present)
		require.Equal(t, tc.null, p.Null)
		require.Equal(t, tc.count, p.Occurrences)
		require.Equal(t, tc.raw, string(p.Raw))
		wire, err := json.Marshal(req)
		require.NoError(t, err)
		require.NotContains(t, string(wire), "Occurrences")
		require.NotContains(t, string(wire), "toolsPresence")
	}
}
