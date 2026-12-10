package service

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"go.uber.org/zap"
)

const geminiProtocolMismatchMessage = "Gemini upstream response did not match the Gemini protocol"

var geminiProtocolMismatchFailoverBody = []byte(`{"error":{"code":502,"message":"Gemini upstream response did not match the Gemini protocol","status":"BAD_GATEWAY"}}`)

// geminiProtocolMismatchFailoverError retries an incompatible upstream envelope
// only while the client has received no semantic response bytes. Pre-output
// heartbeats do not prevent failover because they carry no model output.
func geminiProtocolMismatchFailoverError(c *gin.Context, resp *http.Response, err error) *UpstreamFailoverError {
	var conversion *apicompat.UpstreamConversionError
	if !errors.As(err, &conversion) || conversion == nil {
		return nil
	}
	if conversion.SourceProtocol != PlatformGemini || conversion.Field != "response" || conversion.Reason != "upstream response does not match the Gemini protocol" {
		return nil
	}
	diagnostic := conversion.Diagnostic()
	if diagnostic.SourceProtocol != PlatformGemini || diagnostic.Field != "response" || diagnostic.Reason != "invalid_response" {
		return nil
	}
	if c == nil || c.Writer == nil || IsResponseCommitted(c) || OpenAICompactKeepaliveAdjustedWrittenSize(c) > 0 {
		return nil
	}
	if c.Request != nil && requestReplayUnsafe(c.Request.Context()) {
		return nil
	}

	upstreamStatus := http.StatusOK
	var headers http.Header
	requestID := ""
	if resp != nil {
		if resp.StatusCode > 0 {
			upstreamStatus = resp.StatusCode
		}
		headers = resp.Header.Clone()
		requestID = geminiUpstreamRequestID(resp)
	}
	dispatch := CurrentGeminiDispatch(c, 0)
	accountID := int64(0)
	if dispatch != nil {
		accountID = dispatch.AccountID
	}

	SetOpsUpstreamError(c, http.StatusBadGateway, geminiProtocolMismatchMessage, "")
	appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
		Platform:           PlatformGemini,
		AccountID:          accountID,
		UpstreamStatusCode: upstreamStatus,
		UpstreamRequestID:  requestID,
		Kind:               "failover",
		Message:            geminiProtocolMismatchMessage,
	})
	logger.L().Warn("upstream_conversion_failed",
		zap.String("source_protocol", diagnostic.SourceProtocol),
		zap.String("conversion_field", diagnostic.Field),
		zap.String("conversion_reason", diagnostic.Reason),
		zap.Int("upstream_status", upstreamStatus),
		zap.Int("client_status", c.Writer.Status()),
		zap.Int("client_error_status", http.StatusBadGateway),
	)

	return &UpstreamFailoverError{
		StatusCode:               http.StatusBadGateway,
		Reason:                   GeminiProtocolMismatchReason,
		ResponseBody:             geminiProtocolMismatchFailoverBody,
		ResponseHeaders:          headers,
		SafeToFailoverAfterWrite: c.Writer.Written(),
	}
}
