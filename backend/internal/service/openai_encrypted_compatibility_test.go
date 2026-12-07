//go:build unit

package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	ws "github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/tlsfingerprint"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const encryptedPair = `{"model":"gpt-5.5","store":true,"stream":true,"prompt_cache_key":"fixture","input":[{"type":"reasoning","id":"rs_a","summary":[],"encrypted_content":"first"},{"type":"reasoning","id":"rs_b","summary":[],"encrypted_content":"second"}]}`

type compatibilityBinding struct {
	rec      *opaquestate.Recorder
	digester opaquestate.TenantDigester
}

func (b compatibilityBinding) OpaqueRecorder() *opaquestate.Recorder      { return b.rec }
func (b compatibilityBinding) OpaqueDigester() opaquestate.TenantDigester { return b.digester }

type captureDispatch func([]byte) (int, error)

func (w captureDispatch) Write(p []byte) (int, error) { return w(p) }

type compatibilityUpstream struct {
	delay  time.Duration
	bodies [][]byte
}

func (u *compatibilityUpstream) Do(req *http.Request, _ string, id int64, _ int) (*http.Response, error) {
	st := resilience.StateFrom(req.Context())
	st.NoteDispatch(time.Now(), "direct")
	RecordOpsUpstreamSendBoundary(req.Context(), id)
	_, err := io.Copy(captureDispatch(func(wire []byte) (int, error) {
		if int64(len(wire)) != req.ContentLength {
			return 0, fmt.Errorf("incomplete fixture dispatch")
		}
		credential := opaquestate.Credential(opaquestate.IntPart(id), opaquestate.StringPart("Authorization"), opaquestate.StringPart(req.Header.Get("Authorization")))
		opaquestate.FromContext(req.Context()).BeginDispatch(opaquestate.DispatchStart{Body: wire, AccountID: id, Credential: credential})
		u.bodies = append(u.bodies, bytes.Clone(wire))
		return len(wire), nil
	}), req.Body)
	if err != nil {
		return nil, err
	}
	if bytes.Contains(u.bodies[len(u.bodies)-1], []byte(`"encrypted_content":"first"`)) {
		return newOpenAIUpstreamErrorResponse(400, `{"error":{"code":"invalid_encrypted_content","itemId":"rs_a"}}`), nil
	}
	// A trial that kept the second ciphertext never produces a response.
	if bytes.Contains(u.bodies[len(u.bodies)-1], []byte(`"encrypted_content":"second"`)) {
		<-req.Context().Done()
		return nil, req.Context().Err()
	}
	select {
	case <-time.After(u.delay):
		return webSearchSuccessStream("resp_complete"), nil
	case <-req.Context().Done():
		return nil, req.Context().Err()
	}
}
func (u *compatibilityUpstream) DoWithTLS(r *http.Request, p string, id int64, n int, _ *tlsfingerprint.Profile) (*http.Response, error) {
	return u.Do(r, p, id, n)
}

