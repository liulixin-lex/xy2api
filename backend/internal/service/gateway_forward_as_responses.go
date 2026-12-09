package service

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"

	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/claude"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/responseheaders"
	"github.com/tidwall/gjson"
	"go.uber.org/zap"
)

// ForwardAsResponses accepts an OpenAI Responses API request body, converts it
// to Anthropic Messages format, forwards to the Anthropic upstream, and converts
// the response back to Responses format. This enables OpenAI Responses API
// clients to access Anthropic models through Anthropic platform groups.
//
// The method follows the same pattern as OpenAIGatewayService.ForwardAsAnthropic
// but in reverse direction: Responses → Anthropic upstream → Responses.
func (s *GatewayService) ForwardAsResponses(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	body []byte,
	parsed *ParsedRequest,
) (result *ForwardResult, err error) {
	if account != nil && account.Platform == PlatformGemini && (!account.GeminiResponsesUsesAnthropic() || IsOpenAIResponsesCompactPath(c) || IsOpenAIResponsesInputTokensRequestPath(c)) {
		return nil, &apicompat.UnsupportedConversionError{Field: "upstream_protocol", Reason: "Gemini account requires the Gemini Responses adapter"}
	}
	if err := validateProviderResourceBridge(c, body); err != nil {
		return nil, err
	}
	if err := validateOpenAIResponsesBridgeState(c, body); err != nil {
		return nil, err
	}
	ctx = WithFinalReasoningEffortRequest(ctx, body)
	opts := m7BridgeConversionOptions(ctx, account)
	defer func() { copyAnthropicUpstreamTarget(ctx, err) }()
	startTime := time.Now()
	err = beginAnthropicForwardAttempt(ctx, c, account, body)
	if err != nil {
		return nil, err
	}
	ctx, cacheDecision := s.beginClaudeCacheAttempt(ctx, parsed, account)
	defer func() {
		finishAnthropicCacheTTLAttempt(ctx, result)
		finishClaudeCacheAttempt(cacheDecision, result)
	}()

	normalizedBody, normalized, err := normalizeResponsesLegacyIngressForTarget(body, false, m7ConversionOptions(ctx))
	if err != nil {
		return nil, err
	}
	if normalized {
		body = normalizedBody
	}

	// 1. Lower Codex client-side tools to function tools understood by Anthropic.
	adaptedBody, clientToolMapping, err := adaptResponsesClientToolsForAnthropic(body, opts)
	if err != nil {
		return nil, fmt.Errorf("adapt responses client tools: %w", err)
	}

	// 2. Parse Responses request
	var responsesReq apicompat.ResponsesRequest
	if err := json.Unmarshal(adaptedBody, &responsesReq); err != nil {
		return nil, fmt.Errorf("parse responses request: %w", err)
	}
	originalModel := responsesReq.Model
	clientStream := responsesReq.Stream

	// 3. Convert Responses → Anthropic
	// Resolve the final upstream model before model-specific conversion.
	mappedModel := originalModel
	if account.Type == AccountTypeAPIKey || account.Type == AccountTypeServiceAccount {
		mappedModel = account.GetMappedModel(originalModel)
	}
	if mappedModel == originalModel && account.Platform == PlatformAnthropic && account.Type == AccountTypeServiceAccount {
		normalized := normalizeVertexAnthropicModelID(claude.NormalizeModelID(originalModel))
		if normalized != originalModel {
			mappedModel = normalized
		}
	} else if mappedModel == originalModel && account.Platform == PlatformAnthropic && account.Type != AccountTypeAPIKey {
		normalized := claude.NormalizeModelID(originalModel)
		if normalized != originalModel {
			mappedModel = normalized
		}
	}
	adaptedBody, err = applyM7FinalReasoning(ctx, c, account, adaptedBody, mappedModel, "responses", PreOutputProtocolResponses)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(adaptedBody, &responsesReq); err != nil {
		return nil, err
	}
	responsesReq.Model = mappedModel
	anthropicReq, err := m7ResponsesToAnthropicRequest(&responsesReq, opts)
	if err != nil {
		return nil, fmt.Errorf("convert responses to anthropic: %w", err)
	}

	// 3. Force upstream streaming (Anthropic works best with streaming)
	anthropicReq.Stream = true
	reqStream := true

	logger.L().Debug("gateway forward_as_responses: model mapping applied",
		zap.Int64("account_id", account.ID),
		zap.String("original_model", originalModel),
		zap.String("mapped_model", mappedModel),
		zap.Bool("client_stream", clientStream),
	)

	// 5. Marshal Anthropic request body
	anthropicBody, err := json.Marshal(anthropicReq)
	if err != nil {
		return nil, fmt.Errorf("marshal anthropic request: %w", err)
	}
	if err := validateHaiku55MessagesRequest(anthropicBody, mappedModel, account); err != nil {
		return nil, &apicompat.UnsupportedConversionError{Field: "messages", Reason: err.Error()}
	}

	anthropicBody, err = finalizeM7ReasoningPolicy(ctx, c, account, anthropicBody, mappedModel, "anthropic", PreOutputProtocolResponses)
	if err != nil {
		return nil, err
	}
	// 6. Apply Claude Code mimicry for OAuth accounts (non-Claude-Code endpoints).
	// OpenAI Responses 协议进来的请求永远不是 Claude Code 客户端，所以对 OAuth 账号
	// 必须完整执行 /v1/messages 主路径上的伪装链路（system 重写 + normalize + metadata 注入），
	// 否则会被 Anthropic 判为第三方应用并扣 extra usage。
	// 见 applyClaudeCodeOAuthMimicryToBody 的 godoc。
	isClaudeCode := false
	shouldMimicClaudeCode := account.IsOAuth() && !isClaudeCode

	if shouldMimicClaudeCode {
		anthropicBody = s.applyClaudeCodeOAuthMimicryToBody(ctx, c, account, anthropicBody, anthropicReq.System, mappedModel)
	}

	// 7. Enforce cache_control block limit

	anthropicBody = enforceConvertedCacheControlLimit(anthropicBody)

	// 8. Get access token
	token, tokenType, err := s.GetAccessToken(ctx, account)
	if err != nil {
		return nil, fmt.Errorf("get access token: %w", err)
	}

	// 9. Get proxy URL
	proxyURL := ""
	if account.ProxyID != nil && account.Proxy != nil {
		proxyURL = account.Proxy.URL()
	}

	// 10. Build upstream request
	upstreamCtx, releaseUpstreamCtx := detachStreamUpstreamContext(ctx, reqStream)
	// xy2api resilience (W1.2): the first-event deadline of a guarded stream.
	attemptStart := time.Now()
	profile := resilience.AttemptProfile{AccountID: account.ID, Model: mappedModel, AttemptStart: attemptStart}
	upstreamCtx, firstEvent := s.armGatewayConvertFirstEvent(ctx, upstreamCtx, account, clientStream, profile)
	defer firstEvent.Release()
	upstreamReq, forwardedBody, err := s.buildUpstreamRequest(upstreamCtx, c, account, anthropicBody, token, tokenType, mappedModel, reqStream, shouldMimicClaudeCode)
	releaseUpstreamCtx()
	if err != nil {
		return nil, fmt.Errorf("build upstream request: %w", err)
	}
	// Bind client-call authority to this attempt's final wire declarations.
	var forwardedTools struct {
		Tools []apicompat.AnthropicTool `json:"tools"`
	}
	if err := json.Unmarshal(forwardedBody, &forwardedTools); err != nil {
		return nil, fmt.Errorf("read forwarded Anthropic tools: %w", err)
	}
	opts.AnthropicToolDeclarations = apicompat.NewAnthropicToolDeclarations(forwardedTools.Tools)
	// Bill the final Anthropic effort after conversion and account normalization.
	// For example, OpenAI xhigh is forwarded as output_config.effort=max.
	reasoningEffort := NormalizeClaudeOutputEffort(gjson.GetBytes(forwardedBody, "output_config.effort").String())

	// 11. Send request
	resilience.StateFrom(ctx).SetAttemptProfile(profile)
	resilience.StateFrom(ctx).ObserveAttemptStart()
	if account.Platform == PlatformGemini {
		recordGeminiDispatch(c, account, upstreamReq)
	}
	resp, err := s.httpUpstream.DoWithTLS(upstreamReq, proxyURL, account.ID, account.Concurrency, s.tlsFPProfileService.ResolveTLSProfile(account))
	if err != nil {
		if resp != nil && resp.Body != nil {
			_ = resp.Body.Close()
		}
		if firstEvent.Fired() {
			return nil, firstEvent.failoverError(c, account, "response_headers")
		}
		return nil, s.handleUpstreamTransportError(ctx, c, account, err, OpsUpstreamErrorEvent{
			UpstreamURL: safeUpstreamURL(upstreamReq.URL.String()),
		})
	}
	defer func() { _ = resp.Body.Close() }()

	// 12. Handle error response with failover
	if resp.StatusCode >= 400 {
		respBody, _ := s.readUpstreamErrorBody(resp)
		_ = resp.Body.Close()
		resp.Body = io.NopCloser(bytes.NewReader(respBody))

		upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(respBody))
		upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)

		if s.shouldFailoverUpstreamError(resp.StatusCode) || shouldFailoverClassifiedUpstreamError(resp.StatusCode, resp.Header, respBody) {
			appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
				ProxyID:            opsUpstreamProxyID(account),
				ProxyName:          opsUpstreamProxyName(account),
				Platform:           account.Platform,
				AccountID:          account.ID,
				AccountName:        account.Name,
				UpstreamStatusCode: resp.StatusCode,
				UpstreamRequestID:  resp.Header.Get("x-request-id"),
				Kind:               "failover",
				Message:            upstreamMsg,
			})
			shouldDisable := false
			if s.rateLimitService != nil {
				shouldDisable = s.rateLimitService.HandleUpstreamError(ctx, account, resp.StatusCode, resp.Header, respBody, originalModel)
			}
			return nil, &UpstreamFailoverError{
				StatusCode:             resp.StatusCode,
				ResponseHeaders:        resp.Header.Clone(),
				ResponseBody:           respBody,
				RetryableOnSameAccount: !shouldDisable && account.IsPoolMode() && account.IsPoolModeRetryableStatus(resp.StatusCode),
			}
		}

		// Non-failover error: return Responses-formatted error to client
		writeResponsesError(c, mapUpstreamStatusCode(resp.StatusCode), "server_error", SanitizeUpstreamErrorMessage(upstreamMsg))
		return nil, newUpstreamError(fmt.Sprintf("upstream error: %d ", resp.StatusCode), upstreamMsg, opaquestate.DigesterFromContext(ctx))
	}

	// 13. Handle normal response (convert Anthropic → Responses)
	var handleErr error
	if clientStream {
		result, handleErr = s.handleResponsesStreamingResponse(resp, c, account, originalModel, mappedModel, reasoningEffort, startTime, clientToolMapping, opts)
	} else {
		result, handleErr = s.handleResponsesBufferedStreamingResponse(resp, c, account, originalModel, mappedModel, reasoningEffort, startTime, clientToolMapping, opts)
	}

	return result, handleErr
}

