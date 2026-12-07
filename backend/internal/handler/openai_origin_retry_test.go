//go:build unit

package handler

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	middleware2 "github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// The lossless layer for rejected irreplaceable content records only in this
// version. These tests drive the real Responses loop, scheduler, repair and
// budget against an in-process upstream, and require off, shadow and "on"
// (which runs as shadow) to send, repair, bind and answer identically.
// Synthetic fixtures only: account IDs, item IDs and ciphertexts are made up.

const originFixtureCipher = "enc-checkpoint-fixture"

func originFixtureBody(stream bool, tools string) string {
	s := "false"
	if stream {
		s = "true"
	}
	return `{"model":"gpt-5.1","stream":` + s + tools + `,"input":[` +
		`{"type":"message","role":"user","content":[{"type":"input_text","text":"hi"}]},` +
		`{"type":"compaction","id":"cmp_fixture_1","encrypted_content":"` + originFixtureCipher + `"},` +
		`{"type":"message","role":"user","content":[{"type":"input_text","text":"continue"}]}]}`
}

type originCall struct {
	account int64
	body    []byte
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// originUpstream is an in-process upstream. Every request passes the
// gateway's dispatch observer, so the request's physical dispatch count is
// real.
type originUpstream struct {
	service.HTTPUpstream
	mu      sync.Mutex
	calls   []originCall
	respond func(r *http.Request, call int, account int64, body []byte) *http.Response
}

func (u *originUpstream) Do(req *http.Request, _ string, accountID int64, _ int) (*http.Response, error) {
	rt := resilience.ObserveDispatchTransport(roundTripFunc(func(r *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(r.Body)
		u.mu.Lock()
		call := len(u.calls)
		u.calls = append(u.calls, originCall{account: accountID, body: body})
		u.mu.Unlock()
		service.RecordOpsUpstreamSendBoundary(r.Context(), accountID)
		resp := u.respond(r, call, accountID, body)
		resp.Request = r
		return resp, nil
	}), "direct")
	return rt.RoundTrip(req.WithContext(resilience.WithDispatchAccount(req.Context(), accountID)))
}

func (u *originUpstream) accounts() []int64 {
	u.mu.Lock()
	defer u.mu.Unlock()
	out := make([]int64, 0, len(u.calls))
	for _, c := range u.calls {
		out = append(out, c.account)
	}
	return out
}

func (u *originUpstream) bodies() []string {
	u.mu.Lock()
	defer u.mu.Unlock()
	out := make([]string, 0, len(u.calls))
	for _, c := range u.calls {
		out = append(out, string(c.body))
	}
	return out
}

func jsonResponse(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(body))}
}

func checkpointRejection() *http.Response {
	return jsonResponse(http.StatusBadRequest, `{"error":{"type":"invalid_request_error","code":"invalid_encrypted_content","param":"input[1]","message":"The encrypted content for item cmp_fixture_1 could not be verified."}}`)
}

func completed(text string) *http.Response {
	return jsonResponse(http.StatusOK, `{"id":"resp_fixture","object":"response","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"`+text+`"}]}],"usage":{"input_tokens":1,"output_tokens":1}}`)
}

func sseResponse(frames string) *http.Response {
	return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(strings.NewReader(frames))}
}

const sseCompleted = "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_fixture\",\"status\":\"in_progress\"}}\n\n" +
	"event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"streamed\"}\n\n" +
	"event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_fixture\",\"status\":\"completed\",\"output\":[{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"streamed\"}]}],\"usage\":{\"input_tokens\":1,\"output_tokens\":1}}}\n\n"

const sseDeltaThenRateLimited = "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_failed\",\"status\":\"in_progress\"}}\n\n" +
	"event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}\n\n" +
	"event: response.failed\ndata: {\"type\":\"response.failed\",\"response\":{\"id\":\"resp_failed\",\"status\":\"failed\",\"error\":{\"code\":\"rate_limit_exceeded\",\"message\":\"Rate limit reached for fixture.\"}}}\n\n"

const sseCheckpointRejected = "event: response.failed\ndata: {\"type\":\"response.failed\",\"response\":{\"id\":\"resp_rejected\",\"status\":\"failed\",\"error\":{\"code\":\"invalid_encrypted_content\",\"message\":\"The encrypted content for item cmp_fixture_1 could not be verified.\"}}}\n\n"

