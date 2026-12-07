//go:build unit

package service

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

type compactionFixtureCache struct {
	stubGatewayCache
	state                        string
	readErr, writeErr            bool
	refreshMissing, storeMissing bool
	grant                        int
	writes, uses                 int
	lastKey                      string
	seedOldEvidence              bool
	acceptFirst                  bool
}

var errCompactionFixtureRedis = errors.New("fixture Redis unavailable")

func (s *compactionFixtureCache) GetCompactionNotice(_ context.Context, key string) (string, error) {
	s.lastKey = key
	if s.readErr {
		return "", errCompactionFixtureRedis
	}
	return s.state, nil
}

func (s *compactionFixtureCache) RecordCompactionNotice(_ context.Context, key, state string, _ time.Duration, _ time.Time) error {
	s.lastKey = key
	if s.writeErr {
		return errCompactionFixtureRedis
	}
	s.writes++
	s.state = state
	return nil
}

func (s *compactionFixtureCache) RefreshCompactionNotice(_ context.Context, key string, _ time.Duration) (bool, error) {
	s.lastKey = key
	if s.writeErr {
		return false, errCompactionFixtureRedis
	}
	s.writes++
	return !s.refreshMissing && s.state == "informed", nil
}

func (s *compactionFixtureCache) TakeLossyGrantUse(_ context.Context, _ resilience.LossyGrant) (bool, error) {
	if s.readErr || s.writeErr {
		return false, errCompactionFixtureRedis
	}
	if s.grant == 0 {
		return false, nil
	}
	s.grant--
	s.uses++
	return true, nil
}

type compactionFixtureRun struct {
	Send          []string
	Credentials   []string
	Status        int
	Header        http.Header
	Client, Error string
	Attempts      int
	Failures      []resilience.Category
	Negative      []string
	Actions       []opaquestate.Action
	Shadow        []opaquestate.Shadow
	Origin        []opaquestate.OriginClue
	Assignments   []opaquestate.Assignment
}

func runCompactionFixture(t *testing.T, cache *compactionFixtureCache, body, payload, session, route string, exhausted, committed bool) compactionFixtureRun {
	t.Helper()
	digester, err := opaquestate.NewDigester([]byte("fixture-notice-secret"))
	require.NoError(t, err)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	st := resilience.NewRequestState()
	st.SetGroup(18)
	budget := resilience.NewBudget(context.Background(), resilience.Current(), resilience.KindText, time.Now())
	st.SetBudget(budget)
	if exhausted {
		for i := 1; i < budget.MaxAttempts(); i++ {
			budget.RecordAttemptAt(time.Now())
		}
	}
	opaque := opaquestate.NewRecorder()
	turn, _ := st.BeginOpaqueTurn(opaque, digester.ForTenant(75))
	failures := &webSearchSessionRecorder{}
	st.SetSession(18, session, failures)
	ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(context.Background(), st), turn)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
	c.Request.Header.Set("User-Agent", "codex_cli_rs/0.158.0")
	c.Request.Header.Set("session_id", session)
	c.Header("X-Request-ID", "fixture-request-id")
	if committed {
		c.Header("Content-Type", "text/event-stream")
		n, writeErr := c.Writer.WriteString(": fixture heartbeat\n\n")
		require.NoError(t, writeErr)
		recordOpenAIStreamKeepaliveBytes(c, n)
	}
	rejected := newOpenAIUpstreamErrorResponse(http.StatusBadRequest, payload)
	if route == "sse" {
		rejected = requestRepairFailedStream(`{"type":"response.failed","response":{"error":` + gjson.Get(payload, "error").Raw + `}}`)
	}
	responses := []*http.Response{rejected, webSearchSuccessStream("resp_compaction_fixture")}
	if cache.acceptFirst {
		responses = responses[1:]
	}
	upstream := &httpUpstreamRecorder{responses: responses}
	svc := newOpenAIImageGenerationControlTestService(upstream)
	svc.cfg.JWT.Secret = "fixture-notice-secret"
	svc.cache = cache
	if cache.storeMissing {
		svc.cache = &stubGatewayCache{}
	}
	account := webSearchReplayAccount(route == "passthrough")
	key := httpEncryptedLineageKey(svc.GenerateSessionHash(c, []byte(body)), account.ID, svc.UpstreamCredentialVersion(account, account.GetCredential("api_key")))
	if cache.seedOldEvidence {
		svc.markOpenAIWSInvalidEncryptedContentLineage(encryptedLineageGroupFrom(c), key,
			[]string{openAIEncryptedContentDigest("enc-checkpoint-fixture")})
		require.NotEmpty(t, svc.sessionInvalidEncryptedContentDigests(encryptedLineageGroupFrom(c), key))
	}
	_, err = svc.Forward(ctx, c, account, []byte(body))
	got := compactionFixtureRun{Status: rec.Code, Header: rec.Header().Clone(), Client: rec.Body.String(),
		Attempts: budget.Attempts(), Failures: failures.failures}
	if err != nil {
		got.Error = err.Error()
	}
	for i, sent := range upstream.bodies {
		got.Send = append(got.Send, string(sent))
		got.Credentials = append(got.Credentials, upstream.requests[i].Header.Get("Authorization"))
	}
	for digest := range svc.sessionInvalidEncryptedContentDigests(encryptedLineageGroupFrom(c), key) {
		got.Negative = append(got.Negative, digest)
	}
	sort.Strings(got.Negative)
	snapshot := opaque.Snapshot()
	got.Actions, got.Shadow, got.Origin, got.Assignments = snapshot.Actions, snapshot.Shadow, snapshot.OriginClues, snapshot.Assignments
	return got
}

