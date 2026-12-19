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

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/websearch"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

const relay401Body = `{"error":{"code":"invalid_api_key","type":"authentication_error","message":"Invalid token"}}`

// auth401Fixture plays requests against one account whose state is stored as
// in production. selected returns the copy that a new request works with.
type auth401Fixture struct {
	t    *testing.T
	svc  *RateLimitService
	repo *resilienceAccountRepo
	r    *ResilienceService
}

func newAuth401Fixture(t *testing.T, platform string) *auth401Fixture {
	t.Helper()
	svc, repo, _, r := newPenaltyFixture(t, platform)
	return &auth401Fixture{t: t, svc: svc, repo: repo, r: r}
}

func (f *auth401Fixture) selected() *Account {
	f.t.Helper()
	account, err := f.repo.GetByID(context.Background(), f.repo.account.ID)
	require.NoError(f.t, err)
	return account
}

func (f *auth401Fixture) fail(account *Account) {
	f.t.Helper()
	require.True(f.t, f.svc.HandleUpstreamError(context.Background(), account, http.StatusUnauthorized, http.Header{}, []byte(relay401Body)))
}

func (f *auth401Fixture) succeed(account *Account) {
	f.r.NoteAccountSuccess(resilience.WithRequestState(context.Background(), resilience.NewRequestState()), account)
}

// expire ends the running cooldown and keeps it on record, as time does.
func (f *auth401Fixture) expire() {
	f.repo.tempUntil = time.Now().Add(-time.Second)
}

func (f *auth401Fixture) requireCooling(round int, cooldown time.Duration) {
	f.t.Helper()
	require.Zero(f.t, f.repo.errorCalls)
	require.Equal(f.t, round, resilience.AuthCooldownRound(f.repo.tempReason), f.repo.tempReason)
	require.WithinDuration(f.t, time.Now().Add(cooldown), f.repo.tempUntil, 5*time.Second)
	require.Equal(f.t, resilience.TierSoft, resilience.TempUnschedTier(f.repo.tempReason), "last resort may still use the account")
	require.Contains(f.t, f.repo.tempReason, "Authentication failed (401)")
}

// One 401 pauses a key for two minutes, whatever platform it belongs to.
// Consecutive rounds pause it longer and then put it in error.
func TestAuth401CoolsDownBeforeDisabling(t *testing.T) {
	for _, platform := range []string{PlatformOpenAI, PlatformAnthropic, PlatformGemini, PlatformDeepseek} {
		t.Run(platform, func(t *testing.T) {
			f := newAuth401Fixture(t, platform)
			f.fail(f.selected())
			f.requireCooling(1, 2*time.Minute)
			f.expire()
			f.fail(f.selected())
			f.requireCooling(2, 10*time.Minute)
			f.expire()
			f.fail(f.selected())
			require.Equal(t, 1, f.repo.errorCalls)
			// Switched on again, the account has all its rounds.
			require.Empty(t, f.repo.tempReason)
			f.repo.errorCalls, f.repo.account.Status = 0, StatusActive
			f.fail(f.selected())
			f.requireCooling(1, 2*time.Minute)
		})
	}
}

// A burst is one round: the requests that were on their way when the cooldown
// began add nothing to it, neither during it nor after its end.
func TestAuth401BurstIsOneRound(t *testing.T) {
	f := newAuth401Fixture(t, PlatformOpenAI)
	before := f.selected()
	f.fail(before)
	until := f.repo.tempUntil
	for range 5 {
		f.fail(before)
	}
	f.requireCooling(1, 2*time.Minute)
	require.True(t, until.Equal(f.repo.tempUntil), "a running cooldown is not extended")

	f.expire()
	f.fail(before)
	f.requireCooling(1, 2*time.Minute)

	f.expire()
	after := f.selected()
	f.fail(after)
	f.expire()
	f.fail(after)
	f.requireCooling(2, 10*time.Minute)
	require.Zero(t, f.repo.errorCalls)
}

