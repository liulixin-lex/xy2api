//go:build unit

package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	coderws "github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

func TestOpaqueClassifierShadowPreservesJSONFailure(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })

	const errorJSON = `{"id":"resp_fixture","status":"failed","error":{"code":"encrypted_content_decryption_failed","message":"synthetic upstream error"}}`
	body := []byte(`{"model":"gpt-5.5","input":"hello"}`)
	for _, pass := range []bool{false, true} {
		for _, mode := range []resilience.EncryptedClassifierMode{resilience.EncryptedClassifierLegacy, resilience.EncryptedClassifierShadow} {
			settings := resilience.Defaults()
			settings.EncryptedState.Classifier = mode
			resilience.Publish(settings)
			response := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(response)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(string(body)))
			st := resilience.NewRequestState()
			rec := opaquestate.NewRecorder()
			turn, _ := st.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
			ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(c.Request.Context(), st), turn)
			c.Request = c.Request.WithContext(ctx)
			a := newOpenAIRejectedFieldTestAccount()
			a.Extra["openai_passthrough"] = pass
			upstream := &httpUpstreamRecorder{resp: newOpenAIRejectedFieldTestResponse(200, errorJSON)}
			r, err := newOpenAIRejectedFieldTestService(upstream).Forward(ctx, c, a, body)
			require.Nil(t, r)
			require.EqualError(t, err, `upstream response failed: {"reason":"unknown_template","len":24}`)
			require.Equal(t, http.StatusOK, response.Code)
			require.Equal(t, errorJSON, response.Body.String())
			require.Len(t, upstream.requests, 1)
			if mode == resilience.EncryptedClassifierLegacy {
				result := rec.Snapshot()
				require.Empty(t, result.ClassifyDiffs)
				require.Empty(t, result.ClassifyMatches)
				require.Empty(t, result.UnknownRejections)
				continue
			}
			require.Eventually(t, func() bool { return !rec.ClassifierObservationsPending() }, time.Second, time.Millisecond)
			result := rec.Snapshot()
			require.Len(t, result.ClassifyDiffs, 1)
			d := result.ClassifyDiffs[0]
			require.Equal(t, opaquestate.CarrierJSONFailed, d.Carrier)
			require.Equal(t, opaquestate.KindCiphertextUnverifiable, d.Kind)
			require.False(t, d.LegacyTakeover)
			require.True(t, d.Takeover)
			require.Empty(t, result.Rejections)
			require.Empty(t, result.Actions)
		}
	}
}

func TestOpaqueClassifierShadowPreservesSSEFailover(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	var baselineStatus int
	var baselinePayload []byte
	for _, mode := range []resilience.EncryptedClassifierMode{resilience.EncryptedClassifierLegacy, resilience.EncryptedClassifierShadow} {
		settings := resilience.Defaults()
		settings.EncryptedState.Classifier = mode
		resilience.Publish(settings)

		c, downstream := newNonStreamingFailoverContext(t)
		st := resilience.NewRequestState()
		rec := opaquestate.NewRecorder()
		turn, _ := st.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
		c.Request = c.Request.WithContext(resilience.WithOpaqueTurn(resilience.WithRequestState(c.Request.Context(), st), turn))

		body := sseTerminalBody("response.failed", `{"type":"response.failed","response":{"id":"resp_fixture","status":"failed","error":{"code":"encrypted_content_decryption_failed","message":"synthetic upstream error"}}}`)
		result, err := newNonStreamingFailoverService().handleSSEToJSON(newNonStreamingSSEResponse(), c, newNonStreamingFailoverAccount(), body, "model", "model")
		var failover *UpstreamFailoverError
		require.ErrorAs(t, err, &failover)
		require.NotNil(t, result)
		require.False(t, c.Writer.Written())
		require.Empty(t, downstream.Body.String())
		if mode == resilience.EncryptedClassifierLegacy {
			baselineStatus, baselinePayload = failover.StatusCode, failover.ResponseBody
			require.True(t, rec.Empty())
		} else {
			require.Equal(t, baselineStatus, failover.StatusCode)
			require.Equal(t, baselinePayload, failover.ResponseBody)
			require.Eventually(t, func() bool { return !rec.ClassifierObservationsPending() }, time.Second, time.Millisecond)
			snapshot := rec.Snapshot()
			require.Len(t, snapshot.ClassifyDiffs, 1)
			require.Equal(t, opaquestate.CarrierSSEFailed, snapshot.ClassifyDiffs[0].Carrier)
			require.True(t, snapshot.ClassifyDiffs[0].Takeover)
			require.Empty(t, snapshot.Actions)
		}
	}
}

