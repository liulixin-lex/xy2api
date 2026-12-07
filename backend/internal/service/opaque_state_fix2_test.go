//go:build unit

package service

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

// opaqueTestTurn is a gateway request state with an admitted turn and an
// attempt slot, as a forwarder sees it.
func opaqueTestTurn(t *testing.T, platform opaquestate.Platform) (context.Context, *resilience.RequestState, *resilience.OpaqueTurn) {
	t.Helper()
	withOpaqueTestDigester(t)
	st := resilience.NewRequestState()
	st.EnableGatewayRequest(time.Now(), resilience.GatewayRequestScopeText)
	turn := st.StartOpaqueTurn(42, resilience.OpaqueIngress{Platform: platform})
	ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(context.Background(), st), turn)
	return resilience.WithDispatchSlot(ctx, platform), st, turn
}

// sendObserved sends req through the production observation stack to a
// loopback server and returns what the server received.
func sendObserved(t *testing.T, req *http.Request, accountID int64) []byte {
	t.Helper()
	var got []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()
	u, err := http.NewRequest(http.MethodPost, srv.URL, nil)
	require.NoError(t, err)
	req.URL, req.Host = u.URL, ""
	req = req.WithContext(TraceUpstreamSends(req.Context(), accountID))
	client := &http.Client{Transport: resilience.ObserveDispatchTransport(&http.Transport{}, "direct")}
	resp, err := client.Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	return got
}

// The constructors that register a body send exactly the registered slice:
// the loopback upstream receives, byte for byte, what the dispatch
// registered (the plain request and the Code Assist envelope, with and
// without a group system prompt). The constructor of a sender that may
// still rewrite its request registers nothing.
func TestOpaqueRegisteredConstructorsSendTheRegisteredBytes(t *testing.T) {
	var registered [][]byte
	var mu sync.Mutex
	restore := resilience.SetRegisteredBodySinkForTest(func(b []byte) {
		mu.Lock()
		registered = append(registered, append([]byte(nil), b...))
		mu.Unlock()
	})
	defer restore()
	plain := []byte(`{"contents":[{"role":"model","parts":[{"text":"x","thoughtSignature":"g"}]}]}`)
	envelope := []byte(`{"model":"m","project":"p","request":{"contents":[{"role":"model","parts":[{"thoughtSignature":"g"}]}]}}`)
	for _, tc := range []struct {
		name  string
		build func(ctx context.Context) (*http.Request, error)
		count opaquestate.Category
	}{
		{"request", func(ctx context.Context) (*http.Request, error) {
			return newGroupPromptUpstreamRequest(ctx, http.MethodPost, "http://upstream.invalid/", plain, GroupPromptGemini)
		}, opaquestate.CategoryGeminiSignature},
		{"envelope", func(ctx context.Context) (*http.Request, error) {
			return newGroupPromptEnvelopeRequest(ctx, http.MethodPost, "http://upstream.invalid/", envelope)
		}, opaquestate.CategoryGeminiSignature},
		{"envelope with group prompt", func(ctx context.Context) (*http.Request, error) {
			return newGroupPromptEnvelopeRequest(WithGroupSystemPrompt(ctx, GroupSystemPromptConfig{Prompt: "synthetic group prompt"}, "m"),
				http.MethodPost, "http://upstream.invalid/", envelope)
		}, opaquestate.CategoryGeminiSignature},
	} {
		t.Run(tc.name, func(t *testing.T) {
			registered = nil
			ctx, _, turn := opaqueTestTurn(t, opaquestate.PlatformGemini)
			req, err := tc.build(ctx)
			require.NoError(t, err)
			req.Header.Set("Authorization", "Bearer synthetic-credential")
			got := sendObserved(t, req, 7)
			require.Len(t, registered, 1)
			require.Equal(t, string(got), string(registered[0]), "the upstream received the registered bytes")
			snap := turn.OpaqueRecorder().Snapshot()
			require.Len(t, snap.Dispatch, 1)
			require.Equal(t, 1, snap.Dispatch[0].Out.Get(tc.count), "counted within the declared root")
		})
	}
	t.Run("unregistered", func(t *testing.T) {
		registered = nil
		ctx, _, turn := opaqueTestTurn(t, opaquestate.PlatformOpenAI)
		req, err := newGroupPromptUnregisteredRequest(ctx, http.MethodPost, "http://upstream.invalid/", []byte(`{"input":[]}`), GroupPromptResponses)
		require.NoError(t, err)
		sendObserved(t, req, 7)
		require.Empty(t, registered)
		require.Equal(t, opaquestate.CensusUnknown, turn.OpaqueRecorder().Snapshot().Dispatch[0].OutState)
	})
}

