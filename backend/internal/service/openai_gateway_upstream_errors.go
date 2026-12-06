package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
	"github.com/tidwall/gjson"
	"go.uber.org/zap"
)

// OpenAIRequestRejectionError marks a known request or policy rejection without
// changing its client response or making it eligible for account failover.
type OpenAIRequestRejectionError struct{ error }

func (e *OpenAIRequestRejectionError) Unwrap() error { return e.error }

func logOpenAIInstructionsRequiredDebug(
	_ context.Context,
	c *gin.Context,
	account *Account,
	upstreamStatusCode int,
	upstreamMsg string,
	requestBody []byte,
	upstreamBody []byte,
) {
	msg := strings.TrimSpace(upstreamMsg)
	if !isOpenAIInstructionsRequiredError(upstreamStatusCode, msg, upstreamBody) {
		return
	}

	accountID := int64(0)
	accountName := ""
	if account != nil {
		accountID = account.ID
		accountName = strings.TrimSpace(account.Name)
	}

	userAgent := ""
	originator := ""
	if c != nil {
		userAgent = strings.TrimSpace(c.GetHeader("User-Agent"))
		originator = strings.TrimSpace(c.GetHeader("originator"))
	}

	fields := []zap.Field{
		zap.String("component", "service.openai_gateway"),
		zap.Int64("account_id", accountID),
		zap.String("account_name", accountName),
		zap.Int("upstream_status_code", upstreamStatusCode),
		zap.String("upstream_error_message", logredact.OpaqueText(msg, opaqueDiagnosticTenant(c))),
		zap.String("request_user_agent", userAgent),
		zap.Bool("codex_official_client_match", openai.IsCodexOfficialClientByHeaders(userAgent, originator)),
	}
	fields = appendCodexCLIOnlyRejectedRequestFields(fields, c, requestBody)

	if c != nil {
		fields = append(fields, zap.String("gateway_request_id", c.Writer.Header().Get("X-Request-ID")))
	}
	logger.L().With(fields...).Warn("OpenAI 上游返回 Instructions are required，已记录请求详情用于排查")
}

func isOpenAIInstructionsRequiredError(upstreamStatusCode int, upstreamMsg string, upstreamBody []byte) bool {
	if upstreamStatusCode != http.StatusBadRequest {
		return false
	}

	hasInstructionRequired := func(text string) bool {
		lower := strings.ToLower(strings.TrimSpace(text))
		if lower == "" {
			return false
		}
		if strings.Contains(lower, "instructions are required") {
			return true
		}
		if strings.Contains(lower, "required parameter: 'instructions'") {
			return true
		}
		if strings.Contains(lower, "required parameter: instructions") {
			return true
		}
		if strings.Contains(lower, "missing required parameter") && strings.Contains(lower, "instructions") {
			return true
		}
		return strings.Contains(lower, "instruction") && strings.Contains(lower, "required")
	}

	if hasInstructionRequired(upstreamMsg) {
		return true
	}
	if len(upstreamBody) == 0 {
		return false
	}

	errMsg := gjson.GetBytes(upstreamBody, "error.message").String()
	errMsgLower := strings.ToLower(strings.TrimSpace(errMsg))
	errCode := strings.ToLower(strings.TrimSpace(gjson.GetBytes(upstreamBody, "error.code").String()))
	errParam := strings.ToLower(strings.TrimSpace(gjson.GetBytes(upstreamBody, "error.param").String()))
	errType := strings.ToLower(strings.TrimSpace(gjson.GetBytes(upstreamBody, "error.type").String()))

	if errParam == "instructions" {
		return true
	}
	if hasInstructionRequired(errMsg) {
		return true
	}
	if strings.Contains(errCode, "missing_required_parameter") && strings.Contains(errMsgLower, "instructions") {
		return true
	}
	if strings.Contains(errType, "invalid_request") && strings.Contains(errMsgLower, "instructions") && strings.Contains(errMsgLower, "required") {
		return true
	}

	return false
}

func isOpenAITransientProcessingError(upstreamStatusCode int, upstreamMsg string, upstreamBody []byte) bool {
	if upstreamStatusCode < http.StatusBadRequest {
		return false
	}

	hasOpenAIServerOverloadedCode := func(payload []byte) bool {
		code := strings.ToLower(strings.TrimSpace(gjson.GetBytes(payload, "error.code").String()))
		if code == "" {
			code = strings.ToLower(strings.TrimSpace(gjson.GetBytes(payload, "response.error.code").String()))
		}
		if code == "" {
			code = strings.ToLower(strings.TrimSpace(openAITopLevelStreamError(payload).Get("code").String()))
		}

		return code == "server_is_overloaded" || code == "slow_down"
	}

	if len(upstreamBody) > 0 && hasOpenAIServerOverloadedCode(upstreamBody) {
		return true
	}
	if isOpenAICapacityShedMessage(upstreamMsg) ||
		isOpenAICapacityShedMessage(gjson.GetBytes(upstreamBody, "error.message").String()) ||
		isOpenAICapacityShedMessage(gjson.GetBytes(upstreamBody, "response.error.message").String()) ||
		(!gjson.ValidBytes(upstreamBody) && isOpenAICapacityShedMessage(string(upstreamBody))) {
		return true
	}
	if upstreamStatusCode != http.StatusBadRequest && upstreamStatusCode != http.StatusServiceUnavailable {
		return false
	}
	if upstreamStatusCode != http.StatusBadRequest {
		return false
	}

	match := func(text string) bool {
		lower := strings.ToLower(strings.TrimSpace(text))
		if lower == "" {
			return false
		}
		if strings.Contains(lower, "an error occurred while processing your request") {
			return true
		}
		if strings.Contains(lower, "selected model is at capacity") {
			return true
		}
		return strings.Contains(lower, "you can retry your request") &&
			strings.Contains(lower, "help.openai.com") &&
			strings.Contains(lower, "request id")
	}

	if match(upstreamMsg) {
		return true
	}
	if len(upstreamBody) == 0 {
		return false
	}
	if match(gjson.GetBytes(upstreamBody, "error.message").String()) {
		return true
	}
	if match(gjson.GetBytes(upstreamBody, "response.error.message").String()) ||
		match(gjson.GetBytes(upstreamBody, "message").String()) {
		return true
	}
	// A valid JSON error may echo arbitrary request content. Only its explicit
	// error fields are authoritative; scan the whole body only for non-JSON
	// providers that return a plain-text error response.
	return !gjson.ValidBytes(upstreamBody) && match(string(upstreamBody))
}

