//go:build unit

package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/model"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/testutil/opaquecanary"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
	"github.com/stretchr/testify/require"
)

func TestOpaquePersistenceCanaries(t *testing.T) {
	d, err := opaquestate.NewDigester([]byte("test-only-diagnostic-secret"))
	require.NoError(t, err)
	previous := opaquestate.DefaultDigester()
	opaquestate.SetDefaultDigester(d)
	t.Cleanup(func() { opaquestate.SetDefaultDigester(previous) })

	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		selected, err := selectHTTPRejectedEncryptedItem(sample.Request, sample.Valid)
		require.NoError(t, err)
		require.Equal(t, 0, selected.ItemIndex)
		require.Equal(t, sample.ItemID, selected.ItemID)

		r := opaquestate.NewRecorder()
		tenant := d.ForTenant(1)
		candidate, ok := opaquestate.NewLocationCandidate(opaquestate.PositionInputItem, selected.ItemIndex)
		require.True(t, ok)
		turn, _ := resilience.NewRequestState().BeginOpaqueTurn(r, tenant)
		ctx := resilience.WithOpaqueTurn(context.Background(), turn)
		seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1, Body: sample.Request, Credential: d.Credential(opaquestate.StringPart("fixture"))})
		sent := opaquestate.Dispatched(ctx, seq, sample.Request)
		evidence, ok := opaquestate.VerifyNamedID(sent, opaquestate.FamilyReasoning, opaquestate.NamedItemFromError(sample.Valid), candidate)
		require.True(t, ok)
		digest := evidence.Item()
		r.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(seq), Kind: opaquestate.KindCiphertextUnverifiable, Family: opaquestate.FamilyReasoning, Locator: evidence.Locator()})
		rawRecord, err := turn.Export()
		require.NoError(t, err)
		require.True(t, r.Sealed())
		require.Zero(t, r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1}))
		repeated, err := turn.Export()
		require.NoError(t, err)
		require.Equal(t, rawRecord, repeated)
		sample.Check(t, string(rawRecord))
		item := digest.Hex()
		require.Contains(t, string(rawRecord), item)
		require.Contains(t, string(rawRecord), `"idx":[0]`)

		t.Run("ops_error_logs", func(t *testing.T) {
			var captured *OpsInsertErrorLogInput
			repo := &opsRepoMock{InsertErrorLogFn: func(_ context.Context, entry *OpsInsertErrorLogInput) (int64, error) {
				captured = entry
				return 1, nil
			}}
			svc := NewOpsService(repo, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
			c := &gin.Context{}
			upstream := &OpenAIGatewayService{cfg: &config.Config{Gateway: config.GatewayConfig{LogUpstreamErrorBody: true}}}
			message := upstream.recordOpenAIStreamUpstreamError(c, nil, false, "req_fixture", "stream_error", sample.Body, sample.Text)
			require.Equal(t, sample.Text, message)
			entry := &OpsInsertErrorLogInput{
				ErrorBody: string(sample.Body), ErrorMessage: sample.Text, UpstreamErrors: currentOpsUpstreamEvents(c),
				UpstreamErrorMessage: strPtr(sample.Text), UpstreamErrorDetail: strPtr(string(sample.Body)),
			}
			require.NoError(t, svc.RecordError(context.Background(), entry))
			require.NotNil(t, captured)
			out, err := json.Marshal(captured)
			require.NoError(t, err)
			sample.Check(t, string(out))
			sample.Check(t, *captured.UpstreamErrorsJSON)
			require.Contains(t, *captured.UpstreamErrorsJSON, `"kind":"stream_error"`)
		})

		t.Run("ws_log", func(t *testing.T) {
			code, kind, msg := summarizeOpenAIWSErrorEventFields(sample.Body)
			sample.Check(t, code+" "+kind+" "+msg)
			code, kind, msg = summarizeOpenAIWSErrorEventFieldsFromRaw(opaquestate.TenantDigester{}, sample.Text, sample.Text, sample.Text)
			require.Contains(t, code, `"code":"other"`)
			sample.Check(t, code)
			require.Equal(t, "other", kind)
			sample.Check(t, msg+" "+openAIWSIdentifierForLog(sample.ItemID, nil))
		})

		t.Run("snapshot", func(t *testing.T) {
			f, err := os.Create(filepath.Join(t.TempDir(), "snapshot.log"))
			require.NoError(t, err)
			defer func() { require.NoError(t, f.Close()) }()
			var gateway GatewayService
			gateway.debugGatewayBodyFile.Store(f)
			gateway.debugLogGatewaySnapshot(context.Background(), "UPSTREAM_FORWARD", http.Header{"X-Fixture": {sample.Text}}, sample.Body, map[string]string{sample.ItemID: sample.Text})
			out, err := os.ReadFile(f.Name())
			require.NoError(t, err)
			sample.Check(t, string(out))
			require.Contains(t, string(out), "body_omitted")
		})

		t.Run("upstream_error_body", func(t *testing.T) {
			diagnostic := logredact.OpaqueErrorBody(sample.Body, opaquestate.TenantDigester{})
			sample.Check(t, diagnostic)
			require.True(t, json.Valid([]byte(diagnostic)))
			if strings.HasSuffix(sample.Name, "/oversize") {
				require.Contains(t, diagnostic, `"parse":"oversize"`)
			}
		})

		t.Run("claude_retry_ops_detail", func(t *testing.T) {
			c := &gin.Context{}
			appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
				UpstreamStatusCode: 400, Kind: "signature_retry_thinking", Message: sample.Text, Detail: string(sample.Body),
			})
			entry := &OpsInsertErrorLogInput{UpstreamErrors: currentOpsUpstreamEvents(c)}
			require.NoError(t, SanitizeOpsUpstreamErrorsForQueue(entry))
			sample.Check(t, *entry.UpstreamErrorsJSON)
			require.Contains(t, *entry.UpstreamErrorsJSON, "signature_retry_thinking")
		})
	})
}

