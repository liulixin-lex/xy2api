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
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/model"
	"github.com/liulixin-lex/xy2api/internal/repository"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	middleware2 "github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"go.uber.org/zap"
)

const (
	relayBlockGroupID = int64(3131)
	relayBlockPing    = ": ping\n\n"
	relayBlockText    = "该分组已拦截高风险请求，请调整输入后重试"
	// The shape seen in production: the policy code sits in the message and
	// error.code carries the relay's own value.
	relayBlockBody = `{"error":{"message":"` + relayBlockText + ` (code: content_policy_violation) (request id: 20261214)","type":"new_api_error","code":"group_risk_block"}}`
	relayBlockOK   = `{"id":"resp_ok","object":"response","model":"gpt-4.1","status":"completed","output":[{"type":"message","id":"msg_1","role":"assistant","status":"completed","content":[{"type":"output_text","text":"served"}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}`
)

var relayBlockRoutes = []string{EndpointResponses, EndpointChatCompletions, EndpointMessages}

// relayBlockUpstream answers each account with its fixed refusal, or success.
type relayBlockUpstream struct {
	service.HTTPUpstream
	refusals map[int64]string
	// refusalStatus is the status of every refusal, 400 by default.
	refusalStatus int
	refusalByID   map[int64]int
	// failures are plain relay failures by status.
	failures map[int64]int
	accounts []int64
	wires    []string
	repo     *relayBlockRepo
	// beforeAnswer runs while an attempt waits for its upstream.
	beforeAnswer func()
}

func (u *relayBlockUpstream) Do(req *http.Request, _ string, accountID int64, _ int) (*http.Response, error) {
	u.accounts = append(u.accounts, accountID)
	if u.beforeAnswer != nil {
		u.beforeAnswer()
	}
	wire, err := io.ReadAll(req.Body)
	if err != nil {
		return nil, err
	}
	u.wires = append(u.wires, string(wire))
	status, contentType, body := http.StatusOK, "application/json", relayBlockOK
	if refusal, ok := u.refusals[accountID]; ok {
		status, body = http.StatusBadRequest, refusal
		if u.refusalStatus != 0 {
			status = u.refusalStatus
		}
		if one := u.refusalByID[accountID]; one != 0 {
			status = one
		}
	} else if failure, ok := u.failures[accountID]; ok {
		status, body = failure, `{"error":{"message":"relay is down","type":"upstream_error"}}`
	} else if gjson.GetBytes(wire, "stream").Bool() {
		contentType, body = "text/event-stream", strings.ReplaceAll(conversionSuccessStream, "retry-success", "served")
	}
	return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {contentType}}, Body: io.NopCloser(strings.NewReader(body))}, nil
}

type relayBlockOptions struct {
	failures      map[int64]int
	refusalStatus int
	refusalByID   map[int64]int
	configure     func([]service.Account)
	heartbeat     bool
	rule          *model.ErrorPassthroughRule
	// body replaces the default request.
	body string
}

