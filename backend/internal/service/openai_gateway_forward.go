package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai_compat"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
	"github.com/tidwall/gjson"
	"go.uber.org/zap"
)

// Forward forwards request to OpenAI API
func (s *OpenAIGatewayService) Forward(ctx context.Context, c *gin.Context, account *Account, body []byte) (result *OpenAIForwardResult, forwardErr error) {
	// This account attempt's dispatch state (observation only).
	ctx = withOpaqueAttempt(ctx, account)
	defer startOpaqueMarkerHTTP(ctx, c, body, s.opaqueMarkerAlert(ctx, account))(&forwardErr)
	shadow := resilience.OpaqueClassifierTurnFrom(ctx)
	if err := s.CheckBackgroundAccount(c, account); err != nil {
		WriteBackgroundError(c, err)
		return nil, err
	}
	single := collabSingleAttemptFrom(ctx)
	collabRequest := openAICollabRequestFrom(ctx)
	if request := collabRequest; request != nil {
		request.gateway = s
		defer request.sealSend()
	}
	body = s.applyCollabDispositions(ctx, account, body)
	if s.collabAliasStore() != nil {
		var aliasErr error
		body, aliasErr = s.restoreCollabContinuation(ctx, c, account, body)
		if aliasErr != nil {
			return nil, aliasErr
		}
	}
	fcoCompat := armOpenAIFCOCompat(ctx, c, account, body, true, 0)
	if fcoCompat != nil {
		ctx = WithOpenAIFCOCompatSnapshot(ctx, fcoCompat.snapshot)
	}
	defer func() { fcoCompat.completed(ctx, result, forwardErr) }()
	ctx, tierAttempt := withOpenAITierAttempt(ctx, body)
	defer func() {
		tierAttempt.finish(result)
		observer := upstreamResponseModelObserverFromContext(c)
		observer.finishTierRefusal()
		observer.attachTierEvidence(result)
	}()
	var schedCapture *schedAttemptCapture
	defer func() {
		rethrowSchedAttemptPanic(schedCapture, recover())
		schedCapture.finish(result, forwardErr)
	}()
	ctx = WithOpenAITerminalRejectionScope(ctx, c, body)
	finishStateRejection := beginOpenAIStateRejectionAttempt(ctx, c, account, body)
	defer func() {
		s.finishOpenAIStreamStateRejection(ctx, c, account, &forwardErr)
		finishStateRejection(&forwardErr)
	}()
	// Run the same complete checks on original bytes without applying edits;
	// requests that cannot obtain a raw plan cannot gain one after normalization.
	collabRawBlocked, collabRawConflict := planOpenAICollabIngress(c, body)
	defer func() {
		s.finishCacheDiagnostic(c, body, result)
	}()
	if c != nil {
		// Reset before any early return so failover attempts never inherit a plan.
		if request := openAICollabRequestFrom(ctx); request != nil {
			request.attempt = nil
		}
		c.Set(openAICollabResponseKey, nil)
		c.Set(codexCollabAttemptContextKey, nil)
		c.Set("openai_cache_diagnostic", nil)
	}
	if account.Type != AccountTypeAPIKey {
		policyBody, _, policyErr := ApplyOpenAIReasoningEffortPolicyFromContext(ctx, body)
		if policyErr != nil {
			return nil, writeFinalReasoningPolicyError(c, "responses", policyErr)
		}
		body = policyBody
	}
	// Validate the original request before compatibility filters can discard an
	// explicit effort. Use the same final account/compact model as forwarding.
	requestedValidationModel := gjson.GetBytes(body, "model").String()
	compactValidation := isOpenAIResponsesCompactPath(c)
	if compactValidation {
		ctx = context.WithValue(ctx, openAITierEndpointKey{}, "compact")
	}
	_, validationModel := resolveOpenAIForwardMappedModels(account, requestedValidationModel, compactValidation)
	if compactValidation && !shouldForwardOpenAIResponsesViaRawChatCompletions(account) {
		if mapped := s.resolveOpenAICompactFallbackModel(account, requestedValidationModel); mapped != "" {
			validationModel = mapped
		}
	}
	isGPT62 := openai.GPT62ModelID(validationModel) != ""
	if account.Type != AccountTypeAPIKey || (account.IsOpenAIPassthroughEnabled() && !isGPT62) || GetOpenAIClientTransport(c) == OpenAIClientTransportWS {
		if err := validateGPT61SolCompatRequest(body, validationModel); err != nil {
			WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "", "", err.Error())
			return nil, err
		}
	} else {
		ctx = WithFinalReasoningEffortRequest(ctx, body)
		if isGPT62 && account.IsOpenAIPassthroughEnabled() {
			projected, _, err := applyFinalReasoningEffortForAccount(ctx, c, account, body, validationModel, "responses")
			if err != nil {
				return nil, writeFinalReasoningPolicyError(c, "responses", err)
			}
			body = projected
		}
	}
	var cacheControlErr error
	body, cacheControlErr = normalizeOpenAICacheControls(account, body)
	if cacheControlErr != nil {
		return nil, cacheControlErr
	}
	if normalized, changed, err := normalizeKnownToolSearchArguments(body); err != nil {
		WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "", "input", err.Error())
		return nil, err
	} else if changed {
		body = normalized
		resilience.RecordConversionNotices(ctx, apicompat.ConversionNotice{Field: "input.tool_search_call.arguments", Action: "map"})
	}
	beginUpstreamResponseModelObservation(c)
	ClearActualOpenAIUpstreamEndpoint(c)
	if shouldForwardOpenAIResponsesViaRawChatCompletions(account) {
		SetActualOpenAIUpstreamEndpoint(c, "/v1/chat/completions")
	}
	filteredBody, filterErr := filterOpenAIResponsesNoneReasoningEffortForAccount(account, body)
	if filterErr != nil {
		return nil, filterErr
	}
	body = filteredBody
	clearGrokResponsesClientToolMapping(c)
	clearOpenAIResponsesClientToolMapping(c)
	clearOpenAIResponsesNamespaceNames(c)
	setCodexToolNameReverse(c, nil)
	if _, err := s.prepareCodexAccountIdentitySource(ctx, c, account); err != nil {
		return nil, err
	}
	s.beginOpenAIM3(c, body)
	startTime := time.Now()
	// 固定渠道映射后的请求级 canonical body；账号 normalize/strip 不得改写跨 failover hint。
	canonicalImageIntentBody := body

	restrictionResult := s.detectCodexClientRestriction(c, account, body)
	apiKeyID := getAPIKeyIDFromContext(c)
	// 执行作用域必须取自客户端原始身份：后面的账号 namespace 改写与指纹收敛会改掉
	// 请求体里的 client_metadata / prompt_cache_key，用改写后的值取键会让不同会话
	// 落到同一个键，也会与 WS 接入路径按原始报文算出的键对不上。
	wsExecutionScope, _ := resolveOpenAIWSExecutionScope(c, body, apiKeyID)
	logCodexCLIOnlyDetection(ctx, c, account, apiKeyID, restrictionResult, body)
	if restrictionResult.Enabled && !restrictionResult.Matched {
		MarkOpsClientBusinessLimited(c, OpsClientBusinessLimitedReasonLocalPolicyDenied)
		WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusForbidden, "forbidden_error", "", "", CodexClientRestrictionMessage(restrictionResult))
		return nil, errors.New("codex_cli_only restriction: only codex official clients are allowed")
	}

	normalizedBody, normalized, err := normalizeOpenAICodexCompactReasoningEffortForAccount(c, account, body)
	if err != nil {
		return nil, err
	}
	if normalized {
		body = normalizedBody
	}
	if err := validateOpenAIHTTPParentRoute(ctx, c, account, body); err != nil {
		return nil, err
	}
	legacyUsesNativeResponses := s.resolveUpstreamProtocolFor(ctx, account, APIProtocolResponses, upstreamRoutingModel(account, body, "")) == APIProtocolResponses
	if IsManagedBackground(c) && !legacyUsesNativeResponses {
		WriteBackgroundError(c, ErrBackgroundUnsupported)
		return nil, ErrBackgroundUnsupported
	}
	if !legacyUsesNativeResponses && account.Platform != PlatformGrok {
		if err := validateOpenAIResponsesBridgeState(c, body); err != nil {
			return nil, err
		}
	}
	legacyIngressBody, legacyIngressChanged, legacyIngressErr := normalizeResponsesLegacyIngressForTarget(body, legacyUsesNativeResponses, m7ConversionOptions(ctx))
	if legacyIngressErr != nil {
		return nil, legacyIngressErr
	}
	if legacyIngressChanged {
		body = legacyIngressBody
	}
	// 在分流到 passthrough / Codex transform / 原生 ChatCompletions 之前统一修正
	// 显式为 null 的工具 Schema type，否则 upstream 的 400 会被归一成可重试的 502，
	// 同一份坏定义在账号池里反复重放。
	if sanitizedToolBody, toolSchemaSanitized, toolSchemaErr := sanitizeOpenAIResponsesToolSchemasForPlatform(body, account.Platform); toolSchemaErr != nil {
		return nil, toolSchemaErr
	} else if toolSchemaSanitized {
		body = sanitizedToolBody
	}
	if account.IsOpenAIOAuthLike() {
		reasoningBody, reasoningChanged, reasoningErr := normalizeOpenAIResponsesReasoningMode(body, account.GetMappedModel(gjson.GetBytes(body, "model").String()))
		if reasoningErr != nil {
			return nil, fmt.Errorf("normalize OpenAI Responses reasoning.mode: %w", reasoningErr)
		}
		if reasoningChanged {
			body = reasoningBody
		}
	}
	responsesLite := account.IsOpenAI() && isOpenAIResponsesLiteHeader(c.GetHeader(responsesLiteHeader))
	if responsesLite {
		liteBody, changed, liteErr := normalizeOpenAIResponsesLitePayloadForAccount(body, account)
		if liteErr != nil {
			param := "tools"
			var validationErr *openAIResponsesLiteValidationError
			if errors.As(liteErr, &validationErr) {
				param = validationErr.param
			}
			setOpsUpstreamError(c, http.StatusBadRequest, liteErr.Error(), "")
			WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "", param, liteErr.Error())
			return nil, liteErr
		}
		if changed {
			body = liteBody
		}
	}
	wsDecision := s.getOpenAIWSProtocolResolver().Resolve(account)
	// 仅允许 WS 入站请求走 WS 上游，避免出现 HTTP -> WS 协议混用。
	wsDecision = resolveOpenAIWSDecisionByClientTransport(wsDecision, GetOpenAIClientTransport(c))
	if IsManagedBackground(c) && wsDecision.Transport != OpenAIUpstreamTransportHTTPSSE {
		WriteBackgroundError(c, ErrBackgroundUnsupported)
		return nil, ErrBackgroundUnsupported
	}
	passthroughEnabled := account.IsOpenAIPassthroughEnabled()
	compactPath := isOpenAIResponsesCompactPath(c)
	if request := collabRequest; request != nil && request.coverage != nil {
		request.coverage.route(c, account, validationModel, wsDecision.Transport, passthroughEnabled, compactPath, !legacyUsesNativeResponses)
	}
	if shouldFlattenOpenAIResponsesNamespaces(account, wsDecision.Transport, passthroughEnabled, compactPath) {
		body, err = flattenOpenAIResponsesNamespaces(c, body)
		if err != nil {
			setOpsUpstreamError(c, http.StatusBadRequest, err.Error(), "")
			WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "", "tools", err.Error())
			return nil, err
		}
	}
	if shouldStripOpenAIResponsesInputNamespaces(account, wsDecision.Transport, passthroughEnabled) {
		keepToolCallNamespaces := shouldKeepOpenAIResponsesToolCallNamespaces(
			account, wsDecision.Transport, passthroughEnabled, compactPath, body,
		)
		if !compactPath && legacyUsesNativeResponses && !shouldFlattenOpenAIResponsesNamespaces(account, wsDecision.Transport, passthroughEnabled, compactPath) {
			keepToolCallNamespaces = keepToolCallNamespaces || authorizedHTTPParentKeepsNamespaces(ctx, account, body)
		}
		body, err = stripOpenAIResponsesInputNamespaces(body, keepToolCallNamespaces)
		if err != nil {
			setOpsUpstreamError(c, http.StatusBadRequest, err.Error(), "")
			WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "", "input", err.Error())
			return nil, err
		}
	}

	nativeCNResponses := account.UsesNativeCNResponses()
	nativeDeepSeekResponses := account.Platform == PlatformDeepseek && nativeCNResponses
	if nativeDeepSeekResponses && account.Type == AccountTypeAPIKey && !compactPath &&
		needsOpenAIResponsesClientToolAdaptation(body) {
		adaptedBody, mapping, adaptErr := adaptOpenAIResponsesClientTools(body)
		if adaptErr != nil {
			return nil, fmt.Errorf("adapt DeepSeek Responses client tools: %w", adaptErr)
		}
		body = adaptedBody
		setOpenAIResponsesClientToolMapping(c, mapping)
	}

	originalBody := body
	rememberOpenCodeInboundBody(c, originalBody)
	requestView := newOpenAIRequestView(body)
	reqModel, reqStream, promptCacheKey := requestView.Model, requestView.Stream, requestView.PromptCacheKey
	originalModel := reqModel

	if account.Platform == PlatformGrok {
		return s.forwardGrokResponses(ctx, c, account, body, originalModel, reqStream, startTime)
	}

	if account.IsOpenAIApiKey() {
		if normalized, changed, normalizeErr := normalizeOpenAIParallelToolCallsWithoutTools(body, responsesLite); normalizeErr != nil {
			return nil, normalizeErr
		} else if changed {
			body = normalized
			originalBody = normalized
		}
		if normalized, changed, normalizeErr := normalizeOpenAIAPIKeyStoreFalseReasoningReplay(body, isOpenAIResponsesCompactPath(c)); normalizeErr != nil {
			return nil, normalizeErr
		} else if changed {
			// The step changed this body (1: applied; its items are not
			// counted, which would read the body again).
			noteOpaquePre(ctx, opaquestate.PreStoreFalseNormalize, 1)
			body = normalized
			originalBody = normalized
		}
		requestView = newOpenAIRequestView(body)
		reqModel, reqStream, promptCacheKey = requestView.Model, requestView.Stream, requestView.PromptCacheKey
		originalModel = reqModel
	}

	// 上游协议统一由 resolveUpstreamProtocol 判定（按模型分流时带上游模型目录）。OpenAI API Key 账号只会落到
	// Responses / Chat Completions，上面的归一化对两条路径都生效。
	routingModel := upstreamRoutingModel(account, body, "")
	if account.IsOpenCodeGo() && IsOpenCodeUnsupportedModel(routingModel) {
		return nil, writeOpenCodeUnsupportedModelError(c, false, routingModel)
	}
	upstreamProtocol := s.resolveUpstreamProtocolFor(ctx, account, APIProtocolResponses, routingModel)
	if single != nil && (upstreamProtocol != APIProtocolResponses || wsDecision.Transport != OpenAIUpstreamTransportHTTPSSE || passthroughEnabled) {
		return nil, errCollabSingleUnavailable
	}
	switch upstreamProtocol {
	case APIProtocolAnthropic:
		// Responses 客户端 × Anthropic 上游：转成 Anthropic 请求走原生端点。不能落到
		// raw-CC 分支——其 URL 构造会把 anthropic base 当 CC base 用。
		// 账号映射未命中时以去除首尾空白的请求模型兜底，计费名与上游模型名一致。
		return s.forwardResponsesViaNativeAnthropic(ctx, c, account, body, reqModel)
	case APIProtocolChatCompletions:
		return s.forwardResponsesViaRawChatCompletions(ctx, c, account, body)
	}
	SetActualOpenAIUpstreamEndpoint(c, openAIResponsesUpstreamEndpoint)
	if account.IsOpenAI() && (account.IsOpenAIApiKey() || account.IsOpenAIOAuthLike()) {
		normalizedReasoningBody, reasoningChanged, reasoningErr := normalizeOpenAIResponsesReasoningContentReplay(body)
		if reasoningErr != nil {
			return nil, fmt.Errorf("normalize OpenAI Responses reasoning content replay: %w", reasoningErr)
		}
		if reasoningChanged {
			body = normalizedReasoningBody
			originalBody = normalizedReasoningBody
			requestView = newOpenAIRequestView(normalizedReasoningBody)
			reqModel, reqStream, promptCacheKey = requestView.Model, requestView.Stream, requestView.PromptCacheKey
			originalModel = reqModel
		}
		sanitizedBody, changed, sanitizeErr := sanitizeOpenAIResponsesInputItemIDs(body)
		if sanitizeErr != nil {
			return nil, fmt.Errorf("sanitize OpenAI Responses input item IDs: %w", sanitizeErr)
		}
		if changed {
			body = sanitizedBody
			originalBody = sanitizedBody
			requestView = newOpenAIRequestView(sanitizedBody)
			reqModel, reqStream, promptCacheKey = requestView.Model, requestView.Stream, requestView.PromptCacheKey
			originalModel = reqModel
		}
	}

	compatMessagesBridge := isOpenAICompatMessagesBridgeBody(body)
	setOpenAICompatMessagesBridgeContext(c, compatMessagesBridge)

	isCodexCLI := openai.IsCodexOfficialClientByHeaders(c.GetHeader("User-Agent"), c.GetHeader("originator")) || (s.cfg != nil && s.cfg.Gateway.ForceCodexCLI)
	codexImageGenerationExplicitToolPolicy := codexImageGenerationExplicitToolPolicyAllow
	if isCodexCLI {
		codexImageGenerationExplicitToolPolicy = account.CodexImageGenerationExplicitToolPolicy()
	}
	if c != nil {
		c.Set("openai_ws_transport_decision", string(wsDecision.Transport))
		c.Set("openai_ws_transport_reason", wsDecision.Reason)
	}
	if wsDecision.Transport == OpenAIUpstreamTransportResponsesWebsocketV2 {
		logOpenAIWSModeDebug(
			"selected account_id=%d account_type=%s transport=%s reason=%s model=%s stream=%v",
			account.ID,
			account.Type,
			normalizeOpenAIWSLogValue(string(wsDecision.Transport)),
			normalizeOpenAIWSLogValue(wsDecision.Reason),
			reqModel,
			reqStream,
		)
	}
	// 当前仅支持 WSv2；WSv1 命中时直接返回错误，避免出现“配置可开但行为不确定”。
	if wsDecision.Transport == OpenAIUpstreamTransportResponsesWebsocket {
		if c != nil {
			MarkOpsClientBusinessLimited(c, OpsClientBusinessLimitedReasonLocalFeatureGate)
			c.JSON(http.StatusBadRequest, gin.H{
				"error": gin.H{
					"type":    "invalid_request_error",
					"message": "OpenAI WSv1 is temporarily unsupported. Please enable responses_websockets_v2.",
				},
			})
		}
		return nil, errors.New("openai ws v1 is temporarily unsupported; use ws v2")
	}
	if passthroughEnabled {
		attemptImageIntentInvalidated := false
		if isCodexCLI && codexImageGenerationExplicitToolPolicy == codexImageGenerationExplicitToolPolicyStrip {
			strippedBody, changed, stripErr := stripOpenAIImageGenerationToolsFromRawPayload(body)
			if stripErr != nil {
				return nil, stripErr
			}
			if changed {
				body = strippedBody
				originalBody = strippedBody
				attemptImageIntentInvalidated = true
				logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Stripped /responses image_generation tool for Codex client by account policy")
			}
		}
		// 透传分支只需要轻量提取字段，避免热路径全量 Unmarshal。
		mappedModel := account.GetMappedModel(reqModel)
		reasoningEffort := extractOpenAIWSLegacyReasoningEffort(body, mappedModel)
		// 国产模型默认 effort 补充：也要用 mappedModel 判定是否是 passback-required 上游。
		reasoningEffort = ApplyThinkingEnabledFallback(reasoningEffort, body, mappedModel)
		return s.forwardOpenAIPassthrough(
			ctx,
			c,
			account,
			originalBody,
			canonicalImageIntentBody,
			reqModel,
			attemptImageIntentInvalidated,
			reasoningEffort,
			reqStream,
			startTime,
		)
	}

	if account.Type == AccountTypeAPIKey && GetOpenAIClientTransport(c) != OpenAIClientTransportWS {
		policyBody, _, policyErr := applyFinalReasoningEffortForAccount(ctx, c, account, body, validationModel, "responses")
		if policyErr != nil {
			return nil, writeFinalReasoningPolicyError(c, "responses", policyErr)
		}
		body = policyBody
		if err := validateGPT61FinalCompatRequest(body, validationModel); err != nil {
			WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "", "reasoning.effort", err.Error())
			return nil, err
		}
		requestView = newOpenAIRequestView(body)
	}

	bodyModified := false
	clientPromptCacheKey := promptCacheKey
	var reqBody map[string]any
	ensureReqBody := func() (map[string]any, error) {
		if requestView.HasPatches() {
			patchedBody, patchErr := requestView.ApplyPatches()
			if patchErr != nil {
				return nil, patchErr
			}
			body = patchedBody
			requestView = newOpenAIRequestView(body)
			reqBody = nil
			bodyModified = false
		}
		if reqBody != nil {
			return reqBody, nil
		}
		decoded, decodeErr := requestView.Decode(c)
		if decodeErr != nil {
			return nil, decodeErr
		}
		reqBody = decoded
		return reqBody, nil
	}
	markPatchSet := func(path string, value any) {
		bodyModified = true
		if requestView.patchesDisabled {
			if reqBody != nil {
				setOpenAIRequestMapPath(reqBody, path, value)
			}
			return
		}
		requestView.MarkPatchSet(path, value)
	}
	markPatchDelete := func(path string) {
		bodyModified = true
		if requestView.patchesDisabled {
			if reqBody != nil {
				deleteOpenAIRequestMapPath(reqBody, path)
			}
			return
		}
		requestView.MarkPatchDelete(path)
	}
	disablePatch := func() {
		requestView.DisablePatches()
	}
	markDecodedModified := func() {
		bodyModified = true
		disablePatch()
	}

	apiKey := getAPIKeyFromContext(c)
	imageGenerationGate := ImageGenerationGate(ctx, apiKey)
	imageGenerationAllowed := imageGenerationGate == GroupGateAllowed
	codexImageGenerationBridgeEnabled := isCodexCLI &&
		!isOpenAIResponsesLiteHeader(c.GetHeader(responsesLiteHeader)) &&
		imageGenerationAllowed &&
		codexImageGenerationExplicitToolPolicy != codexImageGenerationExplicitToolPolicyStrip &&
		s.isCodexImageGenerationBridgeEnabled(ctx, account, apiKey)
	var imageIntent bool
	canonicalImageIntent := resolveOpenAIImageIntentHint(c, reqModel, canonicalImageIntentBody, IsImageGenerationIntent)
	if isCodexCLI && codexImageGenerationExplicitToolPolicy == codexImageGenerationExplicitToolPolicyStrip {
		decoded, decodeErr := ensureReqBody()
		if decodeErr != nil {
			return nil, decodeErr
		}
		if stripOpenAIImageGenerationTools(decoded) {
			markDecodedModified()
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Stripped /responses image_generation tool for Codex client by account policy")
		}
		imageIntent = IsImageGenerationIntentMap(openAIResponsesEndpoint, reqModel, decoded)
	} else {
		imageIntent = canonicalImageIntent
	}
	if imageIntent && !imageGenerationAllowed {
		writeImageGenerationGateError(c, imageGenerationGate)
		return nil, errors.New("image generation disabled for group")
	}

	isCompactRequest := compactPath
	requestedModel := reqModel
	billingModel, upstreamModel := resolveOpenAIForwardMappedModels(account, requestedModel, isCompactRequest)
	if isCompactRequest {
		if compactModel := s.resolveOpenAICompactFallbackModel(account, requestedModel); compactModel != "" {
			upstreamModel = compactModel
		}
	}
	instructions := gjson.GetBytes(body, "instructions")
	instructionsEmpty := !instructions.Exists() || instructions.Type != gjson.String || strings.TrimSpace(instructions.String()) == ""
	if instructionsEmpty && account.UsesOpenAICodexProtocol() && !compatMessagesBridge && !nativeCNResponses {
		markPatchSet("instructions", defaultCodexSynthInstructions(upstreamModel))
	}
	if billingModel != requestedModel {
		logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Model mapping applied: %s -> %s (account: %s, isCodexCLI: %v)", requestedModel, billingModel, account.Name, isCodexCLI)
	}
	reqModel = billingModel
	if upstreamModel != requestedModel {
		markPatchSet("model", upstreamModel)
	}
	if upstreamModel != billingModel {
		if isCompactRequest {
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Compact model mapping applied: %s -> %s (account: %s, isCodexCLI: %v)", requestedModel, upstreamModel, account.Name, isCodexCLI)
		} else {
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Upstream model resolved: %s -> %s (account: %s, type: %s, isCodexCLI: %v)", billingModel, upstreamModel, account.Name, account.Type, isCodexCLI)
		}
	}
	if strings.TrimSpace(gjson.GetBytes(body, "reasoning.effort").String()) == "minimal" {
		markPatchSet("reasoning.effort", "none")
		logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Normalized reasoning.effort: minimal -> none (account: %s)", account.Name)
	}
	if strings.TrimSpace(gjson.GetBytes(body, "text.format.type").String()) == "json_schema" ||
		strings.TrimSpace(gjson.GetBytes(body, "response_format.type").String()) == "json_schema" {
		decoded, decodeErr := ensureReqBody()
		if decodeErr != nil {
			return nil, decodeErr
		}
		if normalizeOpenAIResponseFormatSchemas(decoded) {
			markDecodedModified()
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Normalized Responses JSON schema compatibility")
		}
	}

	imageIntent = imageIntent || IsImageGenerationIntent(openAIResponsesEndpoint, reqModel, nil) || isOpenAIImageGenerationModel(upstreamModel)
	if imageIntent && !imageGenerationAllowed {
		writeImageGenerationGateError(c, imageGenerationGate)
		return nil, errors.New("image generation disabled for group")
	}

	// /responses/compact 是会话压缩请求：上游不接受 tool_choice（400 unknown_parameter），
	// 注入 image_generation 工具也没有意义，整块豁免。
	if imageGenerationAllowed && !isCompactRequest && (codexImageGenerationBridgeEnabled || isOpenAIImageGenerationModel(requestView.Model) || openAIRequestBodyImageGenerationToolNeedsNormalization(body) || isOpenAIImageGenerationModel(upstreamModel)) {
		decoded, decodeErr := ensureReqBody()
		if decodeErr != nil {
			return nil, decodeErr
		}
		if codexImageGenerationBridgeEnabled && ensureOpenAIResponsesImageGenerationTool(decoded) {
			markDecodedModified()
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Injected /responses image_generation tool for Codex client")
		}
		if codexImageGenerationBridgeEnabled && ensureOpenAIResponsesImageGenerationToolChoiceAuto(decoded) {
			markDecodedModified()
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Set /responses image_generation tool_choice=auto for Codex client")
		}
		if normalizeOpenAIResponsesImageGenerationTools(decoded) {
			markDecodedModified()
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Normalized /responses image_generation tool payload")
		}
		if normalizeOpenAIResponsesImageOnlyModel(decoded) {
			markDecodedModified()
			if model, ok := decoded["model"].(string); ok {
				upstreamModel = strings.TrimSpace(model)
			}
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Normalized /responses image-only model request inbound_model=%s image_model=%s upstream_model=%s", requestView.Model, billingModel, upstreamModel)
		}
		if err := validateOpenAIResponsesImageModel(decoded, upstreamModel); err != nil {
			setOpsUpstreamError(c, http.StatusBadRequest, err.Error(), "")
			WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "", "model", err.Error())
			return nil, err
		}
		if hasOpenAIImageGenerationTool(decoded) {
			imageIntent = true
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI] /responses image_generation request inbound_model=%s mapped_model=%s account_type=%s", requestView.Model, upstreamModel, account.Type)
		}
		if codexImageGenerationBridgeEnabled && applyCodexImageGenerationBridgeInstructions(decoded) {
			markDecodedModified()
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Added Codex image_generation bridge instructions")
		}
	} else if imageGenerationAllowed && imageIntent && openAIRequestBodyHasImageGenerationDeclaration(body) {
		// 完整 image_generation tool 只做 raw 计费读取，校验/桥接/旧字段迁移命中时才展开大 input map。
		logger.LegacyPrintf("service.openai_gateway", "[OpenAI] /responses image_generation request inbound_model=%s mapped_model=%s account_type=%s", requestView.Model, upstreamModel, account.Type)
	}

	if isCodexSparkModel(upstreamModel) && openAIRequestBodyMayContainImageInput(body) {
		decoded, decodeErr := ensureReqBody()
		if decodeErr != nil {
			return nil, decodeErr
		}
		if err := validateCodexSparkInput(decoded, upstreamModel); err != nil {
			setOpsUpstreamError(c, http.StatusBadRequest, err.Error(), "")
			WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "", "input", err.Error())
			return nil, err
		}
	}

	// gpt-5.3-codex-spark also rejects the image_generation tool (HTTP 400,
	// param=tools). Strip it here so both APIKey and OAuth /responses paths are
	// covered regardless of the image-generation feature gate.
	if isCodexSparkModel(upstreamModel) && openAIRequestBodyHasImageGenerationDeclaration(body) {
		decoded, decodeErr := ensureReqBody()
		if decodeErr != nil {
			return nil, decodeErr
		}
		if stripCodexSparkImageGenerationTools(decoded) {
			markDecodedModified()
		}
	}

	if account.UsesOpenAICodexProtocol() {
		decoded, decodeErr := ensureReqBody()
		if decodeErr != nil {
			return nil, decodeErr
		}
		// Responses OAuth 与 Chat 兼容入口保持一致：纯文本 system 可以无损提升后删除，
		// JSON object 模式仍需在 input 中保留 JSON 指令供上游兼容校验。
		omitPromotedSystemMessages := !strings.EqualFold(
			strings.TrimSpace(gjson.GetBytes(body, "text.format.type").String()),
			"json_object",
		)
		codexResult := codexTransformResult{}
		if compatMessagesBridge {
			codexResult = applyCodexOAuthTransformWithOptions(decoded, codexOAuthTransformOptions{
				IsCodexCLI:                          isCodexCLI,
				IsCompact:                           isCompactRequest,
				SkipDefaultInstructions:             true,
				PreserveToolCallIDs:                 true,
				OmitPromotedSystemMessagesFromInput: omitPromotedSystemMessages,
				ResponsesLite:                       responsesLite,
			})
			ensureCodexOAuthInstructionsField(decoded)
			markDecodedModified()
		} else {
			codexResult = applyCodexOAuthTransformWithOptions(decoded, codexOAuthTransformOptions{
				IsCodexCLI:                          isCodexCLI,
				IsCompact:                           isCompactRequest,
				OmitPromotedSystemMessagesFromInput: omitPromotedSystemMessages,
				ResponsesLite:                       responsesLite,
			})
		}
		if codexResult.Error != nil {
			WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "", "", codexResult.Error.Error())
			return nil, codexResult.Error
		}
		setCodexToolNameReverse(c, codexResult.ToolNameReverse)
		if codexResult.Modified {
			markDecodedModified()
		}
		// 带真实 device_id 时补齐 client_metadata 安装标识，与真实 Codex 对齐（compact 形态不同，跳过）。
		if !isCompactRequest && applyCodexClientMetadata(decoded, account) {
			markDecodedModified()
		}
		if currentClientPromptCacheKey, ok := decoded["prompt_cache_key"].(string); ok {
			clientPromptCacheKey = currentClientPromptCacheKey
		}
		// Account namespace is orthogonal to fingerprint convergence: preserve
		// each client's identity cardinality, but never reuse it across OAuth
		// credentials after scheduler failover.
		if !isCompactRequest && applyCodexAccountIdentityClientMetadataMap(decoded, codexAccountIdentitySource(c, account), getAPIKeyIDFromContext(c)) {
			markDecodedModified()
		}
		stageCodexFingerprintIDs(c, nil)
		// 指纹收敛：一次性解析收敛 ID，请求体和出站头共享同一份 IDs（保证 turn_id 等随机字段一致）。
		// fingerprintIDs 在此处解析，后续 buildUpstreamRequest 中使用同一份。
		if !isCompactRequest {
			var clientHeaders http.Header
			if c != nil && c.Request != nil {
				clientHeaders = c.Request.Header
			}
			fpIDs := resolveCodexFingerprintIDsFromRequest(account, clientHeaders)
			if fpIDs != nil {
				if applyCodexFingerprintClientMetadata(decoded, fpIDs) {
					markDecodedModified()
				}
			}
			// 将 fpIDs 存入 gin context，供 buildUpstreamRequest 中头改写使用。
			// 无条件覆写（含 nil）：failover 从收敛账号切到 off 账号时，上一
			// 账号的 IDs 不得残留（stageCodexFingerprintIDs 注释）。
			stageCodexFingerprintIDs(c, fpIDs)
		}
		if codexResult.NormalizedModel != "" {
			upstreamModel = codexResult.NormalizedModel
		}
		if strings.TrimSpace(clientPromptCacheKey) != "" {
			// The body now carries an account-scoped value. Keep the original here
			// so the header builder derives the same namespace exactly once.
			promptCacheKey = clientPromptCacheKey
		} else if currentPromptCacheKey, ok := decoded["prompt_cache_key"].(string); ok && currentPromptCacheKey != "" {
			// Fingerprint convergence may inject a default key when the client did
			// not provide one; preserve that existing fallback.
			promptCacheKey = currentPromptCacheKey
		} else if codexResult.PromptCacheKey != "" {
			promptCacheKey = codexResult.PromptCacheKey
		}
	}

	if filledKey := s.fillOpenAIResponsesPromptCacheKey(ctx, c, account, body, upstreamModel, wsDecision.Transport); filledKey != "" {
		markPatchSet("prompt_cache_key", filledKey)
	}

	if !SupportsVerbosity(upstreamModel) && gjson.GetBytes(body, "text.verbosity").Exists() {
		markPatchDelete("text.verbosity")
	}

	if !isCodexCLI {
		maxOutputTokens := gjson.GetBytes(body, "max_output_tokens")
		if maxOutputTokens.Exists() {
			switch account.Platform {
			case PlatformOpenAI, PlatformDeepseek:
				// Preserve Responses-native output limits unless the selected upstream
				// explicitly rejects the field in the bounded HTTP retry loop below.
			case PlatformAnthropic:
				decoded, decodeErr := ensureReqBody()
				if decodeErr != nil {
					return nil, decodeErr
				}
				delete(decoded, "max_output_tokens")
				if _, hasMaxTokens := decoded["max_tokens"]; !hasMaxTokens {
					decoded["max_tokens"] = maxOutputTokens.Value()
				}
				markDecodedModified()
			case PlatformGemini:
				markPatchDelete("max_output_tokens")
			default:
				markPatchDelete("max_output_tokens")
			}
		}
		// /v1/responses 的规范输出上限字段是 max_output_tokens；部分客户端仍按
		// Chat Completions 习惯发送 max_tokens，兼容 Responses 上游会拒绝该字段（#4417）。
		// 仅对 OpenAI 平台归一化：Anthropic 合法使用 max_tokens，其 max_output_tokens
		// 反向转换已在上方 switch 中处理。
		if account.Platform == PlatformOpenAI {
			if maxTokens := gjson.GetBytes(body, "max_tokens"); maxTokens.Exists() {
				if !gjson.GetBytes(body, "max_output_tokens").Exists() {
					markPatchSet("max_output_tokens", maxTokens.Value())
				}
				markPatchDelete("max_tokens")
			}
		}
		if gjson.GetBytes(body, "max_completion_tokens").Exists() && (account.Type == AccountTypeAPIKey || account.Platform != PlatformOpenAI) {
			markPatchDelete("max_completion_tokens")
		}
	}
	// Ollama Cloud（实际 Responses 上游为 ollama.com）输出上限 clamp：对 Codex 与
	// 非 Codex 客户端一律执行（真实 Codex 客户端同样会带超限 max_output_tokens 被
	// ollama.com 以 400 拒绝）。在 `!isCodexCLI` 归一化块之后独立调用：非 Codex 时
	// 位于平台字段归一化之后，不跳过原有平台 switch（patch 按追加顺序应用，set 在
	// 先前的 delete/set 之后生效）；Codex 请求不做归一化，直接按 body 现值判定。
	if clampedCap, ok := ollamaCloudResponsesMaxOutputTokensClamp(account, upstreamModel, body); ok {
		markPatchSet("max_output_tokens", clampedCap)
	}
	if wsDecision.Transport != OpenAIUpstreamTransportResponsesWebsocketV2 &&
		!account.IsOpenAIApiKey() && gjson.GetBytes(body, "previous_response_id").Exists() {
		markPatchDelete("previous_response_id")
	}
	if openAIRequestBodyMayContainEmptyBase64InputImage(body) {
		decoded, decodeErr := ensureReqBody()
		if decodeErr != nil {
			return nil, decodeErr
		}
		if sanitizeEmptyBase64InputImagesInOpenAIRequestBodyMap(decoded) {
			markDecodedModified()
		}
	}

	decision, tierErr := s.resolveOpenAITier(ctx, account, upstreamModel, body)
	if tierErr != nil {
		if blocked, ok := tierErr.(*OpenAIFastBlockedError); ok {
			writeOpenAIFastPolicyBlockedResponse(c, blocked)
		}
		return nil, tierErr
	}
	field := gjson.GetBytes(body, "service_tier")
	if decision.OutboundTier != "" && (field.Type != gjson.String || field.String() != decision.OutboundTier) {
		markPatchSet("service_tier", decision.OutboundTier)
	} else if decision.OutboundTier == "" && field.Exists() && field.Type != gjson.Null {
		markPatchDelete("service_tier")
	}

	if account.UsesOpenAICodexProtocol() {
		decoded, decodeErr := ensureReqBody()
		if decodeErr != nil {
			return nil, decodeErr
		}
		if input, ok := decoded["input"].([]any); ok && sanitizeOpenAIResponsesOrphanToolOutputs(
			decoded,
			input,
			strings.TrimSpace(firstNonEmptyString(decoded["previous_response_id"])) != "",
		) {
			markDecodedModified()
		}
	}
	if reqBody != nil || openAIResponsesInputMayNeedTruncation(body) {
		decoded, decodeErr := ensureReqBody()
		if decodeErr != nil {
			return nil, decodeErr
		}
		if truncateOpenAIResponsesInputText(decoded) {
			markDecodedModified()
		}
	}

	if bodyModified {
		if requestView.HasPatches() {
			if patchedBody, patchErr := requestView.ApplyPatches(); patchErr == nil {
				body = patchedBody
				requestView = newOpenAIRequestView(body)
				reqBody = nil
				bodyModified = false
			}
		}
		if bodyModified {
			decoded, decodeErr := ensureReqBody()
			if decodeErr != nil {
				return nil, decodeErr
			}
			var marshalErr error
			body, marshalErr = marshalOpenAIUpstreamJSON(decoded)
			if marshalErr != nil {
				return nil, fmt.Errorf("serialize request body: %w", marshalErr)
			}
			requestView = newOpenAIRequestView(body)
		}
	}
	// Run after orphan-output filtering and all request-map rebuilds so a
	// compaction trigger cannot remain ahead of surviving history items.
	if normalizedBody, changed, normalizeErr := NormalizeCompactionTriggerInputOrder(body); normalizeErr != nil {
		return nil, fmt.Errorf("normalize compaction trigger order: %w", normalizeErr)
	} else if changed {
		body = normalizedBody
		requestView = newOpenAIRequestView(body)
		reqBody = nil
	}
	// 剥离本会话已被上游判定失效的加密项（invalid_encrypted_content lineage），
	// 阻断同一失效密文随客户端历史在每一轮重复触发"被拒→剥离→重试/重连"。
	// lineage 会话键统一按进场形态的 body 派生：后续重试可能改写 body，
	// 延迟计算会与下一请求的进场键漂移。
	lineageGroup := encryptedLineageGroupFrom(c)
	lineageEntryBody := body
	lineageSessionHash := ""
	credentialVersion := ""
	if stateStore := s.getOpenAIWSStateStore(); wsDecision.Transport == OpenAIUpstreamTransportResponsesWebsocketV2 && stateStore != nil && stateStore.HasAnySessionInvalidEncryptedContent() {
		lineageSessionHash = s.GenerateSessionHash(c, body)
		if invalidDigests := stateStore.GetSessionInvalidEncryptedContentDigests(lineageGroup, lineageSessionHash); len(invalidDigests) > 0 {
			strippedBody, strippedCount := s.stripSessionInvalidEncryptedContentLogged(
				body, invalidDigests, "invalid_encrypted_lineage_strip", account.ID, 0,
			)
			if strippedCount > 0 {
				body = strippedBody
				requestView = newOpenAIRequestView(body)
				reqBody = nil
			}
		}
	}
	markEncryptedLineage := func(digests []string) {
		s.markHTTPInvalidEncryptedContent(lineageGroup, lineageSessionHash, account.ID, credentialVersion, digests)
	}
	imageBillingModel := ""
	imageSizeTier := ""
	imageInputSize := ""
	if imageIntent {
		var imageCfg OpenAIResponsesImageBillingConfig
		var imageCfgErr error
		if reqBody != nil {
			imageCfg, imageCfgErr = resolveOpenAIResponsesImageBillingConfigDetailed(reqBody, billingModel)
		} else {
			imageCfg, imageCfgErr = resolveOpenAIResponsesImageBillingConfigDetailedFromBody(body, billingModel)
		}
		if imageCfgErr != nil {
			setOpsUpstreamError(c, http.StatusBadRequest, imageCfgErr.Error(), "")
			c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"type": "invalid_request_error", "message": imageCfgErr.Error(), "param": "size"}})
			return nil, imageCfgErr
		}
		imageBillingModel = imageCfg.Model
		imageSizeTier = imageCfg.SizeTier
		imageInputSize = imageCfg.InputSize
	}
	// Get access token
	token, _, err := s.GetAccessToken(ctx, account)
	if err != nil {
		return nil, err
	}
	if wsDecision.Transport != OpenAIUpstreamTransportResponsesWebsocketV2 {
		// Freeze the credential used by this HTTP attempt before reading evidence.
		credentialVersion = s.UpstreamCredentialVersion(account, token)
		if lineage := s.beginOpenAIM3(c, lineageEntryBody); lineage != nil {
			lineageSessionHash = lineage.session
		}
		if resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() {
			if stripped, count := s.stripHTTPInvalidEncryptedContentWithProtection(body, lineageGroup, lineageSessionHash, account.ID, credentialVersion, resilience.CompactionProtectionEnabled(ctx)); count > 0 {
				noteOpaquePre(ctx, opaquestate.PreNegativeHit, count)
				body, requestView, reqBody = stripped, newOpenAIRequestView(stripped), nil
			}
		}
	}
	SetOpsUpstreamModel(c, upstreamModel)

	// 命中 WS 时仅走 WebSocket Mode；不再自动回退 HTTP。
	if wsDecision.Transport == OpenAIUpstreamTransportResponsesWebsocketV2 {
		// WS 分支需要结构化 payload 与重连恢复，命中后再触发 full-map decode。
		wsReqBody, err := ensureReqBody()
		if err != nil {
			return nil, err
		}
		if err := validateWSParentField(canonicalImageIntentBody); err != nil {
			failure := NewHTTPContinuationOwnerMismatchError()
			WriteHTTPContinuationError(c, account, failure)
			return nil, failure
		}
		lane := s.replayLane(c, account, s.UpstreamCredentialVersion(account, token), body, canonicalImageIntentBody, "http-to-ws")
		lane.model = upstreamModel
		parent, parentErr := s.wsReplayParent(ctx, c, openAIWSReplayHistory{}, lane, openAIWSPayloadString(wsReqBody, "previous_response_id"))
		if parentErr != nil {
			failure := NewHTTPContinuationOwnerMismatchError()
			WriteHTTPContinuationError(c, account, failure)
			return nil, failure
		}
		_, hasPreviousResponseID := wsReqBody["previous_response_id"]
		logOpenAIWSModeDebug(
			"forward_start account_id=%d account_type=%s model=%s stream=%v has_previous_response_id=%v",
			account.ID,
			account.Type,
			upstreamModel,
			reqStream,
			hasPreviousResponseID,
		)
		maxAttempts := openAIWSReconnectRetryLimit + 1
		wsAttempts := 0
		var wsResult *OpenAIForwardResult
		var wsErr error
		wsLastFailureReason := ""
		agentTaskRecoveryTried := false
		wsPrevResponseRecoveryTried := false
		wsInvalidEncryptedContentRecoveryTried := false
		recoverPrevResponseNotFound := func(attempt int) bool {
			if wsPrevResponseRecoveryTried {
				return false
			}
			previousResponseID := openAIWSPayloadString(wsReqBody, "previous_response_id")
			if previousResponseID == "" {
				logOpenAIWSModeInfo(
					"reconnect_prev_response_recovery_skip account_id=%d attempt=%d reason=missing_previous_response_id previous_response_id_present=false",
					account.ID,
					attempt,
				)
				return false
			}
			if !parent.rebuildForwardRequest(wsReqBody) {
				return false
			}
			wsPrevResponseRecoveryTried = true
			logOpenAIWSModeInfo(
				"reconnect_prev_response_recovery account_id=%d attempt=%d action=drop_previous_response_id retry=1 previous_response_id=%s previous_response_id_kind=%s",
				account.ID,
				attempt,
				openAIWSIdentifierForLog(previousResponseID, ctx),
				normalizeOpenAIWSLogValue(ClassifyOpenAIPreviousResponseIDKind(previousResponseID)),
			)
			return true
		}
		recoverInvalidEncryptedContent := func(attempt int) bool {
			if wsInvalidEncryptedContentRecoveryTried {
				return false
			}
			// 写入 lineage 后，同一失效密文在后续 turn 进场时被预剥离，不再重复
			// 触发上游拒绝与重连。摘要取自进场形态的 body（密文项只可能来自
			// 客户端进场请求，重复摘要幂等）。
			invalidDigests := collectOpenAIEncryptedContentDigestsRaw(lineageEntryBody)
			removedReasoningItems := trimOpenAIEncryptedReasoningItems(wsReqBody)
			if !removedReasoningItems {
				logOpenAIWSModeInfo(
					"reconnect_invalid_encrypted_content_recovery_skip account_id=%d attempt=%d reason=missing_encrypted_reasoning_items",
					account.ID,
					attempt,
				)
				return false
			}
			if len(invalidDigests) > 0 {
				if lineageSessionHash == "" {
					lineageSessionHash = s.GenerateSessionHash(c, lineageEntryBody)
				}
				s.markOpenAIWSInvalidEncryptedContentLineage(lineageGroup, lineageSessionHash, invalidDigests)
			}
			previousResponseID := openAIWSPayloadString(wsReqBody, "previous_response_id")
			hasFunctionCallOutput := HasFunctionCallOutput(wsReqBody)
			wsInvalidEncryptedContentRecoveryTried = true
			logOpenAIWSModeInfo(
				"reconnect_invalid_encrypted_content_recovery account_id=%d attempt=%d action=drop_encrypted_reasoning_items retry=1 previous_response_id_present=%v previous_response_id=%s previous_response_id_kind=%s has_function_call_output=%v dropped_previous_response_id=%v",
				account.ID,
				attempt,
				previousResponseID != "",
				openAIWSIdentifierForLog(previousResponseID, ctx),
				normalizeOpenAIWSLogValue(ClassifyOpenAIPreviousResponseIDKind(previousResponseID)),
				hasFunctionCallOutput,
				false,
			)
			return true
		}
		retryBudget := s.openAIWSRetryTotalBudget()
		retryStartedAt := time.Now()
	wsRetryLoop:
		for attempt := 1; attempt <= maxAttempts; attempt++ {
			wsAttempts = attempt
			wsResult, wsErr = s.forwardOpenAIWSV2(
				ctx,
				c,
				account,
				wsReqBody,
				clientPromptCacheKey,
				wsExecutionScope,
				token,
				wsDecision,
				isCodexCLI,
				reqStream,
				originalModel,
				upstreamModel,
				startTime,
				attempt,
				wsLastFailureReason,
				&agentTaskRecoveryTried,
				openAIWSReplayHistory{id: parent.id, items: parent.items, lane: lane},
			)
			if wsErr == nil {
				break
			}
			// xy2api resilience: pre-output heartbeats are not client output.
			if c != nil && c.Writer != nil && openAIStreamClientOutputStarted(c, false) {
				break
			}
			var taskRecoveredErr *agentIdentityTaskRecoveredError
			if errors.As(wsErr, &taskRecoveredErr) {
				continue
			}

			reason, retryable := classifyOpenAIWSReconnectReason(wsErr)
			if reason != "" {
				wsLastFailureReason = reason
			}
			// previous_response_not_found 说明续链锚点不可用：
			// 只有该 WS lane 已证明完整的历史才能重建一次。
			if reason == "previous_response_not_found" && recoverPrevResponseNotFound(attempt) {
				continue
			}
			if reason == "invalid_encrypted_content" && recoverInvalidEncryptedContent(attempt) {
				continue
			}
			if retryable && attempt < maxAttempts {
				backoff := s.openAIWSRetryBackoff(attempt)
				if retryBudget > 0 && time.Since(retryStartedAt)+backoff > retryBudget {
					s.recordOpenAIWSRetryExhausted()
					logOpenAIWSModeInfo(
						"reconnect_budget_exhausted account_id=%d attempts=%d max_retries=%d reason=%s elapsed_ms=%d budget_ms=%d",
						account.ID,
						attempt,
						openAIWSReconnectRetryLimit,
						normalizeOpenAIWSLogValue(reason),
						time.Since(retryStartedAt).Milliseconds(),
						retryBudget.Milliseconds(),
					)
					break
				}
				s.recordOpenAIWSRetryAttempt(backoff)
				logOpenAIWSModeInfo(
					"reconnect_retry account_id=%d retry=%d max_retries=%d reason=%s backoff_ms=%d",
					account.ID,
					attempt,
					openAIWSReconnectRetryLimit,
					normalizeOpenAIWSLogValue(reason),
					backoff.Milliseconds(),
				)
				if backoff > 0 {
					timer := time.NewTimer(backoff)
					select {
					case <-ctx.Done():
						if !timer.Stop() {
							<-timer.C
						}
						wsErr = wrapOpenAIWSFallback("retry_backoff_canceled", ctx.Err())
						break wsRetryLoop
					case <-timer.C:
					}
				}
				continue
			}
			if retryable {
				s.recordOpenAIWSRetryExhausted()
				logOpenAIWSModeInfo(
					"reconnect_exhausted account_id=%d attempts=%d max_retries=%d reason=%s",
					account.ID,
					attempt,
					openAIWSReconnectRetryLimit,
					normalizeOpenAIWSLogValue(reason),
				)
			} else if reason != "" {
				s.recordOpenAIWSNonRetryableFastFallback()
				logOpenAIWSModeInfo(
					"reconnect_stop account_id=%d attempt=%d reason=%s",
					account.ID,
					attempt,
					normalizeOpenAIWSLogValue(reason),
				)
			}
			break
		}
		if wsErr == nil {
			firstTokenMs := int64(0)
			hasFirstTokenMs := wsResult != nil && wsResult.FirstTokenMs != nil
			if hasFirstTokenMs {
				firstTokenMs = int64(*wsResult.FirstTokenMs)
			}
			requestID := ""
			if wsResult != nil {
				requestID = openAIWSIdentifierForLog(wsResult.RequestID, ctx)
			}
			logOpenAIWSModeDebug(
				"forward_succeeded account_id=%d request_id=%s stream=%v has_first_token_ms=%v first_token_ms=%d ws_attempts=%d",
				account.ID,
				requestID,
				reqStream,
				hasFirstTokenMs,
				firstTokenMs,
				wsAttempts,
			)
			wsResult.UpstreamModel = upstreamModel
			if wsResult.BillingModel == "" {
				wsResult.BillingModel = billingModel
			}
			if wsResult.ImageCount > 0 {
				wsResult.ImageSize = imageSizeTier
				wsResult.ImageInputSize = imageInputSize
				wsResult.BillingModel = imageBillingModel
			}
			return wsResult, nil
		}
		s.writeOpenAIWSFallbackErrorResponse(c, account, wsErr)
		return nil, wsErr
	}

	// Native Responses HTTP only; each attempt freezes its own restore plan.
	collabSkip := openAICollaborationSkip(c, account, upstreamModel, wsDecision.Transport, passthroughEnabled, compactPath, compatMessagesBridge)
	collabEligible := collabSkip.IsZero()
	collabBody, collabAttempt := armOpenAICollaboration(c, body, upstreamModel, !collabRawBlocked && collabEligible)
	if request := collabRequest; request != nil && request.coverage != nil {
		request.coverage.decision(collabSkip)
	}
	// Raw conflicts stay visible as conflict for eligible traffic instead of a generic exclusion.
	if collabAttempt != nil && collabEligible && collabRawConflict {
		collabAttempt.outcome, collabAttempt.eligibilitySource = codexCollabConflict, "account"
		collabAttempt.publish(c)
	}
	defer func() {
		collabAttempt.finish(ctx, c, account, forwardErr)
		var failover *UpstreamFailoverError
		if collabAttempt != nil && collabAttempt.applied && errors.As(forwardErr, &failover) {
			// Service classification/observations used the raw error; later P0 and
			// handler predicates do not depend on this private namespace alias.
			failover.ResponseBody = collabAttempt.restorer.ErrorBody(failover.ResponseBody)
			if failover.ClientMessage != "" {
				failover.ClientMessage = string(collabAttempt.restorer.ErrorBody([]byte(failover.ClientMessage)))
			}
		}
	}()
	if !bytes.Equal(collabBody, body) {
		body, requestView, reqBody = collabBody, newOpenAIRequestView(collabBody), nil
	}
	var reasoningEffort *string
	defer func() {
		if result != nil {
			result.ReasoningEffort = reasoningEffort
		}
	}()
	// Timeouts retain the baseline effective preference; billing uses final wire only.
	budgetEffort := ApplyThinkingEnabledFallback(extractOpenAIWSLegacyReasoningEffort(body, upstreamModel, billingModel, originalModel), body, reqModel)
	reasoningEffortValue := ""
	if budgetEffort != nil {
		reasoningEffortValue = *budgetEffort
	}

	// xy2api resilience: web_search history on API-key relays.
	webSearchReplay, webSearchBody := armOpenAIWebSearchReplay(c, account, body, false)
	if webSearchReplay.declaredUpFront() {
		body, requestView, reqBody = webSearchBody, newOpenAIRequestView(webSearchBody), nil
	}
	compactModelFallbackRetried := false
	agentTaskRecoveryTried := false
	var rejectedFieldRetryEvent *OpsUpstreamErrorEvent
	var rejectedFieldRetrySequence uint64
	rejectedFieldRetryState := openAIResponsesRejectedFieldRetryStateForRequest(c, body)
	requestRepair := armOpenAIRequestRepair(c, account, rejectedFieldRetryState)
	requestRepair.credentialVersion, requestRepair.credentialRepo = credentialVersion, s.accountRepo
	requestRepair.m3 = s.armOpenAIM3(c, account, body, credentialVersion)
	replayAttempt := false
	for {
		if single != nil && single.used {
			return nil, errCollabSingleUnavailable
		}
		if replayAttempt {
			ResumeCommittedPreOutputKeepalive(c, time.Duration(resilience.Current().Keepalive.IntervalSeconds)*time.Second)
		}
		if account.Type == AccountTypeAPIKey && GetOpenAIClientTransport(c) != OpenAIClientTransportWS {
			policyBody, _, policyErr := applyFinalReasoningEffortForAccount(ctx, c, account, body, upstreamModel, "responses")
			if policyErr != nil {
				return nil, writeFinalReasoningPolicyError(c, "responses", policyErr)
			}
			body = policyBody
		}
		derivedBody, deriveErr := requestRepair.m3.derive(ctx, body)
		if deriveErr != nil {
			return nil, deriveErr
		}
		derivedBody = protectCollabUnreceiptedFirstSend(ctx, derivedBody)
		body, requestView, reqBody = derivedBody, newOpenAIRequestView(derivedBody), nil
		requestRepair.setBody(body)
		attemptStart := resetOpenAIRepairAttempt(ctx, account, upstreamModel, reqStream, body, replayAttempt)
		replayAttempt = true
		firstOutputTimeout := time.Duration(0)
		var firstOutputPlan resilience.TimeoutPlan
		if reqStream && account.Platform == PlatformOpenAI {
			firstOutputTimeout, firstOutputPlan = s.openAIFirstOutputPlanFor(ctx, account.ID, originalModel, reasoningEffortValue, attemptStart)
		}
		// Build upstream request
		upstreamCtx, releaseUpstreamCtx := detachUpstreamContext(ctx)
		var headerGuard *openAIFirstOutputHeaderGuard
		if firstOutputTimeout > 0 {
			upstreamCtx, headerGuard = newOpenAIFirstOutputHeaderGuard(
				upstreamCtx, releaseUpstreamCtx, attemptStart.Add(firstOutputTimeout), firstOutputPlan,
			)
		}
		upstreamReq, err := s.buildUpstreamRequest(fcoCompat.buildContext(upstreamCtx), c, account, body, token, reqStream, promptCacheKey, isCodexCLI)
		if headerGuard == nil {
			releaseUpstreamCtx()
		}
		if err != nil {
			if headerGuard != nil {
				headerGuard.close()
			}
			return nil, err
		}

		body, err = fcoCompat.prepare(upstreamReq, body)
		if err != nil {
			if headerGuard != nil {
				headerGuard.close()
			}
			return nil, err
		}
		if fcoCompat != nil && fcoCompat.rewritten {
			requestView, reqBody = newOpenAIRequestView(body), nil
			requestRepair.setBody(body)
		}
		reasoningEffort = extractOpenAIReasoningEffortFromRequest(upstreamReq)

		// Get proxy URL
		proxyURL := ""
		if account.ProxyID != nil && account.Proxy != nil {
			proxyURL = account.Proxy.URL()
		}

		// Send request
		if err := s.prepareBackgroundSend(c, account, upstreamReq); err != nil {
			if headerGuard != nil {
				headerGuard.close()
			}
			WriteBackgroundError(c, err)
			return nil, err
		}
		upstreamStart := time.Now()
		if openAICollabRequestFrom(ctx) == nil {
			beginOpenAICollabRestoration(c, false)
		}
		if err := prepareOpenAIParentDispatch(ctx, c, account, upstreamReq, true); err != nil {
			if headerGuard != nil {
				headerGuard.close()
			}
			return nil, err
		}
		if single != nil && !single.prepare(ctx, account, upstreamReq) {
			if headerGuard != nil {
				headerGuard.close()
			}
			return nil, errCollabSingleUnavailable
		}
		resp, err := s.sendSchedHTTP(ctx, account, upstreamReq, proxyURL, body, reqStream, &schedCapture)
		if single != nil && (err != nil || resp == nil || resp.StatusCode != http.StatusOK || isEventStreamResponse(resp.Header)) {
			if resp != nil && resp.Body != nil {
				_ = resp.Body.Close()
			}
			if headerGuard != nil {
				headerGuard.close()
			}
			return nil, errCollabSingleUnavailable
		}
		beginOpenAICollabRestoration(c, true)
		fcoCompat.dispatched(ctx, account, resp)
		noteOpenAIRequestRepairResent(ctx, c, account)
		if rejectedFieldRetryEvent != nil {
			if boundary, sent := resilience.StateFrom(ctx).OpsUpstreamSendBoundary(account.ID); sent && rejectedFieldRetrySequence > 0 && boundary >= rejectedFieldRetrySequence {
				rejectedFieldRetryEvent.Resent = true
			}
			rejectedFieldRetryEvent = nil
		}
		if collabAttempt != nil {
			collabAttempt.upstreamStatus = 0
			if resp != nil {
				collabAttempt.upstreamStatus = resp.StatusCode
			}
		}
		SetOpsLatencyMs(c, OpsUpstreamLatencyMsKey, time.Since(upstreamStart).Milliseconds())
		var preDispatchErr *UpstreamFailoverError
		if headerGuard != nil && headerGuard.stopHeaderWait() &&
			(!errors.As(err, &preDispatchErr) || !preDispatchErr.PreDispatchSelectionInvalidated) {
			if resp != nil && resp.Body != nil {
				_ = resp.Body.Close()
			}
			headerGuard.close()
			return nil, s.newOpenAIFirstOutputTimeoutError(
				context.WithValue(ctx, firedOpenAITimeoutKey{}, headerGuard.outcome), c, account, opsUpstreamProxyID(account), opsUpstreamProxyName(account),
				attemptStart, originalModel, reasoningEffortValue,
				firstOutputTimeout, "response_headers", nil, headerGuard.plan,
			)
		}
		if err != nil {
			if resp != nil && resp.Body != nil {
				_ = resp.Body.Close()
			}
			if headerGuard != nil {
				headerGuard.close()
			}
			// Transport-level failure (proxy/DNS/TCP/TLS — no HTTP response). Convert to
			// a failover so the handler switches to a healthy account, and temporarily
			// unschedule the account on durable faults (e.g. rejected proxy credentials).
			return nil, s.handleOpenAIUpstreamTransportError(ctx, c, account, err, false)
		}
		if headerGuard != nil {
			resp.Body = &openAIRequestContextReadCloser{ReadCloser: resp.Body, cleanup: headerGuard.close}
		}

		// Handle error response
		if resp.StatusCode >= 400 {
			respBody := s.readUpstreamErrorBody(resp)
			if signal := collabPreemptLossless(ctx, c, account, respBody, resp.StatusCode, ""); signal != nil {
				_ = resp.Body.Close()
				return nil, signal
			}
			observeOpenAIFCOHTTPError(ctx, c, body, respBody, resp.StatusCode, fcoCompat.rules(ctx))
			schedCapture.finishHTTP(resp, respBody)
			_ = resp.Body.Close()
			resp.Body = io.NopCloser(bytes.NewReader(respBody))
			if next, unsupported := fcoCompat.afterHTTP(ctx, c, account, body, respBody, resp); unsupported {
				return nil, writeOpenAIFCOUnsupported(c)
			} else if next != nil {
				body, requestView, reqBody = next, newOpenAIRequestView(next), nil
				requestRepair.setBody(body)
				continue
			}
			if failure := s.learnOpenAIStreamOnlyHTTPFailure(ctx, c, account, upstreamReq, resp, respBody, resilience.CapabilityProtocolResponses); failure != nil {
				return nil, failure
			}

			upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(respBody))
			upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
			upstreamCode := extractUpstreamErrorCode(respBody)
			if !agentTaskRecoveryTried && s.isAgentIdentityAccount(ctx, account) && isAgentIdentityTaskInvalidHTTPResponse(resp.StatusCode, respBody) {
				agentTaskRecoveryTried = true
				expectedTaskID := account.GetCredential("task_id")
				if err := s.recoverAgentIdentityTask(ctx, account, expectedTaskID); err != nil {
					return nil, fmt.Errorf("agent identity task recovery failed: %w", err)
				}
				continue
			}
			encryptedErrorPayload := respBody
			respBody = s.redactAgentIdentitySensitiveBody(ctx, account, respBody)
			resp.Body = io.NopCloser(bytes.NewReader(respBody))
			legacyOpaque := (resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusBadGateway) && isHTTPReasoningEncryptedRejection(body, encryptedErrorPayload, upstreamMsg)
			observeOpenAIHTTPRejection(shadow, account, resp, upstreamReq, encryptedErrorPayload, legacyOpaque)
			if legacyOpaque {
				recordOpenAIEncryptedRejection(ctx, account, encryptedErrorPayload, resp.StatusCode, opaquestate.CarrierHTTP, opaquestate.DeliveryNone)
				plan, ok, err := s.planCheckpointAwareHTTPRepair(ctx, c, account, requestRepair, body, encryptedErrorPayload, openAIRouteNativeHTTP)
				if err != nil {
					return nil, err
				}
				if ok {
					markEncryptedLineage(plan.Digests)
					body, requestView, reqBody = plan.Next, newOpenAIRequestView(plan.Next), nil
					requestRepair.noteHTTPEncryptedRepair(ctx, plan)
					rejectedFieldRetryState.remember(body)
					logger.FromContext(ctx).Info("resilience.request_repair_replay",
						zap.Int64("account_id", account.ID), zap.String("kind", resilience.ReasonEncryptedContent), zap.String("form", "http"))
					continue
				}
				openAICheckpointAtTerminal(ctx, c, account, body, encryptedErrorPayload, plan.Selected, false, openAIRouteNativeHTTP)
				rejection := newOpenAIEncryptedContentRejection(ctx, c, account, body, encryptedErrorPayload, plan.Selected)
				captureOpenAIStateRejection(c, account, encryptedErrorPayload, upstreamMsg, "native_http", false, body)
				writeOpenAIEncryptedContentRejection(c, openAIHTTPErrorProtocol(c), rejection)
				return nil, &OpenAIRequestRejectionError{rejection}
			}
			if retryBody, reason, changed, retryErr := normalizeOpenAIResponsesRejectedFieldRetryBodyForAccount(account, resp.StatusCode, body, respBody); retryErr != nil {
				return nil, fmt.Errorf("normalize rejected Responses field retry body: %w", retryErr)
			} else if changed && rejectedFieldRetryState.Allow(retryBody) {
				rejectedFieldRetryEvent = recordOpenAIResponsesRejectedFieldRetry(c, account, resp, respBody)
				rejectedFieldRetrySequence = resilience.StateFrom(ctx).OpsUpstreamEventSequence()
				recordOpenAIRejectedOutputLimitOmission(ctx, body, retryBody)
				recordOpenAIRejectedReasoningOmission(ctx, c, account, upstreamModel, body, retryBody)
				body = retryBody
				requestView = newOpenAIRequestView(body)
				reqBody = nil
				logger.FromContext(ctx).Info("resilience.request_repair_replay",
					zap.Int64("account_id", account.ID), zap.String("kind", reason), zap.String("form", "http"))
				continue
			}
			if retryBody, fallbackModel, retry := s.prepareOpenAICompactFallbackRetry(
				c, account, requestedModel, body, resp.StatusCode, upstreamMsg, respBody, compactModelFallbackRetried,
			); retry {
				s.appendOpenAICompactFallbackRetryOps(c, account, resp, respBody, upstreamMsg, false)
				fromModel := strings.TrimSpace(gjson.GetBytes(body, "model").String())
				body = retryBody
				requestView = newOpenAIRequestView(body)
				reqBody = nil
				upstreamModel = fallbackModel
				compactModelFallbackRetried = true
				SetOpsUpstreamModel(c, fallbackModel)
				logger.LegacyPrintf(
					"service.openai_gateway",
					"[OpenAI] Retrying explicit compact request once with fallback model (account: %s, from: %s, to: %s, upstream_code: %s)",
					account.Name, fromModel, fallbackModel, logredact.OpaqueCode(upstreamCode, opaquestate.DigesterFromContext(ctx)),
				)
				continue
			}
			if next, replayErr := s.openAIWebSearchReplayAfterHTTPError(ctx, c, account, webSearchReplay, body, resp, respBody, upstreamMsg); replayErr != nil {
				return nil, replayErr
			} else if next != nil {
				body, requestView, reqBody = next, newOpenAIRequestView(next), nil
				continue
			}
			if repairErr := requestRepair.m3.afterLocalRepairs(ctx, body, respBody, upstreamMsg, resp.StatusCode, 0); repairErr != nil {
				if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, repairErr); ok {
					body, requestView, reqBody = next, newOpenAIRequestView(next), nil
					continue
				}
				return nil, repairErr
			}
			if collabAttempt != nil && collabAttempt.applied {
				collabAttempt.clientRejected = resp.StatusCode < 500 && resp.StatusCode != 429 && classifyUpstreamHTTP(resp.StatusCode, resp.Header, respBody, upstreamMsg).Category == resilience.CategoryClientError
			}
			if ctx = markOpenAIPersistentEffortRefusal(ctx, account, body, resp.StatusCode, respBody); openAIPersistentEffortRefused(ctx) {
				if failure := s.failoverOpenAIPersistentEffortRefusal(ctx, c, account, resp, body, respBody, upstreamModel); failure != nil {
					return nil, failure
				}
				return s.handleErrorResponse(ctx, resp, c, account, body, resolveOpenAIErrorSchedulingModel(billingModel, upstreamModel))
			}
			if failure := s.failoverOpenAIModelAvailability(ctx, c, account, resp, respBody, upstreamModel, false); failure != nil {
				return nil, failure
			}
			if failure := s.failoverOpenAIRelayGroupBlock(ctx, c, account, resp, respBody); failure != nil {
				return nil, failure
			}
			if s.shouldFailoverOpenAIUpstreamResponse(account, resp.StatusCode, upstreamMsg, respBody) {
				upstreamDetail := ""
				if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
					upstreamDetail = string(respBody)
				}
				appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
					ProxyID:            opsUpstreamProxyID(account),
					ProxyName:          opsUpstreamProxyName(account),
					Platform:           account.Platform,
					AccountID:          account.ID,
					AccountName:        account.Name,
					UpstreamStatusCode: resp.StatusCode,
					ResilienceCategory: opsHTTPResilienceCategory(resp.StatusCode, resp.Header, respBody, upstreamMsg),
					UpstreamRequestID:  resp.Header.Get("x-request-id"),
					Kind:               "failover",
					Message:            upstreamMsg,
					ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
					Detail:             upstreamDetail,
				})

				shouldDisable := s.handleFailoverSideEffects(ctx, resp, account, respBody, upstreamModel)
				return nil, s.newOpenAIAccountFailoverError(
					account,
					resp.StatusCode,
					resp.Header,
					respBody,
					upstreamMsg,
					shouldDisable,
					!shouldDisable && account.IsPoolMode() && (account.IsPoolModeRetryableStatus(resp.StatusCode) || isOpenAITransientProcessingError(resp.StatusCode, upstreamMsg, respBody)),
				)
			}
			if failure := s.failoverOpenAIUnexplainedRejection(ctx, c, account, resp, respBody, upstreamModel); failure != nil {
				return nil, failure
			}
			return s.handleErrorResponse(ctx, resp, c, account, body, resolveOpenAIErrorSchedulingModel(billingModel, upstreamModel))
		}
		defer func() { _ = resp.Body.Close() }()
		if bytes.Contains(body, []byte("function_call_output")) {
			observeOpenAIFCOSuccess(ctx, body, fcoCompat.rules(ctx))
		}

		if mapping, ok := openAIResponsesClientToolMapping(c); ok && isEventStreamResponse(resp.Header) {
			maxLineSize := defaultMaxLineSize
			if s.cfg != nil && s.cfg.Gateway.MaxLineSize > 0 {
				maxLineSize = s.cfg.Gateway.MaxLineSize
			}
			resp.Body = newResponsesClientToolStreamBody(resp.Body, mapping, maxLineSize)
		}

		serviceTier := extractOpenAIServiceTierFromBody(body)
		// 上游接受后只保留计费需要的标量，避免响应处理期间继续保活完整 input/tools map。
		reqBody = nil

		// Handle normal response
		var usage *OpenAIUsage
		var firstTokenMs *int
		responseID := ""
		imageCount := 0
		searchCount := 0
		var imageOutputSizes []string
		var partialErr error
		var responseFacts OpenAIForwardResult
		upstreamAccepted := false
		if reqStream {
			streamResult, err := s.handleStreamingResponseWithReasoning(ctx, resp, c, account, attemptStart, originalModel, upstreamModel, reasoningEffortValue)
			if streamResult != nil {
				responseFacts.ResponseFactsKnown = streamResult.ResponseFactsKnown
				responseFacts.UsagePresent = streamResult.UsagePresent
				responseFacts.UsageSource = streamResult.UsageSource
				responseFacts.TerminalSeen = streamResult.TerminalSeen
				responseFacts.TerminalValid = streamResult.TerminalValid
				responseFacts.ResponseBodyKind = streamResult.ResponseBodyKind
			}
			if err != nil {
				schedCapture.finish(nil, err)
			}
			if err != nil {
				if next, replayErr := s.openAIWebSearchReplayAfterSignal(ctx, c, account, webSearchReplay, body, resp, err); replayErr != nil {
					return nil, replayErr
				} else if next != nil {
					body, requestView, reqBody = next, newOpenAIRequestView(next), nil
					continue
				}
				if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, err); ok {
					body, requestView, reqBody = next, newOpenAIRequestView(next), nil
					continue
				}
				if next, interceptedErr, retry := s.interceptOpenAIM3Failover(ctx, c, account, resp, webSearchReplay, err); retry {
					body, requestView, reqBody = next, newOpenAIRequestView(next), nil
					continue
				} else {
					err = interceptedErr
				}
				if signal, ok := asOpenAICompactFallbackSignal(err); ok {
					if retryBody, fallbackModel, retry := s.prepareOpenAICompactFallbackRetry(
						c, account, requestedModel, body, http.StatusBadRequest, signal.message, signal.payload, compactModelFallbackRetried,
					); retry {
						s.appendOpenAICompactFallbackRetryOps(c, account, resp, signal.payload, signal.message, false)
						body = retryBody
						requestView = newOpenAIRequestView(body)
						upstreamModel = fallbackModel
						compactModelFallbackRetried = true
						SetOpsUpstreamModel(c, fallbackModel)
						continue
					}
					if resp.Body != nil {
						_ = resp.Body.Close()
					}
					compactResp, compactBody := openAICompactFallbackErrorResponse(resp, signal)
					if repairErr := openAIM3AfterLocalRepairExhausted(ctx, c, compactBody, signal.message, http.StatusBadRequest, signal.wrappedStatus); repairErr != nil {
						if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, repairErr); ok {
							body, requestView, reqBody = next, newOpenAIRequestView(next), nil
							continue
						}
						return nil, repairErr
					}
					if s.shouldFailoverOpenAIUpstreamResponse(account, compactResp.StatusCode, signal.message, compactBody) {
						appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
							ProxyID:            opsUpstreamProxyID(account),
							ProxyName:          opsUpstreamProxyName(account),
							Platform:           account.Platform,
							AccountID:          account.ID,
							AccountName:        account.Name,
							UpstreamStatusCode: compactResp.StatusCode,
							ResilienceCategory: opsHTTPResilienceCategory(compactResp.StatusCode, compactResp.Header, compactBody, signal.message),
							UpstreamRequestID:  compactResp.Header.Get("x-request-id"),
							Kind:               "failover",
							Message:            signal.message,
						})
						shouldDisable := s.handleFailoverSideEffects(ctx, compactResp, account, compactBody, upstreamModel)
						return nil, s.newOpenAIAccountFailoverError(
							account, compactResp.StatusCode, compactResp.Header, compactBody, signal.message, shouldDisable,
							!shouldDisable && account.IsPoolMode() && (account.IsPoolModeRetryableStatus(compactResp.StatusCode) || isOpenAITransientProcessingError(compactResp.StatusCode, signal.message, compactBody)),
						)
					}
					return s.handleErrorResponse(ctx, compactResp, c, account, body, resolveOpenAIErrorSchedulingModel(billingModel, upstreamModel))
				}
				var failoverErr *UpstreamFailoverError
				if streamResult == nil || !streamResult.clientSawOutput && !streamResult.UsagePresent || errors.As(err, &failoverErr) {
					return nil, err
				}
				if streamResult.UsagePresent && !streamResult.clientSawOutput && GatewayDeliveryFailed(c) {
					resilience.StateFrom(ctx).ResolveUndeliveredWriteFailure()
				}
				// Keep metered usage after output without turning a failed attempt into success.
				partialErr = err
			}
			upstreamAccepted = streamResult.upstreamAccepted
			usage = streamResult.usage
			firstTokenMs = streamResult.firstTokenMs
			responseID = strings.TrimSpace(streamResult.responseID)
			imageCount = streamResult.imageCount
			imageOutputSizes = streamResult.imageOutputSizes
			searchCount = streamResult.searchCount
		} else {
			nonStreamResult, err := s.handleNonStreamingResponse(ctx, resp, c, account, originalModel, upstreamModel)
			if nonStreamResult != nil {
				responseFacts.ResponseFactsKnown = nonStreamResult.ResponseFactsKnown
				responseFacts.UsagePresent = nonStreamResult.UsagePresent
				responseFacts.UsageSource = nonStreamResult.UsageSource
				responseFacts.TerminalSeen = nonStreamResult.TerminalSeen
				responseFacts.TerminalValid = nonStreamResult.TerminalValid
				responseFacts.ResponseBodyKind = nonStreamResult.ResponseBodyKind
			}
			if err != nil {
				schedCapture.finish(nil, err)
			}
			if err != nil {
				if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, err); ok {
					body, requestView, reqBody = next, newOpenAIRequestView(next), nil
					continue
				}
				if next, interceptedErr, retry := s.interceptOpenAIM3Failover(ctx, c, account, resp, webSearchReplay, err); retry {
					body, requestView, reqBody = next, newOpenAIRequestView(next), nil
					continue
				} else {
					err = interceptedErr
				}
				if signal, ok := asOpenAICompactFallbackSignal(err); ok {
					if retryBody, fallbackModel, retry := s.prepareOpenAICompactFallbackRetry(
						c, account, requestedModel, body, http.StatusBadRequest, signal.message, signal.payload, compactModelFallbackRetried,
					); retry {
						s.appendOpenAICompactFallbackRetryOps(c, account, resp, signal.payload, signal.message, false)
						body = retryBody
						requestView = newOpenAIRequestView(body)
						upstreamModel = fallbackModel
						compactModelFallbackRetried = true
						SetOpsUpstreamModel(c, fallbackModel)
						continue
					}
					if repairErr := openAIM3AfterLocalRepairExhausted(ctx, c, signal.payload, signal.message, http.StatusBadRequest, signal.wrappedStatus); repairErr != nil {
						if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, repairErr); ok {
							body, requestView, reqBody = next, newOpenAIRequestView(next), nil
							continue
						}
						return nil, repairErr
					}
				}
				var failoverErr *UpstreamFailoverError
				if nonStreamResult == nil || errors.As(err, &failoverErr) {
					return nil, err
				}
				partialErr = err
			}
			upstreamAccepted = nonStreamResult.upstreamAccepted
			usage = nonStreamResult.usage
			responseID = strings.TrimSpace(nonStreamResult.responseID)
			imageCount = nonStreamResult.imageCount
			imageOutputSizes = nonStreamResult.imageOutputSizes
			searchCount = nonStreamResult.searchCount
		}
		if partialErr == nil && upstreamAccepted {
			requestRepair.m3.succeeded(ctx)
		}
		if partialErr == nil {
			webSearchReplay.succeeded()
			if backgroundCanBindParent(c) {
				s.bindHTTPResponseAccount(ctx, c, account, responseID)
			}
		}

		// Extract and save Codex usage snapshot from response headers (for OAuth accounts).
		// 排除 spark 影子:其 codex_* 仅由 QueryUsage(/wham/usage bengalfox)更新(外审第7轮 P1)。
		if partialErr == nil && account.UsesOpenAICodexProtocol() && !account.IsShadow() {
			if snapshot := ParseCodexRateLimitHeaders(resp.Header); snapshot != nil {
				s.updateCodexUsageSnapshot(ctx, account.ID, snapshot)
			}
		} else if partialErr == nil && resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() && account.IsShadow() && account.ParentAccountID != nil {
			notifyOpenAIAutoReset(*account.ParentAccountID)
		}

		if usage == nil {
			usage = &OpenAIUsage{}
		}

		forwardResult := &OpenAIForwardResult{
			PartialFailure:                partialErr != nil,
			RequestID:                     resp.Header.Get("x-request-id"),
			UpstreamHeaders:               resp.Header,
			ResponseID:                    responseID,
			Usage:                         *usage,
			Model:                         originalModel,
			BillingModel:                  billingModel,
			UpstreamModel:                 upstreamModel,
			UpstreamResponseModel:         observedUpstreamResponseModel(c),
			UpstreamResponseModelConflict: observedUpstreamResponseModelConflict(c),
			UpstreamResponseServiceTier:   observedUpstreamResponseServiceTier(c),
			ServiceTier:                   resolvedOpenAIUpstreamServiceTier(c, serviceTier),
			ReasoningEffort:               reasoningEffort,
			Stream:                        reqStream,
			OpenAIWSMode:                  false,
			Duration:                      time.Since(startTime),
			FirstTokenMs:                  schedFirstEvent(c, startTime, firstTokenMs),
		}
		if imageCount > 0 {
			forwardResult.ImageCount = imageCount
			forwardResult.ImageSize = imageSizeTier
			forwardResult.ImageInputSize = imageInputSize
			forwardResult.ImageOutputSizes = imageOutputSizes
			forwardResult.BillingModel = imageBillingModel
		}
		// Grok-native web_search / x_search / tool_search tool invocations (per-1k pricing).
		// Token cost still applies separately when usage is present; search is additive only
		// when search_price_per_1k is configured (nil price → $0 from CalculateSearchCost).
		if searchCount > 0 && account != nil && account.IsGrok() {
			forwardResult.SearchCount = searchCount
		}
		stampOpenAIResponsesUpstreamEndpoint(c, forwardResult)
		forwardResult.ResponseFactsKnown = responseFacts.ResponseFactsKnown
		forwardResult.UsagePresent = responseFacts.UsagePresent
		forwardResult.UsageSource = responseFacts.UsageSource
		forwardResult.TerminalSeen = responseFacts.TerminalSeen
		forwardResult.TerminalValid = responseFacts.TerminalValid
		forwardResult.ResponseBodyKind = responseFacts.ResponseBodyKind
		forwardResult.UpstreamRecoveryHint = resilience.StateFrom(ctx).UpstreamRecoveryHint()

		return forwardResult, partialErr
	}
}

