//go:build unit

package opaquestate

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestOpaqueStateCensusResponses(t *testing.T) {
	body := []byte(`{"model":"m","input":[
		{"role":"user","content":"hi"},
		{"type":"reasoning","encrypted_content":"r1"},
		{"type":"reasoning","encrypted_content":""},
		{"type":"compaction","encrypted_content":"c1"},
		{"type":"context_compaction"},
		{"type":"context_compaction","encrypted_content":"c2"},
		{"type":"message","role":"assistant","content":[{"type":"output_text","text":"x"}]},
		{"type":"function_call","name":"spawn","arguments":"{}","encrypted_function_args":["task"]},
		{"type":"function_call","name":"odd","arguments":"{}","encrypted_function_args":"e","encrypted_content":"z"},
		{"type":"function_call","name":"plain","arguments":"{}","encrypted_function_args":null},
		{"type":"custom_tool_call","name":"t","encrypted_function_args":[]},
		{"type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"a1"},{"type":"input_text","text":"t"}]},
		{"type":"function_call_output","output":[{"type":"encrypted_content","encrypted_content":"o1"},{"type":"encrypted_content","encrypted_content":""}]},
		{"type":"custom_tool_call_output","output":[{"type":"encrypted_content","encrypted_content":"x1"}]},
		{"type":"message","role":"user","content":[{"type":"encrypted_content","encrypted_content":"m1"}],"encrypted_content":"m2"}
	],"tools":[{"type":"function","parameters":{"encrypted_content":{"type":"string"}}}]}`)
	c := census(body, PlatformOpenAI)
	require.True(t, c.State.IsZero())
	require.Equal(t, 1, c.Items.Get(CategoryReasoning))
	require.Equal(t, 1, c.Items.Get(CategoryCompaction))
	require.Equal(t, 1, c.Items.Get(CategoryContextCompaction), "context_compaction counts only with ciphertext")
	// As the verification families define it: only a non-empty list of
	// encrypted parameter names makes a collaboration call; the field in any
	// other shape is anomalous and counts nowhere (not other_encrypted).
	require.Equal(t, 1, c.Items.Get(CategoryCollabCall), "only the call with encrypted arguments")
	require.Equal(t, 1, c.Items.Get(CategoryAgentMessage))
	require.Equal(t, 1, c.Items.Get(CategoryFunctionOutput))
	require.Equal(t, 3, c.Items.Get(CategoryOtherEncrypted))
	require.Equal(t, 1, c.Protected.Get(ProtectedCheckpoint))
	// The tail after the last model-written item (the function_call) holds
	// the agent_message part and the function_call_output part.
	require.Equal(t, 2, c.Protected.Get(ProtectedCurrentTask))

	grok := census([]byte(`{"input":[{"type":"reasoning","encrypted_content":"r"}]}`), PlatformGrok)
	require.Equal(t, 1, grok.Items.Get(CategoryGrokReasoning))
	require.Zero(t, grok.Items.Get(CategoryReasoning))
}

func TestOpaqueStateCensusTailEndsAtAssistantMessages(t *testing.T) {
	// An assistant message without an explicit type is model output too.
	body := []byte(`{"input":[
		{"type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"a"}]},
		{"role":"assistant","content":"done"},
		{"type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"b"}]}]}`)
	c := census(body, PlatformOpenAI)
	require.Equal(t, 2, c.Items.Get(CategoryAgentMessage))
	require.Equal(t, 1, c.Protected.Get(ProtectedCurrentTask))
}

