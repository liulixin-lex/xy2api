//go:build unit

package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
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

// Synthetic fixtures only: account IDs, item IDs and ciphertexts are made up.

const originRetryTestBody = `{"model":"gpt-5.1","input":[{"type":"message","role":"user","content":"hi"},` +
	`{"type":"compaction","id":"cmp_fixture_1","encrypted_content":"enc-fixture"},{"type":"message","role":"user","content":"go on"}]}`

func originRetryTestSettings(t *testing.T, mode resilience.OriginRetryMode) {
	t.Helper()
	orig := *resilience.Current()
	s := resilience.Defaults()
	s.EncryptedState = resilience.LegacyEncryptedStateSettings()
	// "on" cannot be saved but a stored document holding it loads; published
	// here as such a document would be, it must run as shadow.
	s.EncryptedState.OriginRetry = mode
	resilience.Publish(s)
	t.Cleanup(func() { resilience.Publish(orig) })
}

// originRetryTestContext is an HTTP Responses request with a budget and a
// pinned recorder; a nil recorder pins none.
func originRetryTestContext(t *testing.T, record *opaquestate.Recorder) (*gin.Context, context.Context) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	st := resilience.NewRequestState()
	st.SetBudget(resilience.NewBudget(context.Background(), resilience.Current(), resilience.KindText, time.Now()))
	ctx := resilience.WithRequestState(context.Background(), st)
	if record != nil {
		turn, _ := st.BeginOpaqueTurn(record, opaquestate.TenantDigester{})
		ctx = resilience.WithOpaqueTurn(ctx, turn)
	}
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
	return c, ctx
}

func originRetryWoulds(record *opaquestate.Recorder) (clues, shadows []string) {
	snap := record.Snapshot()
	for _, clue := range snap.OriginClues {
		clues = append(clues, clue.Protected.String()+":"+clue.Would.Counter())
	}
	for _, s := range snap.Shadow {
		if s.Policy == opaquestate.PolicyOriginRetry {
			shadows = append(shadows, s.Would.Counter())
		}
	}
	return clues, shadows
}

// The decision is a pure function of the facts an exit holds: only a named
// rejection of the only checkpoint, on the native HTTP Responses send,
// before output, would be a candidate.
func TestOriginRetryDecision(t *testing.T) {
	eligible := openAIOriginRetryFacts{Slot: opaquestate.ProtectedCheckpoint, Route: openAIRouteNativeHTTP,
		Location: openAILocationNamed, APIKeyAccount: true}
	would, reason := decideOpenAIOriginRetry(eligible)
	require.Equal(t, opaquestate.WouldCandidateRetry, would)
	require.Equal(t, originRetryEligible, reason)

	for want, mutate := range map[openAIOriginRetryReason]func(*openAIOriginRetryFacts){
		originRetryNotIrreplaceable: func(f *openAIOriginRetryFacts) { f.Slot = opaquestate.ProtectedSlot{} },
		originRetryCurrentTask:      func(f *openAIOriginRetryFacts) { f.Slot = opaquestate.ProtectedCurrentTask },
		originRetryRoute:            func(f *openAIOriginRetryFacts) { f.Route = openAIRouteOther },
		originRetryNotNamed:         func(f *openAIOriginRetryFacts) { f.Location = openAILocationNotNamed },
		originRetrySoleCandidate:    func(f *openAIOriginRetryFacts) { f.Location = openAILocationSoleCandidate },
		originRetryOutputStarted:    func(f *openAIOriginRetryFacts) { f.OutputStarted = true },
		originRetryInformed:         func(f *openAIOriginRetryFacts) { f.Informed = true },
		originRetryAccountKind:      func(f *openAIOriginRetryFacts) { f.APIKeyAccount = false },
		originRetryContinuation:     func(f *openAIOriginRetryFacts) { f.Continuation = true },
		originRetryExcludedRequest:  func(f *openAIOriginRetryFacts) { f.ExcludedRequest = true },
		originRetryUpstreamTools:    func(f *openAIOriginRetryFacts) { f.UpstreamTools = true },
	} {
		f := eligible
		mutate(&f)
		would, reason := decideOpenAIOriginRetry(f)
		require.Equal(t, opaquestate.WouldNoAction, would, string(want))
		require.Equal(t, want, reason)
	}
}