// originStateRepo counts every write of account state and every account
// listing, whichever list the scheduler uses.
type originStateRepo struct {
	openAIImagesFailoverAccountRepo
	mu     sync.Mutex
	writes map[int64][]string
	slow   *atomic.Bool
	lists  atomic.Int64
}

func (r *originStateRepo) note(id int64, what string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.writes == nil {
		r.writes = map[int64][]string{}
	}
	r.writes[id] = append(r.writes[id], what)
}

func (r *originStateRepo) stateWrites() map[int64][]string {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make(map[int64][]string, len(r.writes))
	for id, w := range r.writes {
		out[id] = append([]string(nil), w...)
	}
	return out
}

func (r *originStateRepo) SetError(_ context.Context, id int64, _ string) error {
	r.note(id, "error")
	return nil
}
func (r *originStateRepo) SetSchedulable(_ context.Context, id int64, _ bool) error {
	r.note(id, "schedulable")
	return nil
}
func (r *originStateRepo) SetRateLimited(_ context.Context, id int64, _ time.Time) error {
	r.note(id, "rate_limited")
	return nil
}
func (r *originStateRepo) SetModelRateLimit(_ context.Context, id int64, _ string, _ time.Time, _ ...string) error {
	r.note(id, "model_rate_limited")
	return nil
}
func (r *originStateRepo) SetOverloaded(_ context.Context, id int64, _ time.Time) error {
	r.note(id, "overloaded")
	return nil
}
func (r *originStateRepo) SetTempUnschedulable(_ context.Context, id int64, _ time.Time, _ string) error {
	r.note(id, "temp_unschedulable")
	return nil
}

func (r *originStateRepo) listed() {
	r.lists.Add(1)
	if r.slow != nil && r.slow.Load() {
		time.Sleep(550 * time.Millisecond)
	}
}

func (r *originStateRepo) ListSchedulableByGroupIDAndPlatform(ctx context.Context, group int64, platform string) ([]service.Account, error) {
	r.listed()
	return r.openAIImagesFailoverAccountRepo.ListSchedulableByGroupIDAndPlatform(ctx, group, platform)
}

func (r *originStateRepo) ListSchedulableByPlatform(ctx context.Context, platform string) ([]service.Account, error) {
	r.listed()
	return r.openAIImagesFailoverAccountRepo.ListSchedulableByPlatform(ctx, platform)
}

func (r *originStateRepo) ListSchedulableUngroupedByPlatform(ctx context.Context, platform string) ([]service.Account, error) {
	r.listed()
	return r.openAIImagesFailoverAccountRepo.ListSchedulableUngroupedByPlatform(ctx, platform)
}

// originBindingCache holds the session's sticky owner (so the first
// selection is deterministic) and records every binding write.
type originBindingCache struct {
	service.GatewayCache
	owner  int64
	mu     sync.Mutex
	writes []string
}

func (c *originBindingCache) GetSessionAccountID(context.Context, int64, string) (int64, error) {
	if c.owner > 0 {
		return c.owner, nil
	}
	return 0, service.ErrStickySessionNotFound
}

func (c *originBindingCache) SetSessionAccountID(_ context.Context, _ int64, key string, accountID int64, _ time.Duration) error {
	c.mu.Lock()
	c.writes = append(c.writes, key+"="+strconv.FormatInt(accountID, 10))
	c.mu.Unlock()
	return nil
}

func (*originBindingCache) RefreshSessionTTL(context.Context, int64, string, time.Duration) error {
	return nil
}
func (*originBindingCache) DeleteSessionAccountID(context.Context, int64, string) error { return nil }

// The versioned binding methods mirror the plain ones: the owner is read
// with a fixed generation, and every commit is recorded as a binding write.
func (c *originBindingCache) GetSessionBinding(ctx context.Context, groupID int64, key string) (service.StickySessionBinding, error) {
	id, err := c.GetSessionAccountID(ctx, groupID, key)
	if err != nil {
		return service.StickySessionBinding{}, err
	}
	return service.StickySessionBinding{AccountID: id, Generation: "fixture"}, nil
}

