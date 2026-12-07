//go:build unit

package handler

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/liulixin-lex/xy2api/internal/testutil/opaquecanary"
	"github.com/stretchr/testify/require"
)

func TestOpaqueUpstreamFailureFromHandlerReachesSystemLog(t *testing.T) {
	withHandlerResilience(t, nil)
	logger.InitBootstrap()
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		for _, tc := range []struct{ path, code, event string }{
			{"/v1/chat/completions", "encrypted_content_rejected", "openai_chat_completions.forward_failed"},
			{"/v1/chat/completions", "cyber_policy", "openai_chat_completions.forward_failed"},
			{"/v1/responses", "cyber_policy", "openai.forward_failed"},
		} {
			t.Run(tc.path+"/"+tc.code, func(t *testing.T) {
				message := "Upstream fixture declined: " + sample.Secret[8:29]
				wire := fmt.Sprintf(`{"error":{"type":"invalid_request_error","code":%q,"message":%q}}`, tc.code, message)
				upstream := &conversionRetryUpstream{responses: []string{wire}, statuses: []int{http.StatusBadRequest}}
				handler := newConversionRetryHandler(t, upstream, nil)
				c, response := newOpenAIResponsesFailoverTestContext(t, context.Background())
				c.Request.URL.Path = tc.path
				request := `{"model":"gpt-5.4","stream":false,"messages":[{"role":"user","content":"hello"}]}`
				if tc.path == "/v1/responses" {
					request = `{"model":"gpt-5.4","stream":false,"input":"hello"}`
				}
				c.Request.Body = io.NopCloser(strings.NewReader(request))
				c.Request.ContentLength = int64(len(request))

				var repo conversionRetrySystemLogRepo
				sink := service.NewOpsSystemLogSink(&repo)
				sink.Start()
				logger.SetSink(sink)
				defer logger.SetSink(nil)
				defer sink.Stop()
				if tc.path == "/v1/responses" {
					handler.Responses(c)
				} else {
					handler.ChatCompletions(c)
				}
				sink.Stop()

				require.Equal(t, http.StatusBadRequest, response.Code)
				require.Contains(t, response.Body.String(), message)
				var matched bool
				for _, row := range repo.saved {
					if row.Message == tc.event {
						matched = true
						require.Contains(t, row.ExtraJSON, tc.code)
						sample.Check(t, row.ExtraJSON)
					}
				}
				require.True(t, matched, "handler's forward_failed event must reach the Ops sink")
			})
		}
	})
}

func TestOpsGatewayGeneratedErrorsRemainSearchable(t *testing.T) {
	setupOpsErrorLogTestQueue(t, 20)
	ops := service.NewOpsService(&ingressRejectOpsRepo{}, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
	router := gin.New()
	router.Use(OpsErrorLoggerMiddleware(ops))
	handler := &GatewayHandler{}
	for _, upstreamStatus := range []int{401, 403, 429, 529, 503} {
		status, errType, message := handler.mapUpstreamError(upstreamStatus)
		path := fmt.Sprintf("/error/%d", upstreamStatus)
		router.GET(path, func(c *gin.Context) {
			service.SetOpsGatewayUpstreamError(c, 0, "context deadline exceeded")
			handler.errorResponse(c, status, errType, service.MarkOpsGatewayTerminalError(c, message))
		})
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		select {
		case job := <-opsErrorLogQueue:
			require.Equal(t, message, job.entry.ErrorMessage)
			require.Contains(t, job.entry.ErrorBody, message)
			require.NotNil(t, job.entry.UpstreamErrorMessage)
			require.Equal(t, "context deadline exceeded", *job.entry.UpstreamErrorMessage)
		default:
			t.Fatalf("no Ops entry for %q", message)
		}
	}
}

func TestOpaqueIngressPeerCloseAtSystemLog(t *testing.T) {
	logger.InitBootstrap()
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		var repo conversionRetrySystemLogRepo
		sink := service.NewOpsSystemLogSink(&repo)
		sink.Start()
		logger.SetSink(sink)
		defer logger.SetSink(nil)
		defer sink.Stop()
		runOpenAIResponsesWebSocketUsageLogCase(t, openAIResponsesWSUsageLogCase{
			firstPayload:        `{"type":"response.create","model":"gpt-5.1","input":"hello"}`,
			ingressMode:         service.OpenAIWSIngressModeCtxPool,
			upstreamCloseReason: sample.Secret[8:29],
		})
		sink.Stop()
		for _, row := range repo.saved {
			sample.Check(t, row.Message)
			sample.Check(t, row.ExtraJSON)
		}
		for _, row := range repo.saved {
			if row.Message == "openai.websocket_proxy_failed" {
				require.Contains(t, row.ExtraJSON, "1008")
				require.Contains(t, row.ExtraJSON, "close_reason")
				return
			}
		}
		t.Fatal("missing websocket_proxy_failed at system log sink")
	})
}