// Building a Gemini request reads nothing for observation: the caller says
// whether it built an envelope, so the body is never searched for it, and
// without a recorder the constructor allocates the same whatever the body's
// size (it used to copy the envelope's request object for observation).
func TestOpaqueGeminiConstructorReadsNothingForObservation(t *testing.T) {
	envelope := func(size int) []byte {
		return []byte(`{"model":"m","project":"p","request":{"contents":[{"role":"user","parts":[{"text":"` + strings.Repeat("x", size) + `"}]}]}}`)
	}
	small, large := envelope(1<<10), envelope(32<<20)
	allocs := func(body []byte) float64 {
		ctx := context.Background()
		return testing.AllocsPerRun(5, func() {
			_, _ = newGroupPromptEnvelopeRequest(ctx, http.MethodPost, "http://upstream.invalid/", body)
		})
	}
	bytesPerRun := func(body []byte) uint64 {
		ctx := context.Background()
		res := testing.Benchmark(func(b *testing.B) {
			b.ReportAllocs()
			for i := 0; i < b.N; i++ {
				_, _ = newGroupPromptEnvelopeRequest(ctx, http.MethodPost, "http://upstream.invalid/", body)
			}
		})
		return uint64(res.AllocedBytesPerOp())
	}
	require.Equal(t, allocs(small), allocs(large))
	require.Less(t, bytesPerRun(large), uint64(64<<10), "no copy of the 32 MiB body")
}

// The Claude rectifier's trigger comes from its own decision: a kind only
// when the error confirms one, unconfirmed for a broad built-in or a custom
// keyword; a rewrite that returned its input is not an action; the export
// sees every repair with its trigger.
func TestOpaqueClaudeRectifyTrigger(t *testing.T) {
	for _, tc := range []struct {
		name   string
		body   string
		custom bool
		kind   opaquestate.Kind
	}{
		{"vendor signature", `{"type":"error","error":{"type":"invalid_request_error","message":"messages.1.content.0: Invalid signature in thinking block"}}`, false, opaquestate.KindSignatureInvalid},
		{"broad built-in", `{"type":"error","error":{"type":"invalid_request_error","message":"all messages must have non-empty content"}}`, false, opaquestate.KindUnconfirmed},
		{"custom keyword", `{"type":"error","error":{"type":"invalid_request_error","message":"relay says: synthetic-keyword"}}`, true, opaquestate.KindUnconfirmed},
		{"custom keyword on a vendor sentence", `{"type":"error","error":{"message":"Invalid signature in thinking block"}}`, true, opaquestate.KindUnconfirmed},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, st, turn := opaqueTestTurn(t, opaquestate.PlatformAnthropic)
			body := []byte(`{"messages":[{"role":"assistant","content":[{"type":"thinking","thinking":"t","signature":"s"}]}]}`)
			req, err := newGroupPromptUpstreamRequest(ctx, http.MethodPost, "http://upstream.invalid/", body, GroupPromptAnthropic)
			require.NoError(t, err)
			sendObserved(t, req, 7)
			account := &Account{ID: 7, Platform: PlatformAnthropic}
			recordClaudeRectifyTrigger(ctx, account, []byte(tc.body), tc.custom)
			recordClaudeRectifyTrigger(ctx, account, []byte(tc.body), tc.custom) // once per dispatch
			sent := noteClaudeRectify(ctx, opaquestate.ActionClaudeRetryText, body, body)
			sent()
			require.Empty(t, turn.OpaqueRecorder().Snapshot().Actions, "a rewrite that returned its input is no action")
			rewritten := append([]byte(nil), body...)
			noteClaudeRectify(ctx, opaquestate.ActionClaudeRetryText, body, rewritten)
			snap := turn.OpaqueRecorder().Snapshot()
			require.Len(t, snap.Rejections, 1)
			require.Equal(t, tc.kind, snap.Rejections[0].Kind)
			require.Len(t, snap.Actions, 1)
			require.Equal(t, snap.Rejections[0].Seq, snap.Actions[0].TriggerSeq)
			meta, _ := st.ClaimGatewayRequest(false)
			require.Contains(t, string(meta.ExportOpaqueState()), `"record":"complete"`)
		})
	}
}

