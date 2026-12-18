package service

// 本文件承载 /v1/responses 透传转发及其流式、非流式响应与错误处理。

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
	"github.com/liulixin-lex/xy2api/internal/util/responseheaders"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
	"go.uber.org/zap"
)

const responsesSourceFactsKey = "xy_responses_source_facts"

// ResponsesSourceFactsFrom returns the last physical Responses attempt's source
// observations for terminal reporting. The projected finish reason can differ.
func ResponsesSourceFactsFrom(c *gin.Context) (apicompat.ResponsesSourceFacts, bool) {
	if c == nil {
		return apicompat.ResponsesSourceFacts{}, false
	}
	v, _ := c.Get(responsesSourceFactsKey)
	f, ok := v.(apicompat.ResponsesSourceFacts)
	return f, ok
}

const openAIResponsesClientToolMappingContextKey = "openai_responses_client_tool_mapping"

func hasOpenAIResponsesClientToolMapping(mapping apicompat.ResponsesClientToolMapping) bool {
	return len(mapping.CustomTools) > 0 || mapping.ToolSearch || len(mapping.NamespaceTools) > 0
}

func adaptOpenAIResponsesClientTools(body []byte) ([]byte, apicompat.ResponsesClientToolMapping, error) {
	if !needsOpenAIResponsesClientToolAdaptation(body) {
		return body, apicompat.ResponsesClientToolMapping{}, nil
	}

	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.UseNumber()
	var requestBody map[string]any
	if err := decoder.Decode(&requestBody); err != nil {
		return body, apicompat.ResponsesClientToolMapping{}, fmt.Errorf("decode OpenAI Responses client tools: %w", err)
	}
	var trailingValue any
	if err := decoder.Decode(&trailingValue); !errors.Is(err, io.EOF) {
		if err == nil {
			err = errors.New("multiple JSON values")
		}
		return body, apicompat.ResponsesClientToolMapping{}, fmt.Errorf("decode OpenAI Responses client tools trailing data: %w", err)
	}
	mapping, changed, err := apicompat.AdaptResponsesClientTools(requestBody)
	if err != nil || !changed {
		return body, mapping, err
	}
	rebuilt, err := marshalOpenAIUpstreamJSON(requestBody)
	if err != nil {
		return body, apicompat.ResponsesClientToolMapping{}, fmt.Errorf("encode OpenAI Responses client tools: %w", err)
	}
	return rebuilt, mapping, nil
}

func needsOpenAIResponsesClientToolAdaptation(body []byte) bool {
	needsAdaptation := false
	var visit func(gjson.Result) bool
	visit = func(value gjson.Result) bool {
		if value.IsObject() {
			switch strings.TrimSpace(value.Get("type").String()) {
			case "custom", "custom_tool_call", "custom_tool_call_output",
				"tool_search", "tool_search_call", "tool_search_output":
				needsAdaptation = true
				return false
			}
		}
		if value.IsObject() || value.IsArray() {
			value.ForEach(func(_, child gjson.Result) bool {
				return visit(child)
			})
		}
		return !needsAdaptation
	}
	visit(gjson.ParseBytes(body))
	return needsAdaptation
}

func openAIResponsesClientToolMapping(c *gin.Context) (apicompat.ResponsesClientToolMapping, bool) {
	if c == nil {
		return apicompat.ResponsesClientToolMapping{}, false
	}
	value, ok := c.Get(openAIResponsesClientToolMappingContextKey)
	mapping, typed := value.(apicompat.ResponsesClientToolMapping)
	return mapping, ok && typed && hasOpenAIResponsesClientToolMapping(mapping)
}

func setOpenAIResponsesClientToolMapping(c *gin.Context, mapping apicompat.ResponsesClientToolMapping) {
	if c == nil {
		return
	}
	if !hasOpenAIResponsesClientToolMapping(mapping) {
		clearOpenAIResponsesClientToolMapping(c)
		return
	}
	c.Set(openAIResponsesClientToolMappingContextKey, mapping)
}

// clearOpenAIResponsesClientToolMapping removes mapping state from the prior
// forwarding attempt. Forward retries accounts on the same Gin context.
func clearOpenAIResponsesClientToolMapping(c *gin.Context) {
	if c == nil {
		return
	}
	if _, exists := c.Get(openAIResponsesClientToolMappingContextKey); exists {
		c.Set(openAIResponsesClientToolMappingContextKey, apicompat.ResponsesClientToolMapping{})
	}
}

func restoreOpenAIResponsesClientToolPayload(c *gin.Context, payload []byte) ([]byte, error) {
	mapping, ok := openAIResponsesClientToolMapping(c)
	if !ok || !bytes.Contains(payload, []byte(`"function_call"`)) || !json.Valid(payload) {
		return payload, nil
	}
	restored, _, err := apicompat.RestoreResponsesClientToolPayload(payload, mapping)
	return restored, err
}

