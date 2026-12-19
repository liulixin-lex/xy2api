//go:build unit

package service

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
	"unsafe"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

const m3TwoItemRequest = `{"model":"gpt-5.5","stream":true,"input":[{"type":"agent_message","id":"amsg_one","content":[{"type":"encrypted_content","encrypted_content":"same-cipher"},{"type":"input_text","text":"first"}]},{"type":"agent_message","id":"amsg_two","content":[{"type":"encrypted_content","encrypted_content":"same-cipher"},{"type":"input_text","text":"second"}]}]}`

func TestOpenAIM3DoesNotArmForMappedDeepSeek(t *testing.T) {
	req := newWebSearchReplayRequest(t)
	svc := &OpenAIGatewayService{}
	account := openaiMappedDeepSeekResponsesImageAccount()
	require.Equal(t, PlatformOpenAI, account.Platform)
	require.True(t, shouldAliasDeepSeekResponsesInputImages(account))
	require.Nil(t, svc.armOpenAIM3(req.c, account, []byte(m3TwoItemRequest), "fixture-version"))
	require.Empty(t, svc.beginOpenAIM3(req.c, nil).accounts)
	require.NotNil(t, svc.armOpenAIM3(req.c, webSearchReplayAccount(false), []byte(m3TwoItemRequest), "fixture-version"))
}

func TestOpenAIM3S4LearnsOnlyNamedItem(t *testing.T) {
	req := newWebSearchReplayRequest(t)
	ctx := req.ctx
	svc := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
	account := webSearchReplayAccount(false)
	a := svc.armOpenAIM3(req.c, account, []byte(m3TwoItemRequest), "fixture-version")
	payload := []byte(`{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_one"}}`)
	err := a.learn(ctx, []byte(m3TwoItemRequest), payload, "Encrypted content could not be verified for item amsg_one", http.StatusBadRequest, 0)
	var signal *openAIRequestRepairSignal
	require.ErrorAs(t, err, &signal)
	require.Len(t, a.state.replaced, 1)
	require.Len(t, svc.getOpenAIWSStateStore().GetSessionBadEncryptedSlots(a.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(a.request.session, a.credentialVersion), account.ID), 1)
	derived, err := a.derive(ctx, []byte(m3TwoItemRequest))
	require.NoError(t, err)
	require.Equal(t, "input_text", gjson.GetBytes(derived, "input.0.content.0.type").String())
	require.Equal(t, "amsg_one", gjson.GetBytes(derived, "input.0.id").String())
	require.Equal(t, "amsg_two", gjson.GetBytes(derived, "input.1.id").String())
	require.Equal(t, "encrypted_content", gjson.GetBytes(derived, "input.1.content.0.type").String())
}

func TestOpenAIM3BatchBadWaitsForSuccessfulReplay(t *testing.T) {
	req := newWebSearchReplayRequest(t)
	svc := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
	account := webSearchReplayAccount(false)
	a := svc.armOpenAIM3(req.c, account, []byte(m3TwoItemRequest), "fixture-version")
	err := a.learn(req.ctx, []byte(m3TwoItemRequest), []byte(`{"error":{"message":"Encrypted content is invalid for this conversation"}}`), "Encrypted content is invalid for this conversation", http.StatusBadRequest, 0)
	var signal *openAIRequestRepairSignal
	require.ErrorAs(t, err, &signal)
	require.Empty(t, svc.getOpenAIWSStateStore().GetSessionBadEncryptedSlots(a.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(a.request.session, a.credentialVersion), account.ID))
	a.succeeded(req.ctx)
	require.Len(t, svc.getOpenAIWSStateStore().GetSessionBadEncryptedSlots(a.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(a.request.session, a.credentialVersion), account.ID), 2)
}

func TestOpenAIM3LearnsFunctionOutputSlots(t *testing.T) {
	req := newWebSearchReplayRequest(t)
	store := NewOpenAIWSStateStore(nil)
	svc := &OpenAIGatewayService{openaiWSStateStore: store}
	account := webSearchReplayAccount(false)
	body := []byte(`{"model":"gpt-5.5","input":[{"type":"function_call_output","call_id":"call_one","output":[{"type":"encrypted_content","encrypted_content":"cipher"}]}]}`)
	attempt := svc.armOpenAIM3(req.c, account, body, "fixture-version")
	err := attempt.learn(req.ctx, body, []byte(`{"error":{"code":"server_error","message":"Encrypted function output content could not be decrypted"}}`), "Encrypted function output content could not be decrypted", http.StatusBadRequest, 0)
	var signal *openAIRequestRepairSignal
	require.ErrorAs(t, err, &signal)
	require.Equal(t, "input_text", gjson.GetBytes(signal.next, "input.0.output.0.type").String())
	require.Empty(t, store.GetSessionBadEncryptedSlots(attempt.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(attempt.request.session, attempt.credentialVersion), account.ID))
	attempt.succeeded(req.ctx)
	require.Len(t, store.GetSessionBadEncryptedSlots(attempt.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(attempt.request.session, attempt.credentialVersion), account.ID), 1)
}

