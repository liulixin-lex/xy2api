//go:build unit

package service

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	coderws "github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestCompactionNoticeWSUsesTurnSettings(t *testing.T) {
	for _, mode := range []string{OpenAIWSIngressModeCtxPool, OpenAIWSIngressModeHTTPBridge} {
		t.Run(mode, func(t *testing.T) {
			withResilienceSettings(t, nil)
			const group = 18
			const apiKey = 101
			const first = `{"type":"response.create","model":"gpt-5.1","input":[{"role":"user","content":"first"}]}`
			const second = `{"type":"response.create","model":"gpt-5.1","input":[{"type":"compaction","id":"cmp_fixture","encrypted_content":"stale-checkpoint"},{"role":"user","content":"second"}]}`
			cfg := &config.Config{}
			cfg.JWT.Secret = "fixture-secret"
			cfg.Gateway.OpenAIWS.Enabled = true
			cfg.Gateway.OpenAIWS.APIKeyEnabled = true
			cfg.Gateway.OpenAIWS.ResponsesWebsocketsV2 = true
			cfg.Gateway.OpenAIWS.ModeRouterV2Enabled = true
			cfg.Gateway.OpenAIWS.MaxConnsPerAccount = 1
			cfg.Gateway.OpenAIWS.MaxIdlePerAccount = 1
			cfg.Gateway.OpenAIWS.QueueLimitPerConn = 8
			cfg.Gateway.OpenAIWS.DialTimeoutSeconds = 3
			cfg.Gateway.OpenAIWS.ReadTimeoutSeconds = 3
			cfg.Gateway.OpenAIWS.WriteTimeoutSeconds = 3
			native := &openAIWSCaptureConn{
				events: [][]byte{
					[]byte(`{"type":"response.completed","response":{"id":"resp_first","model":"gpt-5.1","usage":{"input_tokens":1,"output_tokens":1}}}`),
					[]byte(`{"type":"response.completed","response":{"id":"resp_second","model":"gpt-5.1","usage":{"input_tokens":1,"output_tokens":1}}}`),
				},
			}
			upstream := &httpUpstreamRecorder{responses: []*http.Response{webSearchSuccessStream("resp_first"), webSearchSuccessStream("resp_second")}}
			pool := newOpenAIWSConnPool(cfg)
			pool.setClientDialerForTest(&openAIWSQueueDialer{conns: []openAIWSClientConn{native}})
			svc := &OpenAIGatewayService{
				cfg: cfg, cache: &stubGatewayCache{}, httpUpstream: upstream, openaiWSPool: pool,
				openaiWSResolver: NewOpenAIWSProtocolResolver(cfg), toolCorrector: NewCodexToolCorrector(),
			}
			account := webSearchReplayAccount(false)
			account.Extra = map[string]any{"openai_apikey_responses_websockets_v2_mode": mode}
			serverErr := make(chan error, 1)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
				conn, err := coderws.Accept(w, req, nil)
				if err != nil {
					serverErr <- err
					return
				}
				defer func() { _ = conn.CloseNow() }()
				st := resilience.NewRequestState()
				st.SetGroup(group)
				turn, _ := st.BeginOpaqueTurn(nil, opaquestate.TenantDigester{})
				st.SetSession(group, "fixture-session", nil)
				ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(req.Context(), st), turn)
				c, _ := gin.CreateTestContext(httptest.NewRecorder())
				c.Request = req.WithContext(ctx)
				id := int64(group)
				c.Set("api_key", &APIKey{ID: apiKey, GroupID: &id})
				c.Request.Header.Set("session_id", "fixture-session")
				_, payload, err := conn.Read(ctx)
				if err != nil {
					serverErr <- err
					return
				}
				hooks := &OpenAIWSIngressHooks{BeforeTurn: func(index int) error {
					if index == 1 {
						return nil
					}
					next := st.StartOpaqueConnectionTurn(apiKey, resilience.OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
					if next.EncryptedState().CompactionOnRejectAt(time.Time{}).Mode != resilience.CompactionFail {
						return errors.New("second turn did not freeze the updated group policy")
					}
					session := svc.GenerateSessionHash(c, []byte(first))
					if scope, _ := resolveOpenAIWSExecutionScope(c, []byte(first), apiKey); scope != "" {
						session = scope
					}
					session = svc.qualityConnectionScope(ctx, account, session)
					lineageGroup := encryptedLineageGroupFrom(c)
					svc.markOpenAIWSInvalidEncryptedContentLineage(lineageGroup, session, []string{openAIEncryptedContentDigest("stale-checkpoint")})
					if len(svc.sessionInvalidEncryptedContentDigests(lineageGroup, session)) == 0 {
						return errors.New("checkpoint negative evidence was not seeded")
					}
					return nil
				}}
				serverErr <- svc.ProxyResponsesWebSocketFromClient(ctx, c, conn, account, "fixture-key", payload, hooks)
			}))
			defer server.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			client, _, err := coderws.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), nil)
			require.NoError(t, err)
			defer func() { _ = client.CloseNow() }()

			complete := func(payload, id string) {
				t.Helper()
				require.NoError(t, client.Write(ctx, coderws.MessageText, []byte(payload)))
				for {
					_, frame, err := client.Read(ctx)
					if err != nil {
						select {
						case proxyErr := <-serverErr:
							t.Fatalf("read: %v, proxy: %v", err, proxyErr)
						default:
							t.Fatal(err)
						}
					}
					if gjson.GetBytes(frame, "type").String() == "response.completed" {
						require.Equal(t, id, gjson.GetBytes(frame, "response.id").String())
						return
					}
				}
			}
			complete(first, "resp_first")
			settings := resilience.Current().Clone()
			policy := resilience.CompactionFail
			settings.EncryptedState.GroupOverrides[group] = resilience.EncryptedStateOverride{CompactionOnReject: &policy}
			resilience.Publish(settings)
			complete(second, "resp_second")

			require.NoError(t, client.Close(coderws.StatusNormalClosure, "done"))
			select {
			case err := <-serverErr:
				require.NoError(t, err)
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			if mode == OpenAIWSIngressModeHTTPBridge {
				require.Len(t, upstream.bodies, 2)
				require.Contains(t, string(upstream.bodies[1]), "stale-checkpoint")
			} else {
				native.mu.Lock()
				defer native.mu.Unlock()
				require.Len(t, native.writes, 2)
				require.Contains(t, requestToJSONString(native.writes[1]), "stale-checkpoint")
			}
		})
	}
}

