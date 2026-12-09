package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptrace"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/pkg/ctxkey"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

// Gin context keys used by Ops error logger for capturing upstream error details.
// These keys are set by gateway services and consumed by handler/ops_error_logger.go.
const (
	OpsUpstreamStatusOriginKey     = "ops_upstream_status_origin"
	OpsUpstreamStatusCodeKey       = "ops_upstream_status_code"
	OpsUpstreamErrorMessageKey     = "ops_upstream_error_message"
	OpsUpstreamErrorDetailKey      = "ops_upstream_error_detail"
	OpsUpstreamErrorsKey           = "ops_upstream_errors"
	OpsProjectedFailureKey         = "ops_projected_failure"
	OpsUpstreamModelKey            = "ops_upstream_model"
	OpsUpstreamContentPolicyKey    = "ops_upstream_content_policy"
	OpsGatewayTerminalStatusKey    = "ops_gateway_terminal_status"
	OpsGatewayUpstreamMessageKey   = "ops_gateway_upstream_message"
	opsUpstreamDetailDiagnosticKey = "ops_upstream_detail_diagnostic"
	opsGatewayTerminalErrorKey     = "ops_gateway_terminal_error"

	// Optional stage latencies (milliseconds) for troubleshooting and alerting.
	OpsAuthLatencyMsKey      = "ops_auth_latency_ms"
	OpsRoutingLatencyMsKey   = "ops_routing_latency_ms"
	OpsUpstreamLatencyMsKey  = "ops_upstream_latency_ms"
	OpsResponseLatencyMsKey  = "ops_response_latency_ms"
	OpsTimeToFirstTokenMsKey = "ops_time_to_first_token_ms"
	// OpenAI WS 关键观测字段
	OpsOpenAIWSQueueWaitMsKey = "ops_openai_ws_queue_wait_ms"
	OpsOpenAIWSConnPickMsKey  = "ops_openai_ws_conn_pick_ms"
	OpsOpenAIWSConnReusedKey  = "ops_openai_ws_conn_reused"
	OpsOpenAIWSConnIDKey      = "ops_openai_ws_conn_id"

	// OpsSkipPassthroughKey 由 applyErrorPassthroughRule 在命中 skip_monitoring=true 的规则时设置。
	// ops_error_logger 中间件检查此 key，为 true 时跳过错误记录。
	OpsSkipPassthroughKey            = "ops_skip_passthrough"
	OpsPassthroughUpstreamMessageKey = "ops_passthrough_upstream_message"

	// OpsStreamErrorKey 保存 handleStreamingAwareError 在「响应已固化为 HTTP 200 的 SSE 流」
	// 上就地(in-band)补发错误帧时记录的 OpsStreamError。因为 wire 状态码停留在 200，
	// ops_error_logger 的 status>=400 采集路径永远不会触发，这类流内失败
	//（例如等待并发槽位超时后回退的限流、Wait 后二次计费校验失败）本会在错误看板里隐形。
	OpsStreamErrorKey  = "ops_stream_error"
	OpsStreamErrorsKey = "ops_stream_errors"
	OpsStreamTurnKey   = "ops_stream_turn"

	// Client-side configuration denials should remain visible in ops_error_logs,
	// but should be excluded from SLA/error-rate calculations.
	// ResponseCommittedKey 由 handleErrorResponse 系列函数在写完 HTTP 错误响应后设置。
	// ensureForwardErrorResponse 检查此 key，为 true 时跳过兜底写入，避免在已完成的 JSON 后追加 SSE。
	ResponseCommittedKey = "response_committed"

	OpsClientBusinessLimitedKey                           = "ops_client_business_limited"
	OpsClientBusinessLimitedReasonKey                     = "ops_client_business_limited_reason"
	OpsClientBusinessLimitedReasonIPRestriction           = "api_key_ip_restriction"
	OpsClientBusinessLimitedReasonAPIKeyGroupUnavailable  = "api_key_group_unavailable"
	OpsClientBusinessLimitedReasonAPIKeyGroupUnassigned   = "api_key_group_unassigned"
	OpsClientBusinessLimitedReasonLocalFeatureGate        = "local_feature_gate"
	OpsClientBusinessLimitedReasonLocalPolicyDenied       = "local_policy_denied"
	OpsClientBusinessLimitedReasonLocalModelConfiguration = "local_model_configuration"
)

func MarkResponseCommitted(c *gin.Context) { c.Set(ResponseCommittedKey, true) }

func IsResponseCommitted(c *gin.Context) bool {
	v, ok := c.Get(ResponseCommittedKey)
	if !ok {
		return false
	}
	b, _ := v.(bool)
	return b
}

func SetOpsLatencyMs(c *gin.Context, key string, value int64) {
	if c == nil || strings.TrimSpace(key) == "" || value < 0 {
		return
	}
	c.Set(key, value)
}

// SetOpsUpstreamModel stores only the effective model slug for final Ops
// attribution. Call it immediately before an upstream attempt is dispatched.
func SetOpsUpstreamModel(c *gin.Context, model string) {
	if c == nil {
		return
	}
	if model = strings.TrimSpace(model); model != "" {
		c.Set(OpsUpstreamModelKey, model)
	}
}

// ClearOpsUpstreamModel invalidates attempt-scoped model attribution before a
// newly selected account starts credential resolution or upstream dispatch.
func ClearOpsUpstreamModel(c *gin.Context) {
	if c == nil {
		return
	}
	c.Set(OpsUpstreamModelKey, "")
}

func MarkOpsClientBusinessLimited(c *gin.Context, reason string) {
	if c == nil {
		return
	}
	c.Set(OpsClientBusinessLimitedKey, true)
	if reason = strings.TrimSpace(reason); reason != "" {
		c.Set(OpsClientBusinessLimitedReasonKey, reason)
	}
}