func TestForwardOpenAIM3IncompleteDoesNotCommitBatchBad(t *testing.T) {
	for name, frames := range map[string]string{
		"incomplete":   "data: {\"type\":\"response.incomplete\",\"response\":{\"id\":\"resp_incomplete\",\"status\":\"incomplete\",\"output\":[],\"incomplete_details\":{\"reason\":\"max_output_tokens\"}}}\n\n",
		"created_done": "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_created_done\"}}\n\ndata: [DONE]\n\n",
	} {
		for _, passthrough := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/passthrough=%t", name, passthrough), func(t *testing.T) {
				withResilienceSettings(t, nil)
				req := newWebSearchReplayRequest(t)
				account := webSearchReplayAccount(passthrough)
				upstream := &httpUpstreamRecorder{responses: []*http.Response{
					newOpenAIUpstreamErrorResponse(http.StatusBadRequest, `{"error":{"message":"Encrypted content is invalid for this conversation"}}`),
					{
						StatusCode: http.StatusOK,
						Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
						Body:       io.NopCloser(strings.NewReader(frames)),
					},
				}}
				svc := newOpenAIImageGenerationControlTestService(upstream)
				svc.cfg.JWT.Secret = "m10-fixture-secret"
				svc.openaiWSStateStore = NewOpenAIWSStateStore(nil)
				_, err := svc.Forward(req.ctx, req.c, account, []byte(m3TwoItemRequest))
				if name == "created_done" {
					require.Error(t, err, "a transport sentinel cannot complete a created-only response")
				} else {
					require.NoError(t, err, "incomplete must not commit pending Bad")
				}
				require.Len(t, upstream.bodies, 2)
				require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(upstream.bodies[1], "input.0.content.0.text").String())
				if name == "created_done" {
					require.NotContains(t, req.rec.Body.String(), "data: [DONE]", "an unproven success marker is not forwarded")
				}
				attempt := openAIRequestRepairFrom(req.c).m3
				require.Len(t, attempt.state.pending, 2)
				require.Empty(t, svc.getOpenAIWSStateStore().GetSessionBadEncryptedSlots(attempt.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(attempt.request.session, attempt.credentialVersion), account.ID))
			})
		}
	}
}
func TestOpenAIM3AcceptanceRequiresOutputOrSuccessTerminal(t *testing.T) {
	require.False(t, openAIM3TerminalAccepted("[DONE]", false))
	require.True(t, openAIM3TerminalAccepted("[DONE]", true))
	text := "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n"
	blank := "data: {\"type\":\"response.output_text.delta\",\"delta\":\"  \"}\n\n"
	require.True(t, openAIM3AggregateAccepted(text, ""), "clean EOF after semantic output is acceptance")
	require.False(t, openAIM3AggregateAccepted(blank, ""))
	require.False(t, openAIM3AggregateAccepted(blank, "response.cancelled"))
	require.False(t, openAIM3AggregateAccepted(text, "response.failed"))
	require.False(t, openAIM3AggregateAccepted(text, "error"))
	require.False(t, openAIM3AggregateAccepted(blank, "response.incomplete"))
	require.True(t, openAIM3AggregateAccepted(text, "response.incomplete"))
	require.True(t, openAIM3AggregateAccepted(text, "response.cancelled"))
	require.True(t, openAIM3AggregateAccepted(blank, "response.completed"))
	require.True(t, openAIM3AggregateAccepted(blank, "response.done"))
	require.True(t, openAIM3JSONAccepted([]byte(`{"id":"resp_ok","object":"response","status":"completed","output":[]}`)))
	require.False(t, openAIM3JSONAccepted([]byte(`{"object":"response","status":"incomplete","output":[]}`)))
	require.False(t, openAIM3JSONAccepted([]byte(`{"object":"response","status":"completed"}`)))
}

func TestForwardOpenAIM3AcceptanceAfterOutput(t *testing.T) {
	for _, passthrough := range []bool{false, true} {
		for _, stream := range []bool{false, true} {
			for _, terminal := range []string{"", "response.cancelled", "response.completed"} {
				for _, output := range []bool{false, true} {
					if terminal == "response.completed" && !output {
						continue // The success control includes delivered semantic output.
					}
					t.Run(fmt.Sprintf("passthrough=%t/stream=%t/terminal=%s/output=%t", passthrough, stream, terminal, output), func(t *testing.T) {
						withResilienceSettings(t, nil)
						req := newWebSearchReplayRequest(t)
						account := webSearchReplayAccount(passthrough)
						frames := "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_accepted\"}}\n\n"
						if output {
							frames += "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n"
						}
						if terminal != "" {
							frames += fmt.Sprintf("data: {\"type\":%q,\"response\":{\"id\":\"resp_accepted\",\"status\":%q,\"output\":[]}}\n\n", terminal, strings.TrimPrefix(terminal, "response."))
						}
						upstream := &httpUpstreamRecorder{responses: []*http.Response{
							newOpenAIUpstreamErrorResponse(http.StatusBadRequest, `{"error":{"message":"Encrypted content is invalid for this conversation"}}`),
							{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"text/event-stream"}}, Body: io.NopCloser(strings.NewReader(frames))},
						}}
						svc := newOpenAIImageGenerationControlTestService(upstream)
						svc.cfg.JWT.Secret = "m10-fixture-secret"
						svc.openaiWSStateStore = NewOpenAIWSStateStore(nil)
						body, err := sjson.Set(m3TwoItemRequest, "stream", stream)
						require.NoError(t, err)
						_, _ = svc.Forward(req.ctx, req.c, account, []byte(body))
						require.Len(t, upstream.bodies, 2)
						require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(upstream.bodies[1], "input.0.content.0.text").String())
						attempt := openAIRequestRepairFrom(req.c).m3
						bad := svc.getOpenAIWSStateStore().GetSessionBadEncryptedSlots(attempt.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(attempt.request.session, attempt.credentialVersion), account.ID)
						// Partial failures do not run the M6 success hook, even
						// after output. Only a valid completion commits batch evidence.
						if terminal == "response.completed" {
							require.Len(t, bad, 2)
						} else {
							require.Empty(t, bad)
						}
					})
				}
			}
		}
	}
}

func TestForwardOpenAIM3ReplaySendsOnlyPlaceholderInNamedSlot(t *testing.T) {
	withResilienceSettings(t, nil)
	req := newWebSearchReplayRequest(t)
	rejected := `{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_one"}}`
	upstream := &httpUpstreamRecorder{responses: []*http.Response{
		newOpenAIUpstreamErrorResponse(http.StatusBadRequest, rejected),
		webSearchSuccessStream("resp_m3_replayed"),
	}}
	svc := newOpenAIImageGenerationControlTestService(upstream)
	svc.cfg.JWT.Secret = "m10-fixture-secret"
	_, err := svc.Forward(req.ctx, req.c, webSearchReplayAccount(false), []byte(m3TwoItemRequest))
	require.NoError(t, err)
	require.Len(t, upstream.bodies, 2)
	second := upstream.bodies[1]
	require.Equal(t, "input_text", gjson.GetBytes(second, "input.0.content.0.type").String())
	require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(second, "input.0.content.0.text").String())
	require.Equal(t, "amsg_one", gjson.GetBytes(second, "input.0.id").String())
	require.Equal(t, "encrypted_content", gjson.GetBytes(second, "input.1.content.0.type").String())
	require.Equal(t, "same-cipher", gjson.GetBytes(second, "input.1.content.0.encrypted_content").String())
}