func (s *OpenAIGatewayService) forwardOpenAIPassthrough(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	body []byte,
	canonicalImageIntentBody []byte,
	reqModel string,
	attemptImageIntentInvalidated bool,
	budgetReasoningEffort *string,
	reqStream bool,
	startTime time.Time,
) (schedResult *OpenAIForwardResult, schedErr error) {
	shadow := resilience.OpaqueClassifierTurnFrom(ctx)
	fcoCompat := armOpenAIFCOCompat(ctx, c, account, body, true, 0)
	defer func() { fcoCompat.completed(ctx, schedResult, schedErr) }()
	var schedCapture *schedAttemptCapture
	defer func() {
		rethrowSchedAttemptPanic(schedCapture, recover())
		schedCapture.finish(schedResult, schedErr)
	}()
	requestedModel := reqModel
	upstreamPassthroughModel := ""
	if isOpenAIResponsesCompactPath(c) {
		compactMappedModel := s.resolveOpenAICompactFallbackModel(account, reqModel)
		if compactMappedModel != "" && compactMappedModel != reqModel {
			nextBody, setErr := sjson.SetBytes(body, "model", compactMappedModel)
			if setErr != nil {
				return nil, fmt.Errorf("set compact passthrough model: %w", setErr)
			}
			body = nextBody
			upstreamPassthroughModel = compactMappedModel
			attemptImageIntentInvalidated = true
		}
	}

	if account != nil && account.UsesOpenAICodexProtocol() {
		if rejectReason := detectOpenAIPassthroughInstructionsRejectReason(reqModel, body); rejectReason != "" {
			rejectMsg := "OpenAI codex passthrough requires a non-empty instructions field"
			MarkOpsClientBusinessLimited(c, OpsClientBusinessLimitedReasonLocalPolicyDenied)
			logOpenAIPassthroughInstructionsRejected(ctx, c, account, reqModel, rejectReason, body)
			c.JSON(http.StatusForbidden, gin.H{
				"error": gin.H{
					"type":    "forbidden_error",
					"message": rejectMsg,
				},
			})
			return nil, fmt.Errorf("openai passthrough rejected before upstream: %s", rejectReason)
		}
		if isOpenAICodexModel(reqModel) && !gjson.GetBytes(body, "instructions").Exists() {
			nextBody, setErr := sjson.SetBytes(body, "instructions", defaultCodexSynthInstructions(reqModel))
			if setErr != nil {
				return nil, fmt.Errorf("set passthrough codex instructions: %w", setErr)
			}
			body = nextBody
		}

		normalizedBody, normalized, err := normalizeOpenAIPassthroughOAuthBody(body, isOpenAIResponsesCompactPath(c))
		if err != nil {
			return nil, err
		}
		if normalized {
			body = normalizedBody
		}
		reqStream = gjson.GetBytes(body, "stream").Bool()

		accountScopedBody, accountScoped, scopeErr := applyCodexAccountIdentityClientMetadataRaw(body, codexAccountIdentitySource(c, account), getAPIKeyIDFromContext(c))
		if scopeErr != nil {
			return nil, scopeErr
		}
		if accountScoped {
			body = accountScopedBody
		}

		stageCodexFingerprintIDs(c, nil)
		// 指纹收敛：与非透传路径同门控（仅 OAuth、legacy compact 形态跳过）。
		// 一次性解析收敛 ID：请求体 client_metadata 在此改写（raw 字节外科
		// 手术，透传热路径禁全量 Unmarshal），出站头改写由请求构造器读取
		// context 中的同一份 IDs 完成（turn_id 等随机字段两侧必须一致）。
		if !isOpenAIResponsesCompactPath(c) {
			var clientHeaders http.Header
			if c != nil && c.Request != nil {
				clientHeaders = c.Request.Header
			}
			fpIDs := resolveCodexFingerprintIDsFromRequest(account, clientHeaders)
			if fpIDs != nil {
				fpBody, fpChanged, fpErr := applyCodexFingerprintClientMetadataRaw(body, fpIDs)
				if fpErr != nil {
					return nil, fpErr
				}
				if fpChanged {
					body = fpBody
				}
			}
			stageCodexFingerprintIDs(c, fpIDs)
		}
	}
	if account != nil && account.IsOpenAI() {
		responsesLite := isOpenAIResponsesLiteHeader(c.GetHeader(responsesLiteHeader)) || isOpenAIResponsesLiteWebSocketPayload(body)
		normalizedBody, normalized, normalizeErr := normalizeOpenAIResponsesCompatibilityBodyWithOptions(body, account, openAIResponsesCompatibilityOptions{
			ResponsesLite: responsesLite,
			Compact:       isOpenAIResponsesCompactPath(c),
		})
		if normalizeErr != nil {
			return nil, fmt.Errorf("normalize passthrough Responses compatibility: %w", normalizeErr)
		}
		if normalized {
			body = normalizedBody
		}
		if account.IsOpenAIOAuthLike() {
			aliasedBody, reverse, aliased, aliasErr := aliasOpenAIOAuthReservedToolNamesBody(body)
			if aliasErr != nil {
				return nil, aliasErr
			}
			mergeCodexToolNameReverse(c, reverse)
			if aliased {
				body = aliasedBody
			}
		}
	}

	if account != nil && account.Platform == PlatformOpenAI && account.Type == AccountTypeAPIKey &&
		!isOpenAIResponsesCompactPath(c) && needsOpenAIResponsesClientToolAdaptation(body) {
		adaptedBody, mapping, adaptErr := adaptOpenAIResponsesClientTools(body)
		if adaptErr != nil {
			return nil, adaptErr
		}
		body = adaptedBody
		setOpenAIResponsesClientToolMapping(c, mapping)
	}

	sanitizedBody, sanitized, err := sanitizeEmptyBase64InputImagesInOpenAIBody(body)
	if err != nil {
		return nil, err
	}
	if sanitized {
		body = sanitizedBody
	}

	// Apply OpenAI fast policy to the passthrough body (filter/block by service_tier).
	// 统一使用 upstream 视角的 model：透传路径下 body 已经过 compact 映射 +
	// OAuth normalize，body 中的 model 字段即上游真正会看到的 slug。
	// 这样可以与 chat-completions / messages / native /responses 入口的
	// upstreamModel 保持一致，避免 whitelist 命中差异。当 body 中没有
	// model 字段时退回 reqModel。
	policyModel := strings.TrimSpace(gjson.GetBytes(body, "model").String())
	if policyModel == "" {
		policyModel = reqModel
	}
	updatedBody, policyErr := s.applyOpenAIFastPolicyToBody(ctx, account, policyModel, body)
	if policyErr != nil {
		var blocked *OpenAIFastBlockedError
		if errors.As(policyErr, &blocked) {
			writeOpenAIFastPolicyBlockedResponse(c, blocked)
		}
		return nil, policyErr
	}
	body = updatedBody

	apiKey := getAPIKeyFromContext(c)
	// 同一 attempt 的最终 model/body 只判定一次，权限检查与后续图片状态设置共用该结果。
	imageIntent := resolveOpenAIPassthroughImageIntent(
		c,
		reqModel,
		canonicalImageIntentBody,
		policyModel,
		body,
		attemptImageIntentInvalidated,
		IsImageGenerationIntent,
	)
	if gate := ImageGenerationGate(ctx, apiKey); imageIntent && gate != GroupGateAllowed {
		writeImageGenerationGateError(c, gate)
		return nil, errors.New("image generation disabled for group")
	}
	imageBillingModel := ""
	imageSizeTier := ""
	imageInputSize := ""
	if imageIntent {
		var imageCfgErr error
		imageCfg, imageCfgErr := resolveOpenAIResponsesImageBillingConfigDetailedFromBody(body, reqModel)
		if imageCfgErr != nil {
			setOpsUpstreamError(c, http.StatusBadRequest, imageCfgErr.Error(), "")
			c.JSON(http.StatusBadRequest, gin.H{
				"error": gin.H{
					"type":    "invalid_request_error",
					"message": imageCfgErr.Error(),
					"param":   "size",
				},
			})
			return nil, imageCfgErr
		}
		imageBillingModel = imageCfg.Model
		imageSizeTier = imageCfg.SizeTier
		imageInputSize = imageCfg.InputSize
	}

	logger.LegacyPrintf("service.openai_gateway",
		"[OpenAI 自动透传] 命中自动透传分支: account=%d name=%s type=%s model=%s stream=%v",
		account.ID,
		account.Name,
		account.Type,
		reqModel,
		reqStream,
	)
	if reqStream && c != nil && c.Request != nil {
		if timeoutHeaders := collectOpenAIPassthroughTimeoutHeaders(c.Request.Header); len(timeoutHeaders) > 0 {
			streamWarnLogger := logger.FromContext(ctx).With(
				zap.String("component", "service.openai_gateway"),
				zap.Int64("account_id", account.ID),
				zap.Strings("timeout_headers", timeoutHeaders),
			)
			if s.isOpenAIPassthroughTimeoutHeadersAllowed() {
				streamWarnLogger.Warn("OpenAI passthrough 透传请求包含超时相关请求头，且当前配置为放行，可能导致上游提前断流")
			} else {
				streamWarnLogger.Warn("OpenAI passthrough 检测到超时相关请求头，将按配置过滤以降低断流风险")
			}
		}
	}

	// Get access token
	token, _, err := s.GetAccessToken(ctx, account)
	if err != nil {
		return nil, err
	}
	credentialVersion := s.UpstreamCredentialVersion(account, token)
	body, negativeHits := s.stripHTTPEncryptedContentForAttempt(c, account, body, credentialVersion)
	noteOpaquePre(ctx, opaquestate.PreNegativeHit, negativeHits)

	proxyURL := ""
	if account.ProxyID != nil && account.Proxy != nil {
		proxyURL = account.Proxy.URL()
	}

	if c != nil {
		c.Set("openai_passthrough", true)
	}

	// xy2api resilience: web_search history on API-key relays.
	webSearchReplay, webSearchBody := armOpenAIWebSearchReplay(c, account, body, true)
	body = webSearchBody
	agentTaskRecoveryTried := false
	compactModelFallbackRetried := false
	var rejectedFieldRetryEvent *OpsUpstreamErrorEvent
	var rejectedFieldRetrySequence uint64
	rejectedFieldRetryState := openAIResponsesRejectedFieldRetryStateForRequest(c, body)
	var resp *http.Response
	var usage *OpenAIUsage
	var firstTokenMs *int
	responseID := ""
	imageCount := 0
	var imageOutputSizes []string
	// Timeout preference retains legacy suffix/thinking fallbacks; usage records
	// only the actual field read after each final request build.
	var reasoningEffort *string
	reasoningEffortValue := ""
	if budgetReasoningEffort != nil {
		reasoningEffortValue = *budgetReasoningEffort
	}
	hasExplicitReasoningEffort := extractOpenAIReasoningEffortFromBody(body) != nil
	// xy2api resilience (W1.2): with stream.strict_terminal the first-output
	// deadline of a streaming passthrough also bounds the header wait.

	// partialErr ends a stream that broke after output: its usage so far is
	// returned with the error (review DELTA-P2-5).
	var partialErr error
	var responseFacts OpenAIForwardResult
	upstreamAccepted := false
	requestRepair := armOpenAIRequestRepair(c, account, rejectedFieldRetryState)
	requestRepair.passthrough = true
	requestRepair.credentialVersion, requestRepair.credentialRepo = credentialVersion, s.accountRepo
	requestRepair.m3 = s.armOpenAIM3(c, account, body, credentialVersion)
	replayAttempt := false
	for {
		if replayAttempt {
			if err := ctx.Err(); err != nil {
				if errors.Is(err, context.DeadlineExceeded) {
					return nil, schedHTTPPreDispatchFailure(ctx)
				}
				return nil, err
			}
			if err := c.Request.Context().Err(); err != nil {
				if errors.Is(err, context.DeadlineExceeded) {
					return nil, schedHTTPPreDispatchFailure(ctx)
				}
				return nil, err
			}
			if openAIStreamClientOutputStarted(c, false) {
				return nil, errors.New("request replay after client output")
			}
			ResumeCommittedPreOutputKeepalive(c, time.Duration(resilience.Current().Keepalive.IntervalSeconds)*time.Second)
		}
		derivedBody, deriveErr := requestRepair.m3.derive(ctx, body)
		if deriveErr != nil {
			return nil, deriveErr
		}
		body = derivedBody
		requestRepair.setBody(body)

		actualModel := strings.TrimSpace(gjson.GetBytes(body, "model").String())
		if actualModel == "" {
			actualModel = reqModel
		}
		if account.Type == AccountTypeAPIKey && GetOpenAIClientTransport(c) != OpenAIClientTransportWS {
			policyBody, _, policyErr := applyFinalReasoningEffortForAccount(ctx, c, account, body, actualModel, "responses")
			if policyErr != nil {
				return nil, writeFinalReasoningPolicyError(c, "responses", policyErr)
			}
			if !replayAttempt && hasExplicitReasoningEffort {
				if effort := extractOpenAIReasoningEffortFromBody(policyBody); effort != nil {
					reasoningEffortValue = *effort
				}
			}
			body = policyBody
		}
		SetOpsUpstreamModel(c, actualModel)
		c.Set(responsesSourceFactsKey, apicompat.ResponsesSourceFacts{})
		attemptStart := resetOpenAIRepairAttempt(ctx, account, actualModel, reqStream, body, replayAttempt)
		replayAttempt = true
		firstOutputTimeout := time.Duration(0)
		var firstOutputPlan resilience.TimeoutPlan
		if reqStream && account.Platform == PlatformOpenAI && resilience.Current().StrictTerminalOn() {
			firstOutputTimeout, firstOutputPlan = s.openAIFirstOutputPlanFor(ctx, account.ID, reqModel, reasoningEffortValue, attemptStart)
		}
		upstreamCtx, releaseUpstreamCtx := detachUpstreamContext(ctx)
		var headerGuard *openAIFirstOutputHeaderGuard
		if firstOutputTimeout > 0 {
			upstreamCtx, headerGuard = newOpenAIFirstOutputHeaderGuard(upstreamCtx, releaseUpstreamCtx, attemptStart.Add(firstOutputTimeout), firstOutputPlan)
		}
		upstreamReq, buildErr := s.buildUpstreamRequestOpenAIPassthrough(fcoCompat.buildContext(upstreamCtx), c, account, body, token)
		if headerGuard == nil {
			releaseUpstreamCtx()
		}
		if buildErr != nil {
			if headerGuard != nil {
				headerGuard.close()
			}
			return nil, buildErr
		}

		body, err = fcoCompat.prepare(upstreamReq, body)
		if err != nil {
			if headerGuard != nil {
				headerGuard.close()
			}
			return nil, err
		}
		if fcoCompat != nil && fcoCompat.rewritten {
			requestRepair.setBody(body)
		}
		reasoningEffort = extractOpenAIReasoningEffortFromRequest(upstreamReq)

		if err := s.prepareBackgroundSend(c, account, upstreamReq); err != nil {
			if headerGuard != nil {
				headerGuard.close()
			}
			WriteBackgroundError(c, err)
			return nil, err
		}
		upstreamStart := time.Now()
		if err := prepareOpenAIParentDispatch(ctx, c, account, upstreamReq, true); err != nil {
			if headerGuard != nil {
				headerGuard.close()
			}
			return nil, err
		}
		resp, err = s.sendSchedHTTP(ctx, account, upstreamReq, proxyURL, body, reqStream, &schedCapture)
		fcoCompat.dispatched(ctx, account, resp)
		noteOpenAIRequestRepairResent(ctx, c, account)
		if rejectedFieldRetryEvent != nil {
			if boundary, sent := resilience.StateFrom(ctx).OpsUpstreamSendBoundary(account.ID); sent && rejectedFieldRetrySequence > 0 && boundary >= rejectedFieldRetrySequence {
				rejectedFieldRetryEvent.Resent = true
			}
			rejectedFieldRetryEvent = nil
		}
		SetOpsLatencyMs(c, OpsUpstreamLatencyMsKey, time.Since(upstreamStart).Milliseconds())
		var preDispatchErr *UpstreamFailoverError
		if headerGuard != nil && headerGuard.stopHeaderWait() &&
			(!errors.As(err, &preDispatchErr) || !preDispatchErr.PreDispatchSelectionInvalidated) {
			if resp != nil && resp.Body != nil {
				_ = resp.Body.Close()
			}
			headerGuard.close()
			return nil, s.newOpenAIFirstOutputTimeoutError(context.WithValue(ctx, firedOpenAITimeoutKey{}, headerGuard.outcome), c, account, opsUpstreamProxyID(account), opsUpstreamProxyName(account),
				attemptStart, reqModel, reasoningEffortValue, firstOutputTimeout, "response_headers", nil, headerGuard.plan)
		}
		if err != nil && headerGuard != nil {
			headerGuard.close()
		}
		if err == nil && headerGuard != nil {
			resp.Body = &openAIRequestContextReadCloser{ReadCloser: resp.Body, cleanup: headerGuard.close}
		}
		if err != nil {
			// Transport-level failure (proxy/DNS/TCP/TLS — no HTTP response). Convert to
			// a failover so the handler switches to a healthy account.
			return nil, s.handleOpenAIUpstreamTransportError(ctx, c, account, err, true)
		}
		if resp.StatusCode >= 400 {
			// Peek only to identify an invalid task. Restore the body so the existing
			// passthrough error handling sees the same response after recovery fails.
			probeBody := s.readUpstreamErrorBody(resp)
			observeOpenAIFCOHTTPError(ctx, c, body, probeBody, resp.StatusCode, fcoCompat.rules(ctx))
			schedCapture.finishHTTP(resp, probeBody)
			_ = resp.Body.Close()
			resp.Body = io.NopCloser(bytes.NewReader(probeBody))
			if openAIStreamClientOutputStarted(c, false) {
				message := sanitizeUpstreamErrorMessage(extractUpstreamErrorMessage(probeBody))
				if message == "" {
					message = http.StatusText(resp.StatusCode)
				}
				WriteTargetProtocolError(c, PreOutputProtocolResponses, resp.StatusCode, "upstream_error", openAIStreamErrorField(probeBody, "code").String(), openAIStreamErrorField(probeBody, "param").String(), message)
				return nil, fmt.Errorf("upstream HTTP %d after client output", resp.StatusCode)
			}
			if next, unsupported := fcoCompat.afterHTTP(ctx, c, account, body, probeBody, resp); unsupported {
				return nil, writeOpenAIFCOUnsupported(c)
			} else if next != nil {
				body = next
				requestRepair.setBody(body)
				continue
			}
			repairErr := s.newHTTPEncryptedContentRepairSignal(ctx, c, account, body, probeBody, extractUpstreamErrorMessage(probeBody), resp.StatusCode, false)
			observeOpenAIHTTPRejection(shadow, account, resp, upstreamReq, probeBody, repairErr != nil)
			if repairErr != nil {
				if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, repairErr); ok {
					body = next
					continue
				}
				return nil, repairErr
			}
			if failure := s.learnOpenAIStreamOnlyHTTPFailure(ctx, c, account, upstreamReq, resp, probeBody, resilience.CapabilityProtocolResponses); failure != nil {
				return nil, failure
			}
			if retryBody, reason, changed, retryErr := normalizeOpenAIResponsesRejectedFieldRetryBody(resp.StatusCode, body, probeBody); retryErr != nil {
				return nil, fmt.Errorf("normalize passthrough rejected Responses field retry body: %w", retryErr)
			} else if changed && resilience.StateFrom(ctx).LocalDispatchBudgetAvailable() && rejectedFieldRetryState.Allow(retryBody) {
				rejectedFieldRetryEvent = recordOpenAIResponsesRejectedFieldRetry(c, account, resp, probeBody)
				if rejectedFieldRetryEvent != nil {
					rejectedFieldRetryEvent.Passthrough = true
				}
				rejectedFieldRetrySequence = resilience.StateFrom(ctx).OpsUpstreamEventSequence()
				recordOpenAIRejectedOutputLimitOmission(ctx, body, retryBody)
				body = retryBody
				logger.LegacyPrintf("service.openai_gateway", "[OpenAI] Retrying passthrough request after %s (account: %s)", reason, account.Name)
				continue
			}
			if !agentTaskRecoveryTried && s.isAgentIdentityAccount(ctx, account) && isAgentIdentityTaskInvalidHTTPResponse(resp.StatusCode, probeBody) {
				agentTaskRecoveryTried = true
				expectedTaskID := account.GetCredential("task_id")
				if recoveryErr := s.recoverAgentIdentityTask(ctx, account, expectedTaskID); recoveryErr != nil {
					return nil, fmt.Errorf("agent identity task recovery failed: %w", recoveryErr)
				}
				continue
			}
			upstreamMsg := sanitizeUpstreamErrorMessage(strings.TrimSpace(extractUpstreamErrorMessage(probeBody)))
			if retryBody, fallbackModel, retry := s.prepareOpenAICompactFallbackRetry(
				c, account, requestedModel, body, resp.StatusCode, upstreamMsg, probeBody, compactModelFallbackRetried,
			); retry {
				s.appendOpenAICompactFallbackRetryOps(c, account, resp, probeBody, upstreamMsg, true)
				fromModel := strings.TrimSpace(gjson.GetBytes(body, "model").String())
				body = retryBody
				upstreamPassthroughModel = fallbackModel
				compactModelFallbackRetried = true
				SetOpsUpstreamModel(c, fallbackModel)
				logger.LegacyPrintf(
					"service.openai_gateway",
					"[OpenAI passthrough] Retrying explicit compact request once with fallback model (account: %s, from: %s, to: %s, upstream_code: %s)",
					account.Name, fromModel, fallbackModel, logredact.OpaqueCode(extractUpstreamErrorCode(probeBody), opaquestate.DigesterFromContext(ctx)),
				)
				continue
			}

			if next, replayErr := s.openAIWebSearchReplayAfterHTTPError(ctx, c, account, webSearchReplay, body, resp, probeBody, upstreamMsg); replayErr != nil {
				return nil, replayErr
			} else if next != nil {
				body = next
				continue
			}

			if repairErr := requestRepair.m3.afterLocalRepairs(ctx, body, probeBody, upstreamMsg, resp.StatusCode, 0); repairErr != nil {
				if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, repairErr); ok {
					body = next
					continue
				}
				return nil, repairErr
			}

			// 透传模式默认保持原样代理；容量错误以及 API-key 上游的瞬时
			// 5xx 应先触发多账号 failover，且此时尚未写入下游响应。
			// probeBody 已在上方任务探测时读取过一次，直接复用避免重复读取。
			if ctx = markOpenAIPersistentEffortRefusal(ctx, account, body, resp.StatusCode, probeBody); openAIPersistentEffortRefused(ctx) {
				if failure := s.failoverOpenAIPersistentEffortRefusal(ctx, c, account, resp, body, probeBody, actualModel); failure != nil {
					return nil, failure
				}
				return nil, s.handleErrorResponsePassthrough(ctx, resp, c, account, body, probeBody)
			}
			if failure := s.failoverOpenAIModelAvailability(ctx, c, account, resp, probeBody, actualModel, true); failure != nil {
				return nil, failure
			}
			if shouldFailoverOpenAIPassthroughResponse(account, resp.StatusCode, probeBody) {
				return nil, s.handleFailoverErrorResponsePassthrough(ctx, resp, c, account, body, probeBody)
			}
			if pendingOpenAISiteRefusal(ctx) != nil {
				if failure := s.failoverOpenAIUnexplainedRejection(ctx, c, account, resp, probeBody, actualModel); failure != nil {
					return nil, failure
				}
			}
			return nil, s.handleErrorResponsePassthrough(ctx, resp, c, account, body, probeBody)
		}
		if bytes.Contains(body, []byte("function_call_output")) {
			observeOpenAIFCOSuccess(ctx, body, fcoCompat.rules(ctx))
		}

		if mapping, ok := openAIResponsesClientToolMapping(c); ok && isEventStreamResponse(resp.Header) {
			maxLineSize := defaultMaxLineSize
			if s.cfg != nil && s.cfg.Gateway.MaxLineSize > 0 {
				maxLineSize = s.cfg.Gateway.MaxLineSize
			}
			resp.Body = newGrokResponsesClientToolStreamBody(resp.Body, mapping, maxLineSize)
		}

		// x-codex-turn-state 溯源：下游回传由 writeOpenAIPassthroughResponseHeaders
		// 在各 handler 的写头点强制放行，铸造账号在此统一记录，供出站守卫剥离
		// failover 换号后的跨账号回带（openai_codex_turn_state.go）。
		// xy2api resilience (PM instruction 8): once an earlier attempt's
		// heartbeat committed the response, this attempt's turn-state cannot
		// reach the client, which keeps the earlier blob; so does the record.
		if extractOpenAICodexTurnState(resp.Header) != "" && !c.Writer.Written() {
			s.noteOpenAICodexTurnStateProvenance(c, account)
		}

		if reqStream {
			result, handleErr := s.handleStreamingResponsePassthroughWithReasoning(ctx, resp, c, account, attemptStart, reqModel, upstreamPassthroughModel, reasoningEffortValue)
			if result != nil {
				responseFacts.ResponseFactsKnown = result.ResponseFactsKnown
				responseFacts.UsagePresent = result.UsagePresent
				responseFacts.UsageSource = result.UsageSource
				responseFacts.TerminalSeen = result.TerminalSeen
				responseFacts.TerminalValid = result.TerminalValid
				responseFacts.ResponseBodyKind = result.ResponseBodyKind
			}
			if handleErr != nil {
				schedCapture.finish(nil, handleErr)
			}
			if handleErr != nil {
				if next, replayErr := s.openAIWebSearchReplayAfterSignal(ctx, c, account, webSearchReplay, body, resp, handleErr); replayErr != nil {
					return nil, replayErr
				} else if next != nil {
					body = next
					continue
				}
				if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, handleErr); ok {
					body = next
					continue
				}
				if next, interceptedErr, retry := s.interceptOpenAIM3Failover(ctx, c, account, resp, webSearchReplay, handleErr); retry {
					body = next
					continue
				} else {
					handleErr = interceptedErr
				}
				if retryBody, fallbackModel, retry := s.applyOpenAIPassthroughCompactFallbackFromSignal(
					c, account, requestedModel, body, handleErr, compactModelFallbackRetried, resp,
				); retry {
					body = retryBody
					upstreamPassthroughModel = fallbackModel
					compactModelFallbackRetried = true
					continue
				}
				if signal, ok := asOpenAICompactFallbackSignal(handleErr); ok {
					_ = resp.Body.Close()
					compactResp, compactBody := openAICompactFallbackErrorResponse(resp, signal)
					if repairErr := openAIM3AfterLocalRepairExhausted(ctx, c, compactBody, signal.message, http.StatusBadRequest, signal.wrappedStatus); repairErr != nil {
						if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, repairErr); ok {
							body = next
							continue
						}
						return nil, repairErr
					}
					if shouldFailoverOpenAIPassthroughResponse(account, compactResp.StatusCode, compactBody) {
						return nil, s.handleFailoverErrorResponsePassthrough(ctx, compactResp, c, account, body, compactBody)
					}
					return nil, s.handleErrorResponsePassthrough(ctx, compactResp, c, account, body, compactBody)
				}
				_ = resp.Body.Close()
				// xy2api resilience (review DELTA-P2-5): after output the stream
				// cannot be switched; return the usage read so far with the
				// error so the handler bills it once (#5148). Failovers and a
				// client that left before output keep a nil result.
				var failoverErr *UpstreamFailoverError
				if result != nil && result.clientSawOutput && !errors.As(handleErr, &failoverErr) {
					usage, firstTokenMs = result.usage, result.firstTokenMs
					responseID = strings.TrimSpace(result.responseID)
					imageCount, imageOutputSizes = result.imageCount, result.imageOutputSizes
					upstreamAccepted = result.upstreamAccepted
					partialErr = handleErr
					break
				}
				return nil, handleErr
			}
			upstreamAccepted = result.upstreamAccepted
			usage = result.usage
			firstTokenMs = result.firstTokenMs
			responseID = strings.TrimSpace(result.responseID)
			imageCount = result.imageCount
			imageOutputSizes = result.imageOutputSizes
		} else {
			result, handleErr := s.handleNonStreamingResponsePassthrough(ctx, resp, c, account, reqModel, upstreamPassthroughModel)
			if result != nil {
				responseFacts.ResponseFactsKnown = result.ResponseFactsKnown
				responseFacts.UsagePresent = result.UsagePresent
				responseFacts.UsageSource = result.UsageSource
				responseFacts.TerminalSeen = result.TerminalSeen
				responseFacts.TerminalValid = result.TerminalValid
				responseFacts.ResponseBodyKind = result.ResponseBodyKind
			}
			if handleErr != nil {
				schedCapture.finish(nil, handleErr)
			}
			if handleErr != nil {
				if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, handleErr); ok {
					body = next
					continue
				}
				if next, interceptedErr, retry := s.interceptOpenAIM3Failover(ctx, c, account, resp, webSearchReplay, handleErr); retry {
					body = next
					continue
				} else {
					handleErr = interceptedErr
				}
				if retryBody, fallbackModel, retry := s.applyOpenAIPassthroughCompactFallbackFromSignal(
					c, account, requestedModel, body, handleErr, compactModelFallbackRetried, resp,
				); retry {
					body = retryBody
					upstreamPassthroughModel = fallbackModel
					compactModelFallbackRetried = true
					continue
				}
				if signal, ok := asOpenAICompactFallbackSignal(handleErr); ok {
					_ = resp.Body.Close()
					compactResp, compactBody := openAICompactFallbackErrorResponse(resp, signal)
					if repairErr := openAIM3AfterLocalRepairExhausted(ctx, c, compactBody, signal.message, http.StatusBadRequest, signal.wrappedStatus); repairErr != nil {
						if next, _, ok := s.openAIRequestRepairAfterSignal(ctx, c, account, resp, repairErr); ok {
							body = next
							continue
						}
						return nil, repairErr
					}
					if shouldFailoverOpenAIPassthroughResponse(account, compactResp.StatusCode, compactBody) {
						return nil, s.handleFailoverErrorResponsePassthrough(ctx, compactResp, c, account, body, compactBody)
					}
					return nil, s.handleErrorResponsePassthrough(ctx, compactResp, c, account, body, compactBody)
				}
				_ = resp.Body.Close()
				var failoverErr *UpstreamFailoverError
				if result == nil || errors.As(handleErr, &failoverErr) {
					return nil, handleErr
				}
				partialErr = handleErr
			}
			upstreamAccepted = result.upstreamAccepted
			usage = result.usage
			responseID = strings.TrimSpace(result.responseID)
			imageCount = result.imageCount
			imageOutputSizes = result.imageOutputSizes
		}
		break
	}
	defer func() { _ = resp.Body.Close() }()
	if partialErr == nil && upstreamAccepted {
		requestRepair.m3.succeeded(ctx)
	}
	if partialErr == nil {
		webSearchReplay.succeeded()
	}
	serviceTier := extractOpenAIServiceTierFromBody(body)
	if partialErr == nil && (responseFacts.ResponseBodyKind != "sse" || responseFacts.TerminalValid) {
		if backgroundCanBindParent(c) {
			s.bindHTTPResponseAccount(ctx, c, account, responseID)
		}
	}

	// 排除 spark 影子:其 codex_* 仅由 QueryUsage(/wham/usage bengalfox)更新(外审第7轮 P1)。
	if partialErr == nil && !account.IsShadow() {
		if snapshot := ParseCodexRateLimitHeaders(resp.Header); snapshot != nil {
			s.updateCodexUsageSnapshot(ctx, account.ID, snapshot)
		}
	} else if partialErr == nil && account.ParentAccountID != nil {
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
		Model:                         reqModel,
		UpstreamModel:                 upstreamPassthroughModel,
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
	forwardResult.ResponseFactsKnown = responseFacts.ResponseFactsKnown
	forwardResult.UsagePresent = responseFacts.UsagePresent
	forwardResult.UsageSource = responseFacts.UsageSource
	forwardResult.TerminalSeen = responseFacts.TerminalSeen
	forwardResult.TerminalValid = responseFacts.TerminalValid
	forwardResult.ResponseBodyKind = responseFacts.ResponseBodyKind
	forwardResult.UpstreamRecoveryHint = resilience.StateFrom(ctx).UpstreamRecoveryHint()

	return forwardResult, partialErr
}

func logOpenAIPassthroughInstructionsRejected(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	reqModel string,
	rejectReason string,
	body []byte,
) {
	if ctx == nil {
		ctx = context.Background()
	}
	accountID := int64(0)
	accountName := ""
	accountType := ""
	if account != nil {
		accountID = account.ID
		accountName = strings.TrimSpace(account.Name)
		accountType = strings.TrimSpace(string(account.Type))
	}
	fields := []zap.Field{
		zap.String("component", "service.openai_gateway"),
		zap.Int64("account_id", accountID),
		zap.String("account_name", accountName),
		zap.String("account_type", accountType),
		zap.String("request_model", strings.TrimSpace(reqModel)),
		zap.String("reject_reason", strings.TrimSpace(rejectReason)),
	}
	fields = appendCodexCLIOnlyRejectedRequestFields(fields, c, body)
	logger.FromContext(ctx).With(fields...).Warn("OpenAI passthrough 本地拦截：Codex 请求缺少有效 instructions")
}

