package service

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
	"github.com/tidwall/gjson"
)

// geminiResponseSignalKind 区分 Gemini 2xx 响应事件里的内容策略结果和错误信号。
// 错误信号会在没有交付正文时触发重试，正文已交付时保留流并记录失败。
// 数值越大优先级越高：同一响应出现多个信号时只登记优先级最高的一个。
type geminiResponseSignalKind int

const (
	geminiSignalNone geminiResponseSignalKind = iota
	// geminiSignalPromptBlocked：promptFeedback.blockReason 有值，提示词整体被拦，candidates 为空。
	geminiSignalPromptBlocked
	// geminiSignalContentFilter：首候选 finishReason 属于内容过滤类枚举。
	geminiSignalContentFilter
	// geminiSignalAbnormalStop：上游 2xx 但响应体为空（EMPTY_STREAM / EMPTY_RESPONSE）。
	geminiSignalAbnormalStop
	// geminiSignalError：事件本身是 Google 错误信封 {"error":{"code","message","status"}}，
	// 与 Gemini SDK 客户端对流式 chunk 的错误判定相同。
	geminiSignalError
)

// geminiResponseSignal 是一次带内信号的归一化描述。
type geminiResponseSignal struct {
	gatewayMessage bool
	Kind           geminiResponseSignalKind
	// Reason 是 finishReason / blockReason 枚举值，或 Google 错误信封的 status；作为 ops 错误 code。
	Reason  string
	Message string
	// Status 是该信号的语义 HTTP 状态：内容策略类固定 400，错误信封取 error.code，空响应 502。
	Status int
	// Detail 是错误信封原文（已截断），仅 geminiSignalError 填写。
	Detail string
}

const (
	geminiSignalEmptyStreamReason   = "EMPTY_STREAM"
	geminiSignalEmptyResponseReason = "EMPTY_RESPONSE"
	// geminiSSEFallbackBodyLimit 是非 data 行兜底内容的收集上限，超过即放弃整段判定。
	geminiSSEFallbackBodyLimit = 1 << 20
)

var geminiEmptyResponseFailoverBody = []byte(`{"error":{"code":502,"message":"Gemini upstream returned no semantic output","status":"BAD_GATEWAY"}}`)

type geminiEmptyUpstreamResponseError struct{}

func (geminiEmptyUpstreamResponseError) Error() string {
	return "Gemini upstream returned no semantic output"
}

type geminiUpstreamResponseSignalError struct {
	signal geminiResponseSignal
}

func (e *geminiUpstreamResponseSignalError) Error() string {
	if e == nil {
		return "Gemini upstream returned an error response"
	}
	return e.signal.Message
}

// geminiSignalProbeKeys 是三类信号各自必然出现的字段名；事件不含任何一个即可跳过 JSON 解析。
var geminiSignalProbeKeys = [][]byte{[]byte(`"error"`), []byte(`"promptFeedback"`), []byte(`"finishReason"`)}

func geminiPayloadMayCarrySignal(payload []byte) bool {
	for _, key := range geminiSignalProbeKeys {
		if bytes.Contains(payload, key) {
			return true
		}
	}
	return false
}