func HasOpsClientBusinessLimited(c *gin.Context) bool {
	if c == nil {
		return false
	}
	v, ok := c.Get(OpsClientBusinessLimitedKey)
	if !ok {
		return false
	}
	marked, _ := v.(bool)
	return marked
}

func OpsClientBusinessLimitedReason(c *gin.Context) string {
	if c == nil {
		return ""
	}
	v, ok := c.Get(OpsClientBusinessLimitedReasonKey)
	if !ok {
		return ""
	}
	reason, _ := v.(string)
	return strings.TrimSpace(reason)
}

// OpsStreamError 描述承载在 2xx 响应上的带内错误：网关在响应状态已固化为 200 之后
// 就地以 SSE error 帧返回的错误（并发限流回退、Wait 后二次计费校验失败、流开始后才无
// 可用账号等），以及上游 2xx 正文或事件里携带的错误结果（NonStream 标记非流式正文）。
// 由于 HTTP 状态码停留在 2xx，ops_error_logger 中间件在 status<400 分支消费该标记并
// 补记错误日志；标记方是 handler.handleStreamingAwareError 或各 service 的带内检测。
type OpsStreamError struct {
	GatewayRequestID string
	// ErrType 是写入 SSE 帧的对客错误类型（如 rate_limit_error / upstream_error / api_error）。
	ErrType string
	// Code 是可选的稳定错误分类；用于既保留通用 OpenAI error.type，又向客户端和 Ops
	// 暴露可编程判断的细分类（如 upstream_http2_stream_error）。
	Code string
	// Message 是写入 SSE 帧的对客错误消息。
	Message string
	// DiagnosticMessage supplies a pre-projected mixed message after raw classification.
	DiagnosticMessage      string
	GatewayMessage         bool
	GatewayUpstreamMessage bool
	// IntendedStatus 是流若未固化本应返回的 HTTP 状态码（如并发限流的 429）。
	// 默认仅用于错误分级；CountTowardsSLA 或 RequestScoped 为 true 时也作为 Ops 的逻辑状态码。
	IntendedStatus int
	// CountTowardsSLA 表示虽然 wire 状态已固化为 200，请求在应用语义上仍然失败，
	// Ops 应使用 IntendedStatus 计入错误率/SLA。
	CountTowardsSLA bool
	// Turn identifies a WebSocket turn. HTTP/SSE requests leave it at zero.
	Turn int
	// SkipMonitoring snapshots the rule decision for this visible failure.
	SkipMonitoring  bool
	AccountID       int64
	UpstreamModel   string
	StatusOrigin    int16
	UpstreamStatus  int
	UpstreamMessage string
	UpstreamDetail  string
	UpstreamErrors  []*OpsUpstreamErrorEvent
	// RequestScoped 表示该带内失败是请求级结果（如上游内容策略截停），与本请求此前的
	// 上游尝试无关：分类不受上游错误上下文影响、不快照也不落库上游归因、不继承透传规则的
	// skip_monitoring，按业务限制计，落库状态取 IntendedStatus 以便进入错误列表。
	RequestScoped bool
	// NonStream 表示带内信号来自非流式 2xx 响应体，落库 stream=false。
	NonStream                bool
	upstreamDetailDiagnostic opsBodyDiagnostic
}

const maxOpsStreamErrorsPerRequest = 64

// BeginOpsStreamTurn scopes first-wins deduplication to one WebSocket turn.
func BeginOpsStreamTurn(c *gin.Context, turn int) {
	if c == nil || turn <= 0 {
		return
	}
	c.Set(OpsStreamTurnKey, turn)
	// Rule and attempt state is turn-scoped on a long-lived WS connection.
	c.Set(OpsSkipPassthroughKey, false)
	c.Set(OpsUpstreamErrorsKey, []*OpsUpstreamErrorEvent{})
	c.Set(OpsUpstreamStatusCodeKey, 0)
	c.Set(OpsUpstreamStatusOriginKey, int16(0))
	c.Set(OpsUpstreamErrorMessageKey, "")
	c.Set(OpsUpstreamErrorDetailKey, "")
	c.Set(opsUpstreamDetailDiagnosticKey, opsBodyDiagnostic{})
	c.Set(OpsGatewayUpstreamMessageKey, false)
	c.Set(opsGatewayTerminalErrorKey, false)
	c.Set(OpsPassthroughUpstreamMessageKey, false)
	c.Set(OpsGatewayTerminalStatusKey, 0)
	if c.Request != nil {
		resilience.StateFrom(c.Request.Context()).ResetPostOutputOpsTracking()
	}
}

// MarkOpsGatewayTerminalError identifies a gateway-generated response at its writer.
func MarkOpsGatewayTerminalError(c *gin.Context, message string) string {
	if c != nil {
		c.Set(opsGatewayTerminalErrorKey, message)
	}
	return message
}

func IsOpsGatewayTerminalError(c *gin.Context, message string) bool {
	return c != nil && message != "" && c.GetString(opsGatewayTerminalErrorKey) == message
}

func MarkOpsGatewayTerminalStatus(c *gin.Context, statusCode int) {
	if c != nil && statusCode >= http.StatusBadRequest && statusCode <= 599 {
		c.Set(OpsGatewayTerminalStatusKey, statusCode)
	}
}

func OpsGatewayTerminalStatus(c *gin.Context) (int, bool) {
	if c == nil {
		return 0, false
	}
	statusCode, ok := c.Get(OpsGatewayTerminalStatusKey)
	if !ok {
		return 0, false
	}
	status, ok := statusCode.(int)
	return status, ok && status >= http.StatusBadRequest && status <= 599
}