func (s *OpenAIGatewayService) buildUpstreamRequestOpenAIPassthrough(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	body []byte,
	token string,
) (*http.Request, error) {
	targetURL := openaiPlatformAPIURL
	switch account.Type {
	case AccountTypeOAuth:
		targetURL = chatgptCodexURL
	case AccountTypeSetupToken:
		if account.IsOpenAIOAuthLike() {
			targetURL = chatgptCodexURL
		}
	case AccountTypeAPIKey:
		baseURL := account.GetOpenAIBaseURL()
		if account.UsesNativeCNResponses() && account.IsAdaptiveAPIProtocol() {
			baseURL = account.GetCNProtocolBaseURL(APIProtocolResponses)
		}
		if baseURL != "" {
			validatedURL, err := s.validateUpstreamBaseURL(baseURL)
			if err != nil {
				return nil, err
			}
			targetURL = buildOpenAIResponsesURLForPlatform(account.Platform, validatedURL)
		}
	}
	targetURL = appendOpenAIResponsesRequestPathSuffix(targetURL, openAIResponsesRequestPathSuffix(c))

	// DeepSeek / Kimi 原生 Responses 端点为无状态实现（见 normalizeDeepSeekResponsesRequestBody）。
	body = normalizeDeepSeekResponsesRequestBody(account, body)
	if err := validateOpenAIHTTPParentRoute(ctx, c, account, body, gjson.GetBytes(body, "model").String()); err != nil {
		return nil, err
	}

	req, err := newGroupPromptUnregisteredRequest(ctx, http.MethodPost, targetURL, body, GroupPromptResponses)
	if err != nil {
		return nil, err
	}
	req = req.WithContext(WithHTTPUpstreamProfile(req.Context(), HTTPUpstreamProfileOpenAI))

	// 透传客户端请求头（安全白名单）。
	allowTimeoutHeaders := s.isOpenAIPassthroughTimeoutHeadersAllowed()
	if c != nil && c.Request != nil {
		for key, values := range c.Request.Header {
			lower := strings.ToLower(strings.TrimSpace(key))
			if !isOpenAIPassthroughAllowedRequestHeader(lower, allowTimeoutHeaders) {
				continue
			}
			for _, v := range values {
				req.Header.Add(key, v)
			}
		}
	}

	// 客户端回带的 x-codex-turn-state 若已知由其他账号铸造（failover 换号），
	// 剥离后再出站（openai_codex_turn_state.go）。
	s.guardOpenAICodexTurnStateEcho(c, account, req.Header)
	if err := s.applyOpenAICodexTicketToRequest(ctx, account, extractOpenAICodexTicketModel(body), req); err != nil {
		return nil, err
	}

	// 覆盖入站鉴权残留，并注入上游认证
	req.Header.Del("authorization")
	req.Header.Del("x-api-key")
	req.Header.Del("x-goog-api-key")
	authHeaders, err := s.buildOpenAIAuthenticationHeaders(ctx, account, token)
	if err != nil {
		return nil, fmt.Errorf("build openai authentication headers: %w", err)
	}
	for key, values := range authHeaders {
		for _, value := range values {
			req.Header.Add(key, value)
		}
	}

	// OAuth 透传到 ChatGPT internal API 时补齐必要头。
	if account.UsesOpenAICodexProtocol() {
		// Current Codex OAuth HTTP no longer negotiates the legacy Responses
		// experiment. Passthrough may receive it from an older client, so remove
		// only that token while preserving any independent beta negotiation.
		stripOpenAILegacyResponsesBeta(req.Header)
		promptCacheKey := strings.TrimSpace(gjson.GetBytes(body, "prompt_cache_key").String())
		req.Host = "chatgpt.com"
		if err := resolveAndSetOpenAIChatGPTAccountHeaders(ctx, s.accountRepo, req.Header, account); err != nil {
			return nil, fmt.Errorf("resolve chatgpt account headers: %w", err)
		}
		apiKeyID := getAPIKeyIDFromContext(c)
		// 先保存客户端原始值，再做 compact 补充，避免后续统一隔离时读到已处理的值。
		clientSessionID := strings.TrimSpace(req.Header.Get("session_id"))
		clientConversationID := strings.TrimSpace(req.Header.Get("conversation_id"))
		if isOpenAIResponsesCompactPath(c) {
			req.Header.Set("accept", "application/json")
			if req.Header.Get("version") == "" {
				req.Header.Set("version", CodexCanonicalClientVersion())
			}
			if clientSessionID == "" {
				clientSessionID = resolveOpenAICompactSessionID(c)
			}
		} else if req.Header.Get("accept") == "" {
			req.Header.Set("accept", "text/event-stream")
		}
		if req.Header.Get("originator") == "" {
			req.Header.Set("originator", resolveCodexOutboundIdentity("").originator)
		}
		// 用隔离后的 session 标识符覆盖客户端透传值，防止跨用户会话碰撞。
		if clientSessionID == "" {
			clientSessionID = promptCacheKey
		}
		if clientConversationID == "" {
			clientConversationID = promptCacheKey
		}
		if clientSessionID != "" {
			req.Header.Set("session_id", isolateOpenAIUpstreamSessionID(apiKeyID, codexAccountIdentitySource(c, account), clientSessionID))
		}
		if clientConversationID != "" {
			req.Header.Set("conversation_id", isolateOpenAIUpstreamSessionID(apiKeyID, codexAccountIdentitySource(c, account), clientConversationID))
		}
	} else if isOpenAIResponsesCompactPath(c) {
		// 透传白名单会放行客户端的 Accept: text/event-stream；compact 上游是
		// unary JSON 协议，API-key 账号同样强制 Accept，避免上游按 SSE 返回
		// （#3777 期望行为 4）。
		req.Header.Set("accept", "application/json")
	}

	// 透传模式也支持账户自定义 User-Agent 与 ForceCodexCLI 兜底。
	customUA := account.GetOpenAIUserAgent()
	if customUA != "" {
		req.Header.Set("user-agent", customUA)
	}
	if s.cfg != nil && s.cfg.Gateway.ForceCodexCLI {
		req.Header.Set("user-agent", CodexCanonicalUserAgent())
	}
	applyCodexAccountIdentityHeaders(req.Header, codexAccountIdentitySource(c, account), getAPIKeyIDFromContext(c))

	// 指纹收敛：使用 forwardOpenAIPassthrough 中预计算的收敛 ID 改写出站头，
	// 与请求体 client_metadata 共享同一份 IDs（与非透传路径相同的相对位置：
	// 会话隔离之后、终态身份收口之前）。
	applyStagedCodexFingerprintHeaders(c, account, req.Header)
	// 终态收口：透传路径的 OAuth 与非透传完全一致，同样强制统一出站身份
	// （User-Agent / originator / version 同源自洽），客户端自报身份不会到达上游。
	if account.UsesOpenAICodexProtocol() {
		enforceCodexIdentityHeadersWithUA(req.Header, s.codexIdentityOverrideUA(account))
	}

	if req.Header.Get("content-type") == "" {
		req.Header.Set("content-type", "application/json")
	}

	// 官方 OpenCode / Command Code 上游收敛为规范客户端 UA：客户端透传的编程库
	// UA 会命中其前置 Cloudflare bot 拦截（CF 1010/403），并被计入账号 403 strike。
	applyOpenCodeUpstreamUserAgent(account, targetURL, req.Header)

	// 账号级请求头覆写（仅 openai api_key 账号启用时生效；OAuth 路径 no-op）
	account.ApplyHeaderOverrides(req.Header)
	applyOpenCodeSessionHeader(c, account, targetURL, req.Header, body)
	// x-codex-beta-features：按真实 Codex 的会话级行为补注（在账号级覆写之后，
	// 保证不被覆盖丢失）。
	applyOpenAICodexBetaFeatures(c, account, req.Header)
	setOpenAICodexRoutingHintFromBody(req.Header, account, body)
	logOpenAIRoutingDiagnosticsFromBody(ctx, account, "http_passthrough", req.Header, body, "not_applicable")
	s.prepareQualityHTTP(ctx, c, account, req, body)

	if err := applyMappedGPT55LiteCompatibility(req, account, body); err != nil {
		return nil, err
	}
	return req, nil
}

func stripOpenAILegacyResponsesBeta(headers http.Header) {
	if headers == nil {
		return
	}

	preserved := make([]string, 0)
	for key, values := range headers {
		if !strings.EqualFold(strings.TrimSpace(key), "OpenAI-Beta") {
			continue
		}
		delete(headers, key)
		for _, value := range values {
			parts := strings.Split(value, ",")
			kept := parts[:0]
			for _, part := range parts {
				part = strings.TrimSpace(part)
				if part == "" || strings.EqualFold(part, "responses=experimental") {
					continue
				}
				kept = append(kept, part)
			}
			if len(kept) > 0 {
				preserved = append(preserved, strings.Join(kept, ", "))
			}
		}
	}
	for _, value := range preserved {
		headers.Add("OpenAI-Beta", value)
	}
}

func shouldFailoverOpenAIPassthroughResponse(account *Account, statusCode int, responseBody []byte) bool {
	if hit, _, _ := detectOpenAICyberPolicy(responseBody); hit {
		return false
	}
	if isOpenAIContextWindowError("", responseBody) {
		return false
	}
	if isOpenAIStateRejection(responseBody, "") {
		return false
	}
	if isOpenAIHTTPUpstreamAccessStateError(statusCode, "", responseBody) {
		return true
	}
	if isOpenAIRequestBodyTooLargeError(statusCode, "", responseBody) {
		return true
	}
	if account != nil && account.IsPoolMode() && account.IsPoolModeRetryableStatus(statusCode) {
		return true
	}
	switch statusCode {
	case http.StatusTooManyRequests, 529:
		return true
	}
	if account == nil || account.Type != AccountTypeAPIKey {
		return false
	}
	switch statusCode {
	case http.StatusInternalServerError,
		http.StatusBadGateway,
		http.StatusServiceUnavailable,
		http.StatusGatewayTimeout,
		520, 521, 522, 523, 524:
		return true
	default:
		return false
	}
}

func writeOpenAIPassthroughErrorHeaders(dst, src http.Header) {
	if dst == nil {
		return
	}
	dst.Set("Content-Type", "application/json; charset=utf-8")
	dst.Set("Cache-Control", "no-store")
	dst.Del("Retry-After")
	if src == nil {
		return
	}
	rawRetryAfter := strings.TrimSpace(src.Get("Retry-After"))
	if validOpenAIPassthroughRetryAfter(rawRetryAfter, time.Now()) {
		dst.Set("Retry-After", rawRetryAfter)
	}
}

func validOpenAIPassthroughRetryAfter(raw string, now time.Time) bool {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return false
	}
	delaySeconds := true
	for i := 0; i < len(raw); i++ {
		if raw[i] < '0' || raw[i] > '9' {
			delaySeconds = false
			break
		}
	}
	if delaySeconds {
		seconds, err := strconv.ParseUint(raw, 10, 64)
		return err == nil && seconds > 0
	}
	parsed, err := http.ParseTime(raw)
	return err == nil && parsed.After(now)
}

func writeSanitizedOpenAIPassthroughError(c *gin.Context, upstreamStatus int, upstreamHeaders http.Header) {
	downstreamStatus := upstreamStatus
	message := "Upstream request failed"
	switch upstreamStatus {
	case http.StatusUnauthorized:
		downstreamStatus = http.StatusBadGateway
		message = "Upstream authentication failed"
	case http.StatusForbidden:
		downstreamStatus = http.StatusBadGateway
		message = "Upstream access denied"
	default:
		if upstreamStatus >= http.StatusInternalServerError {
			message = "Upstream service temporarily unavailable"
		}
	}
	writeOpenAIPassthroughErrorEnvelope(c, downstreamStatus, upstreamHeaders, message)
}

// writeOpenAIPassthroughErrorEnvelope 以本地 JSON 信封 + 净化后的头策略写出
// 错误响应；message 由调用方决定（净化通用文案或脱敏后的上游消息）。
func writeOpenAIPassthroughErrorEnvelope(c *gin.Context, downstreamStatus int, upstreamHeaders http.Header, message string) {
	if c == nil {
		return
	}
	body, _ := json.Marshal(gin.H{
		"error": gin.H{
			"type":    "upstream_error",
			"message": message,
		},
	})
	if writeOpenAICompactSSEBridge(c, downstreamStatus, body) {
		return
	}
	writeOpenAIPassthroughErrorHeaders(c.Writer.Header(), upstreamHeaders)
	c.Data(downstreamStatus, "application/json; charset=utf-8", body)
}

func (s *OpenAIGatewayService) handleFailoverErrorResponsePassthrough(
	ctx context.Context,
	resp *http.Response,
	c *gin.Context,
	account *Account,
	requestBody []byte,
	responseBody []byte,
) error {
	body := s.redactAgentIdentitySensitiveBody(ctx, account, responseBody)

	upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(body))
	upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
	upstreamDetail := ""
	if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
		upstreamDetail = string(body)
	}
	setOpsUpstreamError(c, resp.StatusCode, upstreamMsg, upstreamDetail)
	logOpenAIInstructionsRequiredDebug(ctx, c, account, resp.StatusCode, upstreamMsg, requestBody, body)
	reqModel, _, _ := extractOpenAIRequestMetaFromBody(requestBody)
	canonicalModel := canonicalOpenAIAccountSchedulingModel(account, reqModel)
	shouldDisable := s.handleOpenAIAccountUpstreamError(ctx, account, resp.StatusCode, resp.Header, body, canonicalModel)
	appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
		ProxyID:              opsUpstreamProxyID(account),
		ProxyName:            opsUpstreamProxyName(account),
		Platform:             account.Platform,
		AccountID:            account.ID,
		AccountName:          account.Name,
		UpstreamStatusCode:   resp.StatusCode,
		UpstreamRequestID:    resp.Header.Get("x-request-id"),
		RejectedField:        openAIResponsesRejectedFieldForRecord(resp.StatusCode, responseBody),
		Passthrough:          true,
		Kind:                 "failover",
		Message:              upstreamMsg,
		ruleBodyLimit:        opsRuleBodyLimit(s.cfg),
		Detail:               upstreamDetail,
		UpstreamResponseBody: upstreamDetail,
		ResilienceCategory:   opsHTTPResilienceCategory(resp.StatusCode, resp.Header, body, upstreamMsg),
		StateFamily:          string(openAIStateRejection(body, upstreamMsg).Family),
	})
	return s.newOpenAIAccountFailoverError(
		account,
		resp.StatusCode,
		resp.Header,
		body,
		upstreamMsg,
		shouldDisable,
		!shouldDisable && account.IsPoolMode() && account.IsPoolModeRetryableStatus(resp.StatusCode),
	)
}

func (s *OpenAIGatewayService) handleErrorResponsePassthrough(
	ctx context.Context,
	resp *http.Response,
	c *gin.Context,
	account *Account,
	requestBody []byte,
	responseBody []byte,
) (forwardErr error) {
	if rejection := classifyHTTPContinuationError(responseBody); rejection != nil {
		WriteHTTPContinuationError(c, account, rejection)
		return &OpenAIRequestRejectionError{rejection}
	}
	if rejection := upstreamEncryptedTerminalRejection(ctx, s.redactAgentIdentitySensitiveBody(ctx, account, responseBody)); rejection != nil {
		writeOpenAIEncryptedContentRejection(c, openAIHTTPErrorProtocol(c), rejection)
		return &OpenAIRequestRejectionError{rejection}
	}
	defer func() {
		s.noteOpenAITerminalRejection(ctx, account, resp.StatusCode, resp.Header, responseBody, forwardErr)
	}()
	if rejection := s.terminateHTTPEncryptedContent(ctx, c, account, requestBody, responseBody, extractUpstreamErrorMessage(responseBody), resp.StatusCode, false, false); rejection != nil {
		return rejection
	}
	captureOpenAIStateRejection(c, account, responseBody, "", "passthrough_http", false, requestBody)
	MarkResponseCommitted(c)
	body := s.redactAgentIdentitySensitiveBody(ctx, account, responseBody)

	// cyber_policy 仍按原始 body 打内部标记，供 handler 事后写风控/邮件；面向客户端的
	// 错误体在下方统一重建。cyber 是上游网络安全策略拦截，不冷却账号，
	// 故下方跳过 handleOpenAIAccountUpstreamError（避免自定义 temp-unschedulable 规则误冷却）。
	cyberHit, cyberCode, cyberMsg := detectOpenAICyberPolicy(body)
	if cyberHit {
		MarkOpsCyberPolicy(c, CyberPolicyMark{
			Code:           cyberCode,
			Message:        cyberMsg,
			Body:           truncateString(string(body), 4096),
			UpstreamStatus: resp.StatusCode,
		})
	}

	upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(body))
	upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
	upstreamDetail := ""
	if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
		upstreamDetail = string(body)
	}
	setOpsUpstreamError(c, resp.StatusCode, upstreamMsg, upstreamDetail)
	logOpenAIInstructionsRequiredDebug(ctx, c, account, resp.StatusCode, upstreamMsg, requestBody, body)
	// 错误体虽不会原样透传，运行态账号状态仍需更新，避免粘性路由继续复用
	// 刚被限流的账号。cyber 例外：不冷却账号。
	if !cyberHit {
		reqModel, _, _ := extractOpenAIRequestMetaFromBody(requestBody)
		canonicalModel := canonicalOpenAIAccountSchedulingModel(account, reqModel)
		_ = s.handleOpenAIAccountUpstreamError(ctx, account, resp.StatusCode, resp.Header, body, canonicalModel)
	}
	appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
		ProxyID:              opsUpstreamProxyID(account),
		ProxyName:            opsUpstreamProxyName(account),
		Platform:             account.Platform,
		AccountID:            account.ID,
		AccountName:          account.Name,
		UpstreamStatusCode:   resp.StatusCode,
		UpstreamRequestID:    resp.Header.Get("x-request-id"),
		RejectedField:        openAIResponsesRejectedFieldForRecord(resp.StatusCode, responseBody),
		Passthrough:          true,
		Kind:                 "http_error",
		Message:              upstreamMsg,
		ruleBodyLimit:        opsRuleBodyLimit(s.cfg),
		Detail:               upstreamDetail,
		UpstreamResponseBody: upstreamDetail,
		ResilienceCategory:   opsHTTPResilienceCategory(resp.StatusCode, resp.Header, body, upstreamMsg),
		StateFamily:          string(openAIStateRejection(body, upstreamMsg).Family),
	})
	// context-window 超限是确定性请求失败（shouldFailoverOpenAIPassthroughResponse
	// 已保证不切号），其文案对客户端可操作（如触发自动压缩）；在净化信封内保留
	// 脱敏后的上游消息，而不是抹成通用文案。
	toolHistory := isToolHistoryUpstreamClientError(resp.StatusCode, body)
	contextWindow := isOpenAIContextWindowError(upstreamMsg, body)
	if toolHistory {
		writeOpenAIUpstreamClientError(c, resp.StatusCode, body, upstreamMsg)
	} else if contextWindow && upstreamMsg != "" {
		writeOpenAIPassthroughErrorEnvelope(c, resp.StatusCode, resp.Header, upstreamMsg)
	} else {
		writeSanitizedOpenAIPassthroughError(c, resp.StatusCode, resp.Header)
	}

	err := fmt.Errorf("upstream error: %d (client response sanitized)", resp.StatusCode)
	if cyberHit || contextWindow || toolHistory || (isOpenAIDeterministicClientError(resp.StatusCode) && classifyUpstreamHTTP(resp.StatusCode, resp.Header, body, upstreamMsg).Category == resilience.CategoryClientError) {
		return &OpenAIRequestRejectionError{err}
	}
	return err
}

func isOpenAIPassthroughAllowedRequestHeader(lowerKey string, allowTimeoutHeaders bool) bool {
	if lowerKey == "" {
		return false
	}
	if isOpenAIPassthroughTimeoutHeader(lowerKey) {
		return allowTimeoutHeaders
	}
	return openaiPassthroughAllowedHeaders[lowerKey]
}

func isOpenAIPassthroughTimeoutHeader(lowerKey string) bool {
	switch lowerKey {
	case "x-stainless-timeout", "x-stainless-read-timeout", "x-stainless-connect-timeout", "x-request-timeout", "request-timeout", "grpc-timeout":
		return true
	default:
		return false
	}
}

func (s *OpenAIGatewayService) isOpenAIPassthroughTimeoutHeadersAllowed() bool {
	return s != nil && s.cfg != nil && s.cfg.Gateway.OpenAIPassthroughAllowTimeoutHeaders
}

func collectOpenAIPassthroughTimeoutHeaders(h http.Header) []string {
	if h == nil {
		return nil
	}
	var matched []string
	for key, values := range h {
		lowerKey := strings.ToLower(strings.TrimSpace(key))
		if isOpenAIPassthroughTimeoutHeader(lowerKey) {
			entry := lowerKey
			if len(values) > 0 {
				entry = fmt.Sprintf("%s=%s", lowerKey, strings.Join(values, "|"))
			}
			matched = append(matched, entry)
		}
	}
	sort.Strings(matched)
	return matched
}

type openaiStreamingResultPassthrough struct {
	ResponseFactsKnown bool
	UsagePresent       bool
	UsageSource        string
	TerminalSeen       bool
	TerminalValid      bool
	ResponseBodyKind   string

	usage            *OpenAIUsage
	firstTokenMs     *int
	responseID       string
	imageCount       int
	imageOutputSizes []string
	// clientSawOutput reports whether nonzero semantic bytes reached the client;
	// only then can a failed stream retain its partial usage for billing.
	clientSawOutput  bool
	upstreamAccepted bool
}

type openaiNonStreamingResultPassthrough struct {
	ResponseFactsKnown bool
	UsagePresent       bool
	UsageSource        string
	TerminalSeen       bool
	TerminalValid      bool
	ResponseBodyKind   string

	*OpenAIUsage
	upstreamAccepted bool
	usage            *OpenAIUsage
	responseID       string
	imageCount       int
	imageOutputSizes []string
}

const openAIStreamKeepaliveBytesKey = "openai_stream_keepalive_bytes"

func recordOpenAIStreamKeepaliveBytes(c *gin.Context, written int) {
	if c == nil || written <= 0 {
		return
	}
	current := 0
	if value, ok := c.Get(openAIStreamKeepaliveBytesKey); ok {
		current, _ = value.(int)
	}
	c.Set(openAIStreamKeepaliveBytesKey, current+written)
	noteDeliveryHeartbeat(c, nil, nil, written)
}

func openAIStreamClientOutputStarted(c *gin.Context, localStarted bool) bool {
	if localStarted {
		return true
	}
	if only, tracked := DeliveryOnlyHeartbeats(c); tracked && only {
		return false
	}
	if c == nil || c.Writer == nil {
		return false
	}
	// compact keepalive comments commit the HTTP response as 200, but they are
	// not semantic model output and therefore must not block a safe retry.
	// Without a compact keepalive this is equivalent to checking Writer.Size().
	return OpenAICompactKeepaliveAdjustedWrittenSize(c) > 0
}

// Lifecycle metadata and transport heartbeats are not model output.
func openAIStreamEventIsMetadata(eventType string) bool {
	switch strings.TrimSpace(eventType) {
	case "response.created", "response.in_progress", "keepalive":
		return true
	case "response.metadata", "codex.response.metadata", "codex.rate_limits":
		return resilience.Current().NativePreludeWhitelistOn()
	default:
		return false
	}
}

func openAIStreamDataStartsClientOutput(data, eventType string) bool {
	trimmed := strings.TrimSpace(data)
	if trimmed == "" {
		return false
	}
	eventType = strings.TrimSpace(eventType)
	if eventType == "" {
		eventType = strings.TrimSpace(gjson.Get(trimmed, "type").String())
	}
	switch eventType {
	case "response.queued":
		if !resilience.Current().NativePreludeWhitelistOn() {
			return true
		}
	case "response.failed":
		return false
	case "error":
		payload := []byte(trimmed)
		return !openAIStreamFailedEventShouldFailover(payload, extractOpenAISSEErrorMessage(payload))
	}
	if disposition := resilience.ResponsesEventOutputDisposition(eventType, []byte(trimmed)); disposition.Matched {
		return disposition.Visible
	}
	if resilience.Current().NativePreludeWhitelistOn() {
		class := resilience.ClassifyStreamEvent("responses", eventType, []byte(trimmed))
		return class.Kind != resilience.Prelude && (class.Kind != resilience.TerminalFailure || !class.Retryable)
	}
	if strings.HasPrefix(eventType, "response.") && !openAIStreamEventIsMetadata(eventType) {
		return true
	}
	return !openAIStreamEventIsMetadata(eventType)
}

