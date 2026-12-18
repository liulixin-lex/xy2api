package service

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

// OpenAIPersistentEffortRefusedReason marks a request at the Codex persistent
// level that a relay refused because it does not take that level.
const OpenAIPersistentEffortRefusedReason = GatewayFailureReason("openai_persistent_effort_refused")

// errOpenAIPersistentEffortRefused stands for the refusal in the session's
// rejection streak.
var errOpenAIPersistentEffortRefused = errors.New("upstream does not take the persistent reasoning level")

// IsOpenAIPersistentEffortRefusal reports a relay that does not take the
// persistent level, which other relays serve for the same model.
func (e *UpstreamFailoverError) IsOpenAIPersistentEffortRefusal() bool {
	return e != nil && e.Reason == OpenAIPersistentEffortRefusedReason
}

// IsOpenAISiteRefusal reports a refusal that belongs to one upstream site and
// not to the request: another site may well serve it.
func (e *UpstreamFailoverError) IsOpenAISiteRefusal() bool {
	return e.IsOpenAIUnexplainedRejection() || e.IsOpenAIPersistentEffortRefusal()
}

// pendingOpenAISiteRefusal returns the refusal of the site this request left,
// nil when there is none. It answers the client unless the request is served.
func pendingOpenAISiteRefusal(ctx context.Context) *UpstreamFailoverError {
	var refusal *UpstreamFailoverError
	if errors.As(resilience.StateFrom(ctx).RelayRefusal(), &refusal) && refusal.IsOpenAISiteRefusal() {
		return refusal
	}
	return nil
}

type openAIPersistentEffortRefusedKey struct{}

// markOpenAIPersistentEffortRefusal marks the handling of an answer that
// refuses the persistent level. request is the body that was sent. Such an
// answer often reads like a missing model, but the account serves the model at
// every other level. A marked answer therefore pauses nothing on the account,
// and it either moves through failoverOpenAIPersistentEffortRefusal or goes to
// the client; the rules for a missing model do not apply to it. Only relays
// refuse the level on their own account, so an official account is marked just
// where a request reaches it because of a relay that refuses.
func markOpenAIPersistentEffortRefusal(ctx context.Context, account *Account, request []byte, status int, body []byte) context.Context {
	if account == nil || account.Platform != PlatformOpenAI || account.Type != AccountTypeAPIKey && !openAILeftRefusingSite(ctx) ||
		!resilience.Current().FailureOn() || !sendsPersistentEffort(request) || !openAIRefusesReasoningLevel(status, body) {
		return ctx
	}
	return context.WithValue(ctx, openAIPersistentEffortRefusedKey{}, true)
}

func openAIPersistentEffortRefused(ctx context.Context) bool {
	refused, _ := ctx.Value(openAIPersistentEffortRefusedKey{}).(bool)
	return refused
}

// failoverOpenAIPersistentEffortRefusal moves a request at the persistent level
// off a relay that does not take the level. ctx comes from
// markOpenAIPersistentEffortRefusal. The gateway forwards the level unchanged
// and the model has it, so the refusal is about the relay; the handler bounds
// the switches and answers with this refusal when no other site serves the
// request.
//
// The account is not at fault and takes no penalty or health report; only an
// administrator's own rule may pause it. This request leaves the session with
// its account; the cooldown or the rejection streak moves it later.
func (s *OpenAIGatewayService) failoverOpenAIPersistentEffortRefusal(ctx context.Context, c *gin.Context, account *Account, resp *http.Response, request, body []byte, model string) *UpstreamFailoverError {
	if s == nil || s.accountRepo == nil || c == nil || account == nil || resp == nil || !openAIPersistentEffortRefused(ctx) ||
		openAIStreamClientOutputStarted(c, false) ||
		// A managed background request may be sent upstream only once.
		IsManagedBackground(c) ||
		s.openAIPersistentRequestStays(ctx, c, account, request) {
		return nil
	}
	body = s.redactAgentIdentitySensitiveBody(ctx, account, body)
	message := sanitizeUpstreamErrorMessage(strings.TrimSpace(extractUpstreamErrorMessage(body)))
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
		Reason:             string(OpenAIPersistentEffortRefusedReason),
		ResilienceCategory: string(resilience.CategoryClientError),
		Message:            message,
		Detail:             detail,
		classificationBody: body,
		ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
	})
	failure := annotateUpstreamFailoverAccount(&UpstreamFailoverError{
		StatusCode:        resp.StatusCode,
		ResponseHeaders:   resp.Header.Clone(),
		ResponseBody:      body,
		Scope:             GatewayFailureScopeAccount,
		NextAccountAction: NextAccountRetry,
	}, account)
	if account.ShouldHandleErrorCode(resp.StatusCode) && s.handleOpenAIAccountUpstreamError(ctx, account, resp.StatusCode, resp.Header, body, model) &&
		!account.IsOpenAIPassthroughEnabled() {
		// A rule of the account explains the answer: an ordinary switch, which
		// may stay on the site. A passthrough account's rule never changed the
		// answer.
		return failure
	}
	s.noteOpenAITerminalRejection(ctx, account, resp.StatusCode, resp.Header, body, errOpenAIPersistentEffortRefused)
	failure.Reason = OpenAIPersistentEffortRefusedReason
	return failure
}

