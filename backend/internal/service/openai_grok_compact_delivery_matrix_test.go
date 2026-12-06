//go:build unit

package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestGrokCompactDeliveryMatrix(t *testing.T) {
	const reasoning = `{"id":"item_a","type":"reasoning","encrypted_content":"fixture-artifact"}`
	const failure = `"error":{"code":"invalid_request_error","type":"invalid_request_error","message":"fixture-provider-failure"}`
	fixtures := []struct {
		name, status, event, fields, output, reason string
	}{
		{"completed", "completed", "completed", "", reasoning, ""},
		{"failed", "failed", "failed", "," + failure, reasoning, "upstream_failed"},
		{"incomplete", "incomplete", "incomplete", `,"incomplete_details":{"reason":"max_output_tokens"}`, reasoning, "upstream_incomplete"},
		{"cancelled", "cancelled", "cancelled", `,"cancellation_details":{"reason":"fixture-provider-cancel"}`, reasoning, "upstream_failed"},
		{"canceled", "canceled", "canceled", `,"cancel_reason":"fixture-provider-cancel"`, reasoning, "upstream_failed"},
		{"missing-status", "", "completed", "", reasoning, "missing_status"},
		{"contradictory", "completed", "completed", `,"incomplete_details":{"reason":"max_output_tokens"}`, reasoning, "missing_status"},
		{"empty-output", "completed", "completed", "", "", "no_artifact"},
		{"incomplete-item", "completed", "completed", "", strings.ReplaceAll(reasoning, `"type":"reasoning"`, `"type":"reasoning","status":"incomplete"`), "no_artifact"},
		{"summary-only", "completed", "completed", "", `{"type":"message","content":[{"type":"output_text","text":"summary"}]}`, "no_artifact"},
		{"multi-reasoning", "completed", "completed", "", reasoning + "," + strings.ReplaceAll(strings.ReplaceAll(reasoning, "item_a", "item_b"), "fixture-artifact", "fixture-last"), ""},
	}
	snapshot := os.Getenv("GROK_COMPACT_COMPARE") != ""
	for _, fixture := range fixtures {
		for _, carrier := range []string{"json", "sse"} {
			for _, streaming := range []bool{false, true} {
				for _, mode := range []resilience.GrokCompactFailedStatusMode{resilience.GrokCompactLegacyCompleted, resilience.GrokCompactAsUpstream} {
					for _, group := range []bool{false, true} {
						t.Run(fmt.Sprintf("%s/%s/stream=%t/%s/group=%t", fixture.name, carrier, streaming, mode, group), func(t *testing.T) {
							state, recorder := grokCompactDeliveryState(mode, group)
							c, rec := newCompactBridgeTestContext(t, streaming)
							c.Request = c.Request.WithContext(state)
							upstream := fmt.Sprintf(`{"id":"resp_fixture","object":"response","created_at":1,"output":[%s],"usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}%s`, fixture.output, fixture.fields)
							if fixture.status != "" {
								upstream += fmt.Sprintf(`,"status":%q`, fixture.status)
							}
							upstream += "}"
							media := "application/json"
							if carrier == "sse" {
								media = "text/event-stream"
								upstream = fmt.Sprintf("data: {\"type\":\"response.%s\",\"response\":%s}\n\n", fixture.event, upstream)
							}
							resp := &http.Response{
								StatusCode: http.StatusOK,
								Header:     http.Header{"Content-Type": {media}, "X-Codex-Turn-State": {"fixture-turn"}},
								Body:       io.NopCloser(strings.NewReader(upstream)),
							}
							uuid.SetRand(bytes.NewReader(bytes.Repeat([]byte{0x4d}, 256)))
							defer uuid.SetRand(nil)
							svc, account := grokCompactDeliveryService(resp)
							_, err := svc.forwardGrokResponses(state, c, account, []byte(grokCompactFixtureRequest), "grok", false, time.Now())
							header := rec.Result().Header
							body := rec.Body.String()
							if snapshot {
								if mode == resilience.GrokCompactLegacyCompleted {
									fmt.Printf("GROK-COMPARE %s written=%t status=%d headers=%v body=%x err=%v\n", t.Name(), c.Writer.Written(), rec.Code, header, sha256.Sum256([]byte(body)), err)
								}
								return
							}
							if mode == resilience.GrokCompactLegacyCompleted {
								return
							}
							if carrier == "sse" && strings.HasPrefix(fixture.status, "cancel") {
								var failover *UpstreamFailoverError
								require.True(t, errors.As(err, &failover))
								require.Equal(t, http.StatusBadGateway, failover.StatusCode)
								require.False(t, c.Writer.Written())
								require.Empty(t, body)
								return
							}

							if fixture.reason == "" {
								require.NoError(t, err)
							} else {
								require.Error(t, err)
								require.NotContains(t, err.Error(), "fixture-provider")
								require.NotContains(t, c.GetString(OpsUpstreamErrorMessageKey), "fixture-provider")
								require.Equal(t, err.Error(), c.GetString(OpsProjectedFailureKey))
							}
							records, recordErr := recorder.JSON()
							require.NoError(t, recordErr)
							require.Empty(t, gjson.GetBytes(records, "shadow").Array())
							if fixture.reason != "" {
								require.Equal(t, fixture.reason, gjson.GetBytes(records, "actions.0.reason").String())
							}
							require.Equal(t, "fixture-turn", header.Get("X-Codex-Turn-State"))
							if streaming {
								require.Equal(t, "text/event-stream", header.Get("Content-Type"))
								require.Equal(t, 200, rec.Code)
								events := parseCompactBridgeSSE(t, body)
								require.Equal(t, "response.created", events[0][0])
								for i, evt := range events {
									require.Equal(t, int64(i), gjson.Get(evt[1], "sequence_number").Int())
								}
								terminal := events[len(events)-1]
								require.Equal(t, "resp_fixture", gjson.Get(terminal[1], "response.id").Str)
								require.Equal(t, "resp_fixture", gjson.Get(events[0][1], "response.id").Str)
								if fixture.reason == "" {
									require.Len(t, events, 3)
									require.Equal(t, "response.completed", terminal[0])
									require.Equal(t, "compaction", gjson.Get(events[1][1], "item.type").Str)
								} else {
									require.Len(t, events, 2)
									want := "response.failed"
									if fixture.status == "incomplete" {
										want = "response.incomplete"
									}
									require.Equal(t, want, terminal[0])
								}
								if strings.HasPrefix(fixture.status, "cancel") {
									require.Equal(t, fixture.status, gjson.Get(terminal[1], "response.status").Str)
									require.Equal(t, "fixture-provider-cancel", gjson.Get(terminal[1], "response.error.message").Str)
								}
							} else {
								require.Equal(t, "application/json; charset=utf-8", header.Get("Content-Type"))
								if fixture.reason == "" {
									require.Equal(t, 200, rec.Code)
									require.Equal(t, "compaction", gjson.Get(body, "output.0.type").Str)
								} else {
									require.Equal(t, 502, rec.Code)
									require.NotEmpty(t, gjson.Get(body, "error.message").Str)
									require.False(t, gjson.Get(body, "output").Exists())
								}
							}
							if fixture.name == "multi-reasoning" {
								require.Contains(t, body, "fixture-last")
								require.NotContains(t, body, "fixture-artifact")
								require.Equal(t, "grok_compact_truncated", gjson.GetBytes(records, "actions.0.action").Str)
							}
							if dir := os.Getenv("GROK_COMPACT_SDK_FIXTURES"); dir != "" && !group && carrier == "sse" {
								format := "json"
								if streaming {
									format = "sse"
								}
								require.NoError(t, os.WriteFile(filepath.Join(dir, fixture.name+"."+format), []byte(body), 0600))
							}
						})
					}
				}
			}
		}
	}
}