func (c *originBindingCache) CommitSessionBinding(ctx context.Context, groupID int64, key string, _ service.StickySessionBinding, accountID int64, ttl time.Duration, _ service.BindingCommitOptions) (service.BindingCommitResult, error) {
	if err := c.SetSessionAccountID(ctx, groupID, key, accountID, ttl); err != nil {
		return service.BindingCommitResult{Status: service.BindingCommitError}, err
	}
	return service.BindingCommitResult{Status: service.BindingCommitted, ObservedGen: "fixture", NewGen: "fixture"}, nil
}

func (*originBindingCache) RefreshSessionBinding(context.Context, int64, string, service.StickySessionBinding, time.Duration, bool) (bool, error) {
	return true, nil
}

func (*originBindingCache) DeleteSessionBinding(context.Context, int64, string, service.StickySessionBinding) (bool, error) {
	return true, nil
}

func (c *originBindingCache) bindingWrites() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.writes...)
}

type originFixture struct {
	mode     resilience.OriginRetryMode
	accounts []service.Account
	body     string
	respond  func(r *http.Request, call int, account int64, body []byte) *http.Response
	settings func(*resilience.Settings)
	repo     *originStateRepo
	cancel   bool // the respond func may cancel the client context
}

type originRun struct {
	upstream *originUpstream
	cache    *originBindingCache
	repo     *originStateRepo
	rec      *httptest.ResponseRecorder
	record   *opaquestate.Recorder
	state    *resilience.RequestState
	c        *gin.Context
}

type cancelKey struct{}

func fixtureAccount(id int64) service.Account {
	return service.Account{ID: id, Name: "fixture", Platform: service.PlatformOpenAI, Type: service.AccountTypeAPIKey,
		Status: service.StatusActive, Schedulable: true, Concurrency: 1, Credentials: map[string]any{"api_key": "fixture-key"}, Extra: map[string]any{}}
}

func fixtureAccounts(ids ...int64) []service.Account {
	out := make([]service.Account, 0, len(ids))
	for _, id := range ids {
		out = append(out, fixtureAccount(id))
	}
	return out
}

// rejectOn11 makes account 11 reject the checkpoint and accept the request
// once the checkpoint is gone; other answers come from other.
func rejectOn11(other func(account int64, body []byte) *http.Response) func(*http.Request, int, int64, []byte) *http.Response {
	return func(_ *http.Request, _ int, account int64, body []byte) *http.Response {
		if account == 11 {
			if bytes.Contains(body, []byte(originFixtureCipher)) {
				return checkpointRejection()
			}
			return completed("repaired")
		}
		return other(account, body)
	}
}

func runOrigin(t *testing.T, f originFixture) originRun {
	t.Helper()
	gin.SetMode(gin.TestMode)
	// "on" cannot be saved but a stored document holding it loads; published
	// here as such a document would be, it must run as shadow.
	withHandlerResilience(t, func(s *resilience.Settings) {
		s.EncryptedState.OriginRetry = f.mode
		if f.settings != nil {
			f.settings(s)
		}
	})
	repo := f.repo
	if repo == nil {
		repo = &originStateRepo{}
	}
	repo.accounts = f.accounts
	cache := &originBindingCache{owner: 11}
	upstream := &originUpstream{respond: f.respond}
	cfg := &config.Config{RunMode: config.RunModeSimple}
	cfg.JWT.Secret = "origin-retry-fixture-secret"
	rateLimit := service.NewRateLimitService(repo, nil, cfg, nil, nil)
	gateway := service.NewOpenAIGatewayService(repo, nil, nil, nil, nil, nil, cache, cfg, nil, nil,
		nil, rateLimit, nil, upstream, nil, nil, nil, nil, nil, nil, nil, nil)
	billing := service.NewBillingCacheService(nil, nil, nil, nil, nil, nil, cfg, nil)
	t.Cleanup(billing.Stop)
	h := NewOpenAIGatewayHandler(gateway, service.NewConcurrencyService(nil), billing,
		service.NewAPIKeyService(nil, nil, nil, nil, nil, nil, cfg), nil, nil, nil, nil, cfg)

	groupID := int64(3131)
	body := f.body
	if body == "" {
		body = originFixtureBody(false, "")
	}
	req := httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("session_id", "fixture-session")
	state := resilience.NewRequestState()
	// Every text request has a budget and an API key identity (the request
	// middleware attaches both), so the turn key is not empty.
	state.SetBudget(resilience.NewBudget(context.Background(), resilience.Current(), resilience.KindText, time.Now()))
	state.SetAPIKey(99)
	record := opaquestate.NewRecorder()
	turn, _ := state.BeginOpaqueTurn(record, opaquestate.TenantDigester{})
	ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(context.Background(), state), turn)
	if f.cancel {
		var cancel context.CancelFunc
		ctx, cancel = context.WithCancel(ctx)
		ctx = context.WithValue(ctx, cancelKey{}, cancel)
		t.Cleanup(cancel)
	}
	req = req.WithContext(ctx)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = req
	c.Set(string(middleware2.ContextKeyAPIKey), &service.APIKey{ID: 99, GroupID: &groupID,
		Group: &service.Group{ID: groupID, Platform: service.PlatformOpenAI}, User: &service.User{ID: 100}})
	c.Set(string(middleware2.ContextKeyUser), middleware2.AuthSubject{UserID: 100, Concurrency: 0})
	h.Responses(c)
	return originRun{upstream: upstream, cache: cache, repo: repo, rec: rec, record: record, state: state, c: c}
}