func TestEncryptedCompatibilityRepairBudget(t *testing.T) {
	for _, tc := range []struct {
		name  string
		delay time.Duration
		limit int
	}{{"deadline", 6 * time.Second, 5}, {"physical", 0, 1}} {
		t.Run(tc.name, func(t *testing.T) {
			withResilienceSettings(t, func(s *resilience.Settings) { s.Budget.MaxAttempts = 5; s.Budget.PreOutputBudgetSeconds = 60 })
			req := newWebSearchReplayRequest(t)
			req.c.Set("api_key", &APIKey{ID: 101, UserID: 101})
			ctx, cancel := context.WithTimeout(req.ctx, 8*time.Second)
			defer cancel()
			if tc.delay > 0 {
				d, err := opaquestate.NewDigester([]byte("synthetic-secret-for-the-budget-test"))
				require.NoError(t, err)
				prev := opaquestate.DefaultDigester()
				opaquestate.SetDefaultDigester(d)
				t.Cleanup(func() { opaquestate.SetDefaultDigester(prev) })
				rec := opaquestate.NewRecorder()
				var census opaquestate.Census
				census.Items.Add(opaquestate.CategoryReasoning, 2)
				rec.RecordCensus(census)
				ctx = opaquestate.WithBinding(ctx, compatibilityBinding{rec, d.ForTenant(101)})
			}
			st := resilience.StateFrom(ctx)
			st.SetBudget(resilience.NewBudget(ctx, resilience.Current(), resilience.KindText, time.Now().Add(-52*time.Second)))
			st.SetPhysicalDispatchLimit(tc.limit)
			req.c.Request = req.c.Request.WithContext(ctx)
			up := &compatibilityUpstream{delay: tc.delay}
			svc := newOpenAIImageGenerationControlTestService(nil)
			svc.httpUpstream = up
			svc.cfg.JWT.Secret = "fixture-secret"
			_, err := svc.Forward(ctx, req.c, webSearchReplayAccount(false), []byte(encryptedPair))
			require.NoError(t, err)
			require.Len(t, up.bodies, 2)
			require.Contains(t, req.rec.Body.String(), "response.completed")
			require.Contains(t, string(up.bodies[0]), `"encrypted_content":"second"`)
			require.NotContains(t, string(up.bodies[1]), `"encrypted_content":`)
			if tc.limit == 1 {
				require.False(t, st.LocalDispatchBudgetAvailable())
			}
		})
	}
}

func TestEncryptedCompatibilityBridgeRotatedCredential(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.EncryptedState.CollabLosslessSend = resilience.CollabLosslessSendOff
	})
	up := &httpUpstreamRecorder{responses: []*http.Response{newOpenAIUpstreamErrorResponse(400, `{"error":{"code":"invalid_encrypted_content","message":"The encrypted content could not be verified"}}`), webSearchSuccessStream("resp_ok")}}
	svc := newOpenAIImageGenerationControlTestService(up)
	svc.cfg.JWT.Secret = "fixture-secret"
	svc.cfg.Gateway.OpenAIWS.ModeRouterV2Enabled = true
	account := webSearchReplayAccount(false)
	account.Extra["openai_apikey_responses_websockets_v2_mode"] = OpenAIWSIngressModeHTTPBridge
	ended := make(chan error, 2)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := ws.Accept(w, r, nil)
		if err != nil {
			ended <- err
			return
		}
		defer func() { _ = conn.CloseNow() }()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = r.Clone(r.Context())
		c.Request.Header.Set("session_id", "bridge-session")
		c.Set("api_key", &APIKey{ID: 101, UserID: 7})
		_, first, err := conn.Read(r.Context())
		if err == nil {
			err = svc.ProxyResponsesWebSocketFromClient(r.Context(), c, conn, account, r.URL.Path, first, nil)
		}
		ended <- err
	}))
	defer server.Close()
	body := []byte(`{"type":"response.create","model":"gpt-5.5","input":[{"type":"compaction","encrypted_content":"first"},{"type":"compaction_summary","encrypted_content":"second"}]}`)
	for i, token := range []string{"credential-a", "credential-b"} {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		conn, _, err := ws.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/"+token, nil)
		require.NoError(t, err)
		require.NoError(t, conn.Write(ctx, ws.MessageText, body))
		var final string
		for {
			_, frame, readErr := conn.Read(ctx)
			if readErr != nil {
				break
			}
			final = gjson.GetBytes(frame, "type").Str
			if final == "error" || final == "response.completed" {
				break
			}
		}
		if closeErr := conn.CloseNow(); !errors.Is(closeErr, net.ErrClosed) {
			require.NoError(t, closeErr)
		}
		select {
		case <-ended:
		case <-ctx.Done():
			t.Fatalf("bridge did not finish: %v", ctx.Err())
		}
		cancel()
		require.Equal(t, []string{"error", "response.completed"}[i], final)
	}
	require.Len(t, up.bodies, 2)
	require.Contains(t, string(up.bodies[0]), "first")
	require.Contains(t, string(up.bodies[0]), "second")
	require.False(t, gjson.GetBytes(up.bodies[1], "input").Exists())
	require.NotEqual(t, up.requests[0].Header.Get("Authorization"), up.requests[1].Header.Get("Authorization"))
}

