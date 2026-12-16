package service

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/ctxkey"
	"github.com/liulixin-lex/xy2api/internal/pkg/googleapi"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/responseheaders"
	"github.com/tidwall/gjson"
	"go.uber.org/zap"
)

// 本文件收敛三个 CC（Chat Completions）forwarder 之间重复的 HTTP 管线与 SSE
// 循环骨架（PR #3802 遗留项）：
//
//   - forwardAsRawChatCompletions          （原生 CC 直转）
//   - forwardResponsesViaRawChatCompletions（/v1/responses → CC 回退）
//   - forwardAnthropicViaRawChatCompletions（/v1/messages → CC 回退）
//
// 以及 messages / chat_completions 两条 Responses 主路径中逐字相同的错误处理块。
// 所有 helper 都是对既有内联代码的等价提取，不改变任何行为；各路径的差异
// （GLM effort 归一化、fast policy、Grok 分支、ClientDisconnect 语义等）仍留在
// 调用方，属于有意保留的行为差异，不在此强行统一。

// newUpstreamSSEScanner 构造读取上游 SSE 流的行扫描器，按配置放大单行上限。
// live 记录被丢弃的中转伪保活帧（可为 nil）。
func (s *OpenAIGatewayService) newUpstreamSSEScanner(r io.Reader, live *relayLiveness) *bufio.Scanner {
	scanner := bufio.NewScanner(newOpenAIRelayKeepaliveFilter(r, live))
	maxLineSize := defaultMaxLineSize
	if s.cfg != nil && s.cfg.Gateway.MaxLineSize > 0 {
		maxLineSize = s.cfg.Gateway.MaxLineSize
	}
	scanner.Buffer(make([]byte, 0, 64*1024), maxLineSize)
	return scanner
}

// newStreamHeaderWriter 返回幂等的 SSE 响应头写入闭包：首次调用时透传过滤后的
// 上游响应头并写入标准 SSE 头 + 200 状态码，后续调用为 no-op。延迟到首个事件
// 写出前才提交响应头，使上游早期失败仍可改走 failover 或非流式错误响应。
func (s *OpenAIGatewayService) newStreamHeaderWriter(c *gin.Context, upstream http.Header) func() {
	headersWritten := false
	return func() {
		if headersWritten {
			return
		}
		headersWritten = true
		// A heartbeat may already have committed the response with only the
		// stable headers; the attempt's headers then stay private, as in
		// native first-output staging.
		if c.Writer.Written() {
			return
		}
		if s.responseHeaderFilter != nil {
			responseheaders.WriteFilteredHeaders(c.Writer.Header(), upstream, s.responseHeaderFilter)
		}
		setStableStreamHeaders(c.Writer.Header())
		c.Writer.WriteHeader(http.StatusOK)
	}
}

// writeStableStreamHeaders commits an SSE response with only this gateway's
// stream headers. Heartbeats before the first output use it: the attempt can
// still fail over, so its upstream headers must not reach the client.
func writeStableStreamHeaders(c *gin.Context) {
	if c.Writer.Written() {
		return
	}
	setStableStreamHeaders(c.Writer.Header())
	c.Writer.WriteHeader(http.StatusOK)
}

func setStableStreamHeaders(h http.Header) {
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no")
}

// readOpenAIUpstreamError 读取上游错误体并把 resp.Body 回卷为可重读的副本
// （下游 handleXxxErrorResponse 需要再次读取），返回原始错误体与脱敏后的
// 上游错误消息。
func (s *OpenAIGatewayService) readOpenAIUpstreamError(resp *http.Response) ([]byte, string) {
	respBody := s.readUpstreamErrorBody(resp)
	_ = resp.Body.Close()
	resp.Body = io.NopCloser(bytes.NewReader(respBody))

	upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(respBody))
	upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
	return respBody, upstreamMsg
}

