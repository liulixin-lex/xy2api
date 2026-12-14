package handler

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	pkghttputil "github.com/liulixin-lex/xy2api/internal/pkg/httputil"
	"github.com/liulixin-lex/xy2api/internal/pkg/ip"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai_compat"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	middleware2 "github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/tidwall/gjson"
	"go.uber.org/zap"
)

// ChatCompletions handles OpenAI Chat Completions API requests.
// POST /v1/chat/completions
func (h *OpenAIGatewayHandler) ChatCompletions(c *gin.Context) {
	defer func() { service.FinishSchedAttemptAtHandlerExit(c.Request.Context()) }()
	streamStarted := false
	defer h.recoverResponsesPanic(c, &streamStarted)

	requestStart := time.Now()

	apiKey, ok := middleware2.GetAPIKeyFromContext(c)
	if !ok {
		h.errorResponse(c, http.StatusUnauthorized, "authentication_error", service.MarkOpsGatewayTerminalError(c, "Invalid API key"))
		return
	}

	subject, ok := middleware2.GetAuthSubjectFromContext(c)
	if !ok {
		h.errorResponse(c, http.StatusInternalServerError, "api_error", service.MarkOpsGatewayTerminalError(c, "User context not found"))
		return
	}
	reqLog := requestLogger(
		c,
		"handler.openai_gateway.chat_completions",
		zap.Int64("user_id", subject.UserID),
		zap.Int64("api_key_id", apiKey.ID),
		zap.Any("group_id", apiKey.GroupID),
	)

	if !h.ensureResponsesDependencies(c, reqLog) {
		return
	}

	rawBody, err := pkghttputil.ReadRequestBodyWithPrealloc(c.Request)
	if err != nil {
		writeRequestBodyReadFailure(c, reqLog, err, service.PreOutputProtocolChat)
		return
	}
	service.RememberOpaqueMarkerIngress(c, rawBody)
	// Chat can forward a native Responses input, so it takes the fco_compat
	// snapshot from the bytes the handler read, before lenient normalization,
	// too. Before this point only the composite model mapping may have changed
	// the body, and only its model field.
	c.Request = c.Request.WithContext(service.WithOpenAIFCOCompatIngressSnapshot(c.Request.Context(), rawBody))
	body, err := pkghttputil.NormalizeLenientJSONRequestBody(rawBody, gatewayMaxBodySize(h.cfg))
	if err == nil {
		body, err = pkghttputil.NormalizeInferenceStream(body)
	}
	if err == nil {
		body, err = pkghttputil.NormalizeContinuationControl(body)
	}
	if err != nil {
		writeRequestBodyReadFailure(c, reqLog, err, service.PreOutputProtocolChat)
		return
	}
	if len(body) == 0 {
		h.errorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, "Request body is empty"))
		return
	}

	if !gjson.ValidBytes(body) {
		logRequestBodyParseFailure(reqLog, body, nil)
		h.errorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, "Failed to parse request body"))
		return
	}

	modelResult := gjson.GetBytes(body, "model")
	if !modelResult.Exists() || modelResult.Type != gjson.String || modelResult.String() == "" {
		h.errorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, "model is required"))
		return
	}
	reqModel := modelResult.String()
	ensureCompositeTargetPlatform(c, apiKey, reqModel)
	if !openAICompatibleTextTargetAllowed(c, apiKey, reqModel) {
		h.errorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, "Model is not supported by this OpenAI-compatible endpoint for composite groups"))
		return
	}
	if cappedBody, changed, err := applyOpenAIReasoningEffortPolicyForRequest(c, apiKey, body); err != nil {
		respondOpenAIReasoningEffortPolicyError(c, err, h.errorResponse)
		return
	} else if changed {
		body = cappedBody
	}
	if err := service.UnsupportedBackground(body); err != nil {
		service.WriteBackgroundError(c, err)
		return
	}
	reqStream, ok := parseOpenAICompatibleStream(body)
	if !ok {
		h.errorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, invalidStreamFieldTypeMessage))
		return
	}
	c.Request = c.Request.WithContext(service.WithOpenAITierInput(c.Request.Context(), body, service.APIProtocolChatCompletions, ""))
	if _, err := service.ValidateOpenAIServiceTierField(body); err != nil {
		h.errorResponse(c, http.StatusBadRequest, "invalid_request_error", err.Error())
		return
	}
	if service.IsGPTImageGenerationModel(reqModel) {
		h.errorResponse(c, http.StatusBadRequest, "invalid_request_error", service.MarkOpsGatewayTerminalError(c, "This model is not supported on the Chat Completions endpoint"))
		return
	}

	reqLog = reqLog.With(zap.String("model", reqModel), zap.Bool("stream", reqStream))

	c.Request = c.Request.WithContext(service.WithRequestReplaySafety(c.Request.Context(), body, false))
	c.Request = c.Request.WithContext(service.WithOpenAIConversionRetry(c.Request.Context()))
	c.Request = c.Request.WithContext(service.WithOpenAIEncryptedContentMigrationGuard(c.Request.Context(), body))
	imageIntent := service.IsExplicitImageGenerationIntent("/v1/chat/completions", reqModel, body)
	var chatParent *service.OpenAIHTTPParent
	chatParentID := ""
	chatCapability := service.OpenAIEndpointCapabilityChatCompletions
	if !gjson.GetBytes(body, "messages").Exists() && gjson.GetBytes(body, "input").Exists() && service.OpenAIResponsesNativeRequirement(body) != "" {
		chatCapability = service.OpenAIEndpointCapabilityResponses
	}
	if previous := strings.TrimSpace(gjson.GetBytes(body, "previous_response_id").String()); previous != "" && !gjson.GetBytes(body, "messages").Exists() && gjson.GetBytes(body, "input").Exists() {
		var err error
		chatParent, err = h.resolveAndBindHTTPParent(c, apiKey, subject.UserID, previous)
		chatParentID = previous
		if err != nil || chatParent == nil {
			service.WriteTargetProtocolError(c, service.PreOutputProtocolChat, http.StatusBadRequest, "invalid_request_error", "previous_response_owner_mismatch", "previous_response_id", service.MarkOpsGatewayTerminalError(c, "previous_response_id is not available for this user"))
			return
		}
	}
	// Responses-shaped Chat requests can forward the original continuation ID.
	if imageIntent || strings.TrimSpace(gjson.GetBytes(body, "previous_response_id").String()) != "" &&
		!gjson.GetBytes(body, "messages").Exists() && gjson.GetBytes(body, "input").Exists() {
		c.Request = c.Request.WithContext(service.WithOpenAITransferProtected(c.Request.Context()))
	}
	setOpsRequestContext(c, reqModel, reqStream)
	installResilienceRetryAdvice(c, h.gatewayService, apiKey, reqModel)
	if !imageIntent {
		c.Request = c.Request.WithContext(resilience.WithCapabilityRequest(c.Request.Context(), resilience.CapabilityProtocolChat, reqStream))
	}
	setOpsEndpointContext(c, "", int16(service.RequestTypeFromLegacy(reqStream, false)))

	if decision := h.checkSecurityAudit(c, reqLog, apiKey, subject, service.ContentModerationProtocolOpenAIChat, reqModel, body); decision != nil && !decision.AllowNextStage {
		h.openAISecurityAuditError(c, decision)
		return
	}
	if h.rejectIfCyberSessionBlocked(c, apiKey, body, reqModel, cyberBlockFormatChat) {
		return
	}

	// 解析渠道级模型映射
	channelMapping, _ := h.gatewayService.ResolveChannelMappingAndRestrict(c.Request.Context(), apiKey.GroupID, reqModel)
	forwardModel := openAIChannelForwardModel(channelMapping, reqModel)
	c.Request = c.Request.WithContext(service.WithChatRequestRequirementFromBody(c.Request.Context(), body, forwardModel))

	if h.errorPassthroughService != nil {
		service.BindErrorPassthroughService(c, h.errorPassthroughService)
	}

	subscription, _ := middleware2.GetSubscriptionFromContext(c)
	requestPlatform := openAICompatibleRequestPlatform(c.Request.Context(), apiKey)

	service.SetOpsLatencyMs(c, service.OpsAuthLatencyMsKey, time.Since(requestStart).Milliseconds())
	routingStart := time.Now()
	resilience.StateFrom(c.Request.Context()).BeginDispatchPhase("user_admission_ms", routingStart)

	userReleaseFunc, acquired := h.acquireResponsesUserSlot(c, subject.UserID, subject.Concurrency, reqStream, &streamStarted, reqLog)
	if !acquired {
		return
	}
	if userReleaseFunc != nil {
		defer userReleaseFunc()
	}

	if err := h.billingCacheService.CheckBillingEligibility(c.Request.Context(), apiKey.User, apiKey, apiKey.Group, subscription, service.QuotaPlatform(c.Request.Context(), apiKey)); err != nil {
		reqLog.Info("openai_chat_completions.billing_eligibility_check_failed", zap.Error(err))
		status, code, message, retryAfter := billingErrorDetails(c, err)
		if retryAfter > 0 {
			c.Header("Retry-After", strconv.Itoa(retryAfter))
		}
		h.handleStreamingAwareError(c, status, code, message, streamStarted)
		return
	}

	// 余额模式在途预留：防止并发请求在预检时看到同一份余额而集体透支。
	inflightEstimate, estimateErr := tokenInflightEstimateForProtocol(reqModel, body, "chat")
	if estimateErr != nil {
		handleUnsupportedProtocolConversion(c, estimateErr, "chat", false)
		return
	}
	inflightRelease, err := reserveInflightBalance(c, h.billingCacheService, h.gatewayService, apiKey, subscription, inflightEstimate)
	if err != nil {
		reqLog.Info("openai_chat_completions.inflight_reservation_rejected", zap.Error(err))
		status, code, message, retryAfter := billingErrorDetails(c, err)
		if retryAfter > 0 {
			c.Header("Retry-After", strconv.Itoa(retryAfter))
		}
		h.handleStreamingAwareError(c, status, code, message, streamStarted)
		return
	}
	defer inflightRelease()

	sessionHash := h.gatewayService.GenerateSessionHash(c, body)
	c.Request = c.Request.WithContext(service.WithOpenAITerminalRejectionScope(c.Request.Context(), c, body))
	promptCacheKey := h.gatewayService.ExtractSessionID(c, body)

	maxAccountSwitches := h.maxAccountSwitches
	switchCount := 0
	profitVetoCount := 0
	failedAccountIDs := make(map[int64]struct{})
	sameAccountRetryCount := make(map[int64]int)
	var lastFailoverErr *service.UpstreamFailoverError
	var conversionFailure *service.UpstreamFailoverError
	var oauth429FailoverState service.OpenAIOAuth429FailoverState

	// 分组利润控制：chat completions 文本入口请求级装门并固定 pricingAt。
	ccPricingCtx, pricingAt := h.gatewayService.WithOpenAIRequestPricingContext(c.Request.Context(), apiKey.GroupID)
	c.Request = c.Request.WithContext(ccPricingCtx)

	// xy2api resilience: the pre-output heartbeat ends with the request (design §7.2).
	defer stopPreOutputKeepalive(c)
	defer beginGatewayRequestWithScope(c, func() *service.APIKey { return apiKey }, reqModel, reqStream, h.gatewayService, openAIResponsesRequestScope(imageIntent))()

	for {
		if failoverClientGone(c) {
			if conversionFailure != nil {
				service.WriteOpenAIConversionRetryFailure(c, conversionFailure, "client_canceled")
			}
			return
		}
		reqLog.Debug("openai_chat_completions.account_selecting", zap.Int("excluded_account_count", len(failedAccountIDs)))
		selectNext := func(selectionCtx context.Context, selectionExcluded map[int64]struct{}) (*service.AccountSelectionResult, service.OpenAIAccountScheduleDecision, error) {
			return h.gatewayService.SelectAccountWithSchedulerForCapability(
				selectionCtx,
				apiKey.GroupID,
				chatParentID,
				sessionHash,
				forwardModel,
				selectionExcluded,
				service.OpenAIUpstreamTransportAny,
				chatCapability,
				false,
				false,
				true,
				requestPlatform,
			)
		}
		resilience.StateFrom(c.Request.Context()).BeginDispatchPhase("account_selection_ms", time.Now())
		selection, scheduleDecision, err := selectNext(beginStickySelection(c), failedAccountIDs)
		if err != nil {
			if conversionFailure != nil {
				service.WriteOpenAIConversionRetryFailure(c, conversionFailure, "no_candidate")
				return
			}
			recordSelectionExhausted(c.Request.Context())
			if failoverClientGone(c) {
				reqLog.Info("openai_chat_completions.account_select_aborted_client_disconnected", zap.Error(err))
				return
			}
			reqLog.Warn("openai_chat_completions.account_select_failed",
				zap.Error(openAICompatibleSelectionErrorForLog(err, requestPlatform)),
				zap.Int("excluded_account_count", len(failedAccountIDs)),
			)
			if len(failedAccountIDs) == 0 {
				cls := classifyOpenAICompatibleNoAccountErrorFromGin(c, h.gatewayService, apiKey, forwardModel, reqModel, err)
				if !cls.ModelNotFound && !cls.CapabilityOnly {
					markOpsRoutingCapacityLimitedIfNoAvailable(c, err)
				}
				h.handleOpenAISelectionError(c, cls, streamStarted)
				return
			} else {
				if lastFailoverErr != nil {
					h.handleFailoverExhausted(c, lastFailoverErr, streamStarted)
				} else {
					h.handleStreamingAwareError(c, http.StatusBadGateway, "api_error", service.MarkOpsGatewayTerminalError(c, "Upstream request failed"), streamStarted)
				}
				return
			}
		}
		if selection == nil || selection.Account == nil {
			if conversionFailure != nil {
				service.WriteOpenAIConversionRetryFailure(c, conversionFailure, "no_candidate")
				return
			}
			cls := classifyOpenAICompatibleNoAccountErrorFromGin(c, h.gatewayService, apiKey, forwardModel, reqModel)
			if !cls.ModelNotFound && !cls.CapabilityOnly {
				markOpsRoutingCapacityLimited(c)
			}
			h.handleOpenAISelectionError(c, cls, streamStarted)
			return
		}
		account := selection.Account
		if chatParent != nil && ((chatParent.AccountID() > 0 && chatParent.AccountID() != account.ID) || !account.IsOpenAIApiKey()) {
			failedAccountIDs[account.ID] = struct{}{}
			if selection.ReleaseFunc != nil {
				selection.ReleaseFunc()
				selection.ReleaseFunc = nil
			}
			continue
		}
		sessionHash = ensureOpenAIPoolModeSessionHash(sessionHash, account)
		reqLog.Debug("openai_chat_completions.account_selected", zap.Int64("account_id", account.ID), zap.String("account_name", account.Name))
		setOpsSelectedAccount(c, account.ID, account.Platform)

		resilience.StateFrom(c.Request.Context()).BeginDispatchPhase("account_admission_ms", time.Now())
		var accountReleaseFunc func()
		var slotResult openAISlotAcquireResult
		if conversionFailure != nil {
			if !selection.Acquired {
				if release := service.CombineSelectionRelease(selection, nil); release != nil {
					release()
				}
				service.WriteOpenAIConversionRetryFailure(c, conversionFailure, "slot_unavailable")
				return
			}
			accountReleaseFunc, slotResult = h.acquireOpenAIAccountSlot(c, apiKey.GroupID, sessionHash, selection, reqStream, &streamStarted, reqLog, func(int, string, string, string) {})
		} else {
			accountReleaseFunc, slotResult = h.tryOneQueueReselection(c, apiKey.GroupID, sessionHash, &selection, &scheduleDecision, failedAccountIDs, false, selectNext, reqStream, &streamStarted, reqLog)
		}
		if slotResult == openAISlotAcquireProfitVetoed {
			// 利润终检否决：排除该账号重新选号；否决次数达上限则按无可用账号终止。
			if !recordOpenAIProfitVeto(failedAccountIDs, account.ID, &profitVetoCount) {
				if conversionFailure != nil {
					service.WriteOpenAIConversionRetryFailure(c, conversionFailure, "no_candidate")
					return
				}
				h.handleOpenAIProfitVetoExhausted(c, streamStarted, reqLog, profitVetoCount)
				return
			}
			continue
		}
		if slotResult != openAISlotAcquireOK {
			if conversionFailure != nil {
				service.WriteOpenAIConversionRetryFailure(c, conversionFailure, "slot_unavailable")
			}
			return
		}
		account = selection.Account
		setOpsSelectedAccount(c, account.ID, account.Platform)

		service.SetOpsLatencyMs(c, service.OpsRoutingLatencyMsKey, time.Since(routingStart).Milliseconds())
		forwardStart := time.Now()
		resilience.StateFrom(c.Request.Context()).BeginDispatchPhase("upstream_prepare_ms", forwardStart)

		forwardBody := body
		if channelMapping.Mapped {
			forwardBody = h.gatewayService.ReplaceModelInBody(body, channelMapping.MappedModel)
		}
		if st := resilience.StateFrom(c.Request.Context()); st != nil {
			st.SetSchedSelection(resilience.SchedSelection{
				AccountID: account.ID, Model: service.OpenAIAttemptModel(account, forwardModel),
				HTTPStreamText: reqStream && !imageIntent,
				StickyWarm:     !c.GetBool(ginKeyOpenAIQueueReselected) && service.OpenAIAttemptWarm(scheduleDecision, selection, switchCount > 0 || sameAccountRetryCount[account.ID] > 0),
			})
			st.SetAttemptProfile(resilience.AttemptProfile{
				AccountID: account.ID, AttemptStart: forwardStart,
				Model:     service.OpenAIAttemptModel(account, forwardModel),
				Warm:      service.OpenAIAttemptWarm(scheduleDecision, selection, switchCount > 0 || sameAccountRetryCount[account.ID] > 0),
				Stream:    reqStream,
				BodyBytes: len(forwardBody),
			})
		}
		// xy2api resilience: delayed pre-output heartbeat for CDN-fronted streams (design §7.2).
		armPreOutputKeepalive(c, service.PreOutputProtocolChat, reqStream, account)
		writerSizeBeforeForward := service.OpenAICompactKeepaliveAdjustedWrittenSize(c)
		result, err := func() (*service.OpenAIForwardResult, error) {
			defer func() {
				if accountReleaseFunc != nil {
					accountReleaseFunc()
				}
			}()
			return h.gatewayService.ForwardAsChatCompletions(c.Request.Context(), c, account, forwardBody, promptCacheKey, "")
		}()
		service.CompleteOpenAIConversionRetry(c, result, err)
		recordOpenAIForwardUsage(c, account, result)
		recordForwardRecovery(c, err, result != nil && result.ClientDisconnect, gatewayOpenAICompleted(result))
		var conversionErr *service.UpstreamFailoverError
		if errors.As(err, &conversionErr) && conversionErr.Reason == service.OpenAIConversionIdentityReason {
			// The conversion replay has its own allowance. After a relay group
			// block it would hand the refused content to one more upstream.
			if resilience.StateFrom(c.Request.Context()).RelayGroupBlock() != nil {
				finishOpenAIStickyForward(c, account.ID, result, err)
				h.handleFailoverExhausted(c, conversionErr, streamStarted || c.Writer.Written())
				return
			}
			if switchCount >= maxAccountSwitches {
				finishOpenAIStickyForward(c, account.ID, result, err)
				service.WriteOpenAIConversionRetryFailure(c, conversionErr, "switch_budget")
				return
			}
			service.AbandonOpenAIStickyForwardForIdentityConflict(c.Request.Context(), account.ID)
			if !h.gatewayService.StartOpenAIConversionRetry(c, account, conversionErr) {
				return
			}
			conversionFailure = conversionErr
			failedAccountIDs[account.ID] = struct{}{}
			switchCount++
			continue
		}
		finishOpenAIStickyForward(c, account.ID, result, err)

		var cyberBlockBodyChat []byte
		if service.GetOpsCyberPolicy(c) != nil {
			cyberBlockBodyChat = body
		}
		h.recordCyberPolicyIfMarked(c, apiKey, account, subscription, reqModel, err != nil, cyberBlockBodyChat, clientRequestedUsageFields(c, channelMapping, reqModel, ""), service.HashUsageRequestPayload(body))

		forwardDurationMs := time.Since(forwardStart).Milliseconds()
		upstreamLatencyMs, _ := getContextInt64(c, service.OpsUpstreamLatencyMsKey)
		responseLatencyMs := forwardDurationMs
		if upstreamLatencyMs > 0 && forwardDurationMs > upstreamLatencyMs {
			responseLatencyMs = forwardDurationMs - upstreamLatencyMs
		}
		service.SetOpsLatencyMs(c, service.OpsResponseLatencyMsKey, responseLatencyMs)
		if err == nil && result != nil && result.FirstTokenMs != nil {
			service.SetOpsLatencyMs(c, service.OpsTimeToFirstTokenMsKey, int64(*result.FirstTokenMs))
		}
		// #5148 对齐：错误返回携带的部分 result（流中断前上游已计量的 usage）照常
		// 入账；failover 错误恒定 result=nil，不会重复计费。
		submitChatUsage := func(res *service.OpenAIForwardResult) {
			if res == nil {
				return
			}
			stampOpenAIRequestedReasoningEffort(res, c)
			userAgent := c.GetHeader("User-Agent")
			clientIP := ip.GetClientIP(c)
			inboundEndpoint := GetInboundEndpoint(c)
			upstreamEndpoint := resolveOpenAIUpstreamEndpoint(c, account, res)
			quotaPlatform := service.QuotaPlatform(c.Request.Context(), apiKey)
			sessionID := service.ExtractClientSessionID(c)
			cyberBlocked := service.GetOpsCyberPolicy(c) != nil
			h.submitOpenAIUsageRecordTask(c.Request.Context(), res, func(ctx context.Context) {
				if err := h.gatewayService.RecordUsage(ctx, &service.OpenAIRecordUsageInput{
					Result:             res,
					APIKey:             apiKey,
					User:               apiKey.User,
					Account:            account,
					Subscription:       subscription,
					InboundEndpoint:    inboundEndpoint,
					UpstreamEndpoint:   upstreamEndpoint,
					UserAgent:          userAgent,
					IPAddress:          clientIP,
					APIKeyService:      h.apiKeyService,
					QuotaPlatform:      quotaPlatform,
					SessionID:          sessionID,
					ChannelUsageFields: clientRequestedUsageFields(c, channelMapping, reqModel, res.UpstreamModel),
					PricingAt:          pricingAt,
					CyberBlocked:       cyberBlocked,
				}); err != nil {
					logger.L().With(
						zap.String("component", "handler.openai_gateway.chat_completions"),
						zap.Int64("user_id", subject.UserID),
						zap.Int64("api_key_id", apiKey.ID),
						zap.Any("group_id", apiKey.GroupID),
						zap.String("model", reqModel),
						zap.Int64("account_id", account.ID),
					).Error("openai_chat_completions.record_usage_failed", zap.Error(err))
				}
			})
		}
		if err != nil {
			if handleUnsupportedProtocolConversion(c, err, "chat", streamStarted) {
				return
			}
			// A canceled pre-output attempt has no billable result or account failure.
			if result == nil && errors.Is(err, context.Canceled) && failoverClientGone(c) {
				reqLog.Info("openai_chat_completions.client_canceled_before_output", zap.Int64("account_id", account.ID))
				return
			}
			if result != nil && result.ImageCount > 0 {
				reqLog.Warn("openai_chat_completions.forward_partial_error_with_image_result",
					zap.Int64("account_id", account.ID),
					zap.Int("image_count", result.ImageCount),
					zap.Error(err),
				)
			} else {
				var failoverErr *service.UpstreamFailoverError
				if errors.As(err, &failoverErr) {
					if conversionFailure != nil {
						h.handleFailoverExhausted(c, failoverErr, streamStarted || c.Writer.Written())
						return
					}
					if failoverClientGone(c) {
						reqLog.Info("openai_chat_completions.failover_aborted_client_disconnected",
							zap.Int64("account_id", account.ID),
							zap.Int("upstream_status", failoverErr.StatusCode),
						)
						return
					}
					if service.OpenAICompactKeepaliveAdjustedWrittenSize(c) != writerSizeBeforeForward {
						h.handleFailoverExhausted(c, failoverErr, true)
						return
					}
					// Staged heartbeats commit SSE without delivering semantic output.
					if c.Writer.Written() {
						streamStarted = true
					}
					if failoverErr.ShouldReportAccountScheduleFailure() {
						h.gatewayService.ReportOpenAIAccountScheduleResultWithContext(c.Request.Context(), account, openAIAccountScheduleModel(c, account, reqModel, false, nil), false, nil)
					}
					if !failoverErr.ShouldRetryNextAccount() {
						h.handleFailoverExhausted(c, failoverErr, streamStarted)
						return
					}
					// xy2api resilience: one attempt budget per request (design §6).
					if resilienceAttemptFailed(c.Request.Context(), account.ID, failoverErr) {
						h.handleFailoverExhausted(c, failoverErr, streamStarted)
						return
					}
					// Pool mode: retry on the same account
					if failoverErr.RetryableOnSameAccount {
						retryLimit := effectiveSameAccountRetryLimit(failoverErr, account)
						if sameAccountRetryAllowedCtx(c.Request.Context(), account.ID, failoverErr, sameAccountRetryCount[account.ID], retryLimit) {
							sameAccountRetryCount[account.ID]++
							retryDelay := resilienceRetryDelay(c.Request.Context(), sameAccountRetryDelayFor(failoverErr, sameAccountRetryCount[account.ID]))
							reqLog.Warn("openai_chat_completions.pool_mode_same_account_retry",
								zap.Int64("account_id", account.ID),
								zap.Int("upstream_status", failoverErr.StatusCode),
								zap.Int("retry_limit", retryLimit),
								zap.Int("retry_count", sameAccountRetryCount[account.ID]),
								zap.Duration("retry_delay", retryDelay),
							)
							select {
							case <-c.Request.Context().Done():
								return
							case <-time.After(retryDelay):
							}
							continue
						}
					}
					failedAccountIDs[account.ID] = struct{}{}
					lastFailoverErr = failoverErr
					if switchCount >= maxAccountSwitches {
						h.handleFailoverExhausted(c, failoverErr, streamStarted)
						return
					}
					if resilienceBeforeSwitch(c.Request.Context(), h.gatewayService, account.ID, failoverErr, failedAccountIDs) {
						h.handleFailoverExhausted(c, failoverErr, streamStarted)
						return
					}
					switchCount++
					if h.gatewayService.ShouldStopOpenAIOAuth429Failover(account, failoverErr.StatusCode, switchCount, &oauth429FailoverState) {
						h.handleFailoverExhausted(c, failoverErr, streamStarted)
						return
					}
					reqLog.Warn("openai_chat_completions.upstream_failover_switching",
						zap.Int64("account_id", account.ID),
						zap.Int("upstream_status", failoverErr.StatusCode),
						zap.Int("switch_count", switchCount),
						zap.Int("max_switches", maxAccountSwitches),
					)
					continue
				}
				if result != nil && result.ClientDisconnect {
					reqLog.Info("openai_chat_completions.client_disconnected", zap.Int64("account_id", account.ID), zap.Error(err))
					// Retain upstream usage drained after the downstream write failed.
					submitChatUsage(result)
					return
				}
				h.gatewayService.ReportOpenAIAccountScheduleResultWithContext(c.Request.Context(), account, openAIAccountScheduleModel(c, account, reqModel, false, nil), false, nil)
				upstreamErrorAlreadyCommunicated := openAIForwardErrorAlreadyCommunicated(c, writerSizeBeforeForward, err)
				wroteFallback := false
				if !upstreamErrorAlreadyCommunicated {
					wroteFallback = h.ensureOpenAIStreamReadErrorResponse(c, err, streamStarted)
					if !wroteFallback {
						wroteFallback = h.ensureForwardErrorResponse(c, streamStarted)
					}
				}
				reqLog.Warn("openai_chat_completions.forward_failed",
					zap.Int64("account_id", account.ID),
					zap.Bool("fallback_error_response_written", wroteFallback),
					zap.Bool("upstream_error_response_already_written", upstreamErrorAlreadyCommunicated),
					zap.Error(err),
				)
				submitChatUsage(result)
				return
			}
		}
		if result != nil {
			h.gatewayService.ReportOpenAIAccountScheduleResultWithContext(c.Request.Context(), account, openAIAccountScheduleModel(c, account, reqModel, false, result), true, result.FirstTokenMs)
		} else {
			h.gatewayService.ReportOpenAIAccountScheduleResultWithContext(c.Request.Context(), account, openAIAccountScheduleModel(c, account, reqModel, false, result), true, nil)
		}

		submitChatUsage(result)
		reqLog.Debug("openai_chat_completions.request_completed",
			zap.Int64("account_id", account.ID),
			zap.Int("switch_count", switchCount),
		)
		return
	}
}

// resolveOpenAIUpstreamEndpoint returns the actual upstream endpoint for an
// OpenAI-compatible account. A forwarding result is authoritative because a
// single inbound route may choose raw Chat or a Responses bridge at runtime.
// The account-based derivation remains as a fallback for existing callers and
// forwarding paths that do not report their endpoint yet.
func resolveOpenAIUpstreamEndpoint(c *gin.Context, account *service.Account, result *service.OpenAIForwardResult) string {
	if result != nil {
		if endpoint := strings.TrimSpace(result.UpstreamEndpoint); endpoint != "" {
			return endpoint
		}
	}
	if endpoint := service.GetActualOpenAIUpstreamEndpoint(c); endpoint != "" {
		return endpoint
	}
	if account != nil && account.Type == service.AccountTypeAPIKey &&
		!openai_compat.ShouldUseResponsesAPI(account.Extra) {
		return EndpointChatCompletions
	}
	return GetUpstreamEndpoint(c, account.Platform)
}
