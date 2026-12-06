//go:build unit

package service

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedNativeSignatureRejectionRecovery(t *testing.T) {
	const raw = `{"contents":[{"role":"model","parts":[{"functionCall":{"name":"f","args":{"serial":9007199254740993,"thoughtSignature":"business"}},"thoughtSignature":"original"}SECOND]},{"role":"user","parts":[{"functionResponse":{"name":"f","response":{"result":"already executed"}}}]}]}`
	for _, tc := range []struct {
		name, refusal, second string
		repair                bool
		sends                 int
	}{
		{"rejected original", `{"error":{"message":"Corrupted thought signature."}}`, "", false, 2},
		{"empty string", `{"error":{"message":"Invalid thought signature"}}`, `""`, true, 2},
		{"blank string", `{"error":{"message":"Invalid thought signature"}}`, `"   "`, true, 2},
		{"null", `{"error":{"message":"Invalid thought signature"}}`, `null`, true, 2},
		{"number", `{"error":{"message":"Invalid thought signature"}}`, `42`, true, 2},
		{"other parameter", `{"error":{"message":"unknown parameter topP"}}`, `null`, false, 1},
		{"authentication signature", `{"error":{"message":"invalid authentication signature"}}`, `null`, false, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			second := ""
			if tc.second != "" {
				second = `,{"functionCall":{"name":"parallel"},"thoughtSignature":` + tc.second + `}`
			}
			body := []byte(strings.Replace(raw, "SECOND", second, 1))
			original := bytes.Clone(body)
			upstream := &queuedHTTPUpstreamStub{}
			upstream.onCall = func(_ *http.Request, u *queuedHTTPUpstreamStub) {
				status, reply := http.StatusBadRequest, tc.refusal
				if strings.Contains(string(u.requestBodies[u.callCount-1]), geminiDummyThoughtSignature) {
					status, reply = http.StatusOK, `{"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}]}`
				}
				u.responses = append(u.responses, &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(reply))})
			}
			svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
			c, rec := newAntigravityCompatContext(http.MethodPost, "/v1beta/models/gemini-3.1-pro:generateContent", body)
			_, err := svc.ForwardNative(context.Background(), c, &Account{ID: 1, Platform: PlatformGemini, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "fixture"}}, "gemini-3.1-pro", "generateContent", false, body)
			require.Len(t, upstream.requestBodies, tc.sends)
			if tc.repair {
				require.NoError(t, err)
				require.Equal(t, 200, rec.Code)
				require.Equal(t, geminiDummyThoughtSignature, gjson.GetBytes(upstream.requestBodies[1], "contents.0.parts.1.thoughtSignature").String())
			} else {
				require.Error(t, err)
				require.Equal(t, 400, rec.Code)
				require.Equal(t, tc.refusal, rec.Body.String())
				if tc.sends == 2 {
					require.Equal(t, upstream.requestBodies[0], upstream.requestBodies[1])
				}
			}
			require.Equal(t, "original", gjson.GetBytes(upstream.requestBodies[0], "contents.0.parts.0.thoughtSignature").String())
			require.Equal(t, original, body)
			for _, sent := range upstream.requestBodies {
				require.Equal(t, "original", gjson.GetBytes(sent, "contents.0.parts.0.thoughtSignature").String())
				require.Equal(t, "9007199254740993", gjson.GetBytes(sent, "contents.0.parts.0.functionCall.args.serial").Raw)
				require.Equal(t, "business", gjson.GetBytes(sent, "contents.0.parts.0.functionCall.args.thoughtSignature").String())
			}
		})
	}
}

func TestUnifiedNativeSignatureRepairIsIdempotent(t *testing.T) {
	body := []byte(`{"contents":[{"parts":[{"thoughtSignature":null,"text":""}]}]}`)
	rejection := []byte(`{"error":{"message":"Corrupted thought signature."}}`)
	got, baseline, changed := rejectedGeminiNativeSignatureRepair(body, body, rejection)
	require.True(t, changed)
	next, _, changed := rejectedGeminiNativeSignatureRepair(got, baseline, rejection)
	require.False(t, changed)
	require.Equal(t, got, next)
}