// detectGeminiResponseSignal 检查一个 Gemini 响应事件是否携带带内信号；Code Assist 的
// {"response":{...}} 包装体先解包。判定顺序：错误信封 > promptFeedback.blockReason > 首候选 finishReason。
// finishReason 只有内容过滤类枚举登记为信号；STOP、MAX_TOKENS、OTHER、MALFORMED_FUNCTION_CALL、
// UNEXPECTED_TOOL_CALL、TOO_MANY_TOOL_CALLS 等其余枚举都是模型侧的生成结果，不做上游归因，一律不登记。
func detectGeminiResponseSignal(payload []byte) (geminiResponseSignal, bool) {
	payload = bytes.TrimSpace(payload)
	if len(payload) == 0 || !geminiPayloadMayCarrySignal(payload) || !gjson.ValidBytes(payload) {
		return geminiResponseSignal{}, false
	}
	if inner := gjson.GetBytes(payload, "response"); inner.Exists() && inner.IsObject() {
		payload = []byte(inner.Raw)
	}

	if errObj := gjson.GetBytes(payload, "error"); errObj.Exists() && errObj.IsObject() {
		googleStatus := strings.ToUpper(strings.TrimSpace(errObj.Get("status").String()))
		status := int(errObj.Get("code").Int())
		if status < 400 || status > 599 {
			status = geminiGoogleStatusToHTTPStatus(googleStatus)
		}
		message := strings.TrimSpace(errObj.Get("message").String())
		if message == "" {
			message = "Gemini upstream returned an error event"
		}
		reason := googleStatus
		if reason == "" {
			reason = "UPSTREAM_ERROR"
		}
		return geminiResponseSignal{
			Kind:    geminiSignalError,
			Reason:  reason,
			Message: message,
			Status:  status,
			Detail:  string(payload),
		}, true
	}

	blockReason := strings.ToUpper(strings.TrimSpace(gjson.GetBytes(payload, "promptFeedback.blockReason").String()))
	switch blockReason {
	case "", "BLOCKED_REASON_UNSPECIFIED":
	default:
		return geminiResponseSignal{
			gatewayMessage: isGeminiContentFilterFinishReason(blockReason),
			Kind:           geminiSignalPromptBlocked,
			Reason:         blockReason,
			Message:        fmt.Sprintf("Gemini content policy block (blockReason=%s): prompt was blocked before generation", blockReason),
			Status:         http.StatusBadRequest,
		}, true
	}

	candidate := geminiPrimaryCandidate(payload)
	finishReason := strings.ToUpper(strings.TrimSpace(candidate.Get("finishReason").String()))
	if !isGeminiContentFilterFinishReason(finishReason) {
		return geminiResponseSignal{}, false
	}
	detail := strings.TrimSpace(candidate.Get("finishMessage").String())
	gatewayText := detail == ""
	if gatewayText {
		detail = geminiFinishReasonText(finishReason)
	}
	detail = truncateString(detail, 512)
	return geminiResponseSignal{
		gatewayMessage: gatewayText,
		Kind:           geminiSignalContentFilter,
		Reason:         finishReason,
		Message:        fmt.Sprintf("Gemini content policy stop (finishReason=%s): %s", finishReason, detail),
		Status:         http.StatusBadRequest,
	}, true
}

// geminiPrimaryCandidate 返回首候选：index 缺省或为 0 的候选。多候选流里其它 index 的候选不参与判定。
func geminiPrimaryCandidate(payload []byte) gjson.Result {
	candidates := gjson.GetBytes(payload, "candidates")
	if !candidates.IsArray() {
		return gjson.Result{}
	}
	var primary gjson.Result
	candidates.ForEach(func(_, cand gjson.Result) bool {
		if index := cand.Get("index"); index.Exists() && index.Int() != 0 {
			return true
		}
		primary = cand
		return false
	})
	return primary
}

// detectGeminiResponseSignalInBody 对整段响应体判定：JSON 数组逐元素判定并取优先级最高者，对象直接判定。
func detectGeminiResponseSignalInBody(body []byte) (geminiResponseSignal, bool) {
	body = bytes.TrimSpace(body)
	if len(body) == 0 || !geminiPayloadMayCarrySignal(body) || !gjson.ValidBytes(body) {
		return geminiResponseSignal{}, false
	}
	parsed := gjson.ParseBytes(body)
	if !parsed.IsArray() {
		return detectGeminiResponseSignal(body)
	}
	var best geminiResponseSignal
	parsed.ForEach(func(_, item gjson.Result) bool {
		if sig, ok := detectGeminiResponseSignal([]byte(item.Raw)); ok && sig.Kind > best.Kind {
			best = sig
		}
		return true
	})
	return best, best.Kind != geminiSignalNone
}

// isGeminiEmptyResponseBody 判定生成响应是否带有可交付内容。它涵盖空白、仅含元数据的对象、
// 空 candidates，以及所有候选均无文本、函数调用或媒体内容的情况。promptFeedback、Google 错误
// 信封和内容过滤终止属于明确结果，不当作空响应。Code Assist 的 response 包装先解包。
func isGeminiEmptyResponseBody(body []byte) bool {
	body = bytes.TrimSpace(body)
	if len(body) == 0 {
		return true
	}
	if !gjson.ValidBytes(body) {
		return false
	}
	parsed := gjson.ParseBytes(body)
	if parsed.IsArray() {
		empty := true
		parsed.ForEach(func(_, item gjson.Result) bool {
			empty = isGeminiEmptyResponseObject(item)
			return empty
		})
		return empty
	}
	return isGeminiEmptyResponseObject(parsed)
}