func TestForwardOpenAIM3NativeStreamReplaySendsPlaceholder(t *testing.T) {
	withResilienceSettings(t, nil)
	req := newWebSearchReplayRequest(t)
	payload := `{"type":"response.failed","response":{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_one"}}}`
	upstream := &httpUpstreamRecorder{responses: []*http.Response{requestRepairFailedStream(payload), webSearchSuccessStream("resp_m3_native_stream")}}
	svc := newOpenAIImageGenerationControlTestService(upstream)
	svc.cfg.JWT.Secret = "m10-fixture-secret"
	_, err := svc.Forward(req.ctx, req.c, webSearchReplayAccount(false), []byte(m3TwoItemRequest))
	require.NoError(t, err)
	require.Len(t, upstream.bodies, 2)
	require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(upstream.bodies[1], "input.0.content.0.text").String())
}

func TestForwardOpenAIM3PassthroughHTTPReplaySendsPlaceholder(t *testing.T) {
	withResilienceSettings(t, nil)
	req := newWebSearchReplayRequest(t)
	rejected := `{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_one"}}`
	upstream := &httpUpstreamRecorder{responses: []*http.Response{
		newOpenAIUpstreamErrorResponse(http.StatusBadRequest, rejected),
		webSearchSuccessStream("resp_m3_passthrough_http"),
	}}
	svc := newOpenAIImageGenerationControlTestService(upstream)
	svc.cfg.JWT.Secret = "m10-fixture-secret"
	_, err := svc.Forward(req.ctx, req.c, webSearchReplayAccount(true), []byte(m3TwoItemRequest))
	require.NoError(t, err)
	require.Len(t, upstream.bodies, 2)
	require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(upstream.bodies[1], "input.0.content.0.text").String())
}

func TestForwardOpenAIM3AggregatedReplaySendsPlaceholder(t *testing.T) {
	for _, passthrough := range []bool{false, true} {
		name := "native"
		if passthrough {
			name = "passthrough"
		}
		t.Run(name, func(t *testing.T) {
			withResilienceSettings(t, nil)
			req := newWebSearchReplayRequest(t)
			body, err := sjson.SetBytes([]byte(m3TwoItemRequest), "stream", false)
			require.NoError(t, err)
			payload := `{"type":"response.failed","response":{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_one"}}}`
			upstream := &httpUpstreamRecorder{responses: []*http.Response{
				m3AggregateFailure(payload),
				webSearchSuccessStream("resp_m3_aggregate"),
			}}
			svc := newOpenAIImageGenerationControlTestService(upstream)
			svc.cfg.JWT.Secret = "m10-fixture-secret"
			_, err = svc.Forward(req.ctx, req.c, webSearchReplayAccount(passthrough), body)
			require.NoError(t, err)
			require.Len(t, upstream.bodies, 2)
			require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(upstream.bodies[1], "input.0.content.0.text").String())
		})
	}
}

func m3AggregateFailure(payload string) *http.Response {
	return &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
		Body:       io.NopCloser(strings.NewReader("event: response.failed\ndata: " + payload + "\n\ndata: [DONE]\n\n")),
	}
}

func TestForwardOpenAIM3PassthroughReplaySendsPlaceholder(t *testing.T) {
	withResilienceSettings(t, nil)
	req := newWebSearchReplayRequest(t)
	payload := `{"type":"response.failed","response":{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_one"}}}`
	upstream := &httpUpstreamRecorder{responses: []*http.Response{requestRepairFailedStream(payload), webSearchSuccessStream("resp_m3_passthrough")}}
	svc := newOpenAIImageGenerationControlTestService(upstream)
	svc.cfg.JWT.Secret = "m10-fixture-secret"
	_, err := svc.Forward(req.ctx, req.c, webSearchReplayAccount(true), []byte(m3TwoItemRequest))
	require.NoError(t, err)
	require.Len(t, upstream.bodies, 2)
	second := upstream.bodies[1]
	require.Equal(t, "input_text", gjson.GetBytes(second, "input.0.content.0.type").String())
	require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(second, "input.0.content.0.text").String())
	require.Equal(t, "encrypted_content", gjson.GetBytes(second, "input.1.content.0.type").String())
}

func TestOpenAIM3StateSwitchBudgetIsIndependent(t *testing.T) {
	settings := &resilience.Settings{Enabled: true, Budget: resilience.BudgetSettings{Enabled: true, MaxAttempts: 5, SameAccountRetryMax: 1, PreOutputBudgetSeconds: 240}}
	budget := resilience.NewBudget(nil, settings, resilience.KindText, time.Now())
	require.True(t, budget.AllowStateSwitch())
	require.False(t, budget.AllowStateSwitch())
	require.False(t, budget.CapacitySwitchUsed())
}

func TestOpenAIM3AnonymousSlotsAreNeverPersisted(t *testing.T) {
	req := newWebSearchReplayRequest(t)
	store := NewOpenAIWSStateStore(nil)
	svc := &OpenAIGatewayService{openaiWSStateStore: store}
	account := webSearchReplayAccount(false)
	body := []byte(`{"model":"gpt-5.5","input":[{"type":"agent_message","content":[{"type":"encrypted_content","data":"cipher"}]}]}`)
	a := svc.armOpenAIM3(req.c, account, body, "fixture-version")
	err := a.learn(req.ctx, body, []byte(`{"error":{"message":"Encrypted content is invalid for this conversation"}}`), "Encrypted content is invalid for this conversation", http.StatusBadRequest, 0)
	var signal *openAIRequestRepairSignal
	require.ErrorAs(t, err, &signal)
	a.succeeded(req.ctx)
	require.Empty(t, store.GetSessionBadEncryptedSlots(a.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(a.request.session, a.credentialVersion), account.ID))
}

func TestResetOpenAIRepairAttemptRefreshesAttemptProfile(t *testing.T) {
	ctx := resilience.WithRequestState(context.Background(), resilience.NewRequestState())
	state := resilience.StateFrom(ctx)
	firstAccount := webSearchReplayAccount(false)
	start := time.Now().Add(-time.Second)
	state.SetAttemptProfile(resilience.AttemptProfile{AccountID: firstAccount.ID, Model: "old", AttemptStart: start, Warm: true})
	newStart := resetOpenAIRepairAttempt(ctx, firstAccount, "gpt-5.5", true, []byte("body"), true)
	profile := state.AttemptProfile()
	require.True(t, profile.AttemptStart.Equal(newStart))
	require.True(t, profile.AttemptStart.After(start))
	require.True(t, profile.Warm)
	require.Equal(t, len("body"), profile.BodyBytes)

	otherAccount := *firstAccount
	otherAccount.ID++
	resetOpenAIRepairAttempt(ctx, &otherAccount, "gpt-5.5", true, []byte("body"), false)
	require.False(t, state.AttemptProfile().Warm, "warm state does not cross account switches")
}