func isOpenAICapacityShedMessage(text string) bool {
	lower := strings.ToLower(strings.TrimSpace(text))
	return strings.Contains(lower, "server is overloaded") ||
		strings.Contains(lower, "servers are overloaded") ||
		strings.Contains(lower, "servers are currently overloaded")
}

func isOpenAIRequestScopedCapacityShed(upstreamMsg string, upstreamBody []byte) bool {
	return isOpenAIUpstreamCapacityShedEvent(upstreamBody) ||
		isOpenAICapacityShedMessage(upstreamMsg) ||
		(!gjson.ValidBytes(upstreamBody) && isOpenAICapacityShedMessage(string(upstreamBody)))
}

func isOpenAIContextWindowError(upstreamMsg string, upstreamBody []byte) bool {
	return resilience.IsContextWindowError(upstreamMsg, upstreamBody)
}

func (s *OpenAIGatewayService) shouldFailoverUpstreamError(statusCode int) bool {
	switch statusCode {
	case 401, 402, 403, 405, 429, 529:
		return true
	default:
		return statusCode >= 500
	}
}

func (s *OpenAIGatewayService) shouldFailoverOpenAIUpstreamResponse(account *Account, statusCode int, upstreamMsg string, upstreamBody []byte) bool {
	// cyber_policy is request-scoped even when an intermediary wraps the
	// provider response in a retryable 5xx status. Never punish or rotate the
	// selected credential for it.
	if hit, _, _ := detectOpenAICyberPolicy(upstreamBody); hit {
		return false
	}
	if isOpenAIContextWindowError(upstreamMsg, upstreamBody) {
		return false
	}
	if isOpenAIStateRejection(upstreamBody, upstreamMsg) {
		return false
	}
	if isOpenAIHTTPUpstreamAccessStateError(statusCode, upstreamMsg, upstreamBody) {
		return true
	}
	if isOpenAIRequestBodyTooLargeError(statusCode, upstreamMsg, upstreamBody) {
		return true
	}
	// A missing model is account/provider availability, not a malformed client
	// request. Keep this unconditional exception inside the OpenAI-compatible
	// gateway and require an eligible account so Anthropic/Gemini paths retain
	// their existing opt-in 400 behavior.
	// A bare forwarding service has no account-selection owner to consume a
	// failover sentinel. In that mode (used by direct/single-account callers),
	// preserve the deterministic upstream 400 instead of returning an unwritten
	// retry signal. Managed gateway instances always have an account repository;
	// their handler can exclude this account and actually select another one.
	if s != nil && s.accountRepo != nil && account != nil && account.IsOpenAICompatible() && statusCode == http.StatusBadRequest &&
		isOpenAICompatibleModelNotFound400(upstreamBody) {
		return true
	}
	if s.shouldFailoverUpstreamError(statusCode) {
		return true
	}
	return isOpenAITransientProcessingError(statusCode, upstreamMsg, upstreamBody)
}

func isOpenAICompatibleModelNotFound400(respBody []byte) bool {
	return resilience.IsModelUnsupportedResponse(http.StatusBadRequest, respBody)
}

// IsOpenAICompatibleModelNotFound400 reports whether an OpenAI-compatible 400
// is an account-specific missing-model response eligible for failover.
func IsOpenAICompatibleModelNotFound400(respBody []byte) bool {
	return isOpenAICompatibleModelNotFound400(respBody)
}

// OpenAIRequestBodyTooLargeClientMessage is the fixed downstream message used
// after all account-specific request body limit failovers are exhausted.
const OpenAIRequestBodyTooLargeClientMessage = "Request payload is too large"

const openAIRequestBodyTooLargeReason = GatewayFailureReason("openai_request_body_too_large")

func isOpenAIRequestBodyTooLargeError(statusCode int, upstreamMsg string, upstreamBody []byte) bool {
	return statusCode == http.StatusRequestEntityTooLarge && !isOpenAIContextWindowError(upstreamMsg, upstreamBody)
}