func TestOpaqueStateCensusAnthropicAndGemini(t *testing.T) {
	body := []byte(`{"messages":[
		{"role":"user","content":"plain"},
		{"role":"assistant","content":[
			{"type":"thinking","thinking":"t","signature":"s1"},
			{"type":"thinking","thinking":"t","signature":""},
			{"type":"redacted_thinking","data":"d1"},
			{"type":"web_search_tool_result","content":[{"encrypted_content":"w1"},{"encrypted_content":"w2"},{"url":"u"}]},
			{"type":"web_search_tool_result","content":{"type":"error"}},
			{"type":"text","text":"\"signature\""}]}]}`)
	c := census(body, PlatformAnthropic)
	require.True(t, c.State.IsZero())
	require.Equal(t, 1, c.Items.Get(CategoryClaudeThinking))
	require.Equal(t, 1, c.Items.Get(CategoryClaudeRedacted))
	require.Equal(t, 2, c.Items.Get(CategoryClaudeSearch))

	gemini := []byte(`{"contents":[{"role":"model","parts":[{"text":"x","thoughtSignature":"g1"},` +
		`{"functionCall":{"name":"f"},"thought_signature":"g2"},{"functionCall":{"name":"g"},"thoughtSignature":"g3"},{"text":"y"}]}]}`)
	require.Equal(t, 3, census(gemini, PlatformGemini).Items.Get(CategoryGeminiSignature))
	wrapped := []byte(`{"project":"p","request":{"contents":[{"parts":[{"thoughtSignature":"g"}]}]}}`)
	require.Equal(t, 1, TakeCensus(wrapped, PlatformAntigravity, DispatchRootGeminiRequest, NewBudget(time.Hour)).Items.Get(CategoryGeminiSignature))
}

// census counts body as a whole request with an unlimited budget.
func census(body []byte, platform Platform) Census {
	return TakeCensus(body, platform, DispatchRootRequest, NewBudget(time.Hour))
}

func TestOpaqueStateCensusStates(t *testing.T) {
	// Not JSON: unknown (nothing is guessed from text).
	c := census([]byte(`not json at all`), PlatformOpenAI)
	require.Equal(t, CensusUnknown, c.State)
	require.True(t, c.Items.IsZero())

	// A JSON request without protocol containers is complete and empty.
	c = census([]byte(`{"model":"m","prompt":"hello"}`), PlatformOpenAI)
	require.True(t, c.State.IsZero())
	require.True(t, c.Items.IsZero())

	// Malformed: unknown, and nothing counted is kept.
	c = census([]byte(`{"input":[{"type":"reasoning","encrypted_content":"r"}`), PlatformOpenAI)
	require.Equal(t, CensusUnknown, c.State)
	require.True(t, c.Items.IsZero())

	// A container named twice is refused.
	c = census([]byte(`{"input":[],"input":[{"type":"reasoning","encrypted_content":"r"}]}`), PlatformOpenAI)
	require.Equal(t, CensusUnknown, c.State)

	// An item with a repeated key counts nothing and makes the census a
	// lower bound.
	c = census([]byte(`{"input":[{"type":"reasoning","encrypted_content":"r","type":"message"},`+
		`{"type":"reasoning","encrypted_content":"r"}]}`), PlatformOpenAI)
	require.Equal(t, CensusPartial, c.State)
	require.Equal(t, 1, c.Items.Get(CategoryReasoning))

	// Oversized: unknown without reading.
	big := make([]byte, MaxCensusBodyBytes+1)
	require.Equal(t, CensusUnknown, census(big, PlatformOpenAI).State)

	// No budget left: unknown without reading; a nil budget has none.
	require.Equal(t, CensusUnknown, TakeCensus([]byte(`{"input":[]}`), PlatformOpenAI, DispatchRootRequest, nil).State)
	spent := NewBudget(0)
	require.Equal(t, CensusUnknown, TakeCensus([]byte(`{"input":[]}`), PlatformOpenAI, DispatchRootRequest, spent).State)

	// Entry budget: the census stops and says partial.
	var b strings.Builder
	_, _ = b.WriteString(`{"input":[`)
	for i := 0; i < MaxCensusEntries+10; i++ {
		if i > 0 {
			_ = b.WriteByte(',')
		}
		_, _ = b.WriteString(`{"type":"reasoning","encrypted_content":"r"}`)
	}
	_, _ = b.WriteString(`]}`)
	c = census([]byte(b.String()), PlatformOpenAI)
	require.Equal(t, CensusPartial, c.State)
	require.Positive(t, c.Items.Get(CategoryReasoning))
	require.True(t, c.Protected.IsZero(), "a cut-short census claims no protected slots")
}