// Identification works on the shapes the existing locator accepts, compares
// items by identity rather than by a ciphertext string, and keeps how firmly
// a rejection is tied to the checkpoint.
func TestOriginRetryIdentification(t *testing.T) {
	require.Equal(t, 1, openAIUniqueCheckpointIndex([]byte(originRetryTestBody)))
	single := []byte(`{"model":"m","input":{"type":"compaction","id":"cmp_fixture_1","encrypted_content":"enc-fixture"}}`)
	require.Equal(t, 0, openAIUniqueCheckpointIndex(single), "a single input object is item 0")
	require.Equal(t, -1, openAIUniqueCheckpointIndex([]byte(`{"input":[{"type":"compaction","encrypted_content":""}]}`)))

	sameCipher := []byte(`{"input":[{"type":"reasoning","id":"rs_fixture_1","encrypted_content":"enc-fixture"},` +
		`{"type":"compaction","id":"cmp_fixture_1","encrypted_content":"enc-fixture"}]}`)
	withoutCheckpoint := []byte(`{"input":[{"type":"reasoning","id":"rs_fixture_1","encrypted_content":"enc-fixture"}]}`)
	require.True(t, openAIRepairRemovesCheckpoint(sameCipher, withoutCheckpoint), "another item with the same ciphertext does not keep the checkpoint")
	require.False(t, openAIRepairRemovesCheckpoint(sameCipher, sameCipher))
	require.True(t, openAIRepairRemovesCheckpoint(single, []byte(`{"model":"m","input":[]}`)))

	for name, tc := range map[string]struct {
		body string
		tail int
	}{
		"untyped_assistant_message": {`{"input":[{"type":"function_call_output","call_id":"c1","output":"old"},{"role":"assistant","content":"progress"},{"type":"agent_message","content":[]}]}`, 2},
		"shell_call":                {`{"input":[{"type":"function_call_output","call_id":"c1","output":"old"},{"type":"shell_call","call_id":"c2"},{"type":"function_call_output","call_id":"c2","output":"new"}]}`, 2},
		"explicit_assistant":        {`{"input":[{"type":"function_call_output","call_id":"c1","output":"old"},{"type":"message","role":"assistant","content":[]},{"type":"agent_message","content":[]}]}`, 2},
		"no_model_output":           {`{"input":[{"type":"agent_message","content":[]}]}`, 0},
	} {
		require.Equal(t, tc.tail, openAICurrentTaskTail([]byte(tc.body)), name)
	}

	body := []byte(originRetryTestBody)
	for name, tc := range map[string]struct {
		payload  string
		selected httpRejectedEncryptedItem
		want     openAIRejectionLocation
	}{
		"named_by_index":  {`{"error":{"code":"invalid_encrypted_content","param":"input[1]","message":"rejected"}}`, httpRejectedEncryptedItem{ItemIndex: 1}, openAILocationNamed},
		"named_by_id":     {`{"error":{"code":"invalid_encrypted_content","message":"The encrypted content for item cmp_fixture_1 could not be verified."}}`, httpRejectedEncryptedItem{ItemIndex: 1}, openAILocationNamed},
		"named_item_id":   {`{"error":{"code":"invalid_encrypted_content","item_id":"cmp_fixture_1","message":"rejected"}}`, httpRejectedEncryptedItem{ItemIndex: 1}, openAILocationNamed},
		"sole_candidate":  {`{"error":{"code":"invalid_encrypted_content","message":"The encrypted content could not be verified."}}`, httpRejectedEncryptedItem{ItemIndex: 1}, openAILocationSoleCandidate},
		"unmatched_name":  {`{"error":{"code":"invalid_encrypted_content","message":"The encrypted content for item cmp_other could not be verified."}}`, httpRejectedEncryptedItem{ItemIndex: 1}, openAILocationSoleCandidate},
		"another_item":    {`{"error":{"code":"invalid_encrypted_content","param":"input[0]","message":"rejected"}}`, httpRejectedEncryptedItem{ItemIndex: 0}, openAILocationNotNamed},
		"unlocated":       {`{"error":{"code":"invalid_encrypted_content","message":"rejected"}}`, httpRejectedEncryptedItem{ItemIndex: -1, Unlocated: true}, openAILocationNotNamed},
		"no_selection":    {`{"error":{"code":"invalid_encrypted_content","message":"rejected"}}`, httpRejectedEncryptedItem{ItemIndex: -1}, openAILocationNotNamed},
		"index_elsewhere": {`{"error":{"code":"invalid_encrypted_content","param":"input[2]","message":"rejected"}}`, httpRejectedEncryptedItem{ItemIndex: 1}, openAILocationSoleCandidate},
	} {
		require.Equal(t, tc.want, openAICheckpointLocation(body, []byte(tc.payload), tc.selected), name)
	}
}

