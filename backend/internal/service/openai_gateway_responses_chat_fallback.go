package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/responseheaders"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
	"go.uber.org/zap"
)

// forwardResponsesViaRawChatCompletions serves /v1/responses clients through an
// upstream that only supports /v1/chat/completions.
func (s *OpenAIGatewayService) forwardResponsesViaRawChatCompletions(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	body []byte,
) (schedResult *OpenAIForwardResult, schedErr error) {
	if err := validateSameAccountChatResources(c, body); err != nil {
		return nil, err
	}
	if err := validateOpenAIResponsesBridgeState(c, body); err != nil {
		return nil, err
	}
	ctx = WithFinalReasoningEffortRequest(ctx, body)
	opts := m7BridgeConversionOptions(ctx, account)
	startTime := time.Now()

	var responsesReq apicompat.ResponsesRequest
	if err := json.Unmarshal(body, &responsesReq); err != nil {
		writeOpenAIResponsesFallbackError(c, http.StatusBadRequest, "invalid_request_error", "Failed to parse request body")
		return nil, fmt.Errorf("parse responses request: %w", err)
	}
	reasoningCache := s.responsesReasoningCache(ctx, c, body)
	originalModel := strings.TrimSpace(responsesReq.Model)
	if originalModel == "" {
		writeOpenAIResponsesFallbackError(c, http.StatusBadRequest, "invalid_request_error", "model is required")
		return nil, fmt.Errorf("missing model in request")
	}

	billingModel, upstreamModel := resolveOpenAICompatForwardModels(account, originalModel, "")
	var projectionErr error
	body, projectionErr = applyM7FinalReasoning(ctx, c, account, body, upstreamModel, "responses", PreOutputProtocolResponses)
	if projectionErr != nil {
		return nil, projectionErr
	}
	if err := json.Unmarshal(body, &responsesReq); err != nil {
		return nil, err
	}

	if pendingOpenAISiteRefusal(ctx) != nil && openAIRequestStaysWithSite(ctx, c) {
		// The conversion would drop the checkpoint without a word.
		return nil, passOverOpenAIChatOnlyAccount(account)
	}

	responsesReq.Model = upstreamModel
	clientStream := responsesReq.Stream

	ctx, err := s.bindUnifiedCatalogEvidence(ctx, c, account, upstreamModel, opts.Bridge)
	if err != nil {
		writeOpenAIResponsesFallbackError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
		return nil, err
	}
	chatOpts := &apicompat.ResponsesToChatOptions{Bridge: opts.Bridge, Record: opts.Record}
	if reasoningCache != nil {
		chatOpts.LoadReasoningContent = func(ids []string) map[string]string {
			return reasoningCache.lookup(ctx, c, ids)
		}
	}
	chatReq, catalogPlan, err := apicompat.ResponsesToChatWithCatalog(&responsesReq, chatOpts)
	if err != nil {
		writeOpenAIResponsesFallbackError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
		return nil, fmt.Errorf("convert responses to chat completions: %w", err)
	}

	customTools, functionTools, toolSearch, namespaceTools := catalogPlan.ChatIndexes()
	ctx = resilience.WithDiagnosticCatalog(ctx, catalogPlan.State())
	opts.ChatDelivery, err = catalogPlan.ChatDelivery(&responsesReq, chatReq, opts.Bridge)
	if err != nil {
		writeOpenAIResponsesFallbackError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
		return nil, fmt.Errorf("bind responses tool delivery: %w", err)
	}

	if err := validateGPT61SolCompatRequest(body, upstreamModel); err != nil {
		writeOpenAIResponsesFallbackError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
		return nil, err
	}
	if openai.RequiresResponsesForToolCalls(upstreamModel) && catalogPlan.HasDeclarations() && !responsesToolsExplicitlyDisabledForText(body) {
		if pendingOpenAISiteRefusal(ctx) != nil {
			return nil, passOverOpenAIChatOnlyAccount(account)
		}
		err := fmt.Errorf("%s requires Responses for tool calls; this account only supports Chat Completions", upstreamModel)
		writeOpenAIResponsesFallbackError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
		return nil, err
	}
	var reasoningEffort *string
	chatReq.Model = upstreamModel
	if openai.GPT62ModelID(upstreamModel) != "" {
		chatReq.Temperature, chatReq.TopP = nil, nil
	}
	if clientStream {
		chatReq.StreamOptions = &apicompat.ChatStreamOptions{IncludeUsage: true}
	}

	chatBody, err := json.Marshal(chatReq)
	if err != nil {
		return nil, fmt.Errorf("marshal chat completions fallback request: %w", err)
	}
	chatBody, err = s.applyOpenAIFastPolicyToBody(context.WithValue(ctx, openAITierEndpointKey{}, APIProtocolChatCompletions), account, upstreamModel, chatBody)
	if err != nil {
		var blocked *OpenAIFastBlockedError
		if errors.As(err, &blocked) {
			writeOpenAIFastPolicyBlockedResponse(c, blocked)
		}
		return nil, err
	}
	// /v1/responses 降级到 raw CC 的出站与 forwardAsRawChatCompletions 共用同一个
	// 独立 Ollama Cloud token 钩子；chatReq.Model 已是模型映射后的 upstreamModel。
	chatBody = clampOllamaCloudUpstreamMaxTokens(account, chatBody)
	chatBody, err = finalizeM7ReasoningPolicy(ctx, c, account, chatBody, upstreamModel, "chat", PreOutputProtocolResponses)
	if err != nil {
		return nil, err
	}
	// Keep the final outbound tier for usage-time reconciliation. A policy
	// filter that removes the field therefore leaves this nil.
	serviceTier := extractOpenAIServiceTierFromBody(chatBody)

	logger.L().Debug("openai responses: forwarding via raw chat completions",
		zap.Int64("account_id", account.ID),
		zap.String("original_model", originalModel),
		zap.String("billing_model", billingModel),
		zap.String("upstream_model", upstreamModel),
		zap.Bool("stream", clientStream),
	)
	SetOpsUpstreamModel(c, upstreamModel)

	// Build and send upstream request via the shared CC pipeline
	apiKey, targetURL, err := s.resolveCCFallbackTarget(account)
	if err != nil {
		return nil, err
	}
	var schedCapture *schedAttemptCapture
	defer func() {
		rethrowSchedAttemptPanic(schedCapture, recover())
		schedCapture.finish(schedResult, schedErr)
	}()
	resp, err := s.sendCCUpstreamRequest(ctx, c, account, targetURL, chatBody, clientStream, apiKey, account.GetOpenAIUserAgent(), "", &reasoningEffort, &schedCapture)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode >= 400 {
		respBody, upstreamMsg := s.readOpenAIUpstreamError(resp)
		schedCapture.finishHTTP(resp, respBody)
		if ctx = markOpenAIPersistentEffortRefusal(ctx, account, body, resp.StatusCode, respBody); openAIPersistentEffortRefused(ctx) {
			if foErr := s.failoverOpenAIPersistentEffortRefusal(ctx, c, account, resp, body, respBody, upstreamModel); foErr != nil {
				return nil, foErr
			}
			return s.handleErrorResponse(ctx, resp, c, account, chatBody, billingModel)
		}
		if foErr := s.failoverOpenAIUpstreamHTTPError(ctx, c, account, resp, respBody, upstreamMsg, upstreamModel); foErr != nil {
			return nil, foErr
		}
		return s.handleErrorResponse(ctx, resp, c, account, chatBody, billingModel)
	}

	if clientStream {
		return s.streamChatCompletionsAsResponses(c, resp, account, originalModel, customTools, functionTools, toolSearch, namespaceTools, billingModel, upstreamModel, reasoningEffort, serviceTier, startTime, reasoningCache, opts)
	}
	return s.bufferChatCompletionsAsResponses(c, resp, account, originalModel, customTools, functionTools, toolSearch, namespaceTools, billingModel, upstreamModel, reasoningEffort, serviceTier, startTime, reasoningCache, opts)
}