// The key served a request after the 401, so the next one starts over.
func TestAuth401SuccessStartsOver(t *testing.T) {
	f := newAuth401Fixture(t, PlatformOpenAI)
	before := f.selected()
	for range 6 {
		f.fail(f.selected())
		f.requireCooling(1, 2*time.Minute)
		// It left before the 401 and says nothing about the key since.
		f.succeed(before)
		require.Equal(t, 1, resilience.AuthCooldownRound(f.repo.tempReason))
		f.expire()
		f.succeed(f.selected())
		require.Empty(t, f.repo.tempReason)
	}
}

// When a cooldown ends, many requests use the account at once. A stray 401
// returns first and opens the next round; the others succeed later and show
// that it was not the second in a row.
func TestAuth401SuccessAfterAStray401OfItsBatch(t *testing.T) {
	f := newAuth401Fixture(t, PlatformOpenAI)
	f.fail(f.selected())
	f.expire()
	batch := f.selected()
	f.fail(batch)
	f.requireCooling(2, 10*time.Minute)
	f.succeed(batch)
	require.Empty(t, f.repo.tempReason)
	f.fail(batch)
	f.requireCooling(1, 2*time.Minute)
	f.succeed(batch)
	f.requireCooling(1, 2*time.Minute)
}

// The usage of a turn that ended with a 401 is recorded with the request state
// of its connection. It must not pass for a success.
func TestAuth401FailedTurnIsNoSuccess(t *testing.T) {
	f := newAuth401Fixture(t, PlatformOpenAI)
	f.fail(f.selected())
	connection := withoutSoftPenalties(*f.selected(), time.Now())
	ctx := resilience.WithRequestState(context.Background(), resilience.NewRequestState())
	f.svc.HandleUpstreamError(ctx, connection, http.StatusUnauthorized, http.Header{}, []byte(relay401Body))
	f.r.NoteAccountSuccess(ctx, connection)
	f.requireCooling(1, 2*time.Minute)
}

// A web search that the gateway ran itself never used the key.
func TestAuth401EmulatedSearchIsNoSuccess(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for name, answer := range map[string]func(*gin.Context, string, *websearch.SearchResponse, string, time.Time) (*ForwardResult, error){
		"stream": writeWebSearchStreamResponse, "json": writeWebSearchNonStreamResponse,
	} {
		t.Run(name, func(t *testing.T) {
			f := newAuth401Fixture(t, PlatformAnthropic)
			f.fail(f.selected())
			f.expire()
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			emulated, err := answer(c, "query", &websearch.SearchResponse{}, "claude-sonnet-4", time.Now())
			require.NoError(t, err)
			svc := newGatewayRecordUsageServiceForTest(&openAIRecordUsageLogRepoStub{}, &openAIRecordUsageUserRepoStub{}, &openAIRecordUsageSubRepoStub{})
			svc.resilience = f.r
			record := func(result *ForwardResult) {
				t.Helper()
				require.NoError(t, svc.RecordUsage(context.Background(), &RecordUsageInput{Result: result, APIKey: &APIKey{ID: 1}, User: &User{ID: 2}, Account: f.selected()}))
			}
			record(emulated)
			require.Equal(t, 1, resilience.AuthCooldownRound(f.repo.tempReason))
			record(&ForwardResult{Model: "claude-sonnet-4", Usage: ClaudeUsage{InputTokens: 1}})
			require.Empty(t, f.repo.tempReason)
		})
	}
}

