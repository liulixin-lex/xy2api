//go:build unit

package resilience

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/stretchr/testify/require"
)

// opaqueTurnContext is a request context with state and a pinned turn.
func opaqueTurnContext(t *testing.T) (context.Context, *opaquestate.Recorder) {
	t.Helper()
	installTestOpaqueDigester(t)
	st := NewRequestState()
	turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
	ctx := WithOpaqueTurn(WithRequestState(context.Background(), st), turn)
	return ctx, turn.OpaqueRecorder()
}

const dispatchBody = `{"model":"m","input":[{"type":"reasoning","encrypted_content":"r1"},{"type":"reasoning","encrypted_content":"r2"}]}`

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// newDispatchRequest builds a request of dispatchBody: registered through
// NewDispatchRequest (plan), or without any plan.
func newDispatchRequest(t *testing.T, ctx context.Context, url string, plan bool) *http.Request {
	t.Helper()
	body := []byte(dispatchBody)
	ctx = WithDispatchAccount(ctx, 7)
	var req *http.Request
	var err error
	if plan {
		req, err = NewDispatchRequest(ctx, http.MethodPost, url, body, opaquestate.DispatchRootRequest)
	} else {
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	}
	require.NoError(t, err)
	req.Header["authorization"] = []string{"Bearer synthetic-credential"} // raw lower-case key, as some senders write it
	return req
}

func TestOpaqueDispatchRealTransport(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		w.Header().Set("X-Request-Id", "req_synthetic")
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer srv.Close()
	ctx, rec := opaqueTurnContext(t)
	client := &http.Client{Transport: ObserveDispatchTransport(&http.Transport{}, "direct")}
	req := newDispatchRequest(t, ctx, srv.URL, true)
	resp, err := client.Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusTooManyRequests, resp.StatusCode)

	snap := rec.Snapshot()
	require.Len(t, snap.Dispatch, 1)
	d := snap.Dispatch[0]
	require.Equal(t, 1, d.Seq)
	require.Equal(t, int64(7), d.AccountID)
	require.Equal(t, opaquestate.SentYes, d.Sent)
	require.Equal(t, 1, d.Receipts)
	require.True(t, d.ReceiptsExact)
	require.True(t, d.OutState.IsZero())
	require.Equal(t, 2, d.Out.Get(opaquestate.CategoryReasoning), "counted from the bytes the sender held")
	require.Equal(t, http.StatusTooManyRequests, d.HTTPStatus)
	require.Equal(t, opaquestate.OutcomeUpstreamError, d.Outcome)
	require.True(t, d.Delivery.IsZero(), "delivery is not known at the transport")
	require.False(t, d.UpstreamRequestID.IsZero())
	require.False(t, d.CV8.IsZero(), "the raw lower-case authorization key is the wire credential")
	raw, err := rec.JSON()
	require.NoError(t, err)
	require.NotContains(t, string(raw), "synthetic-credential")
	require.NotContains(t, string(raw), "req_synthetic")
}

func TestOpaqueDispatchDialFailureIsNotSent(t *testing.T) {
	ctx, rec := opaqueTurnContext(t)
	transport := &http.Transport{DialContext: func(context.Context, string, string) (net.Conn, error) {
		return nil, errors.New("synthetic dial failure")
	}}
	client := &http.Client{Transport: ObserveDispatchTransport(transport, "direct")}
	_, err := client.Do(newDispatchRequest(t, ctx, "http://upstream.invalid/v1/responses", true))
	require.Error(t, err)
	snap := rec.Snapshot()
	require.Empty(t, snap.Dispatch, "nothing was written: not a dispatch")
	require.Equal(t, 1, snap.NotSent)
}