func adaptResponsesClientToolsForAnthropic(body []byte, options ...apicompat.ConversionOptions) ([]byte, apicompat.ResponsesClientToolMapping, error) {
	opts := m7SelectedConversionOptions(options)
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.UseNumber()
	var requestBody map[string]any
	if err := decoder.Decode(&requestBody); err != nil {
		return body, apicompat.ResponsesClientToolMapping{}, err
	}
	var mapping apicompat.ResponsesClientToolMapping
	var changed, additionalToolsChanged bool
	var err error
	if opts.Bridge != nil {
		mapping, changed, err = apicompat.AdaptResponsesClientToolsWithBridgeOptions(requestBody, opts)
	} else {
		additionalToolsChanged, err = liftResponsesAdditionalTools(requestBody)
		if err != nil {
			return body, mapping, err
		}
		mapping, changed, err = apicompat.AdaptResponsesClientTools(requestBody)
	}
	if err != nil {
		return body, apicompat.ResponsesClientToolMapping{}, err
	}
	changed = changed || additionalToolsChanged
	if !changed {
		return body, mapping, nil
	}
	rebuilt, err := json.Marshal(requestBody)
	if err != nil {
		return body, apicompat.ResponsesClientToolMapping{}, err
	}
	return rebuilt, mapping, nil
}

