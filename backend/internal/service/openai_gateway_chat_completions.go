package service

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai_compat"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/responseheaders"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
	"go.uber.org/zap"
)

// cursorResponsesUnsupportedFields are top-level Responses API parameters that
// Codex upstreams reject with "Unsupported parameter: ...". They must be
// stripped when forwarding a raw client body through the Responses-shape
// short-circuit in ForwardAsChatCompletions (see isResponsesShape branch).
// The normal Chat Completions → Responses conversion path is unaffected
// because ChatCompletionsRequest has no fields for these parameters — unknown
// fields are dropped naturally by json.Unmarshal. Kept semantically in sync
// with the list in openai_gateway_service.go:2034 used by the /v1/responses
// passthrough path.
var cursorResponsesUnsupportedFields = []string{
	"metadata",
	"stream_options",
}

// ForwardAsChatCompletions accepts a Chat Completions request body, converts it
// to OpenAI Responses API format, forwards to the OpenAI upstream, and converts
// the response back to Chat Completions format.
//
// 历史背景：该函数原本对所有 OpenAI 账号无差别走 CC→Responses 转换 + /v1/responses
// 端点——这在 OAuth（ChatGPT 内部 API 仅支持 Responses）和官方 APIKey 账号上是
// 正确的，但 XY2API 接入 DeepSeek/Kimi/GLM 等第三方 OpenAI 兼容上游后假设破裂：
// 这些上游普遍只支持 /v1/chat/completions，无 /v1/responses 端点。
//
// 当前路由策略：
//   - CN 账号以 credentials.api_protocol 为权威；adaptive/chat_completions 入站 Chat
//     直转原生 CC，anthropic 走原生 Anthropic，responses 走 Responses
//   - 其他 APIKey 账号仍按覆盖模式/探测标记分流（详见
//     openai_compat.ShouldUseResponsesAPI）
func (s *OpenAIGatewayService) ForwardAsChatCompletions(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	body []byte,
	promptCacheKey string,
	defaultMappedModel string,
) (result *OpenAIForwardResult, forwardErr error) {
	// This account attempt's dispatch state (observation only).
	ctx = withOpaqueAttempt(ctx, account)
	defer startOpaqueMarkerHTTP(ctx, c, body, s.opaqueMarkerAlert(ctx, account))(&forwardErr)
	ctx, tierAttempt := withOpenAITierAttempt(ctx, body)
	defer func() {
		tierAttempt.finish(result)
		observer := upstreamResponseModelObserverFromContext(c)
		observer.finishTierRefusal()
		observer.attachTierEvidence(result)
	}()
	defer func() { s.finishCacheDiagnostic(c, body, result) }()
	if c != nil {
		c.Set("openai_cache_diagnostic", nil)
	}
	if account != nil && account.Type != AccountTypeAPIKey {
		policyBody, _, err := ApplyOpenAIReasoningEffortPolicyFromContext(ctx, body)
		if err != nil {
			if IsReasoningEffortPolicyDenied(err) {
				MarkOpsClientBusinessLimited(c, OpsClientBusinessLimitedReasonLocalPolicyDenied)
				writeChatCompletionsError(c, http.StatusForbidden, "permission_error", err.Error())
			}
			return nil, err
		}
		body = policyBody
	}
	return s.forwardAsChatCompletions(ctx, c, account, body, promptCacheKey, defaultMappedModel, false, nil)
}

