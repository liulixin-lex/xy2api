//go:build unit

package resilience

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/require"
)

type frameRecord struct {
	Dispatch []struct {
		Sent       string `json:"sent"`
		HTTPStatus int    `json:"http_status"`
		Delivery   string `json:"delivery"`
		Outcome    string `json:"outcome"`
		OutState   string `json:"out_state"`
	} `json:"dispatch"`
	Record string `json:"record"`
}

func decodeFrameRecord(t *testing.T, raw []byte) frameRecord {
	t.Helper()
	var r frameRecord
	require.NoError(t, json.Unmarshal(raw, &r))
	return r
}

// gatewayTurn is a gateway request with its turn, as a WebSocket connection
// has it: the connection's context carries the request state, not the turn.
func gatewayTurn(t *testing.T) (*RequestState, *OpaqueTurn, context.Context) {
	t.Helper()
	installTestOpaqueDigester(t)
	st := NewRequestState()
	st.EnableGatewayRequest(time.Now(), GatewayRequestScopeText)
	turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
	return st, turn, WithRequestState(context.Background(), st)
}

// A frame write still pending at the turn's settlement is claimed by it:
// the frame stays sent but unconfirmed in the exported record, and the
// writer's late return records nothing — it is counted as a claimed late
// return, not as a write after the seal (the review's controllable writer:
// a 37-byte frame handed over, the turn exported, then the write returns).
// A write that returns before the settlement records its facts and leaves
// nothing to claim.
func TestOpaqueFrameWriteClaimedAtSettlement(t *testing.T) {
	frame := []byte(`{"type":"response.create","input":[]}`)
	require.Len(t, frame, 37)
	send := FrameSend{AccountID: 7, Platform: opaquestate.PlatformOpenAI}

	st, turn, connCtx := gatewayTurn(t)
	entered, release := make(chan struct{}), make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		require.NoError(t, WriteDispatchFrame(connCtx, send, frame, func(d *FrameDispatch, wrote []byte) error {
			require.Same(t, &frame[0], &wrote[0])
			close(entered)
			<-release // the bytes are with the writer; it has not returned
			return nil
		}))
	}()
	<-entered
	unconfirmed := OpaqueStateHealthCount(OpaqueCountFrameWriteUnconfirmed)
	late := OpaqueStateHealthCount(OpaqueCountFrameWriteClaimedLate)
	meta, _ := st.ClaimGatewayRequest(false)
	raw := meta.ExportOpaqueState()
	require.True(t, turn.OpaqueRecorder().Sealed())
	got := decodeFrameRecord(t, raw)
	require.Len(t, got.Dispatch, 1)
	require.Equal(t, "uncertain", got.Dispatch[0].Sent, "claimed: sent but unconfirmed, not dropped")
	require.Equal(t, unconfirmed+1, OpaqueStateHealthCount(OpaqueCountFrameWriteUnconfirmed))
	before := opaquestate.WritesAfterSeal()
	close(release)
	wg.Wait()
	require.Equal(t, before, opaquestate.WritesAfterSeal(), "a claimed late return is not a write after the seal")
	require.Equal(t, late+1, OpaqueStateHealthCount(OpaqueCountFrameWriteClaimedLate))
	require.Equal(t, string(raw), string(meta.ExportOpaqueState()))

	// A write that returned before the settlement: confirmed, nothing claimed.
	st, _, connCtx = gatewayTurn(t)
	require.NoError(t, WriteDispatchFrame(connCtx, send, frame, func(*FrameDispatch, []byte) error { return nil }))
	failed := errors.New("synthetic write failure")
	require.ErrorIs(t, WriteDispatchFrame(connCtx, send, frame, func(*FrameDispatch, []byte) error { return failed }), failed)
	unconfirmed = OpaqueStateHealthCount(OpaqueCountFrameWriteUnconfirmed)
	meta, _ = st.ClaimGatewayRequest(false)
	got = decodeFrameRecord(t, meta.ExportOpaqueState())
	require.Len(t, got.Dispatch, 2)
	require.Equal(t, "yes", got.Dispatch[0].Sent)
	require.Equal(t, "transport_error", got.Dispatch[1].Outcome)
	require.Equal(t, unconfirmed, OpaqueStateHealthCount(OpaqueCountFrameWriteUnconfirmed))

	// An unregistered frame (the connection pool encodes its own) is
	// claimed the same way.
	st, _, connCtx = gatewayTurn(t)
	d := BeginUnregisteredFrameDispatch(connCtx, send)
	require.NotNil(t, d)
	meta, _ = st.ClaimGatewayRequest(false)
	raw = meta.ExportOpaqueState()
	before = opaquestate.WritesAfterSeal()
	d.Written(nil)
	require.Equal(t, before, opaquestate.WritesAfterSeal())
	require.Equal(t, "uncertain", decodeFrameRecord(t, raw).Dispatch[0].Sent)
}