// An account that serves as the last resort works with a copy free of soft
// penalties, for hours on a WebSocket. Its outcome counts all the same.
func TestAuth401LastResort(t *testing.T) {
	lastResort := func(f *auth401Fixture) *Account {
		account := withoutSoftPenalties(*f.selected(), time.Now())
		require.Nil(t, account.TempUnschedulableUntil)
		require.Empty(t, account.TempUnschedulableReason)
		return account
	}
	t.Run("a success lifts the cooldown", func(t *testing.T) {
		for _, finished := range []string{"during it", "after it"} {
			f := newAuth401Fixture(t, PlatformOpenAI)
			f.fail(f.selected())
			account := lastResort(f)
			if finished == "after it" {
				// The end moves on the copy and the record alike.
				f.expire()
				account.lastResortAuthCooldown.until = f.repo.tempUntil
			}
			f.succeed(account)
			require.Empty(t, f.repo.tempReason, finished)
		}
	})
	t.Run("a dead key ends in error", func(t *testing.T) {
		// Busy single-account group: whenever a cooldown ends, a request that
		// was sent during it is the first to come back.
		f := newAuth401Fixture(t, PlatformOpenAI)
		f.fail(f.selected())
		for round, cooldown := range []time.Duration{2 * time.Minute, 10 * time.Minute} {
			f.requireCooling(round+1, cooldown)
			account := lastResort(f)
			f.fail(account)
			f.requireCooling(round+1, cooldown)
			f.expire()
			account.lastResortAuthCooldown.until = f.repo.tempUntil
			f.fail(account)
		}
		require.Equal(t, 1, f.repo.errorCalls)
	})
}

// The rest of the batch that disabled the account leaves no round behind, so
// the account has all of them when it is switched on again.
func TestAuth401BatchOfTheLastRound(t *testing.T) {
	f := newAuth401Fixture(t, PlatformOpenAI)
	for range 2 {
		f.fail(f.selected())
		f.expire()
	}
	batch := f.selected()
	for range 3 {
		f.fail(batch)
	}
	require.Equal(t, 1, f.repo.errorCalls)
	require.Empty(t, f.repo.tempReason)
}

// Gemini applies an administrator's pause rule to 401 as well. The rule comes
// first; it must not erase the count, or a dead key is never disabled.
func TestAuth401AfterAnAdministratorsRule(t *testing.T) {
	f := newAuth401Fixture(t, PlatformGemini)
	f.repo.account.Credentials = map[string]any{
		"temp_unschedulable_enabled": true,
		"temp_unschedulable_rules": []any{map[string]any{
			"error_code": float64(http.StatusUnauthorized), "keywords": []any{"invalid token"}, "duration_minutes": float64(5),
		}},
	}
	fail := func() ErrorPolicyResult {
		account := f.selected()
		result := f.svc.CheckErrorPolicy(context.Background(), account, http.StatusUnauthorized, []byte(relay401Body))
		if result == ErrorPolicyNone {
			f.fail(account)
		}
		return result
	}
	require.Equal(t, ErrorPolicyTempUnscheduled, fail())
	f.expire()
	require.Equal(t, ErrorPolicyNone, fail())
	f.requireCooling(1, 2*time.Minute)
	f.expire()
	require.Equal(t, ErrorPolicyNone, fail())
	f.requireCooling(2, 10*time.Minute)
	f.expire()
	withResilienceSettings(t, func(s *resilience.Settings) { s.Enabled = false })
	require.Equal(t, ErrorPolicyTempUnscheduled, f.svc.CheckErrorPolicy(context.Background(), f.selected(), http.StatusUnauthorized, []byte(relay401Body)),
		"nothing is counted, so a count on record means nothing")
	withResilienceSettings(t, nil)
	f.repo.tempReason = resilience.AuthCooldownReason(2, "Authentication failed (401)")
	f.expire()
	require.Equal(t, ErrorPolicyNone, fail())
	require.Equal(t, 1, f.repo.errorCalls)
}

// The codes that end an OAuth token for good describe the relay's own account
// when they come back for a key.
func TestAuth401RelayTokenCodes(t *testing.T) {
	for _, body := range []string{
		`{"error":{"code":"token_revoked","message":"Encountered invalidated oauth token for user, failing request"}}`,
		`{"error":{"code":"token_invalidated","message":"Your authentication token has been invalidated."}}`,
		`{"detail":"Unauthorized"}`,
		`unauthorized`,
	} {
		f := newAuth401Fixture(t, PlatformOpenAI)
		require.True(t, f.svc.HandleUpstreamError(context.Background(), f.selected(), http.StatusUnauthorized, http.Header{}, []byte(body)))
		f.requireCooling(1, 2*time.Minute)
	}
}