func shouldForwardOpenAIResponsesViaRawChatCompletions(account *Account) bool {
	if account == nil || account.Type != AccountTypeAPIKey {
		return false
	}
	if account.routesByModel() {
		// Model protocol_rules are the authority. Probe Extra must not collapse
		// Grok/GPT/Muse into Chat Completions.
		return false
	}
	if account.RoutesProtocolByInbound() {
		// 按入站协议分流的供应商（国产厂商等）：显式协议配置优先于异步探针
		// Extra；adaptive 仅在供应商有原生 Responses 端点时直转，否则回退
		// Chat Completions（如 GLM）。
		switch account.GetAPIProtocol() {
		case APIProtocolChatCompletions:
			return true
		case APIProtocolAdaptive:
			return !account.SupportsNativeCNResponses()
		default:
			return false
		}
	}
	return !openai_compat.ShouldUseResponsesAPI(account.Extra)
}

// Inspect only the final outbound HTTP body: request builders can inject a
// group prompt or normalize stream after the caller's original body was read.
// Missing replayable request bytes make learning unsafe, so skip it then.
func (s *OpenAIGatewayService) learnOpenAIStreamOnlyHTTPFailure(ctx context.Context, c *gin.Context, account *Account, request *http.Request, response *http.Response, errorBody []byte, protocol string) *UpstreamFailoverError {
	if !resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() {
		return nil
	}
	if !resilience.Current().StreamOnlyLearningOn() || account == nil || response == nil || response.StatusCode != http.StatusBadRequest ||
		request == nil || request.URL == nil || request.GetBody == nil || isExplicitOpenAICompactContext(c) || GetOpenAIClientTransport(c) == OpenAIClientTransportWS {
		return nil
	}
	if _, stream, known := resilience.CapabilityRequestFrom(ctx); !known || stream {
		return nil
	}
	reader, err := request.GetBody()
	if err != nil {
		return nil
	}
	defer func() { _ = reader.Close() }()
	body, err := io.ReadAll(reader)
	if err != nil || IsImageGenerationIntentForPlatform(request.URL.Path, gjson.GetBytes(body, "model").String(), body, account.Platform) {
		return nil
	}
	return s.LearnStreamOnlyFailure(ctx, account, protocol, gjson.GetBytes(body, "stream").Bool(), response.StatusCode, errorBody, body)
}