func TestOpaquePersistenceCanaries_GrokMessagesPreview(t *testing.T) {
	logs, restore := captureStructuredLog(t)
	defer restore()
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		account := &Account{ID: 811, Platform: PlatformGrok, Type: AccountTypeAPIKey, Credentials: map[string]any{
			"api_key": "test-key", "base_url": "https://relay.example/v1",
		}}
		upstream := &httpUpstreamRecorder{responses: []*http.Response{
			newOpenAIUpstreamErrorResponse(http.StatusBadRequest, string(sample.Body)),
			newOpenAIUpstreamErrorResponse(http.StatusOK, `{"id":"resp_fixture","object":"response","model":"grok-4.5","status":"completed","output":[],"usage":{"input_tokens":2,"output_tokens":1}}`),
		}}
		svc := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: upstream}
		body := []byte(`{"model":"grok-4.5","max_tokens":32,"messages":[{"role":"user","content":"hello"},{"role":"assistant","content":[{"type":"thinking","thinking":"fixture","signature":"grok-local-signature-fixture"},{"type":"text","text":"hi"}]},{"role":"user","content":"continue"}]}`)
		c, _ := newOpenAIUpstreamErrorTestContext(t)
		_, _ = svc.ForwardAsAnthropic(c.Request.Context(), c, account, body, "", "")
		require.Len(t, upstream.requests, 2)
		logs.mu.Lock()
		defer logs.mu.Unlock()
		var preview string
		for _, event := range logs.events {
			if diagnostic, ok := event.Fields["upstream_diagnostic"].(string); ok && strings.Contains(event.Message, "stripping invalid Grok") {
				preview = diagnostic
			}
		}
		require.NotEmpty(t, preview)
		sample.Check(t, preview)
		require.True(t, json.Valid([]byte(preview)))
		logs.events = nil
	})
}

