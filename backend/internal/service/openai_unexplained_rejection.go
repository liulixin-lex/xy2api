package service

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"unicode"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

const (
	// OpenAIUnexplainedRejectionReason marks a relay's 400 that says only that
	// the request failed.
	OpenAIUnexplainedRejectionReason = GatewayFailureReason("openai_unexplained_rejection")
	// OpenAIUnexplainedNotFoundReason marks a 404 written by a relay's own
	// router to an inference request.
	OpenAIUnexplainedNotFoundReason = GatewayFailureReason("openai_unexplained_not_found")
)

// IsOpenAIUnexplainedRejection reports a refusal that names no cause, so that
// another upstream may well serve the request.
func (e *UpstreamFailoverError) IsOpenAIUnexplainedRejection() bool {
	return e != nil && (e.Reason == OpenAIUnexplainedRejectionReason || e.Reason == OpenAIUnexplainedNotFoundReason)
}

// errOpenAIUnexplainedRejection stands for the refusal in the session's
// rejection streak.
var errOpenAIUnexplainedRejection = errors.New("upstream refused the request without a cause")

type openAISiteHeldStateKey struct{}

// withOpenAISiteHeldState marks a request that refers to state only one site
// holds: a compaction checkpoint its issuer alone can read, a conversation or a
// stored item. Another site is served without it and still answers 200.
func withOpenAISiteHeldState(ctx context.Context, body []byte) context.Context {
	if !bytes.Contains(body, []byte("compaction")) && !bytes.Contains(body, []byte("conversation")) && !bytes.Contains(body, []byte("item_reference")) {
		return ctx
	}
	conversation := gjson.GetBytes(body, "conversation")
	if conversation.IsObject() || strings.TrimSpace(conversation.String()) != "" ||
		slices.ContainsFunc(openAIInputItems(body), func(item gjson.Result) bool {
			return openAICheckpointItem(item) || item.Get("type").String() == "item_reference"
		}) {
		return context.WithValue(ctx, openAISiteHeldStateKey{}, true)
	}
	return ctx
}

// openAIRequestStaysWithSite reports a request that only the account it is
// bound to can serve in full, or whose answer ties the session to the account
// that gives it.
func openAIRequestStaysWithSite(ctx context.Context, c *gin.Context) bool {
	held, _ := ctx.Value(openAISiteHeldStateKey{}).(bool)
	return held || openAINoStickyMigration(ctx) || openAIHTTPParentFromContext(ctx) != nil ||
		isOpenAIResponsesCompactPath(c) || isOpenAINativeCompactionV2(c)
}

// failoverOpenAIUnexplainedRejection moves a request to another upstream site
// after a relay refused it without naming a cause. It comes after every rule
// that recognises the answer. The same answer from a second site is about the
// request and goes to the client, except where a site that names its reason is
// still to be asked (openAIPersistentStandIn); the handler bounds the other switches and
// answers with this refusal when no other upstream serves the request. The
// account and the session keep the handling the refusal has without a switch:
// the session stays where it is until its rejection streak moves it.
func (s *OpenAIGatewayService) failoverOpenAIUnexplainedRejection(ctx context.Context, c *gin.Context, account *Account, resp *http.Response, body []byte, model string) *UpstreamFailoverError {
	if s == nil || s.accountRepo == nil || c == nil || account == nil || resp == nil || account.Platform != PlatformOpenAI ||
		!resilience.Current().FailureOn() || openAIStreamClientOutputStarted(c, false) {
		return nil
	}
	message := sanitizeUpstreamErrorMessage(strings.TrimSpace(extractUpstreamErrorMessage(body)))
	reason := GatewayFailureReason("")
	standIn := openAIPersistentStandIn(ctx)
	if pending := pendingOpenAISiteRefusal(ctx); pending != nil {
		if account.ShouldHandleErrorCode(resp.StatusCode) && isOpenAIRequestErrorStatus(resp.StatusCode) {
			// A stand-in leaves one account to ask, which names its reason.
			if !pending.IsOpenAIPersistentEffortRefusal() && !standIn {
				return nil
			}
			// Without a cause it says less than the recorded refusal.
			if reason = openAIUnexplainedRejection(resp.StatusCode, resp.Header, body); reason == "" {
				return nil
			}
		}
		// An answer that says nothing about the request, written out here, would
		// replace the recorded refusal.
	} else if standIn {
		// A managed background request may be sent upstream only once.
		if IsManagedBackground(c) || openAIStandInHoldsHistory(ctx, c) {
			return nil
		}
		reason = openAIUnexplainedRejection(resp.StatusCode, resp.Header, body)
		if reason == "" && openAIAnswersTheRequest(account, resp.StatusCode, body, message) {
			return nil
		}
	} else if account.Type != AccountTypeAPIKey ||
		// The administrator decides what this account's statuses mean.
		account.IsCustomErrorCodesEnabled() ||
		openAIRequestStaysWithSite(ctx, c) ||
		// A managed background request may be sent upstream only once.
		IsManagedBackground(c) {
		return nil
	} else if reason = openAIUnexplainedRejection(resp.StatusCode, resp.Header, body); reason == "" {
		return nil
	}
	detail := ""
	if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
		detail = string(body)
	}
	appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
		ProxyID:            opsUpstreamProxyID(account),
		ProxyName:          opsUpstreamProxyName(account),
		Platform:           account.Platform,
		AccountID:          account.ID,
		AccountName:        account.Name,
		UpstreamStatusCode: resp.StatusCode,
		UpstreamRequestID:  resp.Header.Get("x-request-id"),
		Kind:               "failover",
		Reason:             string(reason),
		ResilienceCategory: opsHTTPResilienceCategory(resp.StatusCode, resp.Header, body, message),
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
	if account.ShouldHandleErrorCode(resp.StatusCode) &&
		s.handleOpenAIAccountUpstreamError(ctx, account, resp.StatusCode, resp.Header, body, model) || reason == "" {
		// A rule of the account explains the answer, or an earlier refusal is
		// pending: an ordinary switch, which may stay on the site.
		return failure
	}
	s.noteOpenAITerminalRejection(ctx, account, resp.StatusCode, resp.Header, body, errOpenAIUnexplainedRejection)
	failure.Reason = reason
	return failure
}

