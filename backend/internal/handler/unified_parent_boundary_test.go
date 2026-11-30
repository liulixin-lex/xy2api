//go:build unit

package handler

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

type parentBoundaryStore struct {
	sessionAnchorHandlerCache
	snapshots map[sessionAnchorHandlerCacheKey]string
	reads     []string
	expired   bool
}

func (s *parentBoundaryStore) ReadOpenAIHTTPParent(_ context.Context, group int64, id string) (service.OpenAIParentBinding, string, error) {
	s.reads = append(s.reads, id)
	if s.expired {
		return service.OpenAIParentBinding{}, "", service.ErrOpenAIParentExpired
	}
	keys := service.OpenAIParentLegacyKeys(id)
	value := func(k string) int64 { return s.bindings[sessionAnchorHandlerCacheKey{group, k}] }
	return service.OpenAIParentBinding{ID: id, Account: value(keys[0]), User: value(keys[1]), Key: value(keys[2])}, s.snapshots[sessionAnchorHandlerCacheKey{group, id}], nil
}
func (s *parentBoundaryStore) PublishOpenAIHTTPParent(ctx context.Context, group int64, child service.OpenAIParentBinding, data string, previous service.OpenAIParentBinding, previousRaw string) error {
	current, _, err := s.ReadOpenAIHTTPParent(ctx, group, child.ID)
	if err != nil || current != child {
		return service.ErrOpenAIParentConflict
	}
	if previous.ID != "" {
		live, raw, err := s.ReadOpenAIHTTPParent(ctx, group, previous.ID)
		if err != nil || live != previous || raw != previousRaw {
			return service.ErrOpenAIParentConflict
		}
	}
	s.snapshots[sessionAnchorHandlerCacheKey{group, child.ID}] = data
	return nil
}

type parentBoundaryUpstream struct {
	service.HTTPUpstream
	bodies             [][]byte
	reply, contentType string
}

func (u *parentBoundaryUpstream) Do(r *http.Request, _ string, _ int64, _ int) (*http.Response, error) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, err
	}
	u.bodies = append(u.bodies, body)
	return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {u.contentType}}, Body: io.NopCloser(strings.NewReader(u.reply)), Request: r}, nil
}

type parentBoundaryQueue struct {
	profitCountingConcurrencyCache
	admitted bool
	onWait   func()
}

func (q *parentBoundaryQueue) AcquireAccountSlot(context.Context, int64, int, string) (bool, error) {
	return q.admitted, nil
}
func (q *parentBoundaryQueue) IncrementAccountWaitCount(context.Context, int64, int) (bool, error) {
	q.onWait()
	q.admitted = true
	return true, nil
}

const parentBoundaryReply = `{"id":"resp_child","object":"response","model":"gpt-5.1","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"ok"}]}],"usage":{"input_tokens":1,"output_tokens":1}}`