// MarkOpsStreamError 记录一次就地 SSE 错误，供 ops 日志采集。
// 采用「首个标记生效」策略：同一请求若先后补发多帧（如上游透传错误后又追加通用兜底帧），
// 保留最先记录的根因错误，而不是被后续的 "Upstream request failed" 覆盖。
func MarkOpsStreamError(c *gin.Context, errType, message string, intendedStatus int) {
	markOpsStreamError(c, OpsStreamError{
		ErrType:        errType,
		Message:        message,
		IntendedStatus: intendedStatus,
	})
}

// MarkOpsStreamFailure records an in-band stream error that represents a failed
// request and therefore must count towards Ops error rate/SLA despite HTTP 200
// already being committed on the wire.
func MarkOpsStreamFailure(c *gin.Context, errType, code, message string, intendedStatus int) {
	markOpsStreamError(c, OpsStreamError{
		ErrType:         errType,
		Code:            code,
		Message:         message,
		IntendedStatus:  intendedStatus,
		CountTowardsSLA: true,
	})
}

// PromoteOpsStreamFailure records a failure that must count towards the SLA.
// An in-band error the request already recorded keeps its attribution and is
// only made to count; otherwise the failure is recorded as given.
func PromoteOpsStreamFailure(c *gin.Context, errType, code, message string, intendedStatus int) {
	if c == nil {
		return
	}
	promote := func(existing *OpsStreamError) {
		existing.CountTowardsSLA = true
		if existing.IntendedStatus < http.StatusBadRequest {
			existing.IntendedStatus = intendedStatus
		}
	}
	if GetOpenAIClientTransport(c) == OpenAIClientTransportWS {
		turn := 0
		if value, ok := c.Get(OpsStreamTurnKey); ok {
			turn, _ = value.(int)
		}
		var markers []OpsStreamError
		if value, ok := c.Get(OpsStreamErrorsKey); ok {
			markers, _ = value.([]OpsStreamError)
		}
		// Only the current turn's marker; a copy, since saved snapshots share it.
		if n := len(markers); n > 0 && markers[n-1].Turn == turn {
			markers = append([]OpsStreamError(nil), markers...)
			promote(&markers[n-1])
			c.Set(OpsStreamErrorsKey, markers)
			c.Set(OpsStreamErrorKey, markers[n-1])
			return
		}
	} else if existing, ok := GetOpsStreamError(c); ok {
		promote(&existing)
		c.Set(OpsStreamErrorKey, existing)
		return
	}
	MarkOpsStreamFailure(c, errType, code, message, intendedStatus)
}

// MarkOpsStreamErrorValue 以完整的 OpsStreamError 记录一次带内错误，供需要
// RequestScoped / NonStream 等附加语义的调用方使用；首个标记生效的规则不变。
// 调用方只填 ErrType / Code / Message / IntendedStatus / CountTowardsSLA / RequestScoped / NonStream。
// AccountID、UpstreamModel 与 Turn 由请求上下文接管；UpstreamStatus、UpstreamMessage、
// UpstreamDetail、UpstreamErrors 与 SkipMonitoring 在非 RequestScoped 时由上下文接管，
// RequestScoped 时被忽略。
func MarkOpsStreamErrorValue(c *gin.Context, streamErr OpsStreamError) {
	markOpsStreamError(c, streamErr)
}

func markOpsStreamError(c *gin.Context, streamErr OpsStreamError) {
	if c == nil {
		return
	}
	if c.Request != nil {
		streamErr.GatewayRequestID = resilience.StateFrom(c.Request.Context()).GatewayRequestID()
	}
	streamErr.GatewayMessage = streamErr.GatewayMessage || IsOpsGatewayTerminalError(c, streamErr.Message)
	streamErr.ErrType = strings.TrimSpace(streamErr.ErrType)
	streamErr.Code = strings.TrimSpace(streamErr.Code)
	streamErr.Message = strings.TrimSpace(streamErr.Message)
	if !streamErr.RequestScoped {
		streamErr.SkipMonitoring = currentOpsFailureSkipMonitoring(c)
	}
	snapshotOpsStreamErrorContext(c, &streamErr)
	if GetOpenAIClientTransport(c) == OpenAIClientTransportWS {
		if value, ok := c.Get(OpsStreamTurnKey); ok {
			streamErr.Turn, _ = value.(int)
		}
		var errorsForRequest []OpsStreamError
		if value, ok := c.Get(OpsStreamErrorsKey); ok {
			errorsForRequest, _ = value.([]OpsStreamError)
		}
		if len(errorsForRequest) > 0 && errorsForRequest[len(errorsForRequest)-1].Turn == streamErr.Turn {
			return
		}
		errorsForRequest = append(errorsForRequest, streamErr)
		if len(errorsForRequest) > maxOpsStreamErrorsPerRequest {
			errorsForRequest = append([]OpsStreamError(nil), errorsForRequest[len(errorsForRequest)-maxOpsStreamErrorsPerRequest:]...)
		}
		c.Set(OpsStreamErrorsKey, errorsForRequest)
		c.Set(OpsStreamErrorKey, streamErr)
		return
	}
	if _, exists := c.Get(OpsStreamErrorKey); exists {
		return
	}
	c.Set(OpsStreamErrorKey, streamErr)
}