func openAIStreamItemHasVisibleOutput(item gjson.Result) bool {
	if item.Get("arguments").String() != "" || item.Get("input").String() != "" || item.Get("result").String() != "" {
		return true
	}
	for _, path := range []string{"content", "summary"} {
		for _, part := range item.Get(path).Array() {
			if part.Get("text").String() != "" || part.Get("transcript").String() != "" {
				return true
			}
		}
	}
	return false
}

// Legacy visible-mode usage TTFT projection (H.13). Quality timing and
// first-output deadlines use resilience.ClassifyOutput instead.
func openAIStreamDataStartsVisibleOutput(data, eventType string) bool {
	trimmed := strings.TrimSpace(data)
	if trimmed == "" || trimmed == "[DONE]" {
		return false
	}
	if !gjson.Valid(trimmed) {
		return true
	}
	eventType = strings.TrimSpace(eventType)
	if eventType == "" {
		eventType = strings.TrimSpace(gjson.Get(trimmed, "type").String())
	}
	if disposition := resilience.ResponsesEventOutputDisposition(eventType, []byte(trimmed)); disposition.Matched {
		return disposition.SemanticOutput
	}
	if strings.HasSuffix(eventType, ".delta") {
		delta := gjson.Get(trimmed, "delta")
		return delta.Exists() && delta.String() != ""
	}
	switch eventType {
	case "response.failed", "response.incomplete", "error":
		return false
	case "response.output_text.done",
		"response.reasoning_summary_text.done",
		"response.reasoning_text.done",
		"response.audio_transcript.done":
		return gjson.Get(trimmed, "text").String() != ""
	case "response.function_call_arguments.done":
		return gjson.Get(trimmed, "arguments").String() != ""
	case "response.custom_tool_call_input.done":
		return gjson.Get(trimmed, "input").String() != ""
	case "response.image_generation_call.partial_image":
		return gjson.Get(trimmed, "partial_image_b64").String() != ""
	case "response.content_part.added", "response.content_part.done",
		"response.reasoning_summary_part.added", "response.reasoning_summary_part.done":
		part := gjson.Get(trimmed, "part")
		return part.Get("text").String() != "" || part.Get("transcript").String() != ""
	case "response.output_item.added", "response.output_item.done":
		return openAIStreamItemHasVisibleOutput(gjson.Get(trimmed, "item"))
	}
	if strings.HasPrefix(eventType, "response.") && !openAIStreamEventIsMetadata(eventType) {
		return true
	}
	return false
}

// openAIStreamDataStartsSemanticTTFT 保留 900194fab 之前的 first_token_ms
// 口径：跳过 Responses preamble 后，首个语义 SSE 事件即视为首 token。
func openAIStreamDataStartsSemanticTTFT(data, eventType string) bool {
	trimmed := strings.TrimSpace(data)
	if trimmed == "" || trimmed == "[DONE]" {
		return false
	}
	if !gjson.Valid(trimmed) {
		return true
	}
	eventType = strings.TrimSpace(eventType)
	if eventType == "" && gjson.Valid(trimmed) {
		eventType = strings.TrimSpace(gjson.Get(trimmed, "type").String())
	}
	switch eventType {
	case "response.failed", "error":
		return false
	case "response.incomplete":
		return resilience.ResponsesEventOutputDisposition(eventType, []byte(trimmed)).SemanticOutput
	default:
		if disposition := resilience.ResponsesEventOutputDisposition(eventType, []byte(trimmed)); disposition.Matched {
			return disposition.SemanticOutput
		}
		if strings.HasPrefix(eventType, "response.") && !openAIStreamEventIsMetadata(eventType) {
			return true
		}
		return !openAIStreamEventIsMetadata(eventType)
	}
}

func (s *OpenAIGatewayService) openAITTFTMode(ctx context.Context) string {
	mode := OpenAITTFTModeSemantic
	if s != nil && s.settingService != nil {
		mode = s.settingService.GetOpenAITTFTMode(ctx)
	} else if cached, ok := gatewayForwardingCache.Load().(*cachedGatewayForwardingSettings); ok && cached != nil {
		if cached.expiresAt == 0 || time.Now().UnixNano() < cached.expiresAt {
			mode = normalizeOpenAITTFTMode(cached.openAITTFTMode)
		}
	}
	return normalizeOpenAITTFTMode(mode)
}

func openAIStreamDataStartsTTFT(data, eventType string, forceOutput bool, mode string) bool {
	if resilience.ClassifyStreamEvent("responses", eventType, []byte(data)).Kind == resilience.TerminalFailure {
		return false
	}
	if mode == OpenAITTFTModeVisible {
		return openAIStreamDataStartsVisibleOutput(data, eventType)
	}
	return forceOutput || openAIStreamDataStartsSemanticTTFT(data, eventType)
}

// openAIStreamFailedEventErrorCode 提取流内 failed 事件的错误码（小写），
// 兼容 response.failed 的嵌套形态与裸 error 形态。
func openAIStreamFailedEventErrorCode(payload []byte) string {
	code := strings.ToLower(strings.TrimSpace(openAIStreamErrorField(payload, "code").String()))
	return code
}

// isOpenAIUpstreamCapacityShedEvent 判断流内 failed 事件是否为上游容量降载信号。
// 上游在容量紧张时会把请求丢进降载路径：HTTP 200 之后立刻推 event: error
// （code=server_is_overloaded / slow_down）并以 response.failed 收尾。
func isOpenAIUpstreamCapacityShedEvent(payload []byte) bool {
	switch openAIStreamFailedEventErrorCode(payload) {
	case "server_is_overloaded", "slow_down":
		return true
	}
	for _, path := range []string{"response.error.message", "error.message", "message"} {
		if isOpenAICapacityShedMessage(gjson.GetBytes(payload, path).String()) {
			return true
		}
	}
	return false
}

func logOpenAICapacityFailoverSuppressed(
	ctx context.Context,
	account *Account,
	path string,
	upstreamRequestID string,
	eventType string,
) {
	fields := []zap.Field{
		zap.String("path", path),
		zap.String("event_type", strings.TrimSpace(eventType)),
		zap.String("upstream_request_id", strings.TrimSpace(upstreamRequestID)),
	}
	if account != nil {
		fields = append(fields,
			zap.Int64("account_id", account.ID),
			zap.String("platform", account.Platform),
		)
	}
	logger.FromContext(ctx).Warn("gateway.failover_suppressed_after_semantic_output", fields...)
}

// openAICapacityShedRetryableClientCode 是把上游容量降载错误转发给客户端时改写
// 使用的错误码。Codex CLI 按闭集对错误码分类：server_is_overloaded / slow_down
// 被判为致命错误（客户端提示 "Selected model is at capacity. Please try a
// different model." 并直接终止会话），而 server_error 等致命集之外的错误码会进入
// 客户端内置的退避重试。
const openAICapacityShedRetryableClientCode = "server_error"

// sanitizeOpenAICapacityShedErrorCodeForClient 把即将写给下游客户端的
// error / response.failed 事件中的容量降载错误码改写为客户端可重试的错误码。
// 走到转发这一步说明网关侧 failover 已不可用（流中途）或已用尽；保留原始降载码
// 只会让客户端就地终止会话。错误消息原样保留；监控与账号状态判定都基于改写前
// 的原始 payload，不受影响。rate_limit 等其他错误码一律不动（客户端依赖
// rate_limit_exceeded 原码解析重试延时）。
func sanitizeOpenAICapacityShedErrorCodeForClient(payload []byte) ([]byte, bool) {
	if len(payload) == 0 || !gjson.ValidBytes(payload) || !isOpenAIUpstreamCapacityShedEvent(payload) {
		return payload, false
	}
	updated := payload
	changed := false
	codePaths := []string{"response.error.code", "error.code"}
	if openAITopLevelStreamError(payload).IsObject() {
		codePaths = []string{"code"}
	}
	for _, path := range codePaths {
		parent := strings.TrimSuffix(path, ".code")
		if path != "code" && !gjson.GetBytes(updated, parent).Exists() {
			continue
		}
		code := strings.ToLower(strings.TrimSpace(gjson.GetBytes(updated, path).String()))
		if code != "" && code != "server_is_overloaded" && code != "slow_down" {
			continue
		}
		next, err := sjson.SetBytes(updated, path, openAICapacityShedRetryableClientCode)
		if err != nil {
			return payload, false
		}
		updated = next
		changed = true
	}
	return updated, changed
}

// openAIStreamErrorStatusPaths 覆盖流内 error / response.failed 事件里上游状态码的
// 两种拼写：OpenAI 用 status_code，而不少 OpenAI 兼容上游（含二级中转）只写 status。
// 只认 status_code 会把 401/403/429/529 一律降级成通用 502，账号健康与 failover
// 判定随之失效。WS 路径的 openAIWSPayloadTransientStatus 早已同时读两种拼写。
var openAIStreamErrorStatusPaths = []string{
	"response.error.status_code",
	"response.error.status",
	"error.status_code",
	"error.status",
	"status_code",
	"status",
}

func openAIStreamFailedEventSemanticStatus(payload []byte, message string, validatedWrappedStatus ...int) int {
	status, _ := openAIStreamFailedEventSemanticStatusSource(payload, message, validatedWrappedStatus...)
	return status
}

func openAIStreamFailedEventSemanticStatusSource(payload []byte, message string, validatedWrappedStatus ...int) (status int, defaulted bool) {
	if len(validatedWrappedStatus) > 0 && validatedWrappedStatus[0] >= http.StatusBadRequest && validatedWrappedStatus[0] <= 599 {
		return validatedWrappedStatus[0], false
	}
	if isOpenAIContextWindowError(message, payload) {
		return http.StatusBadRequest, false
	}

	code := openAIStreamFailedEventErrorCode(payload)
	errType := strings.ToLower(strings.TrimSpace(openAIStreamErrorField(payload, "type").String()))
	combined := strings.TrimSpace(errType + " " + code + " " + strings.ToLower(strings.TrimSpace(message)))
	for _, path := range openAIStreamErrorStatusPaths {
		if status := int(gjson.GetBytes(payload, path).Int()); status == http.StatusUnauthorized ||
			status == http.StatusForbidden || status == http.StatusTooManyRequests || status == 529 {
			return status, false
		}
	}
	switch {
	case strings.Contains(combined, "rate_limit"):
		return http.StatusTooManyRequests, false
	case strings.Contains(errType, "invalid_request"):
		return http.StatusBadRequest, false
	case strings.Contains(combined, "authentication") || strings.Contains(combined, "unauthorized") || strings.Contains(combined, "invalid_api_key"):
		return http.StatusUnauthorized, false
	case strings.Contains(combined, "permission") || strings.Contains(combined, "forbidden") || strings.Contains(combined, "access denied"):
		return http.StatusForbidden, false
	case isOpenAIUpstreamAccessStateError(message, payload):
		return http.StatusForbidden, false
	case isOpenAIUpstreamCapacityShedEvent(payload):
		return http.StatusServiceUnavailable, false
	default:
		return http.StatusBadGateway, true
	}
}

func openAIStreamFailureStatus(payload []byte, message string, validatedWrappedStatus ...int) int {
	if len(bytes.TrimSpace(payload)) == 0 || !gjson.ValidBytes(payload) {
		return http.StatusBadGateway
	}
	if len(validatedWrappedStatus) > 0 && validatedWrappedStatus[0] >= http.StatusBadRequest && validatedWrappedStatus[0] <= 599 {
		return validatedWrappedStatus[0]
	}
	semanticStatus := openAIStreamFailedEventSemanticStatus(payload, message, validatedWrappedStatus...)
	switch semanticStatus {
	case http.StatusUnauthorized, http.StatusForbidden, http.StatusTooManyRequests, 529:
		return semanticStatus
	case http.StatusServiceUnavailable:
		if isOpenAIUpstreamCapacityShedEvent(payload) {
			return semanticStatus
		}
	}
	return http.StatusBadGateway
}

func openAIStreamFailureStatusAndCategory(kind string, payload []byte, message string, validatedWrappedStatus ...int) (int, resilience.Category) {
	message = sanitizeUpstreamErrorMessage(strings.TrimSpace(message))
	if message == "" {
		message = "OpenAI upstream response failed"
	}
	statusCode := openAIStreamFailureStatus(payload, message, validatedWrappedStatus...)
	category := opsResilienceCategory(&OpsUpstreamErrorEvent{
		Kind:                 kind,
		UpstreamStatusCode:   statusCode,
		Message:              message,
		UpstreamResponseBody: string(payload),
	})
	return statusCode, resilience.Category(category)
}

// openAIStreamCredentialAuthFailure distinguishes credential failures from
// request/content permission denials carried inside an HTTP 200 stream. Do not
// infer credential health from free-form 403 messages: providers also use
// permission_error/forbidden/access denied for request-scoped policy failures.
func openAIStreamCredentialAuthFailure(payload []byte) bool {
	if len(bytes.TrimSpace(payload)) == 0 || !gjson.ValidBytes(payload) {
		return false
	}
	for _, path := range openAIStreamErrorStatusPaths {
		if int(gjson.GetBytes(payload, path).Int()) == http.StatusUnauthorized {
			return true
		}
	}
	for _, path := range []string{"response.error.type", "error.type", "type"} {
		errType := strings.ToLower(strings.TrimSpace(gjson.GetBytes(payload, path).String()))
		if errType == "authentication_error" || errType == "authentication_failed" || errType == "unauthorized_error" {
			return true
		}
	}
	for _, path := range []string{"response.error.code", "error.code", "code"} {
		switch strings.ToLower(strings.TrimSpace(gjson.GetBytes(payload, path).String())) {
		case "invalid_api_key", "api_key_disabled", "unauthorized", "authentication_error",
			"invalid_token", "access_token_invalid", "token_revoked", "token_invalidated",
			"invalid_credentials", "credential_invalid":
			return true
		}
	}
	return false
}

func openAIStream403AccountFailure(payload []byte, message string) bool {
	return isOpenAIUpstreamAccessStateError(message, payload) || openAIStreamCredentialAuthFailure(payload)
}

func openAIStream403TransientForbidden(payload []byte, message string) bool {
	if openAIStreamFailedEventSemanticStatus(payload, message) != http.StatusForbidden ||
		openAIStream403AccountFailure(payload, message) {
		return false
	}
	return !openAIStreamRequestRejected(payload, message)
}

func openAIStreamRequestRejected(payload []byte, message string) bool {
	if isOpenAIStateRejection(payload, message) || isOpenAIContextWindowError(message, payload) {
		return true
	}
	if hit, _, _ := detectOpenAICyberPolicy(payload); hit {
		return true
	}
	return classifyUpstreamHTTP(http.StatusForbidden, nil, payload, message).ContentPolicy()
}

func openAIStreamFailedEventPassthroughBody(payload []byte, failedMessage string) []byte {
	if len(payload) == 0 || !gjson.ValidBytes(payload) {
		return payload
	}
	if gjson.GetBytes(payload, "error").IsObject() {
		return payload
	}
	responseError := openAIStreamErrorObject(payload)
	if !responseError.IsObject() && openAITopLevelStreamError(payload).IsObject() {
		responseError = openAITopLevelStreamError(payload)
	}
	if !responseError.IsObject() {
		if strings.TrimSpace(failedMessage) == "" {
			return payload
		}
		body, err := marshalOpenAIUpstreamJSON(gin.H{
			"error": gin.H{
				"message": failedMessage,
			},
		})
		if err != nil {
			return payload
		}
		return body
	}

	errorPayload := gin.H{}
	if errType := strings.TrimSpace(openAIStreamErrorField(payload, "type").String()); errType != "" {
		errorPayload["type"] = errType
	}
	if code := strings.TrimSpace(openAIStreamErrorField(payload, "code").String()); code != "" {
		errorPayload["code"] = code
	}
	if param := strings.TrimSpace(openAIStreamErrorField(payload, "param").String()); param != "" {
		errorPayload["param"] = param
	}
	message := strings.TrimSpace(openAIStreamErrorField(payload, "message").String())
	if message == "" {
		message = strings.TrimSpace(failedMessage)
	}
	if message != "" {
		errorPayload["message"] = message
	}
	if len(errorPayload) == 0 {
		return payload
	}
	body, err := marshalOpenAIUpstreamJSON(gin.H{"error": errorPayload})
	if err != nil {
		return payload
	}
	return body
}

// applyOpenAIStreamFailedErrorPassthroughRule 对 response.failed 事件应用错误透传规则：
// 归一化 body 供关键词匹配/消息提取，并推断语义状态码使按错误码配置的规则可以命中。
// platform 必须传 account.Platform——本服务同时承载 openai 与 grok 平台账号，规则按平台匹配。
func applyOpenAIStreamFailedErrorPassthroughRule(
	c *gin.Context,
	platform string,
	payload []byte,
	failedMessage string,
) (status int, errType string, errMsg string, matched bool) {
	ruleBody := openAIStreamFailedEventPassthroughBody(payload, failedMessage)
	upstreamStatus := openAIStreamFailedEventSemanticStatus(payload, failedMessage)
	return applyErrorPassthroughRule(
		c,
		platform,
		upstreamStatus,
		ruleBody,
		http.StatusBadGateway,
		"upstream_error",
		"Upstream request failed",
	)
}

func openAIStreamBalanceFailure(payload []byte) bool {
	return resilience.IsBalanceCode(openAIStreamFailedEventErrorCode(payload))
}

func openAIStreamFailedEventShouldFailover(payload []byte, message string) bool {
	if hit, _, _ := detectOpenAICyberPolicy(payload); hit {
		return false
	}
	if isOpenAIContextWindowError(message, payload) {
		return false
	}
	if isOpenAIStateRejection(payload, message) {
		return false
	}
	if openAIStreamBalanceFailure(payload) {
		return true
	}
	if isOpenAIUpstreamAccessStateError(message, payload) {
		return true
	}
	semanticStatus := openAIStreamFailureStatus(payload, message)
	if semanticStatus == http.StatusForbidden {
		return openAIStream403AccountFailure(payload, message) || openAIStream403TransientForbidden(payload, message)
	}
	// A response.failed event is transported over HTTP 200. Prefer its semantic
	// rate-limit status over a generic/invalid_request error type so it can enter
	// the same 429 retry policy as a regular upstream HTTP response.
	if semanticStatus == http.StatusTooManyRequests {
		return true
	}
	if isOpenAITransientProcessingError(http.StatusBadRequest, message, payload) {
		return true
	}
	code := strings.ToLower(strings.TrimSpace(openAIStreamErrorField(payload, "code").String()))
	errType := strings.ToLower(strings.TrimSpace(openAIStreamErrorField(payload, "type").String()))
	combined := strings.ToLower(strings.TrimSpace(message + " " + code + " " + errType))
	if combined == "" {
		return true
	}
	nonRetryableMarkers := []string{
		"invalid_request",
		"content_policy",
		"policy",
		"safety",
		"high-risk cyber",
		"not allowed",
		"violat",
	}
	for _, marker := range nonRetryableMarkers {
		if strings.Contains(combined, marker) {
			return false
		}
	}
	return true
}

func openAIStreamErrorEventShouldFailover(payload []byte, message string) bool {
	if hit, _, _ := detectOpenAICyberPolicy(payload); hit {
		return false
	}
	if isOpenAIContextWindowError(message, payload) {
		return false
	}
	if isOpenAIStateRejection(payload, message) {
		return false
	}
	// These are this gateway's own transport failures, whether detected locally
	// or reported by another compatible hop. Callers gate replay on no output.
	switch openAIStreamFailedEventErrorCode(payload) {
	case OpenAIUpstreamStreamReadErrorCode, OpenAIUpstreamHTTP2StreamErrorCode,
		OpenAIUpstreamStreamTruncatedCode, OpenAIStreamTimeoutCode:
		return true
	}

	if openAIStreamBalanceFailure(payload) {
		return true
	}
	if isOpenAIUpstreamAccessStateError(message, payload) {
		return true
	}
	switch openAIStreamFailedEventSemanticStatus(payload, message) {
	case http.StatusForbidden:
		return openAIStream403AccountFailure(payload, message) || openAIStream403TransientForbidden(payload, message)
	case http.StatusUnauthorized, http.StatusTooManyRequests, 529:
		return true
	}
	if isOpenAITransientProcessingError(http.StatusBadRequest, message, payload) {
		return true
	}
	combined := strings.ToLower(strings.TrimSpace(message + " " + openAIStreamErrorField(payload, "message").String()))
	return strings.Contains(combined, "temporary") ||
		strings.Contains(combined, "try again") ||
		strings.Contains(combined, "please retry")
}