func (s *OpenAIGatewayService) bufferChatCompletionsAsResponses(
	c *gin.Context,
	resp *http.Response,
	account *Account,
	originalModel string,
	customTools map[string]bool,
	functionTools map[string]bool,
	toolSearch bool,
	namespaceTools map[string]apicompat.NamespacedToolName,
	billingModel string,
	upstreamModel string,
	reasoningEffort *string,
	serviceTier *string,
	startTime time.Time,
	reasoningCache *scopedResponsesReasoningCache,
	options ...apicompat.ConversionOptions,
) (result *OpenAIForwardResult, retErr error) {
	opts := m7SelectedConversionOptions(options)
	facts := OpenAIForwardResult{}
	defer func() { finishOpenAICompatResponse(c, account, result, retErr, &facts) }()
	requestID := resp.Header.Get("x-request-id")
	ccResp, usage, err := s.readCCUpstreamJSONResponse(c, resp, writeOpenAIResponsesFallbackError, &facts)
	if err != nil {
		return nil, err
	}
	if opts.ChatDelivery != nil {
		if err := opts.ChatDelivery.ValidateBuffered(ccResp); err != nil {
			writeCCStreamReadError(c, PreOutputProtocolResponses, err, resp)
			return &OpenAIForwardResult{RequestID: requestID, UpstreamHeaders: resp.Header, Usage: usage, Model: originalModel, BillingModel: billingModel, UpstreamModel: upstreamModel, ReasoningEffort: reasoningEffort, ServiceTier: resolvedOpenAIUpstreamServiceTier(c, serviceTier), Duration: time.Since(startTime), PartialFailure: true}, err
		}
	}
	responsesResp, err := apicompat.ChatCompletionsResponseToResponsesWithBridgeOptions(ccResp, originalModel, customTools, functionTools, toolSearch, namespaceTools, opts)
	if err != nil {
		writeCCStreamReadError(c, PreOutputProtocolResponses, err, resp)
		return &OpenAIForwardResult{RequestID: requestID, UpstreamHeaders: resp.Header, Usage: usage, Model: originalModel, BillingModel: billingModel, UpstreamModel: upstreamModel, ReasoningEffort: reasoningEffort, ServiceTier: resolvedOpenAIUpstreamServiceTier(c, serviceTier), Duration: time.Since(startTime)}, err
	}
	for i := range responsesResp.Output {
		reasoningCache.cacheItem(&responsesResp.Output[i])
	}

	if s.responseHeaderFilter != nil {
		responseheaders.WriteFilteredHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)
	}
	c.JSON(http.StatusOK, responsesResp)

	return &OpenAIForwardResult{
		RequestID:                   requestID,
		UpstreamHeaders:             resp.Header,
		Usage:                       usage,
		Model:                       originalModel,
		BillingModel:                billingModel,
		UpstreamModel:               upstreamModel,
		ReasoningEffort:             reasoningEffort,
		UpstreamResponseServiceTier: observedUpstreamResponseServiceTier(c),
		ServiceTier:                 resolvedOpenAIUpstreamServiceTier(c, serviceTier),
		Stream:                      false,
		Duration:                    time.Since(startTime),
	}, nil
}