func snapshotOpsStreamErrorContext(c *gin.Context, streamErr *OpsStreamError) {
	if c == nil || streamErr == nil {
		return
	}
	if c.Request != nil {
		if accountID, ok := c.Request.Context().Value(ctxkey.AccountID).(int64); ok && accountID > 0 {
			streamErr.AccountID = accountID
		}
	}
	if value, ok := c.Get(OpsUpstreamModelKey); ok {
		streamErr.UpstreamModel, _ = value.(string)
		streamErr.UpstreamModel = strings.TrimSpace(streamErr.UpstreamModel)
	}
	if streamErr.RequestScoped {
		return
	}
	if origin, ok := c.Get(OpsUpstreamStatusOriginKey); ok {
		streamErr.StatusOrigin, _ = origin.(int16)
	}
	if value, ok := c.Get(OpsUpstreamStatusCodeKey); ok {
		switch status := value.(type) {
		case int:
			streamErr.UpstreamStatus = status
		case int64:
			streamErr.UpstreamStatus = int(status)
		}
	}
	if value, ok := c.Get(OpsUpstreamErrorMessageKey); ok {
		streamErr.UpstreamMessage, _ = value.(string)
		streamErr.GatewayUpstreamMessage = c.GetBool(OpsGatewayUpstreamMessageKey)
		streamErr.UpstreamMessage = strings.TrimSpace(streamErr.UpstreamMessage)
	}
	if value, ok := c.Get(OpsUpstreamErrorDetailKey); ok {
		streamErr.UpstreamDetail, _ = value.(string)
		streamErr.UpstreamDetail = strings.TrimSpace(streamErr.UpstreamDetail)
		streamErr.upstreamDetailDiagnostic = opsContextBodyDiagnostic(c)
	}
	if value, ok := c.Get(OpsUpstreamErrorsKey); ok {
		if events, ok := value.([]*OpsUpstreamErrorEvent); ok {
			streamErr.UpstreamErrors = make([]*OpsUpstreamErrorEvent, 0, len(events))
			for _, event := range events {
				if event == nil {
					streamErr.UpstreamErrors = append(streamErr.UpstreamErrors, nil)
					continue
				}
				copyOfEvent := *event
				streamErr.UpstreamErrors = append(streamErr.UpstreamErrors, &copyOfEvent)
			}
		}
	}
}

func currentOpsFailureSkipMonitoring(c *gin.Context) bool {
	if c == nil {
		return false
	}
	if value, ok := c.Get(OpsSkipPassthroughKey); ok {
		if skip, _ := value.(bool); skip {
			return true
		}
	}
	if value, ok := c.Get(OpsUpstreamErrorsKey); ok {
		if events, ok := value.([]*OpsUpstreamErrorEvent); ok {
			for i := len(events) - 1; i >= 0; i-- {
				if events[i] != nil {
					return events[i].SkipMonitoring
				}
			}
		}
	}
	return false
}

// GetOpsStreamError 返回本请求记录的就地 SSE 错误（若有）。
func GetOpsStreamError(c *gin.Context) (OpsStreamError, bool) {
	if c == nil {
		return OpsStreamError{}, false
	}
	v, ok := c.Get(OpsStreamErrorKey)
	if !ok {
		return OpsStreamError{}, false
	}
	se, ok := v.(OpsStreamError)
	return se, ok
}

func GetOpsStreamErrors(c *gin.Context) []OpsStreamError {
	if c == nil {
		return nil
	}
	if value, ok := c.Get(OpsStreamErrorsKey); ok {
		if errorsForRequest, ok := value.([]OpsStreamError); ok && len(errorsForRequest) > 0 {
			return append([]OpsStreamError(nil), errorsForRequest...)
		}
	}
	if streamErr, ok := GetOpsStreamError(c); ok {
		return []OpsStreamError{streamErr}
	}
	return nil
}

// SetOpsUpstreamError is the exported wrapper for setOpsUpstreamError, used by
// handler-layer code (e.g. failover-exhausted paths) that needs to record the
// original upstream status code before mapping it to a client-facing code.
func SetOpsUpstreamError(c *gin.Context, upstreamStatusCode int, upstreamMessage, upstreamDetail string) {
	setOpsUpstreamError(c, upstreamStatusCode, upstreamMessage, upstreamDetail)
}

// MarkOpsUpstreamContentPolicy preserves a terminal refusal when its code or type is rewritten.
func MarkOpsUpstreamContentPolicy(c *gin.Context) {
	if c != nil {
		c.Set(OpsUpstreamContentPolicyKey, true)
	}
}

// MarkOpsProjectedFailure identifies an error whose client-facing details are
// safe to return but must be projected before Ops persistence.
func MarkOpsProjectedFailure(c *gin.Context, message string) {
	if c != nil {
		if message = strings.TrimSpace(message); message != "" {
			c.Set(OpsProjectedFailureKey, message)
		}
	}
}

// SetOpsGatewayUpstreamError records local transport errors and gateway messages.
func SetOpsGatewayUpstreamError(c *gin.Context, status int, message string) {
	setOpsError(c, status, message, "", true, opsBodyDiagnostic{})
}

func setOpsUpstreamError(c *gin.Context, status int, message, detail string) {
	setOpsUpstreamErrorWithDiagnostic(c, status, message, detail, opsBodyDiagnostic{})
}

func setOpsUpstreamErrorWithDiagnostic(c *gin.Context, status int, message, detail string, diagnostic opsBodyDiagnostic) {
	setOpsError(c, status, message, detail, false, diagnostic)
}

func opsContextBodyDiagnostic(c *gin.Context) opsBodyDiagnostic {
	raw, _ := c.Get(opsUpstreamDetailDiagnosticKey)
	diagnostic, _ := raw.(opsBodyDiagnostic)
	return diagnostic
}

