//go:build unit

package service

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const claudeClockLate = 10100 * time.Millisecond

func useClaudeRequestBudget(t *testing.T) {
	t.Helper()
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.EncryptedState = resilience.LegacyEncryptedStateSettings()
		s.EncryptedState.ClaudeSignatureClock = resilience.ClaudeSignatureClockRequestBudget
		s.Budget.AnthropicFirstEventTimeoutSeconds = 15
	})
}

func TestClaudeLateSignatureMatchesEarlyFirstResend(t *testing.T) {
	useClaudeRequestBudget(t)
	for _, stream := range []bool{false, true} {
		t.Run(fmt.Sprintf("stream=%t", stream), func(t *testing.T) {
			var wires [2][]string
			for index, delay := range []time.Duration{9900 * time.Millisecond, claudeClockLate} {
				synctest.Test(t, func(t *testing.T) {
					f := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, stream, 0, "trial", true)
					ok := claudeClockOK
					if stream {
						ok = claudeClockSSE
					}
					f.upstream.replies = []claudeClockReply{{400, claudeClockRejection, delay}, {200, ok, 0}}
					result, err := f.forward()
					require.NoError(t, err)
					require.Len(t, f.upstream.sent, 2)
					wires[index] = f.upstream.sent
					require.Equal(t, 1, f.accepted)
					require.Equal(t, 5, result.Usage.InputTokens)
					require.Equal(t, 3, result.Usage.OutputTokens)
					require.Equal(t, "request-2", result.RequestID)
					require.Equal(t, index, f.state.Budget().Attempts())
					require.False(t, gjson.Get(f.upstream.sent[1], "thinking").Exists())
					require.Equal(t, "tool_use", gjson.Get(f.upstream.sent[1], "messages.1.content.0.type").String())
					require.Equal(t, []string{"signature_error/400/17/request-1/Invalid `signature` in `thinking` block"}, f.observe(result, err).Ops)
					record := f.recorder.Snapshot()
					require.Len(t, record.LateSignatures, 1)
					if index == 0 {
						require.Equal(t, opaquestate.LateSkipEarly, record.LateSignatures[0].Skip)
						return
					}
					require.Equal(t, opaquestate.LateDelivered, record.LateSignatures[0].Stage)
					require.Equal(t, int64(10100), record.LateSignatures[0].ElapsedMS)
					require.True(t, record.LateSignatures[0].Builtin)
					require.Len(t, record.Actions, 1)
					require.Equal(t, opaquestate.ActionClaudeLateRetryText, record.Actions[0].Code)
					require.Equal(t, opaquestate.RecordUnknown, record.Record)
					require.Empty(t, record.Dispatch)
					require.Nil(t, f.upstream.requests[1].GetBody)
					require.True(t, HTTPUpstreamRedirectsDisabled(f.upstream.requests[1].Context()))
					require.True(t, HTTPUpstreamSingleAttempt(f.upstream.requests[1].Context()))
					if stream {
						require.NotNil(t, firstEventGuardFrom(f.upstream.requests[1].Context()))
						first := firstEventGuardFrom(f.upstream.requests[0].Context())
						require.NotNil(t, first)
						require.NotSame(t, first, firstEventGuardFrom(f.upstream.requests[1].Context()))
						require.ErrorIs(t, f.upstream.requests[0].Context().Err(), context.Canceled)
					}
					require.ErrorIs(t, f.upstream.requests[1].Context().Err(), context.Canceled)
				})
			}
			require.Equal(t, wires[0], wires[1])
		})
	}
}

