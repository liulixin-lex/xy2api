//go:build unit

package opaquestatequeries

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestChildTaskTerminalCounts(t *testing.T) {
	s := store{t: t, db: startPostgres(t), base: time.Now().UTC()}
	doc := `{"final":{"outcome":"failed","child":true,"behavior":"current_task_protection","action":"current_task_refused"},"actions":[{"action":"current_task_refused"}]}`
	s.add("usage_logs", "child", 1, 3, 0, doc)
	s.add("gateway_unbilled_requests", "child", 1, 3, 0, doc)
	// The terminal survives even when the bounded action list was full.
	s.add("usage_logs", "child-truncated", 1, 3, 0, `{"final":{"child":true,"action":"current_task_refused"}}`)
	s.add("usage_logs", "root", 1, 3, 0, `{"actions":[{"action":"opaque_refused"}]}`)
	rows, err := queryRows(t, s.db, "b15_v3_stop_line_lossy", s.base.Add(-time.Hour), s.base.Add(time.Hour))
	require.NoError(t, err)
	values := map[string]any{}
	for _, row := range rows {
		metric, ok := row["metric"].(string)
		require.True(t, ok, "expected a string metric name")
		values[metric] = row["value"]
	}
	require.EqualValues(t, 2, values["v3_total"])
	require.EqualValues(t, 2, values["v3_unknown"])
	for _, k := range []string{"v3_parent_completed", "v3_interrupted"} {
		require.Contains(t, values, k)
		require.Nil(t, values[k])
	}
}