func TestCompactionNoticeMatrix(t *testing.T) {
	// The same fixture can run against the unmodified gateway through a Go
	// overlay. The audit prints the complete comparable result as a digest.
	baseline := os.Getenv("COMPACTION_FIXTURE_BASELINE") == "1"
	audit := baseline || os.Getenv("COMPACTION_FIXTURE_AUDIT") == "1"
	modes := []struct {
		name       string
		mode       resilience.CompactionOnRejectMode
		authorized bool
	}{
		{"legacy", resilience.CompactionLegacyOmit, false},
		{"inform", resilience.CompactionInformThenOmit, false},
		{"fail", resilience.CompactionFail, false},
		{"omit_granted", resilience.CompactionOmit, true},
		{"omit_missing_grant", resilience.CompactionOmit, false},
	}
	fixtureStates := []string{"first", "informed", "expired", "read_error", "write_error"}
	for _, mode := range modes {
		t.Run(mode.name, func(t *testing.T) {
			withResilienceSettings(t, func(s *resilience.Settings) {
				s.EncryptedState.CompactionHoldoutPercent = 10
				s.EncryptedState.GroupOverrides[18] = resilience.EncryptedStateOverride{CompactionOnReject: &mode.mode}
				if mode.authorized {
					s.EncryptedState.LossyGrants = []resilience.LossyGrant{{GroupID: 18, Category: resilience.LossyGrantCompactionOmit,
						MaxCount: 1, ExpiresAt: time.Now().Add(time.Hour), Version: 1}}
				}
			})
			control := resilience.Defaults()
			control.EncryptedState.CompactionOnReject = resilience.CompactionInformThenOmit
			control.EncryptedState.CompactionHoldoutPercent = 10
			for _, holdout := range []bool{false, true} {
				session := ""
				for i := 0; ; i++ {
					session = fmt.Sprintf("fixture-session-%d", i)
					d := control.EncryptedStateFor(18, session).CompactionOnRejectAt(time.Now())
					if (d.Trial == opaquestate.BucketHoldout) == holdout {
						break
					}
				}
				for _, initial := range fixtureStates {
					for _, shape := range []string{"named", "unlocated", "multiple", "none"} {
						for _, storeValue := range []string{"false", "true"} {
							for _, stream := range []bool{false, true} {
								for _, route := range []string{"native", "sse", "passthrough"} {
									for _, exhausted := range []bool{false, true} {
										name := fmt.Sprintf("%t/%s/%s/store_%s/%t/%s/%t", holdout, initial, shape, storeValue, stream, route, exhausted)
										t.Run(name, func(t *testing.T) {
											store := &compactionFixtureCache{grant: 1, readErr: initial == "read_error", writeErr: initial == "write_error"}
											if initial == "informed" {
												store.state = "informed"
											}
											body := strings.Replace(originRetryForwardBodyWith(""), "{", fmt.Sprintf(`{"store":%s,`, storeValue), 1)
											if !stream {
												body = strings.Replace(body, `"stream":true`, `"stream":false`, 1)
											}
											payload := originRetryNamedError
											switch shape {
											case "unlocated":
												payload = originRetryBareError
											case "multiple":
												body = strings.Replace(body, `{"type":"compaction"`, `{"type":"compaction","id":"cmp_older","encrypted_content":"fixture-older"}, {"type":"compaction"`, 1)
												payload = strings.Replace(payload, "input[1]", "input[2]", 1)
											case "none":
												body = strings.Replace(body, `{"type":"compaction","id":"cmp_fixture_1","encrypted_content":"enc-checkpoint-fixture"},`, "", 1)
												payload = originRetryBareError
											}
											legacy := mode.mode == resilience.CompactionLegacyOmit || mode.mode == resilience.CompactionInformThenOmit && holdout
											for round := 0; round < 3; round++ {
												got := runCompactionFixture(t, store, body, payload, session, route, exhausted, false)
												if audit && (legacy || shape == "none") {
													shadow := got.Shadow[:0]
													for _, event := range got.Shadow {
														if event.Policy != opaquestate.PolicyCompactionOnReject {
															shadow = append(shadow, event)
														}
													}
													got.Shadow = shadow
													raw, err := json.Marshal(got)
													require.NoError(t, err)
													fmt.Printf("compaction-fixture %s/%s/%d %x\n", mode.name, name, round, sha256.Sum256(raw))
												}
												if baseline || legacy || shape == "none" {
													require.Zero(t, store.writes+store.uses)
													require.Empty(t, store.lastKey)
													continue
												}
												require.NotEmpty(t, got.Send)
												require.Contains(t, got.Send[0], "enc-checkpoint-fixture")
												if mode.mode == resilience.CompactionInformThenOmit && (store.readErr || store.writeErr) {
													require.NotContains(t, got.Client, "Sending again continues")
													if exhausted {
														require.Len(t, got.Send, 1)
														require.Equal(t, http.StatusBadRequest, got.Status)
													} else {
														require.Len(t, got.Send, 2)
														require.Equal(t, http.StatusOK, got.Status)
														require.NotContains(t, got.Send[1], "enc-checkpoint-fixture")
													}
													continue
												}
												require.Empty(t, got.Negative)
												require.Empty(t, got.Failures)
												if mode.mode == resilience.CompactionFail {
													require.Len(t, got.Send, 1)
													require.Equal(t, 400, got.Status)
													require.Contains(t, got.Client, "Start a new thread or return")
													require.Zero(t, store.writes+store.uses)
													continue
												}
												if len(got.Send) == 2 {
													require.False(t, exhausted)
													require.NotContains(t, got.Send[1], "enc-checkpoint-fixture")
													require.Contains(t, got.Send[1], "continue")
													require.NotContains(t, got.Client, "Sending again continues")
													require.Equal(t, got.Credentials[0], got.Credentials[1])
												} else {
													require.Len(t, got.Send, 1)
													require.Equal(t, 400, got.Status)
													require.Equal(t, "false", got.Header.Get("x-should-retry"))
													require.Empty(t, got.Header.Get("Retry-After"))
													require.Equal(t, "encrypted_content_rejected", gjson.Get(got.Client, "error.code").String())
													require.Equal(t, "null", gjson.Get(got.Client, "error.param").Raw)
													require.Contains(t, got.Client, "Sending again continues")
													require.Contains(t, got.Client, "fixture-request-id")
												}
												if !exhausted && initial == "first" && mode.mode != resilience.CompactionFail {
													want := 1
													if mode.authorized && round == 0 || !mode.authorized && round > 0 || mode.authorized && round == 2 {
														want = 2
													}
													require.Len(t, got.Send, want)
												}
											}
										})
									}
								}
							}
						}
					}
				}
			}
		})
	}
}