func TestClaudeLateSignatureSettlementMatchesEarlyResend(t *testing.T) {
	useClaudeRequestBudget(t)
	var commands []UsageBillingCommand
	for _, delay := range []time.Duration{9900 * time.Millisecond, claudeClockLate} {
		logs := &openAIRecordUsageLogRepoStub{}
		bills := &openAIRecordUsageBillingRepoStub{result: &UsageBillingApplyResult{Applied: true}}
		svc := newGatewayRecordUsageServiceWithBillingRepoForTest(logs, bills, &openAIRecordUsageUserRepoStub{}, &openAIRecordUsageSubRepoStub{})
		synctest.Test(t, func(t *testing.T) {
			f := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, false, 0, "trial", true)
			f.upstream.replies = []claudeClockReply{{400, claudeClockRejection, delay}, {200, claudeClockOK, 0}}
			result, err := f.forward()
			require.NoError(t, err)
			require.NoError(t, svc.RecordUsage(f.ctx, &RecordUsageInput{
				Result: result, APIKey: &APIKey{ID: 2, Quota: 100}, User: &User{ID: 3}, Account: f.account,
				RequestPayloadHash: HashUsageRequestPayload(f.parsed.Body.Bytes()),
			}))
			require.Equal(t, 1, bills.calls)
			require.Equal(t, 1, logs.calls)
			require.Positive(t, bills.lastCmd.BalanceCost)
			require.EqualValues(t, 2, *logs.lastLog.DispatchCount)
			require.Equal(t, 5, logs.lastLog.InputTokens)
			require.Equal(t, 3, logs.lastLog.OutputTokens)
			cmd := *bills.lastCmd
			cmd.Usage = nil // Usage carries clock-dependent observation fields.
			commands = append(commands, cmd)
		})
	}
	require.Equal(t, commands[0], commands[1])
}

func TestClaudeLateSignatureDeclinesUnsafeOrUnavailableReplay(t *testing.T) {
	useClaudeRequestBudget(t)
	for _, tc := range []struct {
		name, history, rejection string
		delay, spent             time.Duration
		skip                     opaquestate.LateSkip
		prepare                  func(*claudeClockFixture, context.CancelFunc)
	}{
		{"missing-budget", claudeToolTurnWithRedactedThinking, claudeClockRejection, claudeClockLate, -1, opaquestate.LateSkipNoBudget, nil},
		{"wall-under-two-seconds", claudeToolTurnWithRedactedThinking, claudeClockRejection, 10500 * time.Millisecond, 228 * time.Second, opaquestate.LateSkipInsufficientTime, nil},
		{"custom-only", claudeToolTurnWithRedactedThinking, claudeClockCustom, claudeClockLate, 0, opaquestate.LateSkipCustomPattern, nil},
		{"auth-before-builtin-and-custom", claudeToolTurnWithRedactedThinking, claudeClockAuth, claudeClockLate, 0, opaquestate.LateSkipAuthExcluded, nil},
		{"generic-signature", claudeToolTurnWithRedactedThinking, `{"error":{"message":"Invalid signature"}}`, claudeClockLate, 0, opaquestate.LateSkipNotReplayable, nil},
		{"unchanged-body", claudeClockPlain, claudeClockRejection, claudeClockLate, 0, opaquestate.LateSkipBodyUnchanged, nil},
		{"already-output", claudeToolTurnWithRedactedThinking, claudeClockRejection, claudeClockLate, 0, opaquestate.LateSkipOutputDelivered, func(f *claudeClockFixture, _ context.CancelFunc) {
			_, err := f.gin.Writer.WriteString("data: already delivered\n\n")
			require.NoError(f.t, err)
		}},
		{"canceled", claudeToolTurnWithRedactedThinking, claudeClockRejection, claudeClockLate, 0, opaquestate.LateSkipCanceled, func(f *claudeClockFixture, cancel context.CancelFunc) {
			f.upstream.hook = func(_ int, _ *http.Request) (*http.Response, error) {
				time.Sleep(claudeClockLate)
				cancel()
				return newJSONResponse(400, claudeClockRejection), nil
			}
		}},
		{"logical-limit", claudeToolTurnWithRedactedThinking, claudeClockRejection, claudeClockLate, 0, opaquestate.LateSkipNoBudget, func(f *claudeClockFixture, _ context.CancelFunc) {
			budget := f.state.Budget()
			for range budget.MaxAttempts() - 1 {
				budget.RecordAttemptAt(time.Now())
			}
		}},
		{"physical-limit", claudeToolTurnWithRedactedThinking, claudeClockRejection, claudeClockLate, 0, opaquestate.LateSkipNoBudget, func(f *claudeClockFixture, _ context.CancelFunc) {
			f.state.SetPhysicalDispatchLimit(1)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				ctx, cancel := context.WithCancel(t.Context())
				defer cancel()
				f := newClaudeClockFixture(t, ctx, "apikey", tc.history, false, tc.spent, "trial", true)
				f.upstream.replies = []claudeClockReply{{400, tc.rejection, tc.delay}, {200, claudeClockOK, 0}}
				if tc.prepare != nil {
					tc.prepare(f, cancel)
				}
				attempts := f.state.Budget().Attempts()
				result, err := f.forward()
				require.Error(t, err)
				require.Nil(t, result)
				require.Len(t, f.upstream.sent, 1)
				require.Zero(t, f.accepted)
				require.Equal(t, attempts, f.state.Budget().Attempts())
				snap := f.recorder.Snapshot()
				require.Len(t, snap.LateSignatures, 1)
				require.Equal(t, tc.skip, snap.LateSignatures[0].Skip)
				require.Empty(t, snap.Actions)
			})
		})
	}
}