func setOpsError(c *gin.Context, upstreamStatusCode int, upstreamMessage, upstreamDetail string, gateway bool, diagnostic opsBodyDiagnostic) {
	if c == nil {
		return
	}
	if upstreamStatusCode > 0 {
		c.Set(OpsUpstreamStatusCodeKey, upstreamStatusCode)
		origin := int16(0)
		if c.Request != nil {
			if actual := resilience.StateFrom(c.Request.Context()).UpstreamHTTPStatus(0); actual > 0 {
				if actual == upstreamStatusCode {
					origin = 1
				} else {
					origin = 2
				}
			}
		}
		c.Set(OpsUpstreamStatusOriginKey, origin)
	}
	if msg := strings.TrimSpace(upstreamMessage); msg != "" {
		c.Set(OpsUpstreamErrorMessageKey, msg)
		c.Set(OpsGatewayUpstreamMessageKey, gateway)
	}
	if detail := strings.TrimSpace(upstreamDetail); detail != "" {
		if diagnostic.projected == "" {
			diagnostic = projectOpsBodyAtSource(detail, opaqueDiagnosticTenant(c))
		}
		c.Set(opsUpstreamDetailDiagnosticKey, diagnostic)
		c.Set(OpsUpstreamErrorDetailKey, diagnostic.sample)
	}
}

// OpsUpstreamErrorEvent describes one upstream error attempt during a single gateway request.
// It is stored in ops_error_logs.upstream_errors as a JSON array.
type OpsUpstreamErrorEvent struct {
	GeminiDispatch *GeminiDispatch `json:"gemini_dispatch,omitempty"`
	RejectedField  string          `json:"rejected_field,omitempty"`
	Resent         bool            `json:"resent"`

	resilience.TimeoutDiagnostics
	Source           string `json:"source,omitempty"`
	AtUnixMs         int64  `json:"at_unix_ms,omitempty"`
	Warm             *bool  `json:"warm,omitempty"`
	BodyBytes        int    `json:"body_bytes,omitempty"`
	Effort           string `json:"effort,omitempty"`
	AttemptElapsedMs int64  `json:"attempt_elapsed_ms,omitempty"`
	TimeoutMs        int64  `json:"timeout_ms,omitempty"`

	// Passthrough 表示本次请求是否命中“原样透传（仅替换认证）”分支。
	// 该字段用于排障与灰度评估；存入 JSON，不涉及 DB schema 变更。
	Passthrough bool `json:"passthrough,omitempty"`

	// Context
	Platform    string `json:"platform,omitempty"`
	AccountID   int64  `json:"account_id,omitempty"`
	AccountName string `json:"account_name,omitempty"`

	// Proxy attribution is an immutable, credential-free snapshot of the route
	// used by this attempt. ProxyID is null for direct and unknown routes;
	// ProxyName distinguishes direct/no_proxy from unknown.
	// Never add proxy URLs or credentials to this event.
	ProxyID   *int64 `json:"proxy_id"`
	ProxyName string `json:"proxy_name"`

	// DroppedEarlierAttempts is set on the oldest retained event when queue
	// bounds forced earlier attempts of the same request to be discarded.
	DroppedEarlierAttempts int `json:"dropped_earlier_attempts,omitempty"`

	// Outcome
	StatusOrigin       int16  `json:"status_origin,omitempty"`
	UpstreamStatusCode int    `json:"upstream_status_code,omitempty"`
	UpstreamRequestID  string `json:"upstream_request_id,omitempty"`

	// UpstreamURL is the actual upstream URL that was called (host + path, query/fragment stripped).
	// Helps debug 404/routing errors by showing which endpoint was targeted.
	UpstreamURL string `json:"upstream_url,omitempty"`

	// Best-effort upstream response capture (sanitized+trimmed).
	UpstreamResponseBody string `json:"upstream_response_body,omitempty"`

	// Kind: http_error | request_error | retry_exhausted | failover
	Kind string `json:"kind,omitempty"`
	// Stage/Scope/Reason distinguish credential acquisition from inference
	// without overloading upstream_status_code with a synthetic HTTP status.
	Stage    string           `json:"stage,omitempty"`
	Scope    string           `json:"scope,omitempty"`
	Reason   string           `json:"reason,omitempty"`
	FCOShape *FCOShapeSummary `json:"fco_shape,omitempty"`

	Message                string `json:"message,omitempty"`
	GatewayMessage         bool   `json:"-"`
	Detail                 string `json:"detail,omitempty"`
	bodyDiagnostic         opsBodyDiagnostic
	ruleBodyLimit          int    // configured pre-projection keyword window; -1 uses message only
	classificationBody     []byte // consumed before storing the attempt
	responseBodyDiagnostic opsBodyDiagnostic

	// ResilienceCategory is the failure category of the attempt (gateway
	// resilience design §2), e.g. BALANCE or TRANSIENT; empty when the
	// resilience switch is off or the event is not an upstream answer.
	ResilienceCategory string `json:"resilience_category,omitempty"`
	StateFamily        string `json:"state_family,omitempty"`

	// SkipMonitoring is request-local rule state. It is intentionally excluded
	// from persisted attempt JSON. The logger consults it only when this event is
	// the final client-visible failure; recovered attempts remain provider-health
	// telemetry and do not count as failed requests.
	SkipMonitoring bool `json:"-"`
}

const (
	opsProxyNameDirect  = "direct/no_proxy"
	opsProxyNameUnknown = "unknown"
	// opsProxyNameUnnamed labels a managed proxy whose name is blank. The
	// proxies.name column is NOT NULL/non-empty, so this is a defensive value.
	opsProxyNameUnnamed = "proxy"
)

func appendOpsGatewayError(c *gin.Context, ev OpsUpstreamErrorEvent) *OpsUpstreamErrorEvent {
	ev.GatewayMessage = true
	return appendOpsUpstreamError(c, ev)
}