func TestCompactionNoticeCommittedStreamThenHTTP(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.EncryptedState.CompactionOnReject = resilience.CompactionInformThenOmit
	})
	store := &compactionFixtureCache{}
	for round := range 2 {
		got := runCompactionFixture(t, store, originRetryForwardBodyWith(""), originRetryNamedError, "session", "sse", false, true)
		require.Len(t, got.Send, 1, round)
		require.Equal(t, http.StatusOK, got.Status)
		require.Contains(t, got.Client, "event: response.failed")
		require.Contains(t, got.Client, "Sending again continues")
		require.Equal(t, "notified_stream", store.state)
	}
	got := runCompactionFixture(t, store, originRetryForwardBodyWith(""), originRetryNamedError, "session", "sse", false, false)
	require.Len(t, got.Send, 1)
	require.Equal(t, http.StatusBadRequest, got.Status)
	require.Equal(t, "informed", store.state)
	got = runCompactionFixture(t, store, originRetryForwardBodyWith(""), originRetryNamedError, "session", "sse", false, false)
	require.Len(t, got.Send, 2)
	require.NotContains(t, got.Send[1], "enc-checkpoint-fixture")
}

func TestCompactionNoticeOldEvidenceCannotRemoveCheckpoint(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.EncryptedState.CompactionOnReject = resilience.CompactionInformThenOmit
	})
	cache := &compactionFixtureCache{seedOldEvidence: true, acceptFirst: true, state: compactionNoticeInformed}
	got := runCompactionFixture(t, cache, originRetryForwardBodyWith(""), originRetryNamedError, "session", "native", false, false)
	require.Equal(t, http.StatusOK, got.Status)
	require.Len(t, got.Send, 1)
	require.Contains(t, got.Send[0], "enc-checkpoint-fixture")
	require.Empty(t, cache.lastKey)
}

