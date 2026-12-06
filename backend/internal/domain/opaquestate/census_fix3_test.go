//go:build unit

package opaquestate

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func fullCensus(body string, platform Platform) Census {
	return TakeCensus([]byte(body), platform, DispatchRootRequest, NewBudget(time.Hour))
}

// The review's census counterexamples. A single input item object (a shape
// the gateway's repairs accept) is counted completely; an item naming its ID
// twice, also as a plain and an escaped spelling, is ambiguous; an ambiguous
// object next to a counted checkpoint leaves the census partial with no
// protected slot reported; unbalanced brackets and other shapes the census
// cannot determine are unknown.
func TestOpaqueStateCensusShapesAndAmbiguity(t *testing.T) {
	single := fullCensus(`{"model":"m","input":{"type":"compaction","encrypted_content":"c"}}`, PlatformOpenAI)
	require.True(t, single.Complete())
	require.Equal(t, 1, single.Items.Get(CategoryCompaction))
	require.Equal(t, 1, single.Protected.Get(ProtectedCheckpoint), "the only compaction is the checkpoint")

	for name, body := range map[string]string{
		"plain and escaped id": `{"input":[{"type":"reasoning","id":"rs_1","id":"rs_1","encrypted_content":"x"}]}`,
		"id twice":             `{"input":[{"type":"reasoning","id":"rs_1","id":"rs_2","encrypted_content":"x"}]}`,
	} {
		c := fullCensus(body, PlatformOpenAI)
		require.Equal(t, CensusPartial, c.State, name)
		require.Zero(t, c.Items.Get(CategoryReasoning), name)
	}

	mixed := fullCensus(`{"input":[{"type":"compaction","encrypted_content":"c"},{"type":"reasoning","type":"reasoning","encrypted_content":"x"}]}`, PlatformOpenAI)
	require.Equal(t, CensusPartial, mixed.State)
	require.Equal(t, 1, mixed.Items.Get(CategoryCompaction), "seen: a lower bound")
	require.True(t, mixed.Protected.IsZero(), "a partial census reports no protected slot")
	require.False(t, mixed.Complete())

	for name, body := range map[string]string{
		"unbalanced brackets":  `{"input":[],"tools":[{"a":1]}`,
		"unbalanced nested":    `{"tools":[[1}],"input":[]}`,
		"not a literal":        `{"temperature":tru,"input":[]}`,
		"not a number":         `{"temperature":1.,"input":[]}`,
		"messages a bad token": `{"messages":nul}`,
	} {
		require.False(t, json.Valid([]byte(body)), "%s is not JSON", name)
		require.Equal(t, CensusUnknown, fullCensus(body, PlatformOpenAI).State, name)
	}
	for name, body := range map[string]string{
		"input a number":     `{"input":1}`,
		"input true":         `{"input":true}`,
		"messages an object": `{"messages":{"role":"user","content":"x"}}`,
		"contents a string":  `{"contents":"x"}`,
	} {
		require.True(t, json.Valid([]byte(body)), name)
		require.Equal(t, CensusUnknown, fullCensus(body, PlatformOpenAI).State, "%s: a shape the protocols do not define", name)
	}

	for name, body := range map[string]string{
		"input text":    `{"input":"hello"}`,
		"input null":    `{"input":null}`,
		"messages null": `{"messages":null}`,
		"numbers":       `{"temperature":0.7,"top_p":1,"max":-2e10,"x":0,"input":[]}`,
	} {
		c := fullCensus(body, PlatformOpenAI)
		require.True(t, c.Complete(), name)
		require.True(t, c.Items.IsZero(), name)
	}
}

// "Only N" and "N seen" are told apart in the output: only a complete census
// reports protected slots (an empty set means none); a partial or unknown
// one writes protected as null, also after the storage normalization, which
// turns a stray protected count of a partial census into null.
func TestOpaqueStateCensusReportsProtectedOnlyWhenComplete(t *testing.T) {
	encode := func(c Census) string {
		r := NewRecorder()
		r.RecordCensus(c)
		raw, err := r.JSON()
		require.NoError(t, err)
		var doc struct {
			In json.RawMessage `json:"in"`
		}
		require.NoError(t, json.Unmarshal(raw, &doc))
		norm, err := NormalizeRecord(raw)
		require.NoError(t, err)
		var stored struct {
			In json.RawMessage `json:"in"`
		}
		require.NoError(t, json.Unmarshal(norm, &stored))
		require.JSONEq(t, string(doc.In), string(stored.In), "the stored form says the same")
		return string(doc.In)
	}
	var complete Census
	complete.Items.Add(CategoryCompaction, 1)
	require.JSONEq(t, `{"compaction":1,"protected":{}}`, encode(complete), "complete: none protected")
	complete.Protected.Add(ProtectedCheckpoint, 1)
	require.JSONEq(t, `{"compaction":1,"protected":{"checkpoint":1}}`, encode(complete))

	partial := Census{State: CensusPartial}
	partial.Items.Add(CategoryCompaction, 1)
	require.JSONEq(t, `{"compaction":1,"protected":null}`, encode(partial), "partial: seen, protected not reported")

	stray := []byte(`{"v":1,"record":"complete","in":{"compaction":1,"protected":{"checkpoint":1}},"in_state":"partial","not_sent":0,` +
		`"dispatch":[],"rejections":[],"actions":[],"shadow":[],"out":{"opaque_items":{},"merge_restored":0,"merge_identity_conflict":0},"placeholders":{}}`)
	norm, err := NormalizeRecord(stray)
	require.NoError(t, err)
	var stored struct {
		In json.RawMessage `json:"in"`
	}
	require.NoError(t, json.Unmarshal(norm, &stored))
	require.JSONEq(t, `{"compaction":1,"protected":null}`, string(stored.In))
}

// A key or value longer than any protocol name is decided by its length
// before any byte search: the comparison costs the same for 1 and 24 MiB
// (the review measured a second, unbudgeted scan of 9 µs to 300 µs).
func TestOpaqueStateCensusLongNamesAreNotScannedAgain(t *testing.T) {
	var s censusScan
	for _, size := range []int{1 << 20, 24 << 20} {
		raw := make([]byte, size)
		for i := range raw {
			raw[i] = 'k'
		}
		start := time.Now()
		for range 1000 {
			name, ok := s.protocolName(raw)
			require.True(t, ok)
			require.Nil(t, name)
		}
		// Scanning the name again would cost seconds at 24 MiB; the bound only
		// has to separate that from a constant lookup on a slow runner.
		require.Less(t, time.Since(start), 250*time.Millisecond, "%d bytes: constant", size)
	}
}
