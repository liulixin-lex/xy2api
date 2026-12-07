//go:build unit

package opaquestate

import (
	"encoding/json"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"
)

type exportedDoc struct {
	Record  string `json:"record"`
	Session string `json:"session_source"`
	Final   *struct {
		Outcome  string `json:"outcome"`
		Delivery string `json:"delivery"`
		Action   string `json:"action"`
	} `json:"final"`
	Dispatch []struct {
		Delivery string `json:"delivery"`
	} `json:"dispatch"`
	Actions    []json.RawMessage `json:"actions"`
	Rejections []json.RawMessage `json:"rejections"`
}

func decodeExport(t *testing.T, raw []byte) exportedDoc {
	t.Helper()
	var d exportedDoc
	require.NoError(t, json.Unmarshal(raw, &d))
	return d
}

func dispatchDelivered(r *Recorder, d Delivery) int {
	seq := r.BeginDispatch(DispatchStart{AccountID: 7})
	r.FinishDispatch(seq, DispatchResult{HTTPStatus: 200, Outcome: OutcomeOK, Delivery: d})
	return seq
}

// The request-level terminal never says more than the last dispatch's
// delivery evidence, whoever recorded it first: a completion recorded
// before the export (the review's first timing) is lowered at the export;
// a failure after output needs semantic output; a delivery stronger than
// the evidence is lowered to it, or to unknown without any; the terminal's
// own action is kept.
func TestOpaqueStateExportCapsTheFinal(t *testing.T) {
	for _, tc := range []struct {
		name     string
		edit     func(*Recorder)
		final    Final
		outcome  string
		delivery string
	}{
		{"completed, last delivered", func(r *Recorder) { dispatchDelivered(r, DeliveryCompleted) },
			Final{Outcome: FinalCompleted, Delivery: DeliveryCompleted}, "completed", "completed"},
		{"completed written first, last only semantic output", func(r *Recorder) { dispatchDelivered(r, DeliverySemanticOutput) },
			Final{Outcome: FinalCompleted, Delivery: DeliveryCompleted}, "unknown", "semantic_output"},
		{"completed, no dispatch", func(*Recorder) {},
			Final{Outcome: FinalCompleted, Delivery: DeliveryCompleted}, "unknown", ""},
		{"completed, last dispatch established nothing", func(r *Recorder) {
			dispatchDelivered(r, DeliveryCompleted)
			r.BeginDispatch(DispatchStart{AccountID: 7})
		}, Final{Outcome: FinalCompleted, Delivery: DeliveryCompleted}, "unknown", ""},
		{"completed, last dispatch dropped by the limit", func(r *Recorder) {
			for range MaxDispatches {
				dispatchDelivered(r, DeliveryCompleted)
			}
			r.BeginDispatch(DispatchStart{AccountID: 7})
		}, Final{Outcome: FinalCompleted, Delivery: DeliveryCompleted}, "unknown", ""},
		{"failed after output without output evidence", func(r *Recorder) { dispatchDelivered(r, DeliveryHeadersCommitted) },
			Final{Outcome: FinalFailedAfterOutput, Delivery: DeliverySemanticOutput}, "unknown", "headers_committed"},
		{"failed after output with output evidence", func(r *Recorder) { dispatchDelivered(r, DeliverySemanticOutput) },
			Final{Outcome: FinalFailedAfterOutput, Delivery: DeliverySemanticOutput}, "failed_after_output", "semantic_output"},
		{"failed before any dispatch", func(r *Recorder) { r.RecordNotSent() },
			Final{Outcome: FinalFailed, Delivery: DeliveryNone}, "failed", "none"},
		{"canceled with committed headers and no evidence", func(r *Recorder) { r.BeginDispatch(DispatchStart{AccountID: 7}) },
			Final{Outcome: FinalCanceled, Delivery: DeliveryHeadersCommitted}, "canceled", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := NewRecorder()
			tc.edit(r)
			tc.final.Action = ActionOpaqueRefused
			require.True(t, r.RecordFinal(tc.final))
			snap, raw, err := r.Export()
			require.NoError(t, err)
			doc := decodeExport(t, raw)
			require.Equal(t, tc.outcome, doc.Final.Outcome)
			require.Equal(t, tc.delivery, doc.Final.Delivery)
			require.Equal(t, "opaque_refused", doc.Final.Action, "the terminal's own fields are kept")
			require.Equal(t, tc.outcome, snap.Final.Outcome.String(), "the returned snapshot is what was encoded")
			require.True(t, r.Sealed())
			again, _ := r.JSON()
			require.JSONEq(t, string(raw), string(again), "the sealed record is the exported one")
		})
	}
}