// runRelayBlock sends one request through the real failover loop. hosts[i] is
// the upstream site of account i+1; lower IDs are preferred.
func runRelayBlock(t *testing.T, route string, hosts []string, refusals map[int64]string, options ...relayBlockOptions) (*relayBlockUpstream, *httptest.ResponseRecorder, context.Context) {
	t.Helper()
	accounts := make([]service.Account, len(hosts))
	for i, host := range hosts {
		a := service.Account{ID: int64(i + 1), Name: fmt.Sprintf("relay-%d", i+1), Platform: service.PlatformOpenAI,
			Status: service.StatusActive, Schedulable: true, Priority: i}
		conversionAPIKey(&a)
		a.Credentials["base_url"] = "https://" + host
		accounts[i] = a
	}
	var opt relayBlockOptions
	if len(options) > 0 {
		opt = options[0]
	}
	if opt.configure != nil {
		opt.configure(accounts)
	}
	repo := &relayBlockRepo{openAIImagesFailoverAccountRepo: openAIImagesFailoverAccountRepo{accounts: accounts}}
	up := &relayBlockUpstream{refusals: refusals, refusalStatus: opt.refusalStatus, refusalByID: opt.refusalByID, failures: opt.failures, repo: repo}
	h := conversionHandlerForAccounts(t, up, repo, &config.Config{RunMode: config.RunModeSimple}, nil, nil)
	if opt.rule != nil {
		h.errorPassthroughService = service.NewErrorPassthroughService(&passthroughRuleRepo{rules: []*model.ErrorPassthroughRule{opt.rule}}, nil)
	}
	previous := service.Resilience()
	runtime := service.ProvideResilienceService(nil, nil, nil, nil, repo, nil, nil, &service.GatewayService{}, h.gatewayService)
	runtime.Stop()
	t.Cleanup(func() { service.SetResilienceInstance(previous) })
	ctx := budgetCtx(t, resilience.KindText, relayBlockGroupID)
	c, rec := newOpenAIResponsesFailoverTestContext(t, ctx)
	body := fmt.Sprintf(`{"model":"gpt-4.1","stream":%t,"input":"hello"}`, opt.heartbeat)
	if route != EndpointResponses {
		body = fmt.Sprintf(`{"model":"gpt-4.1","stream":%t,"max_tokens":64,"messages":[{"role":"user","content":"hello"}]}`, opt.heartbeat)
	}
	if opt.body != "" {
		body = opt.body
	}
	c.Request.URL.Path = route
	c.Request.Body = io.NopCloser(strings.NewReader(body))
	c.Request.ContentLength = int64(len(body))
	if opt.heartbeat {
		service.InstallDeliveryTracking(c, time.Now())
		up.beforeAnswer = func() {
			c.Header("Content-Type", "text/event-stream")
			n, err := c.Writer.WriteString(relayBlockPing)
			require.NoError(t, err)
			sent := c.GetInt("openai_stream_keepalive_bytes")
			c.Set("openai_stream_keepalive_bytes", sent+n)
			require.True(t, service.NoteDeliveryHeartbeat(c, n))
			c.Writer.Flush()
		}
	}
	switch route {
	case EndpointChatCompletions:
		h.ChatCompletions(c)
	case EndpointMessages:
		key, ok := middleware2.GetAPIKeyFromContext(c)
		require.True(t, ok)
		key.Group.AllowMessagesDispatch = true
		h.Messages(c)
	default:
		h.Responses(c)
	}
	return up, rec, ctx
}

type relayBlockRepo struct {
	openAIImagesFailoverAccountRepo
	pauses []string
	// losesMarks stands for a failing write: no account is remembered as unable
	// to serve a request.
	losesMarks bool
}

func (r *relayBlockRepo) UpdateExtra(ctx context.Context, id int64, updates map[string]any) error {
	if r.losesMarks {
		return errors.New("write failed")
	}
	return r.openAIImagesFailoverAccountRepo.UpdateExtra(ctx, id, updates)
}

func (r *relayBlockRepo) ListByGroup(context.Context, int64) ([]service.Account, error) {
	return append([]service.Account(nil), r.accounts...), nil
}

func (r *relayBlockRepo) SetModelRateLimit(_ context.Context, id int64, model string, _ time.Time, _ ...string) error {
	r.pauses = append(r.pauses, fmt.Sprintf("%d %s", id, model))
	return nil
}

// SetTempUnschedulable and the methods below keep the account state that later
// turns select by.
func (r *relayBlockRepo) SetTempUnschedulable(_ context.Context, id int64, until time.Time, reason string) error {
	a := &r.accounts[id-1]
	a.TempUnschedulableUntil, a.TempUnschedulableReason = &until, reason
	return nil
}

func (r *relayBlockRepo) SetTempUnschedulableTiered(ctx context.Context, id int64, until time.Time, reason string, _, _ bool, _ []string) (bool, error) {
	return true, r.SetTempUnschedulable(ctx, id, until, reason)
}

func (r *relayBlockRepo) ClearTempUnschedulableIf(_ context.Context, id int64, reason string, until time.Time) (bool, error) {
	a := &r.accounts[id-1]
	if a.TempUnschedulableUntil == nil || !a.TempUnschedulableUntil.Equal(until) || a.TempUnschedulableReason != reason {
		return false, nil
	}
	a.TempUnschedulableUntil, a.TempUnschedulableReason = nil, ""
	return true, nil
}