func TestCompactionNoticeKeyUsesOnlyExplicitSession(t *testing.T) {
	digester, err := opaquestate.NewDigester([]byte("fixture-notice-secret"))
	require.NoError(t, err)
	keys := func(tenant int64, header, body, cipher string) string {
		t.Helper()
		st := resilience.NewRequestState()
		turn, _ := st.BeginOpaqueTurn(nil, digester.ForTenant(tenant))
		ctx := resilience.WithOpaqueTurn(context.Background(), turn)
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
		c.Request.Header.Set("session_id", header)
		c.Set(openAIStateRejectionBodyKey, []byte(body))
		return compactionNoticeKey(ctx, c, cipher)
	}
	a := keys(1, "", `{"input":"first branch"}`, "checkpoint")
	require.Len(t, a, len("xy:enc:cmpnotice:")+32)
	require.Equal(t, a, keys(1, "", `{"input":"second branch"}`, "checkpoint"))
	require.NotEqual(t, a, keys(2, "", "{}", "checkpoint"))
	require.NotEqual(t, a, keys(1, "", "{}", "another-checkpoint"))
	b := keys(1, "explicit", "{}", "checkpoint")
	require.NotEqual(t, a, b)
	require.Equal(t, b, keys(1, "", `{"prompt_cache_key":"explicit"}`, "checkpoint"))
	require.NotEqual(t, b, keys(1, "other", "{}", "checkpoint"))
}

func TestCompactionNoticeDefaultHasNoAllocations(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.EncryptedState.CompactionOnReject = resilience.CompactionLegacyOmit
	})
	st := resilience.NewRequestState()
	turn, _ := st.BeginOpaqueTurn(nil, opaquestate.TenantDigester{})
	turn.FreezeEncryptedState()
	ctx := resilience.WithOpaqueTurn(context.Background(), turn)
	body := []byte(originRetryForwardBodyWith(""))
	require.Zero(t, testing.AllocsPerRun(100, func() {
		if resilience.CompactionProtectionEnabled(ctx) && openAIWSContainsCheckpoint(body, nil) {
			panic("legacy mode must bypass protection")
		}
	}))
}