func (s *OpenAIGatewayService) streamChatCompletionsAsResponses(
	c *gin.Context,
	resp *http.Response,
	account *Account,
	originalModel string,
	customTools map[string]bool,
	functionTools map[string]bool,
	toolSearch bool,
	namespaceTools map[string]apicompat.NamespacedToolName,
	billingModel string,
	upstreamModel string,
	reasoningEffort *string,
	serviceTier *string,
	startTime time.Time,
	reasoningCache *scopedResponsesReasoningCache,
	options ...apicompat.ConversionOptions,
) (*OpenAIForwardResult, error) {
	opts := m7SelectedConversionOptions(options)
	requestID := resp.Header.Get("x-request-id")
	writeStreamHeaders := s.newStreamHeaderWriter(c, resp.Header)

	state := apicompat.NewChatCompletionsToResponsesStreamState(originalModel)
	state.Bridge = opts.Bridge
	state.CaptureReasoningParts = reasoningCache != nil
	state.ToolContract = opts.ChatDelivery
	state.SetConversionRecorder(opts.Record)
	state.CustomTools = customTools
	state.FunctionTools = functionTools
	state.ToolSearchDeclared = toolSearch
	state.NamespaceTools = namespaceTools
	clientDisconnected := false

	writeEvents := func(events []apicompat.ResponsesStreamEvent) {
		if clientDisconnected || len(events) == 0 {
			return
		}
		writeStreamHeaders()
		for _, event := range events {
			sse, err := apicompat.ResponsesEventToSSE(event)
			if err != nil {
				logger.L().Warn("openai responses chat fallback: failed to marshal stream event",
					zap.Error(err),
					zap.String("request_id", requestID),
				)
				continue
			}
			if _, err := writeConvertedResponsesFrame(c, sse); err != nil {
				clientDisconnected = true
				cancelSchedClient(c)
				logger.L().Debug("openai responses chat fallback: client disconnected, continuing to drain upstream for billing",
					zap.Error(err),
					zap.String("request_id", requestID),
				)
				return
			}
		}
		c.Writer.Flush()
	}

	scan := s.scanCCStream(c, resp, account, PreOutputProtocolResponses, "openai responses chat fallback", requestID, startTime, nil, func(raw []byte) error {
		m7RecordLegacyChatTerminal(c.Request.Context(), raw, opts)
		events := apicompat.ChatCompletionsChunkToResponsesEventsWithBridgeOptions(raw, state)
		if err := state.Err(); err != nil {
			return err
		}
		reasoningCache.cacheEvents(events)
		writeEvents(events)
		return nil
	})
	// The scanner authenticates DONE or complete trailing-meter EOF separately
	// from finish_reason. Give the local finalizer its established tool-complete
	// projection; the upstream facts below remain the scanner's unchanged facts.
	if scan.Err == nil && opts.Bridge != nil && state.FinishReason == "" && len(state.ToolCalls) > 0 {
		state.FinishReason = "tool_calls"
	}
	var finalEvents []apicompat.ResponsesStreamEvent
	if scan.Err == nil {
		if opts.Bridge == nil || state.FinishReason != "length" {
			scan.Err = state.ValidateToolCallArguments()
		}
		if scan.Err == nil {
			finalEvents = apicompat.FinalizeChatCompletionsResponsesStream(state)
			scan.Err = state.Err()
		}
	}

	if scan.Err != nil {
		noUsageBeforeOutput := !c.Writer.Written() && state.Err() != nil && !openAIUsageHasTokens(&scan.Usage)
		if !ProtocolTerminalClaimed(c) {
			writeCCStreamReadError(c, PreOutputProtocolResponses, scan.Err, resp)
		}
		if noUsageBeforeOutput {
			return nil, scan.Err
		}
		return &OpenAIForwardResult{
			ResponseFactsKnown: scan.ResponseFactsKnown,
			UsagePresent:       scan.UsagePresent, UsageSource: scan.UsageSource,
			TerminalSeen: scan.TerminalSeen, TerminalValid: scan.TerminalValid,
			ResponseBodyKind: scan.ResponseBodyKind,
			PartialFailure:   scan.Err != nil,

			RequestID:                   requestID,
			UpstreamHeaders:             resp.Header,
			Usage:                       scan.Usage,
			Model:                       originalModel,
			BillingModel:                billingModel,
			UpstreamModel:               upstreamModel,
			ReasoningEffort:             reasoningEffort,
			UpstreamResponseServiceTier: observedUpstreamResponseServiceTier(c),
			ServiceTier:                 resolvedOpenAIUpstreamServiceTier(c, serviceTier),
			Stream:                      true,
			Duration:                    time.Since(startTime),
			FirstTokenMs:                schedFirstEvent(c, startTime, scan.FirstTokenMs),
		}, fmt.Errorf("stream usage incomplete: %w", scan.Err)
	}
	reasoningCache.cacheEvents(finalEvents)
	writeEvents(finalEvents)
	if !clientDisconnected {
		writeStreamHeaders()
		if _, err := writeConvertedResponsesFrame(c, "data: [DONE]\n\n"); err != nil {
			clientDisconnected = true
			cancelSchedClient(c)
		}
		if !clientDisconnected {
			c.Writer.Flush()
		}
	}
	if !clientDisconnected {
		ClaimProtocolTerminal(c)
	}
	if !scan.SawDone {
		logCCStreamMissingDoneSentinel("openai responses chat fallback", requestID)
	}

	return &OpenAIForwardResult{
		ResponseFactsKnown: scan.ResponseFactsKnown,
		UsagePresent:       scan.UsagePresent, UsageSource: scan.UsageSource,
		TerminalSeen: scan.TerminalSeen, TerminalValid: scan.TerminalValid,
		ResponseBodyKind: scan.ResponseBodyKind,
		PartialFailure:   scan.Err != nil,

		RequestID:                   requestID,
		UpstreamHeaders:             resp.Header,
		Usage:                       scan.Usage,
		Model:                       originalModel,
		BillingModel:                billingModel,
		UpstreamModel:               upstreamModel,
		ReasoningEffort:             reasoningEffort,
		UpstreamResponseServiceTier: observedUpstreamResponseServiceTier(c),
		ServiceTier:                 resolvedOpenAIUpstreamServiceTier(c, serviceTier),
		Stream:                      true,
		Duration:                    time.Since(startTime),
		FirstTokenMs:                schedFirstEvent(c, startTime, scan.FirstTokenMs),
	}, nil
}