const grokCompactFixtureRequest = `{"model":"grok","input":[{"id":"cmp_previous","type":"compaction","encrypted_content":"fixture-previous"}]}`

func grokCompactDeliveryState(mode resilience.GrokCompactFailedStatusMode, group bool) (context.Context, *opaquestate.Recorder) {
	old := *resilience.Current()
	settings := resilience.Defaults()
	if group {
		settings.EncryptedState.GroupOverrides = map[int64]resilience.EncryptedStateOverride{71: {GrokCompactFailedStatus: &mode}}
	} else {
		settings.EncryptedState.GrokCompactFailedStatus = mode
	}
	resilience.Publish(settings)
	state := resilience.NewRequestState()
	resilience.Publish(old)
	state.SetGroup(71)
	ctx := resilience.WithRequestState(context.Background(), state)
	recorder := opaquestate.NewRecorder()
	turn, _ := state.BeginOpaqueTurn(recorder, opaquestate.TenantDigester{})
	return resilience.WithOpaqueTurn(ctx, turn), recorder
}

func grokCompactDeliveryService(resp *http.Response) (*OpenAIGatewayService, *Account) {
	svc := newCompactBridgeTestService()
	svc.httpUpstream = &httpUpstreamRecorder{resp: resp}
	account := &Account{ID: 1, Type: AccountTypeAPIKey, Platform: PlatformGrok,
		Credentials: map[string]any{"api_key": "fixture-key", "base_url": "https://upstream.example/v1"}}
	return svc, account
}