func newOpenAIUpstreamFailoverError(
	statusCode int,
	responseHeaders http.Header,
	responseBody []byte,
	upstreamMsg string,
	retryableOnSameAccount bool,
) *UpstreamFailoverError {
	requestScopedCapacity := isOpenAIRequestScopedCapacityShed(upstreamMsg, responseBody)
	failoverErr := &UpstreamFailoverError{
		StatusCode:             statusCode,
		ResponseBody:           responseBody,
		ResponseHeaders:        responseHeaders.Clone(),
		RetryableOnSameAccount: retryableOnSameAccount || requestScopedCapacity,
		RequestScopedTransient: requestScopedCapacity,
	}
	observedAt := time.Now()
	hint, found := resilience.ParseUpstreamRecoveryHint(responseHeaders, responseBody, observedAt)
	if statusCode >= http.StatusBadRequest {
		if legacy := resilience.RetryAfterFrom(responseHeaders, responseBody); legacy > hint.Delay {
			hint = resilience.UpstreamRecoveryHint{Source: "legacy_http_error", ObservedAt: observedAt, NotBefore: observedAt.Add(legacy), Delay: legacy}
			found = true
		}
	}
	if found {
		failoverErr.UpstreamRecoveryHint = &hint
	}
	if isOpenAIRequestBodyTooLargeError(statusCode, upstreamMsg, responseBody) {
		failoverErr.RetryableOnSameAccount = false
		failoverErr.RequestScopedTransient = false
		failoverErr.Scope = GatewayFailureScopeAccount
		failoverErr.Reason = openAIRequestBodyTooLargeReason
		failoverErr.NextAccountAction = NextAccountRetry
		failoverErr.ClientStatusCode = http.StatusRequestEntityTooLarge
		failoverErr.ClientMessage = OpenAIRequestBodyTooLargeClientMessage
	}
	if isOpenAIHTTPUpstreamAccessStateError(statusCode, upstreamMsg, responseBody) {
		failoverErr.RetryableOnSameAccount = false
		failoverErr.RequestScopedTransient = false
		failoverErr.Stage = GatewayFailureStageAccountAuth
		failoverErr.Scope = GatewayFailureScopeAccount
		failoverErr.Reason = OpenAIUpstreamAccessStateReason
		failoverErr.NextAccountAction = NextAccountRetry
		failoverErr.ClientStatusCode = http.StatusBadGateway
		failoverErr.ClientMessage = OpenAIUpstreamAccessUnavailableClientMessage
	} else if requestScopedCapacity {
		// Preserve the provider's actionable overload message after gateway
		// retries are exhausted, but expose it as a retryable server_error.
		failoverErr.ClientStatusCode = http.StatusServiceUnavailable
		failoverErr.ClientMessage = openAICapacityShedClientMessage(upstreamMsg, responseBody)
	}
	return failoverErr
}

func (s *OpenAIGatewayService) newOpenAIAccountFailoverError(
	account *Account,
	statusCode int,
	responseHeaders http.Header,
	responseBody []byte,
	upstreamMsg string,
	shouldDisable bool,
	retryableOnSameAccount bool,
) *UpstreamFailoverError {
	return s.newOpenAIAccountFailoverErrorWithClassificationHeaders(account, statusCode, responseHeaders, responseHeaders, responseBody, upstreamMsg, shouldDisable, retryableOnSameAccount)
}

func (s *OpenAIGatewayService) newOpenAIAccountFailoverErrorWithClassificationHeaders(
	account *Account,
	statusCode int,
	responseHeaders http.Header,
	classificationHeaders http.Header,
	responseBody []byte,
	upstreamMsg string,
	shouldDisable bool,
	retryableOnSameAccount bool,
) *UpstreamFailoverError {
	oauth429Retry := s.shouldRetryOpenAIOAuth429OnSameAccountWithResponse(account, statusCode, shouldDisable, classificationHeaders, responseBody)
	failoverErr := newOpenAIUpstreamFailoverError(
		statusCode,
		responseHeaders,
		responseBody,
		upstreamMsg,
		retryableOnSameAccount || oauth429Retry,
	)
	if oauth429Retry {
		failoverErr.SameAccountRetryDeadline = s.openAIOAuth429RetryDeadline(account)
		failoverErr.SameAccountRetryDelay = openAIOAuth429SameAccountRetryDelay(responseHeaders, failoverErr.SameAccountRetryDeadline)
	}
	return annotateUpstreamFailoverAccount(failoverErr, account)
}

const (
	OpenAIUpstreamAccessUnavailableClientMessage = "Upstream access is temporarily unavailable, please retry later"
	// OpenAIUpstreamAccessStateReason marks a provider credential whose
	// account, workspace, or organization is unavailable.
	OpenAIUpstreamAccessStateReason = GatewayFailureReason("openai_upstream_access_state")
	// OpenAIStreamForbiddenReason marks a pre-output generic stream 403 or a
	// validated wrapped 401/403. Wrapped auth errors belong to the relay's
	// upstream, so both use request-local failover and soft account×model
	// cooldown instead of the HTTP credential/403 penalty path.
	OpenAIStreamForbiddenReason = GatewayFailureReason("openai_stream_forbidden_transient")
	// OpenAIHTTPContinuationUnsupportedReason identifies accounts that cannot
	// preserve an official Responses HTTP continuation without dropping state.
	OpenAIHTTPContinuationUnsupportedReason = GatewayFailureReason("openai_http_continuation_unsupported")
)

// isOpenAIUpstreamAccessStateError recognizes provider-side credential state
// failures only from explicit structured codes. Free-form messages may contain
// echoed user input, including inside stream terminal error.message fields.
func isOpenAIUpstreamAccessStateError(_ string, body []byte) bool {
	if len(body) == 0 || !gjson.ValidBytes(body) {
		return false
	}
	for _, path := range []string{"error.code", "response.error.code", "detail.code", "code"} {
		if isOpenAIUpstreamAccessStateCode(gjson.GetBytes(body, path).String()) {
			return true
		}
	}
	return false
}