func TestOpenAIM3SequentialS4AndForwardRebuild(t *testing.T) {
	req := newWebSearchReplayRequest(t)
	svc := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
	account := webSearchReplayAccount(false)
	attempt := svc.armOpenAIM3(req.c, account, []byte(m3TwoItemRequest), "fixture-version")
	body := []byte(m3TwoItemRequest)
	for _, item := range []string{"amsg_one", "amsg_two"} {
		message := "Encrypted content could not be verified for item " + item
		err := attempt.learn(req.ctx, body, nil, message, http.StatusBadRequest, 0)
		var signal *openAIRequestRepairSignal
		require.ErrorAs(t, err, &signal)
		body = signal.next
	}
	require.Len(t, attempt.state.replaced, 2)
	rebuilt := svc.armOpenAIM3(req.c, account, []byte(m3TwoItemRequest), "fixture-version")
	require.Same(t, attempt.state, rebuilt.state)
	err := rebuilt.learn(req.ctx, []byte(m3TwoItemRequest), nil, "Encrypted content could not be verified for item amsg_one", 400, 0)
	var failure *UpstreamFailoverError
	require.ErrorAs(t, err, &failure)
	require.Equal(t, "no_growth", failure.M3Cause)
	other := *account
	other.ID++
	require.Empty(t, svc.armOpenAIM3(req.c, &other, []byte(m3TwoItemRequest), "fixture-version").state.replaced)
}

func TestOpenAIM3SharedBadDoesNotSuppressRequestGrowth(t *testing.T) {
	req := newWebSearchReplayRequest(t)
	store := NewOpenAIWSStateStore(nil)
	svc := &OpenAIGatewayService{openaiWSStateStore: store}
	account := webSearchReplayAccount(false)
	attempt := svc.armOpenAIM3(req.c, account, []byte(m3TwoItemRequest), "fixture-version")
	slots, _, err := openAIM3Slots([]byte(m3TwoItemRequest))
	require.NoError(t, err)
	// Another request learned the same evidence after this request was sent.
	store.MarkSessionBadEncryptedSlots(attempt.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(attempt.request.session, attempt.credentialVersion), account.ID, []openAIBadEncryptedSlot{slots[0].id.openAIBadEncryptedSlot}, time.Hour)
	err = attempt.learn(req.ctx, []byte(m3TwoItemRequest), nil, "Encrypted content could not be verified for item amsg_one", 400, 0)
	var signal *openAIRequestRepairSignal
	require.ErrorAs(t, err, &signal)
	require.Len(t, attempt.state.replaced, 1)
}

func TestOpenAIM3CanonicalDigestAndOpaqueContainers(t *testing.T) {
	first := []byte(`{"input":[{"type":"agent_message","id":"amsg_one","content":[{"type":"encrypted_content","encrypted_content":"<cipher>","n":9007199254740993}]}]}`)
	second := []byte(`{"input":[{"id":"amsg_one","type":"agent_message","content":[{"n":9007199254740993,"encrypted_content":"\u003ccipher\u003e","type":"encrypted_content"}]}]}`)
	left, _, err := openAIM3Slots(first)
	require.NoError(t, err)
	right, _, err := openAIM3Slots(second)
	require.NoError(t, err)
	require.Equal(t, left[0].id, right[0].id)
	changed := strings.Replace(string(second), "9007199254740993", "9007199254740992", 1)
	different, _, err := openAIM3Slots([]byte(changed))
	require.NoError(t, err)
	require.NotEqual(t, left[0].id.digest, different[0].id.digest)
	opaque := []byte(`{"input":[{"type":"function_call","arguments":"{\"type\":\"encrypted_content\"}"},{"type":"function_call_output","call_id":"call_1","output":"[{\"type\":\"encrypted_content\"}]"}]}`)
	slots, _, err := openAIM3Slots(opaque)
	require.NoError(t, err)
	require.Empty(t, slots)
}

func TestOpenAIM3AmbiguousShapesFailClosed(t *testing.T) {
	for _, body := range []string{
		`{"input":[],"input":[]}`,
		`{"input":[{"type":"agent_message","id":"amsg_one","content":{}}]}`,
		`{"input":[{"type":"agent_message","id":"amsg_one","content":[{"type":"encrypted_content","data":"a","data":"b"}]}]}`,
		`{"input":[{"type":"agent_message","id":"amsg_one","content":[{"type":"encrypted_content"}]},{"type":"agent_message","id":"amsg_one","content":[{"type":"encrypted_content"}]}]}`,
	} {
		t.Run(body, func(t *testing.T) {
			req := newWebSearchReplayRequest(t)
			svc := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
			attempt := svc.armOpenAIM3(req.c, webSearchReplayAccount(false), []byte(body), "fixture-version")
			err := attempt.learn(req.ctx, []byte(body), nil, "Encrypted content could not be verified for item amsg_one", 400, 0)
			var failure *UpstreamFailoverError
			require.ErrorAs(t, err, &failure)
			require.Equal(t, "shape", failure.M3Cause)
			require.Empty(t, attempt.state.replaced)
			require.Empty(t, svc.getOpenAIWSStateStore().GetSessionBadEncryptedSlots(attempt.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(attempt.request.session, attempt.credentialVersion), attempt.account.ID))
		})
	}
}

