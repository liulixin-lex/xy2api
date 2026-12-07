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

// ForwardAsChatCompletions accepts an OpenAI Chat Completions API request body,
// converts it to Anthropic Messages format (chained via Responses format),
// forwards to the Anthropic upstream, and converts the response back to Chat
// Completions format. This enables Chat Completions clients to access Anthropic
// models through Anthropic platform groups.
func (s *GatewayService) ForwardAsChatCompletions(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	body []byte,
	parsed *ParsedRequest,
) (result *ForwardResult, err error) {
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

	// 1. Parse Chat Completions request
	var ccReq apicompat.ChatCompletionsRequest
	if err := json.Unmarshal(body, &ccReq); err != nil {
		return nil, fmt.Errorf("parse chat completions request: %w", err)
	}
	originalModel := ccReq.Model
	clientStream := ccReq.Stream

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
	body, err = applyM7FinalReasoning(ctx, c, account, body, mappedModel, "chat", PreOutputProtocolChat)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(body, &ccReq); err != nil {
		return nil, err
	}
	ccReq.Model = mappedModel
	// 2. Convert CC → Responses → Anthropic (chained conversion)
	responsesReq, err := apicompat.ChatCompletionsToResponsesWithOptions(&ccReq, opts)
	if err != nil {
		return nil, fmt.Errorf("convert chat completions to responses: %w", err)
	}

	responsesReq.Model = mappedModel
	anthropicReq, err := m7ResponsesToAnthropicRequest(responsesReq, opts)
	if err != nil {
		return nil, fmt.Errorf("convert responses to anthropic: %w", err)
	}

	// 3. Force upstream streaming
	m7ForwardChatMetadata(responsesReq, anthropicReq, opts)
	anthropicReq.Stream = true
	reqStream := true

	logger.L().Debug("gateway forward_as_chat_completions: model mapping applied",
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

	anthropicBody, err = finalizeM7ReasoningPolicy(ctx, c, account, anthropicBody, mappedModel, "anthropic", PreOutputProtocolChat)
	if err != nil {
		return nil, err
	}
	// 6. Apply Claude Code mimicry for OAuth accounts.
	// Chat Completions 协议进来的请求永远不是 Claude Code 客户端，所以对 OAuth 账号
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
	// Bill the final Anthropic effort after conversion and account normalization.
	// For example, OpenAI xhigh is forwarded as output_config.effort=max.
	reasoningEffort := NormalizeClaudeOutputEffort(gjson.GetBytes(forwardedBody, "output_config.effort").String())

	// 11. Send request
	resilience.StateFrom(ctx).SetAttemptProfile(profile)
	resilience.StateFrom(ctx).ObserveAttemptStart()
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

		writeGatewayCCError(c, mapUpstreamStatusCode(resp.StatusCode), "server_error", SanitizeUpstreamErrorMessage(upstreamMsg))
		return nil, newUpstreamError(fmt.Sprintf("upstream error: %d ", resp.StatusCode), upstreamMsg, opaquestate.DigesterFromContext(ctx))
	}

	// 13. Handle normal response
	// Read Anthropic SSE → convert to Responses events → convert to CC format
	var handleErr error
	if clientStream {
		result, handleErr = s.handleCCStreamingFromAnthropic(resp, c, account, originalModel, mappedModel, reasoningEffort, startTime, opts)
	} else {
		result, handleErr = s.handleCCBufferedFromAnthropic(resp, c, account, originalModel, mappedModel, reasoningEffort, startTime, opts)
	}

	return result, handleErr
}