func TestOpaqueClassifierResponsesPairsBareErrorWithTerminal(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	for _, path := range []string{"native", "passthrough"} {
		for _, paired := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/paired=%t", path, paired), func(t *testing.T) {
				var legacyOutput string
				for _, mode := range []resilience.EncryptedClassifierMode{resilience.EncryptedClassifierLegacy, resilience.EncryptedClassifierShadow} {
					c, writer := newOpenAIUpstreamErrorTestContext(t)
					rec, _ := newOpaqueTestTurn(c, mode)
					InstallDeliveryTracking(c, time.Now())
					account := streamModelAccount(254, path == "passthrough", "https://relay.example/v1")
					account.Type = AccountTypeOAuth
					account.Credentials["access_token"] = "test-token"
					bare := bareErrorPayload("object", `"code":"server_error","message":"synthetic unavailable"`)
					frames := "data: " + `{"type":"response.created","response":{"id":"resp_fixture","created_at":123}}` + "\n\n" +
						"data: " + `{"type":"response.output_text.delta","delta":"partial"}` + "\n\n" + bareErrorFrame(bare)
					if paired {
						frames += "data: " + `{"type":"response.failed","response":{"id":"resp_fixture","error":{"code":"server_error","message":"synthetic unavailable"}}}` + "\n\n"
					}
					up := &httpUpstreamRecorder{resp: bareErrorResponse(frames)}
					err := forwardBareErrorPath(compatStreamService(up, 0, 0, 0), c, account, path, true, &strings.Builder{})
					require.Error(t, err)
					require.Len(t, up.bodies, 1)
					require.Equal(t, 1, strings.Count(writer.Body.String(), `"type":"response.failed"`))
					snapshot := completedOpaqueSnapshot(t, rec)
					comparisons := append(snapshot.ClassifyMatches, snapshot.ClassifyDiffs...)
					if mode == resilience.EncryptedClassifierLegacy {
						legacyOutput = writer.Body.String()
						require.Empty(t, comparisons)
						continue
					}
					require.Equal(t, legacyOutput, writer.Body.String())
					require.Len(t, comparisons, 1)
					want := opaquestate.CarrierSSEError
					if paired {
						want = opaquestate.CarrierSSEFailed
					}
					require.Equal(t, want, comparisons[0].Carrier)
					require.Zero(t, comparisons[0].Seq)
				}
			})
		}
	}
}

func TestOpaqueClassifierCountTokensPassthroughWithoutSequence(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages/count_tokens", nil)
	rec, ctx := newOpaqueTestTurn(c, resilience.EncryptedClassifierShadow)
	ctx = WithGroupSystemPrompt(ctx, GroupSystemPromptConfig{Prompt: strings.Repeat("g", resilience.MaxOpaqueShadowDispatchBytes), Scope: "all"}, "claude-sonnet-4-6")
	up := &httpUpstreamRecorder{resp: newOpenAIRejectedFieldTestResponse(400,
		`{"error":{"code":"thinking_signature_invalid","param":"messages.0.content.0.signature"}}`)}
	svc := &GatewayService{cfg: &config.Config{}, httpUpstream: up, rateLimitService: &RateLimitService{}}
	account := &Account{ID: 17, Platform: PlatformAnthropic, Type: AccountTypeAPIKey,
		Credentials: map[string]any{"api_key": "fixture"}, Extra: map[string]any{"anthropic_passthrough": true}}
	payload := []byte(`{"model":"claude-sonnet-4-6","messages":[{"role":"assistant","content":[{"type":"thinking","thinking":"demo","signature":"fixture"}]}]}`)
	err := svc.ForwardCountTokens(ctx, c, account, &ParsedRequest{Body: NewRequestBodyRef(payload), Model: "claude-sonnet-4-6"})
	require.Error(t, err)
	require.Len(t, up.bodies, 1)
	require.Greater(t, len(up.bodies[0]), resilience.MaxOpaqueShadowDispatchBytes)
	snapshot := completedOpaqueSnapshot(t, rec)
	require.Empty(t, snapshot.Dispatch)
	require.Len(t, snapshot.ClassifyDiffs, 1)
	require.Zero(t, snapshot.ClassifyDiffs[0].Seq)
	require.Equal(t, opaquestate.KindSignatureInvalid, snapshot.ClassifyDiffs[0].Kind)
	require.Equal(t, opaquestate.FormMultiUnlocated, snapshot.ClassifyDiffs[0].Form)
}