func TestOpenAIM3BadScopeAndExpiry(t *testing.T) {
	store := NewOpenAIWSStateStore(nil).(*defaultOpenAIWSStateStore)
	slot := openAIBadEncryptedSlot{kind: "agent_message", ref: "amsg_one", digest: "digest"}
	require.Equal(t, 1, store.MarkSessionBadEncryptedSlots(encryptedLineageGroup{groupID: 7}, "session", 11, []openAIBadEncryptedSlot{slot}, time.Hour))
	require.Empty(t, store.GetSessionBadEncryptedSlots(encryptedLineageGroup{groupID: 8}, "session", 11))
	require.Empty(t, store.GetSessionBadEncryptedSlots(encryptedLineageGroup{groupID: 7}, "other", 11))
	require.Empty(t, store.GetSessionBadEncryptedSlots(encryptedLineageGroup{groupID: 7}, "session", 12))
	snapshot := store.GetSessionBadEncryptedSlots(encryptedLineageGroup{groupID: 7}, "session", 11)
	delete(snapshot, slot)
	require.Len(t, store.GetSessionBadEncryptedSlots(encryptedLineageGroup{groupID: 7}, "session", 11), 1, "callers cannot mutate the shared Bad set")
	store.sessionBadEncryptedMu.Lock()
	key := openAIBadEncryptedScope{encryptedLineageGroup{groupID: 7}, "session", 11}
	binding := store.sessionBadEncrypted[0][key]
	binding.expiresAt = time.Now().Add(-time.Second)
	store.sessionBadEncrypted[0][key] = binding
	store.sessionBadEncryptedMu.Unlock()
	require.Empty(t, store.GetSessionBadEncryptedSlots(encryptedLineageGroup{groupID: 7}, "session", 11))
}

func TestOpenAIM3BadReferencesAreBoundedAndDetached(t *testing.T) {
	for _, size := range []int{openAIM3MaxRefBytes, openAIM3MaxRefBytes + 1} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			req := newWebSearchReplayRequest(t)
			store := NewOpenAIWSStateStore(nil)
			svc := &OpenAIGatewayService{openaiWSStateStore: store}
			body, err := sjson.Set(m3TwoItemRequest, "input.0.id", "amsg_"+strings.Repeat("x", size-5))
			require.NoError(t, err)
			slots, _, err := openAIM3Slots([]byte(body))
			require.NoError(t, err)
			attempt := svc.armOpenAIM3(req.c, webSearchReplayAccount(false), []byte(body), "fixture-version")
			message := "Encrypted content could not be verified for item " + gjson.Get(body, "input.0.id").String()
			var signal *openAIRequestRepairSignal
			require.ErrorAs(t, attempt.learn(req.ctx, []byte(body), nil, message, 400, 0), &signal)
			require.Equal(t, "input_text", gjson.GetBytes(signal.next, "input.0.content.0.type").String())
			bad := store.GetSessionBadEncryptedSlots(attempt.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(attempt.request.session, attempt.credentialVersion), attempt.account.ID)
			if size > openAIM3MaxRefBytes {
				require.Empty(t, slots[0].id.ref)
				require.Empty(t, bad)
			} else {
				require.Len(t, bad, 1)
				for slot := range bad {
					require.Len(t, slot.ref, size)
					require.Equal(t, slots[0].id.ref, slot.ref)
					require.False(t, unsafe.StringData(slots[0].id.ref) == unsafe.StringData(slot.ref))
				}
			}
		})
	}
	// Also defend the persistence API against a caller retaining a substring.
	store := NewOpenAIWSStateStore(nil)
	body := strings.Repeat("x", 4096) + "amsg_ref"
	ref := body[4096:]
	slot := openAIBadEncryptedSlot{kind: openAIM3AgentMessage, ref: ref, digest: "digest"}
	require.Equal(t, 1, store.MarkSessionBadEncryptedSlots(encryptedLineageGroup{groupID: 1}, "session", 1, []openAIBadEncryptedSlot{slot}, time.Hour))
	for saved := range store.GetSessionBadEncryptedSlots(encryptedLineageGroup{groupID: 1}, "session", 1) {
		require.Len(t, saved.ref, len(ref))
		require.Equal(t, ref, saved.ref)
		require.False(t, unsafe.StringData(ref) == unsafe.StringData(saved.ref))
	}
	slot.ref = strings.Repeat("x", openAIM3MaxRefBytes+1)
	require.Zero(t, store.MarkSessionBadEncryptedSlots(encryptedLineageGroup{groupID: 1}, "session", 1, []openAIBadEncryptedSlot{slot}, time.Hour))
}

func TestOpenAIM3WrappedStatusRoutesOnly400(t *testing.T) {
	for _, status := range []int{400, 401, 403, 413, 429, 500} {
		req := newWebSearchReplayRequest(t)
		account := webSearchReplayAccount(false)
		svc := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
		repair := armOpenAIRequestRepair(req.c, account, nil)
		repair.body = []byte(m3TwoItemRequest)
		repair.m3 = svc.armOpenAIM3(req.c, account, repair.body, "fixture-version")
		next, err, retry := svc.interceptOpenAIM3Failover(req.ctx, req.c, account, nil, nil, &UpstreamFailoverError{StatusCode: status, WrappedStatus: status, ClientMessage: "upstream rejection"})
		if status == 400 {
			require.NoError(t, err)
			require.True(t, retry)
			require.Equal(t, "input_text", gjson.GetBytes(next, "input.0.content.0.type").String())
			require.Equal(t, "input_text", gjson.GetBytes(next, "input.1.content.0.type").String())
			continue
		}
		require.Error(t, err)
		require.False(t, retry)
		require.Empty(t, repair.m3.state.replaced)
	}
}