func isGeminiEmptyJSONResponseBody(body []byte) bool {
	body = bytes.TrimSpace(body)
	return len(body) > 0 && gjson.ValidBytes(body) && isGeminiEmptyResponseBody(body)
}

func isGeminiEmptyResponseObject(item gjson.Result) bool {
	if !item.IsObject() {
		return false
	}
	if inner := item.Get("response"); inner.Exists() && inner.IsObject() {
		item = inner
	}
	if item.Get("promptFeedback").Exists() || item.Get("error").IsObject() {
		return false
	}
	candidates := item.Get("candidates")
	if !candidates.Exists() {
		if item.Get("usageMetadata").IsObject() {
			return false
		}
		return item.Get("totalTokens").Type != gjson.Number
	}
	if !candidates.IsArray() {
		return false
	}
	for _, candidate := range candidates.Array() {
		reason := strings.ToUpper(strings.TrimSpace(candidate.Get("finishReason").String()))
		if reason != "" && reason != "STOP" && reason != "FINISH_REASON_UNSPECIFIED" {
			return false
		}
	}
	return !geminiCandidatesHaveSemanticOutput(candidates.Array())
}

func geminiResponseHasSemanticOutput(body []byte) bool {
	body = bytes.TrimSpace(body)
	if !gjson.ValidBytes(body) {
		return false
	}
	root := gjson.ParseBytes(body)
	if inner := root.Get("response"); inner.IsObject() {
		root = inner
	}
	if root.IsArray() {
		for _, item := range root.Array() {
			if geminiResponseHasSemanticOutput([]byte(item.Raw)) {
				return true
			}
		}
		return false
	}
	return geminiCandidatesHaveSemanticOutput(root.Get("candidates").Array())
}

func geminiResponseHasPromptFeedback(body []byte) bool {
	if !gjson.ValidBytes(body) {
		return false
	}
	root := gjson.ParseBytes(body)
	if inner := root.Get("response"); inner.IsObject() {
		root = inner
	}
	return root.Get("promptFeedback").IsObject()
}

func geminiCandidatesHaveSemanticOutput(candidates []gjson.Result) bool {
	for _, candidate := range candidates {
		if geminiCandidateHasSemanticOutput(candidate) {
			return true
		}
	}
	return false
}

func geminiCandidateHasSemanticOutput(candidate gjson.Result) bool {
	if !candidate.IsObject() {
		return false
	}
	if isGeminiContentFilterFinishReason(strings.ToUpper(strings.TrimSpace(candidate.Get("finishReason").String()))) {
		return true
	}
	for _, part := range candidate.Get("content.parts").Array() {
		if !part.IsObject() {
			continue
		}
		if part.Get("text").Type == gjson.String && part.Get("text").String() != "" {
			return true
		}
		for _, field := range []string{"functionCall", "inlineData", "fileData", "executableCode", "codeExecutionResult"} {
			if part.Get(field).Exists() && part.Get(field).Type != gjson.Null {
				return true
			}
		}
	}
	return false
}

// isGeminiContentFilterFinishReason 的集合与 gemini-cli 遥测的 CONTENT_FILTER 归类一致，并纳入同语义的图片枚举。
func isGeminiContentFilterFinishReason(reason string) bool {
	switch reason {
	case "SAFETY", "RECITATION", "LANGUAGE", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII",
		"IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION":
		return true
	default:
		return false
	}
}

// geminiFinishReasonText 是 finishMessage 缺失时的兜底描述；列出的枚举沿用 gemini-cli 的
// 用户提示文案，其余枚举用通用兜底。
func geminiFinishReasonText(reason string) string {
	switch reason {
	case "SAFETY":
		return "Response stopped due to safety reasons."
	case "RECITATION":
		return "Response stopped due to recitation policy."
	case "LANGUAGE":
		return "Response stopped due to unsupported language."
	case "BLOCKLIST":
		return "Response stopped due to forbidden terms."
	case "PROHIBITED_CONTENT":
		return "Response stopped due to prohibited content."
	case "SPII":
		return "Response stopped due to sensitive personally identifiable information."
	case "IMAGE_SAFETY":
		return "Response stopped due to image safety violations."
	case "IMAGE_PROHIBITED_CONTENT":
		return "Response stopped due to prohibited image content."
	default:
		return "Response stopped."
	}
}

