//go:build unit

package service

import (
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/tlsfingerprint"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

// observedUpstream answers from a queue through the production observation
// stack of the shared upstream client: TraceUpstreamSends and the observed
// dispatch transport.
type observedUpstream struct {
	responses []func() *http.Response
	bodies    [][]byte
	sends     int
}

type observedRoundTrip func(*http.Request) (*http.Response, error)

func (f observedRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func (u *observedUpstream) Do(req *http.Request, _ string, accountID int64, _ int) (*http.Response, error) {
	req = req.WithContext(TraceUpstreamSends(req.Context(), accountID))
	transport := resilience.ObserveDispatchTransport(observedRoundTrip(func(r *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(r.Body)
		u.bodies = append(u.bodies, body)
		resp := u.responses[min(u.sends, len(u.responses)-1)]()
		u.sends++
		resp.Request = r
		return resp, nil
	}), "direct")
	return transport.RoundTrip(req)
}

func (u *observedUpstream) DoWithTLS(req *http.Request, proxyURL string, accountID int64, concurrency int, _ *tlsfingerprint.Profile) (*http.Response, error) {
	return u.Do(req, proxyURL, accountID, concurrency)
}

func withOpaqueTestDigester(t *testing.T) {
	t.Helper()
	d, err := opaquestate.NewDigester([]byte("synthetic-service-opaque-secret"))
	require.NoError(t, err)
	opaquestate.SetDefaultDigester(d)
	t.Cleanup(func() { opaquestate.SetDefaultDigester(nil) })
}

// rejectedSSE is an upstream 200 SSE response whose terminal event is a
// response.failed carrying an encrypted-content refusal.
func rejectedSSE() *http.Response {
	return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"text/event-stream"}},
		Body: io.NopCloser(strings.NewReader("data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_bad\",\"object\":\"response\",\"status\":\"in_progress\"}}\n\n" +
			"data: {\"type\":\"response.failed\",\"response\":{\"id\":\"resp_bad\",\"object\":\"response\",\"status\":\"failed\"," +
			"\"error\":{\"code\":\"invalid_encrypted_content\",\"message\":\"The encrypted content for item rs_bad could not be verified.\"}}}\n\n"))}
}

