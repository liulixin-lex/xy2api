package service

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// OpenAIRelayGroupBlockReason marks a request refused by the filter of the
// relay's own group behind one upstream key, not by the model provider.
const OpenAIRelayGroupBlockReason = GatewayFailureReason("openai_relay_group_block")

// failoverOpenAIRelayGroupBlock turns a relay group block into an account
// switch where failure.relay_group_block covers the request's group; the
// handler bounds the switches, leaves the relay's site and answers with this
// refusal when no other upstream serves the request. The account is not at
// fault: it takes no penalty, cooldown rule or health report. Everywhere else
// this returns nil and the refusal goes to the client unchanged.
func (s *OpenAIGatewayService) failoverOpenAIRelayGroupBlock(ctx context.Context, c *gin.Context, account *Account, resp *http.Response, body []byte) *UpstreamFailoverError {
	if s == nil || s.accountRepo == nil || account == nil || resp == nil ||
		account.Platform != PlatformOpenAI || account.Type != AccountTypeAPIKey ||
		!resilience.Current().RelayGroupBlockOn(resilience.StateFrom(ctx).GroupID()) ||
		openAIStreamClientOutputStarted(c, false) ||
		// A managed background request may be sent upstream only once.
		IsManagedBackground(c) {
		return nil
	}
	rawMessage := extractUpstreamErrorMessage(body)
	if !resilience.IsRelayGroupBlock(resp.StatusCode, rawMessage, body) {
		return nil
	}
	message := sanitizeUpstreamErrorMessage(strings.TrimSpace(rawMessage))
	detail := ""
	if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
		detail = string(body)
	}
	// Like other switches this only appends the attempt. The request-level
	// upstream error belongs to the failure that ends the request.
	appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
		ProxyID:            opsUpstreamProxyID(account),
		ProxyName:          opsUpstreamProxyName(account),
		Platform:           account.Platform,
		AccountID:          account.ID,
		AccountName:        account.Name,
		UpstreamStatusCode: resp.StatusCode,
		UpstreamRequestID:  resp.Header.Get("x-request-id"),
		Kind:               "failover",
		Reason:             string(OpenAIRelayGroupBlockReason),
		ResilienceCategory: string(resilience.CategoryClientError),
		Message:            message,
		Detail:             detail,
		classificationBody: body,
		ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
	})
	s.releaseOpenAIRelayGroupBlock(ctx, account.ID)
	return annotateUpstreamFailoverAccount(&UpstreamFailoverError{
		StatusCode:        resp.StatusCode,
		ResponseHeaders:   resp.Header.Clone(),
		ResponseBody:      body,
		Scope:             GatewayFailureScopeAccount,
		Reason:            OpenAIRelayGroupBlockReason,
		NextAccountAction: NextAccountRetry,
	}, account)
}

// releaseOpenAIRelayGroupBlock drops the session's binding to the account that
// blocked it, before the next account is selected: a kept owner would not be
// replaced, and every later turn, which resends the same history, would be
// blocked there again first. The binding is only a preference. No account is
// excluded, and requests tied to the account by previous_response_id still
// reach it.
func (s *OpenAIGatewayService) releaseOpenAIRelayGroupBlock(ctx context.Context, accountID int64) {
	group, session := resilience.StateFrom(ctx).SessionIdentity()
	if session == "" || preserveOpenAIGuardianParentBinding(ctx, session) || preserveOpenAIRejectionBinding(ctx, session) ||
		!resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() {
		return
	}
	stateCtx, cancel := resilienceStateContext(ctx)
	defer cancel()
	_ = s.deleteStickySessionAccountIDIfOwner(stateCtx, &group, session, accountID)
}
