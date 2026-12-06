//go:build unit

package handler

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/model"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestGatewayTerminalMessagesAtOpsBatch(t *testing.T) {
	withHandlerResilience(t, nil)
	custom := "configured fixture capacity"
	rule := &model.ErrorPassthroughRule{ID: 1, Name: "fixture", Enabled: true, ErrorCodes: []int{502}, MatchMode: model.MatchModeAll, PassthroughCode: true}
	rule.CustomMessage = &custom
	passthrough := service.NewErrorPassthroughService(&passthroughRuleRepo{rules: []*model.ErrorPassthroughRule{rule}}, nil)
	compat := &GatewayHandler{errorPassthroughService: passthrough}
	openai := newOpenAIHandlerForPreviousResponseIDValidation(t, nil)
	openai.errorPassthroughService = passthrough
	grok := &service.UpstreamFailoverError{StatusCode: 422, UpstreamPlatform: service.PlatformGrok, UpstreamAccountType: service.AccountTypeAPIKey, ResponseBody: []byte(`{"error":{"type":"api_error","message":"Service temporarily unavailable"}}`)}
	failure := &service.UpstreamFailoverError{StatusCode: 502, ResponseBody: []byte(`{"error":{"message":"untrusted provider fixture"}}`)}
	for _, tc := range []struct {
		name, path, phrase string
		run                func(*gin.Context)
	}{
		{"compat_responses", "/v1/responses", invalidStreamFieldTypeMessage, compat.Responses},
		{"compat_chat", "/v1/chat/completions", invalidStreamFieldTypeMessage, compat.ChatCompletions},
		{"openai_responses", "/v1/responses", invalidStreamFieldTypeMessage, openai.Responses},
		{"openai_chat", "/v1/chat/completions", invalidStreamFieldTypeMessage, openai.ChatCompletions},
		{"grok_native", "/v1/responses", "Upstream service temporarily unavailable", func(c *gin.Context) { openai.handleFailoverExhausted(c, grok, false) }},
		{"grok_compat", "/v1/messages", "Upstream service temporarily unavailable", func(c *gin.Context) { openai.handleAnthropicFailoverExhausted(c, grok, false) }},
		{"stream_forbidden", "/v1/responses", "Upstream service temporarily unavailable", func(c *gin.Context) {
			openai.handleFailoverExhausted(c, &service.UpstreamFailoverError{StatusCode: 403, Reason: service.OpenAIStreamForbiddenReason}, false)
		}},
		{"repair_fallback", "/v1/responses", "The upstream rejected encrypted conversation state", func(c *gin.Context) {
			openai.handleFailoverExhausted(c, &service.UpstreamFailoverError{StatusCode: 400, Reason: service.OpenAIStateRepairReason}, false)
		}},
		{"openai_rule", "/v1/responses", custom, func(c *gin.Context) { openai.handleFailoverExhausted(c, failure, false) }},
		{"claude_rule", "/v1/messages", custom, func(c *gin.Context) { compat.handleFailoverExhausted(c, failure, service.PlatformAnthropic, false) }},
		{"gemini_rule", "/v1beta/models/test", custom, func(c *gin.Context) { compat.handleGeminiFailoverExhausted(c, failure) }},
		{"body_limit", "/v1/responses", buildBodyTooLargeMessage(8), func(c *gin.Context) {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8)
			openai.Responses(c)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setupOpsErrorLogTestQueue(t, 2)
			repo := &ingressRejectOpsRepo{}
			router := gin.New()
			router.Use(OpsErrorLoggerMiddleware(service.NewOpsService(repo, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)))
			router.POST(tc.path, func(c *gin.Context) {
				auth, _ := newOpenAICompatibleStreamValidationContext(tc.path, "", false)
				for key, value := range auth.Keys {
					c.Set(key, value)
				}
				tc.run(c)
			})
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(`{"model":"gpt-5","input":"hello","messages":[{"role":"user","content":"test"}],"stream":1}`)))
			wire := gjson.GetBytes(response.Body.Bytes(), "error.message").String()
			require.Contains(t, wire, tc.phrase)
			require.NotEmpty(t, opsErrorLogQueue)
			flushOpsErrorLogBatch([]opsErrorLogJob{<-opsErrorLogQueue})
			require.Len(t, repo.entries, 1)
			row := repo.entries[0]
			require.Equal(t, wire, row.ErrorMessage)
			upstream := ""
			if row.UpstreamErrorMessage != nil {
				upstream = *row.UpstreamErrorMessage
			}
			require.True(t, strings.Contains(row.ErrorMessage, tc.phrase) || strings.Contains(upstream, tc.phrase))
		})
	}
}
