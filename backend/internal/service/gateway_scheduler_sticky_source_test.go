//go:build unit

package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestGatewaySchedulerEntryStickySource(t *testing.T) {
	for _, tc := range []struct {
		name    string
		binding int64
		readErr error
		source  string
	}{
		{"hit", 1, nil, "cache"},
		{"missing", 0, nil, ""},
		{"read_error", 1, context.DeadlineExceeded, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, _, cache := newGatewayProbeTestService(probeTestAccounts(PlatformAnthropic), map[int64]int{}, map[string]int64{"sess": tc.binding}, nil)
			cache.readFailure = tc.readErr
			logs := captureSchedObsLogs(t)
			result := selectGatewayForProbeTest(t, t.Context(), svc, "sess", "model")
			if result.ReleaseFunc != nil {
				defer result.ReleaseFunc()
			}
			var sources []any
			for _, record := range schedObsLogRecords(t, logs) {
				if record["msg"] == "sticky.scheduler_entry" {
					sources = append(sources, record["sticky_source"])
				}
			}
			require.Equal(t, []any{tc.source}, sources)
		})
	}
}
