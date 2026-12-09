package handler

import (
	"context"
	"errors"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/ip"
	middleware2 "github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/tidwall/gjson"
	"go.uber.org/zap"
)

// Responses handles OpenAI Responses API endpoint for Anthropic platform groups.
// POST /v1/responses
// This converts Responses API requests to Anthropic format, forwards to Anthropic
// upstream, and converts responses back to Responses format.
func (h *GatewayHandler) Responses(c *gin.Context) {
	streamStarted := false

	requestStart := time.Now()

	apiKey, ok := middleware2.GetAPIKeyFromContext(c)
	if !ok {
		h.responsesErrorResponse(c, http.StatusUnauthorized, "authentication_error", service.MarkOpsGatewayTerminalError(c, "Invalid API key"))
		return
	}

	subject, ok := middleware2.GetAuthSubjectFromContext(c)
	if !ok {
		h.responsesErrorResponse(c, http.StatusInternalServerError, "api_error", service.MarkOpsGatewayTerminalError(c, "User context not found"))
		return
	}
	reqLog := requestLogger(
		c,
		"handler.gateway.responses",
		zap.Int64("user_id", subject.UserID),
		zap.Int64("api_key_id", apiKey.ID),
		zap.Any("group_id", apiKey.GroupID),
	)

	// Read request body
	body, err := readLenientJSONRequestBodyWithPrealloc(c.Request, h.cfg)
	if err != nil {
		writeRequestBodyReadFailure(c, reqLog, err, service.PreOutputProtocolResponses)
		return
	}

	if len(body) == 0 {
		h.responsesErrorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, "Request body is empty"))
		return
	}

	setOpsRequestContext(c, "", false)

	// Validate JSON
	if !gjson.ValidBytes(body) {
		logRequestBodyParseFailure(reqLog, body, nil)
		h.responsesErrorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, "Failed to parse request body"))
		return
	}

	// Extract model and stream using gjson (like OpenAI handler)
	if err := service.UnsupportedBackground(body); err != nil {
		service.WriteBackgroundError(c, err)
		return
	}
	modelResult := gjson.GetBytes(body, "model")
	if !modelResult.Exists() || modelResult.Type != gjson.String || modelResult.String() == "" {
		h.responsesErrorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, "model is required"))
		return
	}
	reqModel := modelResult.String()
	bindRequestedReasoningEffort(c, body, reqModel)
	ensureCompositeTargetPlatform(c, apiKey, reqModel)
	_, _, _ = applyOpenAIReasoningEffortPolicyForRequest(c, apiKey, body)
	if !compositeTargetPlatformResolved(c, apiKey, reqModel) {
		h.responsesErrorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, "Model is not supported by composite groups"))
		return
	}
	if rejectSystemOneOnlyPlatform(c, apiKey, h.responsesErrorResponse) {
		return
	}
	reqStream, ok := parseOpenAICompatibleStream(body)
	if !ok {
		h.responsesErrorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, invalidStreamFieldTypeMessage))
		return
	}
	reqLog = reqLog.With(zap.String("model", reqModel), zap.Bool("stream", reqStream))

	c.Request = c.Request.WithContext(service.WithAnthropicCompatRequest(c.Request.Context(), subject.UserID, apiKey.ID, body, "responses", service.ExtractClientSessionID(c), c.Request.Header, c.Writer.Header().Get("X-Request-ID")))
	c.Request = c.Request.WithContext(h.gatewayService.WithClaudeCacheFallbackRequest(c.Request.Context(), apiKey, body))
	c.Request = c.Request.WithContext(service.WithRequestReplaySafety(c.Request.Context(), body, false))
	setOpsRequestContext(c, reqModel, reqStream)
	installResilienceRetryAdvice(c, h.gatewayService, apiKey, reqModel)
	setOpsEndpointContext(c, "", int16(service.RequestTypeFromLegacy(reqStream, false)))
	requestCtx := c.Request.Context()
	// 定价上下文无条件装配：/v1/responses 是 token 计费端点，声明生图工具的
	// 混合请求同样按 token 计费（外加图片部分），其 token 利润保护不因请求体
	// 里的任何工具声明（含 Codex 被动 image_gen namespace）而关闭。生图意图
	// 仅用于能力路由与图片计费；独立图片/视频端点才在利润门范围之外。
	requestCtx, pricingAt := service.WithGatewayTokenRequestPricing(requestCtx)
	if service.IsImageGenerationIntentForPlatform("/v1/responses", reqModel, body, openAICompatibleRequestPlatform(c.Request.Context(), apiKey)) {
		requestCtx = service.WithOpenAIImageGenerationIntent(requestCtx)
	}
	c.Request = c.Request.WithContext(requestCtx)

	// 解析渠道级模型映射
	channelMapping, _ := h.gatewayService.ResolveChannelMappingAndRestrict(requestCtx, apiKey.GroupID, reqModel)
	requestCtx = service.WithAnthropicCompatDispatchModel(requestCtx, channelMapping.MappedModel)
	c.Request = c.Request.WithContext(requestCtx)

	// Claude Code only restriction: /v1/responses is never a Claude Code
	// endpoint. With a fallback group the request continues and account selection
	// (checkClaudeCodeRestriction) schedules it in the fallback group; without one
	// it is rejected here.
	if apiKey.Group != nil && apiKey.Group.ClaudeCodeOnly && apiKey.Group.FallbackGroupID == nil {
		h.responsesErrorResponse(c, http.StatusForbidden, "permission_error",
			service.MarkOpsGatewayTerminalError(c, "This group is restricted to Claude Code clients (/v1/messages only)"))
		return
	}

	if decision := h.checkSecurityAudit(c, reqLog, apiKey, subject, service.ContentModerationProtocolOpenAIResponses, reqModel, body); decision != nil && !decision.AllowNextStage {
		h.responsesSecurityAuditError(c, decision)
		return
	}

	// Error passthrough binding
	if h.errorPassthroughService != nil {
		service.BindErrorPassthroughService(c, h.errorPassthroughService)
	}

	subscription, _ := middleware2.GetSubscriptionFromContext(c)

	service.SetOpsLatencyMs(c, service.OpsAuthLatencyMsKey, time.Since(requestStart).Milliseconds())

	userReleaseFunc, err := h.concurrencyHelper.AcquireUserSlotWithWait(c, subject.UserID, subject.Concurrency, reqStream, &streamStarted)
	if err != nil {
		reqLog.Warn("gateway.responses.user_slot_acquire_failed", zap.Error(err))
		h.handleConcurrencyError(c, err, "user", streamStarted)
		return
	}
	userReleaseFunc = wrapReleaseOnDone(c.Request.Context(), userReleaseFunc)
	if userReleaseFunc != nil {
		defer userReleaseFunc()
	}

	// 2. Re-check billing
	if err := h.billingCacheService.CheckBillingEligibility(requestCtx, apiKey.User, apiKey, apiKey.Group, subscription, service.QuotaPlatform(requestCtx, apiKey)); err != nil {
		reqLog.Info("gateway.responses.billing_check_failed", zap.Error(err))
		status, code, message, retryAfter := billingErrorDetails(c, err)
		if retryAfter > 0 {
			c.Header("Retry-After", strconv.Itoa(retryAfter))
		}
		h.responsesErrorResponse(c, status, code, message)
		return
	}

	// 余额模式在途预留：防止并发请求在预检时看到同一份余额而集体透支。
	inflightEstimate, estimateErr := tokenInflightEstimateForProtocol(reqModel, body, "responses")
	if estimateErr != nil {
		handleUnsupportedProtocolConversion(c, estimateErr, "responses", false)
		return
	}
	inflightRelease, err := reserveInflightBalance(c, h.billingCacheService, h.gatewayService, apiKey, subscription, inflightEstimate)
	if err != nil {
		reqLog.Info("gateway.responses.inflight_reservation_rejected", zap.Error(err))
		status, code, message, retryAfter := billingErrorDetails(c, err)
		if retryAfter > 0 {
			c.Header("Retry-After", strconv.Itoa(retryAfter))
		}
		h.responsesErrorResponse(c, status, code, message)
		return
	}
	defer inflightRelease()

	// Parse request for session hash
	bodyRef := service.NewRequestBodyRef(body)
	parsedReq, _ := service.ParseGatewayRequest(bodyRef, "responses")
	if parsedReq == nil {
		parsedReq = &service.ParsedRequest{Model: reqModel, Stream: reqStream, Body: bodyRef}
	}
	parsedReq.GroupID = apiKey.GroupID
	parsedReq.SessionContext = &service.SessionContext{
		ClientIP:  ip.GetClientIP(c),
		UserAgent: c.GetHeader("User-Agent"),
		APIKeyID:  apiKey.ID,
	}
	sessionHash, sessionSource := h.gatewayService.GenerateSessionHashWithSource(parsedReq)
	service.NoteSessionSource(c, sessionSource)
	requestCtx = service.WithAnthropicCompatSessionHash(c.Request.Context(), sessionHash)
	c.Request = c.Request.WithContext(requestCtx)

	defer beginGatewayRequestWithScope(c, func() *service.APIKey { return apiKey }, reqModel, reqStream, h.gatewayService, resilience.GatewayRequestScopeText)()

	// 3. Account selection + failover loop
	fs := NewFailoverState(h.maxAccountSwitches, false)

	// xy2api resilience: the pre-output heartbeat ends with the request (design §7.2).
	defer stopPreOutputKeepalive(c)
	for {
		if failoverClientGone(c) {
			return
		}
		requestCtx = beginStickySelection(c)
		selection, err := h.gatewayService.SelectAccountWithLoadAwareness(requestCtx, apiKey.GroupID, sessionHash, reqModel, fs.FailedAccountIDs, "", int64(0))
		if err != nil {
			if failoverClientGone(c) {
				recordSelectionExhausted(c.Request.Context())
				reqLog.Info("gateway.responses.account_select_aborted_client_disconnected", zap.Error(err))
				return
			}
			if fs.localSelectionExhaustion() {
				recordSelectionExhausted(c.Request.Context())
				cls := classifyNoAccountErrorFromGin(c, h.gatewayService, apiKey, reqModel, reqModel, effectiveAPIKeyPlatform(c, apiKey), err)
				cls = classifySelectionFailureError(err, cls)
				if !cls.ModelNotFound {
					markOpsRoutingCapacityLimitedIfNoAvailable(c, err)
				}
				message := cls.Message
				if !cls.ModelNotFound {
					message = "No available accounts: " + err.Error()
				}
				h.responsesErrorResponse(c, cls.Status, cls.ErrType, message)
				return
			}
			action := fs.HandleSelectionExhausted(requestCtx)
			switch action {
			case FailoverContinue:
				continue
			case FailoverCanceled:
				failoverClientGone(c)
				return
			default:
				if fs.LastFailoverErr != nil {
					h.handleResponsesFailoverExhausted(c, fs.LastFailoverErr, streamStarted)
				} else {
					h.responsesErrorResponse(c, http.StatusBadGateway, "server_error", service.MarkOpsGatewayTerminalError(c, "All available accounts exhausted"))
				}
				return
			}
		}
		account := selection.Account
		setOpsSelectedAccount(c, account.ID, account.Platform)

		// 4. Acquire account concurrency slot
		accountReleaseFunc := selection.ReleaseFunc
		if !selection.Acquired {
			if selection.WaitPlan == nil {
				markOpsRoutingCapacityLimited(c)
				h.responsesErrorResponse(c, http.StatusServiceUnavailable, "api_error", service.MarkOpsGatewayTerminalError(c, "No available accounts"))
				return
			}
			accountReleaseFunc, err = h.concurrencyHelper.AcquireAccountSlotWithWaitTimeout(
				c,
				account.ID,
				selection.WaitPlan.MaxConcurrency,
				selection.WaitPlan.Timeout,
				reqStream,
				&streamStarted,
			)
			if err != nil {
				reqLog.Warn("gateway.responses.account_slot_acquire_failed", zap.Int64("account_id", account.ID), zap.Error(err))
				h.handleConcurrencyError(c, err, "account", streamStarted)
				return
			}
		}
		// 终检与准入后绑定必须使用选号结果携带的门：门安装在调度栈的局部
		// ctx 上（composite/fallback 还可能解析出与入口分组不同的门），直接用
		// requestCtx 会退化为空操作。
		admissionCtx := service.ContextWithSelectionProfitGate(requestCtx, selection)
		latest, vetoed, reason := fs.admitGatewaySlot(admissionCtx, h.gatewayService, selection, accountReleaseFunc, nil)
		if latest == nil {
			reqLog.Debug("gateway.account_ineligible_after_wait", zap.Int64("account_id", account.ID), zap.String("reason", reason))
			continue
		}
		if vetoed {
			reqLog.Debug("gateway.responses.account_slot_profit_vetoed", zap.Int64("account_id", account.ID), zap.String("reason", reason))
			if fs.RecordProfitVeto(account.ID) == FailoverExhausted {
				reqLog.Warn("gateway.responses.profit_veto_attempts_exhausted", zap.Int("profit_veto_count", fs.ProfitVetoCount()))
				h.responsesErrorResponse(c, http.StatusServiceUnavailable, "api_error", service.MarkOpsGatewayTerminalError(c, profitVetoExhaustedMessage))
				return
			}
			continue
		}
		account = latest
		selection.Account = latest
		if selection.ProfitGateActive() {
			if err := h.gatewayService.BindStickySessionAfterProfitAdmission(admissionCtx, apiKey.GroupID, sessionHash, account.ID); err != nil {
				reqLog.Warn("gateway.responses.bind_sticky_session_after_profit_admission_failed", zap.Int64("account_id", account.ID), zap.Error(err))
			}
		}
		accountReleaseFunc = wrapReleaseOnDone(c.Request.Context(), accountReleaseFunc)

		// 5. Forward request
		// xy2api resilience: delayed pre-output heartbeat for CDN-fronted streams (design §7.2).
		armPreOutputKeepalive(c, service.PreOutputProtocolResponses, reqStream, account)
		writerSizeBeforeForward := service.OpenAICompactKeepaliveAdjustedWrittenSize(c)
		forwardBody := body
		if channelMapping.Mapped {
			forwardBody = h.gatewayService.ReplaceModelInBody(body, channelMapping.MappedModel)
		}
		var result *service.ForwardResult
		setActualUpstreamEndpoint(c, "")
		if shouldUseAntigravityCompat(account) {
			if h.antigravityGatewayService == nil {
				h.responsesErrorResponse(c, http.StatusBadGateway, "upstream_error", service.MarkOpsGatewayTerminalError(c, "Antigravity compatibility service is not configured"))
				if accountReleaseFunc != nil {
					accountReleaseFunc()
				}
				return
			}
			setActualUpstreamEndpoint(c, EndpointAntigravityGenerateContent)
			result, err = h.antigravityGatewayService.ForwardAsResponses(requestCtx, c, account, forwardBody, parsedReq)
		} else if account.Platform == service.PlatformGemini && !account.GeminiResponsesUsesAnthropic() {
			if h.geminiCompatService == nil {
				h.responsesErrorResponse(c, http.StatusBadGateway, "upstream_error", service.MarkOpsGatewayTerminalError(c, "Gemini compatibility service is not configured"))
				if accountReleaseFunc != nil {
					accountReleaseFunc()
				}
				return
			}
			result, err = h.geminiCompatService.ForwardAsResponses(requestCtx, c, account, forwardBody)
		} else {
			result, err = h.gatewayService.ForwardAsResponses(requestCtx, c, account, forwardBody, parsedReq)
		}

		recordGatewayForwardUsage(c, result)
		recordForwardRecovery(c, err, result != nil && result.ClientDisconnect, result != nil)
		if accountReleaseFunc != nil {
			accountReleaseFunc()
		}

		if err != nil {
			if handleUnsupportedProtocolConversion(c, err, "responses", streamStarted) {
				return
			}
			if errors.Is(err, service.ErrNoAvailableAccounts) {
				fs.FailedAccountIDs[account.ID] = struct{}{}
				continue
			}
			var failoverErr *service.UpstreamFailoverError
			if errors.As(err, &failoverErr) {
				// Can't failover if streaming content already sent
				if service.OpenAICompactKeepaliveAdjustedWrittenSize(c) != writerSizeBeforeForward {
					h.handleResponsesFailoverExhausted(c, failoverErr, true)
					return
				}
				action := fs.HandleFailoverError(requestCtx, h.gatewayService, account.ID, account.Platform, account.GetPoolModeRetryCount(), failoverErr)
				switch action {
				case FailoverContinue:
					continue
				case FailoverExhausted:
					h.handleResponsesFailoverExhausted(c, fs.LastFailoverErr, streamStarted)
					return
				case FailoverCanceled:
					failoverClientGone(c)
					return
				}
			}
			// xy2api resilience: a client that left before any output is a
			// cancellation, not a forward failure (review DELTA-P2-3).
			if result == nil && (errors.Is(err, context.Canceled) || errors.Is(err, service.ErrGatewayConvertClientGone)) {
				failoverClientGone(c)
				reqLog.Info("gateway.responses.client_disconnected", zap.Int64("account_id", account.ID), zap.Error(err))
				return
			}
			upstreamErrorAlreadyCommunicated := gatewayForwardErrorAlreadyCommunicated(c, writerSizeBeforeForward, err)
			wroteFallback := false
			if !upstreamErrorAlreadyCommunicated {
				wroteFallback = h.ensureForwardErrorResponse(c, streamStarted)
			}
			reqLog.Error("gateway.responses.forward_failed",
				zap.Int64("account_id", account.ID),
				zap.Bool("fallback_error_response_written", wroteFallback),
				zap.Bool("upstream_error_response_already_written", upstreamErrorAlreadyCommunicated),
				zap.Error(err),
			)
			// xy2api resilience (review DELTA-P1-1): a stream that broke after
			// output returns its partial result; its usage, already metered by
			// the upstream, is recorded below as on success (#5148). Failover
			// errors carry no result, so nothing is billed twice.
			if result == nil {
				return
			}
		}

		// 6. Record usage
		userAgent := c.GetHeader("User-Agent")
		clientIP := ip.GetClientIP(c)
		requestPayloadHash := service.HashUsageRequestPayload(body)
		inboundEndpoint := GetInboundEndpoint(c)
		upstreamEndpoint := GetUpstreamEndpoint(c, account.Platform)

		quotaPlatform := service.QuotaPlatform(c.Request.Context(), apiKey)
		sessionID := service.ExtractClientSessionID(c)
		stampForwardRequestedReasoningEffort(result, service.RequestedReasoningEffortFromContext(c.Request.Context()))
		h.submitUsageRecordTask(c.Request.Context(), func(ctx context.Context) {
			if err := h.gatewayService.RecordUsage(ctx, &service.RecordUsageInput{
				Result:             result,
				QuotaPlatform:      quotaPlatform,
				APIKey:             apiKey,
				User:               apiKey.User,
				Account:            account,
				Subscription:       subscription,
				PricingAt:          pricingAt,
				InboundEndpoint:    inboundEndpoint,
				UpstreamEndpoint:   upstreamEndpoint,
				UserAgent:          userAgent,
				IPAddress:          clientIP,
				RequestPayloadHash: requestPayloadHash,
				APIKeyService:      h.apiKeyService,
				SessionID:          sessionID,
				ChannelUsageFields: clientRequestedUsageFields(c, channelMapping, reqModel, result.UpstreamModel),
			}); err != nil {
				reqLog.Error("gateway.responses.record_usage_failed",
					zap.Int64("account_id", account.ID),
					zap.Error(err),
				)
			}
		})
		return
	}
}