func liftResponsesAdditionalTools(requestBody map[string]any) (bool, error) {
	input, ok := requestBody["input"].([]any)
	if !ok {
		return false, nil
	}

	tools, _ := requestBody["tools"].([]any)
	kept := make([]any, 0, len(input))
	changed := false
	for _, raw := range input {
		item, ok := raw.(map[string]any)
		if !ok || strings.TrimSpace(fmt.Sprint(item["type"])) != "additional_tools" {
			kept = append(kept, raw)
			continue
		}
		additional, ok := item["tools"].([]any)
		if !ok {
			return false, fmt.Errorf("additional_tools.tools must be an array")
		}
		tools = append(tools, additional...)
		changed = true
	}
	if !changed {
		return false, nil
	}
	requestBody["tools"] = tools
	requestBody["input"] = kept
	return true, nil
}

// ExtractResponsesReasoningEffortFromBody reads Responses API reasoning.effort
// and normalizes it for usage logging.
func ExtractResponsesReasoningEffortFromBody(body []byte, modelCandidates ...string) *string {
	raw := strings.TrimSpace(gjson.GetBytes(body, "reasoning.effort").String())
	if raw == "" {
		return nil
	}
	model := firstNonEmpty(modelCandidates...)
	if model == "" {
		model = strings.TrimSpace(gjson.GetBytes(body, "model").String())
	}
	normalized := normalizeOpenAIReasoningEffortForModel(raw, model)
	if normalized == "" {
		return nil
	}
	return &normalized
}