// openAIPersistentRequestStays reports a request that would lose something by
// leaving the account. State named by ID exists on one site only. A history
// with a checkpoint or ciphertext is read by the account that issued it: the
// session's own, or the parent thread's for a sub-agent. On any other account
// the request has left its issuer already, and long persistent sessions mostly
// carry such a history.
func (s *OpenAIGatewayService) openAIPersistentRequestStays(ctx context.Context, c *gin.Context, account *Account, request []byte) bool {
	if pendingOpenAISiteRefusal(ctx) != nil {
		return false
	}
	if openAIHTTPParentFromContext(ctx) != nil || openAINamesStoredState(request) {
		return true
	}
	if !openAIRequestStaysWithSite(ctx, c) {
		return false
	}
	state := resilience.StateFrom(ctx)
	group, session := state.SessionIdentity()
	if s.resolveOpenAIGuardianParentAccountID(ctx, &group) == account.ID {
		return true
	}
	// The owner when the request came in: selecting an account may already have
	// bound the session to it.
	if owner := state.StickyOwner(); owner > 0 {
		return owner == account.ID
	}
	if session == "" {
		return false
	}
	owner, err := s.getStickySessionAccountID(ctx, &group, session)
	return err != nil && !errors.Is(err, ErrStickySessionNotFound) || owner == account.ID
}

// passOverOpenAIChatOnlyAccount hands a request that came from a refusing site
// on to the next account: the local limits of a Chat-only account are not the
// last word on it.
func passOverOpenAIChatOnlyAccount(account *Account) *UpstreamFailoverError {
	return annotateUpstreamFailoverAccount(&UpstreamFailoverError{StatusCode: http.StatusBadRequest, Scope: GatewayFailureScopeAccount,
		Reason: openAIUpstreamRequestRestrictionReason, NextAccountAction: NextAccountRetry}, account)
}

// openAINamesStoredState reports a request that names state stored on one
// site, which another one answers with "not found".
func openAINamesStoredState(body []byte) bool {
	conversation := gjson.GetBytes(body, "conversation")
	return conversation.IsObject() || strings.TrimSpace(conversation.String()) != "" ||
		slices.ContainsFunc(openAIInputItems(body), func(item gjson.Result) bool {
			return item.Get("type").String() == "item_reference"
		})
}

// sendsPersistentEffort reports an outbound Responses or Chat request at the
// persistent level.
func sendsPersistentEffort(body []byte) bool {
	return openai.IsPersistentReasoningEffort(gjson.GetBytes(body, "reasoning.effort").String()) ||
		openai.IsPersistentReasoningEffort(gjson.GetBytes(body, "reasoning_effort").String())
}

// openAIRefusesReasoningLevel reports an answer that turns a request down for
// its reasoning level. Relays word this differently, so the answer only has to
// be about the level. Errors about reasoning items in the history, tool schemas
// or the prompt, which every site would repeat, are not.
func openAIRefusesReasoningLevel(status int, body []byte) bool {
	if status != http.StatusBadRequest && status != http.StatusUnprocessableEntity || !gjson.ValidBytes(body) {
		return false
	}
	message := extractUpstreamErrorMessage(body)
	if message == "" {
		message = openAIStreamErrorField(body, "message").String()
	}
	if bare := gjson.GetBytes(body, "error"); message == "" && bare.Type == gjson.String {
		message = bare.Str
	}
	if openAIStreamRequestRejected(body, message) || resilience.NamesProviderRefusal(string(body)) ||
		classifyHTTPContinuationError(body) != nil || isOpenAICompatPreviousResponseNotFound(status, message, body) {
		return false
	}
	aboutModel := false
	for _, object := range openAIModelAvailabilityEnvelopes(body) {
		switch param := strings.ToLower(strings.TrimSpace(openAIStreamErrorField([]byte(object.Raw), "param").String())); param {
		case "reasoning.effort", "reasoning_effort", "effort":
			return true
		case "", "reasoning", strconv.Itoa(status): // some relays repeat the status here
		case "model":
			aboutModel = true
		default:
			return false
		}
	}
	text := strings.ToLower(strings.Join([]string{message, extractUpstreamErrorCode(body), openAIStreamErrorField(body, "type").String()}, " "))
	if strings.Contains(text, "invalid schema for ") {
		return false
	}
	if strings.Contains(text, "effort") {
		return true
	}
	if aboutModel {
		return false
	}
	words := map[string]bool{}
	for _, word := range strings.FieldsFunc(text, func(r rune) bool { return !unicode.IsLetter(r) }) {
		words[word] = true
	}
	// `level "disabled" not supported, valid levels: low, medium, high`
	if words[openai.PersistentWireReasoningEffort] || words[openai.ReasoningEffortPersistent] {
		levels := 0
		for _, level := range []string{"low", "medium", "high", "xhigh", "max"} {
			if words[level] {
				levels++
			}
		}
		if levels >= 2 {
			return true
		}
	}
	containsAny := func(names ...string) bool {
		return slices.ContainsFunc(names, func(name string) bool { return strings.Contains(text, name) })
	}
	if !containsAny("reasoning", "thinking", "推理", "思考") || containsAny("签名", "加密", "解密", "密文", "摘要") {
		return false
	}
	return !slices.ContainsFunc(notAboutReasoningLevel, func(word string) bool { return words[word] })
}

// notAboutReasoningLevel are words of errors that mention reasoning without
// being about its level: its parts in the history, and flagged prompts, whose
// text links to a guide on reasoning.
var notAboutReasoningLevel = []string{
	"item", "items", "content", "encrypted", "decrypt", "decrypted", "signature", "summary", "flagged", "policy", "prompt",
}