func TestClaudeLateSignatureKeepsOriginalAfterEveryFailedResend(t *testing.T) {
	useClaudeRequestBudget(t)
	for _, tc := range []struct {
		name, reply string
		status      int
		stream      bool
	}{
		{"signature", claudeClockRejection, 400, false},
		{"tool-signature", claudeClockToolError, 400, false},
		{"auth", claudeClockAuth, 401, false},
		{"overload", `{"error":{"type":"overloaded_error","message":"try later"}}`, 529, false},
		{"malformed-success", "invalid-json", 200, false},
		{"json-error-at-200", claudeClockToolError, 200, false},
		{"sse-error-at-200", claudeClockOpening + "event: error\ndata: " + claudeClockToolError + "\n\n", 200, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				f := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, tc.stream, 0, "trial", true)
				f.upstream.replies = []claudeClockReply{{400, claudeClockRejection, claudeClockLate}, {tc.status, tc.reply, 0}, {200, claudeClockOK, 0}}
				result, err := f.forward()
				require.Error(t, err)
				require.Nil(t, result)
				require.Equal(t, http.StatusBadRequest, f.writer.Code)
				require.Equal(t, claudeClockRejection, f.writer.Body.String())
				require.Len(t, f.upstream.sent, 2)
				require.Zero(t, f.accepted)
				require.Zero(t, f.repo.setErrCalls)
				require.Zero(t, f.repo.tempCalls)
				require.Equal(t, 1, f.state.Budget().Attempts())
				require.Equal(t, []string{
					"signature_error/400/17/request-1/Invalid `signature` in `thinking` block",
					"http_error/400/17/request-1/Invalid `signature` in `thinking` block",
				}, f.observe(result, err).Ops)
				require.Equal(t, opaquestate.LateFailed, f.recorder.Snapshot().LateSignatures[0].Stage)
			})
		})
	}
}