func mergeAnthropicUsage(dst *ClaudeUsage, src apicompat.AnthropicUsage) {
	if dst == nil {
		return
	}

	dst.InputTokensPresent = dst.InputTokensPresent || src.InputTokensPresent
	dst.OutputTokensPresent = dst.OutputTokensPresent || src.OutputTokensPresent
	dst.CacheReadInputTokensPresent = dst.CacheReadInputTokensPresent || src.CacheReadInputTokensPresent
	dst.CacheCreationInputTokensPresent = dst.CacheCreationInputTokensPresent || src.CacheCreationInputTokensPresent
	cacheReadTokens := src.CacheReadInputTokens
	if cacheReadTokens == 0 && src.CachedTokens > 0 {
		cacheReadTokens = src.CachedTokens
	}
	if cacheReadTokens == 0 && src.PromptTokensDetails != nil && src.PromptTokensDetails.CachedTokens > 0 {
		cacheReadTokens = src.PromptTokensDetails.CachedTokens
	}
	if cacheReadTokens == 0 && src.PromptCacheHitTokens != nil {
		cacheReadTokens = max(*src.PromptCacheHitTokens, 0)
	}

	// Some Anthropic-compatible providers retain OpenAI-style prompt/cache
	// fields. Prefer those authoritative totals or hit/miss buckets over the
	// overloaded input_tokens field. This covers Kimi's changing stream
	// semantics as well as GLM/DeepSeek cache aliases.
	if src.PromptTokens > 0 || src.PromptCacheHitTokens != nil || src.PromptCacheMissTokens != nil {
		if src.PromptCacheMissTokens != nil {
			dst.InputTokens = max(*src.PromptCacheMissTokens, 0)
		} else {
			dst.InputTokens = max(src.PromptTokens-cacheReadTokens-src.CacheCreationInputTokens, 0)
		}
		dst.CacheReadInputTokens = cacheReadTokens
		dst.CacheCreationInputTokens = src.CacheCreationInputTokens
	} else {
		// Without an authoritative prompt total or miss bucket, input_tokens is
		// provider-specific: it may already be the uncached bucket, or it may be
		// a total from an earlier event. Do not infer a subtraction merely because
		// a later event contains cache buckets; that would corrupt providers whose
		// stream uses independent input and cache fields.
		// A later stream delta commonly carries input_tokens: 0 while its
		// authoritative input count was already reported in message_start.
		// Zero is meaningful for cache buckets, but must not erase that input
		// count. Keep the existing value until a positive input total arrives.
		if src.InputTokens > 0 {
			dst.InputTokens = src.InputTokens
		}
		if src.CacheReadInputTokensPresent || cacheReadTokens > 0 {
			dst.CacheReadInputTokens = cacheReadTokens
		}
		if src.CacheCreationInputTokens > 0 {
			dst.CacheCreationInputTokens = src.CacheCreationInputTokens
		}
	}
	mergeAnthropicCacheUsage(dst, src)
	if src.OutputTokensPresent || src.OutputTokens > 0 {
		dst.OutputTokens = src.OutputTokens
	}
}