func TestEncryptedCompatibilityMixedProtocols(t *testing.T) {
	svc := newOpenAIImageGenerationControlTestService(nil)
	svc.cfg.JWT.Secret = "fixture-secret"
	up := &httpUpstreamRecorder{responses: []*http.Response{newOpenAIUpstreamErrorResponse(400, `{"error":{"code":"invalid_encrypted_content","param":"input[0].encrypted_content"}}`), webSearchSuccessStream("resp_repaired"), webSearchSuccessStream("resp_chat"), webSearchSuccessStream("resp_messages"), webSearchSuccessStream("resp_native")}}
	svc.httpUpstream = up
	account := webSearchReplayAccount(false)
	req := func() *webSearchReplayRequest {
		r := newWebSearchReplayRequest(t)
		r.c.Set("api_key", &APIKey{ID: 101, UserID: 7})
		r.c.Request.Header.Set("session_id", "shared")
		return r
	}
	body := []byte(`{"model":"gpt-5.5","stream":true,"input":[{"type":"reasoning","id":"rs_one","encrypted_content":"cipher-mixed","summary":[]},{"role":"user","content":"q"}]}`)
	r := req()
	_, err := svc.Forward(r.ctx, r.c, account, body)
	require.NoError(t, err)
	r = req()
	_, err = svc.ForwardAsChatCompletions(r.ctx, r.c, account, body, "", "")
	require.NoError(t, err)
	messages := []byte(`{"model":"gpt-5.5","stream":true,"max_tokens":32,"messages":[{"role":"assistant","content":[{"type":"thinking","thinking":"prior","signature":"cipher-mixed"},{"type":"text","text":"prior"}]},{"role":"user","content":"q"}]}`)
	r = req()
	_, err = svc.ForwardAsAnthropic(r.ctx, r.c, account, messages, "", "")
	require.NoError(t, err)
	r = req()
	_, err = svc.Forward(r.ctx, r.c, account, body)
	require.NoError(t, err)
	require.Len(t, up.bodies, 5)
	for i, want := range []bool{true, false, true, true, false} {
		require.Equal(t, want, bytes.Contains(up.bodies[i], []byte(`"encrypted_content":"cipher-mixed"`)), "send %d: %s", i, up.bodies[i])
	}
}

func TestEncryptedCompatibilitySessionRenewal(t *testing.T) {
	svc := newOpenAIImageGenerationControlTestService(nil)
	svc.cfg.JWT.Secret = "fixture-secret"
	up := &httpUpstreamRecorder{}
	svc.httpUpstream = up
	account := webSearchReplayAccount(false)
	withResilienceSettings(t, func(s *resilience.Settings) { s.EncryptedState.NegativeTTLSeconds = 60 })
	svc.cfg.Gateway.OpenAIWS.StickySessionTTLSeconds = 60
	for i, value := range []string{"first", "second", "first"} {
		if i > 0 {
			time.Sleep(31 * time.Second)
		}
		req := newWebSearchReplayRequest(t)
		req.c.Set("api_key", &APIKey{ID: 101, UserID: 7})
		req.c.Request.Header.Set("session_id", "ttl-session")
		if i < 2 {
			up.responses = append(up.responses, newOpenAIUpstreamErrorResponse(400, `{"error":{"code":"invalid_encrypted_content","param":"input[0].encrypted_content"}}`))
		}
		up.responses = append(up.responses, webSearchSuccessStream("resp_ok"))
		body := []byte(fmt.Sprintf(`{"model":"gpt-5.5","stream":true,"input":[{"type":"reasoning","id":"rs_%s","encrypted_content":"%s","summary":[]},{"role":"user","content":"q"}]}`, value, value))
		_, err := svc.Forward(req.ctx, req.c, account, body)
		require.NoError(t, err)
	}
	require.Len(t, up.bodies, 5)
	require.NotContains(t, string(up.bodies[4]), `"encrypted_content":`)
}