// geminiGoogleStatusToHTTPStatus 把 google.rpc.Code 名称映射为 HTTP 状态；未知取 502。
func geminiGoogleStatusToHTTPStatus(status string) int {
	switch status {
	case "INVALID_ARGUMENT", "FAILED_PRECONDITION", "OUT_OF_RANGE":
		return http.StatusBadRequest
	case "UNAUTHENTICATED":
		return http.StatusUnauthorized
	case "PERMISSION_DENIED":
		return http.StatusForbidden
	case "NOT_FOUND":
		return http.StatusNotFound
	case "RESOURCE_EXHAUSTED":
		return http.StatusTooManyRequests
	case "INTERNAL", "UNKNOWN", "DATA_LOSS":
		return http.StatusInternalServerError
	case "UNAVAILABLE":
		return http.StatusServiceUnavailable
	case "DEADLINE_EXCEEDED":
		return http.StatusGatewayTimeout
	default:
		return http.StatusBadGateway
	}
}

// geminiSignalOpsErrorType 把语义状态映射为 ops 已知的错误类型（见 handler.isKnownOpsErrorType）。
func geminiSignalOpsErrorType(status int) string {
	switch status {
	case http.StatusBadRequest:
		return "invalid_request_error"
	case http.StatusUnauthorized:
		return "authentication_error"
	case http.StatusForbidden:
		return "permission_error"
	case http.StatusNotFound:
		return "not_found_error"
	case http.StatusTooManyRequests:
		return "rate_limit_error"
	default:
		return "upstream_error"
	}
}

// geminiSSEFallbackBody 收集 SSE 读取过程中既非 data 行也非注释的非空内容（上游忽略 alt=sse
// 直接回 JSON 的形态），超过上限后停止收集并标记截断。
type geminiSSEFallbackBody struct {
	buf       bytes.Buffer
	truncated bool
}

func (b *geminiSSEFallbackBody) AddLine(line string) {
	if b == nil || b.truncated {
		return
	}
	trimmed := strings.TrimSpace(line)
	if trimmed == "" || strings.HasPrefix(trimmed, ":") {
		return
	}
	if b.buf.Len()+len(trimmed)+1 > geminiSSEFallbackBodyLimit {
		b.truncated = true
		return
	}
	_, _ = b.buf.WriteString(trimmed)
	_ = b.buf.WriteByte('\n')
}

func (b *geminiSSEFallbackBody) Bytes() []byte {
	if b == nil {
		return nil
	}
	return b.buf.Bytes()
}

func (b *geminiSSEFallbackBody) Truncated() bool {
	return b != nil && b.truncated
}