func TestOpaqueDispatchUnknownBodyAndOtherTransports(t *testing.T) {
	ctx, rec := opaqueTurnContext(t)
	ok := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
	})
	// No plan: the sender did not hand over its bytes; the outbound count is
	// unknown, and a transport without write signals reports inexact receipts.
	resp, err := ObserveDispatchTransport(ok, "direct").RoundTrip(newDispatchRequest(t, ctx, "http://upstream.invalid/", false))
	require.NoError(t, err)
	_ = resp.Body.Close()
	// A side request (GET) and the ticket path without a plan are not
	// model dispatches.
	get, _ := http.NewRequestWithContext(WithDispatchAccount(ctx, 7), http.MethodGet, "http://upstream.invalid/models", nil)
	resp, err = ObserveDispatchTransport(ok, "direct").RoundTrip(get)
	require.NoError(t, err)
	_ = resp.Body.Close()
	resp, err = ObserveDispatchTransport(ok, "codex_ticket").RoundTrip(newDispatchRequest(t, ctx, "http://upstream.invalid/", false))
	require.NoError(t, err)
	_ = resp.Body.Close()

	snap := rec.Snapshot()
	require.Len(t, snap.Dispatch, 1)
	d := snap.Dispatch[0]
	require.Equal(t, opaquestate.CensusUnknown, d.OutState)
	require.Equal(t, opaquestate.SentYes, d.Sent)
	require.False(t, d.ReceiptsExact)
	raw, err := rec.JSON()
	require.NoError(t, err)
	require.Contains(t, string(raw), `"out":null`)

	// Errors: a transport error after handing over is uncertain; a canceled
	// context is canceled.
	failed := roundTripFunc(func(*http.Request) (*http.Response, error) { return nil, errors.New("synthetic reset") })
	_, err = ObserveDispatchTransport(failed, "direct").RoundTrip(newDispatchRequest(t, ctx, "http://upstream.invalid/", true))
	require.Error(t, err)
	cctx, cancel := context.WithCancel(ctx)
	cancel()
	canceled := roundTripFunc(func(r *http.Request) (*http.Response, error) { return nil, r.Context().Err() })
	_, err = ObserveDispatchTransport(canceled, "direct").RoundTrip(newDispatchRequest(t, cctx, "http://upstream.invalid/", true))
	require.Error(t, err)
	snap = rec.Snapshot()
	require.Equal(t, opaquestate.SentUncertain, snap.Dispatch[1].Sent)
	require.Equal(t, opaquestate.OutcomeTransportError, snap.Dispatch[1].Outcome)
	require.Equal(t, opaquestate.OutcomeCanceled, snap.Dispatch[2].Outcome)
	require.Equal(t, opaquestate.SentUncertain, snap.Dispatch[2].Sent)
}

