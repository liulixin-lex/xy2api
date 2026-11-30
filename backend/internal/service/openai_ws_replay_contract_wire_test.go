package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	ws "github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const replayQuestion = `{"role":"user","content":"Remember cobalt"}`
const replayAnswer = `{"type":"message","id":"msg_answer","role":"assistant","content":[{"type":"output_text","text":"Cobalt is recorded"}]}`
const replayCall = `{"type":"function_call","call_id":"call_a","name":"lookup","arguments":"{}"}`
const replayResult = `{"type":"function_call_output","call_id":"call_a","output":"17"}`
const replayFollowup = `{"role":"user","content":"Continue"}`

// Exercise the native ingress with a real downstream socket and an independently
// recording upstream socket. The peer deliberately accepts a parentless create
// so an accidental restart is visible even when the client receives success.
func TestWSReplayContractWire(t *testing.T) {
	for _, tc := range []struct {
		name, output, delta                                                        string
		unknown, reconnect, wrongKey, wrongToken, lost, strict, wrongLane, restart bool
	}{
		{name: "stored-fresh-reader", output: "[" + replayAnswer + "]", delta: replayFollowup, reconnect: true, restart: true},
		{name: "stored-fresh-reader-lost", output: "[" + replayAnswer + "]", delta: replayFollowup, reconnect: true, restart: true, lost: true},
		{name: "stored-fresh-reader-wrong-token", output: "[" + replayAnswer + "]", delta: replayFollowup, reconnect: true, restart: true, wrongToken: true},
		{name: "strict-full-create", output: "[" + replayAnswer + "]", delta: replayFollowup, strict: true},
		{name: "reconnect-lost", output: "[" + replayAnswer + "," + replayCall + "]", delta: replayResult, reconnect: true, lost: true},
		{name: "wrong-private-token", output: "[" + replayAnswer + "]", delta: replayFollowup, reconnect: true, wrongToken: true},
		{name: "wrong-lane", output: "[" + replayAnswer + "]", delta: replayFollowup, reconnect: true, wrongLane: true},
		{name: "unknown-first", delta: replayFollowup, unknown: true},
		{name: "text", output: "[" + replayAnswer + "]", delta: replayFollowup},
		{name: "tool", output: "[" + replayAnswer + "," + replayCall + "]", delta: replayResult},
		{name: "no-terminal-output", delta: replayFollowup},
		{name: "same-lane-reconnect", output: "[" + replayAnswer + "]", delta: replayFollowup, reconnect: true},
		{name: "other-key-reconnect", output: "[" + replayAnswer + "]", delta: replayFollowup, reconnect: true, wrongKey: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var mu sync.Mutex
			var received []json.RawMessage
			var clientEvents []string
			peer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set(openAIWSTurnStateHeader, "peer-state")
				c, err := ws.Accept(w, r, nil)
				if err != nil {
					return
				}
				defer func() { _ = c.CloseNow() }()
				for {
					_, b, err := c.Read(r.Context())
					if err != nil {
						return
					}
					mu.Lock()
					received = append(received, json.RawMessage(b))
					n := len(received)
					mu.Unlock()
					event := `{"type":"response.completed","response":{"id":"resp_next","status":"completed","output":[]}}`
					if n == 1 && !tc.unknown {
						o := ""
						if tc.output != "" {
							o = `,"output":` + tc.output
						}
						event = `{"type":"response.completed","response":{"id":"resp_parent","status":"completed"` + o + "}}"
					} else if gjson.GetBytes(b, "previous_response_id").Exists() && (!tc.reconnect || tc.lost) {
						event = `{"type":"error","error":{"type":"invalid_request_error","code":"previous_response_not_found","message":"parent unavailable"}}`
					}
					if err := c.Write(r.Context(), ws.MessageText, []byte(event)); err != nil {
						return
					}
				}
			}))
			defer peer.Close()
			cfg := newOpenAIWSExecutionScopeTestConfig()
			cfg.JWT.Secret = "local-replay-fixture"
			cfg.Gateway.OpenAIWS.IngressPreviousResponseRecoveryEnabled = true
			pool := newOpenAIWSConnPool(cfg)
			defer pool.Close()
			svc := &OpenAIGatewayService{cfg: cfg, cache: &stubGatewayCache{}, openaiWSResolver: NewOpenAIWSProtocolResolver(cfg), openaiWSPool: pool, toolCorrector: NewCodexToolCorrector()}
			coldPool := newOpenAIWSConnPool(cfg)
			defer coldPool.Close()
			cold := &OpenAIGatewayService{cfg: cfg, cache: svc.cache, openaiWSResolver: NewOpenAIWSProtocolResolver(cfg), openaiWSPool: coldPool, toolCorrector: NewCodexToolCorrector()}
			finished := make(chan struct{}, 2)
			account := &Account{ID: 747, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Concurrency: 1, Credentials: map[string]any{"api_key": "fixture-key", "base_url": peer.URL}, Extra: map[string]any{"responses_websockets_v2_enabled": true}}
			gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				c, err := ws.Accept(w, r, nil)
				if err != nil {
					return
				}
				defer func() { _ = c.CloseNow() }()
				_, first, err := c.Read(r.Context())
				if err != nil {
					return
				}
				gc, _ := gin.CreateTestContext(httptest.NewRecorder())
				gc.Request = r
				gid := int64(5)
				key := int64(21)
				if r.Header.Get("X-Test-Key") == "other" {
					key = 22
				}
				gc.Set("api_key", &APIKey{ID: key, UserID: 8, GroupID: &gid})
				instance := svc
				if r.Header.Get("X-Test-Restart") != "" {
					instance = cold
				}
				defer func() { finished <- struct{}{} }()
				if err := instance.ProxyResponsesWebSocketFromClient(r.Context(), gc, c, account, "fixture-key", first, nil); err != nil {
					_ = c.Close(ws.StatusPolicyViolation, "continuation unavailable")
				}
			}))
			defer gateway.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			dial := func(other bool) *ws.Conn {
				h := http.Header{"Session-Id": []string{"same-session"}}
				if other {
					if tc.restart {
						h.Set("X-Test-Restart", "1")
					}
					switch {
					case tc.wrongKey:
						h.Set("X-Test-Key", "other")
					case tc.wrongToken:
						h.Set(openAIWSTurnStateHeader, "unissued-private-state")
					case tc.wrongLane:
						h.Set("Session-Id", "different-session")
					default:
						h.Set(openAIWSTurnStateHeader, "peer-state")
					}
				}
				c, _, err := ws.Dial(ctx, "ws"+strings.TrimPrefix(gateway.URL, "http"), &ws.DialOptions{HTTPHeader: h})
				require.NoError(t, err)
				return c
			}
			client := dial(false)
			defer func() { _ = client.CloseNow() }()
			frame := func(parent, input string) string {
				p := ""
				if parent != "" {
					p = fmt.Sprintf(`,"previous_response_id":%q`, parent)
				}
				opts := "true"
				if tc.strict {
					opts = "false"
					if parent != "" {
						p += `,"temperature":0.8`
					}
				}
				return `{"type":"response.create","model":"gpt-5.1","store":` + opts + `,"input":[` + input + "]" + p + "}"
			}
			exchange := func(input string) string {
				t.Logf("CLIENT_CREATE %s", input)
				require.NoError(t, client.Write(ctx, ws.MessageText, []byte(input)))
				_, b, err := client.Read(ctx)
				if err != nil {
					clientEvents = append(clientEvents, fmt.Sprintf("close %d", ws.CloseStatus(err)))
					return ""
				}
				clientEvents = append(clientEvents, string(b))
				return gjson.GetBytes(b, "type").String()
			}
			if !tc.unknown {
				require.Equal(t, "response.completed", exchange(frame("", replayQuestion)))
			}
			if tc.reconnect {
				require.NoError(t, client.Close(ws.StatusNormalClosure, "reconnect"))
				select {
				case <-finished:
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				}
				client = dial(true)
			}
			terminal := exchange(frame("resp_parent", tc.delta))
			_ = client.CloseNow()
			mu.Lock()
			defer mu.Unlock()
			t.Logf("PEER_COUNT %d", len(received))
			for i, b := range received {
				t.Logf("PEER_CREATE %d %s", i+1, b)
			}
			for _, v := range clientEvents {
				t.Logf("CLIENT_EVENT %s", v)
			}
			switch {
			case tc.unknown:
				require.Empty(t, received)
				require.NotEqual(t, "response.completed", terminal)
			case tc.wrongKey || tc.wrongToken || tc.wrongLane:
				require.Len(t, received, 1)
				require.NotEqual(t, "response.completed", terminal)
			case tc.reconnect && !tc.lost:
				require.Len(t, received, 2)
				require.Equal(t, "resp_parent", gjson.GetBytes(received[1], "previous_response_id").String())
				require.Equal(t, "response.completed", terminal)
			case tc.output == "" || tc.restart && tc.lost:
				require.Len(t, received, 2)
				require.Equal(t, "error", terminal)
			default:
				want := 3
				if tc.strict {
					want = 2
				}
				require.Len(t, received, want)
				last := received[want-1]
				require.Equal(t, "response.completed", terminal)
				require.False(t, gjson.GetBytes(last, "previous_response_id").Exists())
				expected := "[" + replayQuestion + "," + strings.Trim(tc.output, "[]") + "," + tc.delta + "]"
				require.JSONEq(t, expected, gjson.GetBytes(last, "input").Raw)
			}
		})
	}
}