func TestOpaqueClassifierClaudeSSEPlainError(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	const rejection = "Invalid signature in thinking block"
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
	rec, ctx := newOpaqueTestTurn(c, resilience.EncryptedClassifierShadow)
	resp := &http.Response{StatusCode: http.StatusOK, Header: make(http.Header),
		Body: io.NopCloser(strings.NewReader("event: error\ndata: " + rejection + "\n\n"))}
	_, err := newMinimalGatewayService().handleStreamingResponse(ctx, resp, c, &Account{ID: 1, Platform: PlatformAnthropic},
		time.Now(), "model", "model", false)
	var sseErr *sseStreamErrorEventError
	require.ErrorAs(t, err, &sseErr)
	require.Equal(t, rejection, sseErr.RawData)
	snapshot := completedOpaqueSnapshot(t, rec)
	require.Len(t, snapshot.ClassifyDiffs, 1)
	require.Equal(t, opaquestate.KindSignatureInvalid, snapshot.ClassifyDiffs[0].Kind)
	require.Equal(t, opaquestate.CarrierSSEError, snapshot.ClassifyDiffs[0].Carrier)
}

type opaqueGeminiTestUpstream struct {
	httpUpstreamRecorder
	onFirst func(*http.Request)
}

func (u *opaqueGeminiTestUpstream) Do(req *http.Request, proxyURL string, accountID int64, concurrency int) (*http.Response, error) {
	resp, err := u.httpUpstreamRecorder.Do(req, proxyURL, accountID, concurrency)
	if len(u.requests) == 1 && u.onFirst != nil {
		u.onFirst(req)
	}
	return resp, err
}

func newOpaqueTestTurn(c *gin.Context, mode resilience.EncryptedClassifierMode) (*opaquestate.Recorder, context.Context) {
	settings := resilience.Defaults()
	settings.EncryptedState.Classifier = mode
	resilience.Publish(settings)
	st := resilience.NewRequestState()
	rec := opaquestate.NewRecorder()
	d, _ := opaquestate.NewDigester([]byte("synthetic-key"))
	turn, _ := st.BeginOpaqueTurn(rec, d.ForTenant(1))
	ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(c.Request.Context(), st), turn)
	c.Request = c.Request.WithContext(ctx)
	return rec, ctx
}

func completedOpaqueSnapshot(t *testing.T, rec *opaquestate.Recorder) opaquestate.Snapshot {
	t.Helper()
	require.Eventually(t, func() bool { return !rec.ClassifierObservationsPending() }, time.Second, time.Millisecond)
	return rec.Snapshot()
}

