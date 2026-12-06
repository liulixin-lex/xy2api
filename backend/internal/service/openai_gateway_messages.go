package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/claude"
	pkghttputil "github.com/liulixin-lex/xy2api/internal/pkg/httputil"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
	"github.com/liulixin-lex/xy2api/internal/util/responseheaders"
	"github.com/tidwall/gjson"
	"go.uber.org/zap"
)

// ForwardAsAnthropic accepts an Anthropic Messages request body, converts it
// to OpenAI Responses API format, forwards to the OpenAI upstream, and converts
// the response back to Anthropic Messages format. This enables Claude Code
// clients to access OpenAI models through the standard /v1/messages endpoint.
func (s *OpenAIGatewayService) ForwardAsAnthropic(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	body []byte,
	promptCacheKey string,
	defaultMappedModel string,
) (forwardResult *OpenAIForwardResult, forwardErr error) {
	// This account attempt's dispatch state (observation only).
	ctx = withOpaqueAttempt(ctx, account)
	defer startOpaqueMarkerHTTP(ctx, c, body, s.opaqueMarkerAlert(ctx, account))(&forwardErr)
	shadow := resilience.OpaqueClassifierTurnFrom(ctx)
	normalizedBody, streamErr := pkghttputil.NormalizeInferenceStream(body)
	if streamErr != nil {
		writeAnthropicError(c, http.StatusBadRequest, "invalid_request_error", streamErr.Error())
		return nil, streamErr
	}
	body = normalizedBody
	streamValue := gjson.GetBytes(body, "stream")
	if streamValue.Exists() && streamValue.Type != gjson.Null && streamValue.Type != gjson.True && streamValue.Type != gjson.False {
		err := fmt.Errorf("invalid stream field type")
		writeAnthropicError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
		return nil, err
	}
	ctx, tierAttempt := withOpenAITierAttempt(ctx, body)
	defer func() {
		tierAttempt.finish(forwardResult)
		observer := upstreamResponseModelObserverFromContext(c)
		observer.finishTierRefusal()
		observer.attachTierEvidence(forwardResult)
	}()
	ctx = WithFinalReasoningEffortRequest(ctx, body)
	var schedCapture *schedAttemptCapture
	defer func() {
		rethrowSchedAttemptPanic(schedCapture, recover())
		schedCapture.finish(forwardResult, forwardErr)
	}()
	if c != nil {
		c.Set(m7ResponsesWireBodyKey, nil)
		defer c.Set(m7ResponsesWireBodyKey, nil)
		c.Set(openAIStateRejectionBodyKey, body)
		defer c.Set(openAIStateRejectionBodyKey, nil)
	}
	defer func() { s.finishCacheDiagnostic(c, body, forwardResult) }()
	if c != nil {
		c.Set("openai_cache_diagnostic", nil)
	}
	// 工具 Schema 清洗必须先于所有分流：下游每条路径（原生 Anthropic 直通、
	// Chat Completions 转换、Responses 转换）都会把 tools 原样带给上游，而
	// xAI / Moonshot 等严格校验方会因 input_schema 里的 required:null 或
	// type:null 直接 400。
	if sanitized, changed, err := sanitizeOpenAIResponsesToolSchemasForPlatform(body, account.Platform); err != nil {
		return nil, err
	} else if changed {
		body = sanitized
	}
	rememberOpenCodeInboundBody(c, body)
	beginUpstreamResponseModelObservation(c)
	ClearActualOpenAIUpstreamEndpoint(c)
	if shouldForwardOpenAIResponsesViaRawChatCompletions(account) {
		SetActualOpenAIUpstreamEndpoint(c, "/v1/chat/completions")
	}
	setCodexToolNameReverse(c, nil)
	if _, err := s.prepareCodexAccountIdentitySource(ctx, c, account); err != nil {
		return nil, err
	}

	// 上游协议统一由 resolveUpstreamProtocol 判定（按模型分流时带上游模型目录）。Anthropic 分流必须先于
	// ShouldUseResponsesAPI：Anthropic 协议账号经 probe 落标
	// openai_responses_supported=false，否则会命中 CC 直转。
	routingModel := upstreamRoutingModel(account, body, defaultMappedModel)
	if account.IsOpenCodeGo() && IsOpenCodeUnsupportedModel(routingModel) {
		return nil, writeOpenCodeUnsupportedModelError(c, true, routingModel)
	}
	protocol := s.resolveUpstreamProtocolFor(ctx, account, APIProtocolAnthropic, routingModel)
	if account.IsOpenAI() && protocol != APIProtocolAnthropic {
		mapped := resolveMappedUpstreamModel(account, body, defaultMappedModel)
		if openAITierTextRoute(account, mapped) {
			if _, err := ValidateOpenAIServiceTierField(body); err != nil {
				writeAnthropicError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
				return nil, err
			}
		}
	}
	switch protocol {
	case APIProtocolAnthropic:
		// 上游为供应商原生 Anthropic 端点：/v1/messages 零转换直通（仅模型名映射 +
		// 少量 body 清洗），完整保留 thinking / tool_use / cache 语义。
		return s.forwardAnthropicViaNativeAnthropicEndpoint(ctx, c, account, body, defaultMappedModel)
	case APIProtocolChatCompletions:
		// 固定 chat_completions 的多协议账号、规则命中 CC 的按模型分流账号，以及
		// 不支持 Responses 的其他 APIKey 账号，均将 Messages 转为 CC。
		return s.forwardAnthropicViaRawChatCompletions(ctx, c, account, body, defaultMappedModel)
	}
	SetActualOpenAIUpstreamEndpoint(c, openAIResponsesUpstreamEndpoint)

	startTime := time.Now()

	// 1. Parse Anthropic request
	var anthropicReq apicompat.AnthropicRequest
	if err := json.Unmarshal(body, &anthropicReq); err != nil {
		return nil, fmt.Errorf("parse anthropic request: %w", err)
	}
	anthropicDigestReq := cloneAnthropicRequestForDigest(&anthropicReq)
	originalModel := anthropicReq.Model
	applyOpenAICompatModelNormalization(&anthropicReq)
	normalizedModel := anthropicReq.Model
	clientStream := anthropicReq.Stream // client's original stream preference

	// 2. Model mapping
	billingModel, upstreamModel := resolveOpenAICompatForwardModels(account, normalizedModel, defaultMappedModel)
	var projectionErr error
	body, projectionErr = applyM7FinalReasoning(ctx, c, account, body, upstreamModel, "anthropic", PreOutputProtocolAnthropic)
	if projectionErr != nil {
		return nil, projectionErr
	}
	if openai.GPT62ModelID(upstreamModel) != "" {
		anthropicReq.Thinking = nil
	}
	if err := json.Unmarshal(body, &anthropicReq); err != nil {
		return nil, err
	}

	if err := validateGPT61SolCompatRequest(body, upstreamModel); err != nil {
		writeAnthropicError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
		return nil, err
	}
	promptCacheKey = strings.TrimSpace(promptCacheKey)
	apiKeyID := getAPIKeyIDFromContext(c)
	anthropicDigestChain := ""
	anthropicMatchedDigestChain := ""
	compatPromptCacheInjected := false
	// Grok is outside the gpt-5/codex compat injector, but Claude Code still
	// carries a stable session id. Prefer that as the Grok prompt-cache seed so
	// multi-turn /v1/messages traffic can hit xAI's server-side cache.
	if promptCacheKey == "" && account.Platform == PlatformGrok {
		if sessionSeed := extractClaudeCodeSessionID(c, body); sessionSeed != "" {
			promptCacheKey = sessionSeed
			compatPromptCacheInjected = true
		} else if sessionSeed := promptCacheKeyFromAnthropicMetadataSession(&anthropicReq); sessionSeed != "" {
			promptCacheKey = sessionSeed
			compatPromptCacheInjected = true
		}
	}
	if model := openai.GPT62ModelID(upstreamModel); model != "" && promptCacheKey == "" && !openAIClientHasSessionIdentity(c, body) {
		promptCacheKey = gpt62MessagesCacheKey(anthropicReq, model, apiKeyID)
		compatPromptCacheInjected = true
	} else if promptCacheKey == "" && shouldApplyCompatMessagesReplayPolicy(upstreamModel) {
		promptCacheKey = promptCacheKeyFromAnthropicMetadataSession(&anthropicReq)
		if promptCacheKey == "" {
			promptCacheKey = deriveAnthropicCacheControlPromptCacheKey(&anthropicReq)
		}
		if promptCacheKey == "" {
			anthropicDigestChain = buildOpenAICompatAnthropicDigestChain(anthropicDigestReq)
			if reusedKey, matchedChain := s.findOpenAICompatAnthropicDigestPromptCacheKey(account, apiKeyID, anthropicDigestChain); reusedKey != "" {
				promptCacheKey = reusedKey
				anthropicMatchedDigestChain = matchedChain
			} else {
				promptCacheKey = promptCacheKeyFromAnthropicDigest(anthropicDigestChain)
			}
		}
		compatPromptCacheInjected = promptCacheKey != ""
	}
	compatReplayTrimmed := false
	compatReplayGuardEnabled := shouldApplyCompatMessagesReplayPolicy(upstreamModel)
	compatContinuationEnabled := openAICompatContinuationEnabled(account, upstreamModel)
	previousResponseID := ""
	if compatContinuationEnabled {
		previousResponseID = s.getOpenAICompatSessionResponseID(ctx, c, account, promptCacheKey)
	}
	compatContinuationDisabled := compatContinuationEnabled &&
		s.isOpenAICompatSessionContinuationDisabled(ctx, c, account, promptCacheKey)
	compatTurnState := ""
	// ChatGPT/Codex credentials rely on session_id + x-codex-turn-state; trimming to a
	// sliding 12-message window makes the cached prefix stall at system/tools.
	// Keep full replay there so upstream prompt caching can grow turn by turn.
	if compatReplayGuardEnabled && !account.UsesOpenAICodexProtocol() && previousResponseID == "" && !compatContinuationDisabled {
		compatReplayTrimmed = applyAnthropicCompatFullReplayGuard(&anthropicReq)
	}

	// 3. Convert Anthropic → Responses after compatibility-only replay guard.
	anthropicReq.Model = upstreamModel
	responsesReq, err := apicompat.AnthropicToResponsesWithOptions(&anthropicReq, m7ConversionOptions(ctx))
	if err != nil {
		return nil, fmt.Errorf("convert anthropic to responses: %w", err)
	}

	// Upstream always uses streaming (upstream may not support sync mode).
	// The client's original preference determines the response format.
	responsesReq.Stream = true
	isStream := true

	// 3b. Handle BetaFastMode → service_tier: "priority"
	if containsBetaToken(c.GetHeader("anthropic-beta"), claude.BetaFastMode) {
		responsesReq.ServiceTier = "priority"
	}

	responsesReq.Model = upstreamModel
	if responsesReq.Reasoning != nil {
		responsesReq.Reasoning.Effort = openAICompatAnthropicReasoningEffort(&anthropicReq, upstreamModel, responsesReq.Reasoning.Effort)
	}
	if previousResponseID != "" {
		responsesReq.PreviousResponseID = previousResponseID
		trimAnthropicCompatResponsesInputToLatestTurn(responsesReq)
	}
	if compatReplayGuardEnabled && !account.UsesOpenAICodexProtocol() {
		appendOpenAICompatClaudeCodeTodoGuard(responsesReq)
	}

	logFields := []zap.Field{
		zap.Int64("account_id", account.ID),
		zap.String("original_model", originalModel),
		zap.String("normalized_model", normalizedModel),
		zap.String("billing_model", billingModel),
		zap.String("upstream_model", upstreamModel),
		zap.Bool("stream", isStream),
	}
	if compatPromptCacheInjected {
		logFields = append(logFields,
			zap.Bool("compat_prompt_cache_key_injected", true),
			zap.String("compat_prompt_cache_key_sha256", hashSensitiveValueForLog(promptCacheKey)),
		)
	}
	if compatReplayTrimmed {
		logFields = append(logFields,
			zap.Bool("compat_full_replay_trimmed", true),
			zap.Int("compat_messages_after_trim", len(anthropicReq.Messages)),
		)
	}
	if previousResponseID != "" {
		logFields = append(logFields,
			zap.Bool("compat_previous_response_id_attached", true),
			zap.String("compat_previous_response_id", openAIWSIdentifierForLog(previousResponseID, ctx)),
		)
	}
	if compatTurnState != "" {
		logFields = append(logFields, zap.Bool("compat_turn_state_attached", true))
	}
	logger.L().Debug("openai messages: model mapping applied", logFields...)

	// 4. Marshal Responses request body, then apply the ChatGPT/Codex transform.
	prepared, prepareErr := apicompat.PrepareNativeResponsesRequest(*responsesReq, m7ConversionOptions(ctx))
	if prepareErr != nil {
		return nil, fmt.Errorf("prepare Responses request: %w", prepareErr)
	}
	*responsesReq = prepared
	responsesBody, err := json.Marshal(responsesReq)
	if err != nil {
		return nil, fmt.Errorf("marshal responses request: %w", err)
	}

	if account.UsesOpenAICodexProtocol() && account.Platform != PlatformGrok {
		var reqBody map[string]any
		if err := json.Unmarshal(responsesBody, &reqBody); err != nil {
			return nil, fmt.Errorf("unmarshal for codex transform: %w", err)
		}
		codexResult := applyCodexOAuthTransformWithOptions(reqBody, codexOAuthTransformOptions{
			SkipDefaultInstructions: true,
			PreserveToolCallIDs:     true,
		})
		if codexResult.Error != nil {
			writeAnthropicError(c, http.StatusBadRequest, "invalid_request_error", codexResult.Error.Error())
			return nil, codexResult.Error
		}
		setCodexToolNameReverse(c, codexResult.ToolNameReverse)
		forcedTemplateText := ""
		if s.cfg != nil {
			forcedTemplateText = s.cfg.Gateway.ForcedCodexInstructionsTemplate
		}
		templateUpstreamModel := upstreamModel
		if codexResult.NormalizedModel != "" {
			templateUpstreamModel = codexResult.NormalizedModel
		}
		existingInstructions, _ := reqBody["instructions"].(string)
		if strings.TrimSpace(existingInstructions) == "" {
			existingInstructions = extractPromptLikeInstructionsFromInput(reqBody)
		}
		if _, err := applyForcedCodexInstructionsTemplate(reqBody, forcedTemplateText, forcedCodexInstructionsTemplateData{
			ExistingInstructions: strings.TrimSpace(existingInstructions),
			OriginalModel:        originalModel,
			NormalizedModel:      normalizedModel,
			BillingModel:         billingModel,
			UpstreamModel:        templateUpstreamModel,
		}); err != nil {
			return nil, err
		}
		ensureCodexOAuthInstructionsField(reqBody)
		if compatReplayGuardEnabled {
			appendOpenAICompatClaudeCodeTodoGuardToRequestBody(reqBody)
		}
		if codexResult.NormalizedModel != "" {
			upstreamModel = codexResult.NormalizedModel
		}
		if codexResult.PromptCacheKey != "" {
			promptCacheKey = codexResult.PromptCacheKey
		}
		applyCodexAccountIdentityClientMetadataMap(reqBody, codexAccountIdentitySource(c, account), apiKeyID)
		delete(reqBody, "prompt_cache_key")
		if shouldAutoInjectPromptCacheKeyForCompat(upstreamModel) {
			compatTurnState = s.getOpenAICompatSessionTurnState(ctx, c, account, promptCacheKey)
		}
		// OAuth codex transform forces stream=true upstream, so always use
		// the streaming response handler regardless of what the client asked.
		isStream = true
		responsesBody, err = json.Marshal(reqBody)
		if err != nil {
			return nil, fmt.Errorf("remarshal after codex transform: %w", err)
		}
	}

	// For API key accounts (including OpenAI-compatible upstream gateways),
	// ensure promptCacheKey is also propagated via the request body so that
	// upstreams using the Responses API can derive a stable session identifier
	// from prompt_cache_key. This makes our Anthropic /v1/messages compatibility
	// path behave more like a native Responses client.
	compatSessionUUID := openAICompatSessionUUID(c, account, promptCacheKey, false)
	if account.Type == AccountTypeAPIKey {
		if trimmedKey := strings.TrimSpace(promptCacheKey); trimmedKey != "" {
			var reqBody map[string]any
			if err := json.Unmarshal(responsesBody, &reqBody); err != nil {
				return nil, fmt.Errorf("unmarshal for prompt cache key injection: %w", err)
			}
			if existing, ok := reqBody["prompt_cache_key"].(string); !ok || strings.TrimSpace(existing) == "" {
				reqBody["prompt_cache_key"] = trimmedKey
				if account.IsOpenAIApiKey() && compatPromptCacheInjected &&
					!openAIClientHasSessionIdentity(c, body) && s.openAISessionUUIDEnabled(ctx) {
					reqBody["prompt_cache_key"] = compatSessionUUID
				}
				updated, err := json.Marshal(reqBody)
				if err != nil {
					return nil, fmt.Errorf("remarshal after prompt cache key injection: %w", err)
				}
				responsesBody = updated
			}
		}
	}
	if account.Platform == PlatformOpenAI && account.Type != AccountTypeAPIKey {
		policyBody, changed, policyErr := ApplyOpenAIReasoningEffortPolicyFromContext(ctx, responsesBody)
		if policyErr != nil {
			if IsReasoningEffortPolicyDenied(policyErr) {
				MarkOpsClientBusinessLimited(c, OpsClientBusinessLimitedReasonLocalPolicyDenied)
				writeAnthropicError(c, http.StatusForbidden, "forbidden_error", policyErr.Error())
			}
			return nil, policyErr
		}
		if changed {
			responsesBody = policyBody
			if responsesReq.Reasoning != nil {
				responsesReq.Reasoning.Effort = gjson.GetBytes(responsesBody, "reasoning.effort").String()
			}
		}
	}

	responsesBody, err = finalizeM7ReasoningPolicy(ctx, c, account, responsesBody, upstreamModel, "responses", PreOutputProtocolAnthropic)
	if err != nil {
		return nil, err
	}
	// 4c. Apply OpenAI fast policy (may filter service_tier or block the request).
	// Mirrors the Claude anthropic-beta "fast-mode-2026-02-01" filter, but keyed
	// on the body-level service_tier field (priority/flex).
	updatedBody, policyErr := s.applyOpenAIFastPolicyToBody(context.WithValue(ctx, openAITierEndpointKey{}, APIProtocolResponses), account, upstreamModel, responsesBody)
	if policyErr != nil {
		var blocked *OpenAIFastBlockedError
		if errors.As(policyErr, &blocked) {
			MarkOpsClientBusinessLimited(c, OpsClientBusinessLimitedReasonLocalPolicyDenied)
			writeAnthropicError(c, http.StatusForbidden, "forbidden_error", blocked.Message)
		}
		return nil, policyErr
	}
	responsesBody = updatedBody
	responsesReq.ServiceTier = normalizedOpenAIServiceTierValue(gjson.GetBytes(responsesBody, "service_tier").String())
	grokCacheIdentity := ""
	if account.Platform == PlatformGrok {
		grokIntentBody := responsesBody
		grokCacheIdentity = resolveGrokCacheIdentity(c, grokIntentBody, promptCacheKey, upstreamModel)
		patchedBody, patchErr := patchGrokResponsesBody(grokIntentBody, upstreamModel)
		if patchErr != nil {
			return nil, patchErr
		}
		responsesBody, patchErr = applyGrokResponsesCacheIdentity(patchedBody, grokIntentBody, grokCacheIdentity, account.IsGrokOAuth())
		if patchErr != nil {
			return nil, fmt.Errorf("apply grok prompt cache identity: %w", patchErr)
		}
		responsesBody, patchErr = applyGrokFreeMessagesFunctionToolCacheRoute(responsesBody, grokIntentBody, account, grokCacheIdentity)
		if patchErr != nil {
			return nil, fmt.Errorf("apply grok Free function-tool cache route: %w", patchErr)
		}
	}

	// 5. Get access token
	token, _, err := s.getRequestCredential(ctx, c, account)
	if err != nil {
		return nil, fmt.Errorf("get access token: %w", err)
	}

	var requestRepair *openAIRequestRepair
	if m7EncryptedRepairEligible(account) {
		requestRepair = armOpenAIRequestRepair(c, account, openAIResponsesRejectedFieldRetryStateForRequest(c, responsesBody))
		s.prepareM7EncryptedRepair(c, account, requestRepair, responsesBody, token)
	}
retryMessagesResponsesWire:
	requestRepair.setBody(responsesBody)
	// 6. Build upstream request
	if account.UsesOpenAICodexProtocol() && account.Platform != PlatformGrok {
		// Messages 兼容桥即使 body 未带 todo-guard/prompt_cache_key 标记（如映射到非
		// gpt-5/codex 模型），也必须让 buildUpstreamRequest 走 bridge 分支，以保留
		// 既有 body/session/conversation 行为。身份头在 post-build 阶段统一恢复。
		setOpenAICompatMessagesBridgeContext(c, true)
	}
	upstreamCtx, releaseUpstreamCtx := detachUpstreamContext(ctx)
	// xy2api resilience (review G1): the first-output deadline bounds the
	// header wait and the first upstream line of a streaming conversion.
	upstreamCtx, firstEvent := s.armOpenAICompatFirstEvent(ctx, upstreamCtx, account, clientStream, upstreamModel,
		gjson.GetBytes(responsesBody, "reasoning.effort").String(), startTime)
	defer firstEvent.close()
	var upstreamReq *http.Request
	if account.Platform == PlatformGrok {
		upstreamReq, err = buildGrokUnregisteredResponsesRequest(upstreamCtx, c, account, responsesBody, token, grokCacheIdentity, s.cfg, s.settingService)
	} else {
		upstreamReq, err = s.buildUpstreamRequest(upstreamCtx, c, account, responsesBody, token, isStream, promptCacheKey, false)
	}
	releaseUpstreamCtx()
	if err != nil {
		return nil, fmt.Errorf("build upstream request: %w", err)
	}

	// Override session_id with a deterministic UUID derived from the isolated
	// session key, ensuring different API keys produce different upstream sessions.
	if account.Platform != PlatformGrok && promptCacheKey != "" {
		isolatedSessionID := compatSessionUUID
		upstreamReq.Header.Set("session_id", isolatedSessionID)
		if upstreamReq.Header.Get("conversation_id") != "" {
			upstreamReq.Header.Set("conversation_id", isolatedSessionID)
		}
	}
	if account.UsesOpenAICodexProtocol() && account.Platform != PlatformGrok {
		// buildUpstreamRequest 保留 Messages bridge 的 body/session 兼容行为，并会先
		// 清除身份头。真正发送前恢复完整 Codex 身份，避免 ChatGPT Codex 上游因缺失
		// originator/OpenAI-Beta 返回 404（issue #3901）。
		ensureCodexIdentityHeaders(upstreamReq.Header)
		enforceCodexIdentityHeaders(upstreamReq.Header)
		logger.L().Debug("openai messages: upstream identity restored",
			zap.Int64("account_id", account.ID),
			zap.String("upstream_model", upstreamModel),
			zap.Bool("compat_identity_restored", true),
		)
	}
	if account.UsesOpenAICodexProtocol() && promptCacheKey != "" && strings.TrimSpace(c.GetHeader("conversation_id")) == "" {
		upstreamReq.Header.Del("conversation_id")
	}
	if compatTurnState != "" && upstreamReq.Header.Get("x-codex-turn-state") == "" {
		upstreamReq.Header.Set("x-codex-turn-state", compatTurnState)
	}
	if err := s.applyOpenAICodexTicketToRequest(ctx, account, upstreamModel, upstreamReq); err != nil {
		return nil, err
	}

	// 7. Send request
	proxyURL := ""
	if account.ProxyID != nil && account.Proxy != nil {
		proxyURL = account.Proxy.URL()
	}
	// Grok may reject encrypted reasoning replayed under a different OAuth
	// account/cache identity. Match forwardGrokResponses: one strip+retry before
	// treating the 400 as a hard failure / failover trigger.
	var actualReasoningEffort *string
	defer func() {
		if forwardResult != nil {
			forwardResult.ReasoningEffort = actualReasoningEffort
		}
	}()
	var resp, comparedGrokResponse *http.Response
	for attempt := 0; ; attempt++ {
		if attempt > 0 {
			if account.Platform != PlatformGrok {
				break
			}
			upstreamCtxRetry, releaseRetry := detachUpstreamContext(ctx)
			upstreamReq, err = buildGrokUnregisteredResponsesRequest(upstreamCtxRetry, c, account, responsesBody, token, grokCacheIdentity, s.cfg, s.settingService)
			releaseRetry()
			if err != nil {
				return nil, fmt.Errorf("build grok retry request: %w", err)
			}
		}
		bindM7ResponsesWireBody(c, account, responsesBody)
		actualReasoningEffort = extractOpenAIReasoningEffortFromRequest(upstreamReq)
		resp, err = s.sendSchedHTTP(ctx, account, upstreamReq, proxyURL, responsesBody, clientStream, &schedCapture)
		noteOpenAIRequestRepairResent(ctx, c, account)
		if firstEvent.expired() {
			if resp != nil && resp.Body != nil {
				_ = resp.Body.Close()
			}
			return nil, s.openAICompatFirstEventTimeout(ctx, c, account, firstEvent, "response_headers", nil)
		}
		if err != nil {
			return nil, s.handleOpenAIUpstreamTransportError(ctx, c, account, err, false)
		}
		if account.Platform != PlatformGrok || attempt > 0 || resp.StatusCode != http.StatusBadRequest {
			break
		}
		respBody := s.readUpstreamErrorBody(resp)
		schedCapture.finishHTTP(resp, respBody)
		if resp.Body != nil {
			_ = resp.Body.Close()
		}
		// Prefer explicit decrypt errors; also strip once on any 400 when the
		// outbound body still carries reasoning.encrypted_content (account
		// switch often returns opaque "Upstream error: 400").
		explicit := isGrokInvalidEncryptedContentResponse(resp.StatusCode, respBody)
		shouldStrip := explicit || requestHasGrokEncryptedReasoning(responsesBody)
		if shadow != nil {
			observeOpaqueHTTPRejection(shadow, account, opaquestate.DispatchRootRequest, resp, upstreamReq, respBody, PreOutputProtocolResponses, grokRejectionLegacyVersion, shouldStrip)
			comparedGrokResponse = resp
		}
		if !shouldStrip {
			resp.Body = io.NopCloser(bytes.NewReader(respBody))
			break
		}
		retryBody, changed, trimErr := trimGrokInvalidEncryptedContentRetryBody(responsesBody)
		if trimErr != nil {
			return nil, fmt.Errorf("prepare Grok invalid encrypted_content retry: %w", trimErr)
		}
		if !changed {
			resp.Body = io.NopCloser(bytes.NewReader(respBody))
			break
		}
		responsesBody = retryBody
		if !explicit {
			resilience.CountEncryptedCompatibility(resilience.EncryptedMessagesOrdinaryStrip)
		}
		logger.L().Info("openai messages: retrying after stripping invalid Grok encrypted_content",
			zap.Int64("account_id", account.ID),
			zap.Bool("cache_identity_present", strings.TrimSpace(grokCacheIdentity) != ""),
			zap.String("upstream_diagnostic", logredact.OpaqueErrorBody(respBody, opaquestate.DigesterFromContext(ctx))),
		)
	}
	defer func(a *schedAttemptCapture) {
		defer func() { _ = resp.Body.Close() }()
		rethrowSchedAttemptPanic(a, recover())
		// Completion belongs to the consumer, before transport cleanup.
		if a == schedCapture {
			a.finish(forwardResult, forwardErr)
		}
	}(schedCapture)

	// 8. Handle error response with failover
	if resp.StatusCode >= 400 {
		_ = firstEvent.disarm()
		respBody, upstreamMsg := s.readOpenAIUpstreamError(resp)
		schedCapture.finishHTTP(resp, respBody)
		rejection := s.handleM7EncryptedFailure(ctx, c, account, respBody, resp.StatusCode, false, false)
		if shadow != nil && comparedGrokResponse != resp {
			observeOpenAIHTTPRejection(shadow, account, resp, upstreamReq, respBody, rejection != nil)
		}
		if rejection != nil {
			if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, rejection); ok {
				responsesBody = next
				ResumeCommittedPreOutputKeepalive(c, time.Duration(resilience.Current().Keepalive.IntervalSeconds)*time.Second)
				goto retryMessagesResponsesWire
			}
			return nil, rejection
		}

		if !agentIdentityTaskRecoveryWasTried(ctx) && s.isAgentIdentityAccount(ctx, account) && isAgentIdentityTaskInvalidHTTPResponse(resp.StatusCode, respBody) {
			expectedTaskID := account.GetCredential("task_id")
			if err := s.recoverAgentIdentityTask(ctx, account, expectedTaskID); err != nil {
				return nil, fmt.Errorf("agent identity task recovery failed: %w", err)
			}
			return s.ForwardAsAnthropic(markAgentIdentityTaskRecoveryTried(ctx), c, account, body, promptCacheKey, defaultMappedModel)
		}
		notFound := isOpenAICompatPreviousResponseNotFound(resp.StatusCode, upstreamMsg, respBody)
		unsupported := isOpenAICompatPreviousResponseUnsupported(resp.StatusCode, upstreamMsg, respBody)
		// xy2api resilience (design §9.8): a vague 4xx to a chained request may
		// be a pooled relay that cannot find the stored response.
		rejected := !notFound && !unsupported && !isOpenAIHTTPUpstreamAccessStateError(resp.StatusCode, upstreamMsg, respBody) && isOpenAICompatContinuationRejected(resp.StatusCode, respBody)
		if previousResponseID != "" && (notFound || unsupported || rejected) && resilienceContinuationReplayAllowed(ctx, account, rejected) {
			if unsupported || rejected {
				s.disableOpenAICompatSessionContinuation(ctx, c, account, promptCacheKey)
			} else {
				s.deleteOpenAICompatSessionResponseID(ctx, c, account, promptCacheKey)
			}
			logger.L().Info("openai messages: previous_response_id unavailable, retrying without continuation",
				zap.Int64("account_id", account.ID),
				zap.String("previous_response_id", openAIWSIdentifierForLog(previousResponseID, ctx)),
				zap.String("upstream_model", upstreamModel),
			)
			replayed, replayErr := s.ForwardAsAnthropic(ctx, c, account, body, promptCacheKey, defaultMappedModel)
			if rejected && replayErr != nil {
				// The full replay failed as well, so the request itself was at
				// fault, not the continuation: later turns may chain again.
				s.enableOpenAICompatSessionContinuation(ctx, c, account, promptCacheKey)
			}
			return replayed, replayErr
		}
		// Grok account-switched history often fails decrypt; strip encrypted
		// reasoning once at the client-body level so failover accounts can accept
		// the multi-turn tool continuation instead of cascading 400s.
		if account.Platform == PlatformGrok &&
			isGrokInvalidEncryptedContentResponse(resp.StatusCode, respBody) &&
			!grokEncryptedContentStripRetried(ctx) {
			if strippedBody, ok := stripAnthropicThinkingSignatures(body); ok {
				logger.L().Info("openai messages: stripping thinking signatures for Grok failover retry",
					zap.Int64("account_id", account.ID),
				)
				return s.ForwardAsAnthropic(markGrokEncryptedContentStripRetried(ctx), c, account, strippedBody, promptCacheKey, defaultMappedModel)
			}
		}
		if foErr := s.failoverOpenAIUpstreamHTTPError(ctx, c, account, resp, respBody, upstreamMsg, upstreamModel); foErr != nil {
			return nil, foErr
		}
		// Non-failover error: return Anthropic-formatted error to client
		return s.handleAnthropicErrorResponse(resp, c, account, billingModel)
	}
	if account.Platform == PlatformGrok && account.Type == AccountTypeOAuth && !account.IsShadow() {
		s.updateGrokUsageFromResponse(withGrokTeamRateLimitModel(ctx, upstreamModel), account, resp.Header, resp.StatusCode)
	}

	if account.UsesOpenAICodexProtocol() && promptCacheKey != "" {
		if turnState := strings.TrimSpace(resp.Header.Get("x-codex-turn-state")); turnState != "" {
			s.bindOpenAICompatSessionTurnState(ctx, c, account, promptCacheKey, turnState)
		}
	}

	// 9. Handle normal response
	// Upstream is always streaming; choose response format based on client preference.
	var result *OpenAIForwardResult
	var handleErr error
	if clientStream {
		result, handleErr = s.handleAnthropicStreamingResponse(resp, c, account, originalModel, billingModel, upstreamModel, startTime)
	} else {
		// Client wants JSON: buffer the streaming response and assemble a JSON reply.
		result, handleErr = s.handleAnthropicBufferedStreamingResponse(resp, c, account, originalModel, billingModel, upstreamModel, startTime)
	}

	if result != nil {
		schedCapture.noteUsage(&result.Usage)
	}

	if next, kind, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, handleErr); ok && kind == resilience.ReasonEncryptedContent {
		schedCapture.finish(result, handleErr)
		responsesBody = next
		ResumeCommittedPreOutputKeepalive(c, time.Duration(resilience.Current().Keepalive.IntervalSeconds)*time.Second)
		goto retryMessagesResponsesWire
	}

	// cyber_policy：标记已设、error 已按 Anthropic 格式发给客户端。丢弃 result、返回哨兵，
	// 使 handler 落入 tokens=0 免费用量行（对齐 /v1/responses），不计费、不 failover。
	if GetOpsCyberPolicy(c) != nil {
		if handleErr == nil {
			handleErr = errOpenAICyberPolicyForwarded
		}
		return nil, handleErr
	}

	// Propagate the resolved ServiceTier on successful responses.
	if handleErr == nil && result != nil {
		if compatContinuationEnabled && promptCacheKey != "" && result.ResponseID != "" {
			s.bindOpenAICompatSessionResponseID(ctx, c, account, promptCacheKey, result.ResponseID)
		}
		if promptCacheKey != "" && anthropicDigestChain != "" {
			s.bindOpenAICompatAnthropicDigestPromptCacheKey(account, apiKeyID, anthropicDigestChain, promptCacheKey, anthropicMatchedDigestChain)
		}
		// 计费 tier 优先采用上游回显值；上游未回显时回退到最终出站 body（经过
		// fast policy filter/force 之后）里的 tier。
		if tier := resolvedOpenAIUpstreamServiceTier(c, extractOpenAIServiceTierFromBody(responsesBody)); tier != nil {
			result.ServiceTier = tier
		}
	}

	// Extract and save Codex usage snapshot from response headers (for OAuth accounts).
	// 排除 spark 影子:其 codex_* 仅由 QueryUsage(/wham/usage bengalfox)更新(外审第7轮 P1)。
	if handleErr == nil && account.Type == AccountTypeOAuth && !account.IsShadow() && account.Platform != PlatformGrok {
		if snapshot := ParseCodexRateLimitHeaders(resp.Header); snapshot != nil {
			s.updateCodexUsageSnapshot(ctx, account.ID, snapshot)
		}
	} else if handleErr == nil && account.IsShadow() && account.ParentAccountID != nil {
		notifyOpenAIAutoReset(*account.ParentAccountID)
	}

	stampOpenAIResponsesUpstreamEndpoint(c, result)
	return result, handleErr
}