func (s *OpenAIGatewayService) buildUpstreamRequest(ctx context.Context, c *gin.Context, account *Account, body []byte, token string, isStream bool, promptCacheKey string, isCodexCLI bool) (*http.Request, error) {
	req, _, err := s.buildUpstreamRequestWithBody(ctx, c, account, body, token, isStream, promptCacheKey, isCodexCLI, GroupPromptResponses)
	return req, err
}

func (s *OpenAIGatewayService) buildUpstreamRequestWithBody(ctx context.Context, c *gin.Context, account *Account, body []byte, token string, isStream bool, promptCacheKey string, isCodexCLI bool, groupPromptProtocol GroupPromptProtocol) (*http.Request, []byte, error) {
	var cacheControlErr error
	body, cacheControlErr = normalizeOpenAICacheControls(account, body)
	if cacheControlErr != nil {
		return nil, nil, cacheControlErr
	}
	// Determine target URL based on account type
	var targetURL string
	switch account.Type {
	case AccountTypeOAuth:
		// OAuth accounts use ChatGPT internal API
		targetURL = chatgptCodexURL
	case AccountTypeSetupToken:
		if account.IsOpenAIOAuthLike() {
			targetURL = chatgptCodexURL
		} else {
			targetURL = openaiPlatformAPIURL
		}
	case AccountTypeAPIKey:
		// API Key accounts use Platform API or custom base URL
		baseURL := account.GetOpenAIBaseURL()
		if account.UsesNativeCNResponses() && account.IsAdaptiveAPIProtocol() {
			baseURL = account.GetCNProtocolBaseURL(APIProtocolResponses)
		}
		if baseURL == "" {
			targetURL = openaiPlatformAPIURL
		} else {
			validatedURL, err := s.validateUpstreamBaseURL(baseURL)
			if err != nil {
				return nil, nil, err
			}
			targetURL = buildOpenAIResponsesURLForPlatform(account.Platform, validatedURL)
		}
	default:
		targetURL = openaiPlatformAPIURL
	}
	targetURL = appendOpenAIResponsesRequestPathSuffix(targetURL, openAIResponsesRequestPathSuffix(c))

	// DeepSeek / Kimi 原生 Responses 端点为无状态实现：强制 store=false、清除
	// previous_response_id，避免携带状态字段被上游拒绝。
	body = normalizeDeepSeekResponsesRequestBody(account, body)

	wire, err := ApplyGroupSystemPrompt(ctx, body, groupPromptProtocol)
	if err != nil {
		return nil, nil, err
	}
	if err := validateOpenAIHTTPParentRoute(ctx, c, account, wire, gjson.GetBytes(wire, "model").String()); err != nil {
		return nil, nil, err
	}
	// Identity rotation, GPT-5.5 Lite compatibility, function-output rewrites
	// and conversion replays may still replace this request's body after it
	// is built: the dispatch registers nothing and keeps only its send count
	// and transport facts.
	req, err := http.NewRequestWithContext(resilience.PlanUnregisteredDispatch(ctx), http.MethodPost, targetURL, bytes.NewReader(wire))
	if err != nil {
		return nil, nil, err
	}
	req = req.WithContext(WithHTTPUpstreamProfile(req.Context(), HTTPUpstreamProfileOpenAI))

	// Build authentication for this request. Agent Identity signs a fresh
	// assertion here; OAuth/PAT/API-key keep their existing Bearer behavior.
	authHeaders, err := s.buildOpenAIAuthenticationHeaders(ctx, account, token)
	if err != nil {
		return nil, nil, fmt.Errorf("build openai authentication headers: %w", err)
	}
	for key, values := range authHeaders {
		for _, value := range values {
			req.Header.Add(key, value)
		}
	}

	// Set headers specific to OAuth accounts (ChatGPT internal API)
	if account.UsesOpenAICodexProtocol() {
		// Required: set Host for ChatGPT API (must use req.Host, not Header.Set)
		req.Host = "chatgpt.com"
		if err := resolveAndSetOpenAIChatGPTAccountHeaders(ctx, s.accountRepo, req.Header, account); err != nil {
			return nil, nil, fmt.Errorf("resolve chatgpt account headers: %w", err)
		}
	}

	// Whitelist passthrough headers
	for key, values := range c.Request.Header {
		lowerKey := strings.ToLower(key)
		if openaiAllowedHeaders[lowerKey] {
			for _, v := range values {
				req.Header.Add(key, v)
			}
		}
	}
	// 客户端回带的 x-codex-turn-state 若已知由其他账号铸造（failover 换号），
	// 剥离后再出站——异账号 blob 与本账号的（指纹收敛后）出站身份自相矛盾。
	s.guardOpenAICodexTurnStateEcho(c, account, req.Header)
	if err := s.applyOpenAICodexTicketToRequest(ctx, account, extractOpenAICodexTicketModel(body), req); err != nil {
		return nil, nil, err
	}
	if account.UsesOpenAICodexProtocol() {
		compatMessagesBridge := isOpenAICompatMessagesBridgeContext(c) || isOpenAICompatMessagesBridgeBody(body)
		// 清除客户端透传的 session 头，后续用隔离后的值重新设置，防止跨用户会话碰撞。
		clientConversationID := strings.TrimSpace(req.Header.Get("conversation_id"))
		req.Header.Del("conversation_id")
		req.Header.Del("session_id")

		if compatMessagesBridge {
			req.Header.Del("OpenAI-Beta")
			req.Header.Del("originator")
		} else {
			stripOpenAILegacyResponsesBeta(req.Header)
			req.Header.Set("originator", resolveOpenAIUpstreamOriginator(c, isCodexCLI))
		}
		apiKeyID := getAPIKeyIDFromContext(c)
		if isOpenAIResponsesCompactPath(c) {
			req.Header.Set("accept", "application/json")
			if req.Header.Get("version") == "" {
				req.Header.Set("version", CodexCanonicalClientVersion())
			}
			compactSession := resolveOpenAICompactSessionID(c)
			req.Header.Set("session_id", isolateOpenAIUpstreamSessionID(apiKeyID, codexAccountIdentitySource(c, account), compactSession))
		} else {
			req.Header.Set("accept", "text/event-stream")
		}
		if promptCacheKey != "" {
			isolated := isolateOpenAIUpstreamSessionID(apiKeyID, codexAccountIdentitySource(c, account), promptCacheKey)
			req.Header.Set("session_id", isolated)
			if !compatMessagesBridge || clientConversationID != "" {
				req.Header.Set("conversation_id", isolated)
			}
		}
	} else if isOpenAIResponsesCompactPath(c) {
		// compact 上游是 unary JSON 协议：API-key 账号也显式声明 Accept，
		// 避免 OpenAI 兼容网关按 SSE 返回（#3777 期望行为 4）。
		req.Header.Set("accept", "application/json")
	}

	// Apply custom User-Agent if configured
	customUA := account.GetOpenAIUserAgent()
	if customUA != "" {
		req.Header.Set("user-agent", customUA)
	}

	// 若开启 ForceCodexCLI，则强制将上游 User-Agent 伪装为规范 Codex 身份。
	// 用于网关未透传/改写 User-Agent 时，仍能命中 Codex 侧识别逻辑。
	if s.cfg != nil && s.cfg.Gateway.ForceCodexCLI {
		req.Header.Set("user-agent", CodexCanonicalUserAgent())
	}

	// 账号 namespace 不改变客户端身份基数，但确保 scheduler failover 后不会把
	// 同一组 Codex IDs 发送给另一份 OAuth 凭据。可选指纹收敛随后仍可覆盖这些值。
	applyCodexAccountIdentityHeaders(req.Header, codexAccountIdentitySource(c, account), getAPIKeyIDFromContext(c))

	// 指纹收敛：使用 Forward() 中预计算的收敛 ID 改写出站头，与请求体使用同一份 IDs。
	applyStagedCodexFingerprintHeaders(c, account, req.Header)

	// 终态收口：强制统一 OAuth 出站身份（User-Agent / originator / version 同源自洽）。
	// 客户端自报身份不参与构造，浏览器型 UA 也因此不会再到达上游（原浏览器 UA 兜底已被吸收）。
	if account.UsesOpenAICodexProtocol() {
		enforceCodexIdentityHeadersWithUA(req.Header, s.codexIdentityOverrideUA(account))
	}

	// Ensure required headers exist
	if req.Header.Get("content-type") == "" {
		req.Header.Set("content-type", "application/json")
	}

	// 官方 OpenCode / Command Code 上游收敛为规范客户端 UA：客户端透传的编程库
	// UA 会命中其前置 Cloudflare bot 拦截（CF 1010/403），并被计入账号 403 strike。
	applyOpenCodeUpstreamUserAgent(account, targetURL, req.Header)

	// 账号级请求头覆写（仅 openai api_key 账号启用时生效；OAuth 路径 no-op）
	account.ApplyHeaderOverrides(req.Header)
	applyOpenCodeSessionHeader(c, account, targetURL, req.Header, body, openCodeSessionHintBody(promptCacheKey))
	// x-codex-beta-features：按真实 Codex 的会话级行为补注（在账号级覆写之后，
	// 保证不被覆盖丢失）。
	applyOpenAICodexBetaFeatures(c, account, req.Header)
	setOpenAICodexRoutingHintFromBody(req.Header, account, body)
	logOpenAIRoutingDiagnosticsFromBody(ctx, account, "http", req.Header, body, "not_applicable")
	if updated := s.prepareQualityHTTP(ctx, c, account, req, body); updated != nil {
		wire = updated
	}
	s.captureCacheRequestDiagnostic(c, req)

	if updated, err := applyMappedGPT55LiteBody(req, account, body); err != nil {
		return nil, nil, err
	} else if updated != nil {
		wire = updated
	}
	return req, wire, nil
}

// codexIdentityOverrideUA 返回账号级显式配置的出站 User-Agent，供强制统一身份时作为覆写来源。
// ForceCodexCLI 语义是「强制使用 Codex CLI 身份」，等价于使用网关规范身份，故返回空串；
// 该优先级与历史行为一致（ForceCodexCLI 在账号自定义 UA 之后生效）。
func (s *OpenAIGatewayService) codexIdentityOverrideUA(account *Account) string {
	if s != nil && s.cfg != nil && s.cfg.Gateway.ForceCodexCLI {
		return ""
	}
	return account.GetOpenAIUserAgent()
}