func TestOriginRetryUpstreamTools(t *testing.T) {
	require.False(t, openAIRequestMayRunToolsUpstream([]byte(`{"tools":[{"type":"function","name":"f"},{"type":"custom","name":"c"}]}`)))
	for _, tool := range []string{"web_search", "web_search_preview", "shell", "local_shell", "code_interpreter", "mcp", "image_generation", "unknown_future_tool"} {
		require.True(t, openAIRequestMayRunToolsUpstream([]byte(`{"tools":[{"type":"`+tool+`"}]}`)), tool)
	}
	require.False(t, openAIRequestMayRunToolsUpstream([]byte(`{"input":[]}`)))
}

// The entry's contract in this version: it never acts, in any mode, and
// records only in shadow (and in "on", which runs as shadow).
func TestOriginRetryEntryNeverActs(t *testing.T) {
	rej := openAIIrreplaceableRejection{account: &Account{ID: 11, Type: AccountTypeAPIKey}, body: []byte(originRetryTestBody),
		slot: opaquestate.ProtectedCheckpoint, route: openAIRouteNativeHTTP, location: openAILocationNamed}
	for _, mode := range []resilience.OriginRetryMode{resilience.OriginRetryOff, resilience.OriginRetryShadow, resilience.OriginRetryOn} {
		originRetryTestSettings(t, mode)
		record := opaquestate.NewRecorder()
		c, ctx := originRetryTestContext(t, record)
		require.Equal(t, openAILosslessNotApplicable, openAIIrreplaceableBeforeExit(ctx, c, rej), string(mode))
		clues, shadows := originRetryWoulds(record)
		if mode == resilience.OriginRetryOff {
			require.True(t, record.Empty(), "off records nothing")
			require.Equal(t, resilience.OriginRetryOff, resilience.EncryptedStateFrom(ctx).OriginRetry)
			continue
		}
		require.Equal(t, resilience.OriginRetryShadow, resilience.EncryptedStateFrom(ctx).OriginRetry, "on runs as shadow")
		require.Equal(t, []string{"checkpoint:would_candidate_retry"}, clues, string(mode))
		require.Equal(t, []string{"would_candidate_retry"}, shadows, string(mode))
		clue := record.Snapshot().OriginClues[0]
		require.Equal(t, opaquestate.ProofNone, clue.Proof)
		require.False(t, clue.GatePassed, "no gate is evaluated")
		require.Zero(t, clue.CandidateAccountID, "no candidate is selected")
		require.Empty(t, record.Snapshot().Actions)

		// Facts the request holds narrow it: output already written.
		record = opaquestate.NewRecorder()
		c, ctx = originRetryTestContext(t, record)
		_, _ = c.Writer.Write([]byte("data: x\n\n"))
		openAIIrreplaceableBeforeExit(ctx, c, rej)
		_, shadows = originRetryWoulds(record)
		require.Equal(t, []string{"would_no_action"}, shadows)
	}

	// Without a recorder nothing is read or written, and a broken input
	// never reaches the caller.
	originRetryTestSettings(t, resilience.OriginRetryShadow)
	c, ctx := originRetryTestContext(t, nil)
	require.Equal(t, openAILosslessNotApplicable, openAIIrreplaceableBeforeExit(ctx, c, rej))
	var nilCtx context.Context
	require.NotPanics(t, func() {
		require.Equal(t, openAILosslessNotApplicable, openAIIrreplaceableBeforeExit(nilCtx, nil, rej))
	})
}