func TestOpaquePersistenceCanaries_RealSystemLogSink(t *testing.T) {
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
		account := &Account{ID: 7, Platform: PlatformAnthropic, Type: AccountTypeAPIKey}
		svc := &GatewayService{cfg: &config.Config{Gateway: config.GatewayConfig{LogUpstreamErrorBody: true}}}
		c, _ := newOpenAIUpstreamErrorTestContext(t)
		headers := http.Header{"X-Request-Id": {"req_vendor_fixture"}}
		_ = svc.anthropicStreamEventError(c.Request.Context(), c, &http.Response{Header: headers}, account,
			"fixture-model", &sseStreamErrorEventError{RawData: string(sample.Body)})
		require.Len(t, sink.queue, 1)
		event := <-sink.queue
		written, err := sink.flushBatch(context.Background(), []*logger.LogEvent{event})
		require.NoError(t, err)
		require.Equal(t, 1, written)
		require.Len(t, persisted, 1)
		require.Equal(t, "error", persisted[0].Level)
		require.Contains(t, persisted[0].Message, "SSE error event in stream")
		require.Contains(t, persisted[0].Message, "req_vendor_fixture")
		sample.Check(t, persisted[0].Message)
		sample.Check(t, persisted[0].ExtraJSON)
		entry := &OpsInsertErrorLogInput{UpstreamErrors: currentOpsUpstreamEvents(c)}
		require.NoError(t, SanitizeOpsUpstreamErrorsForQueue(entry))
		require.Contains(t, *entry.UpstreamErrorsJSON, "req_vendor_fixture")
		sample.Check(t, *entry.UpstreamErrorsJSON)
	})
}

func TestOpaquePersistenceCanaries_ProviderDiagnostics(t *testing.T) {
	logs, restore := captureStructuredLog(t)
	defer restore()
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		c, recorder := newOpenAIUpstreamErrorTestContext(t)
		cfg := &config.Config{Gateway: config.GatewayConfig{LogUpstreamErrorBody: true}}
		repo := &rateLimitAccountRepoStub{}
		limiter := NewRateLimitService(repo, nil, cfg, nil, nil)
		account := &Account{ID: 71, Platform: PlatformAnthropic, Type: AccountTypeAPIKey, Credentials: map[string]any{
			"api_key": "fixture-key", "base_url": "https://relay.example",
			"custom_error_codes_enabled": true, "custom_error_codes": []any{float64(401)},
		}}
		gateway := &GatewayService{cfg: cfg, rateLimitService: limiter}
		resp := newOpenAIUpstreamErrorResponse(http.StatusServiceUnavailable, string(sample.Body))
		_, err := gateway.handleBedrockUpstreamErrors(c.Request.Context(), resp, c, account, "")
		var failover *UpstreamFailoverError
		require.ErrorAs(t, err, &failover)
		checkDiagnosticLog(t, sample, logs, "[Bedrock] Upstream error")

		unsupported, err := json.Marshal(map[string]any{"error": map[string]string{
			"message": "/v1/messages/count_tokens not found: " + sample.Text,
		}})
		require.NoError(t, err)
		gateway.httpUpstream = &httpUpstreamRecorder{responses: []*http.Response{
			newOpenAIUpstreamErrorResponse(http.StatusNotFound, string(unsupported)),
		}}
		err = gateway.forwardCountTokensAnthropicAPIKeyPassthrough(c.Request.Context(), c, account, []byte(`{"messages":[]}`))
		require.NoError(t, err)
		require.Equal(t, http.StatusNotFound, recorder.Code)
		checkDiagnosticLog(t, sample, logs, "Upstream does not support count_tokens")

		for _, tc := range []struct {
			codes []any
			log   string
		}{
			{[]any{float64(503)}, "[Anthropic Passthrough] Upstream error (failover)"},
			{[]any{float64(401)}, "[Anthropic Passthrough] Upstream error (retry exhausted, failover)"},
		} {
			anthropicContext, _ := newOpenAIUpstreamErrorTestContext(t)
			state := resilience.NewRequestState()
			settings := resilience.Defaults()
			settings.Enabled = true
			settings.Budget.Enabled = true
			state.SetBudget(resilience.NewBudget(anthropicContext.Request.Context(), &settings, resilience.KindText, time.Now()))
			ctx := resilience.WithRequestState(anthropicContext.Request.Context(), state)
			anthropicContext.Request = anthropicContext.Request.WithContext(ctx)
			account.Credentials["custom_error_codes"] = tc.codes
			gateway.httpUpstream = &httpUpstreamRecorder{responses: []*http.Response{
				newOpenAIUpstreamErrorResponse(http.StatusServiceUnavailable, string(sample.Body)),
			}}
			_, err := gateway.forwardAnthropicAPIKeyPassthrough(ctx, anthropicContext, account,
				[]byte(`{"model":"fixture","messages":[]}`), "fixture", "fixture", false, time.Now())
			require.ErrorAs(t, err, &failover)
			checkDiagnosticLog(t, sample, logs, tc.log)
		}

		cn := &Account{ID: 72, Platform: PlatformKimi, Type: AccountTypeAPIKey}
		require.True(t, limiter.HandleUpstreamError(c.Request.Context(), cn, http.StatusPaymentRequired, http.Header{}, sample.Valid))
		require.Contains(t, repo.lastTempReason, cnBalanceLowReasonPrefix)
		sample.Check(t, repo.lastTempReason)
	})
}