func (r *relayBlockRepo) SetError(_ context.Context, id int64, message string) error {
	a := &r.accounts[id-1]
	a.Status, a.Schedulable, a.ErrorMessage = service.StatusError, false, message
	return nil
}

func relayBlockOn(s *resilience.Settings) {
	s.Failure.RelayGroupBlock = resilience.RelayGroupBlockSettings{Mode: resilience.RelayGroupBlockGroups, Groups: []int64{relayBlockGroupID}}
}

func TestRelayGroupBlockSwitchesUpstreamSite(t *testing.T) {
	hosts := []string{"a.example", "a.example", "b.example", "c.example", "d.example"}
	for _, route := range relayBlockRoutes {
		for _, tc := range []struct {
			name     string
			settings func(*resilience.Settings)
			hosts    []string
			refusals map[int64]string
			want     []int64
			served   bool
		}{
			{"off by default", nil, hosts, map[int64]string{1: relayBlockBody}, []int64{1}, false},
			{"other group", func(s *resilience.Settings) {
				s.Failure.RelayGroupBlock = resilience.RelayGroupBlockSettings{Mode: resilience.RelayGroupBlockGroups, Groups: []int64{1}}
			}, hosts, map[int64]string{1: relayBlockBody}, []int64{1}, false},
			{"leaves the site", relayBlockOn, hosts, map[int64]string{1: relayBlockBody}, []int64{1, 3}, true},
			{"all groups", func(s *resilience.Settings) { s.Failure.RelayGroupBlock.Mode = resilience.RelayGroupBlockAll },
				hosts, map[int64]string{1: relayBlockBody}, []int64{1, 3}, true},
			{"second site filters too", relayBlockOn, hosts, map[int64]string{1: relayBlockBody, 3: relayBlockBody}, []int64{1, 3, 4}, true},
			{"at most two switches", relayBlockOn, hosts, map[int64]string{1: relayBlockBody, 3: relayBlockBody, 4: relayBlockBody}, []int64{1, 3, 4}, false},
			{"no other site", relayBlockOn, hosts[:2], map[int64]string{1: relayBlockBody}, []int64{1}, false},
			{"budget off stays bounded", func(s *resilience.Settings) { relayBlockOn(s); s.Budget.Enabled = false },
				hosts, map[int64]string{1: relayBlockBody, 3: relayBlockBody, 4: relayBlockBody}, []int64{1, 3, 4}, false},
		} {
			t.Run(route+"/"+tc.name, func(t *testing.T) {
				withHandlerResilience(t, tc.settings)
				up, rec, ctx := runRelayBlock(t, route, tc.hosts, tc.refusals)
				require.Equal(t, tc.want, up.accounts, rec.Body.String())
				if tc.served {
					require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
					require.Contains(t, rec.Body.String(), "served")
					require.NotContains(t, rec.Body.String(), relayBlockText)
					return
				}
				require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
				require.Contains(t, gjson.Get(rec.Body.String(), "error.message").String(), relayBlockText, "the client still reads why")
				require.Empty(t, rec.Header().Get("Retry-After"))
				if outcome := resilience.StateFrom(ctx).RecoveryOutcome(); outcome != nil && tc.settings != nil {
					require.Contains(t, []string{"terminal_rejection", "selection_exhausted"}, *outcome)
				}
			})
		}
	}
}

func TestProviderRefusalNeverSwitchesWithRelayGroupBlockOn(t *testing.T) {
	withHandlerResilience(t, func(s *resilience.Settings) { s.Failure.RelayGroupBlock.Mode = resilience.RelayGroupBlockAll })
	for name, body := range map[string]string{
		"cyber policy":                 `{"error":{"code":"cyber_policy","type":"invalid_request_error","message":"This content was flagged"}}`,
		"cyber policy in relay words":  `{"error":{"code":"cyber_policy","type":"invalid_request_error","message":"` + relayBlockText + `"}}`,
		"invalid prompt":               `{"error":{"code":"invalid_prompt","type":"invalid_request_error","message":"Invalid prompt: your prompt was flagged"}}`,
		"cyber policy in relay text":   `{"error":{"code":"group_risk_block","type":"new_api_error","message":"` + relayBlockText + ` (code: cyber_policy) (request id: 1)"}}`,
		"content policy":               `{"error":{"code":"content_policy_violation","type":"invalid_request_error","message":"Your request was rejected by the safety system"}}`,
		"provider text quoting a user": `{"error":{"code":"content_policy_violation","type":"invalid_request_error","message":"Rejected input: ` + relayBlockText + `"}}`,
	} {
		for _, route := range relayBlockRoutes {
			t.Run(route+"/"+name, func(t *testing.T) {
				up, rec, _ := runRelayBlock(t, route, []string{"a.example", "b.example"}, map[int64]string{1: body})
				require.Equal(t, []int64{1}, up.accounts, rec.Body.String())
				require.GreaterOrEqual(t, rec.Code, http.StatusBadRequest)
			})
		}
	}
}