func TestForwardOpenAIM3Rewritten4xxRepairsFieldsBeforeSwitch(t *testing.T) {
	for _, passthrough := range []bool{false, true} {
		for _, tc := range []struct {
			name     string
			status   int
			payload  string
			m3       bool
			punished int
		}{
			{"shape", 422, `{"error":{"message":"rewritten shape rejected"}}`, true, 0},
			{"credentials", 401, `{"error":{"code":"invalid_api_key","message":"invalid credentials"}}`, false, 1},
			{"context", 400, `{"error":{"code":"context_length_exceeded","message":"Your input exceeds the context window of this model"}}`, false, 0},
		} {
			t.Run(fmt.Sprintf("passthrough=%t/%s", passthrough, tc.name), func(t *testing.T) {
				withResilienceSettings(t, nil)
				req := newWebSearchReplayRequest(t)
				body, err := sjson.SetBytes([]byte(m3TwoItemRequest), "temperature", 0.5)
				require.NoError(t, err)
				upstream := &httpUpstreamRecorder{responses: []*http.Response{
					newOpenAIUpstreamErrorResponse(400, `{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_one"}}`),
					newOpenAIUpstreamErrorResponse(400, `{"error":{"message":"Unsupported parameter: temperature","param":"temperature","code":"unsupported_parameter"}}`),
					newOpenAIUpstreamErrorResponse(tc.status, tc.payload),
				}}
				svc := newOpenAIImageGenerationControlTestService(upstream)
				svc.cfg.JWT.Secret = "m10-fixture-secret"
				repo := &countTokensRuntimeStateRepo{}
				svc.rateLimitService = NewRateLimitService(repo, nil, &config.Config{}, nil, nil)
				account := webSearchReplayAccount(passthrough)
				account.Credentials["pool_mode"] = false
				_, err = svc.Forward(req.ctx, req.c, account, body)
				var failure *UpstreamFailoverError
				if tc.m3 {
					require.ErrorAs(t, err, &failure)
					require.Equal(t, OpenAIStateRepairReason, failure.Reason)
					require.Equal(t, "rewritten_4xx", failure.M3Cause)
				} else if tc.punished > 0 {
					if passthrough {
						require.Error(t, err)
						require.NotErrorAs(t, err, &failure)
					} else {
						require.ErrorAs(t, err, &failure)
						require.NotEqual(t, OpenAIStateRepairReason, failure.Reason)
						require.Equal(t, http.StatusUnauthorized, failure.StatusCode)
					}
				} else {
					require.Error(t, err)
					require.NotErrorAs(t, err, &failure)
					require.Equal(t, http.StatusBadRequest, req.rec.Code)
					require.Contains(t, req.rec.Body.String(), "Your input exceeds the context window")
				}
				require.Equal(t, tc.punished, repo.tempUnschedCalls)
				require.Zero(t, repo.setErrorCalls)
				require.Len(t, upstream.bodies, 3)
				require.False(t, gjson.GetBytes(upstream.bodies[2], "temperature").Exists())
				require.Equal(t, "input_text", gjson.GetBytes(upstream.bodies[2], "input.0.content.0.type").String())
			})
		}
	}
}

func TestOpenAIM3RewrittenFallbackPreservesRequestErrors(t *testing.T) {
	for _, tc := range []struct {
		status  int
		payload string
		want    bool
	}{
		{400, `{"error":{"message":"shape rejected"}}`, true},
		{422, `{"error":{"message":"shape rejected"}}`, true},
		{401, `{"error":{"code":"invalid_api_key"}}`, false},
		{403, `{"error":{"message":"forbidden"}}`, false},
		{404, `{"error":{"message":"not found"}}`, false},
		{429, `{"error":{"message":"rate limited"}}`, false},
		{400, `{"error":{"code":"context_length_exceeded"}}`, false},
		{422, `{"error":{"code":"content_policy_violation"}}`, false},
		{400, `{"error":{"code":"cyber_policy"}}`, false},
	} {
		t.Run(fmt.Sprintf("%d/%s", tc.status, tc.payload), func(t *testing.T) {
			req := newWebSearchReplayRequest(t)
			svc := &OpenAIGatewayService{}
			account := webSearchReplayAccount(false)
			r := armOpenAIRequestRepair(req.c, account, nil)
			r.m3 = svc.armOpenAIM3(req.c, account, []byte(m3TwoItemRequest), "fixture-version")
			r.m3.state.replaced[openAIM3SlotID{}] = struct{}{}
			message := extractUpstreamErrorMessage([]byte(tc.payload))
			err := r.m3.afterLocalRepairs(req.ctx, nil, []byte(tc.payload), message, tc.status, 0)
			require.Equal(t, tc.want, err != nil)
			deferred := deferOpenAIM3ToForward(req.c, account, []byte(tc.payload), message, tc.status, 0)
			require.Equal(t, tc.want, deferred != nil)
		})
	}
}

func TestForwardOpenAIM3PassthroughInbandFieldRepairScope(t *testing.T) {
	for _, tc := range []struct {
		name        string
		passthrough bool
		m3Replay    bool
		wrapped     bool
		repairs     bool
	}{
		{"native baseline", false, false, false, true},
		{"passthrough ordinary rejection", true, false, false, false},
		{"passthrough M3 derived request", true, true, false, true},
		{"passthrough wrapped 400", true, false, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			withResilienceSettings(t, nil)
			req := newWebSearchReplayRequest(t)
			body, err := sjson.Set(m3TwoItemRequest, "temperature", 0.5)
			require.NoError(t, err)
			var responses []*http.Response
			if tc.m3Replay {
				responses = append(responses, newOpenAIUpstreamErrorResponse(400, `{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_one"}}`))
			}
			payload := `{"type":"response.failed","response":{"error":{"code":"unsupported_parameter","param":"temperature","message":"Unsupported parameter: temperature"}}}`
			if tc.wrapped {
				payload = `{"type":"response.failed","response":{"error":{"type":"upstream_error","code":"400","status_code":400,"message":"Unsupported parameter: temperature"}},"upstream_body":{"error":{"code":"unsupported_parameter","param":"temperature","message":"Unsupported parameter: temperature"}}}`
			}
			responses = append(responses, requestRepairFailedStream(payload), webSearchSuccessStream("resp_field_repaired"))
			upstream := &httpUpstreamRecorder{responses: responses}
			svc := newOpenAIImageGenerationControlTestService(upstream)
			svc.cfg.JWT.Secret = "m10-fixture-secret"
			_, err = svc.Forward(req.ctx, req.c, webSearchReplayAccount(tc.passthrough), []byte(body))
			if tc.repairs {
				require.NoError(t, err)
				wantRequests := 2
				if tc.m3Replay {
					wantRequests++
				}
				require.Len(t, upstream.bodies, wantRequests)
				last := upstream.bodies[wantRequests-1]
				require.False(t, gjson.GetBytes(last, "temperature").Exists())
				if tc.m3Replay {
					require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(last, "input.0.content.0.text").String())
				}
			} else {
				require.Error(t, err)
				require.Len(t, upstream.bodies, 1)
				require.True(t, gjson.GetBytes(upstream.bodies[0], "temperature").Exists())
				require.NotContains(t, req.rec.Body.String(), "resp_field_repaired")
			}
		})
	}
}

func TestOpenAIM3ReplayFirstOutputWindowUsesRemainingBudget(t *testing.T) {
	withResilienceSettings(t, nil)
	settings := resilience.Current()
	state := resilience.NewRequestState()
	ctx := resilience.WithRequestState(context.Background(), state)
	budgetStart := time.Now().Add(-225 * time.Second)
	state.SetBudget(resilience.NewBudget(ctx, settings, resilience.KindText, budgetStart))
	account := webSearchReplayAccount(false)
	state.SetAttemptProfile(resilience.AttemptProfile{AccountID: account.ID, AttemptStart: budgetStart, Warm: false})
	attemptStart := resetOpenAIRepairAttempt(ctx, account, "gpt-5.5", true, []byte("body"), true)
	window := (&OpenAIGatewayService{}).openAIFirstOutputTimeoutFor(ctx, account.ID, "gpt-5.5", "", attemptStart)
	require.Positive(t, window)
	require.LessOrEqual(t, window, 15*time.Second)
	require.Greater(t, window, 14*time.Second)
	require.True(t, attemptStart.Add(window).After(time.Now()), "replay does not inherit the previous attempt's expired deadline")
}

