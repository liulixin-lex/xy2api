//go:build unit

package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/tlsfingerprint"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/sjson"
)

const (
	claudeClockRejection   = "{\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"Invalid `signature` in `thinking` block\"}}"
	claudeClockToolError   = `{"type":"error","error":{"type":"invalid_request_error","message":"Invalid thinking signature for tool_use"}}`
	claudeClockCustom      = `{"type":"error","error":{"type":"invalid_request_error","message":"history rejected"}}`
	claudeClockAuth        = `{"type":"error","error":{"type":"authentication_error","message":"Invalid signature in thinking block"}}`
	claudeClockBudgetError = `{"type":"error","error":{"type":"invalid_request_error","message":"thinking.budget_tokens: Input should be greater than or equal to 1024"}}`
	claudeClockOK          = `{"id":"msg_example","type":"message","role":"assistant","content":[{"type":"text","text":"ok"}],"usage":{"input_tokens":5,"output_tokens":3}}`
	claudeClockOpening     = "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_example\",\"usage\":{\"input_tokens\":5}}}\n\n"
	claudeClockSSE         = claudeClockOpening +
		"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"ok\"}}\n\n" +
		"event: message_delta\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":3}}\n\n" +
		"event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"
	claudeClockPlain = `{"model":"claude-sonnet-4-6","max_tokens":2048,"messages":[{"role":"user","content":"hello"}]}`
)

type claudeClockReply struct {
	status int
	body   string
	delay  time.Duration
}

type claudeClockUpstream struct {
	t        *testing.T
	replies  []claudeClockReply
	sent     []string
	accounts []int64
	requests []*http.Request
	hook     func(int, *http.Request) (*http.Response, error)
}

func (u *claudeClockUpstream) Do(req *http.Request, _ string, id int64, _ int) (*http.Response, error) {
	body, err := io.ReadAll(req.Body)
	require.NoError(u.t, err)
	require.NoError(u.t, req.Body.Close())
	u.sent = append(u.sent, string(body))
	u.accounts = append(u.accounts, id)
	u.requests = append(u.requests, req)
	resilience.StateFrom(req.Context()).NoteDispatch(time.Now(), "direct")
	if u.hook != nil {
		return u.hook(len(u.sent), req)
	}
	require.LessOrEqual(u.t, len(u.sent), len(u.replies), "unexpected upstream send")
	reply := u.replies[len(u.sent)-1]
	time.Sleep(reply.delay)
	resp := newJSONResponse(reply.status, reply.body)
	resp.Header.Set("X-Request-Id", fmt.Sprintf("request-%d", len(u.sent)))
	resp.Request = req
	return resp, nil
}

func (u *claudeClockUpstream) DoWithTLS(req *http.Request, proxy string, id int64, concurrency int, _ *tlsfingerprint.Profile) (*http.Response, error) {
	return u.Do(req, proxy, id, concurrency)
}

type claudeClockFixture struct {
	t        *testing.T
	ctx      context.Context
	state    *resilience.RequestState
	svc      *GatewayService
	upstream *claudeClockUpstream
	repo     *errorPolicyRepoStub
	account  *Account
	writer   *httptest.ResponseRecorder
	gin      *gin.Context
	parsed   *ParsedRequest
	accepted int
	recorder *opaquestate.Recorder
}