// Production: 18 of 43 blocks arrived after heartbeats had committed HTTP 200.
func TestRelayGroupBlockSwitchesAfterHeartbeats(t *testing.T) {
	hosts := []string{"a.example", "b.example", "c.example", "d.example"}
	blocked := map[int64]string{1: relayBlockBody, 2: relayBlockBody, 3: relayBlockBody}
	for _, route := range relayBlockRoutes {
		t.Run(route, func(t *testing.T) {
			withHandlerResilience(t, relayBlockOn)
			up, rec, _ := runRelayBlock(t, route, hosts, map[int64]string{1: relayBlockBody}, relayBlockOptions{heartbeat: true})
			require.Equal(t, []int64{1, 2}, up.accounts, rec.Body.String())
			require.Contains(t, rec.Body.String(), "served")
			require.NotContains(t, rec.Body.String(), relayBlockText)

			up, rec, _ = runRelayBlock(t, route, hosts, blocked, relayBlockOptions{heartbeat: true})
			require.Equal(t, []int64{1, 2, 3}, up.accounts, rec.Body.String())
			require.Equal(t, http.StatusOK, rec.Code, "already committed by the heartbeat")
			require.Equal(t, 1, strings.Count(rec.Body.String(), relayBlockText), "one in-stream refusal: %s", rec.Body.String())
		})
	}
}

// A switch ends in success or in the answer the client had without it. A 5xx
// or 429 from the next site would have clients resend the refused content.
func TestRelayGroupBlockAnswersWhenNextSitesFail(t *testing.T) {
	hosts := []string{"a.example", "b.example", "c.example", "d.example", "e.example"}
	for _, route := range relayBlockRoutes {
		for name, tc := range map[string]struct {
			hosts    []string
			failures map[int64]int
			want     []int64
		}{
			"only other site is down":    {hosts[:2], map[int64]int{2: http.StatusBadGateway}, []int64{1, 2}},
			"only other site is limited": {hosts[:2], map[int64]int{2: http.StatusTooManyRequests}, []int64{1, 2}},
			"at most two more sites": {hosts, map[int64]int{2: http.StatusBadGateway, 3: http.StatusBadGateway, 4: http.StatusBadGateway},
				[]int64{1, 2, 3}},
		} {
			for _, heartbeat := range []bool{false, true} {
				t.Run(fmt.Sprintf("%s/%s/heartbeat=%t", route, name, heartbeat), func(t *testing.T) {
					withHandlerResilience(t, relayBlockOn)
					up, rec, ctx := runRelayBlock(t, route, tc.hosts, map[int64]string{1: relayBlockBody}, relayBlockOptions{failures: tc.failures, heartbeat: heartbeat})
					require.Equal(t, tc.want, up.accounts, rec.Body.String())
					require.Equal(t, 1, strings.Count(rec.Body.String(), relayBlockText), rec.Body.String())
					require.NotContains(t, rec.Body.String(), "temporarily unavailable")
					require.Empty(t, rec.Header().Get("Retry-After"))
					if !heartbeat {
						require.Equal(t, http.StatusBadRequest, rec.Code)
					}
					require.Equal(t, "terminal_rejection", *resilience.StateFrom(ctx).RecoveryOutcome())
				})
			}
		}
		t.Run(route+"/failure before the block", func(t *testing.T) {
			withHandlerResilience(t, relayBlockOn)
			up, rec, _ := runRelayBlock(t, route, hosts, map[int64]string{2: relayBlockBody}, relayBlockOptions{failures: map[int64]int{1: http.StatusBadGateway}})
			require.Equal(t, []int64{1, 2, 3}, up.accounts, rec.Body.String())
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		})
	}
}