type compactionShortWriter struct {
	gin.ResponseWriter
}

func (w compactionShortWriter) Write(body []byte) (int, error) {
	return w.ResponseWriter.Write(body[:len(body)-1])
}

func TestCompactionNoticePersistsBeforeShortWrite(t *testing.T) {
	ctx := context.Background()
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	c.Writer = compactionShortWriter{c.Writer}
	cache := &compactionFixtureCache{}
	require.NoError(t, recordCompactionNoticeBeforeDelivery(ctx, c, cache, "fixture", time.Hour))
	err := writeCompactionRejection(c, openAIIrreplaceableRejection{}, nil, compactionNoticeMessage,
		opaquestate.ActionCompactionNotice, opaquestate.ReasonFirst)
	require.Error(t, err)
	require.Equal(t, http.StatusBadRequest, c.Writer.Status())
	require.Equal(t, compactionNoticeInformed, cache.state)
}

func TestCompactionNoticePreservesMixedBatchAndWSReplayPrefix(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.EncryptedState.CompactionOnReject = resilience.CompactionInformThenOmit
	})
	const checkpoint = `{"type":"context_compaction","encrypted_content":"checkpoint"}`
	body := []byte(`{"input":[{"type":"compaction","encrypted_content":"obsolete"},` + checkpoint + `,
		{"type":"configuration_update","reasoning_effort":"high"},
		{"type":"reasoning","encrypted_content":"predecessor"},
		{"type":"message","id":"msg_fixture","role":"assistant"},
		{"type":"reasoning","encrypted_content":"replaceable"}]}`)
	next, digests, _, err := stripHTTPTopLevelEncryptedItemsWithProtection(body, false, true)
	require.NoError(t, err)
	require.Len(t, digests, 2)
	require.NotContains(t, string(next), "obsolete")
	require.NotContains(t, string(next), "replaceable")
	for _, preserved := range []string{checkpoint, "configuration_update", "predecessor", "msg_fixture"} {
		require.Contains(t, string(next), preserved)
	}

	prefix := []json.RawMessage{[]byte(checkpoint)}
	require.True(t, openAIWSContainsCheckpoint([]byte(`{"input":"new turn"}`), prefix))
	require.Equal(t, checkpoint, string(prefix[0]))
}

func TestCompactionNoticeRejectsConflictingLocation(t *testing.T) {
	const missingID = `{"error":{"code":"invalid_encrypted_content","item_id":"cmp_absent"}}`
	const wrongIndex = `{"error":{"code":"invalid_encrypted_content","param":"input[12]"}}`
	for _, mode := range []resilience.CompactionOnRejectMode{resilience.CompactionInformThenOmit, resilience.CompactionFail, resilience.CompactionOmit} {
		t.Run(string(mode), func(t *testing.T) {
			withResilienceSettings(t, func(s *resilience.Settings) {
				s.EncryptedState.GroupOverrides[18] = resilience.EncryptedStateOverride{CompactionOnReject: &mode}
				s.EncryptedState.LossyGrants = []resilience.LossyGrant{{GroupID: 18, Category: resilience.LossyGrantCompactionOmit,
					MaxCount: 1, ExpiresAt: time.Now().Add(time.Hour), Version: 1}}
			})
			for _, route := range []string{"native", "passthrough", "sse"} {
				for _, kind := range []string{"compaction", "context_compaction"} {
					for _, payload := range []string{missingID, wrongIndex} {
						body := strings.Replace(originRetryForwardBodyWith(""), `"type":"compaction"`, `"type":"`+kind+`"`, 1)
						store := &compactionFixtureCache{state: compactionNoticeInformed, grant: 1}
						got := runCompactionFixture(t, store, body, payload, "session", route, false, false)
						require.Len(t, got.Send, 1, "%s %s %s", route, kind, payload)
						require.Contains(t, got.Send[0], "enc-checkpoint-fixture")
						require.Equal(t, http.StatusBadRequest, got.Status)
						require.Zero(t, store.uses)
					}
				}
			}
		})
	}
}

