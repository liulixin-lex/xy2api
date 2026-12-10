//go:build unit

package handler

import (
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// budgetCtx returns a request context carrying a fresh request budget.
func budgetCtx(t *testing.T, kind resilience.RequestKind, groupID int64) context.Context {
	t.Helper()
	st := resilience.NewRequestState()
	st.SetGroup(groupID)
	ctx := resilience.WithRequestState(context.Background(), st)
	st.SetBudget(resilience.NewBudget(ctx, resilience.Current(), kind, time.Now()))
	return ctx
}

// hostSharingUnscheduler is a TempUnscheduler that also reports accounts on
// the same upstream host.
type hostSharingUnscheduler struct {
	mockTempUnscheduler
	sameHost map[int64][]int64
}

func (h *hostSharingUnscheduler) ResilienceSameHostAccountIDs(_ context.Context, accountID int64) []int64 {
	return h.sameHost[accountID]
}

func TestBudgetFourAttemptsAtMost(t *testing.T) {
	// Spec: four consecutive TRANSIENT failures -> no fifth attempt.
	withHandlerResilience(t, nil)
	ctx := budgetCtx(t, resilience.KindText, 7)
	fs := NewFailoverState(10, false)
	sched := &mockTempUnscheduler{}
	for i := int64(1); i <= 3; i++ {
		require.Equal(t, FailoverContinue, fs.HandleFailoverError(ctx, sched, i, service.PlatformOpenAI, 0, newTestFailoverErr(http.StatusBadGateway, false, false)))
	}
	require.Equal(t, FailoverExhausted, fs.HandleFailoverError(ctx, sched, 4, service.PlatformOpenAI, 0, newTestFailoverErr(http.StatusBadGateway, false, false)))
	require.Equal(t, resilience.ExhaustedAttempts, resilience.StateFrom(ctx).Budget().Exhausted())

	// Without a budget the switch limit alone applies (0.3.0).
	fs = NewFailoverState(10, false)
	for i := int64(1); i <= 5; i++ {
		require.Equal(t, FailoverContinue, fs.HandleFailoverError(context.Background(), sched, i, service.PlatformOpenAI, 0, newTestFailoverErr(http.StatusBadGateway, false, false)))
	}
}

func TestBudgetDeadlineEndsBeforeNextAttempt(t *testing.T) {
	withHandlerResilience(t, func(s *resilience.Settings) { s.Budget.PreOutputBudgetSeconds = 1 })
	ctx := budgetCtx(t, resilience.KindText, 7)
	fs := NewFailoverState(10, false)
	require.Equal(t, FailoverExhausted, fs.HandleFailoverError(ctx, &mockTempUnscheduler{}, 1, service.PlatformOpenAI, 0, newTestFailoverErr(http.StatusBadGateway, false, false)))
	require.Equal(t, resilience.ExhaustedDeadline, resilience.StateFrom(ctx).Budget().Exhausted())

	// Images have no pre-output deadline.
	ctx = budgetCtx(t, resilience.KindImage, 7)
	require.Equal(t, FailoverContinue, NewFailoverState(10, false).HandleFailoverError(ctx, &mockTempUnscheduler{}, 1, service.PlatformOpenAI, 0, newTestFailoverErr(http.StatusBadGateway, false, false)))
}

func TestBodyEOFUntimedAttemptExhaustionMatchesArrival(t *testing.T) {
	withHandlerResilience(t, nil)
	var got []string
	for _, mode := range []string{resilience.BudgetStartArrival, resilience.BudgetStartBodyEOF} {
		settings := resilience.Defaults()
		settings.Budget.BudgetStart = mode
		t0 := time.Now().Add(-239 * time.Second)
		state := resilience.NewRequestState()
		ctx := resilience.WithRequestState(context.Background(), state)
		state.SetBudget(resilience.NewBudget(ctx, &settings, resilience.KindText, t0))
		state.MarkBodyReceived(t0.Add(30*time.Second), "body_eof", 1)
		recorder := &countingRecorder{failures: map[int64]int{}}
		state.SetSession(7, "untimed-admission", recorder)
		failure := newTestFailoverErr(http.StatusBadGateway, false, false)
		exhausted := resilienceAttemptFailed(ctx, 11, failure)
		outcome := state.RecoveryOutcome()
		got = append(got, fmt.Sprintf("exhausted=%t reason=%s outcome=%s attempts=%d account_failures=%d",
			exhausted, state.Budget().Exhausted(), *outcome, state.Budget().Attempts(), recorder.failures[11]))
	}
	require.Equal(t, got[0], got[1], "body_eof's no-timer admission and failure accounting match arrival")
}

func TestBudgetBalanceNotRetriedOnSameAccount(t *testing.T) {
	// Spec: a pool-mode account answering 403 insufficient balance switches.
	withHandlerResilience(t, nil)
	ctx := budgetCtx(t, resilience.KindText, 7)
	fs := NewFailoverState(10, false)
	err := newTestFailoverErr(http.StatusForbidden, true, false)
	err.ResponseBody = []byte(`{"error":{"message":"insufficient balance"}}`)
	require.Equal(t, FailoverContinue, fs.HandleFailoverError(ctx, &mockTempUnscheduler{}, 1, service.PlatformOpenAI, 3, err))
	require.Zero(t, fs.SameAccountRetryCount[1])
	require.Equal(t, 1, fs.SwitchCount)
	require.Contains(t, fs.FailedAccountIDs, int64(1))

	// 504 and 524 are account-level as well.
	for _, status := range []int{http.StatusGatewayTimeout, 524} {
		fs = NewFailoverState(10, false)
		require.Equal(t, FailoverContinue, fs.HandleFailoverError(budgetCtx(t, resilience.KindText, 7), &mockTempUnscheduler{}, 1, service.PlatformOpenAI, 3, newTestFailoverErr(status, true, false)))
		require.Zero(t, fs.SameAccountRetryCount[1], status)
	}

	// Hard failures also switch when the request carries no budget.
	fs = NewFailoverState(10, false)
	require.Equal(t, FailoverContinue, fs.HandleFailoverError(context.Background(), &mockTempUnscheduler{}, 1, service.PlatformOpenAI, 3, err))
	require.Zero(t, fs.SameAccountRetryCount[1])
}

func TestM3StateSwitchAllowanceIsIndependentFromCapacitySwitch(t *testing.T) {
	withHandlerResilience(t, nil)
	ctx := budgetCtx(t, resilience.KindText, 7)
	b := resilience.StateFrom(ctx).Budget()
	require.True(t, b.AllowCapacitySwitch())
	failure := &service.UpstreamFailoverError{StatusCode: http.StatusBadRequest, Reason: service.OpenAIStateRepairReason}
	require.False(t, resilienceAttemptFailed(ctx, 1, failure))
	require.True(t, b.CapacitySwitchUsed())
	require.Equal(t, 1, b.Attempts())

	failure = &service.UpstreamFailoverError{StatusCode: http.StatusBadRequest, Reason: service.OpenAIStateRepairReason}
	require.True(t, resilienceAttemptFailed(ctx, 2, failure))
	require.Equal(t, "switch_exhausted", failure.M3Cause)
}

func TestBudgetSameAccountRetryOncePerAccount(t *testing.T) {
	withHandlerResilience(t, nil)
	ctx := budgetCtx(t, resilience.KindText, 7)
	fs := NewFailoverState(10, false)
	sched := &mockTempUnscheduler{}
	err := newTestFailoverErr(http.StatusServiceUnavailable, true, false)
	err.SameAccountRetryDelay = time.Millisecond
	require.Equal(t, FailoverContinue, fs.HandleFailoverError(ctx, sched, 1, service.PlatformOpenAI, 3, err))
	require.Equal(t, 1, fs.SameAccountRetryCount[1], "first failure retries the same account")
	require.Equal(t, FailoverContinue, fs.HandleFailoverError(ctx, sched, 1, service.PlatformOpenAI, 3, err))
	require.Equal(t, 1, fs.SameAccountRetryCount[1], "at most one same-account retry")
	require.Equal(t, 1, fs.SwitchCount)
}

func TestHardModelUnsupportedDoesNotRetrySameAccount(t *testing.T) {
	withHandlerResilience(t, nil)
	ctx := budgetCtx(t, resilience.KindText, 7)
	err := &service.UpstreamFailoverError{
		RetryableOnSameAccount: true,
		StatusCode:             http.StatusBadRequest,
		ResponseBody:           []byte(`{"error":{"message":"unknown provider for model x"}}`),
	}
	require.True(t, resilienceAccountLevelFailure(err, time.Millisecond))
	require.False(t, sameAccountRetryAllowedCtx(ctx, 1, err, 0, 3))
}

func TestBudgetUpstreamRetryAfterBeyondCapSwitches(t *testing.T) {
	// Spec: upstream asks for 120 s -> no wait on that account, switch.
	withHandlerResilience(t, nil)
	ctx := budgetCtx(t, resilience.KindText, 7)
	fs := NewFailoverState(10, false)
	err := newTestFailoverErr(http.StatusServiceUnavailable, true, false)
	err.SameAccountRetryDelay = 120 * time.Second
	start := time.Now()
	require.Equal(t, FailoverContinue, fs.HandleFailoverError(ctx, &mockTempUnscheduler{}, 1, service.PlatformOpenAI, 3, err))
	require.Less(t, time.Since(start), time.Second)
	require.Zero(t, fs.SameAccountRetryCount[1])
	require.Equal(t, 1, fs.SwitchCount)
}

func TestBudgetCapacityShedSwitchesOnceToAnotherHost(t *testing.T) {
	// Spec: shared relay overload; alternatives on the same host are skipped.
	withHandlerResilience(t, nil)
	ctx := budgetCtx(t, resilience.KindText, 7)
	fs := NewFailoverState(10, false)
	sched := &hostSharingUnscheduler{sameHost: map[int64][]int64{1: {2, 3}}}
	shed := &service.UpstreamFailoverError{StatusCode: 529, RequestScopedTransient: true}

	// No same-account retry configured: switch, excluding host H.
	require.Equal(t, FailoverContinue, fs.HandleFailoverError(ctx, sched, 1, service.PlatformAnthropic, 0, shed))
	require.Contains(t, fs.FailedAccountIDs, int64(2))
	require.Contains(t, fs.FailedAccountIDs, int64(3))

	// Selection then finds nothing on another host: no back-off re-selection.
	require.Equal(t, FailoverExhausted, fs.HandleSelectionExhausted(ctx))

	// A second capacity failure elsewhere ends the request.
	require.Equal(t, FailoverExhausted, fs.HandleFailoverError(ctx, sched, 9, service.PlatformAnthropic, 0, shed))
}

func TestBudgetRetryDelayJitterAndClamp(t *testing.T) {
	withHandlerResilience(t, nil)
	require.Equal(t, 2*time.Second, resilienceRetryDelay(context.Background(), 2*time.Second), "no budget: unchanged")
	ctx := budgetCtx(t, resilience.KindText, 7)
	for i := 0; i < 50; i++ {
		d := resilienceRetryDelay(ctx, 2*time.Second)
		require.GreaterOrEqual(t, d, 1600*time.Millisecond)
		require.LessOrEqual(t, d, 2400*time.Millisecond)
	}
}

func TestCapacityExhaustedBecomesNoAccount503(t *testing.T) {
	withHandlerResilience(t, nil)
	gin.SetMode(gin.TestMode)
	c, _ := newResilienceTestContext(t)
	c.Request = c.Request.WithContext(budgetCtx(t, resilience.KindText, 7))
	shed := &service.UpstreamFailoverError{StatusCode: http.StatusBadGateway, RequestScopedTransient: true,
		ResponseBody: []byte(`{"error":{"code":"server_is_overloaded"}}`)}
	status, errType, msg := resilienceCapacityExhausted(c, shed, http.StatusBadGateway, "upstream_error", "Upstream service temporarily unavailable")
	require.Equal(t, http.StatusServiceUnavailable, status)
	require.Equal(t, "api_error", errType)
	require.Equal(t, "Service temporarily unavailable", msg)

	// Other failures and requests without a budget keep their mapping.
	status, _, _ = resilienceCapacityExhausted(c, newTestFailoverErr(http.StatusBadGateway, false, false), http.StatusBadGateway, "upstream_error", "x")
	require.Equal(t, http.StatusBadGateway, status)
	c2, _ := newResilienceTestContext(t)
	status, _, _ = resilienceCapacityExhausted(c2, shed, http.StatusBadGateway, "upstream_error", "x")
	require.Equal(t, http.StatusBadGateway, status)
}

// countingRecorder counts session failures per account.
type countingRecorder struct{ failures map[int64]int }

func (r *countingRecorder) Failure(_ context.Context, _ int64, _ string, accountID int64, c resilience.Category) {
	if c.CountsForSession() {
		r.failures[accountID]++
	}
}
func (r *countingRecorder) Success(context.Context, int64, string, int64) {}

func TestEveryFailoverLoopReportsSessionFailures(t *testing.T) {
	// The OpenAI handlers run their own loops and only call
	// resilienceAttemptFailed; the shared loop calls HandleFailoverError.
	// Both must count each failed attempt once against the session.
	gin.SetMode(gin.TestMode)
	ctx := budgetCtx(t, resilience.KindText, 7)
	rec := &countingRecorder{failures: map[int64]int{}}
	resilience.StateFrom(ctx).SetSession(7, "sess", rec)
	bad := &service.UpstreamFailoverError{StatusCode: http.StatusBadGateway}

	resilienceAttemptFailed(ctx, 11, bad)
	require.Equal(t, 1, rec.failures[11], "OpenAI loop")

	fs := NewFailoverState(3, false)
	fs.HandleFailoverError(ctx, &mockTempUnscheduler{}, 12, service.PlatformAnthropic, 0, bad)
	require.Equal(t, 1, rec.failures[12], "shared loop, counted once")
}

func TestFailoverLoopSkipsAttemptReportedByStream(t *testing.T) {
	// A failure after output is counted by the stream handler (design
	// §7.6); when its error also reaches a failover loop it counts once.
	gin.SetMode(gin.TestMode)
	ctx := budgetCtx(t, resilience.KindText, 7)
	rec := &countingRecorder{failures: map[int64]int{}}
	st := resilience.StateFrom(ctx)
	st.SetSession(7, "sess", rec)
	bad := &service.UpstreamFailoverError{StatusCode: http.StatusBadGateway}

	require.True(t, st.ReportStreamFailure(13, bad))
	st.SessionFailure(ctx, 13, resilience.CategoryTransient)
	resilienceAttemptFailed(ctx, 13, bad)
	fs := NewFailoverState(3, false)
	fs.HandleFailoverError(ctx, &mockTempUnscheduler{}, 13, service.PlatformAnthropic, 0, bad)
	require.Equal(t, 1, rec.failures[13])

	// Other accounts of the request still count.
	resilienceAttemptFailed(ctx, 14, bad)
	require.Equal(t, 1, rec.failures[14])
}

func TestPlannedFirstOutputTimeoutDoesNotCountForSession(t *testing.T) {
	withHandlerResilience(t, nil)
	ctx := budgetCtx(t, resilience.KindText, 7)
	rec := &countingRecorder{failures: map[int64]int{}}
	resilience.StateFrom(ctx).SetSession(7, "sess", rec)
	for _, reason := range []service.GatewayFailureReason{service.PlannedFirstOutputTimeoutReason, ""} {
		bad := &service.UpstreamFailoverError{
			StatusCode: 504, Reason: reason,
			ResponseBody: []byte(`{"error":{"type":"first_output_timeout","message":"no output"}}`),
		}
		resilienceReportAttemptFailure(ctx, 11, bad)
		resilienceReportAttemptFailure(ctx, 11, bad)
		if reason != "" {
			require.Zero(t, rec.failures[11], "planned cutoffs never enter the avoid streak")
		} else {
			require.Equal(t, 2, rec.failures[11], "real 504s still reach the session recorder")
		}
	}
}

func TestDecisionV2TransientAndRateLimitKeepSameHostCandidates(t *testing.T) {
	withHandlerResilience(t, nil)
	for _, tc := range []struct {
		name     string
		status   int
		body     string
		platform string
	}{
		{"grok idle OAuth", 502, `{"error":{"code":"empty_upstream","message":"Grok stream idle timeout"}}`, service.PlatformGrok},
		{"busy 502", 502, `{"error":{"message":"The service is busy"}}`, service.PlatformOpenAI},
		{"raw 429", 429, `{"error":{"message":"Too many pending requests"}}`, service.PlatformOpenAI},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := budgetCtx(t, resilience.KindText, 7)
			fs := NewFailoverState(10, false)
			sched := &hostSharingUnscheduler{sameHost: map[int64][]int64{1: {2, 3}}}
			e := &service.UpstreamFailoverError{StatusCode: tc.status, ResponseBody: []byte(tc.body), RequestScopedTransient: true}
			require.Equal(t, FailoverContinue, fs.HandleFailoverError(ctx, sched, 1, tc.platform, 0, e))
			require.NotContains(t, fs.FailedAccountIDs, int64(2), "another credential on the same host stays eligible")
			require.NotContains(t, fs.FailedAccountIDs, int64(3))
			require.True(t, requestBudget(ctx).AllowCapacitySwitch(), "ordinary retries do not consume the capacity host switch")
		})
	}
}