// wrappedStatus is the status validated with the original SSE event by the reader.
func (s *OpenAIGatewayService) handleOpenAIStreamTerminalAccountSideEffectsForFrame(c *gin.Context, account *Account, payload []byte, message string, headers http.Header, canonicalModel string, wrappedStatus int) (int, bool) {
	// The relay's upstream credentials do not describe this account's health,
	// regardless of whether client output has already been committed.
	if wrappedStatus == http.StatusUnauthorized || wrappedStatus == http.StatusForbidden {
		return wrappedStatus, false
	}
	return s.handleOpenAIStreamTerminalAccountSideEffects(c, account, payload, message, headers, canonicalModel)
}

func (s *OpenAIGatewayService) handleOpenAIStreamTerminalAccountSideEffects(c *gin.Context, account *Account, payload []byte, message string, headers http.Header, canonicalModel ...string) (int, bool) {
	ctx := context.Background()
	if c != nil && c.Request != nil {
		ctx = c.Request.Context()
	}
	return s.handleOpenAIStreamTerminalAccountSideEffectsWithContext(ctx, c, account, payload, message, headers, canonicalModel...)
}

func (s *OpenAIGatewayService) handleOpenAIStreamTerminalAccountSideEffectsWithContext(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	payload []byte,
	message string,
	headers http.Header,
	canonicalModel ...string,
) (int, bool) {
	statusCode := openAIStreamFailureStatus(payload, message)
	if isOpenAIStateRejection(payload, message) {
		return statusCode, false
	}
	if statusCode != http.StatusTooManyRequests && openAIStreamBalanceFailure(payload) {
		model := firstNonEmpty(canonicalModel...)
		if model == "" {
			model = firstNonEmpty(gjson.GetBytes(payload, "model").String(), gjson.GetBytes(payload, "response.model").String())
		}
		return statusCode, s.handleOpenAIAccountUpstreamError(ctx, account, statusCode, headers, payload, model)
	}
	switch statusCode {
	case http.StatusServiceUnavailable:
		if s != nil && s.rateLimitService != nil {
			stateCtx, cancel := openAIAccountStateContext(ctx)
			defer cancel()
			_, applied := s.rateLimitService.applyConfiguredModelCooldown(stateCtx, account, statusCode, payload, firstNonEmpty(canonicalModel...))
			return statusCode, applied
		}
		return statusCode, false
	case http.StatusForbidden:
		if !openAIStream403AccountFailure(payload, message) {
			return statusCode, false
		}
		fallthrough
	case http.StatusUnauthorized, http.StatusTooManyRequests, 529:
		model := firstNonEmpty(canonicalModel...)
		if model == "" {
			model = firstNonEmpty(gjson.GetBytes(payload, "model").String(), gjson.GetBytes(payload, "response.model").String())
		}
		accountHeaders := headers
		if statusCode == http.StatusTooManyRequests {
			// 普通模型的流式 429 不能继承外层 HTTP 200 的全局 quota 快照；
			// 只有 OAuth/SetupToken 的 Spark 配额 429 才需要保留 headers 读取明确的 5h/7d reset。
			accountHeaders = openAIWSSemantic429Headers(account, model, headers)
		}
		return statusCode, s.handleOpenAIAccountUpstreamError(ctx, account, statusCode, accountHeaders, payload, model)
	default:
		return statusCode, false
	}
}

func openAIStreamFailedEventRetryableOnSameAccount(account *Account, payload []byte, message string) bool {
	if account == nil {
		return false
	}
	// 容量降载是请求级信号，不是账号级故障：上游只是让本次请求稍后再试。
	// 换账号并不改变被降载的因素（客户端身份、模型容量都与账号无关），
	// 只会让单个请求把整池账号逐个消耗掉，最终仍以同一个错误告终。
	// 因此先在同一账号上做有界重试，用尽后才按常规流程切号。
	if isOpenAIUpstreamCapacityShedEvent(payload) {
		return true
	}
	if !account.IsPoolMode() {
		return false
	}
	semanticStatus := openAIStreamFailedEventSemanticStatus(payload, message)
	return account.IsPoolModeRetryableStatus(semanticStatus) ||
		isOpenAITransientProcessingError(http.StatusBadRequest, message, payload)
}

func (s *OpenAIGatewayService) recordOpenAIStreamUpstreamError(
	c *gin.Context,
	account *Account,
	passthrough bool,
	upstreamRequestID string,
	kind string,
	payload []byte,
	message string,
	validatedWrappedStatus ...int,
) string {
	message = sanitizeUpstreamErrorMessage(strings.TrimSpace(message))
	if message == "" {
		message = "OpenAI upstream response failed"
	}
	statusCode, category := openAIStreamFailureStatusAndCategory(kind, payload, message, validatedWrappedStatus...)
	stateFamily := string(openAIStateRejection(payload, message).Family)
	if kind == "terminal_rejection" {
		ctx := context.Background()
		if c != nil && c.Request != nil {
			ctx = c.Request.Context()
		}
		// Classify first, then fail closed before either message or detail can
		// enter persistent ops records.
		payload = redactOpenAITerminalOpsSensitiveBody(ctx, s.accountRepo, account, payload)
		message = string(redactOpenAITerminalOpsSensitiveBody(ctx, s.accountRepo, account, []byte(message)))
	}
	detail := ""
	if len(payload) > 0 && s != nil && s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
		detail = string(payload)
	}
	if c != nil {
		setOpsUpstreamError(c, statusCode, message, detail)
		event := OpsUpstreamErrorEvent{
			ProxyID:            opsUpstreamProxyID(account),
			ProxyName:          opsUpstreamProxyName(account),
			Platform:           PlatformOpenAI,
			UpstreamStatusCode: statusCode,
			UpstreamRequestID:  strings.TrimSpace(upstreamRequestID),
			Passthrough:        passthrough,
			Kind:               kind,
			Message:            message,
			ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
			Detail:             detail,
		}
		if account != nil {
			event.Platform = account.Platform
			event.AccountID = account.ID
			event.AccountName = account.Name
		}
		event.StateFamily = stateFamily
		event.ResilienceCategory = string(category)
		appendOpsUpstreamError(c, event)
	}
	return message
}

func (s *OpenAIGatewayService) newOpenAIWrappedStreamFailoverError(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	passthrough bool,
	upstreamRequestID string,
	payload []byte,
	message string,
	canonicalModel string,
	headers http.Header,
	wrappedStatus int,
) (result *UpstreamFailoverError) {
	defer func() {
		if result != nil && c != nil && c.Request != nil {
			result.UpstreamRecoveryHint = resilience.StateFrom(c.Request.Context()).UpstreamRecoveryHint()
		}
	}()
	if wrappedStatus < http.StatusBadRequest || wrappedStatus > 599 || account == nil || IsResponseCommitted(c) {
		return nil
	}
	// M3 owns the raw rejection evidence privately, including aggregate exits.
	// Defer before generic ops recording can persist echoed ciphertext.
	if wrappedStatus == http.StatusBadRequest {
		if deferred := deferOpenAIM3ToForward(c, account, payload, message, wrappedStatus, wrappedStatus); deferred != nil {
			return deferred
		}
	}
	if message = sanitizeUpstreamErrorMessage(strings.TrimSpace(message)); message == "" {
		message = "OpenAI upstream response failed"
	}
	classificationBody := openAIWrappedUpstreamErrorClassificationBody(payload)
	classificationMessage := firstNonEmpty(extractOpenAISSEErrorMessage(classificationBody), message)
	wrappedForbidden := wrappedStatus == http.StatusUnauthorized || wrappedStatus == http.StatusForbidden
	if wrappedStatus != http.StatusBadRequest && !wrappedForbidden &&
		!s.shouldFailoverOpenAIUpstreamResponse(account, wrappedStatus, classificationMessage, classificationBody) {
		return nil
	}

	shouldDisable := false
	// The relay accepted our key. Wrapped 401/403 errors describe its own
	// upstream credentials, so they must bypass local credential/403 penalties.
	if wrappedStatus != http.StatusBadRequest && !wrappedForbidden {
		shouldDisable = s.handleOpenAIAccountUpstreamError(ctx, account, wrappedStatus, headers, classificationBody, canonicalModel)
	}

	message = s.recordOpenAIStreamUpstreamError(c, account, passthrough, upstreamRequestID, "failover", classificationBody, classificationMessage, wrappedStatus)
	retryableOnSameAccount := wrappedStatus != http.StatusBadRequest && !wrappedForbidden &&
		!shouldDisable && account.IsPoolMode() && (account.IsPoolModeRetryableStatus(wrappedStatus) || isOpenAITransientProcessingError(wrappedStatus, message, classificationBody))
	classificationHeaders := headers
	if wrappedStatus == http.StatusTooManyRequests {
		classificationHeaders = nil
	}
	var failoverErr *UpstreamFailoverError
	if wrappedForbidden {
		failoverErr = annotateUpstreamFailoverAccount(&UpstreamFailoverError{
			StatusCode:      wrappedStatus,
			ResponseHeaders: headers.Clone(),
			ResponseBody:    classificationBody,
		}, account)
	} else {
		failoverErr = s.newOpenAIAccountFailoverErrorWithClassificationHeaders(
			account, wrappedStatus, headers, classificationHeaders, classificationBody, message, shouldDisable, retryableOnSameAccount,
		)
	}
	failoverErr.WrappedStatus = wrappedStatus
	s.applyOpenAIStreamForbiddenSoftCooldown(c, account, failoverErr, classificationBody, classificationMessage, canonicalModel)
	// Only M3 consumes the original 400 wrapper. Other statuses must retain
	// the same decoded body for both HTTP routing and downstream classification.
	if wrappedStatus == http.StatusBadRequest {
		failoverErr.ResponseBody = append([]byte(nil), payload...)
	}
	return failoverErr
}

func (s *OpenAIGatewayService) newOpenAIStreamFailoverError(
	c *gin.Context,
	account *Account,
	passthrough bool,
	upstreamRequestID string,
	payload []byte,
	message string,
	responseHeaders ...http.Header,
) *UpstreamFailoverError {
	return s.newOpenAIStreamFailoverErrorWithModel(c, account, passthrough, upstreamRequestID, payload, message, "", responseHeaders...)
}

func (s *OpenAIGatewayService) newOpenAIStreamFailoverErrorWithModel(
	c *gin.Context,
	account *Account,
	passthrough bool,
	upstreamRequestID string,
	payload []byte,
	message string,
	canonicalModel string,
	responseHeaders ...http.Header,
) (result *UpstreamFailoverError) {
	defer func() {
		if result != nil && c != nil && c.Request != nil {
			result.UpstreamRecoveryHint = resilience.StateFrom(c.Request.Context()).UpstreamRecoveryHint()
		}
	}()
	message = sanitizeUpstreamErrorMessage(strings.TrimSpace(message))
	if message == "" {
		message = "OpenAI stream disconnected before completion"
	}
	var headers http.Header
	if len(responseHeaders) > 0 && responseHeaders[0] != nil {
		headers = responseHeaders[0].Clone()
	}
	if deferred := deferOpenAIM3ToForward(c, account, payload, message, openAIStreamFailedEventSemanticStatus(payload, message), 0); deferred != nil {
		return deferred
	}
	statusCode, shouldDisable := s.handleOpenAIStreamTerminalAccountSideEffects(c, account, payload, message, headers, canonicalModel)
	// 流内 failed 事件承载于 HTTP 200；使用事件的语义状态更新账号健康，
	// 再由 failover 引擎按 StatusCode/RetryableOnSameAccount 决定恢复策略。
	message = s.recordOpenAIStreamUpstreamError(c, account, passthrough, upstreamRequestID, "failover", payload, message)
	errType := "upstream_error"
	if statusCode == http.StatusTooManyRequests {
		errType = "rate_limit_error"
	}
	body, _ := json.Marshal(gin.H{
		"error": gin.H{
			"type":    errType,
			"message": message,
		},
	})
	retryableOnSameAccount := openAIStreamFailedEventRetryableOnSameAccount(account, payload, message)
	// 流终止事件承载在 HTTP 200 内，外层响应头描述的是成功流状态，而不是语义上的
	// 429 事件。仅在配额分类时忽略这些头；故障转移错误仍保留它们，使 Retry-After
	// 和请求 ID 能继续传递给后续处理。
	classificationHeaders := headers
	if statusCode == http.StatusTooManyRequests {
		classificationHeaders = nil
	}
	failoverErr := s.newOpenAIAccountFailoverErrorWithClassificationHeaders(account, statusCode, headers, classificationHeaders, payload, message, shouldDisable, retryableOnSameAccount)
	s.applyOpenAIStreamForbiddenSoftCooldown(c, account, failoverErr, payload, message, canonicalModel)
	if failoverErr.IsCredentialFailure() || failoverErr.RequestScopedTransient || openAIStreamBalanceFailure(payload) {
		return failoverErr
	}
	// Preserve the existing generic envelope for unclassified stream failures;
	// only typed access/capacity/balance failures need the original payload downstream.
	failoverErr.ResponseBody = body
	return failoverErr
}

func (s *OpenAIGatewayService) applyOpenAIStreamForbiddenSoftCooldown(
	c *gin.Context,
	account *Account,
	failoverErr *UpstreamFailoverError,
	payload []byte,
	message string,
	canonicalModel string,
) {
	forbidden := failoverErr.WrappedStatus == http.StatusUnauthorized || failoverErr.WrappedStatus == http.StatusForbidden
	if failoverErr.WrappedStatus == 0 {
		forbidden = openAIStream403TransientForbidden(payload, message)
	}
	if !forbidden || c == nil || IsResponseCommitted(c) {
		return
	}
	// Relay authentication statuses do not override a rejection of this request.
	// payload is already the decoded classification body on the wrapped path.
	if failoverErr.WrappedStatus != 0 && openAIStreamRequestRejected(payload, message) {
		failoverErr.Scope = GatewayFailureScopeRequest
		failoverErr.NextAccountAction = NextAccountStop
		return
	}
	failoverErr.Reason = OpenAIStreamForbiddenReason
	failoverErr.Scope = GatewayFailureScopeRequest
	failoverErr.RetryableOnSameAccount = false
	failoverErr.RequestScopedTransient = false
	model := firstNonEmpty(canonicalModel, gjson.GetBytes(payload, "model").String(), gjson.GetBytes(payload, "response.model").String())
	if s != nil && account != nil && account.Platform == PlatformOpenAI && account.Type == AccountTypeAPIKey &&
		resilience.Current().FailureOn() && openAIStreamForbiddenCooldownEvidence(payload, failoverErr.WrappedStatus) {
		decision := s.recordOpenAIAccountModelTransientFailure(account, model, time.Now())
		eventCtx := context.Background()
		if c != nil && c.Request != nil {
			eventCtx = c.Request.Context()
		}
		logger.FromContext(eventCtx).Info("resilience.forbidden_cooldown",
			zap.Int64("account_id", account.ID),
			zap.Int64("group_id", getOpenAIGroupIDFromContext(c)),
			zap.String("model", openAIAccountModelTransientModel(model)),
			zap.Int("failure_streak", decision.FailureStreak),
			zap.Int64("cooldown_ms", decision.Cooldown.Milliseconds()),
		)
	}
}

// Free-form permission messages still switch accounts, but cannot establish
// account-wide model health. Only structured relay evidence records a cooldown.
func openAIStreamForbiddenCooldownEvidence(payload []byte, wrappedStatus int) bool {
	if wrappedStatus == http.StatusUnauthorized || wrappedStatus == http.StatusForbidden {
		return true
	}
	if !gjson.ValidBytes(payload) {
		return false
	}
	for _, path := range openAIStreamErrorStatusPaths {
		status := gjson.GetBytes(payload, path)
		if status.Type == gjson.Number && status.Num == http.StatusForbidden {
			return true
		}
	}
	root := gjson.ParseBytes(payload)
	for _, errObject := range []gjson.Result{root.Get("response.error"), root.Get("error"), root} {
		code := errObject.Get("code")
		if code.Type == gjson.String && code.Str == "upstream_error" && !errObject.Get("type").Exists() {
			return true
		}
	}
	return false
}

// nonStreamingTerminalFailureFailover applies the streaming path's terminal-event
// verdict to a stream=false request whose upstream answered with SSE anyway
// (other XY2API-compatible relay instances and several OpenAI-compatible upstreams do this).
//
// Both handleSSEToJSON and handlePassthroughSSEToJSON collapsed every terminal
// `response.failed` / `error` frame into writeOpenAINonStreamingProtocolError, a
// fixed 502. The streaming readers sitting a few hundred lines away classify the
// very same frame with openAIStreamFailedEventShouldFailover /
// openAIStreamErrorEventShouldFailover and return an UpstreamFailoverError, so an
// upstream capacity error switched accounts when stream=true and was handed to the
// caller verbatim when stream=false — with other schedulable accounts still in the
// pool. Same event, same upstream, opposite outcome, decided only by a request flag
// the upstream never saw.
//
// Dispatching on terminalType keeps the two verdicts distinct exactly as the
// streaming readers do: a bare `error` frame goes through the conservative
// classifier that fails over only on positively transient markers, while
// `response.failed` uses the fuller one.
//
// Replay is safe here because the body was fully buffered by
// ReadUpstreamResponseBody and this runs before any semantic byte is written.
// Whether a failover actually happens stays the handler's call:
// openAIForwardMayFailover compares OpenAICompactKeepaliveAdjustedWrittenSize
// against its pre-Forward snapshot, so a request that already emitted output is
// refused there (#3887). This function only declines to propose failover once the
// service has explicitly committed a response, and never re-implements the
// keepalive accounting — a second copy of that rule would drift from the handler's.
//
// A nil account means there is nothing to fail over from: newOpenAIStreamFailoverError
// records ops attribution and account health against it, so those callers keep the
// protocol-error behaviour.
func (s *OpenAIGatewayService) nonStreamingTerminalFailureFailover(
	c *gin.Context,
	resp *http.Response,
	account *Account,
	passthrough bool,
	terminalType, sseEvent string,
	payload []byte,
	message string,
	canonicalModel ...string,
) *UpstreamFailoverError {
	path := "native_sse"
	if passthrough {
		path = "passthrough_sse"
	}
	wrappedStatus, wrapped, malformed := openAIWrappedUpstreamErrorStatus(sseEvent, payload)
	if malformed {
		ctx := context.Background()
		if c != nil && c.Request != nil {
			ctx = c.Request.Context()
		}
		logOpenAIWrappedErrorMalformed(ctx, account, "nonstreaming_sse")
		if account == nil || IsResponseCommitted(c) {
			return nil
		}
		upstreamRequestID := ""
		if resp != nil {
			upstreamRequestID = strings.TrimSpace(resp.Header.Get("x-request-id"))
		}
		return s.newOpenAIStreamFailoverErrorWithModel(c, account, passthrough, upstreamRequestID, nil, openAIMalformedWrappedErrorMessage, firstNonEmpty(canonicalModel...))
	}
	if account == nil || IsResponseCommitted(c) {
		return nil
	}
	captureOpenAIStateRejection(c, account, payload, message, path, false, nil, wrappedStatus)
	if wrapped {
		ctx := context.Background()
		if c != nil && c.Request != nil {
			ctx = c.Request.Context()
		}
		var headers http.Header
		upstreamRequestID := ""
		if resp != nil {
			headers = resp.Header
			upstreamRequestID = strings.TrimSpace(resp.Header.Get("x-request-id"))
		}
		return s.newOpenAIWrappedStreamFailoverError(ctx, c, account, passthrough, upstreamRequestID, payload, message, firstNonEmpty(canonicalModel...), headers, wrappedStatus)
	}
	if deferred := deferOpenAIM3ToForward(c, account, payload, message, openAIStreamFailedEventSemanticStatus(payload, message, wrappedStatus), wrappedStatus); deferred != nil {
		return deferred
	}
	shouldFailover := openAIStreamFailedEventShouldFailover(payload, message)
	if terminalType == "error" {
		shouldFailover = openAIStreamErrorEventShouldFailover(payload, message)
	}
	if !shouldFailover {
		return nil
	}
	var headers http.Header
	upstreamRequestID := ""
	if resp != nil {
		headers = resp.Header
		upstreamRequestID = strings.TrimSpace(resp.Header.Get("x-request-id"))
	}
	return s.newOpenAIStreamFailoverErrorWithModel(c, account, passthrough, upstreamRequestID, payload, message, firstNonEmpty(canonicalModel...), headers)
}

func (s *OpenAIGatewayService) handleStreamingResponsePassthrough(
	ctx context.Context,
	resp *http.Response,
	c *gin.Context,
	account *Account,
	startTime time.Time,
	originalModel string,
	mappedModel string,
) (*openaiStreamingResultPassthrough, error) {
	return s.handleStreamingResponsePassthroughWithReasoning(ctx, resp, c, account, startTime, originalModel, mappedModel, "")
}