func TestClaudeLateSignatureAfterContentKeepsOriginalTerminalAndPartialUsage(t *testing.T) {
	useClaudeRequestBudget(t)
	synctest.Test(t, func(t *testing.T) {
		sse, _, _ := strings.Cut(claudeClockSSE, "event: message_stop")
		sse += "event: error\ndata: " + claudeClockToolError + "\n\n"
		early := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, true, 0, "trial", true)
		early.svc.cfg.Gateway.LogUpstreamErrorBody = true
		early.upstream.replies = []claudeClockReply{{400, claudeClockRejection, 9900 * time.Millisecond}, {200, sse, 0}}
		_, earlyErr := early.forward()
		require.Error(t, earlyErr)
		require.Contains(t, early.writer.Body.String(), "event: error\ndata: "+claudeClockToolError+"\n\n")
		earlyOps := opsUpstreamEventsForTest(t, early.gin)

		f := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, true, 0, "trial", true)
		f.svc.cfg.Gateway.LogUpstreamErrorBody = true
		f.upstream.replies = []claudeClockReply{{400, claudeClockRejection, claudeClockLate}, {200, sse, 0}}
		result, err := f.forward()
		var terminal *sseStreamErrorEventError
		require.ErrorAs(t, err, &terminal)
		require.Equal(t, claudeClockToolError, terminal.RawData)
		require.Equal(t, earlyErr.Error(), err.Error())
		lateOps := opsUpstreamEventsForTest(t, f.gin)
		require.Len(t, lateOps, len(earlyOps))
		for i, event := range earlyOps {
			want, got := *event, *lateOps[i]
			want.AtUnixMs, got.AtUnixMs = 0, 0
			require.Equal(t, want, got)
		}
		require.Len(t, f.upstream.sent, 2)
		require.Equal(t, 200, f.writer.Code)
		require.Equal(t, 1, strings.Count(f.writer.Body.String(), "event: error"))
		require.Contains(t, f.writer.Body.String(), "event: error\ndata: "+claudeClockRejection+"\n\n")
		require.NotContains(t, f.writer.Body.String(), "tool_use")
		require.Contains(t, f.writer.Body.String(), "event: content_block_delta")
		require.Equal(t, 5, result.Usage.InputTokens)
		require.Equal(t, 3, result.Usage.OutputTokens)
		require.Equal(t, 1, f.accepted)
	})
}

func TestClaudeLateSignatureAcrossForwardCallsUsesOneResend(t *testing.T) {
	useClaudeRequestBudget(t)
	synctest.Test(t, func(t *testing.T) {
		first := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, false, 0, "trial", true)
		first.upstream.replies = []claudeClockReply{{400, claudeClockRejection, claudeClockLate}, {400, claudeClockToolError, 0}}
		_, err := first.forward()
		require.Error(t, err)
		require.Len(t, first.upstream.sent, 2)
		second := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, false, 0, "trial", true)
		second.upstream.replies = []claudeClockReply{{400, claudeClockRejection, claudeClockLate}, {200, claudeClockOK, 0}}
		_, err = second.svc.Forward(first.ctx, second.gin, second.account, second.parsed)
		require.Error(t, err)
		require.Equal(t, claudeClockRejection, second.writer.Body.String())
		require.Len(t, second.upstream.sent, 1)
	})
}

