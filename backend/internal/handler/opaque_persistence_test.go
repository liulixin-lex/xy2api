//go:build unit

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	coderws "github.com/coder/websocket"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/liulixin-lex/xy2api/internal/testutil/opaquecanary"
	"github.com/stretchr/testify/require"
)

func TestOpaquePersistenceCanaries_AfterSSEOutput(t *testing.T) {
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		setupOpsErrorLogTestQueue(t, 1)
		router := gin.New()
		ops := service.NewOpsService(nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
		router.Use(OpsErrorLoggerMiddleware(ops))
		router.POST("/v1/responses", func(c *gin.Context) {
			c.Header("Content-Type", "text/event-stream")
			c.Status(http.StatusOK)
			_, _ = c.Writer.WriteString("event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"fixture\"}\n\n")
			_, _ = c.Writer.WriteString("event: response.failed\ndata: ")
			_, _ = c.Writer.Write(sample.Body)
			_, _ = c.Writer.WriteString("\n\n")
		})
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/v1/responses", nil))
		require.Equal(t, http.StatusOK, recorder.Code)
		require.Equal(t, int64(1), OpsErrorLogQueueLength())
		entry := (<-opsErrorLogQueue).entry
		require.NotEmpty(t, entry.ErrorBody)
		sample.Check(t, entry.ErrorBody)
		sample.Check(t, entry.ErrorMessage)
	})
}

func TestOpaqueFailoverTerminalAtRepository(t *testing.T) {
	withHandlerResilience(t, nil)
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		message := sample.Text
		body := []byte(fmt.Sprintf(`{"error":{"type":"invalid_request_error","message":%q}}`, message))
		policy := service.UpstreamFailoverError{StatusCode: 403, ResponseBody: []byte(fmt.Sprintf(`{"error":{"code":"content_policy_violation","message":"blocked by our content policy: %s"}}`, sample.ItemID))}
		for _, tc := range []struct {
			name    string
			stream  bool
			failure service.UpstreamFailoverError
		}{
			{"openai_content_policy", false, policy},
			{"anthropic_content_policy", false, policy},
			{"wrapped", false, service.UpstreamFailoverError{StatusCode: 400, WrappedStatus: 403, Scope: service.GatewayFailureScopeRequest, NextAccountAction: service.NextAccountStop, ResponseBody: body}},
			{"web_search", false, service.UpstreamFailoverError{StatusCode: 502, Reason: service.OpenAIWebSearchHistoryRejectedReason, ClientMessage: message}},
			{"request_restriction_stream", true, service.UpstreamFailoverError{StatusCode: 403, Reason: service.GatewayFailureReason(resilience.ReasonUpstreamRequestRestriction), ResponseBody: body}},
			{"state_repair", false, service.UpstreamFailoverError{StatusCode: 400, Reason: service.OpenAIStateRepairReason, ClientMessage: message}},
		} {
			t.Run(tc.name, func(t *testing.T) {
				setupOpsErrorLogTestQueue(t, 4)
				repo := &ingressRejectOpsRepo{}
				ops := service.NewOpsService(repo, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
				r := gin.New()
				r.Use(OpsErrorLoggerMiddleware(ops))
				path := "/v1/responses"
				if tc.name == "anthropic_content_policy" {
					path = "/v1/messages"
				}
				r.POST(path, func(c *gin.Context) {
					setOpsRequestContext(c, "gpt-5", tc.stream)
					if tc.name == "anthropic_content_policy" {
						(&GatewayHandler{}).handleFailoverExhausted(c, &tc.failure, service.PlatformAnthropic, tc.stream)
					} else {
						(&OpenAIGatewayHandler{}).handleFailoverExhausted(c, &tc.failure, tc.stream)
					}
				})
				response := httptest.NewRecorder()
				r.ServeHTTP(response, httptest.NewRequest(http.MethodPost, path, nil))
				require.Contains(t, response.Body.String(), sample.ItemID)
				require.NotEmpty(t, opsErrorLogQueue)
				flushOpsErrorLogBatch([]opsErrorLogJob{<-opsErrorLogQueue})
				require.Len(t, repo.entries, 1)
				entry := repo.entries[0]
				require.False(t, entry.GatewayErrorMessage)
				require.NotEmpty(t, entry.ErrorMessage)
				row, err := json.Marshal(entry)
				require.NoError(t, err)
				sample.Check(t, string(row))
			})
		}
	})
}

