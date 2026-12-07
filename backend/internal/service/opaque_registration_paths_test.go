//go:build unit

package service

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

// registeredPathRun sends one request of a registering path to a real
// loopback upstream (or its own, returning what that one received).
type registeredPathRun func(t *testing.T, ctx context.Context, upstream string) (received []byte)

// Every whitelisted registering path that the handler parity fixtures do
// not cover sends exactly the bytes it registered (end-to-end, through the
// observed transport to a loopback upstream), and, as the reverse control,
// registers nothing when the turn has no recorder while the upstream
// receives the same bytes. The subtest names are the path names of the
// registration whitelist (resilience opaque_registration_ast_test.go).
func TestOpaqueRegisteredPathsSendTheRegisteredBytes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	claude := []byte(`{"model":"claude-sonnet-4-5","max_tokens":64,"messages":[{"role":"user","content":"q"},` +
		`{"role":"assistant","content":[{"type":"thinking","thinking":"t","signature":"sig-A"},{"type":"text","text":"a"}]}]}`)
	gemini := []byte(`{"contents":[{"role":"model","parts":[{"text":"x","thoughtSignature":"g"}]}]}`)
	envelope := []byte(`{"model":"m","project":"p","request":{"contents":[{"role":"model","parts":[{"thoughtSignature":"g"}]}]}}`)
	responses := []byte(`{"model":"gpt-5.1","input":[{"type":"reasoning","id":"rs_1","encrypted_content":"c","summary":[]}]}`)
	ginContext := func(ctx context.Context) *gin.Context {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil).WithContext(ctx)
		return c
	}
	paths := map[string]registeredPathRun{
		"anthropic_apikey_passthrough": func(t *testing.T, ctx context.Context, upstream string) []byte {
			account := &Account{ID: 7, Platform: PlatformAnthropic, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "synthetic-key"}}
			req, _, err := (&GatewayService{cfg: &config.Config{}}).buildUpstreamRequestAnthropicAPIKeyPassthrough(ctx, ginContext(ctx), account, claude, "synthetic-key")
			require.NoError(t, err)
			return sendTo(t, req, upstream)
		},
		"anthropic_apikey_count_tokens": func(t *testing.T, ctx context.Context, upstream string) []byte {
			account := &Account{ID: 7, Platform: PlatformAnthropic, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "synthetic-key"}}
			req, err := (&GatewayService{cfg: &config.Config{}}).buildCountTokensRequestAnthropicAPIKeyPassthrough(ctx, ginContext(ctx), account, claude, "synthetic-key")
			require.NoError(t, err)
			return sendTo(t, req, upstream)
		},
		"openai_count_tokens": func(t *testing.T, ctx context.Context, upstream string) []byte {
			account := &Account{ID: 7, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "synthetic-key"}}
			req, err := (&OpenAIGatewayService{cfg: &config.Config{}}).buildInputTokensUpstreamRequest(ctx, ginContext(ctx), account, responses, "synthetic-key")
			require.NoError(t, err)
			return sendTo(t, req, upstream)
		},
		"antigravity_anthropic": func(t *testing.T, ctx context.Context, upstream string) []byte {
			account := &Account{ID: 7, Name: "upstream", Platform: PlatformAntigravity, Type: AccountTypeUpstream,
				Credentials: map[string]any{"api_key": "synthetic-key", "base_url": "https://upstream.invalid"}}
			var got []byte
			var mu sync.Mutex
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				b, _ := io.ReadAll(r.Body)
				mu.Lock()
				got = b
				mu.Unlock()
				w.Header().Set("Content-Type", "application/json")
				_, _ = io.WriteString(w, `{"id":"msg_1","type":"message","role":"assistant","content":[{"type":"text","text":"a"}],"usage":{"input_tokens":1,"output_tokens":1}}`)
			}))
			defer srv.Close()
			client := &http.Client{Transport: resilience.ObserveDispatchTransport(&http.Transport{}, "direct")}
			defer client.CloseIdleConnections()
			svc := &AntigravityGatewayService{httpUpstream: loopbackUpstream{client: client, target: srv.URL}}
			_, err := svc.ForwardUpstream(ctx, ginContext(ctx), account, claude)
			require.NoError(t, err)
			mu.Lock()
			defer mu.Unlock()
			return got
		},
		"group_prompt_request": func(t *testing.T, ctx context.Context, upstream string) []byte {
			req, err := newGroupPromptUpstreamRequest(WithGroupSystemPrompt(ctx, GroupSystemPromptConfig{Prompt: "synthetic group prompt"}, "m"),
				http.MethodPost, "http://upstream.invalid/", gemini, GroupPromptGemini)
			require.NoError(t, err)
			return sendTo(t, req, upstream)
		},
		"group_prompt_envelope": func(t *testing.T, ctx context.Context, upstream string) []byte {
			req, err := newGroupPromptEnvelopeRequest(ctx, http.MethodPost, "http://upstream.invalid/", envelope)
			require.NoError(t, err)
			return sendTo(t, req, upstream)
		},
	}
	for name, run := range paths {
		t.Run(name, func(t *testing.T) {
			withOpaqueTestDigester(t)
			var mu sync.Mutex
			var registered []string
			restore := resilience.SetRegisteredBodySinkForTest(func(b []byte) {
				mu.Lock()
				registered = append(registered, string(b))
				mu.Unlock()
			})
			defer restore()
			once := func(record bool) (received string, reg []string) {
				restoreRecording := resilience.SetOpaqueRecordingForTest(record)
				defer restoreRecording()
				mu.Lock()
				registered = nil
				mu.Unlock()
				ctx, _, turn := opaqueTestTurn(t, opaquestate.PlatformAnthropic)
				require.Equal(t, record, turn.OpaqueRecorder() != nil)
				var got []byte
				srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					got, _ = io.ReadAll(r.Body)
					w.WriteHeader(http.StatusOK)
				}))
				defer srv.Close()
				if b := run(t, ctx, srv.URL); b != nil {
					got = b
				}
				mu.Lock()
				defer mu.Unlock()
				return string(got), append([]string(nil), registered...)
			}
			on, onRegistered := once(true)
			require.NotEmpty(t, on)
			require.Equal(t, []string{on}, onRegistered, "%s: the upstream received exactly the registered bytes", name)
			off, offRegistered := once(false)
			require.Equal(t, on, off, "%s: the same bytes without a recorder", name)
			require.Empty(t, offRegistered, "%s: nothing is registered without a recorder", name)
		})
	}
}

