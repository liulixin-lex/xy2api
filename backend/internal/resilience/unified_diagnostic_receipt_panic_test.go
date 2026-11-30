//go:build unit

package resilience

import (
	"encoding/base64"
	"os"
	"os/exec"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/stretchr/testify/require"
)

type diagnosticReceiptPanicLogSink struct {
	writes   atomic.Uint64
	receipts atomic.Uint64
	panics   atomic.Uint64
}

func (s *diagnosticReceiptPanicLogSink) WriteLogEvent(event *logger.LogEvent) {
	s.writes.Add(1)
	switch event.Message {
	case "gateway.diagnostic_receipt":
		s.receipts.Add(1)
	case "resilience.worker_panic":
		s.panics.Add(1)
	}
	panic("synthetic diagnostic log sink failure")
}

func TestDiagnosticReceiptLoggerContainsSinkPanic(t *testing.T) {
	// Logger initialization bridges slog to the same zap backend. Isolate these
	// globals in our test binary so a broken recovery cannot crash other tests.
	const childEnv = "XY2API_TEST_DIAGNOSTIC_PANIC_CHILD"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestDiagnosticReceiptLoggerContainsSinkPanic$", "-test.count=1", "-test.timeout=15s", "-test.v")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		output, err := cmd.CombinedOutput()
		require.NoError(t, err, "isolated diagnostic logger regression:\n%s", output)
		t.Logf("isolated diagnostic logger regression:\n%s", output)
		return
	}

	require.NoError(t, logger.Init(logger.InitOptions{
		Level:           "info",
		Format:          "json",
		ServiceName:     "diagnostic-panic-test",
		Environment:     "test",
		StacktraceLevel: "none",
		Output:          logger.OutputOptions{ToStdout: true},
		Sampling:        logger.SamplingOptions{Enabled: false},
	}))
	t.Setenv("XY2API_DIAGNOSTIC_RECEIPT_KEY_VERSION", "9")
	t.Setenv("XY2API_DIAGNOSTIC_RECEIPT_KEY", base64.StdEncoding.EncodeToString([]byte(strings.Repeat("K", 32))))

	synctest.Test(t, func(t *testing.T) {
		sink := &diagnosticReceiptPanicLogSink{}
		logger.SetSink(sink)
		defer logger.SetSink(nil)
		before := CollabSafetySnapshot().ConsumerPanics
		stop := StartDiagnosticReceiptLoggerFromEnv()
		defer stop()
		require.NotNil(t, receiptObserver.Load())

		state := NewRequestState()
		state.EnableGatewayRequest(time.Now())
		state.BindDiagnosticTenant(41)
		state.NoteGatewaySend(71)
		state.NoteDispatch(time.Now(), "direct")
		synctest.Wait()

		// The receipt panics, and reporting that panic hits the same failed
		// sink. Both must be contained before this worker disables its observer.
		require.EqualValues(t, 2, sink.writes.Load())
		require.EqualValues(t, 1, sink.receipts.Load())
		require.EqualValues(t, 1, sink.panics.Load())
		require.Equal(t, before+1, CollabSafetySnapshot().ConsumerPanics)
		require.Nil(t, receiptObserver.Load())

		// Diagnostic failure must leave dispatch accounting and response facts
		// usable, including the observed provider usage source.
		require.True(t, state.SetGatewayResponseFacts(71, true, true, "upstream_json", false, false, "json"))
		require.EqualValues(t, 1, *state.Timing().DispatchCount)
		state.CompleteGatewayForward(true, false)
		meta, write := state.ClaimGatewayRequest(false)
		require.True(t, write)
		require.NotNil(t, meta.UsageObserved)
		require.True(t, *meta.UsageObserved)
		require.NotNil(t, meta.UsageSource)
		require.Equal(t, "upstream_json", *meta.UsageSource)
		t.Log("sink_writes=2 worker_panics=1 observer_disabled=true dispatches=1 usage_observed=true")
	})
}