// volatile matches values a local response carries per run (timestamps).
var volatile = regexp.MustCompile(`"(created_at|completed_at)":\s*[0-9]+`)

func normalizeVolatile(s string) string {
	return volatile.ReplaceAllString(s, `"$1":0`)
}

func originWoulds(record *opaquestate.Recorder) []string {
	var out []string
	for _, clue := range record.Snapshot().OriginClues {
		out = append(out, clue.Protected.String()+":"+clue.Would.Counter())
	}
	return out
}

// requireSameOutcome asserts that the client and every state the layer must
// not touch see the same in two runs of one fixture.
func requireSameOutcome(t *testing.T, want, got originRun) {
	t.Helper()
	require.Equal(t, want.rec.Code, got.rec.Code)
	require.Equal(t, normalizeVolatile(want.rec.Body.String()), normalizeVolatile(got.rec.Body.String()), "client response")
	require.Equal(t, want.upstream.accounts(), got.upstream.accounts(), "sends")
	require.Equal(t, want.upstream.bodies(), got.upstream.bodies(), "outbound bodies")
	require.Equal(t, want.cache.bindingWrites(), got.cache.bindingWrites(), "binding writes")
	require.Equal(t, want.repo.stateWrites(), got.repo.stateWrites(), "account state writes")
	require.Equal(t, want.repo.lists.Load(), got.repo.lists.Load(), "account listings")
	wantGroup, wantSession := want.state.SessionIdentity()
	gotGroup, gotSession := got.state.SessionIdentity()
	require.Equal(t, wantGroup, gotGroup)
	require.Equal(t, wantSession, gotSession)
	require.NotEmpty(t, want.state.TurnKey())
	require.Equal(t, want.state.TurnKey(), got.state.TurnKey())
	require.Equal(t, want.state.Budget().Attempts(), got.state.Budget().Attempts(), "attempts")
	require.Equal(t, want.state.OpsUpstreamEventSequence(), got.state.OpsUpstreamEventSequence(), "ops events")
	require.Equal(t, want.state.UpstreamRecoveryHint(), got.state.UpstreamRecoveryHint(), "recovery hint")
	wantOps, _ := want.c.Get(service.OpsUpstreamErrorsKey)
	gotOps, _ := got.c.Get(service.OpsUpstreamErrorsKey)
	require.Equal(t, wantOps != nil, gotOps != nil, "ops upstream errors")
}