// The census reads the logical request where its root says, with the
// verification scanner's rules; a protected item behind an envelope is
// never missed while the census says complete.
func TestOpaqueStateCensusRoots(t *testing.T) {
	ws := func(frame string) Census {
		return TakeCensus([]byte(frame), PlatformOpenAI, DispatchRootWSResponseCreate, NewBudget(time.Hour))
	}
	flat := ws(`{"type":"response.create","model":"m","input":[{"type":"reasoning","encrypted_content":"r"},` +
		`{"type":"compaction","encrypted_content":"c"}]}`)
	require.True(t, flat.State.IsZero())
	require.Equal(t, 1, flat.Items.Get(CategoryReasoning))
	require.Equal(t, 1, flat.Protected.Get(ProtectedCheckpoint))

	nested := ws(`{"type":"response.create","response":{"model":"m","input":[{"type":"reasoning","encrypted_content":"r"},` +
		`{"type":"compaction","encrypted_content":"c"}]}}`)
	require.True(t, nested.State.IsZero())
	require.Equal(t, 1, nested.Items.Get(CategoryReasoning), "the request inside response.create is counted")
	require.Equal(t, 1, nested.Protected.Get(ProtectedCheckpoint))

	for _, frame := range []string{
		`{"type":"response.create","input":[],"response":{"input":[{"type":"reasoning","encrypted_content":"r"}]}}`,
		`{"type":"response.cancel","input":[{"type":"reasoning","encrypted_content":"r"}]}`,
		`{"input":[{"type":"reasoning","encrypted_content":"r"}]}`,
		`{"type":"response.create","response":null}`,
		`{"type":"response.create","type":"response.create","input":[]}`,
	} {
		require.Equal(t, CensusUnknown, ws(frame).State, frame)
	}

	gemini := func(body string) Census {
		return TakeCensus([]byte(body), PlatformGemini, DispatchRootGeminiRequest, NewBudget(time.Hour))
	}
	env := gemini(`{"model":"m","project":"p","request":{"contents":[{"parts":[{"thoughtSignature":"g"}]}]}}`)
	require.True(t, env.State.IsZero())
	require.Equal(t, 1, env.Items.Get(CategoryGeminiSignature))
	require.Equal(t, CensusUnknown, gemini(`{"request":{"contents":[]},"contents":[{"parts":[{"thoughtSignature":"g"}]}]}`).State)
	require.Equal(t, CensusUnknown, gemini(`{"contents":[{"parts":[{"thoughtSignature":"g"}]}]}`).State)

	// The request root reads the body itself: an envelope's inner request
	// is not part of it (a sender declares the envelope root instead).
	require.Zero(t, census([]byte(`{"request":{"contents":[{"parts":[{"thoughtSignature":"g"}]}]}}`), PlatformGemini).Items.Get(CategoryGeminiSignature))
}