func TestOpenAIStreamForbiddenExcludesSameHostWithoutCapacityQuota(t *testing.T) {
	withHandlerResilience(t, nil)
	ctx := budgetCtx(t, resilience.KindText, 7)
	excluded := map[int64]struct{}{1: {}}
	hosts := &hostSharingUnscheduler{sameHost: map[int64][]int64{1: {2, 3}}}
	failoverErr := &service.UpstreamFailoverError{
		StatusCode:          http.StatusForbidden,
		Reason:              service.OpenAIStreamForbiddenReason,
		UpstreamPlatform:    service.PlatformOpenAI,
		UpstreamAccountType: service.AccountTypeAPIKey,
	}

	require.False(t, resilienceBeforeSwitch(ctx, hosts, 1, failoverErr, excluded))
	require.Contains(t, excluded, int64(2))
	require.Contains(t, excluded, int64(3))
	require.True(t, requestBudget(ctx).AllowCapacitySwitch(), "forbidden must not consume the capacity switch quota")
}

func TestGeminiProtocolAndEmptyFailuresExcludeSameHost(t *testing.T) {
	withHandlerResilience(t, nil)
	for _, reason := range []service.GatewayFailureReason{
		service.GeminiProtocolMismatchReason,
		service.GeminiEmptyResponseReason,
		service.GeminiUpstreamSignalReason,
	} {
		t.Run(string(reason), func(t *testing.T) {
			ctx := budgetCtx(t, resilience.KindText, 7)
			excluded := map[int64]struct{}{1: {}}
			hosts := &hostSharingUnscheduler{sameHost: map[int64][]int64{1: {2, 3}}}
			failoverErr := &service.UpstreamFailoverError{StatusCode: http.StatusServiceUnavailable, Reason: reason}
			if reason == service.GeminiUpstreamSignalReason {
				failoverErr.StatusCode = http.StatusInternalServerError
			}

			require.False(t, resilienceBeforeSwitch(ctx, hosts, 1, failoverErr, excluded))
			require.Contains(t, excluded, int64(2))
			require.Contains(t, excluded, int64(3))
			require.True(t, requestBudget(ctx).AllowCapacitySwitch())
		})
	}
	ctx := budgetCtx(t, resilience.KindText, 7)
	excluded := map[int64]struct{}{1: {}}
	hosts := &hostSharingUnscheduler{sameHost: map[int64][]int64{1: {2, 3}}}
	upstreamFailure := &service.UpstreamFailoverError{StatusCode: http.StatusBadGateway, UpstreamPlatform: service.PlatformGemini}
	require.False(t, resilienceBeforeSwitch(ctx, hosts, 1, upstreamFailure, excluded))
	require.Contains(t, excluded, int64(2))
	require.Contains(t, excluded, int64(3))

	excluded = map[int64]struct{}{1: {}}
	upstreamFailure.StatusCode = http.StatusTooManyRequests
	require.False(t, resilienceBeforeSwitch(ctx, hosts, 1, upstreamFailure, excluded))
	require.NotContains(t, excluded, int64(2), "rate limits may be scoped to a credential")
}