func grokReplayResponse(status int, media, body string) *http.Response {
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Content-Type": {media}},
		Body:       io.NopCloser(strings.NewReader(body)),
	}
}

func TestPrepareGrokCompactUpstreamResponseRequiresOneArrayCheckpoint(t *testing.T) {
	for _, tc := range []struct {
		name, output, wantReason string
	}{
		{"non-array output", `{"type":"compaction","encrypted_content":"cipher"}`, "no_artifact"},
		{"summary alias", `[{"type":"compaction_summary","encrypted_content":"cipher"}]`, ""},
		{"padded alias", `[{"type":" compaction_summary","encrypted_content":"cipher"}]`, "no_artifact"},
		{"two aliases", `[{"type":"compaction","encrypted_content":"one"},{"type":"compaction_summary","encrypted_content":"two"}]`, "no_artifact"},
		{"incomplete alias", `[{"type":"compaction_summary","status":"incomplete","encrypted_content":"cipher"}]`, "no_artifact"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := `{"id":"resp_fixture","status":"completed","output":` + tc.output + `}`
			got, reason, _ := prepareGrokCompactUpstreamResponse(http.StatusOK, []byte(body))
			if tc.wantReason == "" {
				require.True(t, reason.IsZero())
				require.Equal(t, `compaction_summary`, gjson.GetBytes(got, "output.0.type").String())
			} else {
				require.Equal(t, tc.wantReason, reason.String())
			}
		})
	}
}

func TestGrokCompactDeliveryUsesFinalCheckpointArray(t *testing.T) {
	const one = `{"id":"cmp_one","type":"compaction","encrypted_content":"one"}`
	const alias = `{"id":"cmp_two","type":"compaction_summary","encrypted_content":"two"}`
	for _, tc := range []struct {
		name, id, output, done, artifact string
	}{
		{"object-output", `"R"`, one, "", ""},
		{"summary-alias", `"R"`, "[" + alias + "]", "", "compaction_summary"},
		{"duplicate-alias", `"R"`, "[" + one + "," + alias + "]", "", ""},
		{"done-only", `"R"`, "[]", one, "compaction"},
		{"numeric-id", "1", "[" + one + "]", "", "compaction"},
	} {
		for _, carrier := range []string{"json", "sse"} {
			if carrier == "json" && tc.done != "" {
				continue
			}
			for _, streaming := range []bool{false, true} {
				t.Run(fmt.Sprintf("%s/%s/stream=%t", tc.name, carrier, streaming), func(t *testing.T) {
					upstream := fmt.Sprintf(`{"id":%s,"status":"completed","output":%s}`, tc.id, tc.output)
					media := "application/json"
					if carrier == "sse" {
						media = "text/event-stream"
						upstream = "data: {\"type\":\"response.completed\",\"response\":" + upstream + "}\n\n"
						if tc.done != "" {
							upstream = opaqueMergeItemEvent("done", tc.done, `,"response_id":"R","output_index":0`) + upstream
						}
					}
					ctx, _ := grokCompactDeliveryState(resilience.GrokCompactAsUpstream, true)
					c, wire := newCompactBridgeTestContext(t, streaming)
					c.Request = c.Request.WithContext(ctx)
					svc, account := grokCompactDeliveryService(grokReplayResponse(http.StatusOK, media, upstream))
					_, err := svc.forwardGrokResponses(ctx, c, account, []byte(grokCompactFixtureRequest), "grok", false, time.Now())
					if tc.artifact == "" {
						require.Error(t, err)
					} else {
						require.NoError(t, err)
					}
					body := wire.Body.String()
					format := "json"
					if streaming {
						format = "sse"
						events := parseCompactBridgeSSE(t, body)
						created := gjson.Get(events[0][1], "response.id")
						terminal := events[len(events)-1]
						require.Equal(t, "response.created", events[0][0])
						require.Equal(t, gjson.String, created.Type)
						require.Equal(t, created.Raw, gjson.Get(terminal[1], "response.id").Raw)
						if tc.artifact == "" {
							require.Equal(t, "response.failed", terminal[0])
						} else {
							require.Equal(t, "response.completed", terminal[0])
							require.Equal(t, tc.artifact, gjson.Get(events[1][1], "item.type").Str)
						}
					} else if tc.artifact == "" {
						require.Equal(t, http.StatusBadGateway, wire.Code)
					} else {
						require.Equal(t, http.StatusOK, wire.Code)
						require.Equal(t, tc.artifact, gjson.Get(body, "output.0.type").Str)
					}
					if dir := os.Getenv("GROK_COMPACT_SDK_FIXTURES"); dir != "" {
						require.NoError(t, os.WriteFile(filepath.Join(dir, tc.name+"-"+carrier+"."+format), []byte(body), 0600))
					}
				})
			}
		}
	}
}