func (s *OpenAIGatewayService) handleStreamingResponsePassthroughWithReasoning(
	ctx context.Context,
	resp *http.Response,
	c *gin.Context,
	account *Account,
	startTime time.Time,
	originalModel string,
	mappedModel string,
	reasoningEffort string,
) (schedResult *openaiStreamingResultPassthrough, schedErr error) {
	shadow := resilience.OpaqueClassifierTurnFrom(ctx)
	beginResponsesSourceObservation(c)
	usageSource := "missing"
	responsesObserved := false
	var currentTerminal, observedTerminal OpenAIResponsesTerminal
	defer func() {
		if !responsesObserved {
			return
		}
		if schedResult != nil {
			schedResult.ResponseFactsKnown, schedResult.UsagePresent, schedResult.UsageSource = true, usageSource != "missing", usageSource
			schedResult.TerminalSeen, schedResult.TerminalValid, schedResult.ResponseBodyKind = observedTerminal.Seen, observedTerminal.Valid, "sse"
		}
		noteOpenAIResponsesFacts(c, account, usageSource, observedTerminal, "sse")
	}()

	schedCapture := currentSchedAttempt(ctx)
	defer func() {
		if schedResult != nil {
			schedCapture.noteUsage(schedResult.usage)
		}
		schedCapture.noteError(schedErr)
	}()
	failureModel := firstNonEmpty(mappedModel, canonicalOpenAIAccountSchedulingModel(account, originalModel))
	preludeTrace := beginOpenAIPreludeTrace(ctx, resilience.Current().NativePreludeWhitelistOn())
	observer := upstreamResponseModelObserverFromContext(c)
	if observer == nil {
		observer = beginUpstreamResponseModelObservation(c)
	}
	writeOpenAIPassthroughResponseHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)

	// SSE headers
	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	if v := resp.Header.Get("x-request-id"); v != "" {
		c.Header("x-request-id", v)
	}

	w := c.Writer
	flusher, ok := w.(http.Flusher)
	if !ok {
		return nil, errors.New("streaming not supported")
	}

	responsesEOF := false
	usage := &OpenAIUsage{}
	tailMetered := false
	var tailEvidence openAIStreamTailEvidence
	imageCounter := newOpenAIImageOutputCounter()
	var firstTokenMs *int
	responseID := ""
	responseCreatedAt := int64(0)
	nextFailureSequence := int64(0)
	ttftMode := s.openAITTFTMode(ctx)
	clientDisconnected := false
	sawDone := false
	sawTerminalEvent := false
	sawFailedEvent := false
	sawBareError := false
	sawResponseFailed := false
	terminalEventType := ""
	capacityFailoverSuppressedLogged := false
	failedMessage := ""
	semanticOutputSeen := false
	clientOutputStarted := false
	clientSawSemanticOutput := false
	attemptStagedBlankPlaceholder := false
	eventHasBlankPlaceholder := false
	codexFailureTerminal := account != nil && account.Platform == PlatformOpenAI
	failureDelivered := false
	suppressCurrentEvent := false
	responseFailedPending := false
	var bareErrorPayload []byte
	bareErrorWrappedStatus := 0
	var shadowBare, shadowBareOutput, shadowBareLegacy bool
	if shadow != nil && codexFailureTerminal {
		defer func() {
			if shadowBare && sawBareError && !sawResponseFailed {
				observeOpenAISSETerminalRejection(shadow, account, resp, "error", bareErrorWrappedStatus,
					bareErrorPayload, shadowBareOutput, shadowBareLegacy)
			}
		}()
	}
	bareErrorAccountSideEffectsPending := false
	upstreamRequestID := strings.TrimSpace(resp.Header.Get("x-request-id"))
	// The first-output stage keeps the leading events until the first visible
	// output, so a failure without output can still fail over safely. It is
	// the bounded stage of the native path (8 MiB, spilled to an unlinked
	// temporary file past 64 KiB).
	pendingStage := newDefaultOpenAIFirstOutputStage()
	defer func() {
		if err := pendingStage.Close(); err != nil {
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI passthrough] first-output staging cleanup failed: account=%d error=%v", account.ID, err)
		}
	}()
	// xy2api resilience (W1.2): stream.strict_terminal adds the first-output
	// deadline and the stall check of the native path. The read loop then
	// writes the pre-output heartbeats itself, so a failed heartbeat is seen
	// as a departed client (PM7).
	guarded := resilience.Current().StrictTerminalOn()
	firstOutputTimeout := time.Duration(0)
	var firstOutputPlan resilience.TimeoutPlan
	if guarded && account != nil && account.Platform == PlatformOpenAI {
		firstOutputTimeout, firstOutputPlan = s.openAIFirstOutputPlanFor(ctx, account.ID, originalModel, reasoningEffort, startTime)
	}

	// ── 首个可见输出之前的下游 keepalive ──────────────────────────────────
	//
	// 与 Forward 路径同源的问题。openai_gateway_response_handling.go 里那句注释
	// 说得最清楚：
	//
	//   "Track downstream writes separately from upstream reads: pre-output
	//    failover can buffer response.created / response.in_progress, so
	//    keepalive must be based on downstream idle time."
	//
	// 上面的 pendingLines 正是同一种缓冲：首个可见输出到来之前，下游【一个字节
	// 都收不到】—— 连 HTTP 响应头都不会提交（gin 的 ResponseWriter 直到首次写入
	// 才发送 header）。Forward 路径为此加了心跳，透传路径漏了。
	//
	// 推理模型在首个可见输出前思考数百秒是常态，于是中间层代理会按空闲超时把
	// 连接判死。这不是假设：某生产部署实测 12 小时内 44 个 /v1/responses 请求在
	// 600~900s 才产出首个可见输出（每个 3~5 万 output token，上游其实算完了），
	// 全部被中间 nginx 的 proxy_read_timeout(600s) 判超时回 504，用户一个字没拿到。
	//
	// 按入站客户端选择的心跳（Codex 为完整 SSE ping）同时做到三件事：
	//   1. 提交 HTTP 响应头，让下游知道连接活着；
	//   2. 刷新中间层的空闲超时（proxy_read_timeout 衡量的是两次读之间的间隔，
	//      不是请求总时长），长推理因此不再被误杀；
	//   3. 不写出任何 pendingLines、不泄露账号相关的头，
	//      且心跳字节已由 OpenAICompactKeepaliveAdjustedWrittenSize 排除，
	//      所以 pre-output failover 的能力完全不受影响（#3887 的记账在此复用）。
	//
	// 用带所选心跳帧的 startSSEKeepalive：compact 入口会检查
	// compact 标记，而这里是普通 /v1/responses 透传。走到这一行时上游已回
	// text/event-stream、SSE 响应头也已设好，处于流式上下文是确定的。
	stopKeepalive := func() {}
	heartbeatFrame := responsesPreOutputHeartbeatFrame(c)
	keepaliveInterval := time.Duration(0)
	if s.cfg != nil && s.cfg.Gateway.StreamKeepaliveInterval > 0 {
		keepaliveInterval = time.Duration(s.cfg.Gateway.StreamKeepaliveInterval) * time.Second
	}
	lastKeepaliveWrite := openAIKeepaliveLastWrite(c)
	if keepaliveInterval > 0 && !guarded {
		stopKeepalive = startSSEKeepalive(c, keepaliveInterval, keepaliveInterval, heartbeatFrame, "")
	}
	// 任何返回路径都要停拍。Stop 与心跳 goroutine 之间有互斥锁，
	// 返回后不会再有字节写出。
	defer stopKeepalive()
	// flushPending 表示已写入但未到 SSE 空行边界的脏状态；defer 兜底函数退出前的残留，断连后不再 Flush。
	flushPending := false
	pendingSSEEventType := ""
	pendingSSEEventLine := ""
	flushPendingOutput := func() {
		if clientDisconnected || !flushPending {
			return
		}
		flusher.Flush()
		flushPending = false
	}
	defer flushPendingOutput()
	writePendingLines := func() bool {
		if pendingStage.closed {
			return true
		}
		if err := pendingStage.CommitTo(w); err != nil {
			clientDisconnected = true
			cancelSchedClient(c)
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI passthrough] Client disconnected during streaming, continue draining upstream for usage: account=%d", account.ID)
			return false
		}
		return true
	}
	discardPendingLines := func() error {
		if !pendingStage.closed {
			if err := pendingStage.Reset(); err != nil {
				return err
			}
		}
		return nil
	}
	ensureResponseFailedTerminal := func() {
		if !sawBareError || sawResponseFailed || failureDelivered {
			return
		}
		if bareErrorAccountSideEffectsPending {
			s.handleOpenAIStreamFailureAfterOutput(ctx, c, account, resp, bareErrorPayload, failedMessage, failureModel, bareErrorWrappedStatus)
			bareErrorAccountSideEffectsPending = false
		}
		if clientDisconnected || !writePendingLines() {
			return
		}
		stopKeepalive()
		if !claimOpenAIResponsesTerminal(c) {
			return
		}
		clientErrorPayload := openAIResponsesFailureSource(bareErrorPayload, usage, responseCreatedAt, nextFailureSequence)
		if rewritten, changed := sanitizeOpenAICapacityShedErrorCodeForClient(clientErrorPayload); changed {
			clientErrorPayload = rewritten
		}
		if _, err := fmt.Fprint(w, buildOpenAIResponseFailedSSEForClient(ctx, c, responseID, originalModel, clientErrorPayload, failedMessage)); err != nil {
			clientDisconnected = true
			cancelSchedClient(c)
			return
		}
		clientOutputStarted = true
		failureDelivered = true
		flushPending = true
		flushPendingOutput()
	}

	relayLive := newRelayLiveness(ctx, account)
	scanner := bufio.NewScanner(newOpenAIRelayKeepaliveFilter(resp.Body, relayLive))
	maxLineSize := defaultMaxLineSize
	if s.cfg != nil && s.cfg.Gateway.MaxLineSize > 0 {
		maxLineSize = s.cfg.Gateway.MaxLineSize
	}
	scanBuf := getSSEScannerBuf64K()
	scanner.Buffer(scanBuf[:0], maxLineSize)
	// A read pump owns the buffer once started and returns it itself.
	releaseScanBuf := true
	defer func() {
		if releaseScanBuf {
			putSSEScannerBuf64K(scanBuf)
		}
	}()
	documentScanner := newOpenAISSEJSONDocumentScanner(scanner)

	needModelReplace := strings.TrimSpace(originalModel) != "" && strings.TrimSpace(mappedModel) != "" && strings.TrimSpace(originalModel) != strings.TrimSpace(mappedModel)
	cleanEOF := false
	resultWithUsage := func() *openaiStreamingResultPassthrough {
		if a := openAIParentTerminalFrom(c); a != nil && clientDisconnected {
			a.invalid = true
		}
		return &openaiStreamingResultPassthrough{
			TerminalSeen:     observedTerminal.Seen,
			TerminalValid:    observedTerminal.Valid,
			usage:            usage,
			firstTokenMs:     schedFirstEvent(c, startTime, relayLive.firstTokenMs(firstTokenMs, startTime, ttftMode)),
			responseID:       responseID,
			imageCount:       imageCounter.Count(),
			imageOutputSizes: imageCounter.Sizes(),
			clientSawOutput:  clientSawSemanticOutput,
			upstreamAccepted: !sawFailedEvent && (openAIM3TerminalAccepted(terminalEventType, semanticOutputSeen) || cleanEOF && semanticOutputSeen),
		}
	}

	streamInterval := time.Duration(0)
	if s.cfg != nil && s.cfg.Gateway.StreamDataIntervalTimeout > 0 {
		streamInterval = time.Duration(s.cfg.Gateway.StreamDataIntervalTimeout) * time.Second
	}
	reqCtx := ctx
	if c != nil && c.Request != nil {
		reqCtx = c.Request.Context()
	}
	// Before the first output a client that leaves ends the attempt: the
	// upstream context is detached, so close the body (review P0).
	stopPreludeCancel := func() bool { return false }
	if guarded {
		stopPreludeCancel = context.AfterFunc(reqCtx, func() {
			defer resilience.RecoverCollabWorker()
			_ = resp.Body.Close()
		})
		defer func() {
			if stopPreludeCancel() && reqCtx.Err() != nil {
				_ = resp.Body.Close()
			}
		}()
	}
	firstOutputSeen := false
	// eventOpen tracks an SSE event whose lines are still arriving; a comment
	// outside one is passed through with its closing blank line.
	eventOpen, skipBlank := false, false
	lastLineWritten := ""
	// writeHeartbeat writes a complete heartbeat while the opening is staged: it commits
	// 200 but is no output; a failed write means the client left (PM7).
	writeHeartbeat := func(frame string, refreshClock bool) {
		if clientDisconnected {
			return
		}
		_, err := writeOpenAIStreamKeepalive(c, w, []byte(frame), refreshClock)
		if err != nil {
			clientDisconnected = true
			cancelSchedClient(c)
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI passthrough] Client disconnected during heartbeat: account=%d", account.ID)
			return
		}
		flusher.Flush()
	}
	var retResult *openaiStreamingResultPassthrough
	var retErr error
	passthroughReturn := func(result *openaiStreamingResultPassthrough, err error) passthroughLineStep {
		retResult, retErr = result, err
		return passthroughLineReturn
	}

	// processLine handles one upstream line; the drivers below feed it from
	// the scanner directly or, with the deadline or stall check, from a read
	// pump.
	processResponseLine := func(line string) passthroughLineStep {
		lineHasValidOutput := false
		if guarded && !clientOutputStarted {
			if err := reqCtx.Err(); err != nil {
				return passthroughReturn(resultWithUsage(), fmt.Errorf("stream usage incomplete: %w", err))
			}
			// Upstream comments are heartbeats: passed through at once
			// instead of staged with the opening (review R2-P1③).
			if strings.HasPrefix(line, ":") {
				writeHeartbeat(line+"\n\n", false)
				skipBlank = !eventOpen
				return passthroughLineContinue
			}
			if line == "" && skipBlank {
				skipBlank = false
				return passthroughLineContinue
			}
		}
		skipBlank = false
		eventOpen = line != ""
		if eventType, ok := extractOpenAISSEEventLine(line); ok {
			pendingSSEEventType = eventType
			pendingSSEEventLine = line
			eventType = strings.TrimSpace(eventType)
			suppressCurrentEvent = codexFailureTerminal && (eventType == "error" || (sawBareError && !sawResponseFailed && eventType != "response.failed"))
		}
		lineStartsClientOutput := false
		forceFlushFailedEvent := false
		restoreFailureEventLine := false
		if data, ok := extractOpenAISSEDataLine(line); ok {
			dataBytes := []byte(data)
			if err := s.observeBackground(c, dataBytes, pendingSSEEventType, true); err != nil {
				return passthroughReturn(resultWithUsage(), err)
			}
			if sequence := gjson.GetBytes(dataBytes, "sequence_number"); sequence.Exists() && sequence.Int() >= nextFailureSequence {
				nextFailureSequence = sequence.Int() + 1
			}
			if at := gjson.GetBytes(dataBytes, "response.created_at"); at.Exists() {
				responseCreatedAt = at.Int()
			}
			trimmedData := strings.TrimSpace(data)
			sourceEventType := effectiveOpenAISSEEventType(dataBytes, pendingSSEEventType)
			if currentTerminal.Valid {
				sourceEventType = currentTerminal.EventType
			}
			if sawFailedEvent && !currentTerminal.Failure {
				s.parseSSEUsageBytesWithType(dataBytes, sourceEventType, usage)
				suppressCurrentEvent = true
				return passthroughLineContinue
			}
			if currentTerminal.Failure && !currentTerminal.Valid {
				s.parseSSEUsageBytesWithType(dataBytes, sourceEventType, usage)
				sawFailedEvent = true
				failedMessage = "Upstream returned an invalid Responses terminal event"
				if currentTerminal.Reason == "malformed_wrapped_error" {
					logOpenAIWrappedErrorMalformed(ctx, account, "passthrough_sse")
					failedMessage = openAIMalformedWrappedErrorMessage
				}
				if !openAIStreamClientOutputStarted(c, clientOutputStarted) {
					return passthroughReturn(resultWithUsage(), s.newOpenAIStreamFailoverErrorWithModel(c, account, true, upstreamRequestID, nil, failedMessage, failureModel, resp.Header))
				}
				sawBareError = true
				bareErrorPayload, _ = json.Marshal(gin.H{"error": gin.H{"type": "server_error", "code": OpenAIUpstreamProtocolErrorCode}, "response": openAIResponsesFailureMetadata(usage, responseCreatedAt)})
				ensureResponseFailedTerminal()
				return passthroughReturn(resultWithUsage(), errors.New(failedMessage))
			}

			if disposition := resilience.ResponsesEventOutputDisposition(sourceEventType, dataBytes); disposition.BlankPlaceholder {
				eventHasBlankPlaceholder = true
			}
			wrappedStatus, wrappedFrame, malformedWrapped := openAIWrappedUpstreamErrorStatus(pendingSSEEventType, dataBytes)
			wrappedPayload := []byte(nil)
			if wrappedFrame {
				wrappedPayload = append([]byte(nil), dataBytes...)
			}
			if malformedWrapped {
				logOpenAIWrappedErrorMalformed(ctx, account, "passthrough_sse")
				if !openAIStreamClientOutputStarted(c, clientOutputStarted) {
					return passthroughReturn(resultWithUsage(), s.newOpenAIStreamFailoverErrorWithModel(c, account, true, upstreamRequestID, nil, openAIMalformedWrappedErrorMessage, mappedModel, resp.Header))
				}
			}
			observeOpenAIPreludeCreated(preludeTrace, sourceEventType)
			commitsOutput := openAIStreamCommitsOutput(pendingSSEEventType, dataBytes, currentTerminal) || backgroundIdentityEvent(c, dataBytes)
			lineHasValidOutput = resilience.ClassifyOutput("", pendingSSEEventType, dataBytes).Valid
			if account == nil || account.Platform != PlatformOpenAI {
				commitsOutput = openAIStreamDataStartsClientOutput(data, sourceEventType)
			}
			observeSchedPayload(c, dataBytes, pendingSSEEventType)
			observer.ObserveOpenAI(dataBytes, sourceEventType)
			if needModelReplace {
				line = s.replaceModelInSSELine(line, mappedModel, originalModel)
				if replacedData, replaced := extractOpenAISSEDataLine(line); replaced {
					dataBytes = []byte(replacedData)
					trimmedData = strings.TrimSpace(replacedData)
				}
			}
			if normalizedData, normalized := normalizeOpenAIResponsesFunctionCallArguments(dataBytes); normalized {
				dataBytes = normalizedData
				trimmedData = strings.TrimSpace(string(normalizedData))
				line = "data: " + string(normalizedData)
			}
			if normalizedData, normalized := normalizeCompletedImageGenerationStatus(dataBytes); normalized {
				dataBytes = normalizedData
				trimmedData = strings.TrimSpace(string(normalizedData))
				line = "data: " + string(normalizedData)
			}
			if trimmedData != "[DONE]" {
				restoredData, restoreErr := restoreOpenAIResponsesNamespacePayload(c, dataBytes)
				if restoreErr != nil {
					return passthroughReturn(resultWithUsage(), fmt.Errorf("restore OpenAI passthrough namespace response: %w", restoreErr))
				}
				restoredData = restoreCodexToolNamesFromSSEContext(c, restoredData, sourceEventType)
				if !bytes.Equal(restoredData, dataBytes) {
					dataBytes = restoredData
					trimmedData = strings.TrimSpace(string(restoredData))
					line = "data: " + string(restoredData)
				}
			}
			eventType := effectiveOpenAISSEEventType(dataBytes, sourceEventType)
			if currentTerminal.Valid {
				eventType = currentTerminal.EventType
			}
			if wrappedFrame && eventType == "proxy.upstream_error" && !openAIStreamClientOutputStarted(c, clientOutputStarted) {
				eventType = "error"
			}
			if resilience.ClassifyStreamEvent("responses", eventType, dataBytes).Kind == resilience.TerminalFailure && !clientOutputStarted {
				if err := discardPendingLines(); err != nil {
					return passthroughReturn(resultWithUsage(), s.newOpenAIStreamFailoverError(c, account, true, upstreamRequestID, nil,
						"OpenAI first-output stage reset failed: "+err.Error()))
				}
				if writer := deliveryWriterFrom(c); writer != nil {
					writer.stream.responses.Store(true)
				}
				restoreFailureEventLine = pendingSSEEventLine != ""
				eventHasBlankPlaceholder = false
			}
			if codexFailureTerminal && sawBareError && !sawResponseFailed && eventType != "response.failed" {
				suppressCurrentEvent = true
			}
			if !capacityFailoverSuppressedLogged && account != nil && account.Platform == PlatformOpenAI &&
				(eventType == "error" || eventType == "response.failed") &&
				openAIStreamClientOutputStarted(c, clientOutputStarted) &&
				isOpenAIUpstreamCapacityShedEvent(dataBytes) {
				logOpenAICapacityFailoverSuppressed(ctx, account, "passthrough_sse", upstreamRequestID, eventType)
				capacityFailoverSuppressedLogged = true
			}
			cyberHit := false
			if currentTerminal.Failure {

				if codexFailureTerminal && eventType == "error" {
					sawBareError = true
					bareErrorPayload = append(bareErrorPayload[:0], dataBytes...)
					bareErrorWrappedStatus = wrappedStatus
					suppressCurrentEvent = true
				} else if codexFailureTerminal && eventType == "response.failed" {
					sawResponseFailed = true
					restoreFailureEventLine = restoreFailureEventLine || (suppressCurrentEvent && pendingSSEEventLine != "")
					suppressCurrentEvent = false
				}
				responseFailedPending = !codexFailureTerminal || eventType == "response.failed"
				failedMessage = extractOpenAISSEErrorMessage(dataBytes)
				if failedMessage == "" {
					failedMessage = "Upstream response failed"
				}
				// response.failed 自带上游已消耗的 usage（input token 通常已扣）；必须先解析
				// 再打 cyber 标记，否则 mark 记到的是解析前的 0，导致流式 cyber 按 0 token 计费
				// 而漏记真实用量。对齐 WS V2 / Chat 流式路径（均先解析 usage 再 Mark）。
				s.parseSSEUsageBytesWithType(dataBytes, eventType, usage)
				if hit, code, msg := detectOpenAICyberPolicy(dataBytes); hit {
					cyberHit = true
					MarkOpsCyberPolicy(c, CyberPolicyMark{
						Code:           code,
						Message:        msg,
						Body:           truncateString(string(dataBytes), 4096),
						UpstreamStatus: http.StatusOK,
						UpstreamInTok:  usage.InputTokens,
						UpstreamOutTok: usage.OutputTokens,
					})
				}
				outputStarted := openAIStreamClientOutputStarted(c, clientOutputStarted)
				if !outputStarted && !cyberHit {
					if compactErr := newOpenAICompactFallbackSignal(c, dataBytes, failedMessage, wrappedStatus); compactErr != nil {
						if shadow != nil {
							observeOpenAISSETerminalRejection(shadow, account, resp, eventType, wrappedStatus, dataBytes, outputStarted, false)
							shadowBare = false
						}
						return passthroughReturn(resultWithUsage(), compactErr)
					}
					if replayErr := newOpenAIWebSearchReplaySignal(c, account, dataBytes, failedMessage, wrappedStatus); replayErr != nil {
						if shadow != nil {
							observeOpenAISSETerminalRejection(shadow, account, resp, eventType, wrappedStatus, dataBytes, outputStarted, false)
							shadowBare = false
						}
						return passthroughReturn(resultWithUsage(), replayErr)
					}
					if repairErr := s.newOpenAIRequestRepairSignal(ctx, c, account, dataBytes, failedMessage, wrappedStatus); repairErr != nil {
						if shadow != nil {
							observeOpenAISSETerminalRejection(shadow, account, resp, eventType, wrappedStatus, dataBytes, outputStarted, opaqueLegacyStreamRepair(repairErr))
							shadowBare = false
						}
						return passthroughReturn(resultWithUsage(), repairErr)
					}
				}
				legacyOpaque := captureOpenAIStateRejection(c, account, dataBytes, failedMessage, "passthrough_sse", outputStarted, nil, wrappedStatus)
				if shadow != nil {
					if codexFailureTerminal && eventType == "error" {
						shadowBare, shadowBareOutput, shadowBareLegacy = true, outputStarted, legacyOpaque
					} else {
						observeOpenAISSETerminalRejection(shadow, account, resp, eventType, wrappedStatus, dataBytes, outputStarted, legacyOpaque)
						shadowBare = false
					}
				}
				if outputStarted && !cyberHit {
					if codexFailureTerminal && eventType == "error" {
						// Wait for the authoritative response.failed before mutating
						// account health; EOF synthesis applies the pending effect.
						bareErrorAccountSideEffectsPending = true
					} else {
						s.handleOpenAIStreamFailureAfterOutput(ctx, c, account, resp, dataBytes, failedMessage, failureModel, wrappedStatus)
						bareErrorAccountSideEffectsPending = false
					}
					if eventType == "response.failed" {
						// The stream cannot be replayed after semantic output. Preserve the
						// terminal event, while making the upstream failure queryable.
						s.recordOpenAIStreamUpstreamError(c, account, true, upstreamRequestID, "stream_failed", dataBytes, failedMessage)
					}
				}
				if !outputStarted {
					if !clientDisconnected {
						if failoverErr := s.failoverOpenAIStreamModelAvailability(ctx, c, account, dataBytes, failedMessage, resp.Header, failureModel, true, wrappedStatus); failoverErr != nil {
							return passthroughReturn(resultWithUsage(), failoverErr)
						}
					}
					if wrappedFrame {
						wrappedMessage := firstNonEmpty(extractOpenAISSEErrorMessage(wrappedPayload), failedMessage)
						if failoverErr := s.newOpenAIWrappedStreamFailoverError(ctx, c, account, true, upstreamRequestID, wrappedPayload, wrappedMessage, failureModel, resp.Header, wrappedStatus); failoverErr != nil && !clientDisconnected {
							return passthroughReturn(resultWithUsage(), failoverErr)
						}
					}
					shouldFailover := false
					if !cyberHit && !wrappedFrame {
						if eventType == "error" {
							shouldFailover = openAIStreamErrorEventShouldFailover(dataBytes, failedMessage)
						} else {
							shouldFailover = openAIStreamFailedEventShouldFailover(dataBytes, failedMessage)
						}
					}
					if shouldFailover && !clientDisconnected {
						return passthroughReturn(resultWithUsage(),
							s.newOpenAIStreamFailoverErrorWithModel(c, account, true, upstreamRequestID, dataBytes, failedMessage, failureModel, resp.Header))
					}
					if !cyberHit && !sawBareError {
						if status, errType, errMsg, matched := applyOpenAIStreamFailedErrorPassthroughRule(c, account.Platform, dataBytes, failedMessage); matched {
							// 命中透传规则也要记录 ops 上游错误事件（对齐 CC/Messages 与
							// antigravity 先例），否则透传命中的 failed 在监控中不可见。
							s.recordOpenAIStreamUpstreamError(c, account, true, upstreamRequestID, "http_error", dataBytes, failedMessage)
							MarkResponseCommitted(c)
							// xy2api resilience (review DELTA-P1-2): after heartbeats
							// committed 200 the rule's error ends the stream as the
							// Responses terminal event instead of a bare JSON body.
							stopKeepalive()
							writeOpenAIStreamRuleError(ctx, c, status, errType, errMsg)
							return passthroughReturn(resultWithUsage(), newUpstreamError("upstream response failed: passthrough rule matched message=", errMsg, opaquestate.DigesterFromContext(ctx)))
						}
					}
				}
				forceFlushFailedEvent = true
				sawFailedEvent = true
			}
			if trimmedData == "[DONE]" {
				sawDone = true
				terminalEventType = "[DONE]"
			}
			if currentTerminal.Seen && currentTerminal.Valid {
				sawTerminalEvent = true
				if trimmedData != "[DONE]" {
					terminalEventType = eventType
				}
			}
			if responseID == "" {
				responseID = extractOpenAIResponseIDFromJSONBytes(dataBytes)
			}
			imageCounter.AddSSEData(dataBytes)
			if sanitizedData, sanitized := sanitizeOpenAIResponseFailedEventForClient(
				dataBytes,
				eventType,
				openAIStreamClientOutputStarted(c, clientOutputStarted),
			); sanitized {
				dataBytes = sanitizedData
				trimmedData = strings.TrimSpace(string(sanitizedData))
				line = "data: " + string(sanitizedData)
			}
			if trimmedData != "[DONE]" && !openAIStreamEventTypeIsTerminal(eventType) {
				semanticOutputSeen = semanticOutputSeen || resilience.ResponsesEventOutputDisposition(eventType, dataBytes).SemanticOutput
			}
			if (eventType == "response.completed" || eventType == "response.done") &&
				!sawFailedEvent && !semanticOutputSeen && !openAIStreamClientOutputStarted(c, clientOutputStarted) && !clientDisconnected &&
				openAIResponsesCompletedEventIsEmpty(dataBytes, usage) {
				return passthroughReturn(resultWithUsage(), newOpenAIResponsesEmptyCompletedFailoverError(c, account, upstreamRequestID))
			}
			lineStartsClientOutput = forceFlushFailedEvent || commitsOutput
			// Content stops the first-output deadline even after a failed
			// heartbeat, so it cannot cut the drain of the usage (PM7).
			firstOutputSeen = firstOutputSeen || lineStartsClientOutput && !suppressCurrentEvent
			if lineStartsClientOutput && !clientOutputStarted {
				releaseOpenAIPrelude(preludeTrace, eventType, dataBytes)
			}
			if firstTokenMs == nil && openAIStreamDataStartsTTFT(trimmedData, eventType, forceFlushFailedEvent, ttftMode) {
				ms := int(time.Since(startTime).Milliseconds())
				firstTokenMs = &ms
				schedFirstEvent(c, startTime, relayLive.firstTokenMs(firstTokenMs, startTime, ttftMode))
			}
			s.parseSSEUsageBytesWithType(dataBytes, eventType, usage)
		}
		if line == "" {
			pendingSSEEventType = ""
			pendingSSEEventLine = ""
			if suppressCurrentEvent {
				suppressCurrentEvent = false
				responseFailedPending = false
				return passthroughLineContinue
			}
		}

		if !clientDisconnected && !failureDelivered && !suppressCurrentEvent {
			if _, dataLine := extractOpenAISSEDataLine(line); dataLine && currentTerminal.Seen && currentTerminal.Valid && !claimOpenAIResponsesTerminal(c) {
				suppressCurrentEvent = true
				return passthroughLineContinue
			}
			if restoreFailureEventLine {
				if clientOutputStarted {
					if _, err := fmt.Fprintln(w, pendingSSEEventLine); err != nil {
						clientDisconnected = true
						cancelSchedClient(c)
						return passthroughLineContinue
					}
					flushPending = true
				} else if _, err := pendingStage.WriteString(pendingSSEEventLine + "\n"); err != nil {
					return passthroughReturn(resultWithUsage(), s.newOpenAIStreamFailoverError(c, account, true, upstreamRequestID, nil,
						"OpenAI first-output failure header staging failed: "+err.Error()))
				}
			}
			wireLine := line + "\n"
			if responsesEOF && line == "" {
				wireLine = ""
			}
			if !clientOutputStarted && !lineStartsClientOutput {
				if _, err := pendingStage.WriteString(wireLine); err != nil {
					message := "OpenAI first-output staging failed"
					if errors.Is(err, errOpenAIFirstOutputStageLimit) {
						message = "OpenAI first-output staging limit exceeded"
					}
					logger.LegacyPrintf("service.openai_gateway", "[OpenAI passthrough] %s: account=%d error=%v", message, account.ID, err)
					failoverErr := s.newOpenAIStreamFailoverError(c, account, true, upstreamRequestID, nil, message)
					failoverErr.SafeToFailoverAfterWrite = true
					return passthroughReturn(resultWithUsage(), failoverErr)
				}
				if eventHasBlankPlaceholder && !attemptStagedBlankPlaceholder {
					markOpenAIBlankPlaceholderStaged(c, account.ID)
					attemptStagedBlankPlaceholder = true
				}
				if data, ok := extractOpenAISSEDataLine(line); ok && resilience.ResponsesEventOutputDisposition(effectiveOpenAISSEEventType([]byte(data), pendingSSEEventType), []byte(data)).Staged {
					resilience.StateFrom(ctx).NotePreludeStaged(startTime)
				}
				if line == "" {
					eventHasBlankPlaceholder = false
				}
				return passthroughLineContinue
			}
			// 真实输出开始，心跳的使命结束。停拍是幂等的，且会与心跳 goroutine
			// 建立 happens-before —— 之后 ResponseWriter 由本循环独占。
			if !clientOutputStarted {
				stopKeepalive()
			}
			if !clientOutputStarted && pendingStage.Buffered() > 0 {
				if !writePendingLines() {
					return passthroughLineContinue
				}
			}
			written, writeErr := io.WriteString(w, wireLine)
			if written == len(wireLine) && writeErr == nil && lineHasValidOutput {
				deliveryWriterFrom(c).noteClassifiedSemanticOutput()
			}
			if written > 0 {
				if data, ok := extractOpenAISSEDataLine(line); ok && resilience.ResponsesEventOutputDisposition(effectiveOpenAISSEEventType([]byte(data), pendingSSEEventType), []byte(data)).SemanticOutput {
					clientSawSemanticOutput = true
				}
			}
			if err := writeErr; err != nil {
				clientDisconnected = true
				cancelSchedClient(c)
				logger.LegacyPrintf("service.openai_gateway", "[OpenAI passthrough] Client disconnected during streaming, continue draining upstream for usage: account=%d", account.ID)
			} else {
				clientOutputStarted = true
				lastLineWritten = line
				// After the first output a departed client no longer stops the
				// upstream; its usage is read to the end (review P0).
				stopPreludeCancel()
				flushPending = true
				if line == "" {
					flushPendingOutput()
				}
			}
		}
		if line == "" && responseFailedPending {
			responseFailedPending = false
			failureDelivered = true
		}
		if line == "" {
			eventHasBlankPlaceholder = false
		}
		// Terminal 事件（response.completed / [DONE] 等）随空行完整刷出后不再等上游
		// EOF：上游在 keep-alive/HTTP2 复用连接上可能拖延关闭连接（观测到 8~46s 不等），
		// 空等期间只能靠 keepalive 维持，白白拉长尾延迟。usage 已在 terminal 事件中解析。
		// Codex bare error 仅在尚未收全权威 failed 或 completed 时继续等待。
		if (sawDone || sawTerminalEvent) && line == "" && (!codexFailureTerminal || !sawBareError || sawResponseFailed) {
			return passthroughLineBreak
		}
		return passthroughLineContinue
	}
	var responsesParser openAICompatSSEFrameParser
	var frameExtras []string
	var frameDataLine, frameEventLine string
	frameDataCount := 0
	processSingleFrame := func(frame openAICompatSSEFrame) passthroughLineStep {
		defer func() { frameDataLine, frameEventLine, frameDataCount = "", "", 0; frameExtras = nil }()
		if strings.TrimSpace(frame.Data) == "[DONE]" && !sawTerminalEvent && !sawFailedEvent && !tailEvidence.complete() && !tailMetered {
			stopKeepalive()
			err := newOpenAIUpstreamStreamReadError(ErrOpenAIUpstreamStreamTruncated)
			if !clientDisconnected {
				if clientOutputStarted && deliveryWriterFrom(c) == nil {
					if claimOpenAIResponsesTerminal(c) {
						source := openAIResponsesFailureSource([]byte(`{"error":{"type":"upstream_error","code":"upstream_stream_truncated"}}`), usage, responseCreatedAt, nextFailureSequence)
						if _, writeErr := io.WriteString(w, buildOpenAIResponseFailedSSEForClient(ctx, c, responseID, originalModel, source, "Upstream response stream ended before completion")); writeErr != nil {
							return passthroughReturn(resultWithUsage(), writeErr)
						}
						flusher.Flush()
					}
				} else {
					WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadGateway, "upstream_error", OpenAIUpstreamStreamTruncatedCode, "", MarkOpsGatewayTerminalError(c, "Upstream response stream ended before completion"))
				}
			}
			return passthroughReturn(resultWithUsage(), err)
		}
		currentTerminal = ClassifyOpenAIResponsesTerminal(frame.EventType, []byte(frame.Data))
		if currentTerminal.Seen {
			openAIParentTerminalFrom(c).observe([]byte(frame.Data), &currentTerminal)
		}
		tailEvidence.observe([]byte(frame.Data), effectiveOpenAISSEEventType([]byte(frame.Data), frame.EventType))
		recordResponsesSourceObservation(c, []byte(frame.Data), frame.EventType)
		if currentTerminal.Failure && currentTerminal.Valid && !observedTerminal.Failure {
			noteOpenAIResponsesRecoveryHint(c, account, resp.Header, []byte(frame.Data), time.Now())
		}
		if source := s.parseSSEUsageBytesWithType([]byte(frame.Data), currentTerminal.EventType, usage); source != "" {
			usageSource = source
		}
		tailMetered = openAIResponsesTailUsageCandidate(tailMetered, frame.EventType, []byte(frame.Data), currentTerminal)
		if !observedTerminal.Failure && (currentTerminal.Seen || currentTerminal.Failure) {
			observedTerminal = currentTerminal
		}
		if currentTerminal.Valid && currentTerminal.Failure {
			if rejection := s.handleHTTPEncryptedContentFrame(ctx, c, account, []byte(frame.Data), currentTerminal.WrappedStatus, openAIStreamClientOutputStarted(c, clientOutputStarted), nil, upstreamRequestID); rejection != nil {
				return passthroughReturn(resultWithUsage(), rejection)
			}
		}
		if currentTerminal.Failure && !currentTerminal.Valid {
			pendingSSEEventType, pendingSSEEventLine = frame.EventType, ""
			return processResponseLine("data: " + frame.Data)
		}
		if frame.EventType != "" {
			if step := processResponseLine(frameEventLine); step != passthroughLineContinue {
				return step
			}
		}
		for _, extra := range frameExtras {
			if step := processResponseLine(extra); step != passthroughLineContinue {
				return step
			}
		}
		wireData := frameDataLine
		if frameDataCount != 1 {
			wireData = "data: " + compactOpenAIResponsesFrameData(frame.Data)
		}
		if step := processResponseLine(wireData); step != passthroughLineContinue {
			return step
		}
		return processResponseLine("")
	}
	processFrame := func(frame openAICompatSSEFrame) passthroughLineStep {
		frames := splitOpenAIResponsesFrame(frame)
		if len(frames) == 1 {
			return processSingleFrame(frame)
		}
		eventLine, eof := frameEventLine, responsesEOF
		defer func() { responsesEOF = eof }()
		for i, event := range frames {
			frameEventLine, frameDataLine, frameDataCount = eventLine, "data: "+event.Data, 1
			responsesEOF = eof && i == len(frames)-1
			if step := processSingleFrame(event); step != passthroughLineContinue {
				return step
			}
		}
		return passthroughLineContinue
	}
	processLine := func(line string) passthroughLineStep {
		responsesObserved = true
		line = strings.TrimSuffix(line, "\r")
		if strings.HasPrefix(line, "data:") {
			frameDataCount++
			frameDataLine = line
		}
		if strings.HasPrefix(line, "event:") {
			frameEventLine = line
		}
		if strings.HasPrefix(line, ":") && len(responsesParser.dataLines) == 0 && responsesParser.eventType == "" {
			return processResponseLine(line)
		}
		if frame, ok := responsesParser.AddLine(line); ok {
			return processFrame(frame)
		}
		if line == "" {
			for _, extra := range frameExtras {
				if step := processResponseLine(extra); step != passthroughLineContinue {
					return step
				}
			}
			frameExtras = nil
			return processResponseLine("")
		} else if !strings.HasPrefix(line, "data:") && !strings.HasPrefix(line, "event:") {
			frameExtras = append(frameExtras, line)
		}
		return passthroughLineContinue
	}

	finish := func(scanErr error) (*openaiStreamingResultPassthrough, error) {
		responsesObserved = responsesObserved || scanErr == nil
		if frame, ok := responsesParser.Finish(); ok {
			responsesEOF = true
			step := processFrame(frame)
			responsesEOF = false
			if step == passthroughLineReturn {
				return retResult, retErr
			}
		}
		cleanEOF = scanErr == nil && ctx.Err() == nil
		if cleanEOF && tailMetered && !sawFailedEvent {
			sawDone = true
			terminalEventType = "usage_eof"
		}
		ensureResponseFailedTerminal()
		if guarded && !clientOutputStarted && reqCtx.Err() != nil {
			return resultWithUsage(), fmt.Errorf("stream usage incomplete: %w", reqCtx.Err())
		}
		if err := scanErr; err != nil {
			if (sawDone || sawTerminalEvent) && !sawFailedEvent {
				return resultWithUsage(), nil
			}
			if sawFailedEvent {
				return resultWithUsage(), newUpstreamError("upstream response failed: ", failedMessage, opaquestate.DigesterFromContext(ctx))
			}
			schedCapture.noteNetworkError(err)
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return resultWithUsage(), fmt.Errorf("stream usage incomplete: %w", err)
			}
			if errors.Is(err, bufio.ErrTooLong) {
				logger.LegacyPrintf("service.openai_gateway", "[OpenAI passthrough] SSE line too long: account=%d max_size=%d error=%v", account.ID, maxLineSize, err)
				return resultWithUsage(), err
			}
			if !clientDisconnected && !openAIStreamClientOutputStarted(c, clientOutputStarted) {
				msg := "OpenAI stream disconnected before completion"
				if errText := strings.TrimSpace(err.Error()); errText != "" {
					msg += ": " + errText
				}
				return resultWithUsage(),
					s.newOpenAIStreamFailoverError(c, account, true, upstreamRequestID, nil, msg)
			}
			if clientDisconnected {
				return resultWithUsage(), fmt.Errorf("stream usage incomplete after disconnect: %w", err)
			}
			resilienceStreamBrokenAfterOutput(ctx, s.rateLimitService, account, resp, err, true)
			logger.LegacyPrintf("service.openai_gateway",
				"[OpenAI passthrough] 流读取异常中断: account=%d request_id=%s err=%v",
				account.ID,
				upstreamRequestID,
				err,
			)
			return resultWithUsage(), fmt.Errorf("stream read error: %w", err)
		}
		if sawFailedEvent {
			return resultWithUsage(), newUpstreamError("upstream response failed: ", failedMessage, opaquestate.DigesterFromContext(ctx))
		}
		if !clientDisconnected && !sawDone && !sawTerminalEvent && ctx.Err() == nil {
			logger.FromContext(ctx).With(
				zap.String("component", "service.openai_gateway"),
				zap.Int64("account_id", account.ID),
				zap.String("upstream_request_id", logredact.UpstreamRequestID(upstreamRequestID, opaquestate.DigesterFromContext(ctx))),
			).Info("OpenAI passthrough 上游流在未收到 [DONE] 时结束，疑似断流")
			if !openAIStreamClientOutputStarted(c, clientOutputStarted) {
				return resultWithUsage(),
					s.newOpenAIStreamFailoverError(c, account, true, upstreamRequestID, nil, "OpenAI stream ended before a terminal event")
			}
			resilienceStreamBrokenAfterOutput(ctx, s.rateLimitService, account, resp, nil, true)
			return resultWithUsage(), errors.New("stream usage incomplete: missing terminal event")
		}
		logOpenAISuccessMissingUsage(ctx, c, account, resp, usage, terminalEventType, clientDisconnected, usageSource != "missing")

		return resultWithUsage(), nil
	}

	// Without the deadline, stall check or heartbeats the scanner is read in
	// this goroutine, as in 0.4.4.
	stallCheckBase := time.Duration(0)
	if guarded {
		stallCheckBase = resilienceStallCheckBase(streamInterval)
	}
	if !guarded || (firstOutputTimeout <= 0 && stallCheckBase <= 0 && keepaliveInterval <= 0) {
		for documentScanner.Scan() {
			switch processLine(documentScanner.Text()) {
			case passthroughLineReturn:
				return retResult, retErr
			case passthroughLineBreak:
				return finish(documentScanner.Err())
			}
		}
		return finish(documentScanner.Err())
	}
	releaseScanBuf = false
	return runOpenAIPassthroughReadPump(resp, documentScanner, scanBuf, openAIPassthroughPump{
		processLine: processLine,
		finish:      finish,
		returned:    func() (*openaiStreamingResultPassthrough, error) { return retResult, retErr },
		contentSeen: func() bool { return firstOutputSeen || clientOutputStarted },
		onDeadline: func() (*openaiStreamingResultPassthrough, error) {
			fired := freezeOpenAITimeout(ctx, schedCapture)
			firedAt := time.Now()
			if resilience.BudgetTraceEnabledForTest {
				firstOutputPlan.ObserveFiredForTest("openai_passthrough_semantic_output")
			}
			// Attribute the timer at firing. Delivery still resolves disconnects and
			// bare errors after Close has allowed any in-flight read to finish.
			if !clientDisconnected && reqCtx.Err() == nil && (!codexFailureTerminal || !sawBareError || sawResponseFailed) {
				claimOpenAIFirstOutputCutoff(schedCapture, firstOutputPlan, firedAt, schedCapture.cancelFirstOutputUpstream)
			}
			_ = resp.Body.Close()
			if clientDisconnected || reqCtx.Err() != nil {
				MarkResponseCommitted(c)
				return resultWithUsage(), errors.New("stream usage incomplete: client disconnected before output")
			}
			if codexFailureTerminal && sawBareError && !sawResponseFailed {
				return finish(nil)
			}
			markOpenAIBlankPlaceholderTimeout(c, attemptStagedBlankPlaceholder)
			return resultWithUsage(), s.newOpenAIFirstOutputTimeoutError(context.WithValue(ctx, firedOpenAITimeoutKey{}, fired), c, account, opsUpstreamProxyID(account), opsUpstreamProxyName(account),
				startTime, originalModel, reasoningEffort, firstOutputTimeout, "semantic_output", resp.Header, firstOutputPlan)
		},
		onStall: func(lastRead time.Time, deadlineArmed bool) (*openaiStreamingResultPassthrough, error, bool) {
			if failureDelivered {
				return resultWithUsage(), newUpstreamError("upstream response failed: ", failedMessage, opaquestate.DigesterFromContext(ctx)), true
			}
			outputStarted := openAIStreamClientOutputStarted(c, clientOutputStarted)
			threshold := resilienceStallThreshold(streamInterval, outputStarted)
			if threshold <= 0 || time.Since(relayLive.lastActivity(lastRead)) < threshold {
				return nil, nil, false
			}
			// Before output an armed first-output deadline owns the attempt.
			if resilienceFirstOutputGuardOwnsStall(deadlineArmed, outputStarted) {
				return nil, nil, false
			}
			_ = resp.Body.Close()
			if codexFailureTerminal && sawBareError && !sawResponseFailed {
				result, err := finish(nil)
				return result, err, true
			}
			if clientDisconnected {
				return resultWithUsage(), errors.New("stream usage incomplete after timeout"), true
			}
			logger.LegacyPrintf("service.openai_gateway", "[OpenAI passthrough] stream data interval timeout: account=%d model=%s interval=%s", account.ID, originalModel, threshold)
			if s.rateLimitService != nil {
				s.rateLimitService.HandleStreamTimeout(ctx, account, originalModel)
			}
			noteSchedStall(c)
			noteResilienceStall(ctx, s.rateLimitService, account)
			if !outputStarted {
				return resultWithUsage(), s.newOpenAIStreamFailoverError(c, account, true, upstreamRequestID, nil, "OpenAI stream stalled before output"), true
			}
			// The stream cannot resume: end it with the Responses terminal event.
			prefix := ""
			if lastLineWritten != "" {
				prefix = "\n"
			}
			source := []byte(`{"error":{"type":"api_error","code":"` + OpenAIStreamTimeoutCode + `","message":"Upstream response stream timed out"}}`)
			if _, err := fmt.Fprint(w, prefix+buildOpenAIResponseFailedSSE(ctx, responseID, originalModel, source, "")); err == nil {
				flusher.Flush()
			}
			MarkResponseCommitted(c)
			return resultWithUsage(), errors.New("stream data interval timeout"), true
		},
		onKeepalive: func() {
			if clientOutputStarted || clientDisconnected || failureDelivered {
				return
			}
			// The read pump's ticker owns the cadence, independently of upstream
			// comments. Rechecking tick timestamps can skip a beat on clock jitter.
			writeHeartbeat(string(heartbeatFrame), true)
		},
		firstOutputDeadline: firstOutputDeadline(startTime, firstOutputTimeout),
		stallCheckBase:      stallCheckBase,
		keepaliveInterval:   keepaliveInterval,
		keepaliveFirstDelay: time.Until(lastKeepaliveWrite.Add(keepaliveInterval)),
	})
}