// An administrator's rule for this refusal gives the same answer either way.
func TestRelayGroupBlockKeepsPassthroughRule(t *testing.T) {
	code, message := http.StatusUnprocessableEntity, "custom refusal"
	for _, route := range relayBlockRoutes {
		t.Run(route, func(t *testing.T) {
			var answers []string
			for _, settings := range []func(*resilience.Settings){nil, relayBlockOn} {
				withHandlerResilience(t, settings)
				up, rec, _ := runRelayBlock(t, route, []string{"a.example"}, map[int64]string{1: relayBlockBody}, relayBlockOptions{rule: &model.ErrorPassthroughRule{
					ID: 1, Name: "relay block", Enabled: true, Keywords: []string{"该分组已拦截"}, MatchMode: model.MatchModeAny,
					Platforms: []string{service.PlatformOpenAI}, ResponseCode: &code, CustomMessage: &message,
				}})
				require.Equal(t, []int64{1}, up.accounts)
				require.Equal(t, code, rec.Code, rec.Body.String())
				answers = append(answers, gjson.Get(rec.Body.String(), "error.message").String())
			}
			require.Equal(t, []string{message, message}, answers)
		})
	}
}

// The Chat conversion replay has its own allowance and must not add a third
// upstream, nor answer with its own protocol error.
func TestRelayGroupBlockStopsChatConversionReplay(t *testing.T) {
	withHandlerResilience(t, relayBlockOn)
	up := &conversionRetryUpstream{
		responses: []string{relayBlockBody, conversionConflictStream(false), conversionSuccessStream},
		statuses:  []int{http.StatusBadRequest, http.StatusOK, http.StatusOK},
	}
	h := newConversionRetryHandler(t, up, func(accounts []service.Account) {
		for i := range accounts {
			conversionAPIKey(&accounts[i])
			accounts[i].Credentials["base_url"] = fmt.Sprintf("https://relay-%d.example", i)
		}
	})
	ctx := budgetCtx(t, resilience.KindText, relayBlockGroupID)
	c, rec := newOpenAIResponsesFailoverTestContext(t, ctx)
	body := `{"model":"gpt-4.1","stream":false,"messages":[{"role":"user","content":"hello"}]}`
	c.Request.URL.Path = EndpointChatCompletions
	c.Request.Body = io.NopCloser(strings.NewReader(body))
	c.Request.ContentLength = int64(len(body))
	h.ChatCompletions(c)
	require.Len(t, up.accounts, 2, rec.Body.String())
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	require.Contains(t, rec.Body.String(), relayBlockText)
}

// Local limits in front of the next upstream answer with the refusal too: a
// retryable 429 or 503 would have clients resend the refused content.
func TestRelayGroupBlockAnswersLocalLimits(t *testing.T) {
	for _, route := range relayBlockRoutes {
		for name, end := range map[string]func(*OpenAIGatewayHandler, *gin.Context){
			"slot": func(h *OpenAIGatewayHandler, c *gin.Context) {
				started := false
				_, result := h.acquireResponsesAccountSlot(c, nil, "", nil, false, &started, zap.NewNop())
				require.Equal(t, openAISlotAcquireFailed, result)
			},
			"profit veto": func(h *OpenAIGatewayHandler, c *gin.Context) {
				h.handleOpenAIProfitVetoExhausted(c, false, zap.NewNop(), 1)
			},
			"selection": func(h *OpenAIGatewayHandler, c *gin.Context) {
				h.handleOpenAISelectionError(c, noAccountErrorClassification{Status: http.StatusServiceUnavailable, ErrType: "api_error", Message: "none"}, false)
			},
			"unusable answer": func(h *OpenAIGatewayHandler, c *gin.Context) { require.True(t, h.ensureForwardErrorResponse(c, false)) },
		} {
			for kind, refusal := range map[string]*service.UpstreamFailoverError{
				"none":        nil,
				"group block": {StatusCode: http.StatusBadRequest, ResponseBody: []byte(relayBlockBody), Reason: service.OpenAIRelayGroupBlockReason},
				"unexplained": {StatusCode: http.StatusBadRequest, ResponseBody: []byte(unexplained400), Reason: service.OpenAIUnexplainedRejectionReason},
				"effort":      {StatusCode: http.StatusBadRequest, ResponseBody: []byte(persistentRefused), Reason: service.OpenAIPersistentEffortRefusedReason},
			} {
				t.Run(route+"/"+name+"/"+kind, func(t *testing.T) {
					withHandlerResilience(t, relayBlockOn)
					ctx := budgetCtx(t, resilience.KindText, relayBlockGroupID)
					c, rec := newOpenAIResponsesFailoverTestContext(t, ctx)
					c.Request.URL.Path = route
					if refusal != nil {
						resilience.StateFrom(ctx).NoteRelayRefusal(refusal, false)
					}
					end(&OpenAIGatewayHandler{}, c)
					if refusal != nil {
						require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
						require.Contains(t, gjson.Get(rec.Body.String(), "error.message").String(), service.ExtractUpstreamErrorMessage(refusal.ResponseBody))
						require.Empty(t, rec.Header().Get("Retry-After"))
					} else {
						require.GreaterOrEqual(t, rec.Code, http.StatusInternalServerError)
					}
				})
			}
		}
	}
}