// markGeminiResponseSignal 把带内信号登记到 ops 上下文。wire 状态保持 2xx，客户端字节不变，
// 用量与计费照常走 ForwardResult。stream 是客户端请求的流式标记。
//   - 内容策略类（promptFeedback.blockReason / 内容过滤 finishReason）是请求级结果：
//     只记请求级带内错误，不归因上游账号，不计入 SLA。
//   - 错误信封与空响应按上游失败登记：写上游错误上下文与尝试事件，并按语义状态计入 SLA。
func (s *GeminiMessagesCompatService) markGeminiResponseSignal(c *gin.Context, account *Account, sig geminiResponseSignal, stream bool, upstreamRequestID string) {
	if c == nil || sig.Kind == geminiSignalNone {
		return
	}
	message := sanitizeUpstreamErrorMessage(strings.TrimSpace(sig.Message))
	switch sig.Kind {
	case geminiSignalPromptBlocked, geminiSignalContentFilter:
		var diagnostic string
		if sig.Kind == geminiSignalContentFilter && !sig.gatewayMessage && isGeminiContentFilterFinishReason(sig.Reason) {
			prefix := "Gemini content policy stop (finishReason=" + sig.Reason + "): "
			diagnostic = prefix + logredact.OpaqueText(strings.TrimPrefix(message, prefix), opaqueDiagnosticTenant(c))
		}
		MarkOpsStreamErrorValue(c, OpsStreamError{
			DiagnosticMessage: diagnostic,
			GatewayMessage:    sig.gatewayMessage,
			ErrType:           "invalid_request_error",
			Code:              sig.Reason,
			Message:           message,
			IntendedStatus:    sig.Status,
			RequestScoped:     true,
			NonStream:         !stream,
		})
		return
	}

	detail := ""
	ruleLimit := -1
	if sig.Detail != "" && s != nil && s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
		detail = sig.Detail
		ruleLimit = min(opsRawDetailLimit, opsRuleBodyLimit(s.cfg))
	}
	if sig.gatewayMessage {
		SetOpsGatewayUpstreamError(c, sig.Status, message)
	} else {
		setOpsUpstreamError(c, sig.Status, message, detail)
	}
	kind := "http_error"
	if stream {
		kind = "stream_failed"
	}
	event := OpsUpstreamErrorEvent{
		GatewayMessage:     sig.gatewayMessage,
		ProxyID:            opsUpstreamProxyID(account),
		ProxyName:          opsUpstreamProxyName(account),
		Platform:           PlatformGemini,
		UpstreamStatusCode: sig.Status,
		UpstreamRequestID:  strings.TrimSpace(upstreamRequestID),
		Kind:               kind,
		Message:            message,
		ruleBodyLimit:      ruleLimit,
		Detail:             detail,
	}
	if account != nil {
		event.Platform = account.Platform
		event.AccountID = account.ID
		event.AccountName = account.Name
	}
	appendOpsUpstreamError(c, event)
	MarkOpsStreamErrorValue(c, OpsStreamError{
		GatewayMessage:  sig.gatewayMessage,
		ErrType:         geminiSignalOpsErrorType(sig.Status),
		Code:            sig.Reason,
		Message:         message,
		IntendedStatus:  sig.Status,
		CountTowardsSLA: true,
		NonStream:       !stream,
	})
}

// markGeminiEmptyResponse 记录上游 2xx 响应没有可交付正文的失败原因。
// 调用方负责在记录后通过 failover 错误请求其它账号。
func (s *GeminiMessagesCompatService) markGeminiEmptyResponse(c *gin.Context, account *Account, stream bool, upstreamRequestID string) {
	reason := geminiSignalEmptyResponseReason
	message := "Gemini upstream returned an empty response body"
	if stream {
		reason = geminiSignalEmptyStreamReason
		message = "Gemini upstream returned an empty stream body"
	}
	s.markGeminiResponseSignal(c, account, geminiResponseSignal{
		gatewayMessage: true,
		Kind:           geminiSignalAbnormalStop,
		Reason:         reason,
		Message:        message,
		Status:         http.StatusBadGateway,
	}, stream, upstreamRequestID)
}

func (s *GeminiMessagesCompatService) geminiEmptyResponseFailoverError(c *gin.Context, resp *http.Response, account *Account, stream bool, upstreamRequestID string) *UpstreamFailoverError {
	s.markGeminiEmptyResponse(c, account, stream, upstreamRequestID)
	var headers http.Header
	if resp != nil {
		headers = resp.Header.Clone()
	}
	return &UpstreamFailoverError{
		StatusCode:               http.StatusBadGateway,
		Reason:                   GeminiEmptyResponseReason,
		ResponseBody:             geminiEmptyResponseFailoverBody,
		ResponseHeaders:          headers,
		SafeToFailoverAfterWrite: geminiHeartbeatOnlyWritten(c),
	}
}