func (s *OpenAIGatewayService) handleNonStreamingResponsePassthrough(
	ctx context.Context,
	resp *http.Response,
	c *gin.Context,
	account *Account,
	originalModel string,
	mappedModel string,
) (schedResult *openaiNonStreamingResultPassthrough, schedErr error) {
	shadow := resilience.OpaqueClassifierTurnFrom(ctx)
	beginResponsesSourceObservation(c)
	bodyKind, usageSource := "", "missing"
	var observedUsage *OpenAIUsage
	observedBody := false
	defer func() {
		if !observedBody {
			return
		}
		if schedResult == nil && observedUsage != nil {
			schedResult = &openaiNonStreamingResultPassthrough{OpenAIUsage: observedUsage, usage: observedUsage}
		}
		if schedResult != nil {
			schedResult.ResponseFactsKnown, schedResult.UsagePresent, schedResult.UsageSource = true, usageSource != "missing", usageSource
			schedResult.ResponseBodyKind = bodyKind
		}
		noteOpenAIResponsesFacts(c, account, usageSource, OpenAIResponsesTerminal{}, bodyKind)
	}()

	schedCapture := currentSchedAttempt(ctx)
	defer func() {
		if schedResult != nil {
			schedCapture.noteUsage(schedResult.usage)
		}
		schedCapture.noteError(schedErr)
	}()
	body, err := ReadUpstreamResponseBody(resp.Body, s.cfg, c, openAITooLargeError)
	if err != nil {
		return nil, nonstreamReadError(ctx, resp, err)
	}

	observedBody = true

	observer := upstreamResponseModelObserverFromContext(c)
	if observer == nil {
		observer = beginUpstreamResponseModelObservation(c)
	}
	if bodyHasSSEFraming(body) {
		observeOpenAISSEBody(observer, string(body))
	} else {
		observeSchedPayload(c, body)
		observer.ObserveOpenAI(body, strings.TrimSpace(gjson.GetBytes(body, "type").String()))
	}

	if err := s.observeBackground(c, body, "", false); err != nil {
		WriteBackgroundError(c, err)
		return nil, err
	}
	if !isOpenAIResponseJSONObject(body) {
		if bodyHasSSEFraming(body) || isEventStreamResponse(resp.Header) {
			observedBody = false
			return s.handlePassthroughSSEToJSONFor(resp, c, account, body, originalModel, mappedModel, resilience.DispatchSlotFrom(ctx))
		}
		return nil, s.writeOpenAINonStreamingProtocolError(resp, c, "Upstream returned an invalid non-streaming response")
	}

	recordResponsesSourceObservation(c, body, "")
	bodyKind = "json"
	openAIParentTerminalFrom(c).observe(body, nil)
	usageValue, present := openAIResponsesUsageEvidence(body, "upstream_json")
	usage := &usageValue
	observedUsage = usage
	if present {
		usageSource = "upstream_json"
	}
	failedResponse := openAIResponsesJSONFailed(body)
	if failedResponse {
		observeOpenAIJSONRejection(shadow, account, resp, body)
		schedCapture.noteUsage(usage)
		observedUsage = nil
		noteOpenAIResponsesRecoveryHint(c, account, resp.Header, body, time.Now())
	} else {
		logOpenAISuccessMissingUsage(ctx, c, account, resp, usage, "json", false, usageSource != "missing")
	}

	writeOpenAIPassthroughResponseHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)

	contentType := "application/json; charset=utf-8"
	c.Writer.Header().Set("Content-Type", contentType)
	c.Writer.Header().Del("Content-Length")
	if originalModel != "" && mappedModel != "" && originalModel != mappedModel {
		body = s.replaceModelInResponseBody(body, mappedModel, originalModel)
	}
	body, err = restoreOpenAIResponsesNamespacePayload(c, body)
	if err != nil {
		return nil, fmt.Errorf("restore OpenAI passthrough namespace response: %w", err)
	}
	body = restoreCodexToolNamesFromContext(c, body)
	body, err = restoreOpenAIResponsesClientToolPayload(c, body)
	if err != nil {
		return nil, fmt.Errorf("restore OpenAI Responses client tools: %w", err)
	}
	if failedResponse {
		if !writeOpenAICompactSSEBridge(c, http.StatusBadGateway, body) {
			c.Data(resp.StatusCode, contentType, body)
		}
		// Preserve the upstream envelope and normal client-name restoration,
		// while keeping failed JSON out of successful billing ownership.
		message := sanitizeUpstreamErrorMessage(strings.TrimSpace(extractUpstreamErrorMessage(body)))
		if message == "" {
			message = "Upstream response failed"
		}
		setOpsUpstreamError(c, http.StatusBadGateway, message, "")
		return nil, newUpstreamError("upstream response failed: ", message, opaquestate.DigesterFromContext(ctx))
	}
	if !writeOpenAICompactSSEBridge(c, resp.StatusCode, body) {
		c.Data(resp.StatusCode, contentType, body)
	}
	return &openaiNonStreamingResultPassthrough{
		OpenAIUsage:      usage,
		usage:            usage,
		responseID:       extractOpenAIResponseIDFromJSONBytes(body),
		upstreamAccepted: openAIM3JSONAccepted(body),
		imageCount:       countOpenAIResponseImageOutputsFromJSONBytes(body),
		imageOutputSizes: collectOpenAIResponseImageOutputSizesFromJSONBytes(body),
	}, nil
}