// failoverOpenAIUpstreamHTTPError 对 >=400 的上游响应做 failover 判定：命中时
// 记录 ops 事件、执行账号级错误处置并返回 *UpstreamFailoverError；未命中返回
// nil，调用方继续走各自端点格式的非 failover 错误处理链。
func (s *OpenAIGatewayService) failoverOpenAIUpstreamHTTPError(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	resp *http.Response,
	respBody []byte,
	upstreamMsg string,
	upstreamModel string,
) *UpstreamFailoverError {
	captureOpenAIStateRejection(c, account, respBody, upstreamMsg, "chat", false, nil)
	if failure := s.failoverOpenAIModelAvailability(ctx, c, account, resp, respBody, upstreamModel, false); failure != nil {
		return failure
	}
	if failure := s.failoverOpenAIRelayGroupBlock(ctx, c, account, resp, respBody); failure != nil {
		return failure
	}
	shouldFailover := s.shouldFailoverOpenAIUpstreamResponse(account, resp.StatusCode, upstreamMsg, respBody)
	tempUnscheduled := false
	if c != nil && account != nil && account.Platform != PlatformGrok && !shouldFailover && !IsResponseCommitted(c) && s.rateLimitService != nil {
		tempUnscheduled = s.rateLimitService.CheckErrorPolicy(ctx, account, resp.StatusCode, respBody, upstreamModel) == ErrorPolicyTempUnscheduled
		shouldFailover = tempUnscheduled
	}
	if account != nil && account.Platform == PlatformGrok {
		shouldFailover = s.shouldFailoverGrokUpstreamError(account, resp.StatusCode, respBody)
	}
	if account != nil && account.Platform == PlatformGrok {
		s.handleGrokAccountUpstreamError(withGrokTeamRateLimitModel(ctx, upstreamModel), account, resp.StatusCode, resp.Header, respBody)
	}
	if !shouldFailover {
		return s.failoverOpenAIUnexplainedRejection(ctx, c, account, resp, respBody, upstreamModel)
	}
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
		ResilienceCategory: opsHTTPResilienceCategory(resp.StatusCode, resp.Header, respBody, upstreamMsg, account),
		UpstreamRequestID:  resp.Header.Get("x-request-id"),
		Kind:               "failover",
		Message:            upstreamMsg,
		ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
		Detail:             upstreamDetail,
	})
	shouldDisable := tempUnscheduled
	if account.Platform != PlatformGrok && !tempUnscheduled {
		shouldDisable = s.handleOpenAIAccountUpstreamError(ctx, account, resp.StatusCode, resp.Header, respBody, upstreamModel)
	}
	return s.newOpenAIAccountFailoverError(
		account,
		resp.StatusCode,
		resp.Header,
		respBody,
		upstreamMsg,
		shouldDisable,
		!shouldDisable && account.IsPoolMode() && (account.IsPoolModeRetryableStatus(resp.StatusCode) || isOpenAITransientProcessingError(resp.StatusCode, upstreamMsg, respBody)),
	)
}

// openAIChatCompletionsTargetURL 解析账号的（非 Grok）Chat Completions 上游端点。
func (s *OpenAIGatewayService) openAIChatCompletionsTargetURL(account *Account) (string, error) {
	baseURL := account.GetOpenAIBaseURL()
	if baseURL == "" {
		baseURL = "https://api.openai.com"
	}
	validatedURL, err := s.validateUpstreamBaseURL(baseURL)
	if err != nil {
		return "", fmt.Errorf("invalid base_url: %w", err)
	}
	return buildOpenAIChatCompletionsURL(validatedURL), nil
}

// resolveCCFallbackTarget 解析两条 CC 回退路径共用的账号凭证与上游端点
// （回退路径仅面向 APIKey 账号，凭证恒为 openai api_key）。
func (s *OpenAIGatewayService) resolveCCFallbackTarget(account *Account) (apiKey string, targetURL string, err error) {
	apiKey = strings.TrimSpace(account.GetOpenAIProtocolAPIKey())
	if apiKey == "" {
		return "", "", fmt.Errorf("account %d missing api_key", account.ID)
	}
	targetURL, err = s.openAIChatCompletionsTargetURL(account)
	if err != nil {
		return "", "", err
	}
	return apiKey, targetURL, nil
}