func (s *GeminiMessagesCompatService) geminiResponseSignalFailoverError(c *gin.Context, resp *http.Response, account *Account, signal geminiResponseSignal, stream bool, upstreamRequestID string) *UpstreamFailoverError {
	if signal.Kind != geminiSignalError || !geminiRetryableResponseSignalStatus(signal.Status) {
		return nil
	}
	if geminiResponseHasClientOutput(c) {
		return nil
	}
	s.markGeminiResponseSignal(c, account, signal, stream, upstreamRequestID)
	status := signal.Status
	if status < http.StatusBadRequest || status > 599 {
		status = http.StatusBadGateway
	}
	message := sanitizeUpstreamErrorMessage(strings.TrimSpace(signal.Message))
	if message == "" {
		message = "Gemini upstream returned an error before producing content"
	}
	body, err := json.Marshal(map[string]any{
		"error": map[string]any{
			"code":    status,
			"message": message,
			"status":  signal.Reason,
		},
	})
	if err != nil {
		body = geminiEmptyResponseFailoverBody
	}
	var headers http.Header
	if resp != nil {
		headers = resp.Header.Clone()
	}
	return &UpstreamFailoverError{
		StatusCode:               status,
		Reason:                   GeminiUpstreamSignalReason,
		ResponseBody:             body,
		ResponseHeaders:          headers,
		RetryableOnSameAccount:   status < http.StatusInternalServerError && account != nil && account.IsPoolMode() && account.IsPoolModeRetryableStatus(status),
		SafeToFailoverAfterWrite: geminiHeartbeatOnlyWritten(c),
	}
}

func (s *GeminiMessagesCompatService) writeGeminiResponseSignalError(c *gin.Context, account *Account, signal geminiResponseSignal, stream bool, upstreamRequestID, protocol string) error {
	if !geminiHeartbeatOnlyWritten(c) {
		s.markGeminiResponseSignal(c, account, signal, stream, upstreamRequestID)
	}
	message := sanitizeUpstreamErrorMessage(strings.TrimSpace(signal.Message))
	if message == "" {
		message = "Gemini upstream returned an error response"
	}
	status := signal.Status
	if status < http.StatusBadRequest || status > 599 {
		status = http.StatusBadGateway
	}
	WriteTargetProtocolError(c, protocol, status, "upstream_error", "", "", message)
	return fmt.Errorf("gemini upstream returned an error response")
}

func geminiRetryableResponseSignalStatus(status int) bool {
	return status == http.StatusForbidden || status == http.StatusRequestTimeout || status == http.StatusTooManyRequests || status >= http.StatusInternalServerError && status <= 599
}

func geminiResponseHasClientOutput(c *gin.Context) bool {
	return c != nil && (IsResponseCommitted(c) || OpenAICompactKeepaliveAdjustedWrittenSize(c) > 0)
}

func geminiPostOutputSignalConversionError() *apicompat.UpstreamConversionError {
	return &apicompat.UpstreamConversionError{
		SourceProtocol: "gemini",
		Field:          "response",
		Reason:         "upstream response failed after output",
	}
}

func geminiUpstreamRequestID(resp *http.Response) string {
	if resp == nil {
		return ""
	}
	if requestID := strings.TrimSpace(resp.Header.Get("x-request-id")); requestID != "" {
		return requestID
	}
	return strings.TrimSpace(resp.Header.Get("x-goog-request-id"))
}

func geminiHeartbeatOnlyWritten(c *gin.Context) bool {
	return c != nil && c.Writer != nil && c.Writer.Written() && !IsResponseCommitted(c) && OpenAICompactKeepaliveAdjustedWrittenSize(c) <= 0
}

// finalizeGeminiSSESignal 在上游 SSE 读完后做最终登记：优先登记流中优先级最高的信号；
// 没有任何 data 事件时，兜底内容超限则放弃判定，为空登记空响应，是非 SSE 的 JSON 则对整段
// 判定一次，整段没有信号但没有任何响应内容同样登记空响应。
func (s *GeminiMessagesCompatService) finalizeGeminiSSESignal(c *gin.Context, account *Account, stream bool, upstreamRequestID string, best geminiResponseSignal, sawDataEvent bool, fallback *geminiSSEFallbackBody) {
	if best.Kind != geminiSignalNone {
		s.markGeminiResponseSignal(c, account, best, stream, upstreamRequestID)
		return
	}
	if sawDataEvent || fallback.Truncated() {
		return
	}
	body := fallback.Bytes()
	if len(bytes.TrimSpace(body)) == 0 {
		s.markGeminiEmptyResponse(c, account, stream, upstreamRequestID)
		return
	}
	if sig, ok := detectGeminiResponseSignalInBody(body); ok {
		s.markGeminiResponseSignal(c, account, sig, stream, upstreamRequestID)
		return
	}
	if isGeminiEmptyResponseBody(body) {
		s.markGeminiEmptyResponse(c, account, stream, upstreamRequestID)
	}
}