// handlePassthroughSSEToJSON converts an SSE response body into a JSON
// response for the passthrough path. It mirrors handleSSEToJSON while
// preserving passthrough payloads, except compact-only model remapping may
// rewrite model fields back to the original requested model.
func (s *OpenAIGatewayService) handlePassthroughSSEToJSON(resp *http.Response, c *gin.Context, account *Account, body []byte, originalModel string, mappedModel string) (*openaiNonStreamingResultPassthrough, error) {
	return s.handlePassthroughSSEToJSONFor(resp, c, account, body, originalModel, mappedModel, nil)
}

// handlePassthroughSSEToJSONFor is handlePassthroughSSEToJSON for the
// attempt whose dispatch slot is opaque (observation only): a repair of the
// buffered response records its rejection on that attempt's dispatch.
func (s *OpenAIGatewayService) handlePassthroughSSEToJSONFor(resp *http.Response, c *gin.Context, account *Account, body []byte, originalModel string, mappedModel string, opaque *resilience.DispatchSlot) (result *openaiNonStreamingResultPassthrough, resultErr error) {
	beginResponsesSourceObservation(c)
	failureModel := firstNonEmpty(mappedModel, canonicalOpenAIAccountSchedulingModel(account, originalModel))
	bodyText := string(body)
	usage, usageSource := &OpenAIUsage{}, "missing"
	forEachOpenAIResponsesFrame(bodyText, func(event string, payload []byte) {
		t := ClassifyOpenAIResponsesTerminal(event, payload)
		recordResponsesSourceObservation(c, payload, event)
		if source := s.parseSSEUsageBytesWithType(payload, t.EventType, usage); source != "" {
			usageSource = source
		}
	})
	terminal, terminalSSEEvent, terminalPayload, terminalFrame := selectOpenAISSETerminalEvent(bodyText)
	openAIParentTerminalFrom(c).observe(terminalPayload, &terminal)
	defer func() {
		if result == nil {
			result = &openaiNonStreamingResultPassthrough{OpenAIUsage: usage, usage: usage}
		}
		result.ResponseFactsKnown, result.UsagePresent, result.UsageSource = true, usageSource != "missing", usageSource
		result.TerminalSeen, result.TerminalValid, result.ResponseBodyKind = terminal.Seen, terminal.Valid, "sse"
		noteOpenAIResponsesFacts(c, account, usageSource, terminal, "sse")
	}()

	terminalType := terminal.EventType
	observeSchedPayload(c, terminalPayload, terminalType)
	if terminal.Failure && terminal.Valid {
		noteOpenAIResponsesRecoveryHint(c, account, resp.Header, terminalPayload, time.Now())
	}
	if terminal.Failure {
		if !terminal.Valid {
			if terminal.Reason == "malformed_wrapped_error" {
				logOpenAIWrappedErrorMalformed(c.Request.Context(), account, "passthrough_sse_aggregate")
			}
			return nil, s.writeOpenAINonStreamingProtocolError(resp, c, "Upstream returned an invalid Responses terminal event", OpenAIUpstreamProtocolErrorCode)
		}
		msg := extractOpenAISSEErrorMessage(terminalPayload)
		if msg == "" {
			msg = "Upstream compact response failed"
		}
		wrappedStatus, _, malformed := openAIWrappedUpstreamErrorStatus(terminalSSEEvent, terminalPayload)

		if malformed {
			msg = openAIMalformedWrappedErrorMessage
		} else {
			repairCtx := resilience.WithDispatchSlotOf(httpEncryptedRepairContext(c), opaque)
			repairErr := s.newHTTPEncryptedContentRepairSignal(repairCtx, c, account, openAIHTTPRepairBody(c), terminalPayload, msg, wrappedStatus, true)
			observeOpenAISSETerminalRejection(resilience.OpaqueClassifierTurnFrom(repairCtx), account, resp, terminalType, wrappedStatus, terminalPayload, false, repairErr != nil)
			if repairErr != nil {
				return nil, repairErr
			}
			if compactErr := newOpenAICompactFallbackSignal(c, terminalPayload, msg, wrappedStatus); compactErr != nil {
				return nil, compactErr
			}
		}
		if failoverErr := s.nonStreamingTerminalFailureFailover(c, resp, account, true, terminalType, terminalSSEEvent, terminalPayload, msg, failureModel); failoverErr != nil {
			return nil, failoverErr
		}
		return nil, s.writeOpenAIProtocolError(resp, c, msg, true, openAIStreamErrorField(terminalPayload, "code").String())
	}
	finalResponse, ok := openAIResponsesTerminalResponse(terminal, terminalPayload)
	if !ok {
		return nil, s.writeOpenAINonStreamingProtocolError(resp, c, "Upstream response stream ended before a valid terminal event", OpenAIUpstreamStreamTruncatedCode)
	}

	if ok {
		body = mergeBufferedResponsesOutput(c, finalResponse, bodyText, terminalFrame)
		if originalModel != "" && mappedModel != "" && originalModel != mappedModel {
			body = s.replaceModelInResponseBody(body, mappedModel, originalModel)
		}
		// Correct tool calls in final response
		body = s.correctToolCallsInResponseBody(body)
		restoredBody, restoreErr := restoreOpenAIResponsesNamespacePayload(c, body)
		if restoreErr != nil {
			return nil, fmt.Errorf("restore OpenAI passthrough namespace response: %w", restoreErr)
		}
		restoredBody = restoreCodexToolNamesFromContext(c, restoredBody)
		body = restoredBody
	}

	writeOpenAIPassthroughResponseHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)
	logOpenAISuccessMissingUsage(c.Request.Context(), c, account, resp, usage, terminalType, false, usageSource != "missing")

	contentType := "application/json; charset=utf-8"
	c.Writer.Header().Set("Content-Type", contentType)
	c.Writer.Header().Del("Content-Length")
	if !writeOpenAICompactSSEBridge(c, resp.StatusCode, body) {
		c.Data(resp.StatusCode, contentType, body)
	}

	return &openaiNonStreamingResultPassthrough{
		OpenAIUsage:      usage,
		usage:            usage,
		responseID:       extractOpenAIResponseIDFromJSONBytes(body),
		upstreamAccepted: openAIM3AggregateAccepted(bodyText, terminalType),
		imageCount:       countOpenAIImageOutputsFromSSEBody(bodyText),
		imageOutputSizes: collectOpenAIImageOutputSizesFromSSEBody(bodyText),
	}, nil
}

func writeOpenAIPassthroughResponseHeaders(dst http.Header, src http.Header, filter *responseheaders.CompiledHeaderFilter) {
	if dst == nil || src == nil {
		return
	}
	if filter != nil {
		responseheaders.WriteFilteredHeaders(dst, src, filter)
	} else {
		// 兜底：尽量保留最基础的 content-type
		if v := strings.TrimSpace(src.Get("Content-Type")); v != "" {
			dst.Set("Content-Type", v)
		}
	}
	// 透传模式强制放行 x-codex-* 响应头（若上游返回）。
	// 注意：真实 http.Response.Header 的 key 一般会被 canonicalize；但为了兼容测试/自建响应，
	// 这里用 EqualFold 做一次大小写不敏感的查找。
	getCaseInsensitiveValues := func(h http.Header, want string) []string {
		if h == nil {
			return nil
		}
		for k, vals := range h {
			if strings.EqualFold(k, want) {
				return vals
			}
		}
		return nil
	}

	for _, rawKey := range []string{
		"x-codex-primary-used-percent",
		"x-codex-primary-reset-after-seconds",
		"x-codex-primary-window-minutes",
		"x-codex-secondary-used-percent",
		"x-codex-secondary-reset-after-seconds",
		"x-codex-secondary-window-minutes",
		"x-codex-primary-over-secondary-limit-percent",
	} {
		vals := getCaseInsensitiveValues(src, rawKey)
		if len(vals) == 0 {
			continue
		}
		key := http.CanonicalHeaderKey(rawKey)
		dst.Del(key)
		for _, v := range vals {
			dst.Add(key, v)
		}
	}

	// x-codex-turn-state：Codex 回合状态头，客户端会在同回合后续请求回带。
	// 与上面的用量头不同，这里在上游缺失时也主动清除——failover 换号后残留
	// 上一账号的 blob 会构成跨账号矛盾（openai_codex_turn_state.go）。
	turnStateKey := http.CanonicalHeaderKey(openAICodexTurnStateHeader)
	dst.Del(turnStateKey)
	for _, v := range getCaseInsensitiveValues(src, openAICodexTurnStateHeader) {
		dst.Add(turnStateKey, v)
	}
}