func newClaudeClockFixture(t *testing.T, ctx context.Context, lane, history string, stream bool, spent time.Duration, session string, record bool) *claudeClockFixture {
	t.Helper()
	state := resilience.NewRequestState()
	state.SetGroup(12)
	ctx = resilience.WithRequestState(ctx, state)
	if spent >= 0 {
		state.SetBudget(resilience.NewBudget(ctx, resilience.Current(), resilience.KindText, time.Now().Add(-spent)))
	}
	var recorder *opaquestate.Recorder
	if record {
		recorder = opaquestate.NewRecorder()
		turn, _ := state.BeginOpaqueTurn(recorder, opaquestate.TenantDigester{})
		ctx = resilience.WithOpaqueTurn(ctx, turn)
	}
	state.SetSession(12, session, nil)

	cfg := &config.Config{}
	setting := NewSettingService(&gatewayTTLSettingRepo{data: map[string]string{
		SettingKeyRectifierSettings: `{"enabled":true,"thinking_signature_enabled":true,"thinking_budget_enabled":true,"apikey_signature_enabled":true,"apikey_signature_patterns":["history rejected","signature"]}`,
	}}, cfg)
	repo := &errorPolicyRepoStub{}
	upstream := &claudeClockUpstream{t: t}
	svc := &GatewayService{cfg: cfg, settingService: setting, httpUpstream: upstream, deferredService: &DeferredService{},
		rateLimitService: NewRateLimitService(repo, nil, cfg, nil, nil)}
	account := &Account{ID: 17, Platform: PlatformAnthropic, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "fixture"}}
	path := "/v1/messages"
	switch lane {
	case "oauth":
		account = newAnthropicOAuthAccountForPartialUsageTest()
		account.ID = 17
	case "passthrough":
		account.Extra = map[string]any{"anthropic_passthrough": true}
	case "bedrock":
		account.Type = AccountTypeBedrock
		account.Credentials["auth_mode"] = "apikey"
		account.Credentials["region"] = "us-east-1"
	case "count_tokens":
		path += "/count_tokens"
	}
	body, err := sjson.Set(history, "stream", stream)
	require.NoError(t, err)
	parsed, err := ParseGatewayRequest(NewRequestBodyRef([]byte(body)), PlatformAnthropic)
	require.NoError(t, err)
	writer := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(writer)
	c.Request = httptest.NewRequest(http.MethodPost, path, nil).WithContext(ctx)
	f := &claudeClockFixture{t: t, ctx: ctx, state: state, svc: svc, upstream: upstream, account: account,
		writer: writer, gin: c, parsed: parsed, repo: repo, recorder: recorder}
	parsed.OnUpstreamAccepted = func() { f.accepted++ }
	return f
}

func (f *claudeClockFixture) forward() (*ForwardResult, error) {
	if strings.HasSuffix(f.gin.Request.URL.Path, "/count_tokens") {
		return nil, f.svc.ForwardCountTokens(f.ctx, f.gin, f.account, f.parsed)
	}
	return f.svc.Forward(f.ctx, f.gin, f.account, f.parsed)
}

type claudeClockObservation struct {
	Wire     []string
	Accounts []int64
	HTTP     int
	Headers  http.Header
	Client   string
	Error    string
	Switch   int
	Accepted int
	Usage    *ClaudeUsage
	Ops      []string
	State    []int
}

func (f *claudeClockFixture) observe(result *ForwardResult, err error) claudeClockObservation {
	out := claudeClockObservation{Wire: f.upstream.sent, Accounts: f.upstream.accounts,
		HTTP: f.writer.Code, Headers: f.writer.Result().Header, Client: f.writer.Body.String(), Accepted: f.accepted,
		State: []int{f.repo.tempCalls, f.repo.setErrCalls, len(f.repo.modelRateLimitCalls), f.state.Budget().Attempts()}}
	if err != nil {
		out.Error = err.Error()
	}
	var failover *UpstreamFailoverError
	if errors.As(err, &failover) {
		out.Switch = failover.StatusCode
	}
	if result != nil {
		out.Usage = &result.Usage
	}
	if value, exists := f.gin.Get(OpsUpstreamErrorsKey); exists {
		entries, ok := value.([]*OpsUpstreamErrorEvent)
		require.True(f.t, ok)
		for _, entry := range entries {
			out.Ops = append(out.Ops, fmt.Sprintf("%s/%d/%d/%s/%s", entry.Kind, entry.UpstreamStatusCode, entry.AccountID,
				entry.UpstreamRequestID, entry.Message))
		}
	}
	return out
}