func checkDiagnosticLog(t *testing.T, sample opaquecanary.Sample, logs *inMemoryLogSink, message string) {
	t.Helper()
	logs.mu.Lock()
	defer logs.mu.Unlock()
	for _, event := range logs.events {
		if strings.Contains(event.Message, message) {
			sample.Check(t, event.Message)
			require.Contains(t, event.Message, "len")
			logs.events = nil
			return
		}
	}
	t.Fatalf("expected log message %q", message)
}

func TestOpaquePersistenceCanaries_AccountLimitReasons(t *testing.T) {
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		cases := []struct {
			name, message, model, reason, scope string
			account                             *Account
			status                              int
		}{
			{"command_code", "You've reached your weekly usage limit. Resets in 2h 41m.", "", commandCodeUsageLimitReason, "",
				commandCodeUsageAccount(), http.StatusTooManyRequests},
			{"cline", "Organization spend limit exceeded", "deepseek/deepseek-v4-flash", clineSpendLimitReason, clineCreditsRateLimitKey,
				clineTestAccount(31), http.StatusTooManyRequests},
			{"quota403", "You've reached your weekly (7-day) usage limit.", "", cnQuotaExhaustedReasonPrefix, "",
				newCNQuotaExhaustedTestAccount(0), http.StatusForbidden},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				repo := &commandCodeRateLimitRepo{}
				limiter := NewRateLimitService(repo, nil, &config.Config{}, nil, nil)
				ctx := context.Background()
				if tc.model != "" {
					ctx = withTempUnschedulableModel(ctx, []string{tc.model})
				}
				body, err := json.Marshal(map[string]any{
					"error": map[string]string{"code": "SPEND_LIMIT_EXCEEDED", "message": tc.message + " " + sample.Secret[8:29]},
				})
				require.NoError(t, err)
				limiter.HandleUpstreamError(ctx, tc.account, tc.status, nil, body)
				reason := repo.lastTempReason
				if tc.scope != "" {
					reason = repo.reasons[tc.scope]
				}
				require.Contains(t, reason, tc.reason)
				sample.Check(t, reason)
			})
		}
	})
}

func TestOpaqueAttemptBoundsDoNotChangeSkipMonitoringClassification(t *testing.T) {
	const status = http.StatusBadGateway
	body := `{"error":{"message":"upstream failed"},"detail":"` + strings.Repeat("x", opsRawDetailLimit+512) + `tail keyword"}`
	for _, tc := range []struct {
		name               string
		capture            bool
		limit, sampleBytes int
		skip               bool
	}{
		{"default", true, 0, opsRawDetailLimit, false},
		{"wide", true, 4096, opsRawDetailLimit, true},
		{"disabled", false, 4096, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
			rule := newNonFailoverPassthroughRule(status, "tail keyword", 500, "safe client message")
			rule.SkipMonitoring = true
			rules := &ErrorPassthroughService{}
			rules.setLocalCache([]*model.ErrorPassthroughRule{rule})
			BindErrorPassthroughService(c, rules)
			upstream := &anthropicHTTPUpstreamRecorder{resp: newOpenAIUpstreamErrorResponse(status, body)}
			svc := newForwardPartialUsageServiceForTest(upstream)
			svc.cfg.Gateway.LogUpstreamErrorBody = tc.capture
			svc.cfg.Gateway.LogUpstreamErrorBodyMaxBytes = tc.limit
			parsed, err := ParseGatewayRequest(NewRequestBodyRef([]byte(`{"model":"claude-sonnet-4","messages":[{"role":"user","content":"test"}],"max_tokens":32}`)), PlatformAnthropic)
			require.NoError(t, err)
			_, err = svc.Forward(c.Request.Context(), c, newAnthropicOAuthAccountForPartialUsageTest(), parsed)
			var failure *UpstreamFailoverError
			require.ErrorAs(t, err, &failure)
			require.Equal(t, status, failure.StatusCode)
			require.Equal(t, body, string(failure.ResponseBody))
			events := currentOpsUpstreamEvents(c)
			require.Len(t, events, 1)
			require.Equal(t, "failover", events[0].Kind)
			require.Equal(t, tc.skip, events[0].SkipMonitoring)
			require.Len(t, events[0].Detail, tc.sampleBytes)
			require.Nil(t, events[0].classificationBody)
		})
	}

}