// The settlement and the writer race for a pending write: exactly one of
// them records it, and nothing is written after the seal (run with -race).
func TestOpaqueFrameWriteClaimRace(t *testing.T) {
	frame := []byte(`{"type":"response.create","input":[]}`)
	for range 100 {
		st, _, connCtx := gatewayTurn(t)
		begun, start := make(chan struct{}), make(chan struct{})
		var wg sync.WaitGroup
		wg.Add(2)
		go func() {
			defer wg.Done()
			_ = WriteDispatchFrame(connCtx, FrameSend{AccountID: 7}, frame, func(*FrameDispatch, []byte) error {
				close(begun) // the frame is a dispatch; its write is pending
				<-start
				return nil
			})
		}()
		<-begun
		before := opaquestate.WritesAfterSeal()
		var raw json.RawMessage
		go func() {
			defer wg.Done()
			<-start
			meta, _ := st.ClaimGatewayRequest(false)
			raw = meta.ExportOpaqueState()
		}()
		close(start)
		wg.Wait()
		got := decodeFrameRecord(t, raw)
		require.Len(t, got.Dispatch, 1)
		require.Contains(t, []string{"yes", "uncertain"}, got.Dispatch[0].Sent)
		require.Equal(t, before, opaquestate.WritesAfterSeal())
	}
}

// A redirect the client follows is not attributed to the dispatch that got
// it: the registered POST got 302 and net/http followed with a GET that got
// 200; the POST's status and delivery stay unknown, the reader writes
// nothing on it (the review's loopback: the reader recorded the GET's 200
// and a completed delivery on the POST), and the record says it could not
// attribute. A 307 resends the body: two dispatches, still unattributed.
// The registered bytes are what the upstream received first.
func TestOpaqueRedirectIsNotAttributedToTheDispatch(t *testing.T) {
	body := []byte(`{"contents":[{"role":"user","parts":[{"text":"hi"}]}]}`)
	for _, status := range []int{http.StatusFound, http.StatusTemporaryRedirect} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			var mu sync.Mutex
			var received []string
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				b, _ := io.ReadAll(r.Body)
				mu.Lock()
				received = append(received, r.Method+" "+r.URL.Path+" "+string(b))
				mu.Unlock()
				if r.URL.Path == "/first" {
					w.Header().Set("Location", "/final")
					w.WriteHeader(status)
					return
				}
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write([]byte(`{"candidates":[{"finishReason":"STOP"}]}`))
			}))
			defer srv.Close()
			ctx, rec := opaqueTurnContext(t)
			var registered [][]byte
			restore := SetRegisteredBodySinkForTest(func(b []byte) { registered = append(registered, b) })
			defer restore()
			req, err := NewDispatchRequest(WithDispatchAccount(ctx, 7), http.MethodPost, srv.URL+"/first", body, opaquestate.DispatchRootRequest)
			require.NoError(t, err)
			client := &http.Client{Transport: ObserveDispatchTransport(&http.Transport{}, "direct")}
			defer client.CloseIdleConnections()
			resp, err := client.Do(req)
			require.NoError(t, err)
			_, _ = io.ReadAll(resp.Body)
			_ = resp.Body.Close()
			require.Equal(t, http.StatusOK, resp.StatusCode)

			// The reader of the final response (a Gemini settlement) writes
			// what it read; nothing may land on the first dispatch.
			plan := DispatchPlanFrom(req.Context())
			plan.Finish(opaquestate.DispatchResult{HTTPStatus: 200, Outcome: opaquestate.OutcomeOK,
				Delivery: opaquestate.DeliveryCompleted, StreamStatus: opaquestate.StreamCompleted})
			require.True(t, plan.Sent(ctx).IsZero(), "no evidence from an unattributable response")
			snap := rec.Snapshot()
			require.Equal(t, opaquestate.RecordUnknown, snap.Record)
			require.Zero(t, snap.Dispatch[0].HTTPStatus, "the redirect status is not recorded as the dispatch's")
			require.True(t, snap.Dispatch[0].Delivery.IsZero())
			mu.Lock()
			require.Equal(t, "POST /first "+string(body), received[0])
			mu.Unlock()
			require.Equal(t, string(body), string(registered[0]), "the registered bytes are the first send's")
			if status == http.StatusTemporaryRedirect {
				require.Len(t, snap.Dispatch, 2, "the resent body is a second dispatch")
				require.Equal(t, 200, snap.Dispatch[1].HTTPStatus, "the second hop's own status is its own")
			} else {
				require.Len(t, snap.Dispatch, 1, "the follow-up GET is not a model dispatch")
			}
		})
	}
}