func TestOpaqueStateCensusEscapedNames(t *testing.T) {
	// Names spelled with escapes are the same names (as for the verification
	// scanner).
	body := []byte(`{"in\u0070ut":[{"type":"re\u0061soning","encrypted\u005fcontent":"r"},` +
		`{"type":"function_call","encrypted_function_\u0061rgs":["a"]}]}`)
	require.NotContains(t, string(body), "encrypted_content")
	c := census(body, PlatformOpenAI)
	require.True(t, c.State.IsZero())
	require.Equal(t, 1, c.Items.Get(CategoryReasoning))
	require.Equal(t, 1, c.Items.Get(CategoryCollabCall))

	// An escaped spelling of a key already present is a repeat: the object
	// is ambiguous, counts nothing, and the census is a lower bound.
	for _, tc := range []struct {
		name, body string
		platform   Platform
		category   Category
	}{
		{"responses item", `{"input":[{"type":"reasoning","encrypted_content":"r","encrypted\u005fcontent":"s"}]}`, PlatformOpenAI, CategoryReasoning},
		{"claude block", `{"messages":[{"role":"assistant","content":[{"type":"thinking","thinking":"t","signature":"s","\u0073ignature":"s2"}]}]}`, PlatformAnthropic, CategoryClaudeThinking},
		{"gemini part spellings", `{"contents":[{"parts":[{"thoughtSignature":"a","thought_signature":"b"}]}]}`, PlatformGemini, CategoryGeminiSignature},
		{"gemini part escape", `{"contents":[{"parts":[{"thoughtSignature":"a","thought\u0053ignature":"b"}]}]}`, PlatformGemini, CategoryGeminiSignature},
		{"encrypted part", `{"input":[{"type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"a","encrypted\u005fcontent":"b"}]}]}`, PlatformOpenAI, CategoryAgentMessage},
		{"search result", `{"messages":[{"content":[{"type":"web_search_tool_result","content":[{"encrypted_content":"a","encrypted\u005fcontent":"b"}]}]}]}`, PlatformAnthropic, CategoryClaudeSearch},
		{"message content twice", `{"messages":[{"content":[{"type":"thinking","signature":"s"}],"content":[]}]}`, PlatformAnthropic, CategoryClaudeThinking},
	} {
		c := census([]byte(tc.body), tc.platform)
		require.Equal(t, CensusPartial, c.State, tc.name)
		require.Zero(t, c.Items.Get(tc.category), tc.name)
	}

	// An invalid escape is not JSON: unknown.
	require.Equal(t, CensusUnknown, census([]byte(`{"in\qput":[]}`), PlatformOpenAI).State)

	// A long escaped key cannot be a protocol name and is never decoded.
	long := []byte(`{"` + strings.Repeat(`\u0061`, 4096) + `":[],"input":[{"type":"reasoning","encrypted_content":"r"}]}`)
	short := []byte(`{"a":[],"input":[{"type":"reasoning","encrypted_content":"r"}]}`)
	unlimited := NewBudget(time.Hour)
	allocs := func(body []byte) float64 {
		return testing.AllocsPerRun(5, func() { _ = TakeCensus(body, PlatformOpenAI, DispatchRootRequest, unlimited) })
	}
	require.Equal(t, allocs(short), allocs(long), "a long escaped key allocates nothing more")
	require.Equal(t, 1, census(long, PlatformOpenAI).Items.Get(CategoryReasoning))

	// A call without the field is an ordinary item: its ciphertext counts as
	// other_encrypted, as in the verification families.
	plain := []byte(`{"input":[{"type":"function_call","name":"f","encrypted_content":"x"}]}`)
	c = census(plain, PlatformOpenAI)
	require.Zero(t, c.Items.Get(CategoryCollabCall))
	require.Equal(t, 1, c.Items.Get(CategoryOtherEncrypted))
}

// pathologicalBodies are shapes whose scan cost is dominated by one long
// run (whitespace, a string full of escapes, a huge number, a long run of
// backslashes, deep unrelated containers): every one must stop at the
// budget, never after reading the whole body.
func pathologicalBodies(size int) map[string][]byte {
	return map[string][]byte{
		"whitespace":   []byte(`{"input":` + strings.Repeat(" ", size) + `[]}`),
		"escapes":      []byte(`{"prompt":"` + strings.Repeat(`a\"`, size/3) + `","input":[]}`),
		"number":       []byte(`{"n":` + strings.Repeat("1", size) + `,"input":[]}`),
		"backslashes":  []byte(`{"prompt":"` + strings.Repeat(`\\`, size/2) + `","input":[]}`),
		"containers":   []byte(`{"tools":[` + strings.Repeat(strings.Repeat("[", 64)+strings.Repeat("]", 64)+",", size/129) + `[]],"input":[]}`),
		"tiny values":  []byte(`{"tools":[` + strings.Repeat("1,", size/2) + `1],"input":[]}`),
		"plain string": []byte(`{"prompt":"` + strings.Repeat("lorem ipsum ", size/12) + `","input":[]}`),
		"quoted text":  []byte(`{"input":[{"role":"user","content":"` + strings.Repeat(`say \"hi\" `, size/12) + `"}]}`),
	}
}