func ensureCodexOAuthInstructionsField(reqBody map[string]any) {
	if reqBody == nil {
		return
	}
	if value, ok := reqBody["instructions"]; !ok || value == nil {
		reqBody["instructions"] = ""
		return
	}
	if _, ok := reqBody["instructions"].(string); !ok {
		reqBody["instructions"] = ""
	}
}

// handleAnthropicErrorResponse reads an upstream error and returns it in
// Anthropic error format.
func (s *OpenAIGatewayService) handleAnthropicErrorResponse(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	requestedModel ...string,
) (*OpenAIForwardResult, error) {
	return s.handleCompatErrorResponseWithFields(resp, c, account, func(c *gin.Context, status int, errType, code, param, message string) {
		WriteTargetProtocolError(c, PreOutputProtocolAnthropic, status, errType, code, param, message)
	}, false, requestedModel...)
}

// handleAnthropicBufferedStreamingResponse reads all Responses SSE events from
// the upstream streaming response, finds the terminal event (response.completed
// / response.incomplete / response.failed), converts the complete response to
// Anthropic Messages JSON format, and writes it to the client.
// This is used when the client requested stream=false but the upstream is always
// streaming.
func (s *OpenAIGatewayService) handleAnthropicBufferedStreamingResponse(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	originalModel string,
	billingModel string,
	upstreamModel string,
	startTime time.Time,
) (result *OpenAIForwardResult, retErr error) {
	shadow := opaqueClassifierTurnForRequest(c)
	beginResponsesSourceObservation(c)
	requestID := resp.Header.Get("x-request-id")
	outcome := openAICompatBufferedOutcome{}
	facts := &outcome.facts
	var usage OpenAIUsage
	defer func() {
		if result == nil && retErr != nil && facts.UsagePresent && GetOpsCyberPolicy(c) == nil {
			result = &OpenAIForwardResult{RequestID: requestID, UpstreamHeaders: resp.Header, Usage: usage,
				Model: originalModel, BillingModel: billingModel, UpstreamModel: upstreamModel, Duration: time.Since(startTime)}
		}
		finishOpenAICompatResponse(c, account, result, retErr, facts)
	}()

	finalResponse, observedUsage, acc, err := s.readOpenAICompatBufferedTerminal(resp, c, account, originalModel, "openai messages buffered", requestID, &outcome)
	usage = observedUsage
	if err != nil {
		var conversion *apicompat.UpstreamConversionError
		if errors.As(err, &conversion) {
			writeUpstreamConversionError(c, resp, "responses", PreOutputProtocolAnthropic, "server_error", conversion.Field, gatewayConversionText("Invalid upstream response event"), err)
		}
		var readErr *openAICompatBufferedReadError
		if errors.As(err, &readErr) && readErr != nil {
			return nil, readErr.cause
		}
		return nil, err
	}

	if finalResponse == nil {
		err := fmt.Errorf("upstream stream ended without terminal event")
		writeAnthropicError(c, http.StatusBadGateway, "api_error", MarkOpsGatewayTerminalError(c, "Upstream stream ended without a terminal response event"))
		return nil, err
	}
	observer := upstreamResponseModelObserverFromContext(c)
	if observer == nil {
		observer = beginUpstreamResponseModelObservation(c)
	}
	observer.Observe(finalResponse.Model, true)
	observer.observeOpenAITier(finalResponse.ServiceTier, true)

	if strings.TrimSpace(finalResponse.Status) == "failed" {
		payload := outcome.payload

		code := openAIStreamErrorField(payload, "code").String()
		param := openAIStreamErrorField(payload, "param").String()
		if hit, code, msg := detectOpenAICyberPolicy(payload); hit {
			MarkOpsCyberPolicy(c, CyberPolicyMark{
				Code:           code,
				Message:        msg,
				Body:           truncateString(string(payload), 4096),
				UpstreamStatus: http.StatusOK,
				UpstreamInTok:  usage.InputTokens,
				UpstreamOutTok: usage.OutputTokens,
			})
			clientMsg := msg
			if clientMsg == "" {
				clientMsg = "Request blocked by upstream cyber-security policy"
			}
			writeAnthropicError(c, http.StatusBadRequest, "invalid_request_error", clientMsg)
			return nil, newUpstreamError("openai cyber_policy: ", msg, opaqueDiagnosticTenant(c))
		}
		message := openAICompatFailedResponseMessage(finalResponse)
		legacyOpaque := captureOpenAIStateRejection(c, account, payload, message, "messages", false, nil)
		observeOpenAISSETerminalRejection(shadow, account, resp, "response.failed", 0, payload, false, legacyOpaque)
		if openAIStreamFailedEventShouldFailover(payload, message) {
			return nil, s.newOpenAIStreamFailoverErrorWithModel(c, account, false, requestID, payload, message, upstreamModel, resp.Header)
		}
		message = s.recordOpenAIStreamUpstreamError(c, account, false, requestID, "http_error", payload, message)
		// 统一走语义状态推断 + body 归一化（与 /v1/responses 路径一致），
		// 使按错误码配置的透传规则可命中。
		if status, errType, errMsg, matched := applyOpenAIStreamFailedErrorPassthroughRule(
			c, account.Platform, payload, message,
		); matched {
			if errMsg == "" {
				errMsg = message
			}
			MarkResponseCommitted(c)
			WriteTargetProtocolError(c, PreOutputProtocolAnthropic, status, errType, code, param, errMsg)
			return nil, newUpstreamError("upstream response failed (passthrough): ", errMsg, opaqueDiagnosticTenant(c))
		}
		WriteTargetProtocolError(c, PreOutputProtocolAnthropic, http.StatusBadGateway, "api_error", code, param, message)
		return nil, newUpstreamError("upstream response failed: ", message, opaqueDiagnosticTenant(c))
	}
	if strings.TrimSpace(finalResponse.Status) == "completed" {
		logOpenAISuccessMissingUsage(c.Request.Context(), c, account, resp, &usage, "response.completed", false, facts.UsagePresent)
	}

	// When the terminal event has an empty output array, reconstruct from
	// accumulated delta events so the client receives the full content.
	acc.SupplementResponseOutput(finalResponse)

	if err := acc.Err(); err != nil {
		writeUpstreamConversionError(c, resp, "responses", PreOutputProtocolAnthropic, "api_error", "", conversionErrorText(err), err)
		return nil, err
	}
	if err := apicompat.ValidateResponsesForAnthropic(finalResponse); err != nil {
		writeUpstreamConversionError(c, resp, "responses", PreOutputProtocolAnthropic, "api_error", "", conversionErrorText(err), err)
		return nil, err
	}
	anthropicResp := apicompat.ResponsesToAnthropicWithOptions(finalResponse, originalModel, m7ConversionOptions(c.Request.Context()))

	if s.responseHeaderFilter != nil {
		responseheaders.WriteFilteredHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)
	}
	c.Header("Content-Type", "application/json; charset=utf-8")
	payload, err := json.Marshal(anthropicResp)
	if err != nil {
		return nil, err
	}
	c.Status(http.StatusOK)
	_, writeErr := c.Writer.Write(payload)

	result = &OpenAIForwardResult{
		RequestID:                     requestID,
		UpstreamHeaders:               resp.Header,
		ResponseID:                    finalResponse.ID,
		Usage:                         usage,
		Model:                         originalModel,
		BillingModel:                  billingModel,
		UpstreamModel:                 upstreamModel,
		UpstreamResponseModel:         observedUpstreamResponseModel(c),
		UpstreamResponseModelConflict: observedUpstreamResponseModelConflict(c),
		UpstreamResponseServiceTier:   observedUpstreamResponseServiceTier(c),
		Stream:                        false,
		ClientDisconnect:              writeErr != nil,
		Duration:                      time.Since(startTime),
	}
	// Grok /v1/messages uses Responses upstream; count native search for surcharge.
	if account != nil && account.IsGrok() && finalResponse != nil {
		if body, err := json.Marshal(finalResponse); err == nil {
			if n := countGrokNativeSearchCallsFromJSONBytes(body); n > 0 {
				result.SearchCount = n
			}
		}
	}
	if writeErr != nil {
		cancelSchedClient(c)
		return result, writeErr
	}
	return result, nil
}