// The old rule stays where the cooldown does not apply.
func TestAuth401StillDisablesAtOnce(t *testing.T) {
	for name, configure := range map[string]func(*Account){
		"OAuth without a refresh token": func(a *Account) { a.Type = AccountTypeOAuth },
		"custom error codes": func(a *Account) {
			a.Credentials = map[string]any{"custom_error_codes_enabled": true, "custom_error_codes": []any{float64(http.StatusUnauthorized)}}
		},
		"resilience off": nil,
	} {
		t.Run(name, func(t *testing.T) {
			f := newAuth401Fixture(t, PlatformOpenAI)
			if configure == nil {
				withResilienceSettings(t, func(s *resilience.Settings) { s.Enabled = false })
			} else {
				configure(f.repo.account)
			}
			f.fail(f.selected())
			require.Equal(t, 1, f.repo.errorCalls)
			require.Empty(t, f.repo.tempReason)
		})
	}
}

// Pool accounts keep no state of their own, and a stronger pause stays.
func TestAuth401LeavesOtherStates(t *testing.T) {
	f := newAuth401Fixture(t, PlatformOpenAI)
	f.repo.account.Credentials = map[string]any{"pool_mode": true}
	require.False(t, f.svc.HandleUpstreamError(context.Background(), f.selected(), http.StatusUnauthorized, http.Header{}, []byte(relay401Body)))
	require.Zero(t, f.repo.errorCalls+f.repo.tempCalls)

	f = newAuth401Fixture(t, PlatformOpenAI)
	blocks := &auth401Blocks{}
	f.svc.runtimeBlocker = blocks
	f.repo.tempUntil, f.repo.tempReason = time.Now().Add(time.Hour), "manual"
	f.fail(f.selected())
	require.Empty(t, blocks.until)
	require.Equal(t, "manual", f.repo.tempReason)
	require.Zero(t, f.repo.errorCalls)
}

type auth401UnreadableRepo struct{ *resilienceAccountRepo }

func (auth401UnreadableRepo) GetByID(context.Context, int64) (*Account, error) {
	return nil, errors.New("database unavailable")
}

type auth401UnwritableRepo struct{ *resilienceAccountRepo }

func (auth401UnwritableRepo) SetTempUnschedulableTiered(context.Context, int64, time.Time, string, bool, bool, []string) (bool, error) {
	return false, errors.New("database unavailable")
}

type auth401Blocks struct{ until []time.Time }

func (b *auth401Blocks) BlockAccountScheduling(_ *Account, until time.Time, _ string) {
	b.until = append(b.until, until)
}
func (b *auth401Blocks) ClearAccountSchedulingBlock(int64) {}

// Without the stored state nothing can be counted, so nothing is concluded.
func TestAuth401WithoutStoredState(t *testing.T) {
	f := newAuth401Fixture(t, PlatformOpenAI)
	blocks := &auth401Blocks{}
	f.svc.runtimeBlocker = blocks
	for _, repo := range []AccountRepository{auth401UnreadableRepo{f.repo}, auth401UnwritableRepo{f.repo}} {
		f.svc.accountRepo = repo
		f.fail(f.selected())
		require.Zero(t, f.repo.errorCalls+f.repo.tempCalls)
		require.Empty(t, blocks.until)
	}
}

// The in-process block of this instance ends with the stored cooldown.
func TestAuth401BlocksThisInstance(t *testing.T) {
	f := newAuth401Fixture(t, PlatformOpenAI)
	blocks := &auth401Blocks{}
	f.svc.runtimeBlocker = blocks
	account := f.selected()
	f.fail(account)
	f.fail(account)
	require.Len(t, blocks.until, 2)
	for _, until := range blocks.until {
		require.True(t, until.Equal(f.repo.tempUntil))
	}
}

func TestAuth401AdminState(t *testing.T) {
	reason := resilience.AuthCooldownReason(2, "Authentication failed (401): "+strings.Repeat("长", 300))
	require.Equal(t, 2, resilience.AuthCooldownRound(reason))
	require.Equal(t, "auth", schedAdminTempSource(reason))
	require.Equal(t, reason, DisplayTempUnschedulableReason(reason))
}