func chatChunkStartsResponsesOutput(chunk *apicompat.ChatCompletionsChunk) bool {
	if chunk == nil {
		return false
	}
	for _, choice := range chunk.Choices {
		if choice.Delta.Content != nil || choice.Delta.ReasoningContent != nil || len(choice.Delta.ToolCalls) > 0 {
			return true
		}
	}
	return false
}

// deepSeekChatReasoningPlaceholderText 是 Chat Completions 侧 thinking-mode
// 占位明文。必须是单个空格：DeepSeek 拒绝空串，非空即可通过；LiteLLM 同样注入
// 单个空格。
const deepSeekChatReasoningPlaceholderText = " "

// targetsDeepSeekAPIHost 报告该账号实际上游是否是 DeepSeek 官方 API。
// platform=deepseek 直接命中；platform=openai 但 base_url 指向
// api.deepseek.com 的映射账号同样命中（Codex 把 GPT 模型名映射到 DeepSeek
// 时的典型接入方式）。
func targetsDeepSeekAPIHost(account *Account) bool {
	if account == nil {
		return false
	}
	if account.Platform == PlatformDeepseek {
		return true
	}
	u, err := url.Parse(strings.TrimSpace(account.GetOpenAIBaseURL()))
	if err != nil {
		return false
	}
	ds, err := url.Parse(DefaultDeepseekBaseURL)
	if err != nil {
		return false
	}
	return strings.EqualFold(u.Hostname(), ds.Hostname())
}