func (s *OpenAIGatewayService) recordOpenAIMessagesStreamUpstreamError(c *gin.Context, account *Account, upstreamRequestID, kind, message string) {
	if c == nil {
		return
	}
	message = sanitizeUpstreamErrorMessage(message)
	setOpsUpstreamError(c, http.StatusBadGateway, message, "")
	event := OpsUpstreamErrorEvent{
		ProxyID:            opsUpstreamProxyID(account),
		ProxyName:          opsUpstreamProxyName(account),
		Platform:           PlatformOpenAI,
		UpstreamStatusCode: http.StatusBadGateway,
		UpstreamRequestID:  strings.TrimSpace(upstreamRequestID),
		Kind:               kind,
		Message:            message,
	}
	if account != nil {
		event.Platform = account.Platform
		event.AccountID = account.ID
		event.AccountName = account.Name
	}
	appendOpsUpstreamError(c, event)
}

func isOpenAICompatDoneSentinelLine(line string) bool {
	payload, ok := extractOpenAISSEDataLine(line)
	return ok && strings.TrimSpace(payload) == "[DONE]"
}

// openAICompatBufferedReadError 只标记错误发生在上游响应体读取阶段；
// 具体端点自行决定是否允许重放请求，避免共享读取器扩大重试范围。
type openAICompatBufferedReadError struct {
	cause error
}