// extractCCReasoningEffortFromBody reads reasoning effort from a Chat Completions
// request body. It checks both nested (reasoning.effort) and flat (reasoning_effort)
// formats used by OpenAI-compatible clients.
func extractCCReasoningEffortFromBody(body []byte, modelCandidates ...string) *string {
	raw := strings.TrimSpace(gjson.GetBytes(body, "reasoning.effort").String())
	if raw == "" {
		raw = strings.TrimSpace(gjson.GetBytes(body, "reasoning_effort").String())
	}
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

// handleCCBufferedFromAnthropic reads Anthropic SSE events, assembles the full
// response, then converts Anthropic → Responses → Chat Completions.
func (s *GatewayService) handleCCBufferedFromAnthropic(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	originalModel string,
	mappedModel string,
	reasoningEffort *string,
	startTime time.Time,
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
		// SSE 规范允许 `event:xxx`（冒号后无空格）：Kimi 等 Anthropic 兼容上游
		// 返回紧凑格式，严格匹配 "event: " 会丢弃全部事件（#4653 同根因）。
		if data, ok := extractOpenAISSEDataLine(line); ok && strings.TrimSpace(data) == "[DONE]" {
			evidence.observe("", "[DONE]")
			continue
		}
		eventType, ok := extractOpenAISSEEventLine(line)
		if !ok {
			continue
		}

		if !scanner.Scan() {
			break
		}
		payload, ok := extractOpenAISSEDataLine(scanner.Text())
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
			continue
		}

		// message_start carries the initial response structure and cache usage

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
				case "input_json_delta":
					finalResp.Content[idx].Input = appendRawJSON(finalResp.Content[idx].Input, event.Delta.PartialJSON)
				}
			}
		}
	}

	readErr = scanner.Err()
	if err := readErr; err != nil {
		if !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
			logger.L().Warn("forward_as_cc buffered: read error",
				zap.Error(err),
				zap.String("request_id", requestID),
			)
		}
	}

	if err := evidence.finish(readErr, finalResp != nil); err != nil {
		writeUpstreamConversionError(c, resp, "anthropic", PreOutputProtocolChat, "server_error", "", gatewayConversionText("Upstream stream ended without a complete response"), nil)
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

	// Chain: Anthropic → Responses → Chat Completions

	responsesResp, conversionErr := apicompat.AnthropicToResponsesResponseWithBridgeOptions(finalResp, opts)
	if conversionErr != nil {
		writeUpstreamConversionError(c, resp, "anthropic", PreOutputProtocolChat, "server_error", "", conversionErrorText(conversionErr), conversionErr)
		return nil, conversionErr
	}
	if err := m7RestoreBridgeResponse(responsesResp, opts); err != nil {
		return nil, err
	}
	if err := apicompat.ValidateResponsesForChat(responsesResp); opts.Bridge != nil && err != nil {
		writeUpstreamConversionError(c, resp, "anthropic", PreOutputProtocolChat, "server_error", "", conversionErrorText(err), err)
		return nil, err
	}
	ccResp := apicompat.ResponsesToChatCompletions(responsesResp, originalModel)

	if s.responseHeaderFilter != nil {
		responseheaders.WriteFilteredHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)
	}
	// 非流式响应必须是 application/json。上游被强制流式后会返回
	// Content-Type: text/event-stream，经 WriteFilteredHeaders 透传后会污染
	// 响应头；而 c.Data/c.JSON 走 Gin 的 writeContentType（仅当头不存在时才设置），
	// 无法覆盖已存在的 SSE 头。这里显式 Set 强制改回 JSON，避免下游中间层
	// （如 new-api）按 Content-Type 误判为流式。
	c.Writer.Header().Set("Content-Type", "application/json; charset=utf-8")
	// Marshal then bytes-replace so tool name mapping is reversed at byte level
	// (parity with Parrot non-stream flow that marshals → restore → emit).
	if respBytes, err := json.Marshal(ccResp); err == nil {
		respBytes = reverseToolNamesIfPresent(c, respBytes)
		c.Data(http.StatusOK, "application/json; charset=utf-8", respBytes)
	} else {
		c.JSON(http.StatusOK, ccResp)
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

// handleCCStreamingFromAnthropic reads Anthropic SSE events, converts each
// to Responses events, then to Chat Completions chunks, and writes them.
func (s *GatewayService) handleCCStreamingFromAnthropic(
	resp *http.Response,
	c *gin.Context,
	account *Account,
	originalModel string,
	mappedModel string,
	reasoningEffort *string,
	startTime time.Time,
	options ...apicompat.ConversionOptions,
) (*ForwardResult, error) {
	opts := m7SelectedConversionOptions(options)
	requestID := resp.Header.Get("x-request-id")

	// Use Anthropic→Responses state machine, then convert Responses→CC
	bridgeRestorer := m7BridgeStreamRestorer(opts)
	anthState := apicompat.NewAnthropicEventToResponsesState()
	anthState.Model = originalModel
	ccState := apicompat.NewResponsesEventToChatState()
	ccState.Model = originalModel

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

	var stream *gatewayConvertStream
	chunkFrames := func(resEvt *apicompat.ResponsesStreamEvent, hold bool) []string {
		// xy2api resilience (W1.1): a staged stream sends the role chunk with
		// its first content instead of on response.created.
		var ccChunks []apicompat.ChatCompletionsChunk
		if stream.staging {
			ccChunks = deferredOpenAIChatChunks(resEvt, ccState, hold)
		} else {
			ccChunks = apicompat.ResponsesEventToChatChunks(resEvt, ccState)
		}
		if err := ccState.Err(); err != nil {
			writeUpstreamConversionError(c, resp, "anthropic", PreOutputProtocolChat, "server_error", "", conversionErrorText(err), err)
			return nil
		}
		var frames []string
		for _, chunk := range ccChunks {
			sse, err := apicompat.ChatChunkToSSE(chunk)
			if err != nil {
				continue
			}
			// Reverse tool name mapping: fake → real, per-chunk bytes.Replace.
			// c 可能持有请求侧注入的 ToolNameRewrite；无则仅做静态前缀还原。
			frames = append(frames, string(reverseToolNamesIfPresent(c, []byte(sse))))
		}
		return frames
	}

	processAnthropicEvent := func(event *apicompat.AnthropicStreamEvent, payload string, hold bool) []string {
		// Forward received usage regardless of the client stream_options.
		// The intermediate Responses converter synthesizes usage even when absent.
		ccState.IncludeUsage = ccState.IncludeUsage || anthropicChatStreamHasUsage(event, payload)
		if firstChunk {
			firstChunk = false
			ms := int(time.Since(startTime).Milliseconds())
			firstTokenMs = &ms
		}

		// Keep the outward Responses/Chat usage on the same normalized buckets used
		// for billing, including converter handlers that consume event usage.
		syncAnthropicResponsesUsage(anthState, usage)
		normalizeAnthropicEventUsageForResponses(event, usage)

		// Chain: Anthropic event → Responses events → CC chunks
		var frames []string
		for _, resEvt := range m7RestoreBridgeEvents(apicompat.AnthropicEventToResponsesEventsWithBridgeOptions(event, anthState, opts), bridgeRestorer) {
			frames = append(frames, chunkFrames(&resEvt, hold)...)
		}
		return frames
	}

	// Finalize both state machines, then the [DONE] marker.
	finalizeStream := func() []string {
		if firstConversionFailure(anthState.Err(), bridgeRestorer.Err(), ccState.Err()) != nil {
			return nil
		}
		if !stream.sawStop || stream.sawFailure {
			apicompat.FinalizeResponsesChatStreamWithTerminal(ccState, false)
			writeUpstreamConversionError(c, resp, "anthropic", PreOutputProtocolChat, "server_error", "", gatewayConversionText("Upstream stream ended without a terminal event"), nil)
			return nil
		}
		var frames []string
		for _, resEvt := range m7RestoreBridgeEvents(apicompat.FinalizeAnthropicResponsesStreamWithBridgeOptions(anthState, opts), bridgeRestorer) {
			frames = append(frames, chunkFrames(&resEvt, false)...)
		}
		if firstConversionFailure(anthState.Err(), bridgeRestorer.Err(), ccState.Err()) != nil {
			return nil
		}
		for _, chunk := range apicompat.FinalizeResponsesChatStreamWithTerminal(ccState, stream.sawStop && !stream.sawFailure) {
			if sse, err := apicompat.ChatChunkToSSE(chunk); err == nil {
				frames = append(frames, string(reverseToolNamesIfPresent(c, []byte(sse))))
			}
		}
		if ccState.Err() != nil {
			return nil
		}
		return append(frames, "data: [DONE]\n\n")
	}

	// xy2api resilience (W1.1, W1.2): the driver reads the Anthropic stream,
	// stages the role chunk and ends a broken stream with an error chunk.
	stream = s.newGatewayConvertStream(c, resp, account, gatewayConvertChat, mappedModel, gatewayConvertHooks{
		observeUsage: func(event *apicompat.AnthropicStreamEvent) {
			// Extract usage from message_delta
			if event.Type == "message_delta" && event.Usage != nil {
				mergeAnthropicUsage(&usage, *event.Usage)
			}
			// Also capture usage from message_start (carries cache fields)
			if event.Type == "message_start" && event.Message != nil {
				mergeAnthropicUsage(&usage, event.Message.Usage)
			}
		},
		convert:                processAnthropicEvent,
		terminalMappingHandled: opts.Bridge != nil,
		conversionError: func() error {
			if err := bridgeRestorer.Err(); err != nil {
				return err
			}
			if err := anthState.Err(); err != nil {
				return err
			}
			return ccState.Err()
		},
		finalize: finalizeStream,
		failure:  gatewayChatFailureFrames,
	})
	outcome := stream.run()
	copyAnthropicUpstreamTarget(stream.ctx(), outcome.err)
	if outcome.noResult {
		return nil, outcome.err
	}
	result := resultWithUsage()
	result.ResponseFactsKnown, result.UsagePresent, result.UsageSource = outcome.ResponseFactsKnown, outcome.UsagePresent, outcome.UsageSource
	result.TerminalSeen, result.TerminalValid, result.ResponseBodyKind = outcome.TerminalSeen, outcome.TerminalValid, outcome.ResponseBodyKind
	if err := ccState.Err(); err != nil && outcome.err == nil {
		writeUpstreamConversionError(c, resp, "anthropic", PreOutputProtocolChat, "server_error", "", conversionErrorText(err), err)
		outcome.err = err
	}
	result.ClientDisconnect = stream.guarded && stream.gone
	return result, outcome.err
}

// writeGatewayCCError writes an error in OpenAI Chat Completions format for
// the Anthropic-upstream CC forwarding path.
func writeGatewayCCError(c *gin.Context, statusCode int, errType, message string) {
	WriteTargetProtocolError(c, PreOutputProtocolChat, statusCode, errType, "", "", message)
}

// anthropicChatStreamHasUsage distinguishes an explicit zero-valued usage object
// from omitted/null usage before the Anthropic→Responses conversion loses that distinction.
func anthropicChatStreamHasUsage(event *apicompat.AnthropicStreamEvent, payload string) bool {
	switch event.Type {
	case "message_start":
		return event.Message != nil && gjson.Get(payload, "message.usage").IsObject()
	case "message_delta":
		return event.Usage != nil
	default:
		return false
	}
}