func TestOpenAIM3Wrapped400LocalRepairsRetainEvidence(t *testing.T) {
	for _, compact := range []bool{false, true} {
		req := newWebSearchReplayRequest(t)
		account := webSearchReplayAccount(false)
		svc := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
		repair := armOpenAIRequestRepair(req.c, account, nil)
		repair.body = []byte(m3TwoItemRequest)
		repair.m3 = svc.armOpenAIM3(req.c, account, repair.body, "fixture-version")
		payload := []byte(`{"error":{"message":"response protection is unavailable"}}`)
		message := "response protection is unavailable"
		if compact {
			req.c.Request.URL.Path = "/v1/responses/compact"
			payload = []byte(`{"error":{"code":"model_not_found","message":"model not found"}}`)
			message = "model not found"
			var localSignal *openAICompactFallbackSignal
			require.ErrorAs(t, newOpenAICompactFallbackSignal(req.c, payload, message, http.StatusBadRequest), &localSignal)
			require.Equal(t, http.StatusBadRequest, localSignal.wrappedStatus)
			require.Nil(t, newOpenAICompactFallbackSignal(req.c, payload, message, http.StatusForbidden))
		}
		next, err, retry := svc.interceptOpenAIM3Failover(req.ctx, req.c, account, nil, nil, &UpstreamFailoverError{StatusCode: 400, WrappedStatus: 400, ClientMessage: message, ResponseBody: payload})
		if compact {
			var signal *openAICompactFallbackSignal
			require.ErrorAs(t, err, &signal)
			require.Equal(t, 400, signal.wrappedStatus)
			// The account has no compact fallback; the same evidence reaches M3.
			err = openAIM3AfterLocalRepairExhausted(req.ctx, req.c, signal.payload, signal.message, http.StatusBadRequest, signal.wrappedStatus)
			var repairSignal *openAIRequestRepairSignal
			require.ErrorAs(t, err, &repairSignal)
			next, retry = repairSignal.next, true
		} else {
			require.NoError(t, err)
		}
		require.True(t, retry)
		require.Equal(t, "input_text", gjson.GetBytes(next, "input.0.content.0.type").String())
		require.Empty(t, svc.getOpenAIWSStateStore().GetSessionBadEncryptedSlots(repair.m3.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(repair.m3.request.session, repair.m3.credentialVersion), account.ID), "batch evidence waits for complete replay success")
	}
}

func TestOpenAIWebSearchSignalCarriesWrapped400ToM3(t *testing.T) {
	req := newWebSearchReplayRequest(t)
	account := webSearchReplayAccount(false)
	svc := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
	repair := armOpenAIRequestRepair(req.c, account, nil)
	repair.body = []byte(m3TwoItemRequest)
	repair.m3 = svc.armOpenAIM3(req.c, account, repair.body, "fixture-version")
	webSearch := &openAIWebSearchReplay{accountID: account.ID, declared: true}
	req.c.Set(openAIWebSearchReplayContextKey, webSearch)
	message := "response protection is unavailable; Encrypted content could not be verified for item amsg_one"
	wrappedBody := []byte(`{"type":"response.failed","response":{"error":{"type":"upstream_error","code":"400","status_code":400,"message":"` + message + `"}}}`)
	signalErr := newOpenAIWebSearchReplaySignal(req.c, account, wrappedBody, message, http.StatusBadRequest)
	require.Nil(t, newOpenAIWebSearchReplaySignal(req.c, account, wrappedBody, message, http.StatusForbidden))
	var signal *openAIWebSearchReplaySignal
	require.ErrorAs(t, signalErr, &signal)
	next, err := svc.openAIWebSearchReplayAfterSignal(req.ctx, req.c, account, webSearch, repair.body, nil, signalErr)
	require.NoError(t, err)
	require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(next, "input.0.content.0.text").String())
	require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(next, "input.1.content.0.text").String())
}

func TestOpenAIM3FirstStateRefusalAfterWebSearchRepair(t *testing.T) {
	req := newWebSearchReplayRequest(t)
	account := webSearchReplayAccount(false)
	svc := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
	repair := armOpenAIRequestRepair(req.c, account, nil)
	repair.body = []byte(m3TwoItemRequest)
	repair.m3 = svc.armOpenAIM3(req.c, account, repair.body, "fixture-version")
	webSearch := &openAIWebSearchReplay{accountID: account.ID, declared: true}
	req.c.Set(openAIWebSearchReplayContextKey, webSearch)
	message := "response protection is unavailable; Encrypted content could not be verified for item amsg_one"
	payload := []byte(`{"error":{"code":"invalid_encrypted_content","message":"` + message + `"}}`)
	signalErr := newOpenAIWebSearchReplaySignal(req.c, account, payload, message, 0)
	next, err := svc.openAIWebSearchReplayAfterSignal(req.ctx, req.c, account, webSearch, repair.body, nil, signalErr)
	require.NoError(t, err)
	require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(next, "input.0.content.0.text").String())
	require.Equal(t, "encrypted_content", gjson.GetBytes(next, "input.1.content.0.type").String())
	require.Empty(t, req.session.failures)
}