func TestOpaqueClassifierGeminiGetBodyFaultDoesNotChangeRetry(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	const request = `{"contents":[{"role":"model","parts":[{"functionCall":{"name":"fixture"},"thoughtSignature":"original"}]}]}`
	const rejection = `{"error":{"status":"INVALID_ARGUMENT","message":"Corrupted thought signature."}}`
	const success = `{"candidates":[{"content":{"parts":[{"text":"accepted"}]}}]}`
	type wireResult struct {
		status   int
		header   http.Header
		response string
		bodies   [][]byte
	}
	for _, fault := range []string{"slow", "panic"} {
		t.Run(fault, func(t *testing.T) {
			var baseline wireResult
			for _, mode := range []resilience.EncryptedClassifierMode{resilience.EncryptedClassifierLegacy, resilience.EncryptedClassifierShadow} {
				c, downstream := newGeminiNativeTestContext(t)
				parent, cancel := context.WithCancel(c.Request.Context())
				defer cancel()
				c.Request = c.Request.WithContext(parent)
				rec, ctx := newOpaqueTestTurn(c, mode)
				var getBodyCalls int
				var timer *time.Timer
				upstream := &opaqueGeminiTestUpstream{
					httpUpstreamRecorder: httpUpstreamRecorder{responses: []*http.Response{
						newOpenAIRejectedFieldTestResponse(400, rejection),
						newOpenAIRejectedFieldTestResponse(200, success),
					}},
					onFirst: func(req *http.Request) {
						timer = time.AfterFunc(80*time.Millisecond, cancel)
						req.GetBody = func() (io.ReadCloser, error) {
							getBodyCalls++
							if fault == "panic" {
								panic("synthetic GetBody failure")
							}
							<-parent.Done()
							return io.NopCloser(bytes.NewReader([]byte(request))), nil
						}
					},
				}
				svc := &GeminiMessagesCompatService{httpUpstream: upstream, cfg: &config.Config{}}
				result, err := svc.ForwardNative(ctx, c, geminiSignalTestAccount(), "gemini-2.5-flash", "generateContent", false, []byte(request))
				require.NotNil(t, timer)
				// Let the identical 80 ms cancellation fire in both modes.
				<-parent.Done()
				timer.Stop()
				require.NoError(t, err)
				require.NotNil(t, result)
				require.Zero(t, getBodyCalls)
				require.Len(t, upstream.bodies, 2)
				require.Contains(t, string(upstream.bodies[0]), "original")
				require.Equal(t, upstream.bodies[0], upstream.bodies[1], "retry preserves a nonempty provider signature")
				require.Equal(t, http.StatusOK, downstream.Code)
				require.Equal(t, success, downstream.Body.String())
				actual := wireResult{downstream.Code, downstream.Header(), downstream.Body.String(), upstream.bodies}
				snapshot := completedOpaqueSnapshot(t, rec)
				if mode == resilience.EncryptedClassifierLegacy {
					baseline = actual
					require.Empty(t, snapshot.ClassifyMatches)
				} else {
					require.Equal(t, baseline, actual)
					require.Len(t, snapshot.ClassifyMatches, 1)
					require.True(t, snapshot.ClassifyMatches[0].LegacyTakeover)
				}
			}
		})
	}
}

func TestOpaqueClassifierGeminiMessagesSamplesRebuiltResponseOnce(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	c, _ := newGeminiNativeTestContext(t)
	rec, ctx := newOpaqueTestTurn(c, resilience.EncryptedClassifierShadow)
	upstream := &httpUpstreamRecorder{resp: newOpenAIRejectedFieldTestResponse(400, `{"error":{"code":"thinking_signature_invalid","message":"unsupported request"}}`)}
	svc := &GeminiMessagesCompatService{httpUpstream: upstream, cfg: &config.Config{}}
	_, err := svc.Forward(ctx, c, geminiSignalTestAccount(), []byte(`{"model":"gemini-2.5-flash","messages":[{"role":"user","content":"hi"}],"max_tokens":32}`))
	require.Error(t, err)
	require.Len(t, upstream.requests, 1)
	snapshot := completedOpaqueSnapshot(t, rec)
	require.Empty(t, snapshot.ClassifyMatches)
	require.Len(t, snapshot.ClassifyDiffs, 1)
	require.Equal(t, opaquestate.KindSignatureInvalid, snapshot.ClassifyDiffs[0].Kind)
}

func TestOpaqueClassifierGeminiHTTP200Error(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	const body = `{"error":{"code":400,"message":"Corrupted thought signature.","status":"INVALID_ARGUMENT"}}`
	for _, mode := range []resilience.EncryptedClassifierMode{resilience.EncryptedClassifierLegacy, resilience.EncryptedClassifierShadow} {
		c, downstream := newGeminiNativeTestContext(t)
		rec, ctx := newOpaqueTestTurn(c, mode)
		svc := newGeminiSignalService("application/json", body)
		result, err := svc.ForwardNative(ctx, c, geminiSignalTestAccount(), "gemini-2.5-flash", "generateContent", false, geminiSignalTestRequest())
		require.NoError(t, err)
		require.NotNil(t, result)
		require.Equal(t, 200, downstream.Code)
		require.Equal(t, body, downstream.Body.String())
		require.Len(t, GetOpsStreamErrors(c), 1)
		snap := completedOpaqueSnapshot(t, rec)
		if mode == resilience.EncryptedClassifierShadow {
			require.Len(t, snap.ClassifyDiffs, 1)
			require.Equal(t, opaquestate.KindSignatureInvalid, snap.ClassifyDiffs[0].Kind)
		} else {
			require.Empty(t, snap.ClassifyDiffs)
		}
	}
}

