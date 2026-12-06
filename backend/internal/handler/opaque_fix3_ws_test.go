//go:build unit

package handler

import (
	"encoding/json"
	"sync/atomic"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// The review's two-round loopback: a real WebSocket client and upstream in
// passthrough mode, and a test-only pause between the second frame's
// successful physical write and its report, held until that turn's record
// was exported (the downstream relay reads the terminal frame and bills on
// its own goroutine). The second turn's settlement claims the pending write:
// its record says the frame was sent but unconfirmed, the late report
// writes nothing after the seal and is counted as a claimed late return.
// The upstream received both frames and the client every reply, as without
// the pause.
func TestOpaqueWSFrameWriteClaimedAcrossTurns(t *testing.T) {
	withHandlerResilience(t, nil)
	installParityDigester(t)
	completed := `{"type":"response.completed","response":` + parityResponseJSON + `}`
	delta := `{"type":"response.output_text.delta","delta":"answer"}`
	first := `{"type":"response.create","model":"gpt-5.1","input":[{"role":"user","content":"q"}]}`
	second := `{"type":"response.create","model":"gpt-5.1","input":[{"role":"user","content":"again"}]}`
	script := func(int, []byte) ([]string, bool, bool) { return []string{delta, completed}, false, false }

	var frames, held atomic.Int32
	restore := resilience.SetFrameWrittenHookForTest(func(sealed func() bool) {
		if frames.Add(1) != 2 {
			return
		}
		deadline := time.Now().Add(5 * time.Second)
		for !sealed() && time.Now().Before(deadline) {
			time.Sleep(2 * time.Millisecond)
		}
		if sealed() {
			held.Add(1)
		}
	})
	defer restore()
	late := resilience.OpaqueStateHealthCount(resilience.OpaqueCountFrameWriteClaimedLate)
	out := parityWSRun(t, service.OpenAIWSIngressModePassthrough, script, []string{first, second}, false, true)
	require.Equal(t, int32(1), held.Load(), "the second frame's report was held past its turn's export")
	require.Len(t, out.Sends, 2)
	require.Equal(t, []string{delta, completed, delta, completed}, out.Received)
	require.Equal(t, 2, out.Records)
	require.Zero(t, out.lateWrites, "a claimed late return is not a write after the seal")
	require.Equal(t, late+1, resilience.OpaqueStateHealthCount(resilience.OpaqueCountFrameWriteClaimedLate))
	sents := map[string]int{}
	for _, raw := range out.records {
		var rec struct {
			Dispatch []struct {
				Sent string `json:"sent"`
			} `json:"dispatch"`
		}
		require.NoError(t, json.Unmarshal(raw, &rec))
		require.Len(t, rec.Dispatch, 1)
		sents[rec.Dispatch[0].Sent]++
	}
	require.Equal(t, map[string]int{string(opaquestate.SentYes.String()): 1, opaquestate.SentUncertain.String(): 1}, sents,
		"the first frame is confirmed; the second, claimed at its settlement, is unconfirmed")
}