func syncAnthropicResponsesUsage(state *apicompat.AnthropicEventToResponsesState, usage ClaudeUsage) {
	state.InputTokens = usage.InputTokens
	state.OutputTokens = usage.OutputTokens
	state.CacheReadInputTokens = usage.CacheReadInputTokens
	state.CacheCreationInputTokens = usage.CacheCreationInputTokens
}

func normalizeAnthropicEventUsageForResponses(event *apicompat.AnthropicStreamEvent, usage ClaudeUsage) {
	normalize := func(dst *apicompat.AnthropicUsage) {
		if dst == nil {
			return
		}
		dst.InputTokens = usage.InputTokens
		dst.OutputTokens = usage.OutputTokens
		dst.CacheReadInputTokens = usage.CacheReadInputTokens
		dst.CacheCreationInputTokens = usage.CacheCreationInputTokens
	}
	normalize(event.Usage)
	if event.Message != nil {
		normalize(&event.Message.Usage)
	}
}

// parseAnthropicSSEField parses an SSE field line in the form "field:value" or "field: value".
// According to the SSE spec (https://html.spec.whatwg.org/multipage/server-sent-events.html#event-stream-interpretation),
// the space after the colon is optional. This function handles both formats.
func parseAnthropicSSEField(line, field string) (string, bool) {
	prefix := field + ":"
	if !strings.HasPrefix(line, prefix) {
		return "", false
	}
	return strings.TrimSpace(strings.TrimPrefix(line, prefix)), true
}