func TestClaudeLateSignatureLeavesPolicyContinuationsAvailable(t *testing.T) {
	for _, policy := range []string{"failover-on-400", "temp-rule", "excluded-error-code", "classified-balance"} {
		t.Run(policy, func(t *testing.T) {
			var observations []claudeClockObservation
			for _, clock := range []resilience.ClaudeSignatureClockMode{
				resilience.ClaudeSignatureClockFixed10s, resilience.ClaudeSignatureClockRequestBudget,
			} {
				t.Run(string(clock), func(t *testing.T) {
					withResilienceSettings(t, func(s *resilience.Settings) {
						s.EncryptedState.ClaudeSignatureClock = clock
					})
					synctest.Test(t, func(t *testing.T) {
						f := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, false, 0, "trial", true)
						rejection := claudeClockRejection
						switch policy {
						case "failover-on-400":
							f.svc.cfg.Gateway.FailoverOn400 = true
						case "temp-rule":
							f.account.Credentials["temp_unschedulable_enabled"] = true
							f.account.Credentials["temp_unschedulable_rules"] = []any{map[string]any{
								"error_code": float64(400), "keywords": []any{"signature"}, "duration_minutes": float64(1),
							}}
						case "classified-balance":
							rejection = `{"type":"error","error":{"type":"invalid_request_error","message":"Invalid signature in thinking block (insufficient balance)"}}`
						case "excluded-error-code":
							f.account.Credentials["custom_error_codes_enabled"] = true
							f.account.Credentials["custom_error_codes"] = []any{float64(418)}
						}
						f.upstream.replies = []claudeClockReply{{400, rejection, claudeClockLate}}
						result, err := f.forward()
						require.Nil(t, result)
						require.Len(t, f.upstream.sent, 1)
						observations = append(observations, f.observe(result, err))
						if policy == "excluded-error-code" {
							require.Error(t, err)
							require.Contains(t, strings.Join(f.observe(result, err).Ops, ","), "retry_exhausted")
							return
						}
						var failover *UpstreamFailoverError
						require.ErrorAs(t, err, &failover)
						require.Equal(t, rejection, string(failover.ResponseBody))
						if policy == "classified-balance" {
							require.Equal(t, 1, f.repo.tempCalls)
						} else {
							require.Zero(t, f.repo.tempCalls)
						}
						if policy == "temp-rule" {
							require.Len(t, f.repo.modelRateLimitCalls, 1)
							require.Equal(t, f.account.ID, f.repo.modelRateLimitCalls[0].accountID)
						} else {
							require.Empty(t, f.repo.modelRateLimitCalls)
						}
						next := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, false, 0, "trial", true)
						next.account.ID = 18
						next.upstream.replies = []claudeClockReply{{200, claudeClockOK, 0}}
						result, err = next.svc.Forward(f.ctx, next.gin, next.account, next.parsed)
						require.NoError(t, err)
						require.Equal(t, 3, result.Usage.OutputTokens)
						require.Equal(t, []int64{18}, next.upstream.accounts)
					})
				})
			}
			require.Equal(t, observations[0], observations[1])
		})
	}
}

func TestClaudeLateSignatureOnlyChangesNativeMessagesSignatureGate(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.EncryptedState.ClaudeSignatureClock = resilience.ClaudeSignatureClockRequestBudget
	})
	for _, tc := range []struct {
		lane, body string
		status     int
	}{
		{"passthrough", claudeClockRejection, 400},
		{"bedrock", claudeClockRejection, 400},
		{"count_tokens", claudeClockAuth, 400},
		{"apikey", claudeClockBudgetError, 400},
		{"oauth", `{"error":{"message":"temporary rejection"}}`, 403},
		{"bedrock", `{"message":"temporary rejection"}`, 503},
		{"passthrough", `{"error":{"message":"temporary rejection"}}`, 503},
	} {
		t.Run(fmt.Sprintf("%s/%d", tc.lane, tc.status), func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				f := newClaudeClockFixture(t, t.Context(), tc.lane, claudeToolTurnWithRedactedThinking, false, 0, "trial", true)
				f.account.Credentials["custom_error_codes_enabled"] = true
				f.account.Credentials["custom_error_codes"] = []any{float64(418)}
				f.upstream.replies = []claudeClockReply{{tc.status, tc.body, claudeClockLate}, {200, claudeClockOK, 0}}
				result, err := f.forward()
				require.Error(t, err)
				require.Nil(t, result)
				require.Len(t, f.upstream.sent, 1)
				require.Empty(t, f.recorder.Snapshot().Actions)
			})
		})
	}
}