func appendOpsUpstreamError(c *gin.Context, ev OpsUpstreamErrorEvent) *OpsUpstreamErrorEvent {
	if c == nil {
		return nil
	}
	if ev.AtUnixMs <= 0 {
		ev.AtUnixMs = time.Now().UnixMilli()
	}
	ev.Platform = strings.TrimSpace(ev.Platform)
	if ev.Platform == PlatformGemini {
		ev.GeminiDispatch = CurrentGeminiDispatch(c, ev.AccountID)
	}
	normalizeOpsUpstreamProxyAttribution(&ev)
	ev.UpstreamRequestID = strings.TrimSpace(ev.UpstreamRequestID)
	ev.UpstreamResponseBody = strings.TrimSpace(ev.UpstreamResponseBody)
	ev.Kind = strings.TrimSpace(ev.Kind)
	ev.Stage = strings.TrimSpace(ev.Stage)
	ev.Scope = strings.TrimSpace(ev.Scope)
	ev.Reason = strings.TrimSpace(ev.Reason)
	ev.UpstreamURL = strings.TrimSpace(ev.UpstreamURL)
	ev.Message = strings.TrimSpace(ev.Message)
	rawDetail := ev.Detail
	ev.Detail = strings.TrimSpace(ev.Detail)
	ev.RejectedField = strings.TrimSpace(ev.RejectedField)
	ev.Resent = false
	if ev.StatusOrigin == 0 && ev.UpstreamStatusCode > 0 {
		switch ev.Kind {
		case "first_output_timeout", "stream_error", "stream_failed", "request_error", "ws_error":
			ev.StatusOrigin = 2
		case "http_error", "signature_error", "signature_retry_thinking", "signature_retry", "budget_constraint_error":
			ev.StatusOrigin = 1
		}
		if c.Request != nil && ev.Kind != "first_output_timeout" {
			if actual := resilience.StateFrom(c.Request.Context()).UpstreamHTTPStatus(ev.AccountID); actual > 0 {
				if actual == ev.UpstreamStatusCode {
					ev.StatusOrigin = 1
				} else {
					ev.StatusOrigin = 2
				}
			}
		}
	}
	if ev.Message != "" {
		ev.Message = sanitizeUpstreamErrorMessage(ev.Message)
	}
	if ev.ResilienceCategory == "" {
		ev.ResilienceCategory = opsResilienceCategory(&ev)
	}
	if ev.StateFamily == "" && ev.UpstreamResponseBody != "" {
		ev.StateFamily = string(openAIStateRejection([]byte(ev.UpstreamResponseBody), ev.Message).Family)
	}
	checkSkipMonitoringForUpstreamEvent(c, &ev, rawDetail)
	ev.classificationBody = nil
	if c.Request != nil {
		resilience.StateFrom(c.Request.Context()).MarkAccountFailed(ev.AccountID)
	}

	if ev.Detail != "" && ev.bodyDiagnostic.projected == "" {
		ev.bodyDiagnostic = projectOpsBodyAtSource(ev.Detail, opaqueDiagnosticTenant(c))
	}
	if ev.UpstreamResponseBody != "" {
		ev.responseBodyDiagnostic = projectOpsBodyAtSource(ev.UpstreamResponseBody, opaqueDiagnosticTenant(c))
	}
	if ev.Detail != "" {
		ev.Detail = ev.bodyDiagnostic.sample
	}
	ev.UpstreamResponseBody = ev.responseBodyDiagnostic.sample

	var existing []*OpsUpstreamErrorEvent
	if v, ok := c.Get(OpsUpstreamErrorsKey); ok {
		if arr, ok := v.([]*OpsUpstreamErrorEvent); ok {
			existing = arr
		}
	}

	evCopy := ev
	existing = append(existing, &evCopy)
	c.Set(OpsUpstreamErrorsKey, existing)
	if c.Request != nil {
		resilience.StateFrom(c.Request.Context()).RecordOpsUpstreamEvent()
	}

	return &evCopy
}

// RecordOpsUpstreamSendBoundary records the current upstream-event sequence
// before one real HTTP send for accountID.
func RecordOpsUpstreamSendBoundary(ctx context.Context, accountID int64) {
	seq := markUpstreamTransportEntry(ctx, accountID)
	publishUpstreamSend(ctx, accountID, seq)
}

func markUpstreamTransportEntry(ctx context.Context, accountID int64) uint64 {
	seq := resilience.StateFrom(ctx).MarkOpsUpstreamSendBoundary(accountID)
	if ctx != nil {
		if a, _ := ctx.Value(schedHTTPAttemptKey{}).(*schedAttemptCapture); a != nil && a.accountID == accountID {
			a.markHTTPDispatch(seq)
		}
	}
	return seq
}

// TraceUpstreamSends keeps the attempt-start accounting for failed dials,
// while binding timeout evidence to observable request writes. Redirects and
// transport retries inherit the same trace across the entire Client.Do.
func TraceUpstreamSends(ctx context.Context, accountID int64) context.Context {
	ctx = resilience.WithDispatchAccount(ctx, accountID)
	first := markUpstreamTransportEntry(ctx, accountID)
	if first == 0 {
		return ctx
	}
	publishUpstreamSend(ctx, accountID, 0)
	var writes atomic.Uint64
	return httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{
		GetConn: func(string) { publishUpstreamSend(ctx, accountID, 0) },
		WroteHeaders: func() {
			if writes.Add(1) == 1 {
				publishUpstreamSend(ctx, accountID, first)
				return
			}
			RecordOpsUpstreamSendBoundary(ctx, accountID)
		},
	})
}