// runModes runs one fixture in off, shadow and "on" and requires the same
// outcome; it returns the off and shadow runs.
func runModes(t *testing.T, fixture func(resilience.OriginRetryMode) originFixture) (off, shadow originRun) {
	t.Helper()
	off = runOrigin(t, fixture(resilience.OriginRetryOff))
	require.Empty(t, off.record.Snapshot().OriginClues, "off records nothing")
	shadow = runOrigin(t, fixture(resilience.OriginRetryShadow))
	requireSameOutcome(t, off, shadow)
	on := runOrigin(t, fixture(resilience.OriginRetryOn))
	requireSameOutcome(t, off, on)
	require.Equal(t, originWoulds(shadow.record), originWoulds(on.record), "on runs as shadow")
	// The whole record, the layer's entries and the turn's assignments
	// included: a stored "on" takes part in no origin_retry trial.
	shadowJSON, err := shadow.record.JSON()
	require.NoError(t, err)
	onJSON, err := on.record.JSON()
	require.NoError(t, err)
	require.Equal(t, string(shadowJSON), string(onJSON), "on records exactly what shadow records")
	actions := shadow.record.Snapshot().Actions
	require.Equal(t, off.record.Snapshot().Actions, actions, "shadow records the same repairs already performed in off mode")
	for _, action := range actions {
		require.NotEqual(t, opaquestate.ActionOriginRetry, action.Code)
		require.NotEqual(t, opaquestate.ActionCandidateRetry, action.Code)
	}
	return off, shadow
}

// The native repair point: account 11 rejects the checkpoint and the
// existing repair resends without it on 11, with an untried account 12 in
// the group. Every mode repairs on 11.
func TestOriginRetryRecordsAtTheNativeRepair(t *testing.T) {
	off, shadow := runModes(t, func(mode resilience.OriginRetryMode) originFixture {
		return originFixture{mode: mode, accounts: fixtureAccounts(11, 12),
			respond: rejectOn11(func(int64, []byte) *http.Response { return completed("other") })}
	})
	require.Equal(t, http.StatusOK, off.rec.Code, off.rec.Body.String())
	require.Equal(t, []int64{11, 11}, off.upstream.accounts())
	require.NotContains(t, off.upstream.bodies()[1], originFixtureCipher)
	require.Equal(t, []string{"checkpoint:would_candidate_retry"}, originWoulds(shadow.record))
}

// The native terminal: no repair budget is left, so the rejection ends the
// request with 400 in every mode.
func TestOriginRetryRecordsAtTheNativeTerminal(t *testing.T) {
	off, shadow := runModes(t, func(mode resilience.OriginRetryMode) originFixture {
		return originFixture{mode: mode, accounts: fixtureAccounts(11, 12),
			settings: func(s *resilience.Settings) { s.Budget.MaxAttempts = 1 },
			respond:  rejectOn11(func(int64, []byte) *http.Response { return completed("other") })}
	})
	require.Equal(t, http.StatusBadRequest, off.rec.Code)
	require.Equal(t, []int64{11}, off.upstream.accounts())
	require.Equal(t, []string{"checkpoint:would_candidate_retry"}, originWoulds(shadow.record), "recorded before the rejection was written")
}

// The whole failover chain after a repair point stays the baseline's: 11
// rejects, its repair gets 502, 12 gets 502, the lower tier 13 completes.
func TestOriginRetryKeepsTheFailoverChain(t *testing.T) {
	for _, maxAttempts := range []int{4, 8} {
		off, _ := runModes(t, func(mode resilience.OriginRetryMode) originFixture {
			accounts := fixtureAccounts(11, 12, 13)
			accounts[2].Priority = 8
			return originFixture{mode: mode, accounts: accounts,
				settings: func(s *resilience.Settings) { s.Budget.MaxAttempts = maxAttempts },
				respond: func(_ *http.Request, call int, account int64, _ []byte) *http.Response {
					if call == 0 {
						return checkpointRejection()
					}
					if account == 13 {
						return completed("last")
					}
					return jsonResponse(http.StatusBadGateway, `{"error":{"type":"server_error","message":"synthetic unavailable"}}`)
				}}
		})
		require.Equal(t, http.StatusOK, off.rec.Code, off.rec.Body.String())
		require.Equal(t, []int64{11, 11, 12, 13}, off.upstream.accounts())
	}
}

// A stream whose repair delivers a delta and then fails keeps the same
// client stream and the same account state in every mode.
func TestOriginRetryKeepsAStreamThatFailsAfterOutput(t *testing.T) {
	off, _ := runModes(t, func(mode resilience.OriginRetryMode) originFixture {
		return originFixture{mode: mode, accounts: fixtureAccounts(11, 12), body: originFixtureBody(true, ""),
			respond: func(_ *http.Request, _ int, account int64, body []byte) *http.Response {
				if bytes.Contains(body, []byte(originFixtureCipher)) {
					return checkpointRejection()
				}
				return sseResponse(sseDeltaThenRateLimited)
			}}
	})
	require.Equal(t, []int64{11, 11}, off.upstream.accounts())
	require.Contains(t, off.rec.Body.String(), "partial")
}

