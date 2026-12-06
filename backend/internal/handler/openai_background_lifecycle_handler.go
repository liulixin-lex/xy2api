package handler

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	middleware2 "github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
)

// BackgroundResource handles only canonical resource URLs. Cancel never falls
// through to the generation wildcard, including on Codex aliases.
func (h *OpenAIGatewayHandler) BackgroundResource(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	req := c.Request
	path := req.URL.EscapedPath()
	var tail string
	for _, prefix := range []string{"/v1/responses/", "/responses/"} {
		if strings.HasPrefix(path, prefix) {
			tail = strings.TrimPrefix(path, prefix)
			break
		}
	}
	cancel := req.Method == http.MethodPost
	id := tail
	if cancel {
		id = strings.TrimSuffix(tail, "/cancel")
	}
	if id == "" || strings.ContainsAny(id, "/%") || (cancel && id == tail) || (!cancel && req.Method != http.MethodGet) {
		service.WriteBackgroundError(c, service.ErrBackgroundMissing)
		return
	}
	key, ok := middleware2.GetAPIKeyFromContext(c)
	subject, auth := middleware2.GetAuthSubjectFromContext(c)
	if !ok || !auth {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": gin.H{"type": "authentication_error", "message": service.MarkOpsGatewayTerminalError(c, "Valid API key required")}})
		return
	}
	var body []byte
	var err error
	if req.Body != nil {
		body, err = io.ReadAll(io.LimitReader(req.Body, 1025))
	}
	tooLarge := len(body) > 1024
	body = bytes.TrimSpace(body)
	emptyObject := false
	if cancel && len(body) > 0 {
		var object map[string]json.RawMessage
		emptyObject = json.Unmarshal(body, &object) == nil && object != nil && len(object) == 0
	}
	if req.URL.RawQuery != "" || tooLarge || err != nil || len(body) > 0 && !emptyObject {
		c.AbortWithStatusJSON(400, gin.H{"error": gin.H{"type": "invalid_request_error", "message": service.MarkOpsGatewayTerminalError(c, "Background lookups accept no query parameters or payload")}})
		return
	}
	data, err := h.gatewayService.QueryBackground(req.Context(), key, subject.UserID, id, cancel)
	if err != nil {
		service.WriteBackgroundError(c, err)
		return
	}
	c.Data(200, "application/json", data)
}
