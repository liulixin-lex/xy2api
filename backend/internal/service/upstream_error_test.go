//go:build unit

package service

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	coderws "github.com/coder/websocket"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/testutil/opaquecanary"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

func TestOpaqueReturnedUpstreamErrorsReachSystemLog(t *testing.T) {
	_, restore := captureStructuredLog(t)
	defer restore()
	var persisted []*OpsInsertSystemLogInput
	sink := NewOpsSystemLogSink(&opsRepoMock{BatchInsertSystemLogsFn: func(_ context.Context, rows []*OpsInsertSystemLogInput) (int64, error) {
		persisted = rows
		return int64(len(rows)), nil
	}})
	defer sink.Stop()
	logger.SetSink(sink)

	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		// A 21-byte substring passes the long-token fallback. Check the Go
		// error itself as well, so that fallback cannot produce a false pass.
		message := "Upstream rejected fixture " + sample.Secret[8:29]
		errorBody := func(code string) string {
			return fmt.Sprintf(`{"error":{"code":%q,"message":%q}}`, code, message)
		}
		ctx := context.Background()
		svc := &OpenAIGatewayService{cfg: &config.Config{}}
		account := newOpenAIUpstreamErrorTestAccount()
		verify := func(t *testing.T, event string, err error) {
			t.Helper()
			require.Error(t, err)
			sample.Check(t, err.Error())
			sample.Check(t, fmt.Sprintf("%#v", err))
			logger.L().Warn(event, zap.Error(err))
			var found *logger.LogEvent
			for len(sink.queue) > 0 {
				item := <-sink.queue
				if item.Message == event {
					found = item
				}
			}
			require.NotNil(t, found)
			n, writeErr := sink.flushBatch(ctx, []*logger.LogEvent{found})
			require.NoError(t, writeErr)
			require.Equal(t, 1, n)
			require.Len(t, persisted, 1)
			require.Contains(t, persisted[0].ExtraJSON, "error")
			sample.Check(t, persisted[0].ExtraJSON)
		}

		t.Run("encrypted_content_repair_rejection", func(t *testing.T) {
			c, recorder := newOpenAIUpstreamErrorTestContext(t)
			selected, err := selectHTTPRejectedEncryptedItem(sample.Request, sample.Valid)
			require.NoError(t, err)
			rejection := newOpenAIEncryptedContentRejection(ctx, c, account, sample.Request, sample.Valid, selected)
			require.True(t, writeOpenAIEncryptedContentRejection(c, PreOutputProtocolResponses, rejection))
			require.Contains(t, recorder.Body.String(), "Remove only the identified encrypted item")
			require.Contains(t, recorder.Body.String(), "Upstream detail:")
			verify(t, "openai.forward_failed", &OpenAIRequestRejectionError{rejection})
		})

		t.Run("relay_terminal_rejection", func(t *testing.T) {
			c, recorder := newOpenAIUpstreamErrorTestContext(t)
			resp := newOpenAIUpstreamErrorResponse(http.StatusBadRequest, errorBody("encrypted_content_rejected"))
			_, err := svc.handleErrorResponse(ctx, resp, c, account, sample.Request)
			require.Contains(t, recorder.Body.String(), message)
			verify(t, "openai.forward_failed", err)
		})

		t.Run("protocol_terminal_error", func(t *testing.T) {
			for _, passthrough := range []bool{false, true} {
				c, recorder := newOpenAIUpstreamErrorTestContext(t)
				resp := &http.Response{Header: make(http.Header), StatusCode: http.StatusOK}
				frame := []byte(fmt.Sprintf("data: {\"type\":\"response.failed\",\"response\":{\"status\":\"failed\",\"error\":{\"code\":\"context_length_exceeded\",\"message\":%q}}}\n\n", message))
				var err error
				if passthrough {
					_, err = svc.handlePassthroughSSEToJSON(resp, c, account, frame, "gpt-5", "gpt-5")
				} else {
					_, err = svc.handleSSEToJSON(resp, c, account, frame, "gpt-5", "gpt-5")
				}
				require.Contains(t, recorder.Body.String(), message)
				verify(t, "openai.forward_failed", err)
			}
		})

		t.Run("gemini_chat_completions", func(t *testing.T) {
			c, recorder := newOpenAIUpstreamErrorTestContext(t)
			svc := &GeminiMessagesCompatService{}
			err := svc.writeGeminiChatCompletionsMappedError(c, account, http.StatusBadRequest, "req_fixture", []byte(errorBody("invalid_value")))
			require.Contains(t, recorder.Body.String(), message)
			verify(t, "gateway.gemini_forward_failed", err)
		})

		t.Run("anthropic_compat_diagnostic", func(t *testing.T) {
			c, _ := newOpenAIUpstreamErrorTestContext(t)
			diagnostic := &AccountTestService{}
			body := errorBody("invalid_value")
			resp := newOpenAIUpstreamErrorResponse(http.StatusBadRequest, body)
			_, transformed, err := diagnostic.readAnthropicCompatDiagnosticTurn(c, resp)
			require.False(t, transformed)
			require.Error(t, err)
			require.Equal(t, body, rawUpstreamErrorMessage(err))
			verify(t, "account_test.failed", err)
		})

		t.Run("cyber_policy", func(t *testing.T) {
			for _, anthropic := range []bool{false, true} {
				c, recorder := newOpenAIUpstreamErrorTestContext(t)
				frame := fmt.Sprintf("data: {\"type\":\"response.failed\",\"response\":{\"id\":\"resp_fixture\",\"status\":\"failed\",\"error\":{\"code\":\"cyber_policy\",\"message\":%q}}}\n\n", message)
				upstream := &httpUpstreamRecorder{resp: newOpenAIUpstreamErrorResponse(http.StatusOK, frame)}
				svc := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: upstream}
				request := []byte(`{"model":"gpt-5.5","max_tokens":32,"messages":[{"role":"user","content":"hi"}],"stream":false}`)
				var result *OpenAIForwardResult
				var err error
				event := "openai_chat_completions.forward_failed"
				if anthropic {
					c.Request.URL.Path = "/v1/messages"
					event = "openai_messages.forward_failed"
					result, err = svc.ForwardAsAnthropic(ctx, c, compatCyberOAuthAccount(), request, "", "")
				} else {
					c.Request.URL.Path = "/v1/chat/completions"
					result, err = svc.ForwardAsChatCompletions(ctx, c, compatCyberOAuthAccount(), request, "", "gpt-5.5")
				}
				require.Nil(t, result)
				require.NotNil(t, GetOpsCyberPolicy(c))
				require.Contains(t, recorder.Body.String(), message)
				verify(t, event, err)
			}
		})

		t.Run("grok_policy", func(t *testing.T) {
			c, recorder := newOpenAIUpstreamErrorTestContext(t)
			account := &Account{ID: 7, Platform: PlatformGrok, Type: AccountTypeOAuth}
			resp := newOpenAIUpstreamErrorResponse(http.StatusForbidden, errorBody("new_sensitive"))
			_, err := svc.handleGrokMediaErrorResponse(ctx, resp, c, account, "req_fixture", "grok-imagine")
			require.Contains(t, recorder.Body.String(), message)
			verify(t, "openai.images.forward_failed", err)
		})

		t.Run("images_sse", func(t *testing.T) {
			c, recorder := newOpenAIUpstreamErrorTestContext(t)
			body := fmt.Sprintf("data: {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"code\":%q,\"message\":%q}}\n\n", sample.Secret[8:29], message)
			resp := newOpenAIUpstreamErrorResponse(http.StatusOK, body)
			_, _, _, err := svc.handleOpenAIImagesOAuthNonStreamingResponse(resp, c, "b64_json", "image-fixture")
			require.Contains(t, recorder.Body.String(), message)
			verify(t, "openai.images.upstream_user_error", err)
		})

		t.Run("bedrock_stream", func(t *testing.T) {
			for _, header := range []string{":message-type", ":exception-type"} {
				c, _ := newOpenAIUpstreamErrorTestContext(t)
				frame := bedrockDiagnosticErrorFrame(header, "exception", []byte(errorBody("validation_error")))
				resp := &http.Response{Header: make(http.Header), Body: io.NopCloser(bytes.NewReader(frame))}
				gateway := &GatewayService{cfg: &config.Config{}}
				_, err := gateway.handleBedrockStreamingResponse(ctx, resp, c, account, time.Now(), "fixture-model")
				verify(t, "gateway.forward_failed", err)
			}
		})

		t.Run("websocket_v2", func(t *testing.T) {
			for _, code := range []string{"invalid_value", "previous_response_not_found"} {
				c, recorder := newOpenAIUpstreamErrorTestContext(t)
				cfg := newOpenAIWSV2TestConfig()
				cfg.Gateway.OpenAIWS.MinIdlePerAccount = 0
				frame := []byte(fmt.Sprintf(`{"type":"error","error":{"type":"invalid_request_error","code":%q,"message":%q}}`, code, message))
				pool := newOpenAIWSConnPool(cfg)
				pool.setClientDialerForTest(&openAIWSCaptureDialer{conn: &openAIWSCaptureConn{events: [][]byte{frame}}})
				svc := &OpenAIGatewayService{
					cfg: cfg, httpUpstream: &httpUpstreamRecorder{}, cache: &stubGatewayCache{},
					openaiWSResolver: NewOpenAIWSProtocolResolver(cfg), openaiWSPool: pool, toolCorrector: NewCodexToolCorrector(),
				}
				account := newOpenAIUpstreamErrorTestAccount()
				account.Type = AccountTypeAPIKey
				account.Concurrency = 1
				account.Credentials = map[string]any{"api_key": "fixture"}
				account.Extra = map[string]any{"responses_websockets_v2_enabled": true}
				_, err := svc.Forward(ctx, c, account, []byte(`{"model":"gpt-5","stream":false,"input":"hello"}`))
				verify(t, "openai.forward_failed", err)
				if code == "invalid_value" {
					require.Contains(t, recorder.Body.String(), message)
				}
			}
		})

		t.Run("websocket_prewarm", func(t *testing.T) {
			cfg := &config.Config{}
			cfg.Gateway.OpenAIWS.PrewarmGenerateEnabled = true
			service := &OpenAIGatewayService{cfg: cfg}
			for _, code := range []string{"invalid_value", "previous_response_not_found"} {
				frame := []byte(fmt.Sprintf(`{"type":"error","error":{"type":"invalid_request_error","code":%q,"message":%q}}`, code, message))
				conn := &openAIWSCaptureConn{events: [][]byte{frame}}
				lease := &openAIWSConnLease{conn: newOpenAIWSConn("fixture", account.ID, conn, nil)}
				err := service.performOpenAIWSGeneratePrewarm(ctx, lease, OpenAIWSProtocolDecision{Transport: OpenAIUpstreamTransportResponsesWebsocketV2},
					map[string]any{"model": "gpt-5"}, "", nil, account, nil, 0)
				cause := errors.Unwrap(err)
				require.Error(t, cause)
				require.Equal(t, message, rawUpstreamErrorMessage(cause))
				verify(t, "openai.forward_failed", err)
			}
		})

		t.Run("websocket_http_bridge", func(t *testing.T) {
			c, _ := newOpenAIUpstreamErrorTestContext(t)
			account := newOpenAIUpstreamErrorTestAccount()
			account.Type = AccountTypeAPIKey
			account.Credentials = map[string]any{"base_url": "https://relay.example"}
			body := fmt.Sprintf("data: {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"code\":\"invalid_value\",\"message\":%q}}\n\n", message)
			upstream := &httpUpstreamRecorder{resp: newOpenAIUpstreamErrorResponse(http.StatusOK, body)}
			svc := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: upstream}
			payload := []byte(`{"type":"response.create","model":"gpt-5","input":"hi"}`)
			var writes []string
			_, err := svc.proxyOpenAIWSHTTPBridgeTurn(ctx, c, account, "fixture", payload, len(payload), "gpt-5", "", "", "", "", 2, func(frame []byte) error {
				writes = append(writes, string(frame))
				return nil
			})
			require.Contains(t, strings.Join(writes, ""), message)
			verify(t, "openai.websocket_proxy_failed", err)
		})
	})
}