func TestGeminiGatewayMappingsAtRepository(t *testing.T) {
	withHandlerResilience(t, func(s *resilience.Settings) { s.Errors.Enabled = false })
	for _, status := range []int{401, 403, 429, 529, 503, 418} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			setupOpsErrorLogTestQueue(t, 2)
			repo := &ingressRejectOpsRepo{}
			router := gin.New()
			router.Use(OpsErrorLoggerMiddleware(service.NewOpsService(repo, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)))
			router.GET("/v1beta/models/test", func(c *gin.Context) {
				(&GatewayHandler{}).handleGeminiFailoverExhausted(c, &service.UpstreamFailoverError{StatusCode: status})
			})
			res := httptest.NewRecorder()
			router.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/v1beta/models/test", nil))
			require.NotEmpty(t, opsErrorLogQueue)
			flushOpsErrorLogBatch([]opsErrorLogJob{<-opsErrorLogQueue})
			require.Len(t, repo.entries, 1)
			_, message := mapGeminiUpstreamError(status)
			require.Equal(t, message, repo.entries[0].ErrorMessage)
		})
	}
}

func TestOpaquePeerCloseThroughOpsMiddleware(t *testing.T) {
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		setupOpsErrorLogTestQueue(t, 8)
		reason := sample.Secret[8:29]
		peer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			conn, err := coderws.Accept(w, r, nil)
			if err != nil {
				t.Error(err)
				return
			}
			defer func() { _ = conn.CloseNow() }()
			ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
			defer cancel()
			if _, _, err = conn.Read(ctx); err != nil {
				t.Error(err)
				return
			}
			for _, frame := range []string{`{"type":"response.created","response":{"id":"resp_fixture"}}`, `{"type":"response.output_text.delta","delta":"fixture"}`} {
				if err := conn.Write(ctx, coderws.MessageText, []byte(frame)); err != nil {
					t.Error(err)
					return
				}
			}
			_ = conn.Close(coderws.StatusPolicyViolation, reason)
		}))
		defer peer.Close()
		cfg := &config.Config{RunMode: config.RunModeSimple}
		cfg.Security.URLAllowlist.AllowInsecureHTTP = true
		cfg.Gateway.OpenAIWS.Enabled = true
		cfg.Gateway.OpenAIWS.APIKeyEnabled = true
		cfg.Gateway.OpenAIWS.ResponsesWebsocketsV2 = true
		account := service.Account{ID: 1, Platform: service.PlatformOpenAI, Type: service.AccountTypeAPIKey,
			Concurrency: 1, Status: service.StatusActive, Schedulable: true,
			Credentials: map[string]any{"api_key": "fixture", "base_url": peer.URL}, Extra: map[string]any{"responses_websockets_v2_enabled": true}}
		h := conversionHandlerForAccounts(t, &conversionRetryUpstream{}, openAIImagesFailoverAccountRepo{accounts: []service.Account{account}}, cfg, nil, nil)
		defer h.gatewayService.CloseOpenAIWSPool()
		repo := &ingressRejectOpsRepo{}
		router := gin.New()
		router.Use(OpsErrorLoggerMiddleware(service.NewOpsService(repo, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)))
		router.POST("/v1/responses", func(c *gin.Context) {
			setOpsRequestContext(c, "gpt-5", true)
			_, err := h.gatewayService.Forward(c.Request.Context(), c, &account, []byte(`{"model":"gpt-5","input":"hello","stream":true}`))
			require.Equal(t, coderws.StatusPolicyViolation, coderws.CloseStatus(err))
			h.ensureForwardErrorResponse(c, true)
		})
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/v1/responses", nil))
		require.Contains(t, res.Body.String(), "fixture")
		require.NotEmpty(t, opsErrorLogQueue)
		flushOpsErrorLogBatch([]opsErrorLogJob{<-opsErrorLogQueue})
		require.Len(t, repo.entries, 1)
		require.NotNil(t, repo.entries[0].UpstreamErrorMessage)
		require.Contains(t, *repo.entries[0].UpstreamErrorMessage, "len")
		data, err := json.Marshal(repo.entries[0])
		require.NoError(t, err)
		sample.Check(t, string(data))
	})
}