func publishUpstreamSend(ctx context.Context, accountID int64, seq uint64) {
	if g := firstEventGuardFrom(ctx); g != nil {
		g.sendSeq.Store(seq)
	}
	if ctx != nil {
		if g, _ := ctx.Value(geminiAttemptKey{}).(*geminiAttempt); g != nil {
			g.sendSeq.Store(seq)
		}
		if a, _ := ctx.Value(schedHTTPAttemptKey{}).(*schedAttemptCapture); a != nil && a.accountID == accountID {
			a.sendSeq.Store(seq)
		}
	}
}

// MergeOpsPostOutputFailureEvents adds confirmed HTTP stream failures to the
// request's upstream event context before log classification.
func MergeOpsPostOutputFailureEvents(c *gin.Context) {
	if c == nil || c.Request == nil || GetOpenAIClientTransport(c) == OpenAIClientTransportWS {
		return
	}
	if value, ok := c.Get(OpsStreamTurnKey); ok {
		if turn, ok := value.(int); ok && turn > 0 {
			return
		}
	}
	if streamErr, ok := GetOpsStreamError(c); ok && streamErr.RequestScoped {
		return
	}

	st := resilience.StateFrom(c.Request.Context())
	facts := st.TakePostOutputFailureFacts()
	if len(facts) == 0 {
		return
	}
	events := currentOpsUpstreamEvents(c)
	for _, fact := range facts {
		sequence := st.OpsUpstreamEventSequence()
		aligned := sequence == uint64(len(events))
		if postOutputAttemptHasEvent(events, fact, sequence, aligned) {
			continue
		}

		appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
			AtUnixMs:           fact.AtUnixMs,
			Platform:           fact.Platform,
			AccountID:          fact.AccountID,
			AccountName:        fact.AccountName,
			ProxyID:            fact.ProxyID,
			ProxyName:          fact.ProxyName,
			Kind:               "stream_failed",
			Reason:             fact.Reason,
			Message:            fact.Message,
			ResilienceCategory: string(fact.Category),
		})
		events = currentOpsUpstreamEvents(c)
	}
}

func currentOpsUpstreamEvents(c *gin.Context) []*OpsUpstreamErrorEvent {
	if c == nil {
		return nil
	}
	if value, ok := c.Get(OpsUpstreamErrorsKey); ok {
		if events, ok := value.([]*OpsUpstreamErrorEvent); ok {
			return events
		}
	}
	return nil
}

func postOutputAttemptHasEvent(events []*OpsUpstreamErrorEvent, fact resilience.PostOutputFailureFact, sequence uint64, aligned bool) bool {
	if !fact.HasSendBoundary || !aligned || fact.SendBoundary > sequence {
		for _, event := range events {
			if event != nil && event.AccountID == fact.AccountID {
				return true
			}
		}
		return false
	}
	for i := fact.SendBoundary; i < uint64(len(events)); i++ {
		if event := events[i]; event != nil && event.AccountID == fact.AccountID {
			return true
		}
	}
	return false
}

func recordPostOutputFailureFact(ctx context.Context, account *Account, reason string, category resilience.Category, at time.Time) {
	if account == nil || at.IsZero() {
		return
	}
	st := resilience.StateFrom(ctx)
	if st == nil {
		return
	}
	proxyID, proxyName := opsUpstreamProxyAttribution(account)
	message := "upstream stream broke after output"
	if reason == postOutputEvent || reason == postOutputModelUnavailable {
		message = "upstream reported a failure after output"
	}
	st.RecordPostOutputFailureFact(resilience.PostOutputFailureFact{
		AccountID:   account.ID,
		AccountName: account.Name,
		Platform:    account.Platform,
		ProxyID:     proxyID,
		ProxyName:   proxyName,
		AtUnixMs:    at.UnixMilli(),
		Reason:      reason,
		Category:    category,
		Message:     message,
	})
}

// opsUpstreamProxyAttribution derives both attribution fields from one
// decision so they can never disagree. The event is assembled at the failure
// site; forwarding code builds managed proxy routes from Proxy only when the
// binding ID is also set, so the same rule decides the label here:
//
//   - nil account                     -> (nil, unknown)
//   - no binding or no hydrated Proxy -> (nil, direct/no_proxy)
//   - hydrated Proxy without durable ID -> (nil, unknown): the transport did
//     use that proxy, but nothing durable identifies it
//   - otherwise                       -> (Proxy.ID, Proxy.Name or "proxy")
//
// Invariant: proxy_id == null implies proxy_name is one of the two sentinels.
func opsUpstreamProxyAttribution(account *Account) (*int64, string) {
	if account == nil {
		return nil, opsProxyNameUnknown
	}
	if account.ProxyID == nil || account.Proxy == nil {
		return nil, opsProxyNameDirect
	}
	if account.Proxy.ID <= 0 {
		return nil, opsProxyNameUnknown
	}
	proxyID := account.Proxy.ID
	name := strings.TrimSpace(account.Proxy.Name)
	if name == "" {
		name = opsProxyNameUnnamed
	}
	return &proxyID, name
}

func opsUpstreamProxyID(account *Account) *int64 {
	proxyID, _ := opsUpstreamProxyAttribution(account)
	return proxyID
}

func opsUpstreamProxyName(account *Account) string {
	_, name := opsUpstreamProxyAttribution(account)
	return name
}

// opsUpstreamWSProxyAttribution is the OpenAI WebSocket variant. The WS dialer
// sets an explicit proxy client only when the account has a usable managed
// proxy; otherwise coder/websocket falls back to http.DefaultClient, which
// honors HTTP_PROXY/HTTPS_PROXY/NO_PROXY. A missing managed proxy is therefore
// unknown, not direct.
func opsUpstreamWSProxyAttribution(account *Account) (*int64, string) {
	proxyID, name := opsUpstreamProxyAttribution(account)
	if proxyID == nil {
		return nil, opsProxyNameUnknown
	}
	return proxyID, name
}