func TestClaudeLateSignatureGroupAndSessionBuckets(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		mode := resilience.ClaudeSignatureClockRequestBudget
		pct := 50
		s.EncryptedState.GroupOverrides = map[int64]resilience.EncryptedStateOverride{12: {ClaudeSignatureClock: &mode, RolloutPercent: &pct}}
	})
	var control, trial string
	for i := 0; i < 100 && (control == "" || trial == ""); i++ {
		session := fmt.Sprintf("fixture-session-%d", i)
		view := resilience.Current().EncryptedStateFor(12, session)
		switch view.ClaudeSignatureClockBucket {
		case opaquestate.BucketTrial:
			trial = session
		case opaquestate.BucketControl:
			control = session
		}
	}
	require.NotEmpty(t, control)
	require.NotEmpty(t, trial)
	for _, tc := range []struct {
		session string
		bucket  opaquestate.Bucket
		sends   int
	}{
		{control, opaquestate.BucketControl, 1},
		{"", opaquestate.BucketControl, 1},
		{trial, opaquestate.BucketTrial, 2},
	} {
		synctest.Test(t, func(t *testing.T) {
			f := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, false, 0, tc.session, true)
			f.upstream.replies = []claudeClockReply{{400, claudeClockRejection, 60 * time.Second}, {200, claudeClockOK, 0}}
			_, err := f.forward()
			require.Len(t, f.upstream.sent, tc.sends)
			snap := f.recorder.Snapshot()
			require.Len(t, snap.Assignments, 1)
			require.Equal(t, tc.bucket, snap.Assignments[0].Bucket)
			require.Len(t, snap.LateSignatures, 1)
			observation := snap.LateSignatures[0]
			require.Equal(t, tc.bucket, observation.Bucket)
			require.EqualValues(t, 60_000, observation.ElapsedMS)
			require.True(t, observation.PastFixedWindow)
			require.True(t, observation.Builtin)
			require.False(t, observation.CustomPattern)
			if tc.sends == 1 {
				require.Error(t, err)
				require.Equal(t, opaquestate.LateIneligible, observation.Stage)
				require.Equal(t, opaquestate.LateSkipClockFixed, observation.Skip)
			} else {
				require.NoError(t, err)
			}
		})
	}
}

type claudeClockCanceledBody struct {
	io.Reader
	closed bool
}

func (b *claudeClockCanceledBody) Close() error {
	b.closed = true
	return nil
}

type claudeClockContextReader struct{ ctx context.Context }

func (r claudeClockContextReader) Read([]byte) (int, error) {
	<-r.ctx.Done()
	return 0, r.ctx.Err()
}

func TestClaudeLateSignatureTimeoutBeforeHeadersOrFirstEvent(t *testing.T) {
	useClaudeRequestBudget(t)
	for _, tc := range []struct {
		name    string
		stream  bool
		headers bool
		opening string
		spent   time.Duration
		wait    time.Duration
	}{
		{"header-clock", true, false, "", 0, 15 * time.Second},
		{"sse-first-event-clock", true, true, "", 0, 15 * time.Second},
		{"sse-common-clock-after-opening", true, true, claudeClockOpening, 227 * time.Second, 2900 * time.Millisecond},
		{"nonstream-read-common-clock", false, true, "", 227 * time.Second, 2900 * time.Millisecond},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				f := newClaudeClockFixture(t, t.Context(), "apikey", claudeToolTurnWithRedactedThinking, tc.stream, tc.spent, "trial", true)
				var sentAt time.Time
				var blocked *claudeClockCanceledBody
				f.upstream.hook = func(n int, req *http.Request) (*http.Response, error) {
					if n == 1 {
						time.Sleep(claudeClockLate)
						return newJSONResponse(400, claudeClockRejection), nil
					}
					require.Equal(t, 2, n)
					sentAt = time.Now()
					if !tc.headers {
						<-req.Context().Done()
						return nil, req.Context().Err()
					}
					blocked = &claudeClockCanceledBody{Reader: io.MultiReader(strings.NewReader(tc.opening), claudeClockContextReader{req.Context()})}
					return &http.Response{StatusCode: 200, Body: blocked}, nil
				}
				result, err := f.forward()
				require.Error(t, err)
				require.Nil(t, result)
				require.Equal(t, tc.wait, time.Since(sentAt))
				require.Equal(t, claudeClockRejection, f.writer.Body.String())
				require.Len(t, f.upstream.sent, 2)
				require.Zero(t, f.accepted)
				if blocked != nil {
					require.True(t, blocked.closed)
				}
				require.ErrorIs(t, f.upstream.requests[1].Context().Err(), context.Canceled)
				require.Equal(t, opaquestate.LateCanceled, f.recorder.Snapshot().LateSignatures[0].Stage)
			})
		})
	}
}

