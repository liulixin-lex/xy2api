//go:build unit

package resilience

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/require"
)

// budgetBodies are the shapes the review measured at their worst: an agent
// history, a conversation full of quoted text (escapes), and plain text
// without any protocol container, each of about size bytes.
func budgetBodies(size int) map[string][]byte {
	history := `{"type":"reasoning","encrypted_content":"` + strings.Repeat("QUJD", 2048) + `"},` +
		`{"role":"user","content":[{"type":"input_text","text":"` + strings.Repeat("lorem ipsum ", 600) + `"}]}`
	room := size - 256 // the JSON around the repeated part
	n := room / (len(history) + 1)
	quoted := `she said \"hi\" `
	return map[string][]byte{
		"history": []byte(`{"model":"m","input":[` + strings.TrimSuffix(strings.Repeat(history+",", n), ",") + `]}`),
		"quoted":  []byte(`{"model":"m","input":[{"role":"user","content":"` + strings.Repeat(quoted, room/len(quoted)) + `"}]}`),
		"plain":   []byte(`{"model":"m","prompt":"` + strings.Repeat("lorem ipsum ", room/12) + `"}`),
	}
}

// sendThroughObservation runs what one request does from ingress to its
// first send, with the production entry points: the ingress census and
// digest, the turn, the attempt slot, the request built by the registering
// constructor, and the observed transport. It returns the time from the
// start to the moment the transport below the observation is entered.
func sendThroughObservation(ctx context.Context, body []byte, record bool, base http.RoundTripper) (time.Duration, *http.Response, error) {
	start := time.Now()
	st := NewRequestState()
	ctx = WithRequestState(ctx, st)
	st.EnableGatewayRequest(start, GatewayRequestScopeText)
	restore := SetOpaqueRecordingForTest(record)
	defer restore()
	if OpaqueObservationEnabled() {
		in := TakeOpaqueIngress(body, opaquestate.PlatformOpenAI, opaquestate.DispatchRootRequest)
		ctx = WithOpaqueTurn(ctx, st.StartOpaqueTurn(42, in))
	}
	ctx = WithDispatchSlot(ctx, opaquestate.PlatformOpenAI)
	var entered time.Duration
	timed := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		entered = time.Since(start)
		return base.RoundTrip(r)
	})
	req, err := NewDispatchRequest(WithDispatchAccount(ctx, 7), http.MethodPost, "http://upstream.invalid/v1/responses", body, opaquestate.DispatchRootRequest)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", "Bearer synthetic-credential")
	resp, err := ObserveDispatchTransport(timed, "direct").RoundTrip(req)
	return entered, resp, err
}

// The review's fixture: a 60 ms request deadline and an upstream that takes
// 25 ms. With the observation's budgets the request succeeds with and
// without a recorder, for every body shape at 32 MiB (before, ingress and
// send observation took up to 100 ms on these bodies and the request
// failed with its deadline).
func TestOpaqueBudgetReviewFixture(t *testing.T) {
	installTestOpaqueDigester(t)
	upstream := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		select {
		case <-time.After(25 * time.Millisecond):
		case <-r.Context().Done():
			return nil, r.Context().Err()
		}
		return &http.Response{StatusCode: http.StatusNoContent, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
	})
	for name, body := range budgetBodies(32 << 20) {
		for _, record := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/record=%v", name, record), func(t *testing.T) {
				ctx, cancel := context.WithTimeout(context.Background(), 60*time.Millisecond)
				defer cancel()
				_, resp, err := sendThroughObservation(ctx, body, record, upstream)
				require.NoError(t, err)
				require.Equal(t, http.StatusNoContent, resp.StatusCode)
			})
		}
	}
}

// The time observation adds between ingress and the first send does not
// grow with the body: at 1, 8, 32 and 64 MiB it stays within the two
// budgets (ingress and dispatch) plus one block of work and scheduling
// noise. 64 MiB is beyond the census limit and read not at all.
func TestOpaqueBudgetAddedLatencyIsBounded(t *testing.T) {
	installTestOpaqueDigester(t)
	ok := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusNoContent, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
	})
	const runs = 5
	// Slack: one census block, one digest block and the clock reads, plus
	// preemption on a shared machine (the fastest of several runs is taken).
	limit := IngressObservationBudget + DispatchObservationBudget + 4*time.Millisecond
	for _, mib := range []int{1, 8, 32, 64} {
		for name, body := range budgetBodies(mib << 20) {
			fastest := func(record bool) time.Duration {
				best := time.Hour
				for range runs {
					d, resp, err := sendThroughObservation(context.Background(), body, record, ok)
					require.NoError(t, err)
					_ = resp.Body.Close()
					best = min(best, d)
				}
				return best
			}
			without, with := fastest(false), fastest(true)
			added := with - without
			t.Logf("%d MiB %s: ingress-to-first-send without %v, with %v, added %v", mib, name, without, with, added)
			require.Less(t, added, limit, "%d MiB %s", mib, name)
		}
	}
}