func isOpenAIUpstreamAccessStateCode(value string) bool {
	value = strings.ToLower(strings.TrimSpace(value))
	if value == "deactivated_workspace" {
		return true
	}
	for _, subject := range []string{"workspace", "account", "organization", "org"} {
		for _, state := range []string{"deactivated", "disabled", "suspended"} {
			if value == subject+"_"+state || value == state+"_"+subject {
				return true
			}
		}
	}
	return false
}

// Known provider access codes are durable evidence. Device binding is only
// recognized on HTTP 409; unclassified 401/403 keep their existing policies.
func isOpenAIHTTPUpstreamAccessStateError(status int, _ string, body []byte) bool {
	return isOpenAIUpstreamAccessStateError("", body) || isOpenAIDeviceBindingRequired(status, body)
}

func isOpenAIDeviceBindingRequired(status int, body []byte) bool {
	if status != http.StatusConflict || len(body) == 0 || !gjson.ValidBytes(body) {
		return false
	}
	for _, path := range []string{"error.code", "response.error.code", "detail.code", "code"} {
		if strings.EqualFold(strings.TrimSpace(gjson.GetBytes(body, path).String()), "device_binding_required") {
			return true
		}
	}
	return false
}

func openAICapacityShedClientMessage(upstreamMsg string, body []byte) string {
	for _, candidate := range []string{
		upstreamMsg,
		gjson.GetBytes(body, "error.message").String(),
		gjson.GetBytes(body, "response.error.message").String(),
		gjson.GetBytes(body, "message").String(),
	} {
		candidate = sanitizeUpstreamErrorMessage(strings.TrimSpace(candidate))
		if candidate != "" && isOpenAICapacityShedMessage(candidate) {
			return candidate
		}
	}
	return "Upstream service is temporarily overloaded, please retry later"
}

// IsOpenAIRequestBodyTooLarge reports whether another account may accept the
// same request even though the selected account rejected its serialized size.
func (e *UpstreamFailoverError) IsOpenAIRequestBodyTooLarge() bool {
	return e != nil && e.Reason == openAIRequestBodyTooLargeReason
}

// IsOpenAICapacityShed reports whether typed client fields were derived from a
// recognized provider overload rather than supplied by an unrelated failure.
func (e *UpstreamFailoverError) IsOpenAICapacityShed() bool {
	return e != nil && e.RequestScopedTransient && isOpenAIRequestScopedCapacityShed("", e.ResponseBody)
}

func marshalOpenAIUpstreamJSON(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	out := buf.Bytes()
	if len(out) > 0 && out[len(out)-1] == '\n' {
		out = out[:len(out)-1]
	}
	return out, nil
}

func openAIUpstreamErrorBodyReadLimitForConfig(cfg *config.Config) int64 {
	limit := openAIUpstreamErrorBodyReadLimit
	if cfg != nil && cfg.Gateway.LogUpstreamErrorBody && cfg.Gateway.LogUpstreamErrorBodyMaxBytes > int(limit) {
		limit = int64(cfg.Gateway.LogUpstreamErrorBodyMaxBytes)
	}
	return limit
}

func (s *OpenAIGatewayService) readUpstreamErrorBody(resp *http.Response) []byte {
	if resp == nil || resp.Body == nil {
		return nil
	}
	cfg := (*config.Config)(nil)
	if s != nil {
		cfg = s.cfg
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, openAIUpstreamErrorBodyReadLimitForConfig(cfg)))
	return body
}

func (s *OpenAIGatewayService) handleFailoverSideEffects(ctx context.Context, resp *http.Response, account *Account, responseBody []byte, canonicalModel ...string) bool {
	if len(canonicalModel) > 0 {
		return s.handleOpenAIAccountUpstreamError(ctx, account, resp.StatusCode, resp.Header, responseBody, canonicalModel[0])
	}
	return s.handleOpenAIAccountUpstreamError(ctx, account, resp.StatusCode, resp.Header, responseBody)
}

func (s *OpenAIGatewayService) handleErrorResponse(
	ctx context.Context,
	resp *http.Response,
	c *gin.Context,
	account *Account,
	requestBody []byte,
	requestedModel ...string,
) (*OpenAIForwardResult, error) {
	return s.handleErrorResponseCore(ctx, resp, c, account, requestBody, false, requestedModel...)
}

func (s *OpenAIGatewayService) handleGrokErrorResponseAfterAccountHandling(
	ctx context.Context,
	resp *http.Response,
	c *gin.Context,
	account *Account,
	requestBody []byte,
	requestedModel string,
) (*OpenAIForwardResult, error) {
	return s.handleErrorResponseCore(ctx, resp, c, account, requestBody, true, requestedModel)
}