// A same-account repair that succeeds keeps the rejection that triggered
// it, on the dispatch that received it, on the native and the passthrough
// path, whether the client streams (the refusal is an HTTP 400) or not (the
// gateway buffers an upstream SSE whose terminal is response.failed); the
// repair is an action of that rejection carried by the resend, and only the
// resend that delivered says so. The OpenAI paths do not register their
// bodies (a built request may still be rewritten): their outbound counts are
// unknown and no position is claimed.
func TestOpaqueStateRepairedRequestKeepsItsRejection(t *testing.T) {
	const rejection = `{"error":{"code":"invalid_encrypted_content","param":null,"message":"The encrypted content for item rs_bad could not be verified."}}`
	for _, pass := range []bool{false, true} {
		for _, stream := range []bool{true, false} {
			t.Run(fmt.Sprintf("passthrough=%t/stream=%t", pass, stream), func(t *testing.T) {
				withResilienceSettings(t, nil)
				withOpaqueTestDigester(t)
				body := []byte(fmt.Sprintf(`{"model":"gpt-5.5","stream":%t,"input":[{"type":"reasoning","id":"rs_bad","encrypted_content":"bad-A","summary":[]},`+
					`{"type":"reasoning","id":"rs_good","encrypted_content":"good-B","summary":[]},{"role":"user","content":"q"}]}`, stream))
				req := newWebSearchReplayRequest(t)
				st := resilience.StateFrom(req.ctx)
				st.EnableGatewayRequest(req.budget.Started(), resilience.GatewayRequestScopeText)
				turn := st.StartOpaqueTurn(42, resilience.OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
				ctx := resilience.WithOpaqueTurn(req.ctx, turn)
				req.c.Request = req.c.Request.WithContext(ctx)
				first := func() *http.Response { return newOpenAIUpstreamErrorResponse(http.StatusBadRequest, rejection) }
				if !stream {
					first = rejectedSSE
				}
				upstream := &observedUpstream{responses: []func() *http.Response{
					first,
					func() *http.Response { return webSearchSuccessStream("resp_repaired") },
				}}
				cfg := &config.Config{}
				cfg.JWT.Secret = "fixture-jwt-secret"
				svc := &OpenAIGatewayService{cfg: cfg, httpUpstream: upstream, cache: &stubGatewayCache{}, openaiWSResolver: NewOpenAIWSProtocolResolver(cfg), toolCorrector: NewCodexToolCorrector()}
				_, err := svc.Forward(ctx, req.c, webSearchReplayAccount(pass), body)
				require.NoError(t, err)
				require.Equal(t, http.StatusOK, req.rec.Code)
				require.Len(t, upstream.bodies, 2)

				snap := turn.OpaqueRecorder().Snapshot()
				require.Len(t, snap.Dispatch, 2)
				require.Len(t, snap.Rejections, 1, "the repaired rejection is recorded")
				rej := snap.Rejections[0]
				require.Equal(t, opaquestate.SeqRef(1), rej.Seq)
				require.Equal(t, opaquestate.KindCiphertextUnverifiable, rej.Kind)
				require.Equal(t, opaquestate.FamilyReasoning, rej.Family)
				require.Equal(t, opaquestate.LocatorNone, rej.Locator.Source(), "an unregistered body is never located")
				require.Equal(t, opaquestate.OutcomeRejected, snap.Dispatch[0].Outcome)
				for _, d := range snap.Dispatch {
					require.Equal(t, opaquestate.CensusUnknown, d.OutState, "unregistered: the outbound count is unknown")
				}
				require.NotEmpty(t, snap.Actions)
				a := snap.Actions[0]
				require.Equal(t, opaquestate.ActionReasoningOmit, a.Code)
				require.Equal(t, 1, a.Count)
				require.Equal(t, opaquestate.SeqRef(1), a.TriggerSeq)
				require.Equal(t, opaquestate.SeqRef(2), a.AppliedSeq)
				require.Equal(t, []opaquestate.ActionID{a.ID}, snap.Dispatch[1].Applied)
				require.Equal(t, opaquestate.DeliveryCompleted, snap.Dispatch[1].Delivery)
				require.True(t, snap.Dispatch[0].Delivery.IsZero(), "the rejected dispatch delivered nothing")
				require.NotContains(t, opaqueRecordJSON(t, turn.OpaqueRecorder()), "bad-A")
				require.NotContains(t, opaqueRecordJSON(t, turn.OpaqueRecorder()), "rs_bad")
			})
		}
	}
}

// A failed second send is never recorded as completed: delivery is only
// written by the reader that established it.
func TestOpaqueStateFailedResendIsNotCompleted(t *testing.T) {
	withResilienceSettings(t, nil)
	withOpaqueTestDigester(t)
	req := newWebSearchReplayRequest(t)
	st := resilience.StateFrom(req.ctx)
	st.EnableGatewayRequest(req.budget.Started(), resilience.GatewayRequestScopeText)
	turn := st.StartOpaqueTurn(42, resilience.OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
	ctx := resilience.WithOpaqueTurn(req.ctx, turn)
	req.c.Request = req.c.Request.WithContext(ctx)
	upstream := &observedUpstream{responses: []func() *http.Response{
		func() *http.Response {
			return newOpenAIUpstreamErrorResponse(http.StatusBadRequest, `{"error":{"code":"invalid_encrypted_content","message":"The encrypted content for item rs_bad could not be verified."}}`)
		},
		func() *http.Response {
			return newOpenAIUpstreamErrorResponse(http.StatusServiceUnavailable, `{"error":{"message":"synthetic overload"}}`)
		},
	}}
	cfg := &config.Config{}
	cfg.JWT.Secret = "fixture-jwt-secret"
	svc := &OpenAIGatewayService{cfg: cfg, httpUpstream: upstream, cache: &stubGatewayCache{}, openaiWSResolver: NewOpenAIWSProtocolResolver(cfg), toolCorrector: NewCodexToolCorrector()}
	_, _ = svc.Forward(ctx, req.c, webSearchReplayAccount(false), []byte(`{"model":"gpt-5.5","stream":true,"input":[{"type":"reasoning","id":"rs_bad","encrypted_content":"bad-A","summary":[]},{"role":"user","content":"q"}]}`))
	st.CompleteGatewayForward(false, false)
	meta, _ := st.ClaimGatewayRequest(false)
	snap := turn.OpaqueRecorder().Snapshot()
	require.Len(t, snap.Dispatch, 2)
	require.Equal(t, 503, snap.Dispatch[1].HTTPStatus)
	require.Equal(t, opaquestate.OutcomeUpstreamError, snap.Dispatch[1].Outcome)
	require.NotEqual(t, opaquestate.DeliveryCompleted, snap.Dispatch[1].Delivery)
	raw := meta.ExportOpaqueState()
	require.NotNil(t, raw)
	require.Contains(t, string(raw), `"outcome":"failed"`)
}

func opaqueRecordJSON(t *testing.T, rec *opaquestate.Recorder) string {
	t.Helper()
	raw, err := rec.JSON()
	require.NoError(t, err)
	return string(raw)
}