func TestGeminiNativeSignatureDiagnosisPreservesMetricCapacity(t *testing.T) {
	// Other tests leave rows in the process-wide metric store, including rows
	// whose timestamps are later than synctest's clock.
	const childEnv = "XY2API_GEMINI_METRIC_CAPACITY_CHILD"
	if os.Getenv(childEnv) != "1" {
		executable, err := os.Executable()
		require.NoError(t, err)
		cmd := exec.CommandContext(t.Context(), executable,
			"-test.run=^TestGeminiNativeSignatureDiagnosisPreservesMetricCapacity$", "-test.timeout=30s")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		output, err := cmd.CombinedOutput()
		require.NoError(t, err, "%s", output)
		return
	}

	synctest.Test(t, func(t *testing.T) {
		for id := int64(1); id <= 4095; id++ {
			resilience.Count(resilience.MetricBudgetExhausted, 18, id, "attempts")
		}
		before := resilience.Snapshot(time.Second)
		require.Equal(t, 4095, len(before))

		const inbound = `{"contents":[{"role":"user","parts":[{"text":"fixture"}]}]}`
		const rejection = `{"error":{"code":400,"message":"Unsupported parameter: thoughtSignature"}}`
		upstream := &queuedHTTPUpstreamStub{responses: []*http.Response{{
			StatusCode: http.StatusBadRequest, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(rejection)),
		}}}
		svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
		account := &Account{ID: 1, Type: AccountTypeAPIKey, Platform: PlatformGemini, Credentials: map[string]any{"api_key": "fixture"}}
		c, rec := newAntigravityCompatContext(http.MethodPost, "/fixture", []byte(inbound))
		_, err := svc.ForwardNative(context.Background(), c, account, "gemini-3.1-pro-preview", "generateContent", false, []byte(inbound))
		require.Error(t, err)
		require.Equal(t, http.StatusBadRequest, rec.Code)
		require.Equal(t, rejection, rec.Body.String())
		require.Len(t, upstream.requestBodies, 1)
		require.Equal(t, before, resilience.Snapshot(time.Second))

		resilience.Count(resilience.MetricFastFail, 37, 0, "429")
		resilience.Count(resilience.MetricFastFail, 38, 0, "429")
		resilience.Count(resilience.MetricFastFail, 37, 0, "429")
		want := append(before,
			resilience.MetricRow{MetricKey: resilience.MetricKey{Name: resilience.MetricFastFail, GroupID: 37, Label: "429"}, Count: 2},
			resilience.MetricRow{MetricKey: resilience.MetricKey{Name: resilience.MetricFastFail, Label: "overflow"}, Count: 1},
		)
		require.ElementsMatch(t, want, resilience.Snapshot(time.Second))
	})
}