// openAIAnswersTheRequest reports an answer that says what is wrong with the
// request, which every site would repeat.
func openAIAnswersTheRequest(account *Account, status int, body []byte, message string) bool {
	return openAIStreamRequestRejected(body, message) ||
		account.ShouldHandleErrorCode(status) && isOpenAIRequestErrorStatus(status) ||
		status == http.StatusNotFound && gjson.ValidBytes(body) && namesRequestPart(gjson.ParseBytes(body))
}

// isOpenAIRequestErrorStatus reports the statuses whose answers reach the client
// with what the upstream said about the request.
func isOpenAIRequestErrorStatus(status int) bool {
	switch status {
	case http.StatusBadRequest, http.StatusConflict, http.StatusRequestEntityTooLarge, http.StatusUnprocessableEntity:
		return true
	}
	return false
}

// openAIUnexplainedRejection returns the reason to try another site, or "" when
// the answer names a cause.
func openAIUnexplainedRejection(status int, headers http.Header, body []byte) GatewayFailureReason {
	if status != http.StatusBadRequest && status != http.StatusNotFound {
		return ""
	}
	root := gjson.ParseBytes(body)
	if !gjson.ValidBytes(body) || !root.IsObject() ||
		openAIStreamRequestRejected(body, "") || resilience.NamesProviderRefusal(string(body)) ||
		classifyHTTPContinuationError(body) != nil || isOpenAICompatPreviousResponseNotFound(status, extractUpstreamErrorMessage(body), body) {
		return ""
	}
	object := root
	if inner := root.Get("error"); inner.Exists() {
		if !inner.IsObject() {
			return ""
		}
		object = inner
	}
	blank := func(field string) bool { return strings.TrimSpace(object.Get(field).String()) == "" }
	if !blank("param") {
		return ""
	}
	if status == http.StatusBadRequest {
		// Anything beyond the bare wording counts as a cause.
		if !blank("code") || !isGenericRelayErrorType(object.Get("type").String()) ||
			!isVagueRelayMessage(strings.ToLower(object.Get("message").String())) ||
			!hasOnlyFields(root, "error", "type", "message", "code", "param") ||
			!hasOnlyFields(object, "type", "message", "code", "param") {
			return ""
		}
		return OpenAIUnexplainedRejectionReason
	}
	// The provider answers 404 with a string code or a type. A numeric code that
	// repeats the status, without a type, comes from the relay itself.
	code := object.Get("code")
	if code.Type != gjson.Number || code.Int() != http.StatusNotFound || !blank("type") || blank("message") ||
		len(body) > unexplainedNotFoundMaxBytes || namesRequestPart(root) ||
		classifyInferenceUpstreamHTTP(status, headers, body, "").Category != resilience.CategoryTransient {
		return ""
	}
	return OpenAIUnexplainedNotFoundReason
}

// unexplainedNotFoundMaxBytes leaves no room for a relay's 404 to carry the
// provider's own answer.
const unexplainedNotFoundMaxBytes = 256

// requestPartWords are the parts and properties of a request that a 404 may be
// about. "model" is absent: it makes the answer a model failure already.
var requestPartWords = map[string]struct{}{
	"file": {}, "files": {}, "item": {}, "items": {}, "response": {}, "container": {}, "conversation": {}, "vector": {}, "batch": {},
	"tool": {}, "tools": {}, "function": {}, "image": {}, "images": {}, "audio": {}, "video": {}, "input": {}, "output": {}, "prompt": {},
	"content": {}, "messages": {}, "parameter": {}, "parameters": {}, "support": {}, "supports": {}, "supported": {}, "unsupported": {},
	"flagged": {}, "moderation": {}, "policy": {}, "safety": {},
}

// namesRequestPart looks through every text of a relay's answer, keys excluded.
func namesRequestPart(value gjson.Result) bool {
	if value.IsObject() || value.IsArray() {
		named := false
		value.ForEach(func(_, item gjson.Result) bool {
			named = namesRequestPart(item)
			return !named
		})
		return named
	}
	if value.Type != gjson.String {
		return false
	}
	return slices.ContainsFunc(strings.FieldsFunc(strings.ToLower(value.Str), func(r rune) bool { return !unicode.IsLetter(r) }), func(word string) bool {
		_, part := requestPartWords[word]
		return part
	})
}

// isGenericRelayErrorType reports the error types relays attach to any failure.
func isGenericRelayErrorType(errType string) bool {
	switch strings.ToLower(strings.TrimSpace(errType)) {
	case "", "error", "api_error", "server_error", "upstream_error", "new_api_error", "invalid_request_error":
		return true
	}
	return false
}

func hasOnlyFields(object gjson.Result, names ...string) bool {
	only := true
	object.ForEach(func(key, _ gjson.Result) bool {
		only = false
		for _, name := range names {
			only = only || key.Str == name
		}
		return only
	})
	return only
}