func (s *OpenAIGatewayService) handleErrorResponseCore(
	ctx context.Context,
	resp *http.Response,
	c *gin.Context,
	account *Account,
	requestBody []byte,
	accountErrorAlreadyHandled bool,
	requestedModel ...string,
) (result *OpenAIForwardResult, forwardErr error) {
	body := s.readUpstreamErrorBody(resp)
	if rejection := classifyHTTPContinuationError(body); rejection != nil {
		WriteHTTPContinuationError(c, account, rejection)
		return nil, &OpenAIRequestRejectionError{rejection}
	}
	if rejection := upstreamEncryptedTerminalRejection(ctx, s.redactAgentIdentitySensitiveBody(ctx, account, body)); rejection != nil {
		writeOpenAIEncryptedContentRejection(c, openAIHTTPErrorProtocol(c), rejection)
		return nil, &OpenAIRequestRejectionError{rejection}
	}
	defer func() {
		s.noteOpenAITerminalRejection(ctx, account, resp.StatusCode, resp.Header, body, forwardErr)
	}()
	captureOpenAIStateRejection(c, account, body, "", "native_http", false, requestBody)
	body = s.redactAgentIdentitySensitiveBody(ctx, account, body)

	// cyber_policy 硬阻断：透传上游原始错误体给客户端（不重包成通用 502），不冷却账号。
	// 当前请求恒透传（需求1）；标记供 handler 事后写风控/邮件。400 cyber 不可 failover
	// （shouldFailoverUpstreamError(400)=false），故走到此处即可安全早返回。
	if hit, code, cyberMsg := detectOpenAICyberPolicy(body); hit {
		MarkOpsCyberPolicy(c, CyberPolicyMark{
			Code:           code,
			Message:        cyberMsg,
			Body:           string(body),
			UpstreamStatus: resp.StatusCode,
		})
		setOpsUpstreamError(c, resp.StatusCode, cyberMsg, string(body))
		writeOpenAIPassthroughResponseHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)
		contentType := resp.Header.Get("Content-Type")
		if contentType == "" {
			contentType = "application/json"
		}
		c.Data(resp.StatusCode, contentType, restoreOpenAICollaborationError(c, body))
		if cyberMsg == "" {
			return nil, &OpenAIRequestRejectionError{fmt.Errorf("openai cyber_policy: %d", resp.StatusCode)}
		}
		return nil, &OpenAIRequestRejectionError{newUpstreamError("openai cyber_policy: ", cyberMsg, opaqueDiagnosticTenant(c))}
	}
	if account != nil && account.Platform == PlatformGrok && isGrokContentPolicyRejection(resp.StatusCode, body) {
		clientMsg := grokContentPolicyClientMessage(body)
		setOpsUpstreamError(c, resp.StatusCode, clientMsg, string(body))
		if classifyUpstreamHTTP(resp.StatusCode, resp.Header, body, clientMsg).ContentPolicy() {
			MarkOpsUpstreamContentPolicy(c)
		}
		writeOpenAIPassthroughResponseHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)
		MarkResponseCommitted(c)
		c.JSON(http.StatusForbidden, gin.H{
			"error": gin.H{
				"type":    "invalid_request_error",
				"message": clientMsg,
			},
		})
		return nil, &OpenAIRequestRejectionError{newUpstreamError("grok content policy rejection: ", clientMsg, opaqueDiagnosticTenant(c))}
	}

	upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(body))
	upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
	var diagnostic opsBodyDiagnostic
	if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
		diagnostic = projectOpsBytesAtSource(body, opaquestate.DigesterFromContext(ctx))
	}
	upstreamDetail := diagnostic.sample
	setOpsUpstreamErrorWithDiagnostic(c, resp.StatusCode, upstreamMsg, upstreamDetail, diagnostic)
	markContentPolicy := func() {
		if classifyUpstreamHTTP(resp.StatusCode, resp.Header, body, upstreamMsg).ContentPolicy() {
			MarkOpsUpstreamContentPolicy(c)
		}
	}
	logOpenAIInstructionsRequiredDebug(ctx, c, account, resp.StatusCode, upstreamMsg, requestBody, body)

	if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
		logger.LegacyPrintf("service.openai_gateway",
			"OpenAI upstream error %d (account=%d platform=%s type=%s): %s",
			resp.StatusCode,
			account.ID,
			account.Platform,
			account.Type,
			diagnostic.projected,
		)
	}

	if isOpenAIRequestBodyTooLargeError(resp.StatusCode, upstreamMsg, body) {
		appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
			ProxyID:            opsUpstreamProxyID(account),
			ProxyName:          opsUpstreamProxyName(account),
			Platform:           account.Platform,
			AccountID:          account.ID,
			AccountName:        account.Name,
			UpstreamStatusCode: resp.StatusCode,
			UpstreamRequestID:  resp.Header.Get("x-request-id"),
			Kind:               "failover",
			ResilienceCategory: opsHTTPResilienceCategory(resp.StatusCode, resp.Header, body, upstreamMsg),
			StateFamily:        string(openAIStateRejection(body, upstreamMsg).Family),
			Message:            upstreamMsg,
			Detail:             upstreamDetail,
			bodyDiagnostic:     diagnostic,
			classificationBody: body,
			ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
		})
		s.handleOpenAIAccountUpstreamError(ctx, account, resp.StatusCode, resp.Header, body, requestedModel...)
		return nil, newOpenAIUpstreamFailoverError(
			resp.StatusCode,
			resp.Header,
			body,
			upstreamMsg,
			false,
		)
	}

	if status, errType, errMsg, matched := applyErrorPassthroughRule(
		c,
		PlatformOpenAI,
		resp.StatusCode,
		body,
		http.StatusBadGateway,
		"upstream_error",
		"Upstream request failed",
	); matched {
		markContentPolicy()
		MarkResponseCommitted(c)
		writeOpenAICollaborationErrorJSON(c, status, gin.H{
			"error": gin.H{
				"type":    errType,
				"message": errMsg,
			},
		})
		if upstreamMsg == "" {
			upstreamMsg = errMsg
		}
		if upstreamMsg == "" {
			return nil, fmt.Errorf("upstream error: %d (passthrough rule matched)", resp.StatusCode)
		}
		return nil, newUpstreamError(fmt.Sprintf("upstream error: %d (passthrough rule matched) message=", resp.StatusCode), upstreamMsg, opaquestate.DigesterFromContext(ctx))
	}

	// Check custom error codes
	if !account.ShouldHandleErrorCode(resp.StatusCode) {
		if !accountErrorAlreadyHandled {
			appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
				ProxyID:            opsUpstreamProxyID(account),
				ProxyName:          opsUpstreamProxyName(account),
				Platform:           account.Platform,
				AccountID:          account.ID,
				AccountName:        account.Name,
				UpstreamStatusCode: resp.StatusCode,
				UpstreamRequestID:  resp.Header.Get("x-request-id"),
				Kind:               "http_error",
				ResilienceCategory: opsHTTPResilienceCategory(resp.StatusCode, resp.Header, body, upstreamMsg),
				StateFamily:        string(openAIStateRejection(body, upstreamMsg).Family),
				Message:            upstreamMsg,
				Detail:             upstreamDetail,
				bodyDiagnostic:     diagnostic,
				classificationBody: body,
				ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
			})
		}
		markContentPolicy()
		MarkResponseCommitted(c)
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": gin.H{
				"type":    "upstream_error",
				"message": "Upstream gateway error",
			},
		})
		if upstreamMsg == "" {
			return nil, fmt.Errorf("upstream error: %d (not in custom error codes)", resp.StatusCode)
		}
		return nil, newUpstreamError(fmt.Sprintf("upstream error: %d (not in custom error codes) message=", resp.StatusCode), upstreamMsg, opaquestate.DigesterFromContext(ctx))
	}

	// Handle upstream error (mark account status)
	var reqModel string
	if len(requestedModel) > 0 {
		reqModel = strings.TrimSpace(requestedModel[0])
	}
	if reqModel == "" {
		reqModel, _, _ = extractOpenAIRequestMetaFromBody(requestBody)
		reqModel = canonicalOpenAIAccountSchedulingModel(account, reqModel)
	}
	shouldDisable := false
	if !accountErrorAlreadyHandled {
		shouldDisable = s.handleOpenAIAccountUpstreamError(ctx, account, resp.StatusCode, resp.Header, body, reqModel)
	}
	kind := "http_error"
	if shouldDisable {
		kind = "failover"
	}
	if !accountErrorAlreadyHandled {
		appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
			ProxyID:            opsUpstreamProxyID(account),
			ProxyName:          opsUpstreamProxyName(account),
			Platform:           account.Platform,
			AccountID:          account.ID,
			AccountName:        account.Name,
			UpstreamStatusCode: resp.StatusCode,
			UpstreamRequestID:  resp.Header.Get("x-request-id"),
			Kind:               kind,
			ResilienceCategory: opsHTTPResilienceCategory(resp.StatusCode, resp.Header, body, upstreamMsg),
			StateFamily:        string(openAIStateRejection(body, upstreamMsg).Family),
			Message:            upstreamMsg,
			Detail:             upstreamDetail,
			bodyDiagnostic:     diagnostic,
			classificationBody: body,
			ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
		})
	}
	if shouldDisable {
		return nil, &UpstreamFailoverError{
			StatusCode:             resp.StatusCode,
			ResponseBody:           body,
			RetryableOnSameAccount: false,
		}
	}

	markContentPolicy()
	MarkResponseCommitted(c)

	// Explicit rules, provider recovery and account handling above retain their
	// precedence. Preserve the final narrow HTTP status without changing health.
	if isOpenAIDeterministicClientError(resp.StatusCode) {
		clientMessage := SanitizeUpstreamErrorMessage(upstreamMsg)
		writeOpenAIUpstreamClientError(c, resp.StatusCode, body, clientMessage)
		err := newUpstreamError(fmt.Sprintf("upstream error: %d message=", resp.StatusCode), upstreamMsg, opaquestate.DigesterFromContext(ctx))
		if classifyUpstreamHTTP(resp.StatusCode, resp.Header, body, upstreamMsg).Category == resilience.CategoryClientError {
			return nil, &OpenAIRequestRejectionError{err}
		}
		return nil, err
	}

	// Return appropriate error response
	var errType, errMsg string
	var statusCode int

	switch resp.StatusCode {
	case 401:
		statusCode = http.StatusBadGateway
		errType = "upstream_error"
		errMsg = "Upstream authentication failed, please contact administrator"
	case 402:
		statusCode = http.StatusBadGateway
		errType = "upstream_error"
		errMsg = "Upstream payment required: insufficient balance or billing issue"
	case 403:
		statusCode = http.StatusBadGateway
		errType = "upstream_error"
		errMsg = "Upstream access forbidden, please contact administrator"
	case 429:
		statusCode = http.StatusTooManyRequests
		errType = "rate_limit_error"
		errMsg = "Upstream rate limit exceeded, please retry later"
	default:
		statusCode = http.StatusBadGateway
		errType = "upstream_error"
		errMsg = "Upstream request failed"
	}
	if !isOpenAIContextWindowError(upstreamMsg, body) || upstreamMsg == "" {
		MarkOpsGatewayTerminalError(c, errMsg)
	} else {
		errMsg = upstreamMsg
	}
	writeOpenAICollaborationErrorJSON(c, statusCode, gin.H{
		"error": gin.H{
			"type":    errType,
			"message": errMsg,
		},
	})

	if upstreamMsg == "" {
		return nil, fmt.Errorf("upstream error: %d", resp.StatusCode)
	}
	return nil, newUpstreamError(fmt.Sprintf("upstream error: %d message=", resp.StatusCode), upstreamMsg, opaquestate.DigesterFromContext(ctx))
}