// The review's fixture: a request whose GetBody blocks and a 60 ms
// deadline. Observation never calls GetBody, so the result is the same with
// and without a recorder.
func TestOpaqueDispatchNeverTouchesTheBody(t *testing.T) {
	for _, record := range []bool{false, true} {
		ctx := WithRequestState(context.Background(), NewRequestState())
		if record {
			ctx, _ = opaqueTurnContext(t)
		}
		ctx, cancel := context.WithTimeout(ctx, 60*time.Millisecond)
		blocked := make(chan struct{})
		var getBodyCalls int
		req := newDispatchRequest(t, ctx, "http://upstream.invalid/", record)
		req.GetBody = func() (io.ReadCloser, error) {
			getBodyCalls++
			<-blocked
			return nil, errors.New("unreachable")
		}
		base := roundTripFunc(func(r *http.Request) (*http.Response, error) {
			if r.Context().Err() != nil {
				return nil, r.Context().Err()
			}
			return &http.Response{StatusCode: http.StatusNoContent, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
		})
		resp, err := ObserveDispatchTransport(base, "direct").RoundTrip(req)
		require.NoError(t, err, "record=%v", record)
		require.Equal(t, http.StatusNoContent, resp.StatusCode)
		require.Zero(t, getBodyCalls)
		close(blocked)
		cancel()
	}
}

func TestOpaqueDispatchConcurrentPlansKeepTheirOwnSeq(t *testing.T) {
	ctx, rec := opaqueTurnContext(t)
	var wg sync.WaitGroup
	results := make([]int, 8)
	for i := range results {
		wg.Add(1)
		go func() {
			defer wg.Done()
			attemptCtx := WithDispatchSlot(ctx, opaquestate.PlatformOpenAI)
			slot := DispatchSlotFrom(attemptCtx)
			slot.Next().NotePre(opaquestate.PreNegativeHit, i+1)
			base := roundTripFunc(func(r *http.Request) (*http.Response, error) {
				time.Sleep(time.Duration(i%3) * time.Millisecond)
				return &http.Response{StatusCode: 400, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
			})
			req := newDispatchRequest(t, attemptCtx, "http://upstream.invalid/", true)
			resp, err := ObserveDispatchTransport(base, "direct").RoundTrip(req)
			require.NoError(t, err)
			_ = resp.Body.Close()
			plan := slot.Current()
			require.True(t, plan.RecordRejection(opaquestate.Rejection{Kind: opaquestate.KindCiphertextUnverifiable}))
			require.False(t, plan.RecordRejection(opaquestate.Rejection{Kind: opaquestate.KindCiphertextUnverifiable}), "once per dispatch")
			results[i] = plan.Seq()
		}()
	}
	wg.Wait()
	snap := rec.Snapshot()
	require.Len(t, snap.Dispatch, len(results))
	require.Len(t, snap.Rejections, len(results))
	for i, seq := range results {
		d := snap.Dispatch[seq-1]
		require.Equal(t, i+1, d.Pre.Get(opaquestate.PreNegativeHit), "each attempt's step stays on its own dispatch")
		require.Equal(t, opaquestate.OutcomeRejected, d.Outcome)
	}
	seen := map[opaquestate.SeqRef]bool{}
	for _, r := range snap.Rejections {
		require.False(t, seen[r.Seq])
		seen[r.Seq] = true
	}
}

func TestOpaqueFrameAndSubmittedDispatches(t *testing.T) {
	ctx, rec := opaqueTurnContext(t)
	send := FrameSend{AccountID: 7, Platform: opaquestate.PlatformOpenAI}
	frame := []byte(`{"type":"response.create","input":[{"type":"reasoning","encrypted_content":"r1"},{"type":"reasoning","encrypted_content":"r2"}]}`)
	require.NoError(t, WriteDispatchFrame(ctx, send, frame, func(d *FrameDispatch, wrote []byte) error {
		require.NotNil(t, d)
		require.Same(t, &frame[0], &wrote[0], "the writer gets the registered slice itself")
		return nil
	}))
	writeErr := errors.New("synthetic write failure")
	require.ErrorIs(t, WriteDispatchFrame(ctx, send, []byte(`{"type":"response.create"}`), func(*FrameDispatch, []byte) error { return writeErr }), writeErr)
	// A masked binding (a probe) records nothing, and the frame is still written.
	written := false
	require.NoError(t, WriteDispatchFrame(WithOpaqueTurn(ctx, nil), send, frame, func(d *FrameDispatch, _ []byte) error {
		require.Nil(t, d)
		written = true
		return nil
	}))
	require.True(t, written)
	// A connection context without a pinned turn writes into the turn the
	// connection is processing; an unregistered frame counts unknown.
	connCtx := WithRequestState(context.Background(), StateFrom(ctx))
	conn := BeginUnregisteredFrameDispatch(connCtx, send)
	require.NotNil(t, conn)
	conn.Written(nil)
	require.True(t, conn.Sent().IsZero(), "an unregistered frame is never evidence")

	// Plugins: handed over with a transport error, not handed over, answered.
	req := newDispatchRequest(t, ctx, "http://plugin.invalid/", true)
	RecordSubmittedDispatch(req, 7, true, 0, errors.New("synthetic rpc failure"))
	RecordSubmittedDispatch(newDispatchRequest(t, ctx, "http://plugin.invalid/", true), 7, false, 0, errors.New("not sent"))
	RecordSubmittedDispatch(newDispatchRequest(t, ctx, "http://plugin.invalid/", false), 7, true, 200, nil)

	snap := rec.Snapshot()
	require.Len(t, snap.Dispatch, 5)
	require.Equal(t, opaquestate.SentYes, snap.Dispatch[0].Sent)
	require.Equal(t, 2, snap.Dispatch[0].Out.Get(opaquestate.CategoryReasoning), "counted within the response.create request")
	require.Equal(t, opaquestate.OutcomeTransportError, snap.Dispatch[1].Outcome)
	require.Equal(t, opaquestate.SentUncertain, snap.Dispatch[1].Sent)
	require.Equal(t, opaquestate.CensusUnknown, snap.Dispatch[2].OutState)
	require.Equal(t, opaquestate.SentUncertain, snap.Dispatch[3].Sent)
	require.Equal(t, opaquestate.OutcomeTransportError, snap.Dispatch[3].Outcome)
	require.False(t, snap.Dispatch[3].ReceiptsExact)
	// A plugin builds and sends its own bytes from the registered body: with
	// no physical evidence of what it sent, the plan's count is not restored.
	require.Equal(t, opaquestate.CensusUnknown, snap.Dispatch[3].OutState)
	require.Zero(t, snap.Dispatch[3].Out.Get(opaquestate.CategoryReasoning))
	require.Equal(t, opaquestate.SentYes, snap.Dispatch[4].Sent)
	require.Equal(t, opaquestate.CensusUnknown, snap.Dispatch[4].OutState)
	require.Equal(t, 1, snap.NotSent)
}

func TestOpaqueDispatchPlanNotSentAndResend(t *testing.T) {
	ctx, rec := opaqueTurnContext(t)
	slotCtx := WithDispatchSlot(ctx, opaquestate.PlatformOpenAI)
	slot := DispatchSlotFrom(slotCtx)
	slot.Next().NotePre(opaquestate.PreStoreFalseNormalize, 2)
	first := DispatchPlanFrom(attachDispatchPlan(slotCtx, registeredStart([]byte(dispatchBody)), opaquestate.DispatchRootRequest))
	first.NotSent()
	first.NotSent()
	require.Equal(t, 1, rec.Snapshot().NotSent, "counted once")
	id := rec.RecordAction(opaquestate.Action{Code: opaquestate.ActionReasoningOmit, Count: 1})
	slot.NoteApplied(id)
	second := DispatchPlanFrom(attachDispatchPlan(slotCtx, registeredStart([]byte(`{"input":[]}`)), opaquestate.DispatchRootRequest))
	require.Same(t, second, slot.Current())
	seq := second.begin(opaquestate.DispatchStart{AccountID: 7}, true)
	require.Equal(t, seq, second.Seq())
	require.True(t, second.RecordRejection(opaquestate.Rejection{Kind: opaquestate.KindCiphertextUnverifiable}))
	// A redirect or a client-level fallback resends the same body: which
	// dispatch a reader's response came from is unknown, so readers write
	// nothing more and the record is marked unknown.
	second.begin(opaquestate.DispatchStart{AccountID: 7}, true)
	require.Zero(t, second.Seq())
	require.False(t, second.RecordRejection(opaquestate.Rejection{Kind: opaquestate.KindCiphertextUnverifiable}))
	second.Finish(opaquestate.DispatchResult{Outcome: opaquestate.OutcomeOK, Delivery: opaquestate.DeliveryCompleted})
	require.True(t, second.Sent(ctx).IsZero())
	snap := rec.Snapshot()
	require.Len(t, snap.Dispatch, 2)
	require.Zero(t, snap.Dispatch[0].Pre.Get(opaquestate.PreStoreFalseNormalize), "the unsent body's steps are gone")
	require.Equal(t, []opaquestate.ActionID{id}, snap.Dispatch[0].Applied)
	require.Equal(t, opaquestate.SeqRef(seq), snap.Actions[0].AppliedSeq)
	require.Len(t, snap.Rejections, 1)
	for _, d := range snap.Dispatch {
		require.NotEqual(t, opaquestate.DeliveryCompleted, d.Delivery, "an ambiguous read delivers nothing")
	}
	require.Equal(t, opaquestate.RecordUnknown, snap.Record)
}

// A request conversion belongs to the body being prepared when it was
// noted, once; a response conversion and one confirmed after the send stay
// request-level; the next body starts without them.
func TestOpaqueDispatchConversionsBelongToTheirBody(t *testing.T) {
	ctx, rec := opaqueTurnContext(t)
	slotCtx := WithDispatchSlot(ctx, opaquestate.PlatformOpenAI)
	omit := apicompat.ConversionNotice{Field: "max_output_tokens", Action: "omit"}
	RecordConversionNotices(slotCtx, omit, omit, apicompat.ConversionNotice{Field: "finish_reason", Action: "map"},
		apicompat.ConversionNotice{Field: "tools[3].strict", Action: "bogus"})
	RecordSentConversionNotices(slotCtx, apicompat.ConversionNotice{Field: "input[].function_call_output", Action: "map"})
	first := DispatchPlanFrom(PlanUnregisteredDispatch(slotCtx))
	first.begin(opaquestate.DispatchStart{AccountID: 7}, true)
	second := DispatchPlanFrom(PlanUnregisteredDispatch(slotCtx))
	second.begin(opaquestate.DispatchStart{AccountID: 7}, true)
	snap := rec.Snapshot()
	require.Len(t, snap.Dispatch, 2)
	require.Len(t, snap.Dispatch[0].Conv, 1)
	require.Equal(t, opaquestate.ConvFieldMaxOutputTokens, snap.Dispatch[0].Conv[0].Field())
	require.Empty(t, snap.Dispatch[1].Conv, "the next body starts clean")
	require.Len(t, SnapshotConversionNotices(slotCtx), 3, "the request-level list is unchanged")

	// Outside an attempt only the request-level list records.
	RecordConversionNotices(ctx, omit)
	require.Len(t, rec.Snapshot().Dispatch, 2)
}

// An unregistered plan (a sender that may still rewrite its request) keeps
// its conversions and send count, never counts or registers bytes.
func TestOpaqueDispatchUnregisteredPlan(t *testing.T) {
	ctx, rec := opaqueTurnContext(t)
	slotCtx := WithDispatchSlot(ctx, opaquestate.PlatformOpenAI)
	plan := DispatchPlanFrom(PlanUnregisteredDispatch(slotCtx))
	conv, ok := opaquestate.ConversionFromNotice("input[].function_call_output", "map")
	require.True(t, ok)
	plan.NoteConversions(conv)
	plan.begin(opaquestate.DispatchStart{AccountID: 7}, true)
	plan.NoteConversions(conv) // after the send: ignored
	d := rec.Snapshot().Dispatch[0]
	require.Equal(t, opaquestate.CensusUnknown, d.OutState)
	require.Len(t, d.Conv, 1)
	require.True(t, plan.Sent(ctx).IsZero(), "nothing registered: no evidence")
	var none *DispatchPlan
	none.NoteConversions(conv)
	require.True(t, none.Sent(ctx).IsZero())
}

// Every dispatch entry point accepts a nil context (callers pass one on
// some paths) and does nothing.
func TestOpaqueDispatchNilContext(t *testing.T) {
	var ctx context.Context
	require.NotPanics(t, func() {
		RecordConversionNotices(ctx, apicompat.ConversionNotice{Field: "max_output_tokens", Action: "omit"})
		require.Nil(t, DispatchSlotFrom(ctx))
		require.Nil(t, DispatchPlanFrom(ctx))
		require.Nil(t, PlanUnregisteredDispatch(ctx))
		require.Nil(t, WithDispatchSlot(ctx, opaquestate.PlatformOpenAI))
		require.Nil(t, WithDispatchAccount(ctx, 7))
		require.Nil(t, BeginUnregisteredFrameDispatch(ctx, FrameSend{AccountID: 7}))
		require.NoError(t, WriteDispatchFrame(ctx, FrameSend{AccountID: 7}, []byte(dispatchBody), func(*FrameDispatch, []byte) error { return nil }))
	})
}

// BenchmarkOpaqueDispatchTransport measures one send through the full
// construction path (NewDispatchRequest, the observed transport) with and
// without a recorder; the body is plain text, which the census reads to its
// budget.
func BenchmarkOpaqueDispatchTransport(b *testing.B) {
	d, _ := opaquestate.NewDigester([]byte("synthetic-bench-secret"))
	opaquestate.SetDefaultDigester(d)
	defer opaquestate.SetDefaultDigester(nil)
	base := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
	})
	for _, size := range []int{1 << 20, 8 << 20, 32 << 20} {
		body := []byte(`{"input":"` + strings.Repeat("x", size) + `"}`)
		for _, record := range []bool{false, true} {
			name := "without_recorder"
			if record {
				name = "with_recorder"
			}
			b.Run(fmt.Sprintf("%dMiB/%s", size>>20, name), func(b *testing.B) {
				b.ReportAllocs()
				for i := 0; i < b.N; i++ {
					st := NewRequestState()
					ctx := WithRequestState(context.Background(), st)
					if record {
						ctx = WithOpaqueTurn(ctx, st.StartOpaqueTurn(42, OpaqueIngress{}))
					}
					req, _ := NewDispatchRequest(WithDispatchAccount(ctx, 7), http.MethodPost, "http://upstream.invalid/", body, opaquestate.DispatchRootRequest)
					req.Header.Set("Authorization", "Bearer synthetic-credential")
					resp, _ := ObserveDispatchTransport(base, "direct").RoundTrip(req)
					_ = resp.Body.Close()
				}
			})
		}
	}
}