func TestOpaqueClassifierBridgeWithoutSequence(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	const failure = `{"type":"response.failed","response":{"status":"failed","error":{"code":"invalid_encrypted_content","param":"input[0]"}}}`
	const prefix = `{"type":"response.create","model":"gpt-5","input":[{"type":"reasoning","id":"rs_fixture","encrypted_content":"fixture"}],"instructions":"`
	const suffix = `"}`
	for _, size := range []int{512, resilience.MaxOpaqueShadowDispatchBytes - 900} {
		payload := []byte(prefix + strings.Repeat("x", size-len(prefix)-len(suffix)) + suffix)
		var baselineBody []byte
		var baselineFrames [][]byte
		var baselineError string
		for _, mode := range []resilience.EncryptedClassifierMode{resilience.EncryptedClassifierLegacy, resilience.EncryptedClassifierShadow} {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodGet, "/v1/responses", nil)
			rec, ctx := newOpaqueTestTurn(c, mode)
			ctx = WithGroupSystemPrompt(ctx, GroupSystemPromptConfig{Prompt: strings.Repeat("g", 2048), Scope: "all"}, "gpt-5")
			c.Request = c.Request.WithContext(ctx)
			upstream := &httpUpstreamRecorder{resp: newNonStreamingSSEResponse()}
			upstream.resp.Body = io.NopCloser(strings.NewReader("data: " + failure + "\n\n"))
			svc := &OpenAIGatewayService{httpUpstream: upstream, cfg: &config.Config{}}
			var frames [][]byte
			_, err := svc.proxyOpenAIWSHTTPBridgeTurn(ctx, c, newOpenAIRejectedFieldTestAccount(), "test-key", payload, len(payload), "gpt-5", "", "", "", "", 1,
				func(frame []byte) error {
					frames = append(frames, bytes.Clone(frame))
					return nil
				})
			require.Len(t, upstream.bodies, 1)
			snapshot := completedOpaqueSnapshot(t, rec)
			if mode == resilience.EncryptedClassifierLegacy {
				baselineBody, baselineFrames, baselineError = upstream.bodies[0], frames, fmt.Sprint(err)
				require.Empty(t, snapshot.ClassifyDiffs)
			} else {
				require.Equal(t, baselineBody, upstream.bodies[0])
				require.Equal(t, baselineFrames, frames)
				require.Equal(t, baselineError, fmt.Sprint(err))
				require.Len(t, snapshot.ClassifyMatches, 1)
				if size > 512 {
					require.Less(t, len(payload), resilience.MaxOpaqueShadowDispatchBytes)
					require.Greater(t, len(upstream.bodies[0]), resilience.MaxOpaqueShadowDispatchBytes)
				}
				require.Equal(t, opaquestate.FormMultiUnlocated, snapshot.ClassifyMatches[0].Form)
				require.Zero(t, snapshot.ClassifyMatches[0].Seq)
				require.Empty(t, snapshot.Dispatch)
			}
		}
	}
}