func TestGrokCompactReplayPreservesCiphertextWhitespace(t *testing.T) {
	const cipher = "  fixture-cipher \t"
	request := []byte(`{"input":[{"id":"cmp_fixture","type":"compaction","encrypted_content":"  fixture-cipher \t"}]}`)
	converted, err := convertOpenAICompactInputsForGrok(request)
	require.NoError(t, err)
	require.Equal(t, "reasoning", gjson.GetBytes(converted, "input.0.type").String())
	require.Equal(t, cipher, gjson.GetBytes(converted, "input.0.encrypted_content").String())
}

func TestGrokCompactCancellationBridgeFixtures(t *testing.T) {
	fixtures := os.Getenv("GROK_COMPACT_SDK_FIXTURES")
	for _, tc := range []struct {
		status, details string
	}{
		{"canceled", `"cancel_reason":"fixture-provider-cancel"`},
		{"cancelled", `"cancellation_details":{"reason":"fixture-provider-cancel"}`},
	} {
		body := []byte(fmt.Sprintf(`{"id":"resp_fixture","status":%q,"output":[],%s}`, tc.status, tc.details))
		for _, clientStream := range []bool{false, true} {
			c, wire := newCompactBridgeTestContext(t, clientStream)
			ctx, _ := grokCompactDeliveryState(resilience.GrokCompactAsUpstream, false)
			c.Request = c.Request.WithContext(ctx)
			svc, account := grokCompactDeliveryService(nil)
			resp := &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"application/json"}}}
			err := svc.writeGrokCompactUpstreamFailure(resp, c, account, body, opaquestate.ReasonUpstreamFailed)
			require.Error(t, err)
			if clientStream {
				events := parseCompactBridgeSSE(t, wire.Body.String())
				require.Equal(t, "response.created", events[0][0])
				require.Equal(t, "response.failed", events[len(events)-1][0])
				require.Equal(t, tc.status, gjson.Get(events[len(events)-1][1], "response.status").String())
				require.Equal(t, "fixture-provider-cancel", gjson.Get(events[len(events)-1][1], "response.error.message").String())
				if fixtures != "" {
					require.NoError(t, os.WriteFile(filepath.Join(fixtures, tc.status+".sse"), wire.Body.Bytes(), 0600))
				}
			} else {
				require.Equal(t, http.StatusBadGateway, wire.Code)
				require.NotEmpty(t, gjson.Get(wire.Body.String(), "error.message").String())
				if fixtures != "" {
					require.NoError(t, os.WriteFile(filepath.Join(fixtures, tc.status+".json"), wire.Body.Bytes(), 0600))
				}
			}
		}
	}
}
