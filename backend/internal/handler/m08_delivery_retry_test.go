package handler

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

func TestM08RecoveryReceiver(t *testing.T) {
	for _, status := range []int{503, 429} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			var receipts atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				n := receipts.Add(1)
				if n < 3 {
					if status == 429 {
						w.Header().Set("Retry-After", "3600")
					}
					w.WriteHeader(status)
				}
			}))
			defer server.Close()
			ctx, cancel := context.WithTimeout(context.Background(), time.Second*3)
			defer cancel()
			st := resilience.NewRequestState()
			ctx = resilience.WithRequestState(ctx, st)
			client := server.Client()
			client.Transport = resilience.ObserveDispatchTransport(client.Transport, "m08")
			loop := NewFailoverState(0, false)
			var got int
			for range 3 {
				req, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL, nil)
				require.NoError(t, err)
				resp, err := client.Do(req)
				require.NoError(t, err)
				_, _ = io.Copy(io.Discard, resp.Body)
				_ = resp.Body.Close()
				got = resp.StatusCode
				if got == 200 {
					break
				}
				fail := &service.UpstreamFailoverError{StatusCode: got, ResponseHeaders: resp.Header, RetryableOnSameAccount: true, SameAccountRetryDelay: time.Millisecond}
				if loop.HandleFailoverError(ctx, &mockTempUnscheduler{}, 1, service.PlatformOpenAI, 2, fail) != FailoverContinue {
					break
				}
			}
			t.Logf("status=%d receipts=%d physical=%d", got, receipts.Load(), *st.Timing().DispatchCount)
			require.EqualValues(t, receipts.Load(), *st.Timing().DispatchCount)
			if status == 503 {
				require.Equal(t, 200, got)
				require.EqualValues(t, 3, receipts.Load())
			} else {
				require.Equal(t, 429, got)
				require.EqualValues(t, 1, receipts.Load())
			}
		})
	}
}