// sendCCUpstreamRequest 构建并发送 CC 上游请求：分离的上游 context、OpenAI HTTP
// profile、标准头（含流式 Accept 切换）、客户端 header 白名单透传、自定义 UA 与
// 账号级 header 覆写，最后经代理发出。传输层失败（DNS/TCP/TLS，无 HTTP 响应）
// 统一由 handleOpenAIUpstreamTransportError 归一为 failover。
//
// userAgent 为空时保留默认 UA；Grok 的默认 UA 兜底由调用方解析后传入。
func (s *OpenAIGatewayService) sendCCUpstreamRequest(
	ctx context.Context,
	c *gin.Context,
	account *Account,
	targetURL string,
	body []byte,
	stream bool,
	bearerToken string,
	userAgent string,
	grokCacheIdentity string,
	actualEffort **string,
	captureOwner ...**schedAttemptCapture,
) (*http.Response, error) {
	var schedCapture *schedAttemptCapture
	if len(captureOwner) > 0 {
		defer func() { *captureOwner[0] = schedCapture }()
	}
	// DeepSeek thinking mode 要求历史 assistant 回传 reasoning_content。
	// Responses→CC 回退在加密-only / 缺 reasoning item 且缓存未命中时会漏掉该
	// 字段，上游 400 "The `reasoning_content` in the thinking mode must be
	// passed back to the API"。在共用出站点补空格占位，真实明文不覆盖。
	body = ensureDeepSeekChatReasoningPlaceholders(account, body)
	upstreamCtx, releaseUpstreamCtx := detachUpstreamContext(ctx)
	upstreamReq, err := newGroupPromptUnregisteredRequest(upstreamCtx, http.MethodPost, targetURL, body, GroupPromptChat)
	releaseUpstreamCtx()
	if err != nil {
		return nil, fmt.Errorf("build upstream request: %w", err)
	}
	// 记录本次实际选择的协议端点，供错误日志和用量日志在没有
	// OpenAIForwardResult（例如 503/传输失败）时使用。每次发送都覆盖，
	// 避免 Gin context 在账号 failover 尝试之间残留旧端点。
	SetActualOpenAIUpstreamEndpoint(c, "/v1/chat/completions")
	upstreamReq = upstreamReq.WithContext(WithHTTPUpstreamProfile(upstreamReq.Context(), HTTPUpstreamProfileOpenAI))
	upstreamReq.Header.Set("Content-Type", "application/json")
	upstreamReq.Header.Set("Authorization", "Bearer "+bearerToken)
	if stream {
		upstreamReq.Header.Set("Accept", "text/event-stream")
	} else {
		upstreamReq.Header.Set("Accept", "application/json")
	}

	// 透传白名单中的客户端 header。详见 openaiCCRawAllowedHeaders 的设计说明。
	for key, values := range c.Request.Header {
		lowerKey := strings.ToLower(key)
		if openaiCCRawAllowedHeaders[lowerKey] {
			for _, v := range values {
				upstreamReq.Header.Add(key, v)
			}
		}
	}
	if userAgent != "" {
		upstreamReq.Header.Set("user-agent", userAgent)
	}

	if account.Platform == PlatformGrok {
		if account.IsGrokOAuth() {
			applyGrokCLIHeaders(upstreamReq.Header)
		}
		applyGrokCacheHeaders(upstreamReq.Header, grokCacheIdentity)
	}
	// 官方 OpenCode / Command Code 上游收敛为规范客户端 UA：客户端透传的编程库
	// UA 会命中其前置 Cloudflare bot 拦截（CF 1010/403），并被计入账号 403 strike。
	applyOpenCodeUpstreamUserAgent(account, targetURL, upstreamReq.Header)

	// 账号级请求头覆写：放在所有内置默认头（含 Grok CLI 身份头）之后应用，
	// 使配置值获得除共享传输层强制头之外的最高优先级。
	account.ApplyHeaderOverrides(upstreamReq.Header)
	applyOpenCodeSessionHeader(c, account, targetURL, upstreamReq.Header, body)
	s.prepareQualityHTTP(ctx, c, account, upstreamReq, body)
	s.captureCacheRequestDiagnostic(c, upstreamReq)
	if actualEffort != nil {
		*actualEffort = extractOpenAIReasoningEffortFromRequest(upstreamReq)
	}

	proxyURL := ""
	if account.ProxyID != nil && account.Proxy != nil {
		proxyURL = account.Proxy.URL()
	}
	if err := recheckUnifiedCatalogDispatch(ctx, account, upstreamReq); err != nil {
		writeOpenAIResponsesFallbackError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
		return nil, err
	}
	resp, err := s.sendSchedHTTP(ctx, account, upstreamReq, proxyURL, body, stream, &schedCapture)
	if err != nil {
		schedCapture.finish(nil, err)
	}
	if err != nil {
		return nil, s.handleOpenAIUpstreamTransportError(ctx, c, account, err, false)
	}
	return resp, nil
}

