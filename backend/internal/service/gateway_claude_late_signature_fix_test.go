//go:build unit

package service

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

const lateFixStreamPrefix = "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_fix\",\"model\":\"claude-sonnet-4-6\",\"usage\":{\"input_tokens\":5,\"output_tokens\":1}}}\n\n" +
	"event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n" +
	"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"partial\"}}\n\n"

const lateFixStreamSuffix = "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n" +
	"event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":50}}\n\n" +
	"event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"

func lateFixStreamingBody(req *http.Request, cancel context.CancelFunc) io.ReadCloser {
	pr, pw := io.Pipe()
	stop := context.AfterFunc(req.Context(), func() { _ = pw.CloseWithError(req.Context().Err()) })
	go func() {
		defer stop()
		_, _ = io.WriteString(pw, lateFixStreamPrefix)
		time.Sleep(time.Second)
		cancel()
		select {
		case <-req.Context().Done():
		case <-time.After(500 * time.Millisecond):
		}
		_, _ = io.WriteString(pw, lateFixStreamSuffix)
		_ = pw.Close()
	}()
	return pr
}

func TestClaudeLateSignatureFixStreamDisconnectDrainsUsage(t *testing.T) {
	useClaudeRequestBudget(t)
	var usages []ClaudeUsage
	for _, delay := range []time.Duration{9900 * time.Millisecond, claudeClockLate} {
		synctest.Test(t, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			f := newClaudeClockFixture(t, ctx, "apikey", claudeToolTurnWithRedactedThinking, true, 0, "trial", false)
			InstallDeliveryTracking(f.gin, time.Now())
			f.upstream.hook = func(n int, req *http.Request) (*http.Response, error) {
				if n == 1 {
					time.Sleep(delay)
					resp := newJSONResponse(http.StatusBadRequest, claudeClockRejection)
					resp.Request = req
					return resp, nil
				}
				return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: lateFixStreamingBody(req, cancel), Request: req}, nil
			}
			result, err := f.forward()
			require.NoError(t, err)
			require.Equal(t, 5, result.Usage.InputTokens)
			require.Equal(t, 50, result.Usage.OutputTokens)
			disconnected, delivered, _ := f.state.Disconnect()
			require.True(t, disconnected)
			require.True(t, delivered)
			usages = append(usages, result.Usage)
		})
	}
	require.Equal(t, usages[0], usages[1])
}

func TestClaudeLateSignatureFixDisconnectDuringStreamOpening(t *testing.T) {
	for _, tc := range []struct {
		name              string
		cancelUndelivered bool
		abusiveKey        bool
	}{
		{name: "cancel-undelivered", cancelUndelivered: true},
		{name: "drain-undelivered"},
		{name: "abuse-guard", cancelUndelivered: true, abusiveKey: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			withResilienceSettings(t, func(s *resilience.Settings) {
				s.EncryptedState.ClaudeSignatureClock = resilience.ClaudeSignatureClockRequestBudget
				s.Disconnect.CancelUndelivered = tc.cancelUndelivered
				s.Disconnect.AbuseGuard.ThresholdPerHour = 1
			})
			var early ForwardResult
			for _, delay := range []time.Duration{9900 * time.Millisecond, claudeClockLate} {
				t.Run(delay.String(), func(t *testing.T) {
					if tc.abusiveKey {
						NewResilienceService(nil, newMemResilienceStore()).ConfigureUndelivered(nil)
						t.Cleanup(func() { resilience.SetUndeliveredAbuseCheck(nil) })
					}
					synctest.Test(t, func(t *testing.T) {
						const apiKeyID = 23
						if tc.abusiveKey {
							previous := disconnectedState(t, 0, apiKeyID)
							require.True(t, resilience.StateFrom(previous).Undelivered())
							_, _, abuse := resilience.StateFrom(previous).Disconnect()
							require.False(t, abuse)
						}
						ctx, cancel := context.WithCancel(t.Context())
						defer cancel()
						f := newClaudeClockFixture(t, ctx, "apikey", claudeToolTurnWithRedactedThinking, true, 0, "trial", false)
						InstallDeliveryTracking(f.gin, time.Now())
						f.state.SetAPIKey(apiKeyID)
						var disconnectedAt time.Time
						f.upstream.hook = func(n int, req *http.Request) (*http.Response, error) {
							if n == 1 {
								time.Sleep(delay)
								return newJSONResponse(http.StatusBadRequest, claudeClockRejection), nil
							}
							require.Equal(t, 2, n)
							reader, writer := io.Pipe()
							stop := context.AfterFunc(req.Context(), func() { _ = writer.CloseWithError(req.Context().Err()) })
							t.Cleanup(func() {
								stop()
								_ = writer.Close()
							})
							go func() { _, _ = io.WriteString(writer, claudeClockOpening) }()
							disconnectedAt = time.Now().Add(time.Second)
							time.AfterFunc(time.Second, cancel)
							return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"X-Request-Id": {"resend"}}, Body: reader, Request: req}, nil
						}
						result, err := f.forward()
						require.Zero(t, time.Since(disconnectedAt))
						require.ErrorIs(t, err, context.Canceled)
						require.Empty(t, f.writer.Body.String())
						require.Equal(t, 1, f.accepted)
						require.Len(t, f.upstream.sent, 2)
						require.NotNil(t, result)
						require.True(t, result.ClientDisconnect)
						require.Equal(t, 5, result.Usage.InputTokens)
						require.Equal(t, delay+time.Second, result.Duration)
						disconnected, delivered, abuse := f.state.ResolveDisconnect()
						require.True(t, disconnected)
						require.False(t, delivered)
						require.Equal(t, tc.abusiveKey, abuse)
						result.Duration -= delay
						if delay == claudeClockLate {
							require.Equal(t, early, *result)
						} else {
							early = *result
						}
					})
				})
			}
		})
	}
}