func TestAntigravityGeminiSignatureRetryAfterSwitchPreprocessing(t *testing.T) {
	const model = "gemini-3.1-pro-preview"
	const refusal = `{"error":{"code":400,"message":"Invalid thought signature"}}`
	const success = `{"response":{"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}]}}`
	for _, tc := range []struct {
		name, systemInstruction string
		sends                   int
		wantStatus              int
	}{
		{"inject identity and collapse duplicate", "", 2, http.StatusOK},
		{"preexisting identity retains duplicate", `,"systemInstruction":{"parts":[{"text":"You are Antigravity"}]}`, 1, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const signaturePath = "request.contents.1.parts.1.thoughtSignature"
			const contents = `"contents":[{"role":"user","parts":[{"text":"fixture"}]},{"role":"model","parts":[{"functionCall":{"name":"first"}},{"functionCall":{"name":"second"},"thoughtSignature":"first","thoughtSignature":"last"}]}]`
			body, baseline := GeminiPartSignaturesOnAccountSwitch([]byte("{" + contents + tc.systemInstruction + "}"))
			require.NotEmpty(t, baseline)
			ctx := WithGeminiSignatureSwitchRepair(context.Background(), baseline)
			upstream := &queuedHTTPUpstreamStub{responses: []*http.Response{
				{StatusCode: http.StatusBadRequest, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(refusal))},
				{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(strings.NewReader("data: " + success + "\n\n"))},
			}}
			cfg := &config.Config{Gateway: config.GatewayConfig{MaxLineSize: defaultMaxLineSize}}
			svc := &AntigravityGatewayService{
				settingService: NewSettingService(&antigravitySettingRepoStub{}, cfg),
				tokenProvider:  &AntigravityTokenProvider{},
				httpUpstream:   upstream,
			}
			account := &Account{
				ID: 1, Type: AccountTypeOAuth, Platform: PlatformAntigravity, Concurrency: 1,
				Credentials: map[string]any{"access_token": "fixture", "project_id": "fixture-project"},
			}
			c, rec := newAntigravityCompatContext(http.MethodPost, "/fixture", body)
			_, err := svc.ForwardGemini(ctx, c, account, model, "generateContent", false, body, false)
			require.Equal(t, tc.wantStatus, rec.Code, rec.Body.String())
			require.Equal(t, tc.wantStatus != http.StatusOK, err != nil)
			require.Len(t, upstream.requestBodies, tc.sends)
			if tc.sends == 2 {
				for _, wire := range upstream.requestBodies {
					require.Equal(t, "last", gjson.GetBytes(wire, signaturePath).Str)
				}
			} else {
				require.Equal(t, "first", gjson.GetBytes(upstream.requestBodies[0], signaturePath).Str)
			}
		})
	}
}

func TestGeminiMessagesSignatureRetryPreservesBaselineStages(t *testing.T) {
	const model = "claude-sonnet-fixture"
	const messages = `"messages":[
		{"role":"user","content":"run"},
		{"role":"assistant","content":[{"type":"tool_use","id":"signed","name":"good","input":{},"signature":"original"},{"type":"tool_use","id":"unsigned","name":"helper","input":{"signature":"business"}}]},
		{"role":"user","content":[{"type":"tool_result","tool_use_id":"signed","content":"first"},{"type":"tool_result","tool_use_id":"unsigned","content":"second"}]}]`
	const success = `{"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}]}`
	for _, tc := range []struct {
		name, failure, thinking   string
		status, wantStatus, sends int
	}{
		{"missing signature", `{"error":{"message":"Function call helper is missing a thought_signature"}}`, "", 400, 200, 3},
		{"business argument", `{"error":{"message":"Unknown name \"signature\" at 'contents[1].parts[1].function_call.args': Cannot find field."}}`, "", 400, 200, 3},
		{"field rejected with a distinct first stage", `{"error":{"message":"Unsupported parameter: thoughtSignature"}}`, `"thinking":{"type":"enabled","budget_tokens":512},`, 400, 200, 3},
		{"authentication diagnostic retains legacy eligibility", `{"error":{"type":"authentication_error","message":"Invalid token signature"}}`, "", 400, 200, 3},
		{"structured detail alone", `{"error":{"message":"Invalid request","details":[{"fieldViolations":[{"field":"contents[1].parts[1].thoughtSignature","description":"unrecognized field"}]}]}}`, "", 400, 400, 1},
		{"rate limited", `{"error":{"message":"rate limited"}}`, "", 429, 200, 2},
		{"service unavailable", `{"error":{"message":"temporarily unavailable"}}`, "", 503, 200, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				body := []byte(`{"model":"` + model + `","max_tokens":1024,` + tc.thinking + messages + `}`)
				original := bytes.Clone(body)
				upstream := &queuedHTTPUpstreamStub{}
				upstream.onCall = func(_ *http.Request, u *queuedHTTPUpstreamStub) {
					wire := u.requestBodies[u.callCount-1]
					structured := gjson.GetBytes(wire, `contents.1.parts.#(functionCall.name=="helper")`).Exists()
					status, reply := http.StatusOK, success
					if (tc.status == 400 && structured) || u.callCount == 1 {
						status, reply = tc.status, tc.failure
					}
					u.responses = append(u.responses, &http.Response{
						StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(reply)),
					})
				}
				svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
				account := &Account{ID: 614, Type: AccountTypeAPIKey, Platform: PlatformGemini, Credentials: map[string]any{
					"api_key": "fixture", "model_mapping": map[string]any{model: "gemini-3.1-pro-preview"},
				}}
				ctx := WithGroupSystemPrompt(context.Background(), GroupSystemPromptConfig{Prompt: "fixture group prompt"}, model)
				c, rec := newAntigravityCompatContext(http.MethodPost, "/v1/messages", body)
				_, err := svc.Forward(ctx, c, account, body)
				require.Equal(t, tc.wantStatus, rec.Code, rec.Body.String())
				require.Equal(t, tc.wantStatus != http.StatusOK, err != nil)
				require.Equal(t, original, body)
				require.Len(t, upstream.requestBodies, tc.sends)
				for i, wire := range upstream.requestBodies {
					require.Contains(t, string(wire), "fixture group prompt")
					if i > 0 {
						wantEqual := tc.status != 400 || (i == 1 && tc.thinking == "")
						require.Equal(t, wantEqual, bytes.Equal(upstream.requestBodies[i-1], wire))
					}
				}
				first := upstream.requestBodies[0]
				require.Equal(t, "original", gjson.GetBytes(first, "contents.1.parts.0.thoughtSignature").Str)
				require.Equal(t, "business", gjson.GetBytes(first, "contents.1.parts.1.functionCall.args.signature").Str)
				if tc.status == 400 && tc.wantStatus == 200 {
					last := upstream.requestBodies[tc.sends-1]
					require.NotContains(t, string(last), "functionCall")
					require.NotContains(t, string(last), "functionResponse")
				}
			})
		})
	}
}