func TestOpaqueCyberPolicyKeepsBaselineEmailSample(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	body := strings.Repeat("x", 4095) + "界" + " tail"
	MarkOpsCyberPolicy(c, CyberPolicyMark{Message: " blocked ", Body: body})
	mark := GetOpsCyberPolicy(c)
	require.NotNil(t, mark)
	require.Equal(t, strings.TrimSpace(truncateString(body, 4096)), mark.Body)
	input := CyberPolicyRecordInput{UpstreamMessage: mark.Message, UpstreamBody: mark.Body, UpstreamInTok: 2}
	want := trimRunes(redactContentModerationSecrets("blocked\n"+mark.Body+"\nupstream_usage=in:2,out:0"), maxModerationExcerptRunes*4)
	require.Equal(t, want, cyberPolicyEmailDetail(input))

	entry := &OpsInsertErrorLogInput{ErrorBody: mark.Body, ErrorBodyDiagnostic: mark.BodyDiagnostic}
	require.NoError(t, sanitizeOpsUpstreamErrors(entry))
	require.NotEmpty(t, mark.BodyDiagnostic)
	require.Equal(t, mark.BodyDiagnostic, entry.ErrorBody)
}

func TestOpaqueAccountStateErrorsReachRepository(t *testing.T) {
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		ctx := context.Background()
		repo := &rateLimitAccountRepoStub{}
		limiter := NewRateLimitService(repo, nil, &config.Config{}, nil, nil)
		account := &Account{ID: 1, Type: AccountTypeAPIKey, Platform: PlatformOpenAI,
			Credentials: map[string]any{"custom_error_codes_enabled": true, "custom_error_codes": []any{float64(529)}}}
		body, _ := json.Marshal(map[string]any{"error": map[string]string{"message": "upstream credentials rejected " + sample.Secret[8:29]}})
		require.True(t, limiter.HandleUpstreamError(ctx, account, 529, nil, body))
		require.Contains(t, repo.lastErrorMsg, "Custom error code 529: ")
		sample.Check(t, repo.lastErrorMsg)
		limiter.handleAuthError(ctx, account, "upstream credentials rejected "+sample.Secret[8:29])
		require.Equal(t, logredact.OpaqueText("upstream credentials rejected "+sample.Secret[8:29], opaquestate.TenantDigester{}), repo.lastErrorMsg)
		account.Credentials = nil
		body, _ = json.Marshal(map[string]any{"error": map[string]string{"message": "upstream credentials rejected " + sample.Secret[8:29], "code": "invalid_api_key"}})
		require.True(t, limiter.HandleUpstreamError(ctx, account, 529, nil, body))
		require.Contains(t, repo.lastErrorMsg, "Authentication failed (529): ")
		sample.Check(t, repo.lastErrorMsg)
		body, _ = json.Marshal(map[string]any{"error": map[string]string{"message": "upstream credentials rejected " + sample.Secret[8:29], "code": "device_binding_required"}})
		gateway := &OpenAIGatewayService{rateLimitService: limiter}
		require.True(t, gateway.handleOpenAIAccountUpstreamError(ctx, account, http.StatusConflict, nil, body))
		require.Equal(t, 4, repo.setErrorCalls)
		sample.Check(t, repo.lastErrorMsg)
	})
}