func TestHTTPEncryptedRepairPreservesContextCompaction(t *testing.T) {
	for _, pass := range []bool{false, true} {
		for _, tc := range []struct {
			name, detail, input string
			sends               int
		}{
			{"named", `,"item_id":"cmp_ctx"`, "", 1}, {"unnamed", "", "", 1}, {"mixed", "", "{\"type\":\"reasoning\",\"encrypted_content\":\"bad\",\"summary\":[]},", 2},
		} {
			t.Run(fmt.Sprintf("%s/pass=%t", tc.name, pass), func(t *testing.T) {
				req := newWebSearchReplayRequest(t)
				up := &httpUpstreamRecorder{responses: []*http.Response{newOpenAIUpstreamErrorResponse(400, `{"error":{"code":"invalid_encrypted_content"`+tc.detail+`}}`), webSearchSuccessStream("resp_ok")}}
				svc := newOpenAIImageGenerationControlTestService(up)
				body := []byte(`{"model":"gpt-5.5","stream":true,"input":[` + tc.input + `{"type":"context_compaction","id":"cmp_ctx","encrypted_content":"checkpoint"}]}`)
				_, err := svc.Forward(req.ctx, req.c, webSearchReplayAccount(pass), body)
				require.Equal(t, tc.sends == 1, err != nil)
				require.Len(t, up.bodies, tc.sends)
				for _, wire := range up.bodies {
					require.Contains(t, string(wire), `"encrypted_content":"checkpoint"`)
				}
			})
		}
	}
}

func TestEncryptedCompatibilityMovedReceipt(t *testing.T) {
	settings := resilience.Defaults()
	settings.Collab.Ladder = true
	svc := collabRecordTestService(t)
	original := []byte(`{"input":[{"type":"compaction","encrypted_content":"expired"},{"id":"task","type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"task-cipher"}]}]}`)
	marker := strings.Replace(string(original), `{"type":"encrypted_content","encrypted_content":"task-cipher"}`, openAIM3Placeholder, 1)
	key := resilience.CollabDeliveryKey{Thread: "thread", Item: "item", Delivery: "delivery", Digest: "cipher"}
	item := resilience.CollabCipherItem{Key: key, Position: resilience.CollabInputPosition{InputIndex: 1}}
	item.Dispositions.Terminated = []resilience.CollabTerminatedRecord{{Key: key, Event: "notice", ExpiresAt: time.Now().Add(time.Hour)}}
	state := &openAICollabRequest{gateway: svc, settings: &settings, state: &resilience.CollabRequestState{Original: original, Items: []resilience.CollabCipherItem{item}}, itemPaths: []string{"input.1.content.0"}}
	ctx := context.WithValue(context.Background(), openAICollabRequestKey{}, state)
	require.Equal(t, original, protectCollabUnreceiptedFirstSend(ctx, []byte(marker)))
	moved, count, err := stripOpenAIInvalidEncryptedContentRaw([]byte(marker), map[string]struct{}{openAIEncryptedContentDigest("expired"): {}})
	require.NoError(t, err)
	require.Equal(t, 1, count)
	require.Equal(t, "task", gjson.GetBytes(moved, "input.0.id").Str)
	require.Equal(t, moved, protectCollabUnreceiptedFirstSend(ctx, moved))
}

func TestEncryptedCompatibilityBridgeReplayablePrefix(t *testing.T) {
	raw := []byte(`{"input":[{"type":"compaction","encrypted_content":"expired"},{"role":"user","content":"keep"}]}`)
	sent, count, err := stripOpenAIInvalidEncryptedContentRaw(raw, map[string]struct{}{openAIEncryptedContentDigest("expired"): {}})
	require.NoError(t, err)
	require.Equal(t, 1, count)
	output := []json.RawMessage{json.RawMessage(`{"role":"assistant","content":"ack"}`)}
	var parent openAIWSReplayHistory
	accepted := parent.completed(openAIWSReplayLane{}, sent, "resp_prior", output)
	delta := []byte(`{"previous_response_id":"resp_prior","input":[{"role":"user","content":"continue"}]}`)
	rebuilt, ok := accepted.rebuild(delta)
	require.True(t, ok)
	require.Contains(t, string(rebuilt), "keep")
	original := parent.completed(openAIWSReplayLane{}, raw, "resp_prior", output)
	_, ok = original.rebuild(delta)
	require.False(t, ok, "saving the unfiltered checkpoint would lose a replayable parent")
}