func bedrockDiagnosticErrorFrame(header, value string, payload []byte) []byte {
	fields := make([]byte, 0, 1+len(header)+1+2+len(value))
	fields = append(fields, byte(len(header)))
	fields = append(fields, header...)
	fields = append(fields, 7) // EventStream header type: string.
	fields = binary.BigEndian.AppendUint16(fields, uint16(len(value)))
	fields = append(fields, value...)

	frame := binary.BigEndian.AppendUint32(nil, uint32(16+len(fields)+len(payload)))
	frame = binary.BigEndian.AppendUint32(frame, uint32(len(fields)))
	frame = binary.BigEndian.AppendUint32(frame, crc32.ChecksumIEEE(frame))
	frame = append(frame, fields...)
	frame = append(frame, payload...)
	return binary.BigEndian.AppendUint32(frame, crc32.ChecksumIEEE(frame))
}

func TestOpaquePreviousResponseNotFoundRecoversByDroppingPreviousResponseIDLog(t *testing.T) {
	logs, restore := captureStructuredLog(t)
	defer restore()
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		verifyOpenAIGatewayService_Forward_WSv2PreviousResponseNotFoundRecoversByDroppingPreviousResponseID(t, "resp_"+sample.Secret[8:29])
		checkDiagnosticLog(t, sample, logs, "reconnect_prev_response_recovery account_id=")
	})
}