// The record-only hooks at today's exits record exactly what the entry's
// facts say, and nothing for rejections that are not about the checkpoint.
func TestOriginRetryHooksAtTodaysExits(t *testing.T) {
	originRetryTestSettings(t, resilience.OriginRetryShadow)
	account := &Account{ID: 11, Type: AccountTypeAPIKey}
	body := []byte(originRetryTestBody)
	named := []byte(`{"error":{"code":"invalid_encrypted_content","param":"input[1]","message":"rejected"}}`)
	repaired, _ := openAIRequestEncryptedContentRepairBody(nil, body, named)
	require.True(t, repaired.Changed)
	plan := httpEncryptedRepairPlan{Selected: repaired, Next: repaired.Body}

	run := func(hook func(ctx context.Context, c *gin.Context)) ([]string, []string) {
		record := opaquestate.NewRecorder()
		c, ctx := originRetryTestContext(t, record)
		hook(ctx, c)
		return originRetryWoulds(record)
	}
	clues, _ := run(func(ctx context.Context, c *gin.Context) {
		openAICheckpointAtRepair(ctx, c, account, body, named, plan, openAIRouteNativeHTTP)
	})
	require.Equal(t, []string{"checkpoint:would_candidate_retry"}, clues)
	clues, _ = run(func(ctx context.Context, c *gin.Context) {
		openAICheckpointAtRepair(ctx, c, account, body, named, plan, openAIRouteOther)
	})
	require.Equal(t, []string{"checkpoint:would_no_action"}, clues, "in band, passthrough and converted entries")
	clues, _ = run(func(ctx context.Context, c *gin.Context) {
		openAICheckpointAtRepair(ctx, c, account, body, named, httpEncryptedRepairPlan{Selected: repaired, Next: body}, openAIRouteNativeHTTP)
	})
	require.Empty(t, clues, "a repair that keeps the checkpoint is not about it")
	clues, _ = run(func(ctx context.Context, c *gin.Context) {
		openAICheckpointAtTerminal(ctx, c, account, body, named, repaired, false, openAIRouteNativeHTTP)
	})
	require.Equal(t, []string{"checkpoint:would_candidate_retry"}, clues)
	clues, _ = run(func(ctx context.Context, c *gin.Context) {
		openAICheckpointAtTerminal(ctx, c, account, body, named, repaired, true, openAIRouteOther)
	})
	require.Equal(t, []string{"checkpoint:would_no_action"}, clues, "after output")
	clues, _ = run(func(ctx context.Context, c *gin.Context) {
		openAICheckpointAtTerminal(ctx, c, account, body, named, httpRejectedEncryptedItem{ItemIndex: -1, Unlocated: true}, false, openAIRouteNativeHTTP)
	})
	require.Empty(t, clues, "an unlocated terminal is not attributed to the checkpoint")

	task := []byte(`{"input":[{"type":"function_call_output","call_id":"c1","output":"old"},{"type":"message","role":"assistant","content":[]},{"type":"agent_message","content":[]}]}`)
	clues, _ = run(func(ctx context.Context, _ *gin.Context) {
		openAICurrentTaskAtRepair(ctx, account, task, []openAIM3Slot{{itemIndex: 2}})
	})
	require.Equal(t, []string{"current_task:would_no_action"}, clues)
	clues, _ = run(func(ctx context.Context, _ *gin.Context) {
		openAICurrentTaskAtRepair(ctx, account, task, []openAIM3Slot{{itemIndex: 0}})
	})
	require.Empty(t, clues, "a slot before the last model output is history, not the current task")
}

// ---- off and shadow against the existing path, through Forward ----

const originRetryForwardBody = `{"model":"gpt-5.5","session_id":"origin-fixture-session","stream":true,"input":[` +
	`{"type":"message","role":"user","content":[{"type":"input_text","text":"hi"}]},` +
	`{"type":"compaction","id":"cmp_fixture_1","encrypted_content":"enc-checkpoint-fixture"},` +
	`{"type":"message","role":"user","content":[{"type":"input_text","text":"continue"}]}]%s}`

func originRetryForwardBodyWith(extra string) string {
	return strings.Replace(originRetryForwardBody, "%s", extra, 1)
}

const (
	originRetryNamedError = `{"error":{"type":"invalid_request_error","code":"invalid_encrypted_content","param":"input[1]","message":"The encrypted content for item cmp_fixture_1 could not be verified."}}`
	originRetryBareError  = `{"error":{"type":"invalid_request_error","code":"invalid_encrypted_content","message":"The encrypted content could not be verified."}}`
)

type originRetryForwardScenario struct {
	body        string
	passthrough bool
	exhausted   bool
	responses   func() []*http.Response
	would       string // what shadow records; "" records nothing
}

type originRetryForwardRun struct {
	bodies   []string
	status   int
	client   string
	err      string
	lineage  []string
	failures []resilience.Category
	attempts int
	record   *opaquestate.Recorder
}