// The session store decides which account later turns reach, so this runs on
// the real one.
func TestRelayGroupBlockSessionOverTurns(t *testing.T) {
	withHandlerResilience(t, relayBlockOn)
	runRelayBlockTurns(t, relayBlockBody, nil, nil, []relayBlockTurn{
		{"hello", "", http.StatusOK, []int64{1}},
		// A chain cannot leave its account. The block must not lock it out.
		{"RISKY1", "resp_1_1", http.StatusBadRequest, []int64{1}},
		{"adjusted", "resp_1_1", http.StatusOK, []int64{1}},
		// Full history may move, and later turns stay where it was served.
		{"RISKY1", "", http.StatusOK, []int64{1, 2}},
		{"RISKY1 again", "", http.StatusOK, []int64{2}},
		{"hello again", "", http.StatusOK, []int64{2}},
		// An older response still reaches the account that holds it.
		{"branch", "resp_1_1", http.StatusOK, []int64{1}},
	})
}

// relayBlockTurn is one request. An input that starts with "[" is sent as is,
// one that starts with "{" is the whole body.
type relayBlockTurn struct {
	input, parent string
	status        int
	accounts      []int64
}

// runRelayBlockTurns sends the turns of one conversation to accounts on hosts,
// two sites by default, with real session bindings. Account N answers input
// with RISKY<N> in it with refusal, input with DOWN<N> in it with a 502, and is
// switched off after it served input with STOP<N> in it. A refusal that starts
// with "event:" is sent as a stream that the upstream had accepted.
func runRelayBlockTurns(t *testing.T, refusal string, hosts []string, configure func([]service.Account), turns []relayBlockTurn) *relayBlockTurnsUpstream {
	t.Helper()
	return runRelayBlockTurnsOn(t, &relayBlockRepo{}, refusal, hosts, configure, turns)
}