func (e *openAICompatBufferedReadError) Error() string { return e.cause.Error() }
func (e *openAICompatBufferedReadError) Unwrap() error { return e.cause }

func openAICompatTerminalResponse(event *apicompat.ResponsesStreamEvent, payload []byte) *apicompat.ResponsesResponse {
	if event == nil {
		return nil
	}
	if event.Response != nil {
		return event.Response
	}
	switch strings.TrimSpace(event.Type) {
	case "response.failed", "error":
		message := extractOpenAISSEErrorMessage(payload)
		if message == "" {
			message = "Upstream response failed"
		}
		return &apicompat.ResponsesResponse{
			Status: "failed",
			Error:  &apicompat.ResponsesError{Code: event.Code, Message: message},
		}
	default:
		return nil
	}
}

func (s *OpenAIGatewayService) readOpenAICompatBufferedTerminal(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	model string,
	logPrefix string,
	requestID string,
	outcomes ...*openAICompatBufferedOutcome,
) (*apicompat.ResponsesResponse, OpenAIUsage, *apicompat.BufferedResponseAccumulator, error) {
	facts := OpenAIForwardResult{ResponseFactsKnown: true, UsageSource: "missing", ResponseBodyKind: "sse"}
	defer func() {
		if len(outcomes) > 0 && outcomes[0] != nil {
			outcomes[0].facts = facts
		}
		finishOpenAICompatResponse(c, account, nil, nil, &facts)
	}()
	acc := apicompat.NewBufferedResponseAccumulator()
	var usage OpenAIUsage
	if resp == nil || resp.Body == nil {
		return nil, usage, acc, errors.New("upstream response body is nil")
	}

	relayLive := relayLivenessFor(c, account)
	scanner := s.newUpstreamSSEScanner(resp.Body, relayLive)

	streamInterval := time.Duration(0)
	if s.cfg != nil && s.cfg.Gateway.StreamDataIntervalTimeout > 0 {
		streamInterval = time.Duration(s.cfg.Gateway.StreamDataIntervalTimeout) * time.Second
	}
	var timeoutCh <-chan time.Time
	var timeoutTimer *time.Timer
	resetTimeout := func() {
		if streamInterval <= 0 {
			return
		}
		if timeoutTimer == nil {
			timeoutTimer = time.NewTimer(streamInterval)
			timeoutCh = timeoutTimer.C
			return
		}
		if !timeoutTimer.Stop() {
			select {
			case <-timeoutTimer.C:
			default:
			}
		}
		timeoutTimer.Reset(streamInterval)
	}
	stopTimeout := func() {
		if timeoutTimer == nil {
			return
		}
		if !timeoutTimer.Stop() {
			select {
			case <-timeoutTimer.C:
			default:
			}
		}
	}
	resetTimeout()
	defer stopTimeout()

	type scanEvent struct {
		line string
		err  error
	}
	events := make(chan scanEvent, 16)
	done := make(chan struct{})
	go func() {
		defer close(events)
		for scanner.Scan() {
			select {
			case events <- scanEvent{line: scanner.Text()}:
			case <-done:
				return
			}
		}
		if err := scanner.Err(); err != nil {
			select {
			case events <- scanEvent{err: err}:
			case <-done:
			}
		}
	}()
	defer close(done)

	processFrame := func(frame openAICompatSSEFrame) (*apicompat.ResponsesResponse, error) {
		terminal := observeOpenAICompatFrame(c, resp, frame, &usage, &facts)
		if terminal.Seen && len(outcomes) > 0 && outcomes[0] != nil {
			outcomes[0].terminal = terminal
			outcomes[0].payload = []byte(frame.Data)
		}
		if terminal.Failure {
			if terminal.Valid {
				if rejection := s.handleM7EncryptedFailure(c.Request.Context(), c, account, []byte(frame.Data), terminal.WrappedStatus, false, true); rejection != nil {
					return nil, rejection
				}
			}
			if !terminal.Valid {
				return nil, &apicompat.UpstreamConversionError{Field: "response", Reason: terminal.Reason, SourceProtocol: "responses"}
			}
			return openAICompatFailedTerminalResponse(terminal, []byte(frame.Data)), nil
		}
		payload := openAICompatPayloadWithEventType(frame.Data, frame.EventType)
		payload = string(restoreCodexToolNamesFromContext(c, []byte(payload)))
		var event apicompat.ResponsesStreamEvent
		if err := json.Unmarshal([]byte(payload), &event); err != nil {
			if conversionErr := m7ResponseDecodeError(payload, terminal, err); conversionErr != nil {
				return nil, conversionErr
			}
			return nil, nil // Keep ignoring unrelated extension DTO fields.
		}
		observeSchedPayload(c, []byte(payload))
		if terminal.Seen && terminal.Valid {
			event.Type = terminal.EventType
			if event.Response != nil {
				event.Response.Status = terminal.Status
			}
		}
		noteConvertedOpaqueMarkerTool(c, event.Type, payload)
		acc.ProcessEvent(&event)
		if err := acc.Err(); err != nil {
			return nil, err
		}
		if terminal.Seen && terminal.Valid && event.Response != nil {
			if event.Response.Usage == nil {
				event.Response.Usage = event.Usage
			}
			return openAICompatTerminalResponse(&event, []byte(payload)), nil
		}
		return nil, nil
	}
	var parser m7CompatSSEFrameParser
	for {
		select {
		case ev, ok := <-events:
			if !ok {
				if frame, complete := parser.Finish(); complete {
					response, err := processFrame(frame)
					return response, usage, acc, err
				}
				return nil, usage, acc, nil
			}
			resetTimeout()
			if ev.err != nil {
				// A complete last JSON data frame remains valid without a final blank line.
				if frame, complete := parser.Finish(); complete {
					if response, err := processFrame(frame); response != nil || err != nil {
						return response, usage, acc, err
					}
				}
				noteSchedError(c, ev.err)
				return nil, usage, acc, &openAICompatBufferedReadError{cause: ev.err}
			}
			if isOpenAICompatDoneSentinelLine(ev.line) {
				return nil, usage, acc, nil
			}
			if frame, complete := parser.AddLine(ev.line); complete {
				if response, err := processFrame(frame); response != nil || err != nil {
					return response, usage, acc, err
				}
			}

		case <-timeoutCh:
			// xy2api resilience: relay keep-alive frames keep the stream alive (design §7.8).
			if rest := streamInterval - time.Since(relayLive.lastActivity(time.Time{})); rest > 0 {
				timeoutTimer.Reset(rest)
				continue
			}
			_ = resp.Body.Close()
			logger.L().Warn(logPrefix+": data interval timeout",
				zap.String("request_id", requestID),
				zap.Duration("interval", streamInterval),
			)
			// xy2api resilience (review G1): the stall bookkeeping of the
			// Responses stream.
			noteSchedStall(c)
			s.noteOpenAICompatStall(c, account, model)
			return nil, usage, acc, fmt.Errorf("stream data interval timeout")
		}
	}
}