func TestOpaqueGatewaySentenceDoesNotTrustSiblingFields(t *testing.T) {
	const message = "Upstream service temporarily unavailable"
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		for _, key := range []string{"param", "item_id", "code", "type"} {
			raw, err := json.Marshal(map[string]any{"error": map[string]string{"message": message, key: sample.ItemID}})
			require.NoError(t, err)
			entry := &OpsInsertErrorLogInput{GatewayErrorMessage: true, ErrorMessage: message, ErrorBody: string(raw)}
			require.NoError(t, SanitizeOpsUpstreamErrorsForQueue(entry))
			require.Equal(t, message, entry.ErrorMessage)
			require.Contains(t, entry.ErrorBody, message)
			sample.Check(t, entry.ErrorBody)
		}
	})
}

func TestOpaqueAccountVerificationURLAtRepositoryAndAdminView(t *testing.T) {
	logs, restore := captureStructuredLog(t)
	defer restore()
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		const verify = "https://accounts.google.com/verify"
		const appeal = "https://support.google.com/appeal/123"
		for _, tc := range []struct {
			name, link string
			keep       bool
		}{
			{"uppercase_scheme", "HTTPS://accounts.google.com/verify", true},
			{"backslash", verify + `\suffix`, false},
			{"verification", verify + "?token=abc", true}, {"appeal", appeal, true},
			{"escaped", verify + "?a=%31&b=two", true}, {"other_host", "https://untrusted.example/verify", false},
			{"suffix_host", "https://accounts.google.com.untrusted.example/verify", false},
			{"scheme", "http://accounts.google.com/verify", false}, {"userinfo", "https://user@accounts.google.com/verify", false},
			{"port", "https://accounts.google.com:444/verify", false}, {"length", verify + strings.Repeat("/a", 1100), false},
			{"query_budget", verify + "?" + strings.Repeat("a=1&", 150), false},
			{"path_fragment", verify + "/" + sample.Secret[8:29], false}, {"query_fragment", verify + "?token=" + sample.Secret[8:29], false}, {"path", verify + "/" + sample.Secret, false}, {"query", verify + "?token=" + sample.Secret, false},
			{"escaped_query", verify + "?token=" + strings.ReplaceAll(sample.Secret, "A", "%41"), false},
			{"query_key", verify + "?" + sample.Secret + "=1", false}, {"fragment", verify + "#" + sample.Secret, false},
			{"empty_fragment", verify + "#", false}, {"redirect", verify + "?next=https%3A%2F%2Funtrusted.example", false},
		} {
			t.Run(tc.name, func(t *testing.T) {
				repo := &rateLimitAccountRepoStub{}
				limiter := NewRateLimitService(repo, nil, &config.Config{}, nil, nil)
				account := &Account{ID: 11, Platform: PlatformAntigravity, Type: AccountTypeOAuth}
				body, err := json.Marshal(map[string]any{"error": map[string]any{"message": "verify your account " + sample.Secret,
					"details": []any{map[string]any{"metadata": map[string]string{"validation_url": tc.link}}}}})
				require.NoError(t, err)
				require.True(t, limiter.HandleUpstreamError(context.Background(), account, 403, nil, body))
				require.Equal(t, 1, repo.setErrorCalls)
				require.Contains(t, repo.lastErrorMsg, "Validation required (403):")
				sample.Check(t, repo.lastErrorMsg)
				account.Status, account.ErrorMessage = StatusError, repo.lastErrorMsg
				var usage UsageInfo
				enrichUsageWithAccountError(&usage, account)
				require.True(t, usage.NeedsVerify)
				if tc.keep {
					require.Equal(t, tc.link, usage.ValidationURL)
					require.True(t, strings.HasSuffix(repo.lastErrorMsg, " | validation_url: "+tc.link))
				} else {
					require.Empty(t, usage.ValidationURL)
					require.NotContains(t, repo.lastErrorMsg, " | validation_url:")
				}
				logs.mu.Lock()
				defer logs.mu.Unlock()
				seen := false
				for _, ev := range logs.events {
					if ev.Message == "account_disabled_auth_error" {
						seen = true
					}
					record, err := json.Marshal(ev)
					require.NoError(t, err)
					require.NotContains(t, string(record), tc.link)
					sample.Check(t, string(record))
				}
				require.True(t, seen)
				logs.events = nil
			})
		}
	})
}