// compatErrorWriter is the signature for format-specific error writers used by
// the compat paths (Chat Completions and Anthropic Messages).
type compatErrorWriter func(c *gin.Context, statusCode int, errType, message string)

// handleCompatErrorResponse is the shared non-failover error handler for the
// Chat Completions and Anthropic Messages compat paths. It mirrors the logic of
// handleErrorResponse (passthrough rules, ShouldHandleErrorCode, rate-limit
// tracking, secondary failover) but delegates the final error write to the
// format-specific writer function.
func (s *OpenAIGatewayService) handleCompatErrorResponse(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	writeError compatErrorWriter,
	accountErrorAlreadyHandled bool,
	requestedModel ...string,
) (result *OpenAIForwardResult, forwardErr error) {
	return s.handleCompatErrorResponseWithFields(resp, c, account,
		func(c *gin.Context, status int, errType, _, _, message string) {
			writeError(c, status, errType, message)
		},
		accountErrorAlreadyHandled, requestedModel...)
}

func (s *OpenAIGatewayService) handleCompatErrorResponseWithFields(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	writeError func(c *gin.Context, status int, errType, code, param, message string),
	accountErrorAlreadyHandled bool,
	requestedModel ...string,
) (result *OpenAIForwardResult, forwardErr error) {
	body := s.readUpstreamErrorBody(resp)
	if rejection := classifyHTTPContinuationError(body); rejection != nil {
		noteLocalHTTPContinuationRejection(c, account, rejection)
		suppressHTTPStateRejectionRetry(c)
		writeError(c, rejection.Status, "invalid_request_error", rejection.Code, rejection.Param, rejection.Message)
		return nil, &OpenAIRequestRejectionError{rejection}
	}
	if rejection := upstreamEncryptedTerminalRejection(c.Request.Context(), s.redactAgentIdentitySensitiveBody(c.Request.Context(), account, body)); rejection != nil {
		suppressHTTPStateRejectionRetry(c)
		writeError(c, http.StatusBadRequest, "invalid_request_error", "encrypted_content_rejected", rejection.Param, rejection.rawUpstreamMessage())
		return nil, &OpenAIRequestRejectionError{rejection}
	}
	defer func() {
		s.noteOpenAITerminalRejection(c.Request.Context(), account, resp.StatusCode, resp.Header, body, forwardErr)
	}()
	body = s.redactAgentIdentitySensitiveBody(context.Background(), account, body)

	// cyber_policy：兼容路径（Chat Completions / Anthropic）以各自格式回写错误，
	// 不原样透传 responses 格式的 cyber body（否则对下游格式不合法）。cyber 是上游网络
	// 安全策略拦截，不冷却账号，故标记后直接以兼容格式回写错误并返回，跳过下方
	// handleOpenAIAccountUpstreamError（避免自定义 temp-unschedulable 规则误冷却）。
	if hit, code, cyberMsg := detectOpenAICyberPolicy(body); hit {
		MarkOpsCyberPolicy(c, CyberPolicyMark{
			Code:           code,
			Message:        cyberMsg,
			Body:           string(body),
			UpstreamStatus: resp.StatusCode,
		})
		setOpsUpstreamError(c, resp.StatusCode, cyberMsg, string(body))
		clientMsg := cyberMsg
		if clientMsg == "" {
			clientMsg = "Request blocked by upstream cyber-security policy"
		}
		writeError(c, resp.StatusCode, "invalid_request_error", "", "", clientMsg)
		if cyberMsg == "" {
			return nil, &OpenAIRequestRejectionError{fmt.Errorf("openai cyber_policy: %d", resp.StatusCode)}
		}
		return nil, &OpenAIRequestRejectionError{newUpstreamError("openai cyber_policy: ", cyberMsg, opaqueDiagnosticTenant(c))}
	}
	if account != nil && account.Platform == PlatformGrok && isGrokContentPolicyRejection(resp.StatusCode, body) {
		clientMsg := grokContentPolicyClientMessage(body)
		setOpsUpstreamError(c, resp.StatusCode, clientMsg, string(body))
		if classifyUpstreamHTTP(resp.StatusCode, resp.Header, body, clientMsg).ContentPolicy() {
			MarkOpsUpstreamContentPolicy(c)
		}
		MarkResponseCommitted(c)
		writeError(c, http.StatusForbidden, "invalid_request_error", "", "", clientMsg)
		return nil, &OpenAIRequestRejectionError{newUpstreamError("grok content policy rejection: ", clientMsg, opaqueDiagnosticTenant(c))}
	}

	upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(body))
	gatewayMessage := upstreamMsg == ""
	if gatewayMessage {
		upstreamMsg = fmt.Sprintf("Upstream error: %d", resp.StatusCode)
	}
	upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)

	var diagnostic opsBodyDiagnostic
	if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
		diagnostic = projectOpsBytesAtSource(body, opaqueDiagnosticTenant(c))
	}
	upstreamDetail := diagnostic.sample
	setOpsError(c, resp.StatusCode, upstreamMsg, upstreamDetail, gatewayMessage, diagnostic)
	markContentPolicy := func() {
		if classifyUpstreamHTTP(resp.StatusCode, resp.Header, body, upstreamMsg).ContentPolicy() {
			MarkOpsUpstreamContentPolicy(c)
		}
	}

	// Apply error passthrough rules
	if status, errType, errMsg, matched := applyErrorPassthroughRule(
		c, account.Platform, resp.StatusCode, body,
		http.StatusBadGateway, "api_error", "Upstream request failed",
	); matched {
		markContentPolicy()
		MarkResponseCommitted(c)
		writeError(c, status, errType, "", "", errMsg)
		if upstreamMsg == "" {
			upstreamMsg = errMsg
		}
		if upstreamMsg == "" {
			return nil, fmt.Errorf("upstream error: %d (passthrough rule matched)", resp.StatusCode)
		}
		return nil, newUpstreamError(fmt.Sprintf("upstream error: %d (passthrough rule matched) message=", resp.StatusCode), upstreamMsg, opaqueDiagnosticTenant(c))
	}

	// Check custom error codes — if the account does not handle this status,
	// return a generic error without exposing upstream details.
	if !account.ShouldHandleErrorCode(resp.StatusCode) {
		if !accountErrorAlreadyHandled {
			appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
				ProxyID:            opsUpstreamProxyID(account),
				ProxyName:          opsUpstreamProxyName(account),
				Platform:           account.Platform,
				AccountID:          account.ID,
				AccountName:        account.Name,
				UpstreamStatusCode: resp.StatusCode,
				UpstreamRequestID:  resp.Header.Get("x-request-id"),
				Kind:               "http_error",
				ResilienceCategory: opsHTTPResilienceCategory(resp.StatusCode, resp.Header, body, upstreamMsg),
				StateFamily:        string(openAIStateRejection(body, upstreamMsg).Family),
				Message:            upstreamMsg,
				GatewayMessage:     gatewayMessage,
				Detail:             upstreamDetail,
				bodyDiagnostic:     diagnostic,
				classificationBody: body,
				ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
			})
		}
		markContentPolicy()
		MarkResponseCommitted(c)
		writeError(c, http.StatusInternalServerError, "api_error", "", "", "Upstream gateway error")
		if upstreamMsg == "" {
			return nil, fmt.Errorf("upstream error: %d (not in custom error codes)", resp.StatusCode)
		}
		return nil, newUpstreamError(fmt.Sprintf("upstream error: %d (not in custom error codes) message=", resp.StatusCode), upstreamMsg, opaqueDiagnosticTenant(c))
	}

	// Track rate limits and decide whether to trigger secondary failover.
	var modelForCooldown string
	if len(requestedModel) > 0 {
		modelForCooldown = requestedModel[0]
	}
	shouldDisable := false
	if !accountErrorAlreadyHandled && (account == nil || account.Platform != PlatformGrok) {
		shouldDisable = s.handleOpenAIAccountUpstreamError(
			c.Request.Context(), account, resp.StatusCode, resp.Header, body, modelForCooldown,
		)
	}
	kind := "http_error"
	if shouldDisable {
		kind = "failover"
	}
	if !accountErrorAlreadyHandled {
		appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
			ProxyID:            opsUpstreamProxyID(account),
			ProxyName:          opsUpstreamProxyName(account),
			Platform:           account.Platform,
			AccountID:          account.ID,
			AccountName:        account.Name,
			UpstreamStatusCode: resp.StatusCode,
			UpstreamRequestID:  resp.Header.Get("x-request-id"),
			Kind:               kind,
			ResilienceCategory: opsHTTPResilienceCategory(resp.StatusCode, resp.Header, body, upstreamMsg),
			StateFamily:        string(openAIStateRejection(body, upstreamMsg).Family),
			Message:            upstreamMsg,
			GatewayMessage:     gatewayMessage,
			Detail:             upstreamDetail,
			bodyDiagnostic:     diagnostic,
			classificationBody: body,
			ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
		})
	}
	if shouldDisable {
		return nil, &UpstreamFailoverError{
			StatusCode:             resp.StatusCode,
			ResponseBody:           body,
			RetryableOnSameAccount: false,
		}
	}

	markContentPolicy()
	MarkResponseCommitted(c)

	// Map status code to error type and write response
	errType := "api_error"
	switch {
	case resp.StatusCode == 400:
		errType = "invalid_request_error"
	case resp.StatusCode == 404:
		errType = "not_found_error"
	case resp.StatusCode == 429:
		errType = "rate_limit_error"
	case resp.StatusCode >= 500:
		errType = "api_error"
	}

	if resp.StatusCode == http.StatusRequestTimeout || resp.StatusCode == http.StatusConflict ||
		resp.StatusCode == http.StatusUnprocessableEntity || isToolHistoryUpstreamClientError(resp.StatusCode, body) {
		errType, code, param, message := upstreamClientErrorFields(resp.StatusCode, body, SanitizeUpstreamErrorMessage(upstreamMsg))
		writeError(c, resp.StatusCode, errType, code, param, message)
	} else {
		writeError(c, resp.StatusCode, errType, "", "", upstreamMsg)
	}
	err := newUpstreamError(fmt.Sprintf("upstream error: %d ", resp.StatusCode), upstreamMsg, opaqueDiagnosticTenant(c))
	if isOpenAIDeterministicClientError(resp.StatusCode) && classifyUpstreamHTTP(resp.StatusCode, resp.Header, body, upstreamMsg).Category == resilience.CategoryClientError {
		return nil, &OpenAIRequestRejectionError{err}
	}
	return nil, err
}