func TestOpenAIStreamForbiddenKeepsOtherOfficialAccounts(t *testing.T) {
	withHandlerResilience(t, nil)
	for _, tc := range []struct{ name, platform, accountType string }{
		{"OpenAI OAuth", service.PlatformOpenAI, service.AccountTypeOAuth},
		{"Grok API Key", service.PlatformGrok, service.AccountTypeAPIKey},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := budgetCtx(t, resilience.KindText, 7)
			fs := NewFailoverState(3, false)
			hosts := &hostSharingUnscheduler{sameHost: map[int64][]int64{1: {2, 3}}}
			failoverErr := &service.UpstreamFailoverError{
				StatusCode:          http.StatusForbidden,
				Reason:              service.OpenAIStreamForbiddenReason,
				UpstreamPlatform:    tc.platform,
				UpstreamAccountType: tc.accountType,
			}

			require.Equal(t, FailoverContinue, fs.HandleFailoverError(ctx, hosts, 1, tc.platform, 0, failoverErr))
			require.Equal(t, map[int64]struct{}{1: {}}, fs.FailedAccountIDs, "only the failed credential is excluded, not every official account")
			require.True(t, requestBudget(ctx).AllowCapacitySwitch())
		})
	}
}

type capabilityAttemptRecorder struct{ calls int }