// The same fixture runs against both source trees via go test -overlay.
func TestClaudeSignatureClockBaselineParity(t *testing.T) {
	withResilienceSettings(t, nil)
	var evidence []claudeClockObservation
	for _, lane := range []string{"apikey", "oauth", "passthrough", "bedrock", "count_tokens"} {
		for _, history := range []string{claudeClockPlain, claudeToolTurnWithRedactedThinking, strings.Replace(claudeToolTurnWithRedactedThinking, "\"type\":\"redacted_thinking\",\"data\":\"b3BhcXVl\"", "\"type\":\"thinking\",\"thinking\":\"fixture thought\",\"signature\":\"fixture signature\"", 1)} {
			for _, variant := range []string{"first-success", "signature-then-success", "signature-then-tool-then-success", "signature-then-unrelated", "custom", "auth", "budget", "retryable-then-success"} {
				for _, stream := range []bool{false, true} {
					for _, late := range []bool{false, true} {
						for _, spent := range []time.Duration{0, 228 * time.Second} {
							if lane == "count_tokens" && stream {
								continue
							}
							synctest.Test(t, func(t *testing.T) {
								f := newClaudeClockFixture(t, t.Context(), lane, history, stream, spent, "parity", true)
								ok := claudeClockReply{status: 200, body: claudeClockOK}
								if stream {
									ok.body = claudeClockSSE
								} else if lane == "count_tokens" {
									ok.body = `{"input_tokens":5}`
								}
								reject := claudeClockReply{status: 400, body: claudeClockRejection}
								tool := claudeClockReply{status: 400, body: claudeClockToolError}
								switch variant {
								case "first-success":
									f.upstream.replies = []claudeClockReply{ok}
								case "signature-then-success":
									f.upstream.replies = []claudeClockReply{reject, ok}
								case "signature-then-tool-then-success":
									f.upstream.replies = []claudeClockReply{reject, tool, ok}
								case "signature-then-unrelated":
									f.upstream.replies = []claudeClockReply{reject, {status: 503, body: `{"error":{"message":"temporarily unavailable"}}`}}
								case "custom":
									f.upstream.replies = []claudeClockReply{{status: 400, body: claudeClockCustom}, ok}
								case "auth":
									f.upstream.replies = []claudeClockReply{{status: 400, body: claudeClockAuth}, ok}
								case "budget":
									f.upstream.replies = []claudeClockReply{{status: 400, body: claudeClockBudgetError}, ok}
								case "retryable-then-success":
									f.upstream.replies = []claudeClockReply{{status: 403, body: `{"error":{"message":"temporary rejection"}}`}, ok}
								}
								f.upstream.replies[0].delay = 9900 * time.Millisecond
								if late {
									f.upstream.replies[0].delay = 10100 * time.Millisecond
								}
								if variant == "retryable-then-success" && lane != "oauth" {
									f.account.Credentials["custom_error_codes_enabled"] = true
									f.account.Credentials["custom_error_codes"] = []any{float64(418)}
								}
								result, err := f.forward()
								evidence = append(evidence, f.observe(result, err))
							})
						}
					}
				}
			}
		}
	}
	require.Len(t, evidence, 864)
	if output := os.Getenv("CLAUDE_CLOCK_PARITY_PATH"); output != "" {
		raw, err := json.Marshal(evidence)
		require.NoError(t, err)
		require.NoError(t, os.WriteFile(output, raw, 0600))
		synctest.Test(t, func(t *testing.T) {
			raw, err := json.Marshal(resilience.Snapshot(resilience.MetricsRetention))
			require.NoError(t, err)
			require.NoError(t, os.WriteFile(output+".metrics", raw, 0600))
		})
	}
	for _, stream := range []bool{false, true} {
		for _, elapsed := range []time.Duration{0, 10100 * time.Millisecond} {
			synctest.Test(t, func(t *testing.T) {
				allocs := testing.AllocsPerRun(100, func() {
					f := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, stream, 0, "parity", true)
					ok := claudeClockOK
					if stream {
						ok = claudeClockSSE
					}
					f.upstream.replies = []claudeClockReply{{status: 400, body: claudeClockRejection, delay: elapsed}, {status: 200, body: ok}}
					_, _ = f.forward()
				})
				t.Logf("fixed stream=%t elapsed=%s allocations/run=%.0f", stream, elapsed, allocs)
			})
		}
	}
}