func TestOpaqueClassifierBridgeRetryAdvice(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	for _, tc := range []struct {
		name, body, retryHeader string
		status, seconds         int
		retry                   opaquestate.ClientRetry
	}{
		{
			name: "retry after", body: `{"error":{"code":"encrypted_agent_recovery_owner_rate_limited"}}`,
			status: 429, retryHeader: "7", retry: opaquestate.RetryAfter, seconds: 7,
		},
		{
			name: "client replay", body: "data: " + `{"type":"response.failed","response":{"status":"failed","error":{"code":"previous_response_not_found"}}}` + "\n\n",
			status: 200, retry: opaquestate.RetryClientReplay,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodGet, "/v1/responses", nil)
			rec, ctx := newOpaqueTestTurn(c, resilience.EncryptedClassifierShadow)
			resp := newOpenAIRejectedFieldTestResponse(tc.status, tc.body)
			if tc.retryHeader != "" {
				resp.Header.Set("Retry-After", tc.retryHeader)
			}
			upstream := &httpUpstreamRecorder{resp: resp}
			svc := &OpenAIGatewayService{httpUpstream: upstream, cfg: &config.Config{}}
			payload := []byte(`{"type":"response.create","model":"gpt-5","input":"hello"}`)
			_, _ = svc.proxyOpenAIWSHTTPBridgeTurn(ctx, c, newOpenAIRejectedFieldTestAccount(), "test-key", payload, len(payload),
				"gpt-5", "", "", "", "", 1, func([]byte) error { return nil })
			snapshot := completedOpaqueSnapshot(t, rec)
			require.Len(t, snapshot.ClassifyDiffs, 1)
			require.Equal(t, tc.retry, snapshot.ClassifyDiffs[0].ClientRetry)
			require.Equal(t, tc.seconds, snapshot.ClassifyDiffs[0].RetryAfterSeconds)
		})
	}
}

func TestOpaqueClassifierClaudeCountTokensRecordsEachRejection(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	const request = `{"model":"claude-sonnet-4-6","messages":[{"role":"assistant","content":[{"type":"thinking","thinking":"fixture","signature":"fixture"},{"type":"text","text":"hello"}]}]}`
	const rejection = `{"error":{"message":"Invalid signature in thinking block"}}`
	var baselineBodies [][]byte
	var baselineResponse, baselineError string
	for _, mode := range []resilience.EncryptedClassifierMode{resilience.EncryptedClassifierLegacy, resilience.EncryptedClassifierShadow} {
		response := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(response)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages/count_tokens", nil)
		c.Request.Header.Set("User-Agent", "unit-test-agent/1.0")
		rec, ctx := newOpaqueTestTurn(c, mode)
		account := &Account{ID: 123, Platform: PlatformAnthropic, Type: AccountTypeSetupToken,
			Credentials: map[string]any{"access_token": "test-token"}, Concurrency: 1}
		upstream := &httpUpstreamRecorder{responses: []*http.Response{
			newOpenAIRejectedFieldTestResponse(400, rejection), newOpenAIRejectedFieldTestResponse(400, rejection),
		}}
		svc := &GatewayService{cfg: &config.Config{}, httpUpstream: upstream, rateLimitService: &RateLimitService{},
			settingService: &SettingService{settingRepo: newMockSettingRepo()}}
		err := svc.ForwardCountTokens(ctx, c, account, &ParsedRequest{Model: "claude-sonnet-4-6", Body: NewRequestBodyRef([]byte(request))})
		require.Error(t, err)
		require.Equal(t, 400, response.Code)
		require.Len(t, upstream.bodies, 2)
		require.NotEqual(t, upstream.bodies[0], upstream.bodies[1])
		snap := completedOpaqueSnapshot(t, rec)
		if mode == resilience.EncryptedClassifierLegacy {
			baselineBodies, baselineResponse, baselineError = upstream.bodies, response.Body.String(), err.Error()
			require.Empty(t, snap.ClassifyDiffs)
			require.Empty(t, snap.ClassifyMatches)
		} else {
			require.Equal(t, baselineBodies, upstream.bodies)
			require.Equal(t, baselineResponse, response.Body.String())
			require.Equal(t, baselineError, err.Error())
			require.Len(t, snap.ClassifyDiffs, 1)
			require.Len(t, snap.ClassifyMatches, 1)
			require.Zero(t, snap.ClassifyMatches[0].Seq)
			require.Zero(t, snap.ClassifyDiffs[0].Seq)
			require.Empty(t, snap.Dispatch)
			require.Zero(t, snap.Dropped)
		}
	}
}