func TestOpaqueInvalidEncryptedContentRecoversOnceLog(t *testing.T) {
	logs, restore := captureStructuredLog(t)
	defer restore()
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		verifyOpenAIGatewayService_Forward_WSv2InvalidEncryptedContentRecoversOnce(t, "resp_"+sample.Secret[8:29])
		checkDiagnosticLog(t, sample, logs, "reconnect_invalid_encrypted_content_recovery account_id=")
	})
}

func TestOpaquePeerCloseAtForwardingSinks(t *testing.T) {
	logs, restore := captureStructuredLog(t)
	defer restore()
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		ctx := context.Background()
		account := newOpenAIUpstreamErrorTestAccount()
		account.Type = AccountTypeAPIKey
		account.Concurrency = 1
		account.Credentials = map[string]any{"api_key": "fixture"}
		account.Extra = map[string]any{"responses_websockets_v2_enabled": true}
		decision := OpenAIWSProtocolDecision{Transport: OpenAIUpstreamTransportResponsesWebsocketV2}
		closeErr := coderws.CloseError{Code: coderws.StatusPolicyViolation, Reason: sample.Secret[8:29]}
		payload := map[string]any{"model": "gpt-5", "input": "hello", "stream": true}
		cfg := newOpenAIWSV2TestConfig()
		cfg.Gateway.OpenAIWS.MinIdlePerAccount = 0
		conn := &openAIWSCaptureConn{readEnd: closeErr, events: [][]byte{
			[]byte(`{"type":"response.created","response":{"id":"resp_fixture"}}`),
			[]byte(`{"type":"response.output_text.delta","delta":"hello"}`),
		}}
		pool := newOpenAIWSConnPool(cfg)
		defer pool.Close()
		pool.setClientDialerForTest(&openAIWSCaptureDialer{conn: conn})
		svc := &OpenAIGatewayService{cfg: cfg, cache: &stubGatewayCache{}, openaiWSResolver: NewOpenAIWSProtocolResolver(cfg), toolCorrector: NewCodexToolCorrector(), openaiWSPool: pool}
		c, rec := newOpenAIUpstreamErrorTestContext(t)
		_, err := svc.forwardOpenAIWSV2(ctx, c, account, payload, "", "", "fixture", decision, false, true, "gpt-5", "gpt-5", time.Now(), 1, "", nil)
		require.Error(t, err)
		require.Contains(t, rec.Body.String(), "hello")
		require.Equal(t, closeErr.Code, coderws.CloseStatus(err))
		sample.Check(t, err.Error())
		checkDiagnosticLog(t, sample, logs, "read_fail account_id=")
		raw := c.GetString(OpsUpstreamErrorMessageKey)
		require.Contains(t, raw, closeErr.Reason)
		entry := &OpsInsertErrorLogInput{UpstreamErrorMessage: &raw, GatewayUpstreamMessage: c.GetBool(OpsGatewayUpstreamMessageKey)}
		require.NoError(t, SanitizeOpsUpstreamErrorsForQueue(entry))
		require.NotNil(t, entry.UpstreamErrorMessage)
		sample.Check(t, *entry.UpstreamErrorMessage)

		cfg.Gateway.OpenAIWS.PrewarmGenerateEnabled = true
		prewarmConn := newOpenAIWSConn("fixture", account.ID, &openAIWSCaptureConn{readEnd: closeErr}, nil)
		lease := &openAIWSConnLease{accountID: account.ID, conn: prewarmConn}
		err = svc.performOpenAIWSGeneratePrewarm(ctx, lease, decision, payload, "", payload, account, nil, 0)
		require.Error(t, err)
		sample.Check(t, err.Error())
		checkDiagnosticLog(t, sample, logs, "prewarm_read_fail account_id=")
	})
}