func TestForwardOpenAIM3ContinuesAfterWebSearchRepairExhaustion(t *testing.T) {
	for _, tc := range []struct {
		name        string
		passthrough bool
		streamError bool
	}{
		{name: "native stream", streamError: true},
		{name: "passthrough HTTP", passthrough: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			withResilienceSettings(t, func(s *resilience.Settings) { s.Budget.MaxAttempts = 10 })
			resetWebSearchDeclarations(t)
			req := newWebSearchReplayRequest(t)
			body, err := sjson.SetRawBytes([]byte(m3TwoItemRequest), "input.2", []byte(`{"type":"web_search_call","id":"ws_old","status":"completed","action":{"type":"search","query":"history"}}`))
			require.NoError(t, err)
			first := `{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_one"}}`
			second := `{"error":{"code":"invalid_encrypted_content","message":"response protection is unavailable; Encrypted content could not be verified for item amsg_two"}}`
			reject := func(id, payload string) *http.Response {
				if tc.streamError {
					failed, err := sjson.Set(`{"type":"response.failed","response":`+payload+`}`, "response.id", id)
					require.NoError(t, err)
					created := fmt.Sprintf("event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":%q,\"status\":\"in_progress\"}}\n\n", id)
					return &http.Response{
						StatusCode: http.StatusOK,
						Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
						Body:       io.NopCloser(strings.NewReader(created + "event: response.failed\ndata: " + failed + "\n\n")),
					}
				}
				payload, err := sjson.Set(payload, "id", id)
				require.NoError(t, err)
				return newOpenAIUpstreamErrorResponse(http.StatusBadRequest, payload)
			}
			failedIDs := []string{"resp_m3_failed_first", "resp_m3_failed_declaration", "resp_m3_failed_second"}
			upstream := &httpUpstreamRecorder{responses: []*http.Response{
				reject(failedIDs[0], first), reject(failedIDs[1], second), reject(failedIDs[2], second), webSearchSuccessStream("resp_m3_web_search"),
			}}
			svc := newOpenAIImageGenerationControlTestService(upstream)
			svc.cfg.JWT.Secret = "m10-fixture-secret"
			_, err = svc.Forward(req.ctx, req.c, webSearchReplayAccount(tc.passthrough), body)
			require.NoError(t, err)
			require.Len(t, upstream.bodies, 4, "one M3 item, bounded declaration repair, then the second M3 item")
			require.Equal(t, "input_text", gjson.GetBytes(upstream.bodies[1], "input.0.content.0.type").String())
			require.Equal(t, "encrypted_content", gjson.GetBytes(upstream.bodies[2], "input.1.content.0.type").String())
			require.True(t, gjsonToolsContainWebSearch(gjson.GetBytes(upstream.bodies[2], "tools")))
			require.Equal(t, "[encrypted content omitted]", gjson.GetBytes(upstream.bodies[3], "input.1.content.0.text").String())
			require.Equal(t, "amsg_two", gjson.GetBytes(upstream.bodies[3], "input.1.id").String())
			output := req.rec.Body.String()
			require.Contains(t, output, "hello")
			createdCount := 0
			forEachOpenAISSEFrame(output, func(event string, payload []byte) {
				if event == "response.created" {
					createdCount++
					require.Equal(t, "resp_m3_web_search", gjson.GetBytes(payload, "response.id").String())
				}
				require.NotEqual(t, "response.failed", event)
			})
			require.Equal(t, 1, createdCount, "only the accepted attempt's created frame is delivered")
			for _, id := range failedIDs {
				require.NotContains(t, output, id)
			}
			require.NotContains(t, output, "invalid_encrypted_content")
			require.Empty(t, req.session.failures)
		})
	}
}

func TestOpenAIM3WebSearchExhaustionDoesNotInvent4xx(t *testing.T) {
	for _, status := range []int{http.StatusTooManyRequests, http.StatusInternalServerError} {
		req := newWebSearchReplayRequest(t)
		account := webSearchReplayAccount(false)
		svc := newOpenAIImageGenerationControlTestService(&httpUpstreamRecorder{})
		repair := armOpenAIRequestRepair(req.c, account, nil)
		repair.body = []byte(m3TwoItemRequest)
		repair.m3 = svc.armOpenAIM3(req.c, account, repair.body, "fixture-version")
		slots, _, err := openAIM3Slots(repair.body)
		require.NoError(t, err)
		repair.m3.state.replaced[slots[0].id] = struct{}{}
		_, err = svc.openAIWebSearchReplayDecide(req.ctx, req.c, account, &openAIWebSearchReplay{accountID: account.ID, declared: true}, repair.body, status, "", nil, "response protection is unavailable")
		var failure *UpstreamFailoverError
		require.ErrorAs(t, err, &failure)
		require.Equal(t, OpenAIWebSearchHistoryRejectedReason, failure.Reason)
	}
}

func TestOpenAIM3AvoidancePreservesHealthAndRejectsFailedLastResort(t *testing.T) {
	withResilienceSettings(t, nil)
	store := newMemResilienceStore()
	cache := &atomicStickyTestCache{bindings: make(map[string]int64)}
	until := time.Now().Add(45 * time.Second)
	account := Account{ID: 71, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Status: StatusActive, Schedulable: true, Concurrency: 1, RateLimitResetAt: &until}
	svc := &OpenAIGatewayService{
		accountRepo: openAIGroupListingRepo{schedulerTestOpenAIAccountRepo{accounts: []Account{account}}},
		cache:       cache, cfg: &config.Config{},
		concurrencyService: NewConcurrencyService(schedulerTestConcurrencyCache{}),
		resilience:         NewResilienceService(nil, store),
	}
	groupID, session := int64(9), "v2:m3-session"
	key := svc.openAISessionCacheKey(session)
	cache.bindings[key] = account.ID
	state := resilience.NewRequestState()
	ctx := resilience.WithRequestState(context.Background(), state)
	svc.AvoidOpenAIStateAccount(ctx, groupID, session, account.ID)
	avoided, err := store.SessionAvoid(ctx, groupID, session)
	require.NoError(t, err)
	require.Contains(t, avoided, account.ID)
	require.True(t, state.Avoided(account.ID))
	require.NotContains(t, cache.bindings, key, "the failed owner is removed")
	failures, err := store.SessionFailures(ctx, groupID, session)
	require.NoError(t, err)
	require.Empty(t, failures, "state refusal must not advance the session failure streak")

	cache.bindings[key] = account.ID + 1
	svc.AvoidOpenAIStateAccount(ctx, groupID, session, account.ID)
	require.Equal(t, account.ID+1, cache.bindings[key], "a concurrent replacement owner survives")
	failedAccountIDs := map[int64]struct{}{account.ID: {}}
	selection := svc.resilienceOpenAILastResort(ctx, OpenAIAccountScheduleRequest{
		GroupID: &groupID, Platform: PlatformOpenAI, SessionHash: session, RequestedModel: "gpt-5.5", ExcludedIDs: failedAccountIDs,
	}, avoided)
	require.Nil(t, selection, "last resort cannot return an account already failed in this request")
}