// targetsOpenCodeZenUpstream 报告该账号上游是否是官方 OpenCode Zen / Go 网关。
// platform=opencode_go 直接命中；其他平台按 base_url 主机判定，覆盖用 API Key
// 直接把 openai 平台账号指向 opencode.ai 的接入方式。
func targetsOpenCodeZenUpstream(account *Account) bool {
	if account == nil {
		return false
	}
	if account.IsOpenCodeGo() {
		return true
	}
	return isOfficialOpenCodeHost(account.GetOpenAIBaseURL())
}

// isDeepSeekCatalogModel 判定（剥掉 opencode 前缀后的）模型 ID 是否属于
// DeepSeek 系列，例如 deepseek-v4-flash / deepseek-v4.1-flash / deepseek-chat。
func isDeepSeekCatalogModel(model string) bool {
	return strings.HasPrefix(normalizeOpenCodeGoModelID(model), "deepseek")
}

// requiresDeepSeekChatReasoning 报告该 Chat Completions 请求的上游是否按
// DeepSeek thinking mode 语义校验 reasoning_content。
//
// DeepSeek 官方 API 直接命中。OpenCode Zen / Go 是转发型订阅网关：deepseek-*
// 模型由 DeepSeek 实际承载，同一条 400 原文会被一字不差地回吐，所以按
// 「官方 OpenCode 上游 + deepseek-* 模型」补一条判定。
//
// 不放宽成「任意上游的 deepseek-* 模型名」：占位符是写进请求体的额外字段，
// 对没有这条约束的上游属于无谓改写，且可能触发未知字段校验。
func requiresDeepSeekChatReasoning(account *Account, body []byte) bool {
	if targetsDeepSeekAPIHost(account) {
		return true
	}
	if !targetsOpenCodeZenUpstream(account) {
		return false
	}
	return isDeepSeekCatalogModel(gjson.GetBytes(body, "model").String())
}

// ensureDeepSeekChatReasoningPlaceholders 给缺 reasoning_content 的 assistant
// 消息补单个空格占位。DeepSeek thinking mode 要求历史里每条产生过思维的
// assistant 消息都回传该字段，否则 400
// "The `reasoning_content` in the thinking mode must be passed back to the API"。
//
// 桥接会从 summary / 缓存回注真实明文；这里只填仍为空的缺口，不覆盖已有内容。
// 判定见 requiresDeepSeekChatReasoning，不命中的上游原样返回（字节不变）。
func ensureDeepSeekChatReasoningPlaceholders(account *Account, body []byte) []byte {
	if !requiresDeepSeekChatReasoning(account, body) {
		return body
	}
	messages := gjson.GetBytes(body, "messages")
	if !messages.IsArray() {
		return body
	}
	updated := body
	changed := false
	for i, msg := range messages.Array() {
		if strings.TrimSpace(msg.Get("role").String()) != "assistant" {
			continue
		}
		if msg.Get("reasoning_content").String() != "" {
			continue
		}
		next, err := sjson.SetBytes(updated, "messages."+strconv.Itoa(i)+".reasoning_content", deepSeekChatReasoningPlaceholderText)
		if err != nil {
			return body
		}
		updated = next
		changed = true
	}
	if !changed {
		return body
	}
	return updated
}