func newParentBoundaryHandler(t *testing.T, passthrough bool, queue *parentBoundaryQueue) (*OpenAIGatewayHandler, *parentBoundaryStore, *parentBoundaryUpstream) {
	t.Helper()
	cfg := &config.Config{RunMode: config.RunModeSimple}
	a := service.Account{ID: 1, Name: "native", Platform: service.PlatformOpenAI, Type: service.AccountTypeAPIKey, Status: service.StatusActive, Schedulable: true, Concurrency: 1, Credentials: map[string]any{"api_key": "fixture", "base_url": "https://compat.example"}, Extra: map[string]any{"openai_passthrough": passthrough}}
	repo := &openAIImagesFailoverAccountRepo{accounts: []service.Account{a}}
	s := &parentBoundaryStore{sessionAnchorHandlerCache: sessionAnchorHandlerCache{bindings: make(map[sessionAnchorHandlerCacheKey]int64)}, snapshots: make(map[sessionAnchorHandlerCacheKey]string)}
	up := &parentBoundaryUpstream{reply: parentBoundaryReply, contentType: "application/json"}
	rl := service.NewRateLimitService(repo, nil, cfg, nil, nil)
	rl.SetResilienceService(service.NewResilienceService(nil, nil))
	var slots *service.ConcurrencyService
	if queue != nil {
		slots = service.NewConcurrencyService(queue)
	}
	gw := service.NewOpenAIGatewayService(repo, nil, nil, nil, nil, nil, s, cfg, nil, slots, nil, rl, nil, up, nil, nil, nil, nil, nil, nil, nil, nil)
	billing := service.NewBillingCacheService(nil, nil, nil, nil, nil, nil, cfg, nil)
	t.Cleanup(billing.Stop)
	if slots == nil {
		slots = service.NewConcurrencyService(nil)
	}
	return NewOpenAIGatewayHandler(gw, slots, billing, service.NewAPIKeyService(nil, nil, nil, nil, nil, nil, cfg), nil, nil, nil, nil, cfg), s, up
}
func parentBoundaryRequest(h *OpenAIGatewayHandler, path, body string, user, group, key int64, wrap func(*gin.Context)) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set(string(middleware.ContextKeyAPIKey), &service.APIKey{ID: key, UserID: user, GroupID: &group, Group: &service.Group{ID: group, Platform: service.PlatformOpenAI}, User: &service.User{ID: user}})
	c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: user})
	if wrap != nil {
		wrap(c)
	}
	if path == "/v1/chat/completions" {
		h.ChatCompletions(c)
	} else {
		h.Responses(c)
	}
	return rec
}
func TestUnifiedParentHTTPBoundary(t *testing.T) {
	withHandlerResilience(t, nil)
	for _, path := range []string{"/v1/responses", "/v1/chat/completions"} {
		for _, tc := range []struct {
			name, controls               string
			user, group, key, storedUser int64
			send                         bool
		}{
			{"rotated", `"previous_response_id":"resp_stale","PREVIOUS_RESPONSE_ID":"resp_owned"`, 7, 4, 12, 7, true},
			{"foreign_last", `"PREVIOUS_RESPONSE_ID":"resp_owned","previous_response_id":"resp_stale"`, 7, 4, 12, 7, false},
			{"foreign_user", `"Previous_Response_Id":"resp_owned"`, 8, 4, 10, 7, false},
			{"foreign_group", `"Previous_Response_Id":"resp_owned"`, 7, 5, 10, 7, false},
			{"key_only_original", `"Previous_Response_Id":"resp_owned"`, 7, 4, 10, 0, true},
			{"key_only_rotated", `"Previous_Response_Id":"resp_owned"`, 7, 4, 12, 0, false},
		} {
			t.Run(path+"/"+tc.name, func(t *testing.T) {
				h, s, up := newParentBoundaryHandler(t, false, nil)
				if path == "/v1/chat/completions" {
					up.contentType = "text/event-stream"
					up.reply = parentBoundaryCompletedSSE()
				}
				keys := service.OpenAIParentLegacyKeys("resp_owned")
				s.bindings[sessionAnchorHandlerCacheKey{4, keys[1]}] = tc.storedUser
				s.bindings[sessionAnchorHandlerCacheKey{4, keys[2]}] = 10
				rec := parentBoundaryRequest(h, path, `{"model":"gpt-5.1","input":"hello",`+tc.controls+`}`, tc.user, tc.group, tc.key, nil)
				t.Logf("status=%d sends=%d reads=%v", rec.Code, len(up.bodies), s.reads)
				if !tc.send {
					require.Equal(t, 400, rec.Code, rec.Body.String())
					require.Empty(t, up.bodies)
					return
				}
				require.Equal(t, 200, rec.Code, rec.Body.String())
				require.Len(t, up.bodies, 1)
				fields := 0
				gjson.ParseBytes(up.bodies[0]).ForEach(func(k, v gjson.Result) bool {
					if strings.EqualFold(k.Str, "previous_response_id") {
						fields++
						require.Equal(t, "previous_response_id", k.Str)
						require.Equal(t, "resp_owned", v.Str)
					}
					return true
				})
				require.Equal(t, 1, fields)
				require.GreaterOrEqual(t, len(s.reads), 2)
				require.Equal(t, []string{"resp_owned", "resp_owned"}, s.reads[:2])
			})
		}
	}
}
func TestUnifiedParentAfterQueue(t *testing.T) {
	withHandlerResilience(t, nil)
	for _, name := range []string{"expired", "owner_changed", "key_rebound", "account_removed", "unchanged"} {
		t.Run(name, func(t *testing.T) {
			q := &parentBoundaryQueue{}
			h, s, up := newParentBoundaryHandler(t, false, q)
			keys := service.OpenAIParentLegacyKeys("resp_owned")
			set := func(i int, v int64) { s.bindings[sessionAnchorHandlerCacheKey{4, keys[i]}] = v }
			set(0, 1)
			set(1, 7)
			set(2, 10)
			q.onWait = func() {
				switch name {
				case "expired":
					s.expired = true
				case "owner_changed":
					set(1, 8)
				case "key_rebound":
					set(2, 99)
				case "account_removed":
					set(0, 0)
				}
			}
			rec := parentBoundaryRequest(h, "/v1/responses", `{"model":"gpt-5.1","input":"hello","previous_response_id":"resp_owned"}`, 7, 4, 12, nil)
			t.Logf("queued=%t status=%d sends=%d", q.admitted, rec.Code, len(up.bodies))
			require.True(t, q.admitted)
			if name == "unchanged" {
				require.Equal(t, 200, rec.Code, rec.Body.String())
				require.Len(t, up.bodies, 1)
			} else {
				require.Empty(t, up.bodies)
				if name == "expired" {
					require.Equal(t, 410, rec.Code, rec.Body.String())
				} else {
					require.Equal(t, 400, rec.Code, rec.Body.String())
				}
			}
		})
	}
}