// handleAnthropicStreamingResponse reads Responses SSE events from upstream,
// converts each to Anthropic SSE events, and writes them to the client.
// When StreamKeepaliveInterval is configured, it uses a goroutine + channel
// pattern to send Anthropic ping events during periods of upstream silence,
// preventing proxy/client timeout disconnections.
func (s *OpenAIGatewayService) handleAnthropicStreamingResponse(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	originalModel string,
	billingModel string,
	upstreamModel string,
	startTime time.Time,
) (result *OpenAIForwardResult, retErr error) {
	shadow := opaqueClassifierTurnForRequest(c)
	beginResponsesSourceObservation(c)
	facts := OpenAIForwardResult{ResponseFactsKnown: true, UsageSource: "missing", ResponseBodyKind: "sse"}
	var conversionErr error
	conversionBeforeOutput := false
	defer func() {
		if conversionErr != nil {
			retErr = conversionErr
			if conversionBeforeOutput && result != nil && !openAIUsageHasTokens(&result.Usage) {
				result = nil
			}
		}
		finishOpenAICompatResponse(c, account, result, retErr, &facts)
	}()
	requestID := resp.Header.Get("x-request-id")
	writeStreamHeaders := s.newStreamHeaderWriter(c, resp.Header)

	state := apicompat.NewResponsesEventToAnthropicStateWithOptions(m7ConversionOptions(c.Request.Context()))
	state.Model = originalModel
	var usage OpenAIUsage
	responseID := ""
	var firstTokenMs *int
	firstChunk := true
	clientDisconnected := false
	clientOutputStarted := false
	var keepaliveInterval time.Duration
	var keepaliveTimer *time.Timer
	var lastDownstreamWriteAt time.Time
	resetKeepaliveTimer := func() {
		if keepaliveTimer == nil {
			return
		}
		remaining := time.Until(lastDownstreamWriteAt.Add(keepaliveInterval))
		if remaining < 0 {
			remaining = 0
		}
		if !keepaliveTimer.Stop() {
			select {
			case <-keepaliveTimer.C:
			default:
			}
		}
		keepaliveTimer.Reset(remaining)
	}
	noteDownstreamWrite := func() {
		lastDownstreamWriteAt = time.Now()
		resetKeepaliveTimer()
	}
	stopPreludeCancel := func() bool { return false }
	stagePrelude := resilience.Current().PreludeStagingOn()
	writeClient := func(data string) error {
		if !stagePrelude && !openAICompatFirstEventOf(resp).disarm() {
			return s.openAICompatFirstEventTimeout(c.Request.Context(), c, account, openAICompatFirstEventOf(resp), "first_output", resp.Header)
		}
		n, err := fmt.Fprint(c.Writer, data)
		if n > 0 {
			clientOutputStarted = true
			noteDownstreamWrite()
			stopPreludeCancel()
		}
		if err == nil && n != len(data) {
			return io.ErrShortWrite
		}
		return err
	}
	var pendingPrelude openAICompatPreludeBuffer
	preludeTrace := beginOpenAIPreludeTrace(c.Request.Context(), stagePrelude)
	// preludeBodyClosed is set before the cancel AfterFunc closes the body.
	// A cancel racing the first write runs it although output started; the
	// read error that follows is that cancel, not an upstream break.
	var preludeBodyClosed atomic.Bool
	if stagePrelude {
		stopPreludeCancel = context.AfterFunc(c.Request.Context(), func() {
			preludeBodyClosed.Store(true)
			_ = resp.Body.Close()
		})
		defer func() {
			// Cancellation can become visible before its AfterFunc starts.
			// If cleanup wins that race, it must still close the upstream.
			if stopPreludeCancel() && c.Request.Context().Err() != nil {
				_ = resp.Body.Close()
			}
		}()
	}
	canReplayPrelude := func() bool {
		return conversionErr == nil && stagePrelude && c.Request.Context().Err() == nil && !clientDisconnected && !openAIStreamClientOutputStarted(c, clientOutputStarted)
	}
	canceledPrelude := func() error {
		if conversionErr == nil && stagePrelude && !openAIStreamClientOutputStarted(c, clientOutputStarted) {
			return c.Request.Context().Err()
		}
		return nil
	}
	canceledAfterOutput := func() bool {
		if !preludeBodyClosed.Load() {
			return false
		}
		clientDisconnected = true
		cancelSchedClient(c)
		return true
	}
	var streamFailoverErr error
	var streamNonFailoverErr error
	terminalEventType := ""
	searchCount := 0
	streamSearchSeen := make(map[string]struct{})
	countSearch := account != nil && account.IsGrok()

	relayLive := relayLivenessFor(c, account)
	scanner := s.newUpstreamSSEScanner(resp.Body, relayLive)
	firstEvent := openAICompatFirstEventOf(resp)
	latchConversionError := func(err error, message conversionTerminalText) bool {
		conversionBeforeOutput = !c.Writer.Written()
		conversionErr, streamNonFailoverErr = err, err
		pendingPrelude.take()
		firstEvent.disarm()
		stopPreludeCancel()
		writeUpstreamConversionError(c, resp, "responses", PreOutputProtocolAnthropic, "api_error", "", message, err)
		if conversionBeforeOutput {
			_ = resp.Body.Close()
		}
		return conversionBeforeOutput
	}

	streamInterval := time.Duration(0)
	if s.cfg != nil && s.cfg.Gateway.StreamDataIntervalTimeout > 0 {
		streamInterval = time.Duration(s.cfg.Gateway.StreamDataIntervalTimeout) * time.Second
	}
	// xy2api resilience (review G1): check often enough to notice a stall
	// within 5 s, and apply the text stall threshold after output (§7.5).
	stallCheckBase := resilienceStallCheckBase(streamInterval)
	var intervalTicker *time.Ticker
	if stallCheckBase > 0 {
		intervalTicker = time.NewTicker(resilienceStallCheckPeriod(stallCheckBase))
		defer intervalTicker.Stop()
	}
	var intervalCh <-chan time.Time
	if intervalTicker != nil {
		intervalCh = intervalTicker.C
	}
	observer := upstreamResponseModelObserverFromContext(c)
	if observer == nil {
		observer = beginUpstreamResponseModelObservation(c)
	}

	// resultWithUsage builds the final result snapshot.
	resultWithUsage := func() *OpenAIForwardResult {
		out := &OpenAIForwardResult{
			RequestID:                     requestID,
			UpstreamHeaders:               resp.Header,
			ResponseID:                    responseID,
			Usage:                         usage,
			Model:                         originalModel,
			BillingModel:                  billingModel,
			UpstreamModel:                 upstreamModel,
			UpstreamResponseModel:         observedUpstreamResponseModel(c),
			UpstreamResponseModelConflict: observedUpstreamResponseModelConflict(c),
			UpstreamResponseServiceTier:   observedUpstreamResponseServiceTier(c),
			Stream:                        true,
			Duration:                      time.Since(startTime),
			FirstTokenMs:                  schedFirstEvent(c, startTime, relayLive.firstTokenMs(firstTokenMs, startTime, s.openAITTFTMode(c.Request.Context()))),
			ClientDisconnect:              clientDisconnected,
		}
		if searchCount > 0 {
			out.SearchCount = searchCount
		}
		return out
	}

	// processDataLine handles a single "data: ..." SSE line from upstream.
	processDataLine := func(payload string, terminal OpenAIResponsesTerminal, sourceEvent string) bool {
		payload = string(restoreCodexToolNamesFromContext(c, []byte(payload)))
		if firstChunk {
			firstChunk = false
			ms := int(time.Since(startTime).Milliseconds())
			firstTokenMs = &ms
			schedFirstEvent(c, startTime, relayLive.firstTokenMs(firstTokenMs, startTime, s.openAITTFTMode(c.Request.Context())))
		}
		if countSearch {
			searchCount += countGrokNativeSearchCallsInSSEDataDedup([]byte(payload), streamSearchSeen)
		}

		var event apicompat.ResponsesStreamEvent
		if terminal.Failure {
			event.Type = terminal.EventType
		} else if err := json.Unmarshal([]byte(payload), &event); err != nil {
			if conversionErr := m7ResponseDecodeError(payload, terminal, err); conversionErr != nil {
				return latchConversionError(conversionErr, gatewayConversionText("Invalid upstream response event")) || (terminal.Seen && terminal.Valid)
			}
			return false // Unknown extension DTO fields retain the existing ignore behavior.
		}
		if terminal.Seen && terminal.Valid {
			event.Type = terminal.EventType
			if event.Response != nil {
				event.Response.Status = terminal.Status
			}
		}

		observeOpenAIPreludeCreated(preludeTrace, event.Type)
		holdPrelude := stagePrelude && !clientOutputStarted && openAICompatPreludeEvent(&event, []byte(payload), sourceEvent)
		if !holdPrelude && !firstEvent.disarm() && !clientDisconnected {
			streamFailoverErr = s.openAICompatFirstEventTimeout(c.Request.Context(), c, account, firstEvent, "first_output", resp.Header)
			return true
		}
		if stagePrelude && !clientOutputStarted && terminal.Failure {
			pendingPrelude.take()
		}
		if stagePrelude && !openAIStreamClientOutputStarted(c, clientOutputStarted) {
			if err := c.Request.Context().Err(); err != nil {
				streamNonFailoverErr = err
				return true
			}
		}
		observeSchedPayload(c, []byte(payload), sourceEvent)
		observer.ObserveOpenAI([]byte(payload), event.Type)

		eventType := strings.TrimSpace(event.Type)
		isBareErrorEvent := eventType == "error"
		isTerminalEvent := terminal.Seen && terminal.Valid
		if isTerminalEvent {
			terminalEventType = eventType
			if event.Response != nil {
				if id := strings.TrimSpace(event.Response.ID); id != "" {
					responseID = id
				}
			}

			// cyber_policy 致命不可重试：标记供 handler 事后记录；以 Anthropic SSE error 事件
			// 回写让客户端感知并停止重试（F4），丢弃后续转换输出。
			if terminal.Failure {
				payloadBytes := []byte(payload)

				if hit, code, msg := detectOpenAICyberPolicy(payloadBytes); hit {
					MarkOpsCyberPolicy(c, CyberPolicyMark{
						Code:           code,
						Message:        msg,
						Body:           truncateString(payload, 4096),
						UpstreamStatus: http.StatusOK,
						UpstreamInTok:  usage.InputTokens,
						UpstreamOutTok: usage.OutputTokens,
					})
					if !clientDisconnected {
						writeStreamHeaders()
						clientMsg := msg
						if clientMsg == "" {
							clientMsg = "Request blocked by upstream cyber-security policy"
						}
						if _, err := fmt.Fprint(c.Writer, buildAnthropicStreamErrorSSE("invalid_request_error", clientMsg)); err == nil {
							c.Writer.Flush()
						}
						clientDisconnected = true
						cancelSchedClient(c)
					}
					return true
				}
				message := extractOpenAISSEErrorMessage(payloadBytes)
				if rejection := s.handleM7EncryptedFailure(c.Request.Context(), c, account, payloadBytes, terminal.WrappedStatus, openAIStreamClientOutputStarted(c, clientOutputStarted), true); rejection != nil {
					observeOpenAISSETerminalRejection(shadow, account, resp, eventType, terminal.WrappedStatus, payloadBytes, clientOutputStarted, true)
					streamNonFailoverErr = rejection
					return true
				}

				// Once Anthropic output has started, switching accounts would splice
				// two model streams together. Surface a proper Anthropic error event
				// instead of returning a failover error that the handler cannot retry.
				legacyOpaque := captureOpenAIStateRejection(c, account, payloadBytes, message, "messages", clientOutputStarted, nil)
				observeOpenAISSETerminalRejection(shadow, account, resp, eventType, terminal.WrappedStatus, payloadBytes, clientOutputStarted, legacyOpaque)
				wrappedStatus, malformed := terminal.WrappedStatus, !terminal.Valid
				if !malformed && !clientDisconnected && !openAIStreamClientOutputStarted(c, clientOutputStarted) && c.Request.Context().Err() == nil {
					if failure := s.failoverOpenAIStreamModelAvailability(c.Request.Context(), c, account, payloadBytes, message, resp.Header, upstreamModel, false, wrappedStatus); failure != nil {
						streamFailoverErr = failure
						return true
					}
				}
				shouldFailover := openAIStreamFailedEventShouldFailover(payloadBytes, message)
				if isBareErrorEvent {
					shouldFailover = openAIStreamErrorEventShouldFailover(payloadBytes, message)
				}
				if !clientDisconnected && !openAIStreamClientOutputStarted(c, clientOutputStarted) && c.Request.Context().Err() == nil && shouldFailover {
					streamFailoverErr = s.newOpenAIStreamFailoverErrorWithModel(c, account, false, requestID, payloadBytes, message, upstreamModel, resp.Header)
					return true
				}
				if !clientOutputStarted {
					releaseOpenAIPrelude(preludeTrace, event.Type, []byte(payload))
				}
				if _, modelUnavailable := openAIStreamModelAvailabilityStatus(payloadBytes, message, wrappedStatus); !malformed && modelUnavailable && openAIStreamClientOutputStarted(c, clientOutputStarted) {
					s.handleOpenAIStreamFailureAfterOutput(c.Request.Context(), c, account, resp, payloadBytes, message, upstreamModel, wrappedStatus)
				} else {
					s.resilienceOpenAIFailedAfterOutput(c.Request.Context(), account, resp, payloadBytes, message, clientOutputStarted)
				}
				message = s.recordOpenAIStreamUpstreamError(c, account, false, requestID, "http_error", payloadBytes, message)
				errStatus, errType, errMsg := http.StatusBadGateway, "api_error", message
				// 统一走语义状态推断 + body 归一化（与 /v1/responses 路径一致），
				// 使按错误码配置的透传规则可命中。
				if status, et, em, matched := applyOpenAIStreamFailedErrorPassthroughRule(
					c, account.Platform, payloadBytes, message,
				); matched {
					if em == "" {
						em = errMsg
					}
					errStatus, errType, errMsg = status, et, em
					MarkResponseCommitted(c)
				}
				if !clientDisconnected {
					code := openAIStreamErrorField(payloadBytes, "code").String()
					param := openAIStreamErrorField(payloadBytes, "param").String()
					WriteTargetProtocolError(c, PreOutputProtocolAnthropic, errStatus, errType, code, param, errMsg)
				}

				streamNonFailoverErr = newUpstreamError("upstream response failed: ", errMsg, opaqueDiagnosticTenant(c))
				return true
			}
		}

		noteConvertedOpaqueMarkerTool(c, event.Type, payload)
		// Convert to Anthropic events
		if holdPrelude {
			if err := pendingPrelude.add(event, len(payload)); err != nil {
				failoverErr := s.newOpenAIStreamFailoverError(c, account, false, requestID, nil, "OpenAI compatibility prelude staging limit exceeded")
				failoverErr.SafeToFailoverAfterWrite = true
				streamFailoverErr = failoverErr
				return true
			}
			if resilience.ResponsesEventOutputDisposition(event.Type, []byte(payload)).Staged {
				resilience.StateFrom(c.Request.Context()).NotePreludeStaged(startTime)
			}
			deferredOpenAIAnthropicEvents(&event, state, true)
			if err := state.Err(); err != nil {
				return latchConversionError(err, conversionErrorText(err)) || (terminal.Seen && terminal.Valid)
			}
			return false
		}
		if !holdPrelude && !clientOutputStarted && event.Type != "response.created" {
			releaseOpenAIPrelude(preludeTrace, event.Type, []byte(payload))
		}
		var events []apicompat.AnthropicStreamEvent
		if stagePrelude {
			for _, pending := range pendingPrelude.take() {
				events = append(events, deferredOpenAIAnthropicEvents(&pending, state, false)...)
			}
			events = append(events, deferredOpenAIAnthropicEvents(&event, state, false)...)
		} else {
			events = apicompat.ResponsesEventToAnthropicEvents(&event, state)
		}
		if err := state.Err(); err != nil {
			return latchConversionError(err, conversionErrorText(err)) || (terminal.Seen && terminal.Valid)
		}
		if !clientDisconnected {
			for _, evt := range events {
				sse, err := apicompat.ResponsesAnthropicEventToSSE(evt)
				if err != nil {
					logger.L().Warn("openai messages stream: failed to marshal event",
						zap.Error(err),
						zap.String("request_id", requestID),
					)
					continue
				}
				writeStreamHeaders()
				if err := writeClient(sse); err != nil {
					clientDisconnected = true
					cancelSchedClient(c)
					logger.L().Info("openai messages stream: client disconnected, continuing to drain upstream for billing",
						zap.String("request_id", requestID),
					)
					break
				}
				clientOutputStarted = true
			}
		}
		if len(events) > 0 && !clientDisconnected {
			c.Writer.Flush()
		}
		return isTerminalEvent
	}

	// finalizeStream sends any remaining Anthropic events and returns the result.
	finalizeStream := func() (*OpenAIForwardResult, error) {
		if err := canceledPrelude(); err != nil {
			if facts.UsagePresent {
				resilience.StateFrom(c.Request.Context()).ResolveDisconnect()
				clientDisconnected = true
				return resultWithUsage(), err
			}
			return nil, err
		}
		if streamFailoverErr != nil {
			if !facts.UsagePresent && canReplayPrelude() {
				return nil, streamFailoverErr
			}
			return resultWithUsage(), streamFailoverErr
		}
		if streamNonFailoverErr != nil {
			return resultWithUsage(), streamNonFailoverErr
		}
		finalEvents := apicompat.FinalizeResponsesAnthropicStream(state)
		if err := state.Err(); err != nil {
			writeUpstreamConversionError(c, resp, "responses", PreOutputProtocolAnthropic, "api_error", "", conversionErrorText(err), err)
			return resultWithUsage(), err
		}
		if len(finalEvents) > 0 && !clientDisconnected {
			for _, evt := range finalEvents {
				sse, err := apicompat.ResponsesAnthropicEventToSSE(evt)
				if err != nil {
					continue
				}
				writeStreamHeaders()
				if err := writeClient(sse); err != nil {
					clientDisconnected = true
					cancelSchedClient(c)
					logger.L().Info("openai messages stream: client disconnected during final flush",
						zap.String("request_id", requestID),
					)
					break
				}
				clientOutputStarted = true
			}
			if !clientDisconnected {
				c.Writer.Flush()
			}
		}
		logOpenAISuccessMissingUsage(c.Request.Context(), c, account, resp, &usage, terminalEventType, clientDisconnected, facts.UsagePresent)
		return resultWithUsage(), nil
	}

	// handleScanErr logs scanner errors if meaningful.
	handleScanErr := func(err error) {
		if err != nil && !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
			logger.L().Warn("openai messages stream: read error",
				zap.Error(err),
				zap.String("request_id", requestID),
			)
			resilienceStreamBrokenAfterOutput(c.Request.Context(), s.rateLimitService, account, resp, err, clientOutputStarted && !clientDisconnected)
		}
	}
	missingTerminalErr := func() (*OpenAIForwardResult, error) {
		if conversionErr != nil {
			return resultWithUsage(), conversionErr
		}
		if err := canceledPrelude(); err != nil {
			if facts.UsagePresent {
				resilience.StateFrom(c.Request.Context()).ResolveDisconnect()
				clientDisconnected = true
				return resultWithUsage(), err
			}
			return nil, err
		}
		// Closing the body under the reader may also end the scan cleanly.
		if canceledAfterOutput() {
			return resultWithUsage(), fmt.Errorf("stream usage incomplete: %w", c.Request.Context().Err())
		}
		message := "OpenAI messages stream ended before a terminal event"
		if canReplayPrelude() {
			return nil, s.newOpenAIStreamFailoverErrorWithModel(c, account, false, requestID, nil, message, upstreamModel, resp.Header)
		}
		result := resultWithUsage()
		if clientDisconnected {
			return result, fmt.Errorf("stream usage incomplete: missing terminal event")
		}
		if !clientOutputStarted {
			return result, s.newOpenAIStreamFailoverError(c, account, false, requestID, nil, message)
		}
		s.recordOpenAIMessagesStreamUpstreamError(c, account, requestID, "stream_missing_terminal", message)
		resilienceStreamBrokenAfterOutput(c.Request.Context(), s.rateLimitService, account, resp, nil, true)
		return result, fmt.Errorf("stream usage incomplete: missing terminal event")
	}
	processFrame := func(frame openAICompatSSEFrame) bool {
		terminal := observeOpenAICompatFrame(c, resp, frame, &usage, &facts)
		if conversionErr != nil {
			return terminal.Seen && terminal.Valid
		}
		if terminal.Failure && !terminal.Valid {
			return latchConversionError(&apicompat.UpstreamConversionError{Field: "response", Reason: terminal.Reason, SourceProtocol: "responses"}, gatewayConversionText("Invalid upstream response event"))
		}
		payload := frame.Data
		if !terminal.Failure {
			payload = openAICompatPayloadWithEventType(payload, frame.EventType)
		}
		return processDataLine(payload, terminal, frame.EventType)
	}

	// ── Determine keepalive interval ──
	keepaliveInterval = 0
	if s.cfg != nil && s.cfg.Gateway.StreamKeepaliveInterval > 0 {
		keepaliveInterval = time.Duration(s.cfg.Gateway.StreamKeepaliveInterval) * time.Second
	}

	// ── No keepalive: fast synchronous path (no goroutine overhead) ──
	if streamInterval <= 0 && keepaliveInterval <= 0 {
		var parser m7CompatSSEFrameParser
		for scanner.Scan() {
			if !stagePrelude && !firstEvent.disarm() && !clientDisconnected {
				return nil, s.openAICompatFirstEventTimeout(c.Request.Context(), c, account, firstEvent, "first_event", resp.Header)
			}
			line := scanner.Text()
			if isOpenAICompatDoneSentinelLine(line) {
				return missingTerminalErr()
			}
			frame, ok := parser.AddLine(line)
			if !ok {
				continue
			}
			if processFrame(frame) {
				return finalizeStream()
			}
		}
		if err := scanner.Err(); err != nil {
			noteSchedError(c, err)
			if cancelErr := canceledPrelude(); cancelErr != nil {
				if facts.UsagePresent {
					resilience.StateFrom(c.Request.Context()).ResolveDisconnect()
					clientDisconnected = true
					return resultWithUsage(), cancelErr
				}
				return nil, cancelErr
			}
			if canceledAfterOutput() {
				return resultWithUsage(), fmt.Errorf("stream usage incomplete: %w", c.Request.Context().Err())
			}
			if !clientDisconnected && firstEvent.expired() && c.Request.Context().Err() == nil {
				return nil, s.openAICompatFirstEventTimeout(c.Request.Context(), c, account, firstEvent, "first_event", resp.Header)
			}
			if canReplayPrelude() && !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
				return nil, s.newOpenAIStreamFailoverErrorWithModel(c, account, false, requestID, nil, "OpenAI stream read failed before content", upstreamModel, resp.Header)
			}
			handleScanErr(err)
			return resultWithUsage(), fmt.Errorf("stream usage incomplete: %w", err)
		}
		if frame, ok := parser.Finish(); ok {
			if strings.TrimSpace(frame.Data) == "[DONE]" {
				return missingTerminalErr()
			}
			if processFrame(frame) {
				return finalizeStream()
			}
		}
		return missingTerminalErr()
	}

	// ── With keepalive: goroutine + channel + select ──
	type scanEvent struct {
		line string
		err  error
	}
	events := make(chan scanEvent, 16)
	done := make(chan struct{})
	var lastReadAt int64
	atomic.StoreInt64(&lastReadAt, time.Now().UnixNano())
	sendEvent := func(ev scanEvent) bool {
		select {
		case events <- ev:
			return true
		case <-done:
			return false
		}
	}
	go func() {
		defer close(events)
		for scanner.Scan() {
			atomic.StoreInt64(&lastReadAt, time.Now().UnixNano())
			if !sendEvent(scanEvent{line: scanner.Text()}) {
				return
			}
		}
		if err := scanner.Err(); err != nil {
			_ = sendEvent(scanEvent{err: err})
		}
	}()
	defer close(done)

	var keepaliveCh <-chan time.Time
	if keepaliveInterval > 0 {
		if k := keepaliveFrom(c); k != nil {
			k.suspend()
		}
		lastDownstreamWriteAt = openAIKeepaliveLastWrite(c)
		remaining := time.Until(lastDownstreamWriteAt.Add(keepaliveInterval))
		if remaining < 0 {
			remaining = 0
		}
		keepaliveTimer = time.NewTimer(remaining)
		defer keepaliveTimer.Stop()
		keepaliveCh = keepaliveTimer.C
	}
	var parser m7CompatSSEFrameParser

	for {
		select {
		case ev, ok := <-events:
			if !ok {
				// Upstream closed
				if frame, ok := parser.Finish(); ok {
					if strings.TrimSpace(frame.Data) == "[DONE]" {
						return missingTerminalErr()
					}
					if processFrame(frame) {
						return finalizeStream()
					}
				}
				return missingTerminalErr()
			}
			if ev.err != nil {
				noteSchedError(c, ev.err)
				if cancelErr := canceledPrelude(); cancelErr != nil {
					if facts.UsagePresent {
						resilience.StateFrom(c.Request.Context()).ResolveDisconnect()
						clientDisconnected = true
						return resultWithUsage(), cancelErr
					}
					return nil, cancelErr
				}
				if canceledAfterOutput() {
					return resultWithUsage(), fmt.Errorf("stream usage incomplete: %w", c.Request.Context().Err())
				}
				if !clientDisconnected && firstEvent.expired() && c.Request.Context().Err() == nil {
					return nil, s.openAICompatFirstEventTimeout(c.Request.Context(), c, account, firstEvent, "first_event", resp.Header)
				}
				if canReplayPrelude() && !errors.Is(ev.err, context.Canceled) && !errors.Is(ev.err, context.DeadlineExceeded) {
					return nil, s.newOpenAIStreamFailoverErrorWithModel(c, account, false, requestID, nil, "OpenAI stream read failed before content", upstreamModel, resp.Header)
				}
				handleScanErr(ev.err)
				return resultWithUsage(), fmt.Errorf("stream usage incomplete: %w", ev.err)
			}
			if !stagePrelude && !firstEvent.disarm() && !clientDisconnected {
				return nil, s.openAICompatFirstEventTimeout(c.Request.Context(), c, account, firstEvent, "first_event", resp.Header)
			}
			line := ev.line
			if isOpenAICompatDoneSentinelLine(line) {
				return missingTerminalErr()
			}
			frame, ok := parser.AddLine(line)
			if !ok {
				continue
			}
			if processFrame(frame) {
				return finalizeStream()
			}

		case <-intervalCh:
			lastRead := relayLive.lastActivity(time.Unix(0, atomic.LoadInt64(&lastReadAt)))
			stallThreshold := resilienceStallThreshold(streamInterval, openAIStreamClientOutputStarted(c, false))
			if stallThreshold <= 0 || time.Since(lastRead) < stallThreshold {
				continue
			}
			// Before the first upstream line the first-output guard owns
			// the attempt and switches it at its tier.
			if firstEvent.ownsStall() {
				continue
			}
			if clientDisconnected {
				return resultWithUsage(), fmt.Errorf("stream usage incomplete after timeout")
			}
			logger.L().Warn("openai messages stream: data interval timeout",
				zap.String("request_id", requestID),
				zap.String("model", originalModel),
				zap.Duration("interval", stallThreshold),
			)
			noteSchedStall(c)
			s.noteOpenAICompatStall(c, account, originalModel)
			if canReplayPrelude() {
				return nil, s.newOpenAIStreamFailoverErrorWithModel(c, account, false, requestID, nil, "OpenAI stream stalled before content", upstreamModel, resp.Header)
			}
			return resultWithUsage(), fmt.Errorf("stream data interval timeout")

		case <-keepaliveCh:
			if clientDisconnected {
				continue
			}
			// Before message_start, comments keep the connection alive without
			// opening a protocol stream that could belong to a failed attempt.
			writeStableStreamHeaders(c)
			frame := "event: ping\ndata: {\"type\":\"ping\"}\n\n"
			if stagePrelude && !clientOutputStarted {
				frame = ":\n\n"
			}
			var err error
			if stagePrelude && !clientOutputStarted {
				_, err = writeOpenAIStreamKeepalive(c, c.Writer, []byte(frame), true)
			} else {
				var n int
				n, err = fmt.Fprint(c.Writer, frame)
				recordOpenAIStreamKeepaliveBytes(c, n)
			}
			if err != nil {
				// Client disconnected
				logger.L().Info("openai messages stream: client disconnected during keepalive",
					zap.String("request_id", requestID),
				)
				clientDisconnected = true
				cancelSchedClient(c)
				continue
			}
			noteDownstreamWrite()
			// xy2api resilience (review G1): a heartbeat, not output; before
			// the first upstream line the attempt may still fail over.
			if !stagePrelude {
				clientOutputStarted = true
			}
			c.Writer.Flush()
		}
	}
}