// A repair always has its refusal: an action without a classified
// rejection on its trigger dispatch makes the whole record unknown at the
// export, also when the record is sealed by Seal directly. A record without
// a session source says unknown; an empty record stays empty.
func TestOpaqueStateExportChecksRepairsAndSession(t *testing.T) {
	r := NewRecorder()
	seq := dispatchDelivered(r, DeliveryCompleted)
	r.RecordAction(Action{TriggerSeq: SeqRef(seq), Code: ActionReasoningOmit, Scope: ScopeItem, Count: 1})
	_, raw, err := r.Export()
	require.NoError(t, err)
	doc := decodeExport(t, raw)
	require.Equal(t, "unknown", doc.Record)
	require.Equal(t, "unknown", doc.Session)

	sealed := NewRecorder()
	sealed.RecordSessionSource(SessionHeader)
	sealed.RecordAction(Action{Code: ActionM3Marker, Scope: ScopeItem, Count: 1})
	sealed.Seal()
	raw, err = sealed.JSON()
	require.NoError(t, err)
	doc = decodeExport(t, raw)
	require.Equal(t, "unknown", doc.Record, "Seal applies the same check")
	require.Equal(t, "header", doc.Session)

	ok := NewRecorder()
	seq = dispatchDelivered(ok, DeliveryCompleted)
	ok.RecordRejection(Rejection{Seq: SeqRef(seq), Kind: KindUnconfirmed})
	ok.RecordAction(Action{TriggerSeq: SeqRef(seq), Code: ActionClaudeRetryText, Scope: ScopeRequest, Count: 1})
	_, raw, err = ok.Export()
	require.NoError(t, err)
	require.Equal(t, "complete", decodeExport(t, raw).Record)

	empty := NewRecorder()
	snap, raw, err := empty.Export()
	require.NoError(t, err)
	require.Nil(t, raw)
	require.Zero(t, snap.V)
	require.True(t, empty.Sealed())
	require.True(t, empty.Empty())
}

// The export is one critical section: a second producer that appends a
// dispatch and an action either lands before it (and is checked: the
// action has no trigger, the last dispatch delivered nothing, so the record
// is unknown and the terminal is not completed) or after it (and is
// dropped and counted). It can no longer land between a check and the seal
// (the review's second timing). The test holds the recorder's lock to start
// both at once, and runs the two fixed orders.
func TestOpaqueStateExportIsOneCriticalSection(t *testing.T) {
	prepare := func() *Recorder {
		r := NewRecorder()
		r.RecordSessionSource(SessionHeader)
		dispatchDelivered(r, DeliveryCompleted)
		r.RecordFinal(Final{Outcome: FinalCompleted, Delivery: DeliveryCompleted})
		return r
	}
	producer := func(r *Recorder) {
		seq := r.BeginDispatch(DispatchStart{AccountID: 8})
		r.RecordAction(Action{TriggerSeq: SeqRef(seq), Code: ActionReasoningOmit, Scope: ScopeItem, Count: 1})
	}
	check := func(t *testing.T, raw []byte) (producerLanded bool) {
		t.Helper()
		doc := decodeExport(t, raw)
		if len(doc.Dispatch) == 2 {
			// The producer's dispatch landed (and its action, unless the
			// export came between the producer's two writes).
			if len(doc.Actions) > 0 {
				require.Equal(t, "unknown", doc.Record, "an action without its refusal is not complete")
			}
			require.Equal(t, "unknown", doc.Final.Outcome, "the last dispatch delivered nothing")
			require.Empty(t, doc.Final.Delivery)
			return true
		}
		require.Len(t, doc.Dispatch, 1)
		require.Empty(t, doc.Actions)
		require.Equal(t, "complete", doc.Record)
		require.Equal(t, "completed", doc.Final.Outcome)
		return false
	}

	// Fixed order: the producer first.
	r := prepare()
	producer(r)
	_, raw, err := r.Export()
	require.NoError(t, err)
	require.True(t, check(t, raw))

	// Fixed order: the export first; the producer's writes are dropped and
	// counted.
	r = prepare()
	_, raw, err = r.Export()
	require.NoError(t, err)
	before := WritesAfterSeal()
	producer(r)
	require.Equal(t, uint64(2), WritesAfterSeal()-before)
	require.False(t, check(t, raw))
	after, _ := r.JSON()
	require.JSONEq(t, string(raw), string(after))

	// Both at once, released together from the recorder's lock.
	for range 200 {
		r := prepare()
		r.mu.Lock()
		var wg sync.WaitGroup
		var exported []byte
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, exported, _ = r.Export()
		}()
		go func() {
			defer wg.Done()
			producer(r)
		}()
		r.mu.Unlock()
		wg.Wait()
		check(t, exported)
		final, _ := r.JSON()
		require.JSONEq(t, string(exported), string(final), "nothing changed the record after its export")
	}
}