func TestClaudeLateSignatureFixNonStreamingSettlementAndDeadline(t *testing.T) {
	useClaudeRequestBudget(t)
	body := `{"id":"msg_fix","type":"message","role":"assistant","model":"claude-upstream-model","content":[{"type":"text","text":"ok"}],"usage":{"input_tokens":5,"output_tokens":3,"speed":"standard"}}`
	history := strings.Replace(claudeToolTurnWithRedactedThinking, `"claude-sonnet-4-6"`, `"claude-opus-4-8","speed":"fast"`, 1)
	var results []ForwardResult
	for _, delay := range []time.Duration{9900 * time.Millisecond, claudeClockLate} {
		synctest.Test(t, func(t *testing.T) {
			f := newClaudeClockFixture(t, t.Context(), "apikey", history, false, 0, "trial", false)
			const resendDelay = 100 * time.Second
			f.upstream.replies = []claudeClockReply{{http.StatusBadRequest, claudeClockRejection, delay}, {http.StatusOK, body, resendDelay}}
			result, err := f.forward()
			require.NoError(t, err)
			require.Equal(t, http.StatusOK, f.writer.Code)
			require.Equal(t, delay+resendDelay, result.Duration)
			require.Equal(t, "claude-upstream-model", result.UpstreamResponseModel)
			require.Equal(t, "standard", result.UpstreamResponseServiceTier)
			require.Equal(t, "fast", optionalStringValue(result.ServiceTier))
			require.Equal(t, "standard", ApplyForwardServiceTierBillingResolution(result).Billing)
			normalized := *result
			normalized.Duration = 0
			results = append(results, normalized)
		})
	}
	require.Equal(t, results[0], results[1])
}

func TestClaudeLateSignatureFixPreservesNonSignatureStreamError(t *testing.T) {
	useClaudeRequestBudget(t)
	synctest.Test(t, func(t *testing.T) {
		f := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, true, 0, "trial", false)
		errorEvent := "event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"api_error\",\"message\":\"upstream history rejected while streaming\"}}\n\n"
		f.upstream.replies = []claudeClockReply{{http.StatusBadRequest, claudeClockRejection, claudeClockLate}, {http.StatusOK, lateFixStreamPrefix + errorEvent, 0}}
		_, err := f.forward()
		require.Error(t, err)
		require.Contains(t, f.writer.Body.String(), "upstream history rejected while streaming")
		require.NotContains(t, f.writer.Body.String(), "Invalid `signature` in `thinking` block")
	})
}

func TestClaudeLateSignatureFixAcceptsUnknownOpeningEvent(t *testing.T) {
	useClaudeRequestBudget(t)
	synctest.Test(t, func(t *testing.T) {
		f := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, true, 0, "trial", false)
		unknown := "event: relay_notice\ndata: not-json\n\n"
		f.upstream.replies = []claudeClockReply{{http.StatusBadRequest, claudeClockRejection, claudeClockLate}, {http.StatusOK, unknown + claudeClockSSE, 0}}
		result, err := f.forward()
		require.NoError(t, err)
		require.NotNil(t, result)
		require.Contains(t, f.writer.Body.String(), "event: relay_notice")
	})
}

func TestClaudeSignatureClockFixedFastPathWithOtherGroupOverride(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.EncryptedState = resilience.LegacyEncryptedStateSettings()
		mode := resilience.ClaudeSignatureClockRequestBudget
		s.EncryptedState.GroupOverrides = map[int64]resilience.EncryptedStateOverride{99: {ClaudeSignatureClock: &mode}}
	})
	state := resilience.NewRequestState()
	state.SetGroup(12)
	ctx := resilience.WithRequestState(context.Background(), state)
	mode, bucket := resilience.ClaudeSignatureClockFrom(ctx)
	require.Equal(t, resilience.ClaudeSignatureClockFixed10s, mode)
	require.True(t, bucket.IsZero())
}