func (s *OpenAIGatewayService) forwardAsChatCompletions(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	body []byte,
	promptCacheKey string,
	defaultMappedModel string,
	compatPromptCacheTenantIsolated bool,
	rejectedFieldRetryState *openAIResponsesRejectedFieldRetryState,
) (schedResult *OpenAIForwardResult, schedErr error) {
	shadow := resilience.OpaqueClassifierTurnFrom(ctx)
	if c != nil {
		c.Set(openAIFCOAttemptKey, (*openAIFCOCompatAttempt)(nil))
	}
	if err := UnsupportedBackground(body); err != nil {
		WriteBackgroundError(c, err)
		return nil, err
	}
	ctx = WithFinalReasoningEffortRequest(ctx, body)
	conversionRetry := openAIConversionRetryFrom(ctx)
	var schedCapture *schedAttemptCapture
	defer func() {
		rethrowSchedAttemptPanic(schedCapture, recover())
		schedCapture.finish(schedResult, schedErr)
	}()
	if c != nil {
		c.Set(m7ResponsesWireBodyKey, nil)
		defer c.Set(m7ResponsesWireBodyKey, nil)
		c.Set(openAIStateRejectionBodyKey, body)
		defer c.Set(openAIStateRejectionBodyKey, nil)
	}
	var cacheControlErr error
	body, cacheControlErr = normalizeOpenAICacheControls(account, body)
	if cacheControlErr != nil {
		return nil, cacheControlErr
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

	restrictionResult := s.detectCodexClientRestriction(c, account, body)
	logCodexCLIOnlyDetection(ctx, c, account, getAPIKeyIDFromContext(c), restrictionResult, body)
	if restrictionResult.Enabled && !restrictionResult.Matched {
		MarkOpsClientBusinessLimited(c, OpsClientBusinessLimitedReasonLocalPolicyDenied)
		WriteTargetProtocolError(c, PreOutputProtocolChat, http.StatusForbidden, "forbidden_error", "", "", MarkOpsGatewayTerminalError(c, "This account only allows Codex official clients"))
		return nil, errors.New("codex_cli_only restriction: only codex official clients are allowed")
	}

	isResponsesShape := !gjson.GetBytes(body, "messages").Exists() && gjson.GetBytes(body, "input").Exists()
	if account.Platform == PlatformGrok {
		if isResponsesShape {
			if err := validateOpenAIResponsesBridgeState(c, body, PreOutputProtocolChat); err != nil {
				return nil, err
			}
		}
		if isResponsesShape && account.Type == AccountTypeAPIKey {
			converted, err := s.convertResponsesShapedChatBody(ctx, c, body, m7ConversionOptions(ctx))
			if err != nil {
				writeM7RequestConversionError(c, PreOutputProtocolChat, err)
				return nil, err
			}
			body = converted
		}
		if account.IsGrokOAuth() {
			if eligible, reason := grokChatResponsesBridgeEligibility(body); eligible && !chatBodyRequiresNativeChoices(body) {
				return s.forwardGrokChatCompletionsViaResponses(ctx, c, account, body, promptCacheKey, defaultMappedModel)
			} else {
				logger.L().Debug("grok chat_completions: using raw fallback",
					zap.Int64("account_id", account.ID),
					zap.String("reason", reason),
				)
			}
		}
		return s.forwardAsRawChatCompletions(ctx, c, account, body, defaultMappedModel)
	}

	// Cursor compatibility: some clients send a Responses-shaped body to the
	// /v1/chat/completions URL. Detect it before protocol routing so adaptive
	// accounts never forward the body unchanged to a Chat Completions endpoint.
	inbound := APIProtocolChatCompletions
	if isResponsesShape {
		inbound = APIProtocolResponses
	}
	// API-key 固定 Chat 路由也先转换请求形状；OAuth 沿原路由范围。
	convertResponsesShape := isResponsesShape && (account.Type == AccountTypeAPIKey || account.routesByModel() || account.IsAdaptiveAPIProtocol())

	// 上游协议统一由 resolveUpstreamProtocol 判定（按模型分流时带上游模型目录）。Anthropic 分流必须先于
	// ShouldUseResponsesAPI：Anthropic 协议账号经 probe 落标
	// openai_responses_supported=false，否则会命中 CC 直转。
	routingModel := upstreamRoutingModel(account, body, defaultMappedModel)
	if account.IsOpenCodeGo() && IsOpenCodeUnsupportedModel(routingModel) {
		return nil, writeOpenCodeUnsupportedModelError(c, false, routingModel)
	}
	upstreamProtocol := s.resolveUpstreamProtocolFor(ctx, account, inbound, routingModel)
	if isResponsesShape && upstreamProtocol != APIProtocolResponses {
		if err := validateOpenAIResponsesBridgeState(c, body, PreOutputProtocolChat); err != nil {
			return nil, err
		}
	}
	if !isResponsesShape && chatBodyRequiresNativeChoices(body) {
		if canUseNativeChatChoices(account, upstreamProtocol) {
			return s.forwardAsRawChatCompletions(ctx, c, account, body, defaultMappedModel)
		}
		err := &apicompat.UnsupportedConversionError{Field: "n", Reason: "multiple choices require an authorized native Chat Completions route"}
		writeM7RequestConversionError(c, PreOutputProtocolChat, err)
		return nil, err
	}
	if retry := openAIConversionRetryFrom(ctx); retry != nil && retry.used && !retry.resent && upstreamProtocol != APIProtocolResponses {
		WriteOpenAIConversionRetryFailure(c, retry.failure, "candidate_protocol")
		return nil, retry.failure.cause
	}
	switch upstreamProtocol {
	case APIProtocolAnthropic:
		if convertResponsesShape {
			return s.forwardResponsesViaNativeAnthropic(ctx, c, account, body, "")
		}
		// CC 入站经 CC→Responses→Anthropic 转换链直通供应商原生 Anthropic 端点。
		return s.forwardChatCompletionsViaNativeAnthropic(ctx, c, account, body, defaultMappedModel)
	case APIProtocolChatCompletions:
		if convertResponsesShape {
			chatBody, err := s.convertResponsesShapedChatBody(ctx, c, body, m7ConversionOptions(ctx))
			if err != nil {
				writeM7RequestConversionError(c, PreOutputProtocolChat, err)
				return nil, err
			}
			return s.forwardAsRawChatCompletions(ctx, c, account, chatBody, defaultMappedModel)
		}
		return s.forwardAsRawChatCompletions(ctx, c, account, body, defaultMappedModel)
	}
	fcoCompat := armOpenAIFCOCompat(ctx, c, account, body, isResponsesShape, 0)
	defer func() { fcoCompat.completed(ctx, schedResult, schedErr) }()
	// 上游为 Responses（含 adaptive 下 Responses 形状入站且供应商有原生
	// Responses 端点）：走下方 Chat Completions ↔ Responses 转换链。
	SetActualOpenAIUpstreamEndpoint(c, openAIResponsesUpstreamEndpoint)
	if rejectedFieldRetryState == nil {
		rejectedFieldRetryState = openAIResponsesRejectedFieldRetryStateForRequest(c, body)
	}
	// Keep the original Chat body for field repair; conversion must run again
	// after stripping a rejected hint. This does not enable M3 or encrypted repair.
	requestRepair := armOpenAIRequestRepair(c, account, rejectedFieldRetryState)
	requestRepair.setBody(body)

	startTime := time.Now()

	// 1. Parse Chat Completions request
	var chatReq apicompat.ChatCompletionsRequest
	if err := json.Unmarshal(body, &chatReq); err != nil {
		return nil, fmt.Errorf("parse chat completions request: %w", err)
	}
	originalModel := chatReq.Model
	clientStream := chatReq.Stream

	// 2. Resolve model mapping early so compat prompt_cache_key injection can
	// derive a stable seed from the final upstream model family.
	billingModel, upstreamModel := resolveOpenAICompatForwardModels(account, originalModel, defaultMappedModel)
	var projectionErr error
	wireProtocol := "chat"
	if isResponsesShape {
		wireProtocol = "responses"
	}
	body, projectionErr = applyM7FinalReasoning(ctx, c, account, body, upstreamModel, wireProtocol, PreOutputProtocolChat)
	if projectionErr != nil {
		return nil, projectionErr
	}
	chatBodyForRawFallback := body
	chatStreamBodyBytes := len(body)
	if err := json.Unmarshal(body, &chatReq); err != nil {
		return nil, err
	}

	if err := validateGPT61SolCompatRequest(body, upstreamModel); err != nil {
		writeChatCompletionsError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
		return nil, err
	}

	promptCacheKey = strings.TrimSpace(promptCacheKey)
	compatPromptCacheInjected := false
	isGPT62 := openai.GPT62ModelID(upstreamModel) != ""
	if promptCacheKey == "" && !isResponsesShape && (account.UsesOpenAICodexProtocol() || account.IsOpenAIApiKey()) &&
		shouldAutoInjectPromptCacheKeyForCompat(upstreamModel) && (!isGPT62 || !openAIClientHasSessionIdentity(c, body)) {
		promptCacheKey = deriveCompatPromptCacheKey(&chatReq, upstreamModel)
		compatPromptCacheInjected = promptCacheKey != ""
		if compatPromptCacheInjected && account.IsOpenAIApiKey() {
			promptCacheKey = isolateOpenAISessionID(getAPIKeyIDFromContext(c), promptCacheKey)
			compatPromptCacheTenantIsolated = true
		} else if compatPromptCacheInjected && isGPT62 {
			promptCacheKey = isolateOpenAIUpstreamSessionID(getAPIKeyIDFromContext(c), codexAccountIdentitySource(c, account), promptCacheKey)
			compatPromptCacheTenantIsolated = true
		}
	}

	// 3. Build the upstream (Responses API) body.
	//
	// Cursor compatibility: some clients (notably Cursor cloud) send Responses
	// API shaped bodies — `input: [...]` with no `messages` field — to the
	// /v1/chat/completions URL. Running those through ChatCompletionsToResponses
	// would silently drop Cursor's `input` array (the struct has no Input field)
	// and produce `input: null`, which Codex upstreams reject with
	// "Invalid type for 'input': expected a string, but got an object".
	//
	// Forward that shape as-is, only rewriting `model`
	// to the resolved upstream model. The downstream codex OAuth transform will
	// still normalize store/stream/instructions/etc.
	var (
		responsesReq  *apicompat.ResponsesRequest
		responsesBody []byte
		err           error
	)
	systemAsDeveloper := !isResponsesShape && account.Platform == PlatformOpenAI && isGPT62 &&
		s.cfg != nil && s.cfg.Gateway.GPT62ChatSystemAsDeveloper
	groupPromptProtocol := GroupPromptResponses
	if isResponsesShape {
		responsesBody, err = sjson.SetBytes(body, "model", upstreamModel)
		if err != nil {
			return nil, fmt.Errorf("rewrite model in responses-shape body: %w", err)
		}
		if account.Type == AccountTypeAPIKey {
			if gjson.GetBytes(responsesBody, "stream_options").Exists() {
				responsesBody, err = sjson.DeleteBytes(responsesBody, "stream_options")
				if err != nil {
					return nil, err
				}
				resilience.RecordConversionNotices(ctx, apicompat.ConversionNotice{Field: "stream_options", Action: "omit"})
			}
			responsesBody, err = prepareM7NativeResponsesBody(ctx, responsesBody)
			if err != nil {
				writeM7RequestConversionError(c, PreOutputProtocolChat, err)
				return nil, err
			}
		} else {
			for _, field := range cursorResponsesUnsupportedFields {
				if stripped, stripErr := sjson.DeleteBytes(responsesBody, field); stripErr == nil {
					responsesBody = stripped
				}
			}
		}

		for _, field := range openAIUnsupportedCacheFields(account, upstreamModel) {
			responsesBody, err = sjson.DeleteBytes(responsesBody, field)
			if err != nil {
				return nil, fmt.Errorf("filter unsupported cache field: %w", err)
			}
		}
		var normalizedServiceTier string
		responsesBody, normalizedServiceTier, err = normalizeResponsesBodyServiceTier(responsesBody)
		if err != nil {
			return nil, fmt.Errorf("normalize service_tier in responses-shape body: %w", err)
		}
		// Minimal stub populated from the raw body so downstream billing
		// propagation (ServiceTier, ReasoningEffort) keeps working.
		responsesReq = &apicompat.ResponsesRequest{
			Model:       upstreamModel,
			ServiceTier: normalizedServiceTier,
		}
		if effort := gjson.GetBytes(responsesBody, "reasoning.effort").String(); effort != "" {
			responsesReq.Reasoning = &apicompat.ResponsesReasoning{Effort: effort}
		}
	} else {
		if account.Type == AccountTypeAPIKey && gjson.GetBytes(body, "stream_options").Exists() {
			resilience.RecordConversionNotices(ctx, apicompat.ConversionNotice{Field: "stream_options", Action: "omit"})
		}
		// Normal path: convert Chat Completions → Responses.
		// ChatCompletionsToResponses always sets Stream=true (upstream always streams).
		chatReq.Model = upstreamModel
		if systemAsDeveloper {
			groupPromptProtocol = groupPromptResponsesDeveloper
			for i := range chatReq.Messages {
				if chatReq.Messages[i].Role == "system" {
					chatReq.Messages[i].Role = "developer"
				}
			}
		}
		responsesReq, err = apicompat.ChatCompletionsToResponsesWithOptions(&chatReq, m7ConversionOptions(ctx))
		if err != nil {
			return nil, fmt.Errorf("convert chat completions to responses: %w", err)
		}
		responsesReq.Model = upstreamModel
		normalizeResponsesRequestServiceTier(responsesReq)
		prepared, prepareErr := apicompat.PrepareNativeResponsesRequest(*responsesReq, m7ConversionOptions(ctx))
		if prepareErr != nil {
			return nil, fmt.Errorf("prepare Responses request: %w", prepareErr)
		}
		*responsesReq = prepared
		responsesBody, err = json.Marshal(responsesReq)
		if err != nil {
			return nil, fmt.Errorf("marshal responses request: %w", err)
		}
	}

	logFields := []zap.Field{
		zap.Int64("account_id", account.ID),
		zap.String("original_model", originalModel),
		zap.String("billing_model", billingModel),
		zap.String("upstream_model", upstreamModel),
		zap.Bool("stream", clientStream),
		zap.Bool("responses_shape", isResponsesShape),
	}
	if compatPromptCacheInjected {
		logFields = append(logFields,
			zap.Bool("compat_prompt_cache_key_injected", true),
			zap.String("compat_prompt_cache_key_sha256", hashSensitiveValueForLog(promptCacheKey)),
		)
	}
	logger.L().Debug("openai chat_completions: model mapping applied", logFields...)

	var toolNames map[string]string
	if account.UsesOpenAICodexProtocol() {
		var reqBody map[string]any
		if err := decodeOpenAIJSONUseNumber(responsesBody, &reqBody); err != nil {
			return nil, fmt.Errorf("unmarshal for codex transform: %w", err)
		}
		isJSONObjectFormat := strings.EqualFold(strings.TrimSpace(gjson.GetBytes(responsesBody, "text.format.type").String()), "json_object")
		codexResult := applyCodexOAuthTransformWithOptions(reqBody, codexOAuthTransformOptions{
			SkipDefaultInstructions:             !isResponsesShape,
			OmitPromotedSystemMessagesFromInput: !isResponsesShape && !isJSONObjectFormat,
		})
		if codexResult.Error != nil {
			WriteTargetProtocolError(c, PreOutputProtocolChat, http.StatusBadRequest, "invalid_request_error", "", "", codexResult.Error.Error())
			return nil, codexResult.Error
		}
		toolNames = codexResult.ToolNameReverse
		setCodexToolNameReverse(c, toolNames)
		if !isResponsesShape {
			ensureCodexOAuthInstructionsField(reqBody)
		}
		if codexResult.NormalizedModel != "" {
			upstreamModel = codexResult.NormalizedModel
		}
		if codexResult.PromptCacheKey != "" {
			promptCacheKey = codexResult.PromptCacheKey
		} else if promptCacheKey != "" {
			reqBody["prompt_cache_key"] = promptCacheKey
		}
		applyCodexAccountIdentityClientMetadataMap(reqBody, codexAccountIdentitySource(c, account), getAPIKeyIDFromContext(c))
		responsesBody, err = json.Marshal(reqBody)
		if err != nil {
			return nil, fmt.Errorf("remarshal after codex transform: %w", err)
		}
	}
	// Codex transforms may normalize the model after the initial mapping pass;
	// record the final slug immediately before policy/auth/upstream dispatch.
	SetOpsUpstreamModel(c, upstreamModel)

	compatSessionUUID := openAICompatSessionUUID(c, account, promptCacheKey, compatPromptCacheTenantIsolated)
	if account.Type == AccountTypeAPIKey {
		if trimmedKey := strings.TrimSpace(promptCacheKey); trimmedKey != "" {
			var reqBody map[string]any
			if err := decodeOpenAIJSONUseNumber(responsesBody, &reqBody); err != nil {
				return nil, fmt.Errorf("unmarshal for prompt cache key injection: %w", err)
			}
			if existing, ok := reqBody["prompt_cache_key"].(string); !ok || strings.TrimSpace(existing) == "" {
				reqBody["prompt_cache_key"] = trimmedKey
				if account.IsOpenAIApiKey() && (compatPromptCacheInjected || compatPromptCacheTenantIsolated) &&
					!openAIClientHasSessionIdentity(c, body) && s.openAISessionUUIDEnabled(ctx) {
					reqBody["prompt_cache_key"] = compatSessionUUID
				}
				responsesBody, err = json.Marshal(reqBody)
				if err != nil {
					return nil, fmt.Errorf("remarshal after prompt cache key injection: %w", err)
				}
			}
		}
	}

	// 4b. Apply OpenAI fast policy (may filter service_tier or block the request).
	responsesBody, _, err = normalizeGPT6ResponsesSampling(responsesBody, upstreamModel)
	if err != nil {
		return nil, err
	}
	updatedBody, policyErr := s.applyOpenAIFastPolicyToBody(context.WithValue(ctx, openAITierEndpointKey{}, APIProtocolResponses), account, upstreamModel, responsesBody)
	if policyErr != nil {
		var blocked *OpenAIFastBlockedError
		if errors.As(policyErr, &blocked) {
			MarkOpsClientBusinessLimited(c, OpsClientBusinessLimitedReasonLocalPolicyDenied)
			writeChatCompletionsError(c, http.StatusForbidden, "permission_error", blocked.Message)
		}
		return nil, policyErr
	}
	responsesBody = updatedBody
	responsesReq.ServiceTier = normalizedOpenAIServiceTierValue(gjson.GetBytes(responsesBody, "service_tier").String())

	// 5. Get access token
	token, _, err := s.GetAccessToken(ctx, account)
	if err != nil {
		return nil, fmt.Errorf("get access token: %w", err)
	}

	// 6. Build upstream request
	s.prepareM7EncryptedRepair(c, account, requestRepair, responsesBody, token)
retryChatResponsesWire:
	upstreamCtx, releaseUpstreamCtx := detachUpstreamContext(ctx)
	cancelUpstream := func() {}
	if clientStream {
		upstreamCtx, cancelUpstream = context.WithCancel(upstreamCtx)
	}
	defer cancelUpstream()
	// xy2api resilience (review G1): the first-output deadline bounds the
	// header wait and the first upstream line of a streaming conversion.
	upstreamCtx, firstEvent := s.armOpenAICompatFirstEvent(ctx, upstreamCtx, account, clientStream, upstreamModel,
		gjson.GetBytes(responsesBody, "reasoning.effort").String(), startTime)
	defer firstEvent.close()
	responsesBody, err = finalizeM7ReasoningPolicy(ctx, c, account, responsesBody, upstreamModel, "responses", PreOutputProtocolChat)
	if err != nil {
		return nil, err
	}
	upstreamReq, wire, err := s.buildUpstreamRequestWithBody(fcoCompat.buildContext(upstreamCtx), c, account, responsesBody, token, true, promptCacheKey, false, groupPromptProtocol)
	releaseUpstreamCtx()
	if err != nil {
		return nil, fmt.Errorf("build upstream request: %w", err)
	}

	send, err := s.prepareOpenAIConversionWire(ctx, c, upstreamReq, account, inbound, conversionSendBody{wire: wire, responsesInput: responsesBody, reverse: toolNames})
	if err != nil {
		return nil, err
	}
	// Conversion replay first verifies the ordinary builder, then installs its
	// saved send. FCO operates on that final wire and updates the saved send,
	// while leaving the first builder result intact for candidate validation.
	if send.fcoRewritten && fcoCompat != nil {
		fcoCompat.rewritten, fcoCompat.summary = true, send.fcoSummary
	}
	send.wire, err = fcoCompat.prepare(upstreamReq, send.wire)
	if err != nil {
		return nil, err
	}
	if fcoCompat != nil && fcoCompat.rewritten {
		send.responsesInput, send.fcoRewritten, send.fcoSummary = send.wire, true, fcoCompat.summary
		chatStreamBodyBytes = len(send.wire)
		if conversionRetry != nil {
			conversionRetry.conversionSendBody = send
		}
	}
	// Keep local repairs before builder injection. A replay has already been
	// converted (and may have been repaired); never restart it from ingress.
	responsesBody, toolNames = send.responsesInput, send.reverse
	repairResponses := send.fcoRewritten || conversionRetry != nil && conversionRetry.used || requestRepair != nil && requestRepair.encryptedTried
	repairBody := body
	if repairResponses {
		repairBody = responsesBody
	}
	requestRepair.setBody(repairBody)
	bindM7ResponsesWireBody(c, account, responsesBody)
	actualReasoningEffort := extractOpenAIReasoningEffortFromBody(send.wire)

	if promptCacheKey != "" {
		upstreamReq.Header.Set("session_id", compatSessionUUID)
	}

	// 7. Send request
	proxyURL := ""
	if account.ProxyID != nil && account.Proxy != nil {
		proxyURL = account.Proxy.URL()
	}
	var resendStart time.Time
	if retry := conversionRetry; retry != nil && retry.used && !retry.resent {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if budget := resilience.StateFrom(ctx).Budget(); budget == nil || !budget.CanAttempt(time.Now()) {
			WriteOpenAIConversionRetryFailure(c, retry.failure, "budget_exhausted")
			return nil, retry.failure.cause
		}
		resendStart = time.Now()
	}
	if err := prepareOpenAIParentDispatch(ctx, c, account, upstreamReq, false); err != nil {
		return nil, err
	}
	resp, err := s.sendSchedHTTP(ctx, account, upstreamReq, proxyURL, send.wire, clientStream, &schedCapture)
	fcoCompat.dispatched(ctx, account, resp)
	if !resendStart.IsZero() {
		// Only this candidate send counts, including a dial that returned no response.
		sent := resilience.StateFrom(ctx).SessionDispatchStart(ctx, account.ID)
		conversionRetry.resent = !sent.Before(resendStart)
	}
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
	var closeAttemptOnce sync.Once
	closeAttempt := func() {
		closeAttemptOnce.Do(func() {
			if watchdog, ok := resp.Body.(*codexTicketWatchdogBody); ok {
				_ = watchdog.closeWithCancel(cancelUpstream)
				return
			}
			cancelUpstream()
			_ = resp.Body.Close()
		})
	}
	defer func(a *schedAttemptCapture) {
		defer closeAttempt()
		rethrowSchedAttemptPanic(a, recover())
		// Freeze this send before cleanup can cancel its upstream reader.
		if a == schedCapture {
			a.finish(schedResult, schedErr)
		}
	}(schedCapture)

	// 8. Handle error response with failover
	if resp.StatusCode >= 400 {
		_ = firstEvent.disarm()
		respBody, upstreamMsg := s.readOpenAIUpstreamError(resp)

		observeOpenAIFCOHTTPError(ctx, c, send.wire, respBody, resp.StatusCode, fcoCompat.rules(ctx))
		schedCapture.finishHTTP(resp, respBody)
		if next, unsupported := fcoCompat.afterHTTP(ctx, c, account, send.wire, respBody, resp); unsupported {
			return nil, writeOpenAIFCOUnsupported(c)
		} else if next != nil {
			responsesBody = next
			requestRepair.setBody(next)
			closeAttempt()
			ResumeCommittedPreOutputKeepalive(c, time.Duration(resilience.Current().Keepalive.IntervalSeconds)*time.Second)
			goto retryChatResponsesWire
		}
		rejection := s.handleM7EncryptedFailure(ctx, c, account, respBody, resp.StatusCode, false, false)
		observeOpenAIHTTPRejection(shadow, account, resp, nil, respBody, rejection != nil)
		if rejection != nil {
			if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, rejection); ok {
				responsesBody = next
				closeAttempt()
				ResumeCommittedPreOutputKeepalive(c, time.Duration(resilience.Current().Keepalive.IntervalSeconds)*time.Second)
				goto retryChatResponsesWire
			}
			return nil, rejection
		}

		if !agentIdentityTaskRecoveryWasTried(ctx) && s.isAgentIdentityAccount(ctx, account) && isAgentIdentityTaskInvalidHTTPResponse(resp.StatusCode, respBody) {
			expectedTaskID := account.GetCredential("task_id")
			if err := s.recoverAgentIdentityTask(ctx, account, expectedTaskID); err != nil {
				return nil, fmt.Errorf("agent identity task recovery failed: %w", err)
			}
			closeAttempt()
			// Re-sign the current Responses request; restarting at Chat ingress
			// would discard the repairs and tool mapping of a replayed send.
			ctx = markAgentIdentityTaskRecoveryTried(ctx)
			startTime = time.Now()
			goto retryChatResponsesWire
		}
		if retryBody, reason, changed, repairErr := normalizeOpenAIResponsesRejectedFieldRetryBody(resp.StatusCode, repairBody, respBody); repairErr == nil &&
			changed && rejectedFieldRetryState.Allow(retryBody) {
			defer recordM7RejectedFieldReplay(ctx, c, account, resp, respBody, repairBody, retryBody)()
			closeAttempt()
			logger.FromContext(ctx).Info("resilience.request_repair_replay",
				zap.Int64("account_id", account.ID),
				zap.String("kind", reason),
				zap.String("form", "http"),
				zap.String("path", "chat"),
			)
			if repairResponses {
				responsesBody = retryBody
				requestRepair.setBody(retryBody)
				goto retryChatResponsesWire
			}
			return s.forwardAsChatCompletions(ctx, c, account, retryBody, promptCacheKey, defaultMappedModel, compatPromptCacheTenantIsolated, rejectedFieldRetryState)
		}
		if (conversionRetry == nil || !conversionRetry.used) && account.Type == AccountTypeAPIKey &&
			!account.routesByModel() &&
			OpenAIResponsesNativeRequirement(chatBodyForRawFallback) == "" &&
			openai_compat.ResolveResponsesSupport(account.Extra) == openai_compat.ResponsesSupportUnknown &&
			!isResponsesEndpointSupportedByStatus(resp.StatusCode) {
			logger.L().Info("openai chat_completions: /responses unsupported, falling back to raw chat completions",
				zap.Int64("account_id", account.ID),
				zap.Int("upstream_status", resp.StatusCode),
				zap.String("upstream_message", logredact.OpaqueText(upstreamMsg, opaquestate.DigesterFromContext(ctx))),
			)
			if isResponsesShape {
				converted, err := s.convertResponsesShapedChatBody(ctx, c, chatBodyForRawFallback, m7ConversionOptions(ctx))
				if err != nil {
					writeM7RequestConversionError(c, PreOutputProtocolChat, err)
					return nil, err
				}
				chatBodyForRawFallback = converted
			}
			return s.forwardAsRawChatCompletions(ctx, c, account, chatBodyForRawFallback, defaultMappedModel)
		}
		if foErr := s.failoverOpenAIUpstreamHTTPError(ctx, c, account, resp, respBody, upstreamMsg, upstreamModel); foErr != nil {
			return nil, foErr
		}
		return s.handleChatCompletionsErrorResponse(resp, c, account, billingModel)
	}
	if bytes.Contains(send.wire, []byte("function_call_output")) {
		observeOpenAIFCOSuccess(ctx, send.wire, fcoCompat.rules(ctx))
	}

	// 9. Handle normal response
	var result *OpenAIForwardResult
	var handleErr error
	if clientStream {
		result, handleErr = s.handleChatStreamingResponse(resp, c, account, originalModel, billingModel, upstreamModel, startTime, chatStreamBodyBytes)
	} else {
		result, handleErr = s.handleChatBufferedStreamingResponse(resp, c, account, originalModel, billingModel, upstreamModel, startTime)
	}
	if result != nil {
		result.ReasoningEffort = actualReasoningEffort
		schedCapture.noteUsage(&result.Usage)
	}
	if next, kind, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, handleErr); ok {
		schedCapture.finish(result, handleErr)
		closeAttempt()
		ResumeCommittedPreOutputKeepalive(c, time.Duration(resilience.Current().Keepalive.IntervalSeconds)*time.Second)
		if kind == resilience.ReasonEncryptedContent || repairResponses {
			responsesBody = next
			goto retryChatResponsesWire
		}
		return s.forwardAsChatCompletions(ctx, c, account, next, promptCacheKey, defaultMappedModel, compatPromptCacheTenantIsolated, rejectedFieldRetryState)
	}
	stampOpenAIResponsesUpstreamEndpoint(c, result)

	// cyber_policy：标记已设、error 已按 Chat Completions 格式发给客户端。丢弃 result、
	// 返回哨兵，使 handler 落入 tokens=0 免费用量行（对齐 /v1/responses），不计费、不 failover。
	if GetOpsCyberPolicy(c) != nil {
		if handleErr == nil {
			handleErr = errOpenAICyberPolicyForwarded
		}
		return nil, handleErr
	}

	// Propagate ServiceTier and ReasoningEffort to result for billing.
	// 计费 tier 优先采用上游回显值；上游未回显时回退到最终出站 body（经过
	// fast policy filter/force 之后）里的 tier，policy filter 删掉字段后不再
	// 按原请求 Fast 计费。
	if handleErr == nil && result != nil {
		if tier := resolvedOpenAIUpstreamServiceTier(c, extractOpenAIServiceTierFromBody(send.wire)); tier != nil {
			result.ServiceTier = tier
		}

	}

	// Extract and save Codex usage snapshot from response headers (for OAuth accounts).
	// 排除 spark 影子:其 codex_* 仅由 QueryUsage(/wham/usage bengalfox)更新(外审第7轮 P1)。
	if handleErr == nil && account.Type == AccountTypeOAuth && !account.IsShadow() {
		if snapshot := ParseCodexRateLimitHeaders(resp.Header); snapshot != nil {
			s.updateCodexUsageSnapshot(ctx, account.ID, snapshot)
		}
	} else if handleErr == nil && account.IsShadow() && account.ParentAccountID != nil {
		notifyOpenAIAutoReset(*account.ParentAccountID)
	}

	return result, handleErr
}