func TestOpaqueUpstreamHeadersAtLiveAndAccountLogs(t *testing.T) {
	logs, restore := captureStructuredLog(t)
	defer restore()
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		value := sample.Secret[8:29]
		headers := make(http.Header)
		for _, key := range []string{"Content-Type", "Server", "Cf-Mitigated", "Cf-Ray"} {
			headers.Set(key, value)
		}
		ctx := context.Background()
		resp := newOpenAIUpstreamErrorResponse(http.StatusForbidden, `{"error":{"message":"denied"}}`)
		resp.Header = headers
		account := &Account{ID: 7, Platform: PlatformOpenAI, Type: AccountTypeOAuth, Credentials: map[string]any{"access_token": "fixture", "chatgpt_account_id": "fixture"}}
		svc := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: &httpUpstreamRecorder{resp: resp}}
		_, err := svc.createUpstreamLiveCall(ctx, account, &LiveCallRequest{SDP: "v=offer", Session: []byte(`{}`)}, "fixture")
		require.Error(t, err)
		limiter := NewRateLimitService(&rateLimitAccountRepoStub{}, nil, &config.Config{}, nil, nil)
		limiter.HandleUpstreamError(ctx, account, http.StatusForbidden, headers, []byte(`{"error":{"message":"denied"}}`))
		logs.mu.Lock()
		defer logs.mu.Unlock()
		var live, rateLimit bool
		for _, event := range logs.events {
			if event.Message == "OpenAI Live 上游拒绝请求" {
				live = true
				encoded, err := json.Marshal(event.Fields)
				require.NoError(t, err)
				sample.Check(t, string(encoded))
				require.Equal(t, "unavailable", event.Fields["upstream_cf_ray"])
			}
			if strings.Contains(event.Message, "[HandleUpstreamErrorRaw]") {
				rateLimit = true
				sample.Check(t, event.Message)
				require.Contains(t, event.Message, "cf_ray=unavailable")
			}
		}
		require.True(t, live)
		require.True(t, rateLimit)
		logs.events = nil
	})
}