// A repair triggered where nothing recorded its refusal (an M3 replacement)
// records the trigger first: the export then has its rejection.
func TestOpaqueRepairTriggerIsRecordedOnce(t *testing.T) {
	ctx, _, turn := opaqueTestTurn(t, opaquestate.PlatformOpenAI)
	req, err := http.NewRequestWithContext(resilience.PlanUnregisteredDispatch(ctx), http.MethodPost, "http://upstream.invalid/", bytes.NewReader([]byte(`{}`)))
	require.NoError(t, err)
	sendObserved(t, req, 7)
	payload := []byte(`{"error":{"code":"invalid_encrypted_content","message":"The encrypted content for item am_1 could not be verified."}}`)
	noteOpaqueM3Replace(ctx, &Account{ID: 7, Platform: PlatformOpenAI}, payload, 400, resilience.StateAgentMessage, 1, 0)
	snap := turn.OpaqueRecorder().Snapshot()
	require.Len(t, snap.Rejections, 1)
	require.Equal(t, opaquestate.KindCiphertextUnverifiable, snap.Rejections[0].Kind)
	require.Equal(t, opaquestate.FamilyAgentMessage, snap.Rejections[0].Family)
	require.Equal(t, snap.Rejections[0].Seq, snap.Actions[0].TriggerSeq)
}

// An attempt capture still open when billing exports the turn (it would be
// finished by the handler-exit callback, after the export) settles first:
// the cancellation it knows is in the record, and its later finish writes
// nothing after the seal.
func TestOpaqueOpenCaptureSettlesBeforeTheExport(t *testing.T) {
	ctx, st, turn := opaqueTestTurn(t, opaquestate.PlatformOpenAI)
	delivery, cancel := context.WithCancel(context.Background())
	st.InitDelivery(delivery, time.Now(), func() int64 { return 0 })
	req, err := http.NewRequestWithContext(resilience.PlanUnregisteredDispatch(ctx), http.MethodPost, "http://upstream.invalid/", bytes.NewReader([]byte(`{}`)))
	require.NoError(t, err)
	plan := resilience.DispatchPlanFrom(req.Context())
	sendObserved(t, req, 7)
	account := &Account{ID: 7, Platform: PlatformOpenAI, Type: AccountTypeAPIKey}
	a := (&OpenAIGatewayService{}).beginSchedAttempt(ctx, account, nil, 0, true)
	require.NotNil(t, a)
	a.bindOpaque(plan)
	st.NoteGatewaySend(7)
	cancel()
	st.ResolveDisconnect()

	before := opaquestate.WritesAfterSeal()
	meta, _ := st.ClaimGatewayRequest(true) // billing claims and exports
	raw := meta.ExportOpaqueState()
	require.True(t, turn.OpaqueRecorder().Sealed())
	require.Contains(t, string(raw), `"outcome":"canceled"`, "the capture's cancellation settled before the export")
	FinishSchedAttemptAtHandlerExit(ctx) // the exit callback runs after billing
	require.Equal(t, before, opaquestate.WritesAfterSeal(), "no producer writes after the seal")
}