func runOriginRetryForward(t *testing.T, mode resilience.OriginRetryMode, sc originRetryForwardScenario) originRetryForwardRun {
	t.Helper()
	originRetryTestSettings(t, mode)
	gin.SetMode(gin.TestMode)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	st := resilience.NewRequestState()
	budget := resilience.NewBudget(context.Background(), resilience.Current(), resilience.KindText, time.Now())
	st.SetBudget(budget)
	if sc.exhausted {
		for i := 1; i < budget.MaxAttempts(); i++ {
			budget.RecordAttemptAt(time.Now())
		}
	}
	record := opaquestate.NewRecorder()
	turn, _ := st.BeginOpaqueTurn(record, opaquestate.TenantDigester{})
	session := &webSearchSessionRecorder{}
	st.SetSession(18, "sess", session)
	ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(context.Background(), st), turn)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
	c.Request.Header.Set("User-Agent", "codex_cli_rs/0.158.0")
	upstream := &httpUpstreamRecorder{responses: sc.responses()}
	svc := newOpenAIImageGenerationControlTestService(upstream)
	svc.cfg.JWT.Secret = "origin-retry-fixture-secret"
	account := webSearchReplayAccount(sc.passthrough)
	_, err := svc.Forward(ctx, c, account, []byte(sc.body))

	run := originRetryForwardRun{status: rec.Code, client: rec.Body.String(), failures: session.failures,
		attempts: budget.Attempts(), record: record}
	if err != nil {
		run.err = err.Error()
	}
	for _, b := range upstream.bodies {
		run.bodies = append(run.bodies, string(b))
	}
	key := httpEncryptedLineageKey(svc.GenerateSessionHash(c, []byte(sc.body)), account.ID, svc.UpstreamCredentialVersion(account, account.GetCredential("api_key")))
	for digest := range svc.sessionInvalidEncryptedContentDigests(encryptedLineageGroupFrom(c), key) {
		run.lineage = append(run.lineage, digest)
	}
	sort.Strings(run.lineage)
	return run
}

// recordWithoutOriginRetry is the record with this layer's own entries
// removed: everything else, the turn's assignments included, must be the same
// in every mode.
func recordWithoutOriginRetry(t *testing.T, record *opaquestate.Recorder) string {
	t.Helper()
	snap := record.Snapshot()
	snap.OriginClues = nil
	kept := snap.Shadow[:0]
	for _, s := range snap.Shadow {
		if s.Policy != opaquestate.PolicyOriginRetry {
			kept = append(kept, s)
		}
	}
	snap.Shadow = kept
	raw, err := json.Marshal(snap)
	require.NoError(t, err)
	return string(raw)
}

func originRetryRecordJSON(t *testing.T, record *opaquestate.Recorder) string {
	t.Helper()
	raw, err := json.Marshal(record.Snapshot())
	require.NoError(t, err)
	return string(raw)
}