func TestOpaqueStateCensusStopsAtItsBudget(t *testing.T) {
	const budget = time.Millisecond
	for name, body := range pathologicalBodies(24 << 20) {
		t.Run(name, func(t *testing.T) {
			// The fastest of a few runs: a loaded machine may preempt one.
			best := time.Hour
			var c Census
			for range 3 {
				start := time.Now()
				c = TakeCensus(body, PlatformOpenAI, DispatchRootRequest, NewBudget(budget))
				best = min(best, time.Since(start))
			}
			// A body read to its end within the budget is complete (a long
			// plain string is skipped at memory speed); one the budget does
			// not cover is partial. Either way the scan stops in time.
			require.NotEqual(t, CensusUnknown, c.State)
			require.Less(t, best, budget+50*time.Millisecond, "the scan stops at its budget")
		})
	}
	// The same shapes, small, are counted completely.
	for name, body := range pathologicalBodies(4 << 10) {
		require.True(t, census(body, PlatformOpenAI).State.IsZero(), name)
	}
	// Nesting deeper than the bracket stack is not counted, and is refused
	// as soon as it is reached.
	deep := []byte(`{"tools":` + strings.Repeat("[", 12<<20) + strings.Repeat("]", 12<<20) + `,"input":[]}`)
	start := time.Now()
	require.Equal(t, CensusUnknown, TakeCensus(deep, PlatformOpenAI, DispatchRootRequest, NewBudget(budget)).State)
	require.Less(t, time.Since(start), budget+50*time.Millisecond)
}

func TestOpaqueStateBodyFingerprint(t *testing.T) {
	fp := func(b []byte) BodyFingerprint { return FingerprintBody(b, NewBudget(time.Hour)) }
	a := fp([]byte(`{"a":1}`))
	b := fp([]byte(`{"a":1}`))
	c := fp([]byte(`{"a":2}`))
	require.False(t, a.IsZero())
	require.Equal(t, a, b)
	require.NotEqual(t, a, c)
	require.True(t, fp(nil).IsZero())
	require.Equal(t, "opaquestate.BodyFingerprint", fmt.Sprint(a))

	// The digest covers every byte: bodies of the same length that differ
	// only in the middle (far from both ends) differ.
	long1 := bytes.Repeat([]byte("x"), 1<<20)
	long2 := bytes.Clone(long1)
	long2[len(long2)/2] = 'y'
	require.NotEqual(t, fp(long1), fp(long2))

	// A budget that does not reach the end gives no fingerprint at all.
	require.True(t, FingerprintBody(long1, NewBudget(0)).IsZero())
	require.True(t, FingerprintBody(long1, nil).IsZero())
	huge := make([]byte, 24<<20)
	start := time.Now()
	require.True(t, FingerprintBody(huge, NewBudget(time.Millisecond)).IsZero())
	require.Less(t, time.Since(start), 50*time.Millisecond)

	tenant := testTenant(t, 7)
	r := NewRecorder()
	r.RecordChainBody(tenant, a)
	r.RecordChainSession(tenant, "session-key")
	require.False(t, r.Snapshot().Chain.Trusted, "trust comes from the session source, not the caller")
	for _, src := range []SessionSource{SessionBodyKey, SessionParentResponse, SessionContentSeed, SessionFallback, SessionNone, SessionUnknown} {
		other := NewRecorder()
		other.RecordSessionSource(src)
		other.RecordChainSession(tenant, "session-key")
		require.False(t, other.Snapshot().Chain.Trusted, "%s is not session evidence", src)
	}
	r.RecordSessionSource(SessionHeader)
	snap := r.Snapshot()
	require.NotNil(t, snap.Chain)
	require.True(t, snap.Chain.Trusted)
	require.False(t, r.Empty(), "a chain alone is exported")
	raw, err := r.JSON()
	require.NoError(t, err)
	require.NotContains(t, string(raw), "session-key")

	// Another tenant digests the same body differently; no tenant, no chain.
	other := NewRecorder()
	other.RecordChainBody(testTenant(t, 8), a)
	require.False(t, other.Snapshot().Chain.Body.Equal(snap.Chain.Body))
	none := NewRecorder()
	none.RecordChainBody(TenantDigester{}, a)
	none.RecordChainSession(TenantDigester{}, "s")
	require.True(t, none.Empty())

	p := NewRecorder()
	p.RecordPlatform(PlatformAnthropic)
	require.False(t, p.Empty(), "a platform alone is exported")
}