func TestOpaqueClassifierGeminiMessagesSSEPlatform(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	const rejection = "data: " + `{"error":{"status":"INVALID_ARGUMENT","message":"Corrupted thought signature."}}` + "\n\n"
	request := []byte(`{"model":"gemini-2.5-flash","stream":true,"messages":[{"role":"user","content":"hi"}],"max_tokens":32}`)
	messageID := regexp.MustCompile(`"id":"msg_[[:alnum:]]+"`)
	var baseline string
	for _, mode := range []resilience.EncryptedClassifierMode{resilience.EncryptedClassifierLegacy, resilience.EncryptedClassifierShadow} {
		c, response := newGeminiNativeTestContext(t)
		rec, ctx := newOpaqueTestTurn(c, mode)
		svc := newGeminiSignalService("text/event-stream", rejection)
		_, err := svc.Forward(ctx, c, geminiSignalTestAccount(), request)
		out := fmt.Sprintf("%d %s %v", response.Code, messageID.ReplaceAllString(response.Body.String(), `"id":"fixture"`), err)
		snap := completedOpaqueSnapshot(t, rec)
		if mode == resilience.EncryptedClassifierLegacy {
			baseline = out
			require.Empty(t, snap.ClassifyDiffs)
		} else {
			require.Equal(t, baseline, out)
			require.Len(t, snap.ClassifyDiffs, 1)
			require.Equal(t, opaquestate.PlatformGemini, snap.ClassifyDiffs[0].Platform)
			require.Equal(t, opaquestate.CarrierSSEError, snap.ClassifyDiffs[0].Carrier)
		}
	}
}

func TestOpaqueClassifierLegacyClaudeSSEAllocations(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
	_, ctx := newOpaqueTestTurn(c, resilience.EncryptedClassifierLegacy)
	line := `{"type":"error","error":{"message":"` + strings.Repeat("a", 1<<20) + `"}}`
	account := &Account{Platform: PlatformAnthropic}
	// The SSE path already owns these bytes after decoding the event.
	data := []byte(line)
	var event map[string]any
	require.NoError(t, json.Unmarshal(data, &event))
	require.Equal(t, "error", event["type"])
	baseline := testing.AllocsPerRun(100, func() {})
	require.Equal(t, baseline, testing.AllocsPerRun(100, func() {
		observeOpaqueRejection(resilience.OpaqueClassifierTurnFrom(ctx), account, opaquestate.DispatchRootRequest, opaquestate.CarrierSSEError, opaquestate.StreamError, 0, 0, false, PreOutputProtocolAnthropic, nil, nil, data, claudeSignatureLegacyVersion, false)
	}))
}

func TestOpaqueClassifierLegacyWSTurnSelectionAllocations(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/v1/responses", nil)
	_, connectionCtx := newOpaqueTestTurn(c, resilience.EncryptedClassifierLegacy)
	state := resilience.StateFrom(connectionCtx)
	// The connection still carries turn one while the state has begun turn two.
	second, _ := state.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	require.NotSame(t, second, resilience.OpaqueTurnFrom(connectionCtx))
	var got *resilience.OpaqueTurn
	baseline := testing.AllocsPerRun(1000, func() { got = nil })
	actual := testing.AllocsPerRun(1000, func() { got = opaqueClassifierTurnForWS(connectionCtx, state) })
	require.Nil(t, got)
	require.Equal(t, baseline, actual)
}