func parentBoundaryCompletedSSE() string {
	return `data: {"type":"response.completed","response":` + parentBoundaryReply + "}\n\n"
}
func TestUnifiedParentTerminalWire(t *testing.T) {
	withHandlerResilience(t, nil)
	for _, p := range []bool{false, true} {
		for _, mode := range []string{"json", "stream", "aggregate"} {
			t.Run(fmt.Sprintf("passthrough_%t/%s", p, mode), func(t *testing.T) {
				h, s, up := newParentBoundaryHandler(t, p, nil)
				body := `{"model":"gpt-5.1","input":"hello","tools":[{"type":"namespace","name":"suite","tools":[{"type":"function","name":"run","parameters":{"type":"object"}}]}]}`
				if mode != "json" {
					up.contentType = "text/event-stream"
					up.reply = parentBoundaryCompletedSSE()
				}
				if mode == "stream" {
					body = strings.TrimSuffix(body, "}") + `,"stream":true}`
				}
				rec := parentBoundaryRequest(h, "/v1/responses", body, 7, 4, 12, nil)
				require.Equal(t, 200, rec.Code, rec.Body.String())
				require.Len(t, up.bodies, 1)
				snapshot := s.snapshots[sessionAnchorHandlerCacheKey{4, "resp_child"}]
				t.Logf("sends=%d parent_v1=%t namespace=%t legacy_writes=%d", len(up.bodies), snapshot != "", gjson.Get(snapshot, "Turn.NativeNamespace").Bool(), len(s.writes))
				parent, err := h.gatewayService.ResolveOpenAIHTTPParent(t.Context(), service.OpenAIHTTPParentOwner{Group: 4, User: 7, Key: 13}, "resp_child")
				require.NoError(t, err)
				require.EqualValues(t, 1, parent.AccountID())
				require.Empty(t, parent.CatalogRef())
				// Probe the existing build-tag gate independently of terminal wiring.
				witnessErr := h.gatewayService.CommitOpenAIHTTPParent(t.Context(), service.OpenAIHTTPParentOwner{Group: 4, User: 7, Key: 12}, "resp_unused", service.OpenAIHTTPParentRoute{Account: 1, Product: "openai:apikey", MappedModel: "m", Generation: "v1", Transport: service.OpenAIUpstreamTransportHTTPSSE}, service.OpenAIParentTurn{Status: "completed"}, nil)
				enabled := errors.Is(witnessErr, service.ErrOpenAIParentConflict)
				if !enabled {
					require.ErrorIs(t, witnessErr, service.ErrOpenAIParentUnsupported)
				}
				require.Equal(t, enabled, snapshot != "")
				if snapshot != "" {
					require.Equal(t, "gpt-5.1", gjson.Get(snapshot, "Route.MappedModel").Str)
					require.True(t, gjson.Get(snapshot, "Turn.NativeNamespace").Bool())
					require.Empty(t, gjson.Get(snapshot, "Turn.TextHistorySHA256").Str)
				}
			})
		}
	}
}