func TestOpaqueStateBudgetIsShared(t *testing.T) {
	b := NewBudget(time.Millisecond)
	clk := b.Step()
	time.Sleep(2 * time.Millisecond)
	require.True(t, clk.Over())
	clk.Done()
	require.LessOrEqual(t, b.Left(), time.Duration(0))
	next := b.Step()
	require.True(t, next.Over(), "a later step of a spent budget starts over")
	var nilBudget *Budget
	nb := nilBudget.Step()
	require.True(t, nb.Over())
	nb.Done()
}

func TestOpaqueStateDispatchOutState(t *testing.T) {
	r := NewRecorder()
	var out CategoryCounts
	out.Add(CategoryReasoning, 2)
	r.BeginDispatch(DispatchStart{AccountID: 1, Out: out})
	r.BeginDispatch(DispatchStart{AccountID: 1, Out: out, OutState: CensusUnknown})
	r.BeginDispatch(DispatchStart{AccountID: 1, Out: out, OutState: CensusPartial})
	r.RecordCensus(Census{Items: out, State: CensusUnknown})
	raw, err := r.JSON()
	require.NoError(t, err)
	var doc struct {
		In       json.RawMessage `json:"in"`
		InState  string          `json:"in_state"`
		Dispatch []struct {
			Out      json.RawMessage `json:"out"`
			OutState string          `json:"out_state"`
		} `json:"dispatch"`
	}
	require.NoError(t, json.Unmarshal(raw, &doc))
	require.JSONEq(t, `{"reasoning":2}`, string(doc.Dispatch[0].Out))
	require.Empty(t, doc.Dispatch[0].OutState)
	require.Equal(t, "null", string(doc.Dispatch[1].Out))
	require.Equal(t, "unknown", doc.Dispatch[1].OutState)
	require.JSONEq(t, `{"reasoning":2}`, string(doc.Dispatch[2].Out))
	require.Equal(t, "partial", doc.Dispatch[2].OutState)
	require.Equal(t, "unknown", doc.InState)
	require.JSONEq(t, `{"protected":null}`, string(doc.In), "an unknown census keeps no counts and reports no protected slot")
}

// censusBody builds a Responses body of about size bytes: conversation
// turns of user text, encrypted reasoning, a function call and its output,
// the shape of a long agent session.
func censusBody(size int) []byte {
	var b bytes.Buffer
	_, _ = b.WriteString(`{"model":"m","stream":true,"tools":[{"type":"function","name":"f","parameters":{"type":"object","properties":{"a":{"type":"string"}}}}],"input":[`)
	cipher := strings.Repeat("QUJD", 2048) // 8 KiB of base64
	text := strings.Repeat("lorem ipsum ", 200)
	for i := 0; b.Len() < size; i++ {
		if i > 0 {
			_ = b.WriteByte(',')
		}
		fmt.Fprintf(&b, `{"role":"user","content":[{"type":"input_text","text":%q}]},`, text)
		fmt.Fprintf(&b, `{"type":"reasoning","id":"rs_%d","summary":[],"encrypted_content":%q},`, i, cipher)
		fmt.Fprintf(&b, `{"type":"function_call","call_id":"c%d","name":"f","arguments":"{\"a\":\"b\"}"},`, i)
		fmt.Fprintf(&b, `{"type":"function_call_output","call_id":"c%d","output":%q}`, i, text)
	}
	_, _ = b.WriteString(`]}`)
	return b.Bytes()
}