// Every exit that handles a checkpoint rejection: the outbound bodies, the
// repair, the client response, the negative evidence written, the session's
// failure reports and the budget are the same in off, shadow and "on" (which
// runs as shadow); only the layer's own clue differs.
func TestOriginRetryForwardIsUnchangedInEveryMode(t *testing.T) {
	failed := func(payload string) string {
		return `{"type":"response.failed","response":{"error":` + gjson.Get(payload, "error").Raw + `}}`
	}
	scenarios := map[string]originRetryForwardScenario{
		"native_named_repair": {body: originRetryForwardBodyWith(""), would: "would_candidate_retry",
			responses: func() []*http.Response {
				return []*http.Response{newOpenAIUpstreamErrorResponse(http.StatusBadRequest, originRetryNamedError), webSearchSuccessStream("resp_fixture")}
			}},
		"native_named_terminal": {body: originRetryForwardBodyWith(""), exhausted: true, would: "would_candidate_retry",
			responses: func() []*http.Response {
				return []*http.Response{newOpenAIUpstreamErrorResponse(http.StatusBadRequest, originRetryNamedError)}
			}},
		"native_sole_candidate": {body: originRetryForwardBodyWith(""), would: "would_no_action",
			responses: func() []*http.Response {
				return []*http.Response{newOpenAIUpstreamErrorResponse(http.StatusBadRequest, originRetryBareError), webSearchSuccessStream("resp_fixture")}
			}},
		"native_unlocated_bulk_clear": {
			body:  strings.Replace(originRetryForwardBodyWith(""), `"input":[`, `"input":[{"type":"reasoning","id":"rs_fixture_1","encrypted_content":"enc-reasoning-fixture","summary":[]},`, 1),
			would: "would_no_action",
			responses: func() []*http.Response {
				return []*http.Response{newOpenAIUpstreamErrorResponse(http.StatusBadRequest, originRetryBareError), webSearchSuccessStream("resp_fixture")}
			}},
		"native_upstream_tools": {body: originRetryForwardBodyWith(`,"tools":[{"type":"web_search"}]`), would: "would_no_action",
			responses: func() []*http.Response {
				return []*http.Response{newOpenAIUpstreamErrorResponse(http.StatusBadRequest, originRetryNamedError), webSearchSuccessStream("resp_fixture")}
			}},
		"in_band_repair": {body: originRetryForwardBodyWith(""), would: "would_no_action",
			responses: func() []*http.Response {
				return []*http.Response{requestRepairFailedStream(failed(originRetryNamedError)), webSearchSuccessStream("resp_fixture")}
			}},
		"in_band_terminal": {body: originRetryForwardBodyWith(""), exhausted: true, would: "would_no_action",
			responses: func() []*http.Response {
				return []*http.Response{requestRepairFailedStream(failed(originRetryNamedError))}
			}},
		"passthrough_repair": {body: originRetryForwardBodyWith(""), passthrough: true, would: "would_no_action",
			responses: func() []*http.Response {
				return []*http.Response{newOpenAIUpstreamErrorResponse(http.StatusBadRequest, originRetryNamedError), webSearchSuccessStream("resp_fixture")}
			}},
	}
	for name, sc := range scenarios {
		t.Run(name, func(t *testing.T) {
			off := runOriginRetryForward(t, resilience.OriginRetryOff, sc)
			require.NotEmpty(t, off.bodies)
			require.True(t, off.record.Empty() || len(off.record.Snapshot().OriginClues) == 0)
			clues, shadows := originRetryWoulds(off.record)
			require.Empty(t, clues, "off records no clue")
			require.Empty(t, shadows)
			var shadowRecord string
			for _, mode := range []resilience.OriginRetryMode{resilience.OriginRetryShadow, resilience.OriginRetryOn} {
				got := runOriginRetryForward(t, mode, sc)
				// A stored "on" is shadow: the whole record, the layer's own
				// entries and the turn's assignments included, is the same.
				full := originRetryRecordJSON(t, got.record)
				if mode == resilience.OriginRetryShadow {
					shadowRecord = full
				} else {
					require.Equal(t, shadowRecord, full, "on records exactly what shadow records")
				}
				require.Equal(t, off.bodies, got.bodies, "%s: outbound bodies", mode)
				require.Equal(t, off.status, got.status, mode)
				require.Equal(t, off.client, got.client, "%s: client response", mode)
				require.Equal(t, off.err, got.err, mode)
				require.Equal(t, off.lineage, got.lineage, "%s: negative evidence", mode)
				require.Equal(t, off.failures, got.failures, "%s: session failure reports", mode)
				require.Equal(t, off.attempts, got.attempts, "%s: attempts", mode)
				require.Equal(t, recordWithoutOriginRetry(t, off.record), recordWithoutOriginRetry(t, got.record), "%s: the rest of the record", mode)
				_, shadows := originRetryWoulds(got.record)
				if sc.would == "" {
					require.Empty(t, shadows, mode)
				} else {
					require.Equal(t, []string{sc.would}, shadows, mode)
				}
			}
		})
	}
}