func TestGeminiMessagesSignatureRetryAtLastAttempt(t *testing.T) {
	const model = "gemini-3.1-pro-preview"
	const body = `{"model":"` + model + `","max_tokens":1024,"messages":[{"role":"user","content":"hello"}]}`
	for _, diagnostic := range []string{
		`{"error":{"message":"Invalid thought signature"}}`,
		`{"error":{"code":"model_not_found","message":"Unsupported parameter: thoughtSignature"}}`,
	} {
		t.Run(diagnostic, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				upstream := &queuedHTTPUpstreamStub{}
				upstream.onCall = func(_ *http.Request, u *queuedHTTPUpstreamStub) {
					status, reply := http.StatusInternalServerError, `{"error":{"message":"fixture unavailable"}}`
					if u.callCount == geminiMaxRetries {
						status, reply = http.StatusBadRequest, diagnostic
					}
					u.responses = append(u.responses, &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(reply))})
				}
				cfg := &config.Config{}
				repo := &modelNotFoundAccountRepoStub{}
				svc := &GeminiMessagesCompatService{cfg: cfg, httpUpstream: upstream, rateLimitService: NewRateLimitService(repo, nil, cfg, nil, nil)}
				account := &Account{ID: 614, Type: AccountTypeAPIKey, Platform: PlatformGemini, Credentials: map[string]any{"api_key": "fixture"}}
				c, rec := newAntigravityCompatContext(http.MethodPost, "/v1/messages", []byte(body))
				_, err := svc.Forward(context.Background(), c, account, []byte(body))
				require.Error(t, err)
				require.NotErrorAs(t, err, new(*UpstreamFailoverError))
				require.Len(t, upstream.requestBodies, geminiMaxRetries)
				require.Equal(t, http.StatusBadRequest, rec.Code)
				require.Equal(t, `{"error":{"message":"Invalid request","type":"invalid_request_error"},"type":"error"}`, rec.Body.String())
				require.Empty(t, c.GetString(OpsUpstreamErrorMessageKey))
				require.Empty(t, c.GetString(OpsUpstreamErrorDetailKey))
			})
		})
	}
}
