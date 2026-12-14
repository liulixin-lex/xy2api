//go:build unit

package service

import (
	"errors"
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

const relayGroupBlockTestBody = `{"error":{"message":"该分组已拦截高风险请求，请调整输入后重试","type":"content_policy_violation"}}`

func TestRelayGroupBlockReleasesSessionWithoutPenalty(t *testing.T) {
	withResilienceSettings(t, func(cfg *resilience.Settings) { cfg.Failure.RelayGroupBlock.Mode = resilience.RelayGroupBlockAll })
	const session = "v2:rejection-session"
	svc, store, cache := terminalRejectionTestService()
	account := terminalRejectionTestAccount(1, "relay-a.example")
	key := svc.openAISessionCacheKey(session)
	cache.bindings[key] = account.ID

	c, recorder := newOpenAIUpstreamErrorTestContext(t)
	state := resilience.NewRequestState()
	state.SetGroup(9)
	state.SetSession(9, session, svc.openAISessionRecorder())
	c.Request = c.Request.WithContext(resilience.WithRequestState(c.Request.Context(), state))
	svc.httpUpstream = &httpUpstreamRecorder{resp: newOpenAIUpstreamErrorResponse(http.StatusBadRequest, relayGroupBlockTestBody)}

	_, err := svc.Forward(c.Request.Context(), c, account, []byte(`{"model":"requested-model","stream":false,"input":"hello"}`))
	var failover *UpstreamFailoverError
	require.True(t, errors.As(err, &failover), "%v", err)
	require.Equal(t, OpenAIRelayGroupBlockReason, failover.Reason)
	require.True(t, failover.ShouldRetryNextAccount())
	require.False(t, failover.RetryableOnSameAccount)
	require.Zero(t, recorder.Body.Len(), "the handler owns the answer")

	_, recorded := c.Get(OpsUpstreamStatusCodeKey)
	require.False(t, recorded, "a later failure must not be filed under this refusal")

	// The session may now settle on the account that serves it. The blocked one
	// stays selectable: a chain tied to it, or a group without another site,
	// would otherwise lose its only account.
	require.NotContains(t, cache.bindings, key)
	avoid, err := store.SessionAvoid(t.Context(), 9, session)
	require.NoError(t, err)
	require.Empty(t, avoid)

	require.False(t, failover.ShouldReportAccountScheduleFailure())
	require.True(t, ClassifyFailoverError(failover).ContentPolicy())
	failures, err := store.SessionFailures(t.Context(), 9, session)
	require.NoError(t, err)
	require.Empty(t, failures)
	repo, ok := svc.accountRepo.(*openAIModelAvailabilityRepo)
	require.True(t, ok)
	require.Zero(t, repo.setErrorCalls)
	require.Zero(t, repo.tempCalls)
	require.Empty(t, repo.modelRateLimitCalls)
	require.False(t, svc.isOpenAIAccountRuntimeBlocked(account))
}

func TestRelayGroupBlockEligibility(t *testing.T) {
	withResilienceSettings(t, func(cfg *resilience.Settings) { cfg.Failure.RelayGroupBlock.Mode = resilience.RelayGroupBlockAll })
	svc, _, _ := terminalRejectionTestService()
	for name, tc := range map[string]struct {
		mutate func(*gin.Context, *Account)
		want   bool
	}{
		"api key": {func(*gin.Context, *Account) {}, true},
		"oauth":   {func(_ *gin.Context, a *Account) { a.Type = AccountTypeOAuth }, false},
		"grok":    {func(_ *gin.Context, a *Account) { a.Platform = PlatformGrok }, false},
		// Its single upstream send is already spent.
		"managed background": {func(c *gin.Context, _ *Account) { c.Set(bgRequestKey, &backgroundRequest{}) }, false},
	} {
		t.Run(name, func(t *testing.T) {
			account := terminalRejectionTestAccount(1, "relay-a.example")
			c, _ := newOpenAIUpstreamErrorTestContext(t)
			state := resilience.NewRequestState()
			state.SetGroup(9)
			c.Request = c.Request.WithContext(resilience.WithRequestState(c.Request.Context(), state))
			tc.mutate(c, account)
			failure := svc.failoverOpenAIRelayGroupBlock(c.Request.Context(), c, account,
				newOpenAIUpstreamErrorResponse(http.StatusBadRequest, relayGroupBlockTestBody), []byte(relayGroupBlockTestBody))
			require.Equal(t, tc.want, failure != nil)
		})
	}
}