func TestClaudeLateSignatureHeartbeatAndNilRecorder(t *testing.T) {
	useClaudeRequestBudget(t)
	for _, outcome := range []string{"success", "failure", "canceled"} {
		t.Run(outcome, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				ctx, cancel := context.WithCancel(t.Context())
				defer cancel()
				f := newClaudeClockFixture(t, ctx, "apikey", claudeToolTurnWithRedactedThinking, true, 0, "trial", false)
				stop := StartPreOutputKeepalive(f.gin, PreOutputProtocolAnthropic, 5*time.Second, time.Second)
				defer stop()
				f.upstream.hook = func(n int, req *http.Request) (*http.Response, error) {
					if n == 1 {
						time.Sleep(claudeClockLate)
						return newJSONResponse(400, claudeClockRejection), nil
					}
					require.Equal(t, 2, n)
					if outcome == "canceled" {
						cancel()
						return nil, req.Context().Err()
					}
					if outcome == "failure" {
						return newJSONResponse(400, claudeClockToolError), nil
					}
					return newJSONResponse(200, claudeClockSSE), nil
				}
				result, err := f.forward()
				require.Equal(t, 200, f.writer.Code)
				require.Len(t, f.upstream.sent, 2)
				require.Contains(t, f.writer.Body.String(), "event: ping")
				if outcome == "success" {
					require.NoError(t, err)
					require.Equal(t, 3, result.Usage.OutputTokens)
					require.Contains(t, f.writer.Body.String(), "event: message_stop")
					require.NotContains(t, f.writer.Body.String(), "event: error")
				} else {
					require.Error(t, err)
					require.Nil(t, result)
					require.Equal(t, 1, strings.Count(f.writer.Body.String(), "event: error"))
					require.Contains(t, f.writer.Body.String(), "Invalid `signature` in `thinking` block")
					require.NotContains(t, f.writer.Body.String(), "tool_use")
				}
			})
		})
	}
}

func TestClaudeLateSignatureTimeoutClosesHTTPConnection(t *testing.T) {
	useClaudeRequestBudget(t)
	done := make(chan error, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		flusher, ok := w.(http.Flusher)
		if !ok {
			done <- fmt.Errorf("test server cannot flush response headers")
			return
		}
		flusher.Flush()
		<-r.Context().Done()
		done <- r.Context().Err()
	}))
	defer server.Close()
	target, err := url.Parse(server.URL)
	require.NoError(t, err)
	ctx, cancel := context.WithTimeout(t.Context(), 12*time.Second)
	defer cancel()
	// The resend guard must fire before the client deadline.
	f := newClaudeClockFixture(t, ctx, "apikey", claudeToolTurnWithRedactedThinking, true, 237*time.Second, "trial", false)
	first := newJSONResponse(400, claudeClockRejection)
	body := f.parsed.Body.Bytes()
	retry := f.svc.tryClaudeLateSignature(f.ctx, f.gin, f.account, f.parsed.Model, true, 1, first,
		[]byte(claudeClockRejection), body, body, &claudeLateSignatureObservation{},
		func(ctx context.Context, rewritten []byte) (*http.Request, []byte, error) {
			req, err := http.NewRequestWithContext(ctx, http.MethodPost, target.String(), strings.NewReader(string(rewritten)))
			return req, rewritten, err
		}, server.Client().Do)
	require.Nil(t, retry.response)
	select {
	case err := <-done:
		require.ErrorIs(t, err, context.Canceled)
	case <-time.After(2 * time.Second):
		t.Fatal("server handler still waiting on the canceled resend")
	}
}