func TestOpaqueStateCensusCost(t *testing.T) {
	body := censusBody(8 << 20)
	allocs := testing.AllocsPerRun(5, func() { _ = census(body, PlatformOpenAI) })
	small := censusBody(64 << 10)
	smallAllocs := testing.AllocsPerRun(5, func() { _ = census(small, PlatformOpenAI) })
	require.LessOrEqual(t, allocs, smallAllocs+2, "allocations do not grow with the body")
	c := census(body, PlatformOpenAI)
	require.True(t, c.State.IsZero(), "an 8 MiB body is counted completely given the time")
	require.Positive(t, c.Items.Get(CategoryReasoning))
}

func BenchmarkOpaqueStateCensus(b *testing.B) {
	for _, mib := range []int{1, 8, 32} {
		body := censusBody(mib<<20 - 4096)
		b.Run(fmt.Sprintf("%dMiB", mib), func(b *testing.B) {
			b.ReportAllocs()
			b.SetBytes(int64(len(body)))
			for i := 0; i < b.N; i++ {
				_ = census(body, PlatformOpenAI)
			}
		})
	}
}

func BenchmarkOpaqueStateBodyFingerprint(b *testing.B) {
	for _, mib := range []int{1, 8, 32} {
		body := censusBody(mib<<20 - 4096)
		b.Run(fmt.Sprintf("%dMiB", mib), func(b *testing.B) {
			b.ReportAllocs()
			b.SetBytes(int64(len(body)))
			for i := 0; i < b.N; i++ {
				_ = FingerprintBody(body, NewBudget(time.Hour))
			}
		})
	}
}

// A learning permit needs to know the turn's protected slots: a census cut
// short (partial: lower bounds) or not taken (unknown) grants none, even for
// an otherwise replaceable item.
func TestOpaqueStateLearningNeedsACompleteCensus(t *testing.T) {
	d := testDigester(t)
	tenant := testTenant(t, 42)
	errBody := []byte(`{"error":{"code":"invalid_encrypted_content","message":"The encrypted content for item rs_1 could not be verified."}}`)
	for _, tc := range []struct {
		name  string
		state CensusState
		want  bool
	}{
		{"complete", CensusState{}, true},
		{"partial", CensusPartial, false},
		{"unknown", CensusUnknown, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := NewRecorder()
			ctx := WithBinding(context.Background(), testBinding{r: r, d: tenant})
			r.RecordCensus(Census{State: tc.state})
			sent := []byte(`{"input":[{"type":"reasoning","id":"rs_1","encrypted_content":"c"},{"role":"user","content":"q"}]}`)
			seq := r.BeginDispatch(DispatchStart{AccountID: 7, Credential: d.Credential(IntPart(7)), Body: sent})
			ev, ok := VerifyNamedID(Dispatched(ctx, seq, sent), FamilyReasoning, NamedItemFromError(errBody), LocationCandidate{})
			require.True(t, ok)
			r.RecordRejection(Rejection{Seq: SeqRef(seq), Kind: KindCiphertextUnverifiable, Family: FamilyReasoning,
				Form: FormNamedID, Locator: ev.Locator()})
			id := r.RecordLearnedAction(LearnedAction{TriggerSeq: SeqRef(seq), Code: ActionReasoningOmit, Scope: ScopeItem, Count: 1}, ev)
			require.Equal(t, tc.want, r.Learned(id))
		})
	}
}