// sendTo sends req to a loopback upstream through the observed dispatch
// transport; the caller's server records what it received (nil here).
func sendTo(t *testing.T, req *http.Request, upstream string) []byte {
	t.Helper()
	u, err := http.NewRequest(http.MethodPost, upstream, nil)
	require.NoError(t, err)
	req.URL, req.Host = u.URL, ""
	client := &http.Client{Transport: resilience.ObserveDispatchTransport(&http.Transport{}, "direct")}
	defer client.CloseIdleConnections()
	resp, err := client.Do(req.WithContext(TraceUpstreamSends(req.Context(), 7)))
	require.NoError(t, err)
	_ = resp.Body.Close()
	return nil
}

// The Grok senders that may rewrite their request after building it (the
// Messages, Chat Completions and WebSocket-to-HTTP bridges) and the image
// probe use the unregistered builder: the upstream receives the same bytes
// and headers as from the registering one, and nothing is registered.
func TestOpaqueGrokUnregisteredBuilderSendsTheSameRequest(t *testing.T) {
	gin.SetMode(gin.TestMode)
	withOpaqueTestDigester(t)
	account := &Account{ID: 7, Platform: PlatformGrok, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "synthetic-key"}}
	body := []byte(`{"model":"grok-4.3","input":[{"type":"reasoning","encrypted_content":"c"}]}`)
	var mu sync.Mutex
	var registered []string
	restore := resilience.SetRegisteredBodySinkForTest(func(b []byte) {
		mu.Lock()
		registered = append(registered, string(b))
		mu.Unlock()
	})
	defer restore()
	send := func(build func(ctx context.Context) (*http.Request, error)) (string, http.Header, []string) {
		mu.Lock()
		registered = nil
		mu.Unlock()
		ctx, _, _ := opaqueTestTurn(t, opaquestate.PlatformGrok)
		req, err := build(ctx)
		require.NoError(t, err)
		var got []byte
		var header http.Header
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			got, _ = io.ReadAll(r.Body)
			header = r.Header.Clone()
			w.WriteHeader(http.StatusOK)
		}))
		defer srv.Close()
		sendTo(t, req, srv.URL)
		header.Del("Content-Length")
		mu.Lock()
		defer mu.Unlock()
		return string(got), header, append([]string(nil), registered...)
	}
	regBody, regHeader, reg := send(func(ctx context.Context) (*http.Request, error) {
		return buildGrokResponsesRequest(ctx, nil, account, body, "synthetic-key", "conv-1", nil)
	})
	unBody, unHeader, unreg := send(func(ctx context.Context) (*http.Request, error) {
		return buildGrokUnregisteredResponsesRequest(ctx, nil, account, body, "synthetic-key", "conv-1", nil)
	})
	require.Equal(t, regBody, unBody)
	require.Equal(t, regHeader, unHeader)
	require.Equal(t, []string{regBody}, reg)
	require.Empty(t, unreg, "the unregistered builder registers nothing")
}