func TestPassthroughPeerCloseDiagnostics(t *testing.T) {
	const canary = "synthetic-close-7f39"
	for _, tc := range []struct {
		name     string
		code     coderws.StatusCode
		reason   string
		output   bool
		graceful bool
	}{
		{"before_output", coderws.StatusPolicyViolation, canary, false, false},
		{"after_output", coderws.StatusPolicyViolation, canary, true, false},
		{"early_normal", coderws.StatusNormalClosure, canary, true, true},
		{"text_disconnect", coderws.StatusPolicyViolation, "unexpected EOF " + canary, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			logs, restore := captureStructuredLog(t)
			defer restore()
			ctx := context.Background()
			up := newStagedPassthroughConn()
			srv, done := startPassthroughLifecycleServer(t, ctx, newPassthroughLifecycleService(passthroughLifecycleConfig(), up), passthroughLifecycleAccount())
			defer srv.Close()
			client := dialPassthroughLifecycleClient(t, srv)
			defer func() { _ = client.CloseNow() }()
			requirePassthroughUpstreamWrite(t, up, time.Second)
			if tc.output {
				up.Send(`{"type":"response.created","response":{"id":"resp_fixture"}}`)
				_, err := readPassthroughLifecycleFrame(t, client, time.Second)
				require.NoError(t, err)
			}
			closeErr := coderws.CloseError{Code: tc.code, Reason: tc.reason}
			up.Fail(closeErr)
			_, err := readPassthroughLifecycleFrame(t, client, 3*time.Second)
			require.Equal(t, coderws.StatusInternalError, coderws.CloseStatus(err))
			select {
			case err = <-done:
			case <-time.After(3 * time.Second):
				t.Fatal("relay did not finish")
			}
			require.Error(t, err)
			require.Equal(t, !tc.output, isOpenAIWSIngressTurnRetryable(err))
			if tc.graceful {
				require.Contains(t, err.Error(), "closed before terminal event")
			} else {
				var original coderws.CloseError
				require.ErrorAs(t, err, &original)
				require.Equal(t, closeErr, original)
				require.ErrorIs(t, err, closeErr)
			}
			logger.L().Warn("passthrough.ingress_failed", zap.Error(err))
			logs.mu.Lock()
			events := append([]*logger.LogEvent(nil), logs.events...)
			logs.mu.Unlock()
			var messages []string
			sink := NewOpsSystemLogSink(&opsRepoMock{BatchInsertSystemLogsFn: func(_ context.Context, rows []*OpsInsertSystemLogInput) (int64, error) {
				for _, row := range rows {
					messages = append(messages, row.Message+" "+row.ExtraJSON)
				}
				return int64(len(rows)), nil
			}})
			defer sink.Stop()
			n, flushErr := sink.flushBatch(ctx, events)
			require.NoError(t, flushErr)
			require.Equal(t, len(events), n)
			batch := strings.Join(messages, "\n")
			require.Contains(t, batch, "stage=read_upstream_fail")
			require.Contains(t, batch, "relay_failed")
			require.Contains(t, batch, "passthrough.ingress_failed")
			require.Contains(t, err.Error(), tc.code.String())
			require.NotContains(t, batch, canary)
			require.NotContains(t, err.Error(), canary)
			require.NotContains(t, fmt.Sprintf("%#v", errors.Unwrap(err)), canary)
		})
	}
}

