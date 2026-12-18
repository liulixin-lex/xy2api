package handler

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
)

// resilienceReportAttemptFailure reports a failed upstream attempt to the
// session failure handling of the request (design §4.1). An attempt the
// stream handler already reported (a failure after output, design §7.6)
// counts once, even when its error reaches a failover loop.
func resilienceReportAttemptFailure(ctx context.Context, accountID int64, failoverErr *service.UpstreamFailoverError) {
	st := resilience.StateFrom(ctx)
	if st == nil || failoverErr == nil || failoverErr.Reason == service.PlannedFirstOutputTimeoutReason || failoverErr.Reason == service.OpenAIConversionIdentityReason || st.StreamFailureReported(accountID) ||
		// Already in the session's rejection streak, which a failure would end.
		failoverErr.Reason == service.OpenAIUnexplainedRejectionReason || failoverErr.IsOpenAIPersistentEffortRefusal() {
		return
	}
	st.SessionFailure(ctx, accountID, service.ClassifyFailoverError(failoverErr).Category)
}

// resilienceContentRejected reports a failed attempt that the upstream
// refused for the request content (design §2.2 CLIENT_ERROR): a retry on the
// same account or a switch is refused the same way, so the failover loop ends
// and the refusal goes back to the client.
func resilienceContentRejected(failoverErr *service.UpstreamFailoverError) bool {
	return failoverErr != nil && resilience.Current().FailureOn() &&
		service.ClassifyFailoverError(failoverErr).ContentPolicy()
}

// relayRefusalAnswer returns the failure that answers an exhausted request.
// A request that a relay refused, by its group filter, without a cause or for
// its reasoning level, and that no other upstream served ends with that
// refusal: a later 5xx or 429 would have clients resend a request that may keep
// being refused. Once model output was delivered, the failure that cut it off
// is the answer.
func relayRefusalAnswer(c *gin.Context, failoverErr *service.UpstreamFailoverError) *service.UpstreamFailoverError {
	if c == nil || c.Request == nil || c.Writer == nil {
		return failoverErr
	}
	var refusal *service.UpstreamFailoverError
	if !errors.As(resilience.StateFrom(c.Request.Context()).RelayRefusal(), &refusal) ||
		service.OpenAICompactKeepaliveAdjustedWrittenSize(c) > 0 && !gatewayStreamHasOnlyHeartbeats(c) {
		return failoverErr
	}
	return refusal
}

// answerRelayRefusal ends a request with its recorded relay refusal, if any, where a local limit or an unusable answer stopped the next upstream
// from serving it. handleFailoverExhausted writes the inbound protocol.
func (h *OpenAIGatewayHandler) answerRelayRefusal(c *gin.Context, streamStarted bool) bool {
	refusal := relayRefusalAnswer(c, nil)
	if refusal == nil || service.ProtocolTerminalClaimed(c) {
		return false
	}
	h.handleFailoverExhausted(c, refusal, streamStarted)
	return true
}

// siteRefusalAnswer returns what the client gets for a refusal that belongs to
// one upstream site and that no other site replaced: the status and the message
// of that site, as the entry answers without a switch. The Responses entry
// hides a 404 behind its default 5xx, so there is none for that here.
func siteRefusalAnswer(c *gin.Context, failoverErr *service.UpstreamFailoverError) (status int, errType, message string, ok bool) {
	if !failoverErr.IsOpenAISiteRefusal() || failoverErr.StatusCode == http.StatusNotFound && inboundIsResponses(c) {
		return 0, "", "", false
	}
	status, errType = failoverErr.StatusCode, "invalid_request_error"
	if status == http.StatusNotFound {
		errType = "not_found_error"
	}
	message = service.SanitizeUpstreamErrorMessage(strings.TrimSpace(service.ExtractUpstreamErrorMessage(failoverErr.ResponseBody)))
	service.SetOpsUpstreamError(c, status, message, "")
	return status, errType, message, true
}

// State refusals terminate recovery even when resilience settings are off.
func resilienceStateRejected(err *service.UpstreamFailoverError) bool {
	return err != nil && service.ClassifyFailoverError(err).StateFamily != resilience.StateNone
}