// ccStreamScanState 是 scanCCStream 返回的读取状态快照。
type ccStreamScanState struct {
	ResponseFactsKnown bool
	UsagePresent       bool
	UsageSource        string
	TerminalSeen       bool
	TerminalValid      bool
	ResponseBodyKind   string

	// Usage 为 include_usage chunk 中最近一次出现的用量（上游可能重复发送，
	// 总是保留最新值）；终态事件中的用量由调用方在 finalize 阶段自行覆盖。
	Usage OpenAIUsage
	// FirstTokenMs 为首个实际输出 chunk（排除 usage-only chunk）的到达时延。
	FirstTokenMs *int
	// SawDone 表示上游发出了 [DONE] 哨兵。
	SawDone bool
	// Err 为 scanner 读错误（客户端 context 取消不属于此类，会原样带出）。
	// 非 nil 时调用方必须跳过 finalize 并返回 usage-incomplete 错误，避免
	// 把上游截断伪装成正常收尾。
	Err error
}

// scanCCStream 驱动两条 CC 回退路径共享的 SSE 读循环：提取 data 行、在 [DONE]
// 哨兵处停止、保留最新 usage、记录首 token 时延，并把每个解析成功的 chunk 交给
// emit 回调做各自的协议转换与写出。读错误按既有约定过滤 context 取消类噪声后
// 记入 Warn 日志。
func (s *OpenAIGatewayService) scanCCStream(
	c *gin.Context,
	resp *http.Response,
	account *Account,
	protocol string,
	logPrefix string,
	requestID string,
	startTime time.Time,
	emit func(*apicompat.ChatCompletionsChunk),
	emitRaw ...func([]byte) error,
) ccStreamScanState {
	st := ccStreamScanState{ResponseFactsKnown: true, UsageSource: "missing", ResponseBodyKind: "sse"}
	var terminal openAIRawStreamTerminalState
	var parser m7CompatSSEFrameParser
	defer func() {
		if c != nil && c.Request != nil && account != nil {
			resilience.StateFrom(c.Request.Context()).SetGatewayResponseFacts(account.ID, st.ResponseFactsKnown, st.UsagePresent, st.UsageSource, st.TerminalSeen, st.TerminalValid, st.ResponseBodyKind)
		}
	}()
	latchConversionError := func(err error) bool {
		st.Err = err
		if !c.Writer.Written() {
			_ = resp.Body.Close()
			return true
		}
		// Deliver the terminal before waiting for the remaining upstream usage.
		writeCCStreamReadError(c, protocol, err, resp)
		return false
	}
	processFrame := func(frame openAICompatSSEFrame) bool {
		payload := strings.TrimSpace(frame.Data)
		terminal.ObserveDataLine(payload)
		if frame.EventType == "error" && gjson.Valid(payload) {
			terminal.failurePayload = payload
		}
		st.TerminalSeen = terminal.sawDone || terminal.sawFinishReason || terminal.failurePayload != ""
		st.TerminalValid = st.TerminalSeen && !terminal.sawMalformed
		observeSchedPayload(c, []byte(payload))
		if u := extractCCStreamUsage(payload); u != nil {
			st.Usage = *u
			st.UsagePresent = true
			st.UsageSource = "upstream_sse_progressive"
		}
		// After conversion fails, later frames only contribute usage.
		if st.Err != nil {
			if payload == "[DONE]" {
				st.SawDone = true
				return true
			}
			return false
		}
		if terminal.sawMalformed || terminal.failurePayload != "" {
			st.Err = &apicompat.UpstreamConversionError{Field: "stream", Reason: "invalid or failed Chat Completions stream frame", SourceProtocol: "chat"}
			return true
		}
		if terminal.pendingMalformed {
			return false // A later valid event can resolve a non-JSON keepalive.
		}
		if payload == "[DONE]" {
			st.SawDone = true
			return true
		}
		if observer := upstreamResponseModelObserverFromContext(c); observer != nil {
			observer.ObserveOpenAI([]byte(payload), "")
		}
		if len(emitRaw) > 0 && emitRaw[0] != nil {
			if st.FirstTokenMs == nil && !isOpenAIChatUsageOnlyStreamChunk(payload) && (gjson.Get(payload, "choices.0.delta.content").String() != "" || gjson.Get(payload, "choices.0.delta.reasoning_content").String() != "" || len(gjson.Get(payload, "choices.0.delta.tool_calls").Array()) > 0) {
				ms := int(time.Since(startTime).Milliseconds())
				st.FirstTokenMs = &ms
				schedFirstEvent(c, startTime, &ms)
			}
			if err := emitRaw[0]([]byte(payload)); err != nil {
				return latchConversionError(err)
			}
			return false
		}
		var chunk apicompat.ChatCompletionsChunk
		if err := json.Unmarshal([]byte(payload), &chunk); err != nil {
			return latchConversionError(&apicompat.UpstreamConversionError{Field: "stream", Reason: "invalid Chat Completions chunk", SourceProtocol: "chat"})
		}
		if st.FirstTokenMs == nil && !isOpenAIChatUsageOnlyStreamChunk(payload) && chatChunkStartsResponsesOutput(&chunk) {
			ms := int(time.Since(startTime).Milliseconds())
			st.FirstTokenMs = &ms
			schedFirstEvent(c, startTime, &ms)
		}
		for _, choice := range chunk.Choices {
			if choice.FinishReason != nil {
				recordConvertedTerminalMapping(c.Request.Context(), "chat", "responses", "", *choice.FinishReason)
			}
		}
		emit(&chunk)
		return false
	}
	scanner := s.newUpstreamSSEScanner(resp.Body, relayLivenessFor(c, account))
	for scanner.Scan() {
		if frame, complete := parser.AddLine(scanner.Text()); complete && processFrame(frame) {
			break
		}
	}
	if !st.SawDone {
		if frame, complete := parser.Finish(); complete {
			processFrame(frame)
		}
	}
	if err := scanner.Err(); err != nil && st.Err == nil && !terminal.Terminated() {
		noteSchedError(c, err)
		if !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
			logger.L().Warn(logPrefix+": stream read error", zap.Error(err), zap.String("request_id", requestID))
		}
		st.Err = err
	}
	// The existing empty/role/meter-only answer remains eligible. An active
	// generation needs finish, DONE, or a complete trailing meter and clean EOF.
	if st.Err == nil && terminal.IsTruncated(true) {
		st.Err = ErrOpenAIUpstreamStreamTruncated
	}

	if st.Err == nil && terminal.sawCompleteTrailingUsage {
		currentSchedAttempt(c.Request.Context()).markTerminal()
	}

	return st
}