func TestCompactionNoticeStoreFaultsUseLegacyReplay(t *testing.T) {
	const body = `{"model":"gpt-5.5","stream":false,"input":[{"type":"compaction","id":"cmp_fixture","encrypted_content":"fixture-cipher"},{"role":"user","content":"continue"}]}`
	const rejected = `{"error":{"type":"invalid_request_error","code":"invalid_encrypted_content","item_id":"cmp_fixture","param":"input[0]"}}`
	for _, route := range []string{"native", "passthrough", "sse"} {
		t.Run(route, func(t *testing.T) {
			withResilienceSettings(t, nil)
			legacy := runCompactionFixture(t, &compactionFixtureCache{}, body, rejected, "session", route, false, false)
			require.Equal(t, http.StatusOK, legacy.Status)
			require.Len(t, legacy.Send, 2)
			withResilienceSettings(t, func(s *resilience.Settings) {
				s.EncryptedState.CompactionOnReject = resilience.CompactionInformThenOmit
			})
			for name, store := range map[string]*compactionFixtureCache{
				"missing store":     {storeMissing: true},
				"read error":        {readErr: true},
				"renewal error":     {state: compactionNoticeInformed, writeErr: true},
				"renewal missing":   {state: compactionNoticeInformed, refreshMissing: true},
				"first write error": {writeErr: true},
			} {
				t.Run(name, func(t *testing.T) {
					for range 3 {
						got := runCompactionFixture(t, store, body, rejected, "session", route, false, false)
						require.Equal(t, legacy.Status, got.Status)
						require.Equal(t, legacy.Send, got.Send)
						require.Equal(t, legacy.Attempts, got.Attempts)
						require.Equal(t, legacy.Client, got.Client)
					}
				})
			}
		})
	}
}

func TestCompactionProtectionRepairsNamedReasoningWithoutStoredID(t *testing.T) {
	const reasoning = `{"type":"reasoning","id":"rs_review","encrypted_content":"target-cipher","summary":[]}`
	const checkpoint = `{"type":"compaction","encrypted_content":"enc-checkpoint-fixture"}`
	const rejected = `{"error":{"type":"invalid_request_error","code":"invalid_encrypted_content","item_id":"rs_review","param":"input[0]"}}`
	bodies := map[string]string{
		"no_checkpoint":   `{"model":"gpt-5.5","store":false,"stream":false,"input":[` + reasoning + `,{"role":"user","content":"continue"}]}`,
		"with_checkpoint": `{"model":"gpt-5.5","store":false,"stream":false,"input":[` + reasoning + `,` + checkpoint + `,{"role":"user","content":"continue"}]}`,
	}
	for _, mode := range []resilience.CompactionOnRejectMode{resilience.CompactionInformThenOmit, resilience.CompactionFail} {
		t.Run(string(mode), func(t *testing.T) {
			withResilienceSettings(t, func(s *resilience.Settings) {
				s.EncryptedState.GroupOverrides[18] = resilience.EncryptedStateOverride{CompactionOnReject: &mode}
			})
			for name, body := range bodies {
				for _, route := range []string{"native", "passthrough", "sse"} {
					got := runCompactionFixture(t, &compactionFixtureCache{}, body, rejected, "session", route, false, false)
					require.Len(t, got.Send, 2, "%s %s", name, route)
					require.Equal(t, http.StatusOK, got.Status, "%s %s", name, route)
					require.Contains(t, got.Send[0], "target-cipher")
					require.NotContains(t, got.Send[1], "target-cipher")
					if name == "with_checkpoint" {
						require.Contains(t, got.Send[1], "enc-checkpoint-fixture")
					}
				}
			}
		})
	}
}

func TestCompactionNoticeHTTPToWSUsesLegacyReconnect(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		mode := resilience.CompactionFail
		s.EncryptedState.GroupOverrides[10095] = resilience.EncryptedStateOverride{CompactionOnReject: &mode}
	})
	verifyOpenAIGatewayService_Forward_WSv2InvalidEncryptedContentRecoversOnce(t, "resp_prev_encrypted")
}