func setUnknownOpsUpstreamProxy(ev *OpsUpstreamErrorEvent) {
	if ev == nil {
		return
	}
	ev.ProxyID = nil
	ev.ProxyName = opsProxyNameUnknown
}

// normalizeOpsUpstreamProxyAttribution makes legacy events explicit without
// pretending that the account's current proxy is historical evidence.
func normalizeOpsUpstreamProxyAttribution(ev *OpsUpstreamErrorEvent) {
	if ev == nil {
		return
	}
	if ev.ProxyID != nil && *ev.ProxyID <= 0 {
		// A non-positive ID never identifies a managed proxy.
		ev.ProxyID = nil
	}
	ev.ProxyName = strings.TrimSpace(ev.ProxyName)
	if ev.ProxyID != nil {
		if ev.ProxyName == "" {
			ev.ProxyName = opsProxyNameUnnamed
		}
		return
	}
	// Invariant: proxy_id == null implies a sentinel name. Any other name
	// without a durable ID is not historical evidence of a managed route.
	if ev.ProxyName != opsProxyNameDirect {
		setUnknownOpsUpstreamProxy(ev)
	}
}

func opsRuleBodyLimit(cfg *config.Config) int {
	if cfg == nil || !cfg.Gateway.LogUpstreamErrorBody {
		return -1
	}
	if n := cfg.Gateway.LogUpstreamErrorBodyMaxBytes; n > 0 {
		return n
	}
	return opsRawDetailLimit
}

// checkSkipMonitoringForUpstreamEvent snapshots whether this attempt matches a
// skip_monitoring passthrough rule. The final failure decides whether the
// request error is hidden; an intermediate recovered attempt cannot suppress a
// later client-visible failure.
func checkSkipMonitoringForUpstreamEvent(c *gin.Context, ev *OpsUpstreamErrorEvent, rawDetail string) {
	if ev.UpstreamStatusCode == 0 {
		return
	}

	svc := getBoundErrorPassthroughService(c)
	if svc == nil {
		return
	}

	// Use the best available body representation for keyword matching.
	// Even when body is empty, MatchRule can still match rules that only
	// specify ErrorCodes (no Keywords), so we always call it.
	body := ev.classificationBody
	if body == nil {
		body = []byte(rawDetail)
	}
	switch {
	case ev.ruleBodyLimit < 0:
		body = nil
	case ev.ruleBodyLimit > 0:
		body = []byte(truncateString(string(body), ev.ruleBodyLimit))
	}
	body = bytes.TrimSpace(body)
	if len(body) == 0 {
		body = []byte(ev.Message)
	}

	rule := svc.MatchRule(ev.Platform, ev.UpstreamStatusCode, body)
	if rule != nil && rule.SkipMonitoring {
		ev.SkipMonitoring = true
	}
}

func marshalOpsUpstreamErrors(events []*OpsUpstreamErrorEvent) *string {
	if len(events) == 0 {
		return nil
	}
	// Ensure we always store a valid JSON value.
	raw, err := json.Marshal(events)
	if err != nil || len(raw) == 0 {
		return nil
	}
	s := string(raw)
	return &s
}

func ParseOpsUpstreamErrors(raw string) ([]*OpsUpstreamErrorEvent, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return []*OpsUpstreamErrorEvent{}, nil
	}
	var out []*OpsUpstreamErrorEvent
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil, err
	}
	for _, ev := range out {
		normalizeOpsUpstreamProxyAttribution(ev)
	}
	return out, nil
}

// normalizeOpsUpstreamErrorsJSON materializes missing proxy attribution on
// stored JSON for detail reads. It edits only the attribution keys of events
// that lack them, so keys written by older struct versions and the original
// key order survive; nothing is re-marshaled through the current struct.
func normalizeOpsUpstreamErrorsJSON(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return raw, nil
	}
	if !gjson.Valid(raw) {
		return "", errors.New("upstream_errors is not valid JSON")
	}
	parsed := gjson.Parse(raw)
	if !parsed.IsArray() {
		return "", errors.New("upstream_errors is not a JSON array")
	}
	out := raw
	for i, ev := range parsed.Array() {
		if !ev.IsObject() {
			continue
		}
		prefix := strconv.Itoa(i) + "."
		proxyID := ev.Get("proxy_id")
		proxyName := strings.TrimSpace(ev.Get("proxy_name").String())
		hasValidID := proxyID.Exists() && proxyID.Type == gjson.Number && proxyID.Int() > 0
		var err error
		switch {
		case hasValidID:
			if proxyName == "" {
				out, err = sjson.Set(out, prefix+"proxy_name", opsProxyNameUnnamed)
			}
		case proxyName == opsProxyNameDirect:
			if !proxyID.Exists() || proxyID.Type != gjson.Null {
				out, err = sjson.Set(out, prefix+"proxy_id", nil)
			}
		default:
			if out, err = sjson.Set(out, prefix+"proxy_id", nil); err == nil {
				out, err = sjson.Set(out, prefix+"proxy_name", opsProxyNameUnknown)
			}
		}
		if err != nil {
			return "", err
		}
	}
	return out, nil
}

// safeUpstreamURL returns scheme + host + path from a URL, stripping query/fragment
// to avoid leaking sensitive query parameters (e.g. OAuth tokens).
func safeUpstreamURL(rawURL string) string {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return ""
	}
	if idx := strings.IndexByte(rawURL, '?'); idx >= 0 {
		rawURL = rawURL[:idx]
	}
	if idx := strings.IndexByte(rawURL, '#'); idx >= 0 {
		rawURL = rawURL[:idx]
	}
	return rawURL
}