func (r *capabilityAttemptRecorder) Failure(context.Context, int64, string, int64, resilience.Category) {
	r.calls++
}
func (r *capabilityAttemptRecorder) Success(context.Context, int64, string, int64) {}

func TestCapabilityFailureOnlyConsumesRequestBudget(t *testing.T) {
	withHandlerResilience(t, nil)
	ctx := budgetCtx(t, resilience.KindText, 7)
	recorder := &capabilityAttemptRecorder{}
	resilience.StateFrom(ctx).SetSession(7, "session", recorder)
	e := &service.UpstreamFailoverError{StatusCode: 400, Reason: service.GatewayFailureReason(resilience.ReasonCapabilityStreamOnly), NextAccountAction: service.NextAccountRetry}
	sched := &mockTempUnscheduler{}
	fs := NewFailoverState(3, false)
	require.Equal(t, FailoverContinue, fs.HandleFailoverError(ctx, sched, 1, service.PlatformOpenAI, 0, e))
	require.Equal(t, 1, requestBudget(ctx).Attempts())
	require.Zero(t, recorder.calls)
	require.Empty(t, sched.calls)
	require.False(t, resilience.StateFrom(ctx).AccountFailed(1))
	require.Contains(t, fs.FailedAccountIDs, int64(1), "only this request excludes the incompatible candidate")
	require.Equal(t, 1, fs.SwitchCount)
	require.False(t, requestBudget(ctx).CapacitySwitchUsed())
}