func normalizeResponsesRequestServiceTier(req *apicompat.ResponsesRequest) {
	if req == nil {
		return
	}
	req.ServiceTier = normalizedOpenAIServiceTierValue(req.ServiceTier)
}

func normalizeResponsesBodyServiceTier(body []byte) ([]byte, string, error) {
	if len(body) == 0 {
		return body, "", nil
	}
	rawServiceTier := gjson.GetBytes(body, "service_tier").String()
	if rawServiceTier == "" {
		return body, "", nil
	}
	normalizedServiceTier := normalizedOpenAIServiceTierValue(rawServiceTier)
	if normalizedServiceTier == "" {
		trimmed, err := sjson.DeleteBytes(body, "service_tier")
		return trimmed, "", err
	}
	if normalizedServiceTier == rawServiceTier {
		return body, normalizedServiceTier, nil
	}
	trimmed, err := sjson.SetBytes(body, "service_tier", normalizedServiceTier)
	return trimmed, normalizedServiceTier, err
}

func normalizedOpenAIServiceTierValue(raw string) string {
	normalized := normalizeOpenAIServiceTier(raw)
	if normalized == nil {
		return ""
	}
	return *normalized
}

func openAICompatFailedResponseMessage(resp *apicompat.ResponsesResponse) string {
	if resp == nil || resp.Error == nil {
		return ""
	}
	return strings.TrimSpace(resp.Error.Message)
}