func writeCCStreamReadError(c *gin.Context, protocol string, err error, responses ...*http.Response) {
	code, message := classifyOpenAIUpstreamStreamReadError(err)
	var conversion *apicompat.UpstreamConversionError
	if errors.As(err, &conversion) {
		const conversionMessage = "Invalid upstream Chat Completions stream"
		errType := "server_error"
		if protocol == PreOutputProtocolAnthropic {
			errType = "api_error"
		}
		var resp *http.Response
		if len(responses) > 0 {
			resp = responses[0]
		}
		writeUpstreamConversionError(c, resp, "chat", protocol, errType, "", gatewayConversionText(conversionMessage), err)
		return
	}
	errType := "server_error"
	if protocol == PreOutputProtocolAnthropic {
		errType = "api_error"
	}
	WriteTargetProtocolError(c, protocol, http.StatusBadGateway, errType, code, "", MarkOpsGatewayTerminalError(c, message))
}

// logCCStreamMissingDoneSentinel 记录"上游未发 [DONE] 哨兵即结束"的 debug 日志。
func logCCStreamMissingDoneSentinel(logPrefix, requestID string) {
	logger.L().Debug(logPrefix+": upstream stream ended without done sentinel",
		zap.String("request_id", requestID),
	)
}

// readCCUpstreamJSONResponse 读取并解析 CC 非流式 JSON 响应，失败时以调用方
// 端点格式回写错误；成功时顺带提取 usage。
func (s *OpenAIGatewayService) readCCUpstreamJSONResponse(
	c *gin.Context,
	resp *http.Response,
	writeError compatErrorWriter,
	factsOut ...*OpenAIForwardResult,
) (_ *apicompat.ChatCompletionsResponse, _ OpenAIUsage, retErr error) {
	facts := OpenAIForwardResult{ResponseFactsKnown: true, UsageSource: "missing", ResponseBodyKind: "json"}
	defer func() {
		if len(factsOut) > 0 && factsOut[0] != nil {
			*factsOut[0] = facts
		}
	}()
	respBody, err := ReadUpstreamResponseBody(resp.Body, s.cfg, c, openAITooLargeError)
	if err != nil {
		classified := nonstreamReadError(c.Request.Context(), resp, err)
		var failover *UpstreamFailoverError
		if errors.As(classified, &failover) {
			return nil, OpenAIUsage{}, classified
		}
		if !errors.Is(err, ErrUpstreamResponseBodyTooLarge) {
			writeError(c, http.StatusBadGateway, "api_error", "Failed to read upstream response")
		}
		return nil, OpenAIUsage{}, fmt.Errorf("read upstream body: %w", err)
	}

	if _, present := openAIResponsesUsageEvidence(respBody, "upstream_json"); present {
		facts.UsagePresent = true
		facts.UsageSource = "upstream_json"
	}
	var ccResp apicompat.ChatCompletionsResponse
	if err := json.Unmarshal(respBody, &ccResp); err != nil {
		writeError(c, http.StatusBadGateway, "api_error", "Failed to parse upstream response")
		return nil, OpenAIUsage{}, fmt.Errorf("parse chat completions response: %w", err)
	}
	// 观察上游 CC JSON 回显的 model / service_tier（计费以回显为准）。
	// CC JSON 无 type 字段，按 untyped payload 观察（上游约束）。
	observeSchedPayload(c, respBody)
	if observer := upstreamResponseModelObserverFromContext(c); observer != nil {
		observer.ObserveOpenAI(respBody, "")
	}

	usage := OpenAIUsage{}
	if parsed, ok := extractOpenAIUsageFromJSONBytes(respBody); ok {
		usage = parsed
	}
	return &ccResp, usage, nil
}