// handleResponsesBufferedStreamingResponse reads all Anthropic SSE events from
// the upstream streaming response, assembles them into a complete Anthropic
// response, converts to Responses API JSON format, and writes it to the client.
func (s *GatewayService) handleResponsesBufferedStreamingResponse(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	originalModel string,
	mappedModel string,
	reasoningEffort *string,
	startTime time.Time,
	clientToolMapping apicompat.ResponsesClientToolMapping,
	options ...apicompat.ConversionOptions,
) (result *ForwardResult, retErr error) {
	opts := m7SelectedConversionOptions(options)
	requestID := resp.Header.Get("x-request-id")

	scanner := bufio.NewScanner(resp.Body)
	maxLineSize := defaultMaxLineSize
	if s.cfg != nil && s.cfg.Gateway.MaxLineSize > 0 {
		maxLineSize = s.cfg.Gateway.MaxLineSize
	}
	scanner.Buffer(make([]byte, 0, 64*1024), maxLineSize)

	// Accumulate the final Anthropic response from streaming events
	var finalResp *apicompat.AnthropicResponse
	var usage ClaudeUsage
	var evidence anthropicBufferedEvidence
	var readErr error
	defer func() {
		facts := evidence.facts()
		if c != nil && c.Request != nil && account != nil {
			resilience.StateFrom(c.Request.Context()).SetGatewayResponseFacts(account.ID, facts.ResponseFactsKnown, facts.UsagePresent, facts.UsageSource, facts.TerminalSeen, facts.TerminalValid, facts.ResponseBodyKind)
		}
		// A failed buffered response is billable only when it retained metered tokens.
		// Keep response evidence in RequestState even when there is no partial result.
		if result == nil && retErr != nil && usage.hasObservedTokens() {
			result = &ForwardResult{RequestID: requestID, UpstreamHeaders: resp.Header, Usage: usage, Model: originalModel, UpstreamModel: mappedModel, ReasoningEffort: reasoningEffort, Duration: time.Since(startTime)}
		}
		if result != nil {
			result.ResponseFactsKnown, result.UsagePresent, result.UsageSource = facts.ResponseFactsKnown, facts.UsagePresent, facts.UsageSource
			result.TerminalSeen, result.TerminalValid, result.ResponseBodyKind = facts.TerminalSeen, facts.TerminalValid, facts.ResponseBodyKind
		}
	}()

	for scanner.Scan() {
		line := scanner.Text()
		if data, ok := extractOpenAISSEDataLine(line); ok && strings.TrimSpace(data) == "[DONE]" {
			evidence.observe("", "[DONE]")
			continue
		}
		eventType, ok := parseAnthropicSSEField(line, "event")
		if !ok {
			continue
		}

		// Read the data line
		if !scanner.Scan() {
			break
		}
		dataLine := scanner.Text()
		payload, ok := parseAnthropicSSEField(dataLine, "data")
		if !ok {
			continue
		}

		evidence.observe(eventType, payload)
		if c != nil && c.Request != nil {
			if opts.Bridge == nil {
				recordAnthropicTerminalMapping(c.Request.Context(), payload)
			}
		}
		if evidence.err != nil {
			break
		}
		var event apicompat.AnthropicStreamEvent
		if err := json.Unmarshal([]byte(payload), &event); err != nil {
			logger.L().Warn("forward_as_responses buffered: failed to parse event",
				zap.Error(err),
				zap.String("request_id", requestID),
				zap.String("event_type", inferenceEventTypeForLog(eventType)),
			)
			continue
		}

		// message_start carries the initial response structure

		if event.Type == "message_start" && event.Message != nil {
			finalResp = event.Message
			mergeAnthropicUsage(&usage, event.Message.Usage)
		}

		// message_delta carries final usage and stop_reason
		if event.Type == "message_delta" {
			if event.Usage != nil {
				mergeAnthropicUsage(&usage, *event.Usage)
			}
			if event.Delta != nil && event.Delta.StopReason != "" && finalResp != nil {
				finalResp.StopReason = apicompat.AnthropicStopReasonPtr(event.Delta.StopReason)
			}
		}

		// Accumulate content blocks
		if event.Type == "content_block_start" && event.ContentBlock != nil && finalResp != nil {
			finalResp.Content = append(finalResp.Content, *event.ContentBlock)
		}
		if event.Type == "content_block_delta" && event.Delta != nil && finalResp != nil && event.Index != nil {
			idx := *event.Index
			if idx >= 0 && idx < len(finalResp.Content) {
				switch event.Delta.Type {
				case "text_delta":
					finalResp.Content[idx].Text += event.Delta.Text
				case "thinking_delta":
					finalResp.Content[idx].Thinking += event.Delta.Thinking
				case "signature_delta":
					finalResp.Content[idx].Signature += event.Delta.Signature
				case "input_json_delta":
					finalResp.Content[idx].Input = appendRawJSON(finalResp.Content[idx].Input, event.Delta.PartialJSON)
				}
			}
		}
	}

	readErr = scanner.Err()
	if err := readErr; err != nil {
		if !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
			logger.L().Warn("forward_as_responses buffered: read error",
				zap.Error(err),
				zap.String("request_id", requestID),
			)
		}
	}

	if err := evidence.finish(readErr, finalResp != nil); err != nil {
		writeUpstreamConversionError(c, resp, "anthropic", PreOutputProtocolResponses, "server_error", "", gatewayConversionText("Upstream stream ended without a complete response"), nil)
		return nil, err
	}

	// Update usage from accumulated delta
	if usage.InputTokens > 0 || usage.OutputTokens > 0 {
		finalResp.Usage = apicompat.AnthropicUsage{
			InputTokens:              usage.InputTokens,
			OutputTokens:             usage.OutputTokens,
			CacheCreationInputTokens: usage.CacheCreationInputTokens,
			CacheReadInputTokens:     usage.CacheReadInputTokens,
		}
	}

	// Convert to Responses format
	if isClaude55SignedThinkingModel(mappedModel) {
		finalResp.Model = mappedModel
	}

	responsesResp, conversionErr := apicompat.AnthropicToResponsesResponseWithBridgeOptions(finalResp, opts)
	if conversionErr != nil {
		writeUpstreamConversionError(c, resp, "anthropic", PreOutputProtocolResponses, "server_error", "", conversionErrorText(conversionErr), conversionErr)
		return nil, conversionErr
	}
	responsesResp.Model = originalModel // Use original model name

	if s.responseHeaderFilter != nil {
		responseheaders.WriteFilteredHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)
	}
	// 非流式响应必须是 application/json。上游被强制流式后会返回
	// Content-Type: text/event-stream，经 WriteFilteredHeaders 透传后会污染
	// 响应头；而 c.Data/c.JSON 走 Gin 的 writeContentType（仅当头不存在时才设置），
	// 无法覆盖已存在的 SSE 头。这里显式 Set 强制改回 JSON，避免下游中间层
	// （如 new-api）按 Content-Type 误判为流式。
	c.Writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	if respBytes, err := json.Marshal(responsesResp); err == nil {
		respBytes = reverseToolNamesIfPresent(c, respBytes)
		respBytes, _, err = apicompat.RestoreResponsesClientToolPayload(respBytes, clientToolMapping)
		if err != nil {
			return nil, fmt.Errorf("restore responses client tools: %w", err)
		}
		c.Data(http.StatusOK, "application/json; charset=utf-8", respBytes)
	} else {
		c.JSON(http.StatusOK, responsesResp)
	}

	return &ForwardResult{
		RequestID:       requestID,
		UpstreamHeaders: resp.Header,
		Usage:           usage,
		Model:           originalModel,
		UpstreamModel:   mappedModel,
		ReasoningEffort: reasoningEffort,
		Stream:          false,
		Duration:        time.Since(startTime),
	}, nil
}