// responsesErrorResponse writes an error in OpenAI Responses API format.
func (h *GatewayHandler) responsesErrorResponse(c *gin.Context, status int, code, message string) {
	errType, explicitCode, message := resilienceTranslateError(c, status, code, "", message)
	// Preserve the existing JSON code; only a capped turn changes its outcome.
	if c.GetBool(ginKeyResilienceTurnCapped) {
		code = explicitCode
	}
	// A queue ping commits HTTP 200 before billing is rechecked. Finish the
	// inbound protocol even when resilience switches are off.
	if c.Writer.Written() {
		service.MarkOpsStreamError(c, code, message, status)
		writeResponsesFailedSSEWithOpeningStatus(c, status, errType, explicitCode, message, gatewayStreamHasOnlyHeartbeats(c))
		return
	}
	if !beginResilienceTerminal(c) {
		return
	}
	c.JSON(status, gin.H{
		"error": gin.H{
			"code":    code,
			"message": message,
		},
	})
}

// handleResponsesFailoverExhausted writes a failover-exhausted error in Responses format.
func (h *GatewayHandler) handleResponsesFailoverExhausted(c *gin.Context, lastErr *service.UpstreamFailoverError, streamStarted bool) {
	if c.GetBool(ginKeyResilienceFinalized) {
		return
	}
	if message, matched := inferenceNotFoundExhaustedMessage(c, lastErr); matched {
		if streamStarted {
			service.MarkOpsStreamError(c, "model_not_found", message, http.StatusNotFound)
			if !service.ProtocolTerminalClaimed(c) {
				writeResponsesFailedSSEWithOpeningStatus(c, http.StatusNotFound, "invalid_request_error", "model_not_found", message, gatewayStreamHasOnlyHeartbeats(c))
			}
		} else {
			h.responsesErrorResponse(c, http.StatusNotFound, "model_not_found", message)
		}
		return
	}
	if handleOpenAIRequestRejectionExhausted(c, lastErr, streamStarted, true, func(status int, message string, _ bool) {
		service.MarkOpsStreamError(c, "invalid_request_error", message, status)
		writeResponsesFailedSSEWithOpeningStatus(c, status, "invalid_request_error", "", message, gatewayStreamHasOnlyHeartbeats(c))
	}) {
		return
	}
	statusCode := http.StatusBadGateway
	if lastErr != nil && lastErr.StatusCode > 0 {
		statusCode = lastErr.StatusCode
	}
	status, code, message := statusCode, "server_error", service.MarkOpsGatewayTerminalError(c, "All available accounts exhausted")
	if lastErr != nil && lastErr.IsCredentialFailure() {
		status, message = credentialFailoverClientResponse(c, lastErr)
	} else if lastErr != nil && lastErr.IsOpenAICapacityShed() && strings.TrimSpace(lastErr.ClientMessage) != "" {
		status = lastErr.ClientStatusCode
		if status <= 0 {
			status = http.StatusServiceUnavailable
		}
		message = lastErr.ClientMessage
	} else if lastErr != nil && service.IsOpenAISilentRefusalErrorBody(lastErr.ResponseBody) {
		service.SetOpsGatewayUpstreamError(c, statusCode, service.OpenAISilentRefusalClientMessage())
		status, code, message = http.StatusBadGateway, "upstream_error", service.MarkOpsGatewayTerminalError(c, service.OpenAISilentRefusalClientMessage())
	} else if lastErr != nil && statusCode == http.StatusTooManyRequests {
		status, code, message = http.StatusTooManyRequests, "rate_limit_error", service.MarkOpsGatewayTerminalError(c, "All available accounts are currently rate-limited. Please retry later.")
	}
	// xy2api resilience: a content-safety refusal is the client's 400.
	if msg, rejected := resilienceContentRejection(c, lastErr); rejected {
		status, code, message = http.StatusBadRequest, codeContentPolicyViolation, msg
	}
	if service.ProtocolTerminalClaimed(c) {
		service.MarkOpsStreamError(c, code, message, status)
		return
	}
	if writePostOutputExhaustion(c, service.PreOutputProtocolResponses, status, code, "", message, streamStarted) {
		return
	}
	if lastErr != nil {
		copyFailoverRetryAfter(c, lastErr.StatusCode, lastErr.ResponseHeaders)
	}
	status = applyExhaustedRetryHint(c, h.gatewayService, status)
	if streamStarted {
		// Committed content still needs a terminal. The shared writer prevents
		// a second failure after an already delivered terminal.
		service.MarkOpsStreamError(c, code, message, status)
		if c != nil && c.Writer != nil && !service.ProtocolTerminalClaimed(c) {
			errType, explicitCode, translatedMessage := resilienceTranslateError(c, status, code, "", message)
			writeResponsesFailedSSEWithOpeningStatus(c, status, errType, explicitCode, translatedMessage, gatewayStreamHasOnlyHeartbeats(c))
		}
		return
	}
	h.responsesErrorResponse(c, status, code, message)
}