// The send registers the very slice the plan holds, with the wire credential:
// a named item is verified (learning grade) on that slice within the plan's
// root, never on a copy; a plugin send registers nothing.
func TestOpaqueDispatchRegistersTheSentBody(t *testing.T) {
	base := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		_, _ = io.Copy(io.Discard, r.Body)
		return &http.Response{StatusCode: http.StatusBadRequest, Body: http.NoBody, Header: http.Header{}, Request: r}, nil
	})
	named := opaquestate.NamedItemFromError([]byte(`{"error":{"message":"The encrypted content for item rs_1 could not be verified."}}`))
	send := func(t *testing.T, root opaquestate.DispatchRoot, wire []byte) (context.Context, *DispatchPlan) {
		ctx, _ := opaqueTurnContext(t)
		req, err := NewDispatchRequest(WithDispatchAccount(ctx, 7), http.MethodPost, "http://upstream.invalid/", wire, root)
		require.NoError(t, err)
		plan := DispatchPlanFrom(req.Context())
		req.Header.Set("Authorization", "Bearer synthetic-credential")
		resp, err := ObserveDispatchTransport(base, "direct").RoundTrip(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		require.Equal(t, 1, plan.Seq())
		return ctx, plan
	}

	wire := []byte(`{"input":[{"type":"reasoning","id":"rs_1","encrypted_content":"c"}]}`)
	ctx, plan := send(t, opaquestate.DispatchRootRequest, wire)
	_, ok := opaquestate.VerifyNamedID(plan.Sent(ctx), opaquestate.FamilyReasoning, named, opaquestate.LocationCandidate{})
	require.True(t, ok, "the registered slice yields evidence")
	copied := append([]byte(nil), wire...)
	_, ok = opaquestate.VerifyNamedID(opaquestate.Dispatched(ctx, plan.Seq(), copied), opaquestate.FamilyReasoning, named, opaquestate.LocationCandidate{})
	require.False(t, ok, "the same bytes in another slice are not what was sent")

	// A Gemini Code Assist envelope is verified inside its request object.
	envelope := []byte(`{"project":"p","request":{"contents":[{"role":"model","parts":[{"text":"x","thoughtSignature":"s"}]}]}}`)
	ctx, plan = send(t, opaquestate.DispatchRootGeminiRequest, envelope)
	require.Equal(t, opaquestate.DispatchRootGeminiRequest, plan.Sent(ctx).Root())
	cand, ok := opaquestate.NewLocationCandidate(opaquestate.PositionGeminiPart, 0, 0)
	require.True(t, ok)
	_, ok = cand.Verify(plan.Sent(ctx), opaquestate.FamilyGeminiSignature)
	require.True(t, ok, "the part is found inside the envelope")

	// A plugin builds and sends its own request: nothing is registered.
	ctx, _ = opaqueTurnContext(t)
	req, err := NewDispatchRequest(ctx, http.MethodPost, "http://upstream.invalid/", wire, opaquestate.DispatchRootRequest)
	require.NoError(t, err)
	RecordSubmittedDispatch(req, 7, true, http.StatusBadRequest, nil)
	pluginPlan := DispatchPlanFrom(req.Context())
	require.Equal(t, 1, pluginPlan.Seq())
	require.True(t, pluginPlan.Sent(ctx).IsZero(), "a plugin send claims no bytes")
}