// handleChatCompletionsErrorResponse reads an upstream error and returns it in
// OpenAI Chat Completions error format.
func (s *OpenAIGatewayService) handleChatCompletionsErrorResponse(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	requestedModel ...string,
) (*OpenAIForwardResult, error) {
	return s.handleCompatErrorResponseWithFields(resp, c, account, func(c *gin.Context, status int, errType, code, param, message string) {
		WriteTargetProtocolError(c, PreOutputProtocolChat, status, errType, code, param, message)
	}, false, requestedModel...)
}

func (s *OpenAIGatewayService) handleChatCompletionsErrorResponseAfterAccountHandling(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	requestedModel ...string,
) (*OpenAIForwardResult, error) {
	return s.handleCompatErrorResponseWithFields(resp, c, account, func(c *gin.Context, status int, errType, code, param, message string) {
		WriteTargetProtocolError(c, PreOutputProtocolChat, status, errType, code, param, message)
	}, true, requestedModel...)
}

// handleChatBufferedStreamingResponse reads all Responses SSE events from the
// upstream, finds the terminal event, converts to a Chat Completions JSON
// response, and writes it to the client.
func (s *OpenAIGatewayService) handleChatBufferedStreamingResponse(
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

	finalResponse, observedUsage, acc, err := s.readOpenAICompatBufferedTerminal(resp, c, account, originalModel, "openai chat_completions buffered", requestID, &outcome)
	usage = observedUsage
	if err != nil {
		var conversion *apicompat.UpstreamConversionError
		if errors.As(err, &conversion) {
			if retry := openAIConversionRetryError(c, resp, account, upstreamModel, facts.UsagePresent, conversion.Field, gatewayConversionText("Invalid upstream response event"), err); retry != nil {
				return nil, retry
			}
			if openAIConversionRetryFrom(c.Request.Context()) != nil && c.Request.Context().Err() != nil {
				return nil, c.Request.Context().Err()
			}
			writeUpstreamConversionError(c, resp, "responses", PreOutputProtocolChat, "server_error", conversion.Field, gatewayConversionText("Invalid upstream response event"), err)
		}
		return nil, s.newOpenAICompatBufferedReadFailoverError(c, account, resp, requestID, err)
	}

	if finalResponse == nil {
		err := fmt.Errorf("upstream stream ended without terminal event")
		writeChatCompletionsError(c, http.StatusBadGateway, "api_error", MarkOpsGatewayTerminalError(c, "Upstream stream ended without a terminal response event"))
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
		// cyber_policy 致命不可重试：不 failover，以 Chat Completions 错误格式回写（F4），
		// 标记供 handler 事后写风控/邮件/tokens=0 用量行。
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
			writeChatCompletionsError(c, http.StatusBadRequest, "invalid_request_error", clientMsg)
			return nil, newUpstreamError("openai cyber_policy: ", msg, opaqueDiagnosticTenant(c))
		}
		message := openAICompatFailedResponseMessage(finalResponse)
		legacyOpaque := captureOpenAIStateRejection(c, account, payload, message, "chat", false, nil)
		observeOpenAISSETerminalRejection(shadow, account, resp, "response.failed", 0, payload, false, legacyOpaque)
		if openAIStreamFailedEventShouldFailover(payload, message) {
			return nil, s.newOpenAIStreamFailoverErrorWithModel(c, account, false, requestID, payload, message, upstreamModel, resp.Header)
		}
		message = s.recordOpenAIStreamUpstreamError(c, account, false, requestID, "http_error", payload, message)
		// response.failed 到达在 HTTP 200 SSE 流上，无真实 HTTP 错误码；统一走语义
		// 状态推断 + body 归一化（与 /v1/responses 路径一致），使按错误码配置的规则可命中。
		if status, errType, errMsg, matched := applyOpenAIStreamFailedErrorPassthroughRule(
			c, account.Platform, payload, message,
		); matched {
			if errMsg == "" {
				errMsg = message
			}
			MarkResponseCommitted(c)
			WriteTargetProtocolError(c, PreOutputProtocolChat, status, errType, code, param, errMsg)
			return nil, newUpstreamError("upstream response failed (passthrough): ", errMsg, opaqueDiagnosticTenant(c))
		}
		WriteTargetProtocolError(c, PreOutputProtocolChat, http.StatusBadGateway, "upstream_error", code, param, message)
		return nil, newUpstreamError("upstream response failed: ", message, opaqueDiagnosticTenant(c))
	}
	if strings.TrimSpace(finalResponse.Status) == "completed" {
		logOpenAISuccessMissingUsage(c.Request.Context(), c, account, resp, &usage, "response.completed", false, facts.UsagePresent)
	}

	// When the terminal event has an empty output array, reconstruct from
	// accumulated delta events so the client receives the full content.
	acc.SupplementResponseOutput(finalResponse)

	if err := acc.Err(); err != nil {
		if retry := openAIConversionRetryError(c, resp, account, upstreamModel, facts.UsagePresent, "", conversionErrorText(err), err); retry != nil {
			return nil, retry
		}
		writeUpstreamConversionError(c, resp, "responses", PreOutputProtocolChat, "server_error", "", conversionErrorText(err), err)
		return nil, err
	}
	if err := apicompat.ValidateResponsesForChat(finalResponse); err != nil {
		writeUpstreamConversionError(c, resp, "responses", PreOutputProtocolChat, "server_error", "", conversionErrorText(err), err)
		return nil, err
	}
	chatResp := apicompat.ResponsesToChatCompletions(finalResponse, originalModel)

	if s.responseHeaderFilter != nil {
		responseheaders.WriteFilteredHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)
	}
	// 非流式响应必须为标准 JSON。上游被强制流式，其响应头 Content-Type 为
	// text/event-stream，会经 WriteFilteredHeaders 透传进来；而 c.JSON 走 Gin 的
	// writeContentType 仅在头不存在时才设置，无法覆盖。这里显式 Set 强制改回 JSON，
	// 否则下游"看头判流式"的中间层（如 new-api）会把本应聚合的 JSON 当成 SSE 处理。
	c.Writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	payload, err := json.Marshal(chatResp)
	if err != nil {
		return nil, err
	}
	c.Status(http.StatusOK)
	_, writeErr := c.Writer.Write(payload)

	result = &OpenAIForwardResult{
		RequestID:                     requestID,
		UpstreamHeaders:               resp.Header,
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
	// Grok chat bridge: bill native search tools found in the terminal Responses body.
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

func (s *OpenAIGatewayService) newOpenAICompatBufferedReadFailoverError(
	c *gin.Context,
	account *Account,
	resp *http.Response,
	requestID string,
	err error,
) error {
	var readErr *openAICompatBufferedReadError
	if !errors.As(err, &readErr) || readErr == nil || errors.Is(readErr.cause, bufio.ErrTooLong) {
		return err
	}
	var requestContext context.Context
	if c != nil && c.Request != nil {
		requestContext = c.Request.Context()
	}
	if !shouldClassifyOpenAIUpstreamStreamReadError(readErr.cause, requestContext) {
		return err
	}

	noteSchedError(c, readErr.cause)
	classifiedErr := newOpenAIUpstreamStreamReadError(readErr.cause)
	code, message, ok := OpenAIUpstreamStreamReadErrorDetails(classifiedErr)
	if !ok {
		return err
	}
	payload, _ := json.Marshal(gin.H{
		"error": gin.H{
			"type":    "upstream_error",
			"code":    code,
			"message": message,
		},
	})
	var responseHeaders http.Header
	if resp != nil {
		responseHeaders = resp.Header
	}
	failoverErr := s.newOpenAIStreamFailoverError(c, account, false, requestID, payload, message, responseHeaders)
	// 保留稳定错误码，确保重试耗尽后客户端和错误透传规则仍能识别传输故障。
	failoverErr.ResponseBody = payload
	return failoverErr
}

// handleChatStreamingResponse reads Responses SSE events from upstream,
// converts each to Chat Completions SSE chunks, and writes them to the client.
func (s *OpenAIGatewayService) handleChatStreamingResponse(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	originalModel string,
	billingModel string,
	upstreamModel string,
	startTime time.Time,
	requestBodyLen int,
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

	state := apicompat.NewResponsesEventToChatState()
	state.Model = originalModel
	// 网关作为计费链路的一环，不能把下游 usage 输出绑定到客户端是否显式请求。
	// raw Chat Completions 直转路径已经强制透出 usage，这里保持同样行为，避免级联代理计费为 0。
	state.IncludeUsage = true

	var usage OpenAIUsage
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
			defer resilience.RecoverCollabWorker()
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
	pendingSSE := make([]string, 0, 4)
	refusalDetector := newOpenAIChatSilentRefusalDetector(requestBodyLen)
	var streamFailoverErr *UpstreamFailoverError
	var streamNonFailoverErr error
	terminalEventType := ""
	// Grok chat bridge reuses Responses SSE; count native search tools for surcharge.
	searchCount := 0
	streamSearchSeen := make(map[string]struct{})
	countSearch := account != nil && account.IsGrok()
	observer := upstreamResponseModelObserverFromContext(c)
	if observer == nil {
		observer = beginUpstreamResponseModelObservation(c)
	}

	relayLive := relayLivenessFor(c, account)
	scanner := s.newUpstreamSSEScanner(resp.Body, relayLive)
	firstEvent := openAICompatFirstEventOf(resp)
	latchConversionError := func(err error, message conversionTerminalText) bool {
		conversionBeforeOutput = !c.Writer.Written()
		conversionErr, streamNonFailoverErr = err, err
		pendingPrelude.take()
		firstEvent.disarm()
		stopPreludeCancel()
		if retry := openAIConversionRetryError(c, resp, account, upstreamModel, facts.UsagePresent, "", message, err); retry != nil {
			conversionErr, streamNonFailoverErr = retry, retry
			conversionBeforeOutput = true
			_ = resp.Body.Close()
			return true
		}
		if openAIConversionRetryFrom(c.Request.Context()) != nil && c.Request.Context().Err() != nil {
			conversionErr, streamNonFailoverErr = c.Request.Context().Err(), c.Request.Context().Err()
			_ = resp.Body.Close()
			return true
		}
		writeUpstreamConversionError(c, resp, "responses", PreOutputProtocolChat, "server_error", "", message, err)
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

	resultWithUsage := func() *OpenAIForwardResult {
		out := &OpenAIForwardResult{
			RequestID:                     requestID,
			UpstreamHeaders:               resp.Header,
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
		refusalDetector.ObservePayload([]byte(payload))

		isTerminalEvent := terminal.Seen && terminal.Valid
		if isTerminalEvent {
			terminalEventType = strings.TrimSpace(event.Type)
		}
		if terminal.Failure {
			payloadBytes := []byte(payload)

			message := extractOpenAISSEErrorMessage(payloadBytes)
			if rejection := s.handleM7EncryptedFailure(c.Request.Context(), c, account, payloadBytes, terminal.WrappedStatus, openAIStreamClientOutputStarted(c, clientOutputStarted), true); rejection != nil {
				observeOpenAISSETerminalRejection(shadow, account, resp, event.Type, terminal.WrappedStatus, payloadBytes, clientOutputStarted, true)
				streamNonFailoverErr = rejection
				return true
			}

			if hit, code, msg := detectOpenAICyberPolicy(payloadBytes); hit {
				// cyber_policy 致命且不可重试：不 failover。下发标准 error chunk +
				// [DONE]，让程序化客户端可感知并停止重试（F4）；标记供 handler 事后
				// 写风控/邮件。
				MarkOpsCyberPolicy(c, CyberPolicyMark{
					Code:           code,
					Message:        msg,
					Body:           truncateString(string(payloadBytes), 4096),
					UpstreamStatus: http.StatusOK,
					UpstreamInTok:  usage.InputTokens,
					UpstreamOutTok: usage.OutputTokens,
				})
				if !clientDisconnected {
					// 被 refusal 检测扣留的 pendingSSE 有意丢弃——cyber 拦截优先于部分内容下发。
					writeStreamHeaders()
					clientMsg := msg
					if clientMsg == "" {
						clientMsg = "Request blocked by upstream cyber-security policy"
					}
					if _, err := fmt.Fprint(c.Writer, buildChatStreamErrorSSE(code, clientMsg)); err == nil {
						_, _ = fmt.Fprint(c.Writer, "data: [DONE]\n\n")
						if fl, ok := c.Writer.(http.Flusher); ok {
							fl.Flush()
						}
					}
					// 无条件置位：成功路径防 finalizeStream 重复 [DONE]；写失败意味着连接已不可写，
					// finalizeStream 的 [DONE] 同样发不出去，统一抑制。
					clientDisconnected = true
				}
				return true
			}
			if strings.TrimSpace(event.Type) == "response.failed" && !clientDisconnected &&
				!openAIStreamClientOutputStarted(c, clientOutputStarted) && c.Request.Context().Err() == nil {
				status, wrapped, malformed := terminal.WrappedStatus, terminal.WrappedStatus != 0, !terminal.Valid
				repair := openAIRequestRepairFrom(c)
				if !malformed && (!wrapped || status == http.StatusBadRequest) && repair != nil && repair.accountID == account.ID {
					if signal := newOpenAIRejectedFieldRepairSignal(c.Request.Context(), repair, payloadBytes); signal != nil {
						streamNonFailoverErr = signal
						return true
					}
				}
			}
			legacyOpaque := captureOpenAIStateRejection(c, account, payloadBytes, message, "chat", clientOutputStarted, nil)
			observeOpenAISSETerminalRejection(shadow, account, resp, event.Type, terminal.WrappedStatus, payloadBytes, clientOutputStarted, legacyOpaque)
			wrappedStatus, malformed := terminal.WrappedStatus, !terminal.Valid
			if !malformed && !clientDisconnected && !openAIStreamClientOutputStarted(c, clientOutputStarted) && c.Request.Context().Err() == nil {
				if failure := s.failoverOpenAIStreamModelAvailability(c.Request.Context(), c, account, payloadBytes, message, resp.Header, upstreamModel, false, wrappedStatus); failure != nil {
					streamFailoverErr = failure
					return true
				}
			}
			shouldFailover := openAIStreamFailedEventShouldFailover(payloadBytes, message)
			if strings.TrimSpace(event.Type) == "error" {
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
			defaultStatus, defaultErrType, defaultMsg := http.StatusBadGateway, "upstream_error", message
			// 统一走语义状态推断 + body 归一化（与 /v1/responses 路径一致），
			// 使按错误码配置的透传规则可命中。
			if status, errType, errMsg, matched := applyOpenAIStreamFailedErrorPassthroughRule(
				c, account.Platform, payloadBytes, message,
			); matched {
				if errMsg == "" {
					errMsg = defaultMsg
				}
				defaultStatus, defaultErrType, defaultMsg = status, errType, errMsg
				MarkResponseCommitted(c)
			}
			if !clientDisconnected {
				code := openAIStreamErrorField(payloadBytes, "code").String()
				param := openAIStreamErrorField(payloadBytes, "param").String()
				WriteTargetProtocolError(c, PreOutputProtocolChat, defaultStatus, defaultErrType, code, param, defaultMsg)
			}

			streamNonFailoverErr = newUpstreamError("upstream response failed: ", message, opaqueDiagnosticTenant(c))
			return true
		}

		noteConvertedOpaqueMarkerTool(c, event.Type, payload)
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
			deferredOpenAIChatChunks(&event, state, true)
			if err := state.Err(); err != nil {
				return latchConversionError(err, conversionErrorText(err)) || (terminal.Seen && terminal.Valid)
			}
			return false
		}
		if !holdPrelude && !clientOutputStarted && event.Type != "response.created" {
			releaseOpenAIPrelude(preludeTrace, event.Type, []byte(payload))
		}
		var chunks []apicompat.ChatCompletionsChunk
		if stagePrelude {
			for _, pending := range pendingPrelude.take() {
				chunks = append(chunks, deferredOpenAIChatChunks(&pending, state, false)...)
			}
			chunks = append(chunks, deferredOpenAIChatChunks(&event, state, false)...)
		} else {
			chunks = apicompat.ResponsesEventToChatChunks(&event, state)
		}
		if err := state.Err(); err != nil {
			return latchConversionError(err, conversionErrorText(err)) || (terminal.Seen && terminal.Valid)
		}
		if !clientDisconnected {
			for _, chunk := range chunks {
				refusalDetector.ObserveChatChunk(chunk)
				sse, err := apicompat.ChatChunkToSSE(chunk)
				if err != nil {
					logger.L().Warn("openai chat_completions stream: failed to marshal chunk",
						zap.Error(err),
						zap.String("request_id", requestID),
					)
					continue
				}
				if !clientOutputStarted && !refusalDetector.ShouldReleaseClientOutput() {
					pendingSSE = append(pendingSSE, sse)
					continue
				}
				if !clientOutputStarted {
					writeStreamHeaders()
					for _, pending := range pendingSSE {
						if err := writeClient(pending); err != nil {
							clientDisconnected = true
							cancelSchedClient(c)
							logger.L().Info("openai chat_completions stream: client disconnected while flushing pending chunks",
								zap.String("request_id", requestID),
							)
							break
						}
					}
					pendingSSE = pendingSSE[:0]
					if clientDisconnected {
						break
					}
				}
				if err := writeClient(sse); err != nil {
					clientDisconnected = true
					cancelSchedClient(c)
					logger.L().Info("openai chat_completions stream: client disconnected, continuing to drain upstream for billing",
						zap.String("request_id", requestID),
					)
					break
				}
			}
		}
		if len(chunks) > 0 && !clientDisconnected && clientOutputStarted {
			c.Writer.Flush()
		}
		return isTerminalEvent
	}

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
			// xy2api resilience: pre-output heartbeats are not client output.
			if !facts.UsagePresent && (c == nil || c.Writer == nil || !openAIStreamClientOutputStarted(c, false)) {
				return nil, streamFailoverErr
			}
			return resultWithUsage(), streamFailoverErr
		}
		if streamNonFailoverErr != nil {
			return resultWithUsage(), streamNonFailoverErr
		}
		if finalChunks := apicompat.FinalizeResponsesChatStreamWithTerminal(state, facts.TerminalSeen && facts.TerminalValid && !facts.PartialFailure); len(finalChunks) > 0 && !clientDisconnected {
			for _, chunk := range finalChunks {
				refusalDetector.ObserveChatChunk(chunk)
				sse, err := apicompat.ChatChunkToSSE(chunk)
				if err != nil {
					continue
				}
				if !clientOutputStarted && !refusalDetector.ShouldReleaseClientOutput() {
					pendingSSE = append(pendingSSE, sse)
					continue
				}
				if !clientOutputStarted {
					writeStreamHeaders()
					for _, pending := range pendingSSE {
						if err := writeClient(pending); err != nil {
							clientDisconnected = true
							cancelSchedClient(c)
							logger.L().Info("openai chat_completions stream: client disconnected during pending final flush",
								zap.String("request_id", requestID),
							)
							break
						}
					}
					pendingSSE = pendingSSE[:0]
					if clientDisconnected {
						break
					}
				}
				if err := writeClient(sse); err != nil {
					clientDisconnected = true
					cancelSchedClient(c)
					logger.L().Info("openai chat_completions stream: client disconnected during final flush",
						zap.String("request_id", requestID),
					)
					break
				}
			}
		}
		if !clientDisconnected && !clientOutputStarted {
			if refusalDetector.IsSilentRefusal() && (!stagePrelude || terminalEventType != "response.incomplete") {
				return nil, newOpenAISilentRefusalFailoverError(c, account, requestID)
			}
			if len(pendingSSE) > 0 {
				writeStreamHeaders()
				for _, pending := range pendingSSE {
					if err := writeClient(pending); err != nil {
						clientDisconnected = true
						cancelSchedClient(c)
						logger.L().Info("openai chat_completions stream: client disconnected during final pending flush",
							zap.String("request_id", requestID),
						)
						break
					}
				}
				pendingSSE = pendingSSE[:0]
			}
		}
		// Send [DONE] sentinel
		if !clientDisconnected {
			writeStreamHeaders()
			if err := writeClient("data: [DONE]\n\n"); err != nil {
				clientDisconnected = true
				cancelSchedClient(c)
				logger.L().Info("openai chat_completions stream: client disconnected during done flush",
					zap.String("request_id", requestID),
				)
			}
		}
		if !clientDisconnected {
			c.Writer.Flush()
		}
		logOpenAISuccessMissingUsage(c.Request.Context(), c, account, resp, &usage, terminalEventType, clientDisconnected, facts.UsagePresent)
		return resultWithUsage(), nil
	}

	handleScanErr := func(err error) {
		if err != nil && !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
			logger.FromContext(c.Request.Context()).Warn("openai chat_completions stream: read error",
				zap.Error(err),
				zap.String("upstream_request_id", logredact.UpstreamRequestID(requestID, opaqueDiagnosticTenant(c))),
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
		if canReplayPrelude() {
			return nil, s.newOpenAIStreamFailoverErrorWithModel(c, account, false, requestID, nil, "OpenAI stream ended before content or terminal", upstreamModel, resp.Header)
		}
		resilienceStreamBrokenAfterOutput(c.Request.Context(), s.rateLimitService, account, resp, nil, clientOutputStarted && !clientDisconnected)
		return resultWithUsage(), fmt.Errorf("stream usage incomplete: missing terminal event")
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

	// Determine keepalive interval
	keepaliveInterval = 0
	if s.cfg != nil && s.cfg.Gateway.StreamKeepaliveInterval > 0 {
		keepaliveInterval = time.Duration(s.cfg.Gateway.StreamKeepaliveInterval) * time.Second
	}

	// No keepalive: fast synchronous path
	if streamInterval <= 0 && keepaliveInterval <= 0 {
		var parser m7CompatSSEFrameParser
		for scanner.Scan() {
			if !stagePrelude && !firstEvent.disarm() && !clientDisconnected {
				return nil, s.openAICompatFirstEventTimeout(c.Request.Context(), c, account, firstEvent, "first_event", resp.Header)
			}
			line := scanner.Text()
			frame, ok := parser.AddLine(line)
			if !ok {
				continue
			}
			if strings.TrimSpace(frame.Data) == "[DONE]" {
				return missingTerminalErr()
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
			if clientDisconnected || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return resultWithUsage(), fmt.Errorf("stream usage incomplete: %w", err)
			}
			return resultWithUsage(), newOpenAIUpstreamStreamReadError(err)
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

	// With keepalive: goroutine + channel + select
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
		defer resilience.RecoverCollabWorker()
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
				if clientDisconnected || errors.Is(ev.err, context.Canceled) || errors.Is(ev.err, context.DeadlineExceeded) {
					return resultWithUsage(), fmt.Errorf("stream usage incomplete: %w", ev.err)
				}
				return resultWithUsage(), newOpenAIUpstreamStreamReadError(ev.err)
			}
			if !stagePrelude && !firstEvent.disarm() && !clientDisconnected {
				return nil, s.openAICompatFirstEventTimeout(c.Request.Context(), c, account, firstEvent, "first_event", resp.Header)
			}
			line := ev.line
			frame, ok := parser.AddLine(line)
			if !ok {
				continue
			}
			if strings.TrimSpace(frame.Data) == "[DONE]" {
				return missingTerminalErr()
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
			logger.L().Warn("openai chat_completions stream: data interval timeout",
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
			if !stagePrelude && refusalDetector.Enabled() && !clientOutputStarted {
				continue
			}
			// Send SSE comment as keepalive
			writeStableStreamHeaders(c)
			var err error
			if stagePrelude && !clientOutputStarted {
				_, err = writeOpenAIStreamKeepalive(c, c.Writer, []byte(":\n\n"), true)
			} else {
				var n int
				n, err = fmt.Fprint(c.Writer, ":\n\n")
				recordOpenAIStreamKeepaliveBytes(c, n)
			}
			if err != nil {
				logger.L().Info("openai chat_completions stream: client disconnected during keepalive",
					zap.String("request_id", requestID),
				)
				clientDisconnected = true
				cancelSchedClient(c)
				continue
			}
			noteDownstreamWrite()
			// xy2api resilience (review G1): a heartbeat, not output; before
			// the first upstream line the attempt may still fail over.
			c.Writer.Flush()
		}
	}
}

// writeChatCompletionsError writes an error response in OpenAI Chat Completions format.
func writeChatCompletionsError(c *gin.Context, statusCode int, errType, message string) {
	WriteTargetProtocolError(c, PreOutputProtocolChat, statusCode, errType, "", "", message)
}

// buildChatStreamErrorSSE builds one SSE data frame carrying an OpenAI chat
// streaming error object. Used when the stream must terminate with a visible
// error (e.g. upstream cyber_policy), so programmatic clients stop retrying.
// Marshal 失败的兜底会丢弃 message 原文，仅保留 code 与固定提示。
func buildChatStreamErrorSSE(code, message string) string {
	payload, err := json.Marshal(gin.H{
		"error": gin.H{
			"type":    "invalid_request_error",
			"code":    code,
			"message": message,
		},
	})
	if err != nil {
		return "data: {\"error\":{\"type\":\"invalid_request_error\",\"code\":\"" + code + "\",\"message\":\"upstream error\"}}\n\n"
	}
	return "data: " + string(payload) + "\n\n"
}