// writeOpenAIResponsesFallbackError 保留回退路径的旧入口，按实际提交状态
// 写 Responses JSON 错误或一次 SSE 失败终态。
func writeOpenAIResponsesFallbackError(c *gin.Context, statusCode int, errType, message string) {
	WriteTargetProtocolError(c, PreOutputProtocolResponses, statusCode, errType, "", "", message)
}

// WriteTargetProtocolError finishes an inbound protocol once, after stopping its
// heartbeat. True means this call claimed the terminal (including write failure).
// An existing terminal, written JSON or canceled connection returns false.
func WriteTargetProtocolError(c *gin.Context, protocol string, status int, errType, code, param, message string) bool {
	claimed, _, _ := writeTargetProtocolError(c, protocol, status, errType, code, param, message, false)
	return claimed
}

// For a checkpoint notice the caller needs the actual carrier and write
// outcome to decide whether the user can be treated as informed.
func writeTargetProtocolError(c *gin.Context, protocol string, status int, errType, code, param, message string, notice bool) (claimed, delivered, stream bool) {
	if c == nil || c.Writer == nil {
		return false, false, false
	}
	switch protocol {
	case PreOutputProtocolChat, PreOutputProtocolAnthropic, PreOutputProtocolResponses, PreOutputProtocolGemini:
	default:
		return false, false, false
	}
	StopOpenAICompactSSEKeepaliveCommitted(c)
	if ProtocolTerminalClaimed(c) {
		return false, false, false
	}
	if c.Request != nil && c.Request.Context().Err() != nil &&
		(!errors.Is(c.Request.Context().Err(), context.DeadlineExceeded) || status != http.StatusRequestTimeout || errType != "invalid_request_error" || code != "request_upload_timeout") || GatewayDeliveryFailed(c) {
		return false, false, false
	}
	written := c.Writer.Written()
	sse := written && strings.Contains(strings.ToLower(c.Writer.Header().Get("Content-Type")), "text/event-stream")
	if written && !sse {
		return false, false, false
	}
	if !ClaimProtocolTerminal(c) {
		return false, false, false
	}
	errorBody := gin.H{"type": errType, "message": message}
	if errType == "" {
		delete(errorBody, "type")
	}
	if code != "" {
		errorBody["code"] = code
	}
	if param != "" {
		errorBody["param"] = param
	} else if notice {
		errorBody["param"] = nil
	}
	if protocol == PreOutputProtocolGemini {
		errorBody = gin.H{"code": status, "message": message, "status": googleapi.HTTPStatusToGoogleStatus(status)}
	}
	payload := gin.H{"error": errorBody}
	if protocol == PreOutputProtocolAnthropic {
		delete(errorBody, "param")
		payload["type"] = "error"
	}
	MarkOpsGatewayTerminalStatus(c, status)
	if !sse {
		c.Header("Content-Type", "application/json; charset=utf-8")
		if notice {
			body, _ := json.Marshal(payload)
			c.Status(status)
			n, err := c.Writer.Write(body)
			if err != nil {
				_ = c.Error(err)
			}
			return true, err == nil && n == len(body) && !GatewayDeliveryFailed(c), false
		}
		writeOpenAICollaborationErrorJSON(c, status, payload)
		return true, false, false
	}
	MarkOpsStreamError(c, errType, message, status)
	ctx := context.Background()
	if c.Request != nil {
		ctx = c.Request.Context()
	}
	var frame []byte
	if protocol != PreOutputProtocolResponses {
		body, _ := json.Marshal(payload)
		frame = preOutputTerminalFrame(ctx, protocol, status, restoreOpenAICollaborationError(c, body))
	} else {
		id, model, createdAt, sequence := "", "", time.Now().Unix(), int64(0)
		opened := false
		var usage json.RawMessage
		if s := convertedResponsesErrorState(c); s != nil {
			s.mu.Lock()
			id, model, sequence, opened = s.id, s.model, s.nextSequence, s.opened
			if s.createdAt != 0 {
				createdAt = s.createdAt
			}
			usage = append(json.RawMessage(nil), s.usage...)
			s.mu.Unlock()
		}
		if id == "" && c.Request != nil {
			if rid, ok := ctx.Value(ctxkey.RequestID).(string); ok && rid != "" {
				id = "resp_" + strings.ReplaceAll(rid, "-", "")
			}
		}
		if id == "" {
			id = "resp_" + randomKeepaliveHex(12)
		}
		if model == "" {
			model = c.GetString("ops_model")
		}
		if !opened {
			frame = ResponsesCreatedFrame(id, model, createdAt)
			sequence = 1
		}
		if code == "" {
			switch errType {
			case "rate_limit_error", "overloaded_error":
				code = "rate_limit_exceeded"
			case "invalid_request_error":
				code = "invalid_request"
			case "permission_error":
				code = "permission_denied"
			case "authentication_error":
				code = "authentication_failed"
			case "upstream_error":
				code = "upstream_error"
			default:
				code = "server_error"
			}
		}
		failure := openAIResponseFailureError(ctx, status, errType, code, message)
		if param != "" {
			failure["param"] = param
		}
		response := gin.H{"id": id, "object": "response", "created_at": createdAt, "status": "failed", "output": []any{}, "error": failure}
		if model != "" {
			response["model"] = model
		}
		if normalized := targetProtocolFailureUsage(usage); len(normalized) > 0 {
			response["usage"] = normalized
		}
		body, _ := json.Marshal(gin.H{"type": "response.failed", "sequence_number": sequence, "response": response})
		frame = append(frame, []byte("event: response.failed\ndata: "+string(restoreOpenAICollaborationError(c, body))+"\n\n")...)
	}
	n, err := c.Writer.Write(frame)
	if err != nil {
		_ = c.Error(err)
		return true, false, true
	}
	c.Writer.Flush()
	return true, notice && n == len(frame) && !GatewayDeliveryFailed(c), true
}