// handleResponsesStreamingResponse reads Anthropic SSE events from upstream,
// converts each to Responses SSE events, and writes them to the client.
func (s *GatewayService) handleResponsesStreamingResponse(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	originalModel string,
	mappedModel string,
	reasoningEffort *string,
	startTime time.Time,
	clientToolMapping apicompat.ResponsesClientToolMapping,
	options ...apicompat.ConversionOptions,
) (*ForwardResult, error) {
	opts := m7SelectedConversionOptions(options)
	requestID := resp.Header.Get("x-request-id")

	state := apicompat.NewAnthropicEventToResponsesState()
	state.Model = originalModel
	state.PreserveThinkingSignatures = isClaude55SignedThinkingModel(mappedModel)
	clientToolRestorer := apicompat.NewResponsesClientToolStreamRestorer(clientToolMapping)
	var usage ClaudeUsage
	var firstTokenMs *int
	firstChunk := true

	resultWithUsage := func() *ForwardResult {
		return &ForwardResult{
			RequestID:       requestID,
			UpstreamHeaders: resp.Header,
			Usage:           usage,
			Model:           originalModel,
			UpstreamModel:   mappedModel,
			ReasoningEffort: reasoningEffort,
			Stream:          true,
			Duration:        time.Since(startTime),
			FirstTokenMs:    firstTokenMs,
		}
	}

	var restorationErr error
	// processEvent converts a single parsed Anthropic SSE event into the
	// Responses SSE frames for the client.
	processEvent := func(event *apicompat.AnthropicStreamEvent) []string {
		if firstChunk {
			firstChunk = false
			ms := int(time.Since(startTime).Milliseconds())
			firstTokenMs = &ms
		}

		// Keep the terminal Responses usage aligned with the normalized billing
		// buckets. Normalize the converter input too, so message handlers cannot
		// restore the provider's overlapping raw input total.
		syncAnthropicResponsesUsage(state, usage)
		normalizeAnthropicEventUsageForResponses(event, usage)

		// Convert to Responses events
		var frames []string
		events := apicompat.AnthropicEventToResponsesEventsWithBridgeOptions(event, state, opts)
		for _, evt := range events {
			payload, err := json.Marshal(evt)
			if err != nil {
				logger.L().Warn("forward_as_responses stream: failed to marshal event",
					zap.Error(err),
					zap.String("request_id", requestID),
				)
				restorationErr = err
				return nil
			}
			payload = reverseToolNamesIfPresent(c, payload)
			payloads, _, err := clientToolRestorer.RestoreEvent(payload)
			if err != nil {
				logger.L().Warn("forward_as_responses stream: failed to restore client tools",
					zap.Error(err),
					zap.String("request_id", requestID),
				)
				restorationErr = err
				return nil
			}
			for _, restored := range payloads {
				eventType := gjson.GetBytes(restored, "type").String()
				frames = append(frames, fmt.Sprintf("event: %s\ndata: %s\n\n", eventType, restored))
			}
		}
		return frames
	}

	finalizeStream := func() []string {
		if restorationErr != nil || clientToolRestorer.Err() != nil || state.Err() != nil {
			return nil
		}
		var frames []string
		for _, evt := range apicompat.FinalizeAnthropicResponsesStreamWithBridgeOptions(state, opts) {
			payload, err := json.Marshal(evt)
			if err != nil {
				restorationErr = err
				return nil
			}
			payloads, _, err := clientToolRestorer.RestoreEvent(reverseToolNamesIfPresent(c, payload))
			if err != nil {
				restorationErr = err
				return nil
			}
			for _, restored := range payloads {
				frames = append(frames, fmt.Sprintf("event: %s\ndata: %s\n\n", gjson.GetBytes(restored, "type").String(), restored))
			}
		}
		return frames
	}

	// xy2api resilience (W1.1, W1.2): the driver reads the Anthropic stream,
	// stages the opening and ends a broken stream with response.failed.
	var stream *gatewayConvertStream
	stream = s.newGatewayConvertStream(c, resp, account, gatewayConvertResponses, mappedModel, gatewayConvertHooks{
		observeUsage: func(event *apicompat.AnthropicStreamEvent) {
			// Extract usage from message_delta
			if event.Type == "message_delta" && event.Usage != nil {
				mergeAnthropicUsage(&usage, *event.Usage)
			}
			// Also capture usage from message_start
			if event.Type == "message_start" && event.Message != nil {
				mergeAnthropicUsage(&usage, event.Message.Usage)
			}
		},
		convert:                func(event *apicompat.AnthropicStreamEvent, _ string, _ bool) []string { return processEvent(event) },
		finalize:               finalizeStream,
		terminalMappingHandled: opts.Bridge != nil,
		conversionError: func() error {
			if restorationErr != nil {
				return restorationErr
			}
			if err := clientToolRestorer.Err(); err != nil {
				return err
			}
			return state.Err()
		},
		failure: func(source []byte) []string {
			return gatewayResponsesFailedFrames(stream.ctx(), state, originalModel, source)
		},
	})
	outcome := stream.run()
	copyAnthropicUpstreamTarget(stream.ctx(), outcome.err)
	if outcome.noResult {
		return nil, outcome.err
	}
	result := resultWithUsage()
	result.ResponseFactsKnown, result.UsagePresent, result.UsageSource = outcome.ResponseFactsKnown, outcome.UsagePresent, outcome.UsageSource
	result.TerminalSeen, result.TerminalValid, result.ResponseBodyKind = outcome.TerminalSeen, outcome.TerminalValid, outcome.ResponseBodyKind
	result.ClientDisconnect = stream.guarded && stream.gone
	return result, outcome.err
}

// appendRawJSON appends a JSON fragment string to existing raw JSON.
func appendRawJSON(existing json.RawMessage, fragment string) json.RawMessage {
	// Anthropic initializes tool_use.input to {} in content_block_start, then
	// streams the actual input through input_json_delta events. Treat that empty
	// object as a placeholder instead of prefixing it to the streamed JSON.
	var existingObject map[string]json.RawMessage
	isEmptyObject := json.Unmarshal(existing, &existingObject) == nil && existingObject != nil && len(existingObject) == 0
	if len(existing) == 0 || isEmptyObject {
		return json.RawMessage(fragment)
	}
	return json.RawMessage(string(existing) + fragment)
}

// writeResponsesError writes an error response in OpenAI Responses API format.
func writeResponsesError(c *gin.Context, statusCode int, code, message string) {
	WriteTargetProtocolError(c, PreOutputProtocolResponses, statusCode, "", code, "", message)
}

// mapUpstreamStatusCode maps upstream HTTP status codes to appropriate client-facing codes.
func mapUpstreamStatusCode(code int) int {
	if code >= 500 {
		return http.StatusBadGateway
	}
	return code
}
