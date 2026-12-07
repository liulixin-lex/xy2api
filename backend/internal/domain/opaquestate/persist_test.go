//go:build unit

package opaquestate

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/stretchr/testify/require"
)

// fullRecord exercises every part of the record.
func fullRecord(t *testing.T) *Recorder {
	t.Helper()
	d := testDigester(t)
	tenant := testTenant(t, 42)
	r := NewRecorder()
	ctx := WithBinding(context.Background(), testBinding{r: r, d: tenant})
	var in Census
	in.Items.Add(CategoryReasoning, 2)
	in.Protected.Add(ProtectedCheckpoint, 1)
	r.RecordCensus(in)
	r.RecordPlatform(PlatformOpenAI)
	r.RecordSessionSource(SessionHeader)
	r.ReplaceAssignments([]Assignment{{Experiment: ExperimentOriginRetry, Bucket: BucketControl, RuleVersion: 1}})
	r.RecordChainSession(tenant, "s")
	r.RecordChainBody(tenant, FingerprintBody([]byte(`{"x":1}`), NewBudget(time.Hour)))
	att := r.NewAttempt()
	att.NotePre(PreStoreFalseNormalize, 1)
	if conv, ok := ConversionFromNotice("tools[3].strict", "omit"); ok {
		att.NoteConversion(conv)
	}
	sent := []byte(`{"input":[{"type":"reasoning","id":"rs_1","encrypted_content":"c"}]}`)
	seq := att.Begin(DispatchStart{AccountID: 7, Credential: d.Credential(IntPart(7)), Out: in.Items, Body: sent})
	dropped := CategoryCounts{}
	dropped.Add(CategoryReasoning, 1)
	r.FinishDispatch(seq, DispatchResult{HTTPStatus: 400, Outcome: OutcomeRejected, Delivery: DeliveryNone,
		VendorDropped: &dropped, UpstreamRequestID: tenant.UpstreamRequestID("req")})
	errBody := []byte(`{"error":{"code":"invalid_encrypted_content","message":"The encrypted content for item rs_1 could not be verified."}}`)
	ev, ok := VerifyNamedID(Dispatched(ctx, seq, sent), FamilyReasoning, NamedItemFromError(errBody), LocationCandidate{})
	require.True(t, ok)
	r.RecordRejection(Rejection{Seq: SeqRef(seq), Platform: PlatformOpenAI, Kind: KindCiphertextUnverifiable,
		Family: FamilyReasoning, Form: FormNamedID, Carrier: CarrierHTTP, HTTPStatus: 400, Locator: ev.Locator(),
		Code: CodeInvalidEncryptedContent, RetryAfterSeconds: 3})
	id := r.RecordLearnedAction(LearnedAction{TriggerSeq: SeqRef(seq), Code: ActionReasoningOmit, Scope: ScopeItem, Count: 1}, ev)
	require.True(t, r.Learned(id), "the full record carries a learned action")
	seq2 := r.BeginDispatch(DispatchStart{AccountID: 7, OutState: CensusUnknown, Applied: []ActionID{id}})
	r.FinishDispatch(seq2, DispatchResult{HTTPStatus: 200, StreamStatus: StreamCompleted, Outcome: OutcomeOK,
		Delivery: DeliveryCompleted})
	r.RecordNotSent()
	r.RecordShadow(Shadow{Seq: SeqRef(seq), Policy: PolicyM3Strict, Would: WouldNotTrigger, RuleVersion: 2})
	r.AddOutputItems(CategoryReasoning, 1)
	r.AddMergeRestored(1)
	r.RecordMarkers(Markers{OutputScannable: false})
	r.RecordPlaceholder(PlaceholderM3, 1)
	r.RecordClassifyDiff(ClassifyDiff{Seq: SeqRef(seq), LegacyVersion: 1, PolicyVersion: 2, Takeover: true,
		Kind: KindCiphertextUnverifiable})
	r.RecordLateSignature(LateSignature{Seq: SeqRef(seq), ElapsedMS: 12, Stage: LateIneligible, Skip: LateSkipEarly})
	r.RecordOriginClue(OriginClue{Seq: SeqRef(seq), Proof: ProofPriorDispatch, OriginAccountID: 7})
	r.RecordPlaintextEntry(PlaintextEntry{Class: PlaintextDeclared, Applied: true})
	r.RecordContinuationFailure(ContinuationRecordExpired)
	r.RecordFinal(Final{Outcome: FinalCompleted, Delivery: DeliveryCompleted, HTTPStatus: 200})
	return r
}