func TestCompactionDefaultPathAllocations(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		// A different group's policy and grant must not trigger view resolution.
		mode := resilience.CompactionOmit
		s.EncryptedState.GroupOverrides[19] = resilience.EncryptedStateOverride{CompactionOnReject: &mode}
		s.EncryptedState.LossyGrants = []resilience.LossyGrant{{GroupID: 19, Category: resilience.LossyGrantCompactionOmit,
			MaxCount: 1, ExpiresAt: time.Now().Add(time.Hour), Version: 1}}
	})
	t.Run("passthrough pre-strip without context turn", func(t *testing.T) {
		svc := newOpenAIImageGenerationControlTestService(&httpUpstreamRecorder{})
		account := webSearchReplayAccount(true)
		st := resilience.NewRequestState()
		st.SetGroup(18)
		turn, _ := st.BeginOpaqueTurn(nil, opaquestate.TenantDigester{})
		st.SetSession(18, "fixture-session", nil)
		turn.FreezeEncryptedState()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(resilience.WithRequestState(context.Background(), st))
		c.Set("openai_passthrough", true)
		c.Request.Header.Set("session_id", "fixture-session")
		const credentialVersion = "fixture-version"
		body := []byte(originRetryForwardBodyWith(""))
		svc.beginOpenAIM3(c, body)
		alloc := testing.AllocsPerRun(200, func() {
			_, removed := svc.stripHTTPEncryptedContentForAttempt(c, account, body, credentialVersion)
			if removed != 0 {
				panic("unexpected edit")
			}
		})
		t.Logf("passthrough pre-strip allocations: %.0f", alloc)
		require.LessOrEqual(t, alloc, float64(6))
	})
	t.Run("escaped compaction type with index", func(t *testing.T) {
		body := []byte(`{"input":[{"type":"co\u006dpaction","encrypted_content":"fixture"}]}`)
		payload := []byte(`{"error":{"code":"invalid_encrypted_content","param":"input[0]"}}`)
		alloc := testing.AllocsPerRun(200, func() {
			edit, err := selectHTTPRejectedEncryptedItem(body, payload)
			if err != nil || !edit.Changed {
				panic("expected a selected edit")
			}
		})
		t.Logf("escaped compaction index allocations: %.0f", alloc)
		require.LessOrEqual(t, alloc, float64(35))
	})
}