// A rejection carried in the stream is repaired the same way in every mode;
// shadow records that the layer would not act there.
func TestOriginRetryRecordsTheInBandRepair(t *testing.T) {
	off, shadow := runModes(t, func(mode resilience.OriginRetryMode) originFixture {
		return originFixture{mode: mode, accounts: fixtureAccounts(11, 12), body: originFixtureBody(true, ""),
			respond: func(_ *http.Request, _ int, account int64, body []byte) *http.Response {
				if account == 11 && bytes.Contains(body, []byte(originFixtureCipher)) {
					return sseResponse(sseCheckpointRejected)
				}
				return sseResponse(sseCompleted)
			}}
	})
	require.Equal(t, []int64{11, 11}, off.upstream.accounts())
	require.Equal(t, []string{"checkpoint:would_no_action"}, originWoulds(shadow.record))
}

// A request with a tool that may run upstream, after an earlier 502 on
// another account: the sends are the baseline's in every mode, and shadow
// records no action.
func TestOriginRetryRecordsNoActionWithUpstreamTools(t *testing.T) {
	off, shadow := runModes(t, func(mode resilience.OriginRetryMode) originFixture {
		accounts := fixtureAccounts(10, 11, 12)
		return originFixture{mode: mode, accounts: accounts, body: originFixtureBody(false, `,"tools":[{"type":"web_search"}]`),
			respond: func(_ *http.Request, call int, account int64, body []byte) *http.Response {
				if call == 0 {
					return jsonResponse(http.StatusBadGateway, `{"error":{"type":"server_error","message":"synthetic unavailable"}}`)
				}
				if bytes.Contains(body, []byte(originFixtureCipher)) {
					return checkpointRejection()
				}
				return completed("repaired")
			}}
	})
	require.Equal(t, http.StatusOK, off.rec.Code, off.rec.Body.String())
	for _, would := range originWoulds(shadow.record) {
		require.Equal(t, "checkpoint:would_no_action", would)
	}
}

// With about 2.4 s left at the rejection and every account listing taking
// 550 ms after the first send, every mode repairs within the window and
// lists accounts the same number of times.
func TestOriginRetrySpendsNoTimeOfTheRepairWindow(t *testing.T) {
	off, _ := runModes(t, func(mode resilience.OriginRetryMode) originFixture {
		slow := &atomic.Bool{}
		return originFixture{mode: mode, accounts: fixtureAccounts(11, 12), repo: &originStateRepo{slow: slow},
			settings: func(s *resilience.Settings) { s.Budget.PreOutputBudgetSeconds = 3 },
			respond: func(r *http.Request, call int, account int64, body []byte) *http.Response {
				if call == 0 {
					time.Sleep(600 * time.Millisecond)
					slow.Store(true)
				}
				return rejectOn11(func(int64, []byte) *http.Response { return completed("other") })(r, call, account, body)
			}}
	})
	require.Equal(t, http.StatusOK, off.rec.Code, off.rec.Body.String())
	require.Equal(t, []int64{11, 11}, off.upstream.accounts())
}

// The client goes away while the first send is rejected: every mode stops
// the same way.
func TestOriginRetryKeepsAClientCancelAtTheRejection(t *testing.T) {
	off, _ := runModes(t, func(mode resilience.OriginRetryMode) originFixture {
		return originFixture{mode: mode, accounts: fixtureAccounts(11, 12), cancel: true,
			respond: func(r *http.Request, call int, account int64, body []byte) *http.Response {
				if call == 0 {
					if cancel, ok := r.Context().Value(cancelKey{}).(context.CancelFunc); ok {
						cancel()
					}
				}
				return rejectOn11(func(int64, []byte) *http.Response { return completed("other") })(r, call, account, body)
			}}
	})
	require.NotEmpty(t, off.upstream.accounts())
	require.Equal(t, int64(11), off.upstream.accounts()[0])
}