func TestGrokRealtimeUpstreamCloseAtChannel(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	up := newStagedPassthroughConn()
	type outcome struct {
		audio bool
		err   error
	}
	done := make(chan outcome, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := coderws.Accept(w, r, nil)
		if err != nil {
			done <- outcome{err: err}
			return
		}
		defer func() { _ = conn.CloseNow() }()
		audio, err := (&OpenAIGatewayService{}).ProxyGrokRealtimeConn(ctx, nil, conn, &GrokRealtimeUpstream{conn: up})
		done <- outcome{audio, err}
	}))
	defer srv.Close()
	client, _, err := coderws.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	require.NoError(t, err)
	defer func() { _ = client.CloseNow() }()
	closeErr := coderws.CloseError{Code: coderws.StatusGoingAway, Reason: "fixture-audio-close-375186"}
	up.Send(`{"type":"response.audio.delta","delta":"test"}`)
	_, _, err = client.Read(ctx)
	require.NoError(t, err)
	up.Fail(closeErr)
	select {
	case got := <-done:
		require.True(t, got.audio)
		require.ErrorIs(t, got.err, closeErr)
		require.Equal(t, closeErr.Code, coderws.CloseStatus(got.err))
		require.NotContains(t, got.err.Error(), closeErr.Reason)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
}

func TestInferenceEventTypeForLog(t *testing.T) {
	const unknown = "response.synthetic-frame-name-69312.delta"
	require.Equal(t, "unknown_event(len=41)", inferenceEventTypeForLog(unknown))
	for _, name := range []string{"response.created", "response.output_text.delta", "response.done", "message_stop"} {
		require.Equal(t, name, inferenceEventTypeForLog(name))
	}
}