func TestOpaqueFrameDispatchRegistersTheFrame(t *testing.T) {
	installTestOpaqueDigester(t)
	st := NewRequestState()
	turn := st.StartOpaqueTurn(42, OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
	connCtx := WithRequestState(context.Background(), st) // a connection context carries no turn
	frame := []byte(`{"type":"response.create","response":{"model":"m","input":[{"type":"reasoning","id":"rs_1","encrypted_content":"c"}]}}`)
	dial := http.Header{"Authorization": {"Bearer synthetic-credential"}}
	require.False(t, wireCredentialDigest(7, dial).IsZero())
	var d *FrameDispatch
	require.NoError(t, WriteDispatchFrame(connCtx, FrameSend{AccountID: 7, DialHeaders: dial, Platform: opaquestate.PlatformOpenAI}, frame,
		func(fd *FrameDispatch, _ []byte) error { d = fd; return nil }))
	require.NotNil(t, d)
	named := opaquestate.NamedItemFromError([]byte(`{"type":"error","error":{"message":"The encrypted content for item rs_1 could not be verified."}}`))
	body := d.Sent()
	require.Equal(t, opaquestate.DispatchRootWSResponseCreate, body.Root())
	ev, ok := opaquestate.VerifyNamedID(body, opaquestate.FamilyReasoning, named, opaquestate.LocationCandidate{})
	require.True(t, ok, "the frame is verified within its response.create request")
	require.True(t, d.RecordRejection(opaquestate.Rejection{Kind: opaquestate.KindCiphertextUnverifiable,
		Family: opaquestate.FamilyReasoning, Carrier: opaquestate.CarrierWSError, Locator: ev.Locator()}))
	require.False(t, d.RecordRejection(opaquestate.Rejection{Kind: opaquestate.KindCiphertextUnverifiable}), "once per frame")
	snap := turn.OpaqueRecorder().Snapshot()
	require.Len(t, snap.Rejections, 1)
	require.Equal(t, opaquestate.SeqRef(d.Seq()), snap.Rejections[0].Seq)
	require.Equal(t, opaquestate.LocatorNamedID, snap.Rejections[0].Locator.Source())
	require.Equal(t, 1, snap.Dispatch[0].Out.Get(opaquestate.CategoryReasoning), "counted inside response.create")

	// Without the connection's credential the frame still counts, but no
	// evidence comes from it.
	var d2 *FrameDispatch
	require.NoError(t, WriteDispatchFrame(connCtx, FrameSend{AccountID: 7, Platform: opaquestate.PlatformOpenAI}, frame,
		func(fd *FrameDispatch, _ []byte) error { d2 = fd; return nil }))
	_, ok = opaquestate.VerifyNamedID(d2.Sent(), opaquestate.FamilyReasoning, named, opaquestate.LocationCandidate{})
	require.False(t, ok)
}
