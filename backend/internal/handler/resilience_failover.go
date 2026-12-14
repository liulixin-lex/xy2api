package handler

import (
	"context"
	"errors"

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
	if st == nil || failoverErr == nil || failoverErr.Reason == service.PlannedFirstOutputTimeoutReason || failoverErr.Reason == service.OpenAIConversionIdentityReason || st.StreamFailureReported(accountID) {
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

// relayGroupBlockAnswer returns the failure that answers an exhausted request.
// A request that a relay's group filter refused and no other upstream served
// ends as it would have without the switch, with that refusal: a later 5xx or
// 429 would have clients resend content that keeps being refused. Once model
// output was delivered, the failure that cut it off is the answer.
func relayGroupBlockAnswer(c *gin.Context, failoverErr *service.UpstreamFailoverError) *service.UpstreamFailoverError {
	if c == nil || c.Request == nil || c.Writer == nil {
		return failoverErr
	}
	var refusal *service.UpstreamFailoverError
	if !errors.As(resilience.StateFrom(c.Request.Context()).RelayGroupBlock(), &refusal) ||
		service.OpenAICompactKeepaliveAdjustedWrittenSize(c) > 0 && !gatewayStreamHasOnlyHeartbeats(c) {
		return failoverErr
	}
	return refusal
}

// answerRelayGroupBlock ends a request with its recorded relay group refusal,
// if any, where a local limit or an unusable answer stopped the next upstream
// from serving it. handleFailoverExhausted writes the inbound protocol.
func (h *OpenAIGatewayHandler) answerRelayGroupBlock(c *gin.Context, streamStarted bool) bool {
	refusal := relayGroupBlockAnswer(c, nil)
	if refusal == nil || service.ProtocolTerminalClaimed(c) {
		return false
	}
	h.handleFailoverExhausted(c, refusal, streamStarted)
	return true
}

// State refusals terminate recovery even when resilience settings are off.
func resilienceStateRejected(err *service.UpstreamFailoverError) bool {
	return err != nil && service.ClassifyFailoverError(err).StateFamily != resilience.StateNone
}