func TestCapabilityExhaustionIsServiceUnavailable(t *testing.T) {
	withHandlerResilience(t, nil)
	c, _ := newResilienceTestContext(t)
	e := &service.UpstreamFailoverError{StatusCode: 400, Reason: service.GatewayFailureReason(resilience.ReasonCapabilityStreamOnly)}
	status, typ, message := resilienceCapacityExhausted(c, e, 400, "invalid_request_error", "stream must be true")
	require.Equal(t, 503, status)
	require.Equal(t, "api_error", typ)
	require.NotContains(t, message, "stream must be true")
}

func TestCapabilityLegacyMixedExclusionsRemain503(t *testing.T) {
	// This is the stable legacy scheduler summary for mixed eligibility
	// failures, including one model rate limit and one disabled account.
	err := fmt.Errorf("%w (pool=2, filtered: ineligible=2)", service.ErrNoAvailableAccounts)
	fallback := noAccountErrorClassification{Status: http.StatusServiceUnavailable, ErrType: "api_error", Message: "Service temporarily unavailable"}
	require.Equal(t, fallback, classifySelectionFailureError(err, fallback))
}

func TestCapabilityOnlyExhaustionStopsBlindRetries(t *testing.T) {
	withHandlerResilience(t, nil)
	for _, mixed := range []bool{false, true} {
		t.Run(fmt.Sprintf("mixed=%t", mixed), func(t *testing.T) {
			c, recorder := newResilienceTestContext(t)
			ctx := resilience.WithCapabilityRequest(c.Request.Context(), "responses", false)
			c.Request = c.Request.WithContext(ctx)
			resilience.SetRetryAdvice(ctx, resilience.RetryAdvice{Seconds: 5, Source: "recovery"})
			c.Header("Retry-After", "5")
			c.Set(ginKeyResilienceRetryAfter, 5)
			if mixed {
				resilienceAttemptFailed(ctx, 1, newTestFailoverErr(502, false, false))
			}
			failure := &service.UpstreamFailoverError{StatusCode: 400, Reason: service.GatewayFailureReason(resilience.ReasonCapabilityStreamOnly), NextAccountAction: service.NextAccountRetry}
			resilienceAttemptFailed(ctx, 2, failure)
			status, typ, message := resilienceCapacityExhausted(c, failure, 400, "invalid_request_error", "stream must be true")
			require.Equal(t, 503, status)
			require.Equal(t, "api_error", typ)
			_, _, translated := resilienceTranslateError(c, status, typ, "", message)
			require.Equal(t, !mixed, service.IsCapabilityOnlyExhaustion(ctx, failure))
			if mixed {
				require.NotEqual(t, service.CapabilityOnlyMessage, message)
				require.Equal(t, "5", recorder.Header().Get("Retry-After"))
				require.False(t, resilience.RetryAdviceFrom(ctx).Suppress)
				require.Contains(t, translated, "Please try again in 5s")
			} else {
				require.Equal(t, service.CapabilityOnlyMessage, message)
				require.Equal(t, service.CapabilityOnlyMessage, translated)
				require.Empty(t, recorder.Header().Get("Retry-After"))
				require.Equal(t, "false", recorder.Header().Get("x-should-retry"))
				require.True(t, resilience.RetryAdviceFrom(ctx).Suppress)
				require.NotContains(t, message, "Please try again")
			}
		})
	}
}