func TestOpaqueStateNormalizeKeepsExportedRecords(t *testing.T) {
	r := fullRecord(t)
	raw, err := r.JSON()
	require.NoError(t, err)
	out, err := NormalizeRecord(raw)
	require.NoError(t, err)
	require.JSONEq(t, string(raw), string(out), "a record the recorder exported is stored unchanged")

	// Idempotent, and PostgreSQL's spaced read-back form normalizes to the
	// same document.
	again, err := NormalizeRecord(out)
	require.NoError(t, err)
	require.Equal(t, string(out), string(again))
	spaced := strings.ReplaceAll(strings.ReplaceAll(string(out), ":", ": "), ",", ", ")
	back, err := NormalizeRecord([]byte(spaced))
	require.NoError(t, err)
	require.Equal(t, string(out), string(back))

	// Minimal records: only integrity information, only assignments.
	bare := NewRecorder()
	bare.RecordNotSent()
	raw, err = bare.JSON()
	require.NoError(t, err)
	out, err = NormalizeRecord(raw)
	require.NoError(t, err)
	require.JSONEq(t, string(raw), string(out))
}

func TestOpaqueStateNormalizePreservesClassifierAndMarkerObservations(t *testing.T) {
	cases := []struct {
		name  string
		write func(*testing.T, *Recorder)
		field string
		want  string
	}{
		{"match only", func(t *testing.T, r *Recorder) {
			r.RecordClassifierObservation(ClassifyDiff{LegacyVersion: 1, PolicyVersion: 2,
				LegacyTakeover: true, Takeover: true, Kind: KindCiphertextUnverifiable,
				Family: FamilyReasoning, ClientRetry: RetryAfter, RetryAfterSeconds: 3}, nil)
		}, "classify_match", `[{"seq":null,"legacy_version":1,"policy_version":2,"legacy_takeover":true,"takeover":true,
			"kind":"ciphertext_unverifiable","family":"reasoning","client_retry":"after","retry_after_seconds":3}]`},
		{"unknown only", func(t *testing.T, r *Recorder) {
			r.recordUnknownRejection(UnknownRejection{Platform: PlatformOpenAI, Carrier: CarrierHTTP,
				HTTPStatus: 400, Keywords: ScanKeywords([]byte("encrypted signature")),
				MessageLen: MaxProjectedInput + 1, BodyPrefix: true})
		}, "unknown_rejection", `[{"seq":null,"platform":"openai","carrier":"http","http_status":400,
			"keywords":["encrypted","signature"],"message_len":65537,"body_prefix":true,"items":{}}]`},
		{"in flight", func(t *testing.T, r *Recorder) {
			require.True(t, r.BeginClassifierObservation())
			r.DropClassifierObservation()
		}, "record", `"unknown"`},
		{"indeterminate marker", func(t *testing.T, r *Recorder) {
			r.RecordMarkers(Markers{OutputScannable: true, InboundRolesUnscannable: true, Indeterminate: 2})
		}, "markers", `{"output_scannable":true,"in_history":null,"first_output":0,"user_quoted":null,"indeterminate":2}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := NewRecorder()
			tc.write(t, r)
			_, raw, err := r.Export()
			require.NoError(t, err)
			if tc.name == "in flight" {
				r.FinishClassifierObservation()
				r.DropClassifierObservation()
				require.False(t, r.BeginClassifierObservation())
				_, repeated, err := r.Export()
				require.NoError(t, err)
				require.Equal(t, raw, repeated)
			}
			out, err := NormalizeRecord(raw)
			require.NoError(t, err)
			back, err := NormalizeRecord(out)
			require.NoError(t, err)
			require.JSONEq(t, string(raw), string(back))
			var fields map[string]json.RawMessage
			require.NoError(t, json.Unmarshal(back, &fields))
			require.JSONEq(t, tc.want, string(fields[tc.field]))
			if tc.name == "in flight" {
				require.JSONEq(t, "1", string(fields["dropped"]))
			}
		})
	}
}

func TestOpaqueStateNormalizeRefusesWhatJSONBRejects(t *testing.T) {
	base := `{"v":1,"record":"complete","in":null,"not_sent":0,"dispatch":[],"rejections":[],"actions":[],"shadow":[],` +
		`"out":{"opaque_items":{},"merge_restored":0,"merge_identity_conflict":0},"placeholders":{}}`
	_, err := NormalizeRecord([]byte(base))
	require.NoError(t, err)

	cases := map[string]string{
		// The review's two counterexamples: PostgreSQL refuses them with
		// SQLSTATE 22P02 (lone surrogate escape) and 22003 (numeric range).
		"lone surrogate":     strings.Replace(base, `"record":"complete"`, `"record":"complete","session_source":"\ud800"`, 1),
		"numeric range":      strings.Replace(base, `"not_sent":0`, `"not_sent":1e1000000`, 1),
		"huge integer":       strings.Replace(base, `"not_sent":0`, `"not_sent":99999999999999999999`, 1),
		"fraction":           strings.Replace(base, `"not_sent":0`, `"not_sent":1.5`, 1),
		"negative":           strings.Replace(base, `"not_sent":0`, `"not_sent":-1`, 1),
		"over count":         strings.Replace(base, `"not_sent":0`, `"not_sent":65536`, 1),
		"nul in enum":        strings.Replace(base, `"record":"complete"`, `"record":"complete\u0000"`, 1),
		"free text enum":     strings.Replace(base, `"record":"complete"`, `"record":"anything"`, 1),
		"wrong version":      strings.Replace(base, `"v":1`, `"v":2`, 1),
		"version as string":  strings.Replace(base, `"v":1`, `"v":"1"`, 1),
		"category key":       strings.Replace(base, `"opaque_items":{}`, `"opaque_items":{"user text":1}`, 1),
		"dispatch shape":     strings.Replace(base, `"dispatch":[]`, `"dispatch":{}`, 1),
		"digest shape":       strings.Replace(base, `"placeholders":{}`, `"placeholders":{},"chain":{"session":"not-hex","trusted":true}`, 1),
		"too many dispatch":  strings.Replace(base, `"dispatch":[]`, `"dispatch":[`+strings.TrimSuffix(strings.Repeat(`{"seq":1,"account_id":1,"sent":"yes","receipts":1,"pre":{},"http_status":0},`, MaxDispatches+1), ",")+`]`, 1),
		"not an object":      `[1,2,3]`,
		"truncated":          base[:len(base)-1],
		"invalid utf8 bytes": strings.Replace(base, `"record":"complete"`, "\"record\":\"compl\xffete\"", 1),
	}
	for name, doc := range cases {
		t.Run(name, func(t *testing.T) {
			out, err := NormalizeRecord([]byte(doc))
			require.Error(t, err)
			require.Nil(t, out)
		})
	}

	// Unknown keys are not stored: the schema is a whitelist.
	extra := strings.Replace(base, `"v":1`, `"v":1,"note":"free text","dispatch_body":{"input":"secret"}`, 1)
	out, err := NormalizeRecord([]byte(extra))
	require.NoError(t, err)
	require.NotContains(t, string(out), "free text")
	require.NotContains(t, string(out), "secret")
	require.True(t, utf8.Valid(out))
	require.NotContains(t, string(out), `\u0000`)

	// Derived fields are recomputed, not trusted.
	lying := strings.Replace(base, `"actions":[]`, `"actions":[{"id":"a1","trigger_seq":null,"applied_seq":null,"action":"reasoning_omit","count":1,"lossy":false,"learned":false}]`, 1)
	out, err = NormalizeRecord([]byte(lying))
	require.NoError(t, err)
	var doc struct {
		Actions []struct {
			Lossy bool `json:"lossy"`
		} `json:"actions"`
	}
	require.NoError(t, json.Unmarshal(out, &doc))
	require.True(t, doc.Actions[0].Lossy)

	_, err = NormalizeRecord(nil)
	require.ErrorIs(t, err, ErrRecordEmpty)
	_, err = NormalizeRecord([]byte("null"))
	require.ErrorIs(t, err, ErrRecordEmpty)
	_, err = NormalizeRecord([]byte(`{"v":1,"pad":"` + strings.Repeat("x", maxRecordInputBytes) + `"}`))
	require.ErrorIs(t, err, ErrRecordSize)
}