// Cancel on the first attempted downstream write, after the upstream has
// returned its completed response. No payload reaches the recorder.
type parentBoundaryDisconnected struct {
	gin.ResponseWriter
	cancel context.CancelFunc
	writes int
}

func (w *parentBoundaryDisconnected) Write([]byte) (int, error) {
	w.writes++
	w.cancel()
	return 0, context.Canceled
}
func (w *parentBoundaryDisconnected) WriteString(string) (int, error) {
	w.writes++
	w.cancel()
	return 0, context.Canceled
}
func TestUnifiedParentTerminalRejected(t *testing.T) {
	withHandlerResilience(t, nil)
	for _, p := range []bool{false, true} {
		for _, tc := range []struct {
			name, status string
			stream       bool
		}{{"failed", "failed", false}, {"incomplete", "incomplete", false}, {"cancelled", "cancelled", false}, {"http_200_without_terminal", "in_progress", false}, {"bare_done", "", true}, {"zero_write_cancel", "completed", false}, {"zero_write_cancel_sse", "completed", true}} {
			t.Run(fmt.Sprintf("passthrough_%t/%s", p, tc.name), func(t *testing.T) {
				h, store, up := newParentBoundaryHandler(t, p, nil)
				up.reply = strings.Replace(parentBoundaryReply, "completed", tc.status, 1)
				body := `{"model":"gpt-5.1","input":"hello"}`
				if tc.stream {
					body = strings.TrimSuffix(body, "}") + `,"stream":true}`
					up.contentType = "text/event-stream"
					up.reply = parentBoundaryCompletedSSE()
					if tc.name == "bare_done" {
						up.reply = "data: [DONE]\n\n"
					}
				}
				var rejectedWrite *parentBoundaryDisconnected
				var cancel context.CancelFunc
				rec := parentBoundaryRequest(h, "/v1/responses", body, 7, 4, 12, func(c *gin.Context) {
					if strings.HasPrefix(tc.name, "zero_write_cancel") {
						var ctx context.Context
						ctx, cancel = context.WithCancel(c.Request.Context())
						c.Request = c.Request.WithContext(ctx)
						rejectedWrite = &parentBoundaryDisconnected{ResponseWriter: c.Writer, cancel: cancel}
						c.Writer = rejectedWrite
					}
				})
				if cancel != nil {
					cancel()
					require.Positive(t, rejectedWrite.writes)
					require.Zero(t, rec.Body.Len())
				}
				require.NotEmpty(t, up.bodies)
				require.Empty(t, store.snapshots)
				t.Logf("upstream_http=200 sends=%d delivered_bytes=%d snapshots=%d", len(up.bodies), rec.Body.Len(), len(store.snapshots))
			})
		}
	}
}