func runRelayBlockTurnsOn(t *testing.T, repo *relayBlockRepo, refusal string, hosts []string, configure func([]service.Account), turns []relayBlockTurn) *relayBlockTurnsUpstream {
	t.Helper()
	if hosts == nil {
		hosts = []string{"a.example", "b.example"}
	}
	rdb := redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
	t.Cleanup(func() { _ = rdb.Close() })
	accounts := make([]service.Account, len(hosts))
	for i, host := range hosts {
		accounts[i] = service.Account{ID: int64(i + 1), Name: fmt.Sprintf("relay-%d", i+1), Platform: service.PlatformOpenAI,
			Status: service.StatusActive, Schedulable: true, Priority: i, GroupIDs: []int64{relayBlockGroupID}}
		conversionAPIKey(&accounts[i])
		accounts[i].Credentials["base_url"] = "https://" + host
	}
	if configure != nil {
		configure(accounts)
	}
	repo.accounts = accounts
	up := &relayBlockTurnsUpstream{refusal: refusal, repo: repo}
	cfg := &config.Config{RunMode: config.RunModeSimple}
	cfg.Gateway.MaxBodySize = 1 << 20
	limiter := service.NewRateLimitService(repo, nil, cfg, nil, nil)
	gateway := service.NewOpenAIGatewayService(repo, &conversionRetryRequestStore{}, nil, nil, nil, nil, repository.NewGatewayCache(rdb), cfg, nil, nil,
		service.NewBillingService(cfg, nil), limiter, nil, up, &service.DeferredService{}, nil, nil, nil, nil, nil, nil, nil)
	billing := service.NewBillingCacheService(nil, nil, nil, nil, nil, nil, cfg, nil)
	t.Cleanup(billing.Stop)
	h := NewOpenAIGatewayHandler(gateway, service.NewConcurrencyService(nil), billing, service.NewAPIKeyService(nil, nil, nil, nil, nil, nil, cfg), nil, nil, nil, nil, cfg)
	h.maxAccountSwitches = 10
	previous := service.Resilience()
	runtime := service.ProvideResilienceService(nil, repository.NewResilienceStore(rdb), nil, nil, repo, nil, limiter, &service.GatewayService{}, gateway)
	runtime.Stop()
	t.Cleanup(func() { service.SetResilienceInstance(previous) })

	for i, turn := range turns {
		up.accounts = nil
		c, rec := newOpenAIResponsesFailoverTestContext(t, budgetCtx(t, resilience.KindText, relayBlockGroupID))
		key, ok := middleware2.GetAPIKeyFromContext(c)
		require.True(t, ok)
		key.Group.AllowImageGeneration = true
		input := turn.input
		if !strings.HasPrefix(input, "[") {
			input = fmt.Sprintf("%q", input)
		}
		body := fmt.Sprintf(`{"model":"gpt-4.1","stream":false,"prompt_cache_key":"conversation","input":%s}`, input)
		if turn.parent != "" {
			body = fmt.Sprintf(`{"model":"gpt-4.1","stream":false,"prompt_cache_key":"conversation","previous_response_id":%q,"input":%s}`, turn.parent, input)
		} else if strings.HasPrefix(turn.input, "{") {
			body = turn.input
		}
		c.Request.Body = io.NopCloser(strings.NewReader(body))
		c.Request.ContentLength = int64(len(body))
		h.Responses(c)
		require.Equal(t, turn.accounts, up.accounts, "turn %d: %s", i+1, rec.Body.String())
		require.Equal(t, turn.status, rec.Code, "turn %d: %s", i+1, rec.Body.String())
	}
	return up
}

// relayBlockTurnsUpstream refuses RISKY<account> input and numbers its answers.
type relayBlockTurnsUpstream struct {
	service.HTTPUpstream
	refusal  string
	accounts []int64
	served   int
	repo     *relayBlockRepo
}

func (u *relayBlockTurnsUpstream) Do(req *http.Request, _ string, accountID int64, _ int) (*http.Response, error) {
	u.accounts = append(u.accounts, accountID)
	wire, err := io.ReadAll(req.Body)
	if err != nil {
		return nil, err
	}
	status, body, contentType := http.StatusBadRequest, u.refusal, "application/json"
	if strings.HasPrefix(body, "event:") {
		status, contentType = http.StatusOK, "text/event-stream"
	}
	if strings.Contains(string(wire), fmt.Sprintf("DOWN%d", accountID)) {
		status, body = http.StatusBadGateway, `{"error":{"message":"relay is down","type":"upstream_error"}}`
	} else if !strings.Contains(string(wire), fmt.Sprintf("RISKY%d", accountID)) {
		u.served++
		if strings.Contains(string(wire), fmt.Sprintf("STOP%d", accountID)) {
			u.repo.accounts[accountID-1].Schedulable = false
		}
		status, body = http.StatusOK, strings.ReplaceAll(relayBlockOK, "resp_ok", fmt.Sprintf("resp_%d_%d", accountID, u.served))
		if gjson.GetBytes(wire, "stream").Bool() {
			contentType, body = "text/event-stream", strings.ReplaceAll(conversionSuccessStream, "retry-success", "served")
		}
	}
	return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {contentType}}, Body: io.NopCloser(strings.NewReader(body))}, nil
}