// writeAnthropicError writes an error response in Anthropic Messages API format.
func writeAnthropicError(c *gin.Context, statusCode int, errType, message string) {
	WriteTargetProtocolError(c, PreOutputProtocolAnthropic, statusCode, errType, "", "", message)
}

// buildAnthropicStreamErrorSSE builds one Anthropic SSE `error` event so a
// streaming response can terminate with a visible error (e.g. upstream
// cyber_policy) and programmatic clients stop retrying.
// Marshal 失败的兜底仅保留固定提示。
func buildAnthropicStreamErrorSSE(errType, message string) string {
	payload, err := json.Marshal(gin.H{
		"type": "error",
		"error": gin.H{
			"type":    errType,
			"message": message,
		},
	})
	if err != nil {
		return "event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"" + errType + "\",\"message\":\"upstream error\"}}\n\n"
	}
	return "event: error\ndata: " + string(payload) + "\n\n"
}

func copyOpenAIUsageFromResponsesUsage(usage *apicompat.ResponsesUsage) OpenAIUsage {
	if usage == nil {
		return OpenAIUsage{}
	}
	result := OpenAIUsage{
		CacheReadSource:          usage.CacheReadSource,
		CacheWriteSource:         usage.CacheWriteSource,
		InputTokens:              usage.InputTokens,
		OutputTokens:             usage.OutputTokens,
		CacheCreationInputTokens: usage.CacheCreationInputTokens,
	}
	if usage.InputTokensDetails != nil {
		result.CacheReadInputTokens = usage.InputTokensDetails.CachedTokens
	}
	return result
}