// M3 replacing a slot of the current task: the replacement, the immediate
// and the deferred negative evidence are the same in every mode; shadow
// records that the layer would not act.
func TestOriginRetryCurrentTaskIsUnchangedInEveryMode(t *testing.T) {
	type m3Run struct {
		next          string
		replaced      int
		badNow, badOK int
		clues         []string
	}
	run := func(mode resilience.OriginRetryMode, payload string) m3Run {
		originRetryTestSettings(t, mode)
		req := newWebSearchReplayRequest(t)
		record := opaquestate.NewRecorder()
		st := resilience.StateFrom(req.ctx)
		turn, _ := st.BeginOpaqueTurn(record, opaquestate.TenantDigester{})
		ctx := resilience.WithOpaqueTurn(req.ctx, turn)
		svc := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
		account := webSearchReplayAccount(false)
		a := svc.armOpenAIM3(req.c, account, []byte(m3TwoItemRequest), "fixture-version")
		err := a.learn(ctx, []byte(m3TwoItemRequest), []byte(payload), gjson.Get(payload, "error.message").String(), http.StatusBadRequest, 0)
		var signal *openAIRequestRepairSignal
		require.ErrorAs(t, err, &signal)
		bad := func() int {
			return len(svc.getOpenAIWSStateStore().GetSessionBadEncryptedSlots(a.request.encryptedLineageGroup, openAIEncryptedLineageVersionedSession(a.request.session, a.credentialVersion), account.ID))
		}
		out := m3Run{next: string(signal.next), replaced: len(a.state.replaced), badNow: bad()}
		a.succeeded(ctx)
		out.badOK = bad()
		out.clues, _ = originRetryWoulds(record)
		return out
	}
	for _, payload := range []string{
		`{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_one"}}`,
		`{"error":{"message":"Encrypted content is invalid for this conversation"}}`,
	} {
		off := run(resilience.OriginRetryOff, payload)
		require.Empty(t, off.clues)
		for _, mode := range []resilience.OriginRetryMode{resilience.OriginRetryShadow, resilience.OriginRetryOn} {
			got := run(mode, payload)
			require.Equal(t, off.next, got.next, mode)
			require.Equal(t, off.replaced, got.replaced, mode)
			require.Equal(t, off.badNow, got.badNow, mode)
			require.Equal(t, off.badOK, got.badOK, mode)
			require.Equal(t, []string{"current_task:would_no_action"}, got.clues, mode)
		}
	}
}

// A stored origin_retry=on (global or in a group override) loads with the
// rest of the document, runs as shadow in every turn and records no
// origin_retry bucket; saving it is rejected with the values to write, and
// the stored document is left as it was until off or shadow is saved.
func TestOriginRetryStoredOnLoadsAndRunsAsShadow(t *testing.T) {
	withResilienceSettings(t, nil)
	ctx := context.Background()
	repo := newMockSettingRepo()
	const stored = `{"budget":{"max_attempts":3},"encrypted_state":{"origin_retry":"on",` +
		`"group_overrides":{"4":{"origin_retry":"on","rollout_percent":50}}}}`
	repo.data[resilience.SettingKey] = stored
	svc := NewResilienceService(repo, nil)
	require.NoError(t, svc.reloadSettings(ctx), "a stored on loads")
	require.Equal(t, 3, resilience.Current().Budget.MaxAttempts, "the rest of the document applies")
	require.Equal(t, resilience.OriginRetryOn, resilience.Current().EncryptedState.OriginRetry)

	for _, group := range []int64{1, 4} {
		for i := 0; i < 20; i++ {
			st := resilience.NewRequestState()
			st.SetGroup(group)
			record := opaquestate.NewRecorder()
			turn, _ := st.BeginOpaqueTurn(record, opaquestate.TenantDigester{})
			st.SetSession(group, fmt.Sprintf("session-%d", i), nil)
			view := turn.EncryptedState()
			require.Equal(t, resilience.OriginRetryShadow, view.OriginRetry, "group %d runs as shadow", group)
			require.True(t, view.OriginRetryBucket.IsZero(), "group %d", group)
			for _, a := range record.Snapshot().Assignments {
				require.NotEqual(t, opaquestate.ExperimentOriginRetry, a.Experiment, "no trial of a behavior that does not exist")
			}
		}
	}

	_, err := svc.UpdateSettings(ctx, svc.GetSettings())
	require.ErrorContains(t, err, "encrypted_state.origin_retry must be off or shadow: on is not provided by this version")
	require.ErrorContains(t, err, "encrypted_state.group_overrides[4].origin_retry must be off or shadow: on is not provided by this version")
	require.Equal(t, stored, repo.data[resilience.SettingKey], "a rejected save stores nothing")

	next := svc.GetSettings()
	next.EncryptedState.OriginRetry = resilience.OriginRetryShadow
	off := resilience.OriginRetryOff
	o := next.EncryptedState.GroupOverrides[4]
	o.OriginRetry = &off
	next.EncryptedState.GroupOverrides[4] = o
	_, err = svc.UpdateSettings(ctx, next)
	require.NoError(t, err)
	require.Equal(t, "shadow", gjson.Get(repo.data[resilience.SettingKey], "encrypted_state.origin_retry").String())
	require.Equal(t, "off", gjson.Get(repo.data[resilience.SettingKey], "encrypted_state.group_overrides.4.origin_retry").String())
}