func TestOpaqueClassifierPooledWSTurnAndWireFrame(t *testing.T) {
	old := resilience.Current()
	t.Cleanup(func() { resilience.Publish(*old) })
	cfg := &config.Config{}
	wsCfg := &cfg.Gateway.OpenAIWS
	wsCfg.Enabled, wsCfg.APIKeyEnabled, wsCfg.ResponsesWebsocketsV2 = true, true, true
	wsCfg.MaxConnsPerAccount, wsCfg.MaxIdlePerAccount, wsCfg.QueueLimitPerConn = 1, 1, 8
	wsCfg.DialTimeoutSeconds, wsCfg.ReadTimeoutSeconds, wsCfg.WriteTimeoutSeconds = 3, 3, 3
	capture := &openAIWSCaptureConn{events: [][]byte{
		[]byte(`{"type":"response.completed","response":{"id":"resp_first","model":"gpt-5.1","usage":{"input_tokens":1,"output_tokens":1}}}`),
		[]byte(`{"type":"response.failed","response":{"id":"resp_second","status":"failed","error":{"code":"invalid_encrypted_content","item_id":"rs_original"}}}`),
	}}
	dialer := &openAIWSCaptureDialer{conn: capture}
	pool := newOpenAIWSConnPool(cfg)
	t.Cleanup(pool.Close)
	pool.setClientDialerForTest(dialer)
	svc := &OpenAIGatewayService{cfg: cfg, cache: &stubGatewayCache{}, toolCorrector: NewCodexToolCorrector(),
		openaiWSResolver: NewOpenAIWSProtocolResolver(cfg), openaiWSPool: pool}
	account := newOpenAIRejectedFieldTestAccount()
	account.Extra["responses_websockets_v2_enabled"] = true

	type observed struct {
		firstExport   []byte
		first, second opaquestate.Snapshot
	}
	observedCh := make(chan observed, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := coderws.Accept(w, r, nil)
		if err != nil {
			return
		}
		ws.SetReadLimit(1 << 20)
		defer func() { _ = ws.CloseNow() }()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = r
		first, ctx := newOpaqueTestTurn(c, resilience.EncryptedClassifierLegacy)
		st := resilience.StateFrom(ctx)
		second := opaquestate.NewRecorder()
		var firstExport []byte
		hooks := &OpenAIWSIngressHooks{
			BeforeTurn: func(i int) error {
				if i == 2 {
					settings := *resilience.Current()
					settings.EncryptedState.Classifier = resilience.EncryptedClassifierShadow
					resilience.Publish(settings)
					current, old := st.BeginOpaqueTurn(second, opaquestate.DigesterFromContext(ctx))
					firstExport, err = old.Export()
					c.Request = c.Request.WithContext(resilience.WithOpaqueTurn(ctx, current))
				}
				return err
			},
			AfterTurn: func(i int, result *OpenAIForwardResult, err error) {
				if i == 1 && err == nil && result != nil {
					first.RecordFinal(opaquestate.Final{Outcome: opaquestate.FinalCompleted})
				}
			},
		}
		_, initial, err := ws.Read(ctx)
		if err == nil {
			_ = svc.ProxyResponsesWebSocketFromClient(ctx, c, ws, account, "test-key", initial, hooks)
		}
		deadline := time.Now().Add(time.Second)
		for second.ClassifierObservationsPending() && time.Now().Before(deadline) {
			time.Sleep(time.Millisecond)
		}
		observedCh <- observed{firstExport, first.Snapshot(), second.Snapshot()}
	}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	client, _, err := coderws.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), nil)
	require.NoError(t, err)
	defer func() { _ = client.CloseNow() }()
	require.NoError(t, client.Write(ctx, coderws.MessageText, []byte(`{"type":"response.create","model":"gpt-5.1","input":[]}`)))
	_, firstFrame, err := client.Read(ctx)
	require.NoError(t, err)
	require.Contains(t, string(firstFrame), "response.completed")
	padded := `{"type":"response.create","model":"gpt-5.1","input":[` + strings.Repeat(" ", resilience.MaxOpaqueShadowDispatchBytes) +
		`{"type":"reasoning","id":"rs_original","encrypted_content":"fixture"}]}`
	require.NoError(t, client.Write(ctx, coderws.MessageText, []byte(padded)))
	_, secondFrame, err := client.Read(ctx)
	require.NoError(t, err)
	require.Contains(t, string(secondFrame), "response.failed")
	require.NoError(t, client.CloseNow())
	select {
	case got := <-observedCh:
		require.Contains(t, string(got.firstExport), `"record":"complete"`)
		require.Empty(t, got.first.ClassifyMatches)
		require.Empty(t, got.first.ClassifyDiffs)
		comparisons := append(got.second.ClassifyMatches, got.second.ClassifyDiffs...)
		require.Len(t, comparisons, 1)
		require.Equal(t, opaquestate.FormMultiUnlocated, comparisons[0].Form)
		require.Zero(t, comparisons[0].Seq)
		require.Empty(t, got.second.Dispatch)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	capture.mu.Lock()
	defer capture.mu.Unlock()
	require.Len(t, capture.writes, 2)
	require.Contains(t, fmt.Sprint(capture.writes[1]["input"]), "rs_original")
}