func TestEncryptedCompatibilityGrokMessagesOrdinary400(t *testing.T) {
	req := newWebSearchReplayRequest(t)
	body := []byte(`{"model":"grok-4.6","max_tokens":32,"messages":[{"role":"assistant","content":[{"type":"thinking","thinking":"history","signature":"fixture-cipher"},{"type":"text","text":"prior"}]},{"role":"user","content":"q"}]}`)
	account := healthyGrokOAuthGatewayTestAccount(801, "fixture-token")
	repo := &grokQuotaAccountRepo{mockAccountRepoForPlatform: &mockAccountRepoForPlatform{accountsByID: map[int64]*Account{account.ID: account}}}
	upstream := &httpUpstreamRecorder{responses: []*http.Response{newOpenAIUpstreamErrorResponse(400, `{"error":{"code":"invalid_parameter","message":"ordinary rejection"}}`), grokMessagesSSECompletedResponse("resp_ok", 0)}}
	svc := &OpenAIGatewayService{httpUpstream: upstream, grokTokenProvider: NewGrokTokenProvider(repo, nil), accountRepo: repo}
	_, err := svc.ForwardAsAnthropic(req.ctx, req.c, account, body, "", "")
	require.NoError(t, err)
	require.Len(t, upstream.bodies, 2)
	require.NotContains(t, string(upstream.bodies[1]), "fixture-cipher")
	require.Contains(t, string(upstream.bodies[0]), `"encrypted_content":"fixture-cipher"`)
}

func TestEncryptedCompatibilityM3WarmReplayAtDeadline(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) { s.Budget.PreOutputBudgetSeconds = 60 })
	svc := newOpenAIImageGenerationControlTestService(nil)
	account := webSearchReplayAccount(false)
	body := []byte(m3TwoItemRequest)
	first := newWebSearchReplayRequest(t)
	first.c.Request.Header.Set("session_id", "m3-session")
	a := svc.armOpenAIM3(first.c, account, body, "version")
	message := "Encrypted content is invalid for this conversation"
	var replay *openAIRequestRepairSignal
	require.ErrorAs(t, a.learn(first.ctx, body, nil, message, 400, 0), &replay)
	a.succeeded(first.ctx)
	second := newWebSearchReplayRequest(t)
	second.c.Request.Header.Set("session_id", "m3-session")
	ctx, cancel := context.WithTimeout(second.ctx, time.Second)
	defer cancel()
	st := resilience.StateFrom(ctx)
	st.SetBudget(resilience.NewBudget(ctx, resilience.Current(), resilience.KindText, time.Now().Add(-59*time.Second)))
	a = svc.armOpenAIM3(second.c, account, body, "version")
	warm, err := a.derive(ctx, body)
	require.NoError(t, err)
	require.Equal(t, "input_text", gjson.GetBytes(warm, "input.0.content.0.type").Str)
	require.Equal(t, "input_text", gjson.GetBytes(warm, "input.1.content.0.type").Str)
	cold := newOpenAIImageGenerationControlTestService(nil)
	third := newWebSearchReplayRequest(t)
	third.c.Request.Header.Set("session_id", "m3-session")
	a = cold.armOpenAIM3(third.c, account, body, "version")
	original, err := a.derive(ctx, body)
	require.NoError(t, err)
	require.Equal(t, body, original)
	err = a.learn(ctx, body, nil, message, 400, 0)
	require.Error(t, err)
	require.False(t, errors.As(err, &replay))
}
