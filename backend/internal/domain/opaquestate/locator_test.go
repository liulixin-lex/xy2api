//go:build unit

package opaquestate

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

const responsesDispatch = `{"model":"m","input":[
 {"type":"message","role":"user","content":[{"type":"input_text","text":"hi"}]},
 {"type":"reasoning","id":"rs_a","encrypted_content":"x"},
 {"role":"assistant","content":[{"type":"output_text","text":"ok"}]},
 {"type":"compaction","id":"cmp_a","encrypted_content":"y"},
 {"type":"function_call_output","call_id":"c","output":[{"type":"encrypted_content","encrypted_content":"z"}]},
 {"type":"agent_message","content":[{"type":"input_text","text":"t"},{"type":"encrypted_content","encrypted_content":"w"}]},
 {"type":"function_call","call_id":"c2","name":"spawn","arguments":"{}","encrypted_function_args":["e"]},
 {"type":"function_call","call_id":"c3","name":"lookup","arguments":"{}"},
 {"type":"message","role":"user","content":[{"type":"encrypted_content","encrypted_content":"v"}]},
 {"type":"reasoning","id":"rs_c","summary":[]},
 {"type":"custom_tool_call_output","call_id":"c4","output":[{"type":"encrypted_content","encrypted_content":"u"}]}]}`

const messagesDispatch = `{"messages":[
 {"role":"user","content":"hi"},
 {"role":"assistant","content":[{"type":"thinking","thinking":"t","signature":"s"},{"type":"text","text":"x"},
  {"type":"redacted_thinking","data":"d"},{"type":"thinking","thinking":"u"}]},
 {"role":"user","content":[{"type":"web_search_tool_result","tool_use_id":"w","content":[{"type":"web_search_result","url":"u","encrypted_content":"e"}]},
  {"type":"web_search_tool_result","tool_use_id":"v","content":{"type":"web_search_tool_result_error"}}]}]}`

const geminiDispatch = `{"contents":[{"role":"model","parts":[{"text":"a"},{"functionCall":{"name":"f"},"thoughtSignature":"s"},{"functionCall":{"name":"g"}}]}]}`

// dispatched records one dispatch on a fresh recorder (with an account, a
// credential and the body slice it sends) and binds that same slice to it
// under tenant.
func dispatched(t *testing.T, body string, tenant TenantDigester) (DispatchBody, *Recorder, int) {
	t.Helper()
	return dispatchedIn(t, body, tenant, DispatchRootRequest)
}

func dispatchedIn(t *testing.T, body string, tenant TenantDigester, root DispatchRoot) (DispatchBody, *Recorder, int) {
	t.Helper()
	r := NewRecorder()
	b := []byte(body)
	seq := r.BeginDispatch(DispatchStart{AccountID: 1, Credential: testCredential(t), Body: b})
	sent := DispatchedIn(WithBinding(context.Background(), testBinding{r: r, d: tenant}), seq, b, root)
	require.False(t, sent.IsZero())
	return sent, r, seq
}

func testCredential(t *testing.T) CredentialDigest {
	t.Helper()
	c := testDigester(t).Credential(IntPart(1), StringPart("v1"))
	require.False(t, c.IsZero())
	return c
}

// The named-index contract: the position exists in the body actually sent
// and the final layer it names proves the family by type and by its
// ciphertext or signature field. Plain text never proves an encrypted family.
func TestOpaqueStateLocationVerify(t *testing.T) {
	cases := []struct {
		param   string
		body    string
		family  Family
		ok      bool
		missing bool // VerifyMissing instead of Verify
	}{
		{"input[1].encrypted_content", responsesDispatch, FamilyReasoning, true, false},
		{"input[1]", responsesDispatch, FamilyGrokReasoning, true, false},
		{"input[1]", responsesDispatch, FamilyCompaction, false, false}, // wrong item type
		{"input[3]", responsesDispatch, FamilyCompaction, true, false},
		{"input[4].output", responsesDispatch, FamilyFunctionOutput, true, false},
		{"input[10]", responsesDispatch, FamilyFunctionOutput, false, false}, // custom tool output is other_encrypted
		{"input[10]", responsesDispatch, FamilyOtherEncrypted, true, false},
		{"input[9]", responsesDispatch, FamilyReasoning, false, false},                 // reasoning without ciphertext
		{"input[11]", responsesDispatch, FamilyReasoning, false, false},                // out of range
		{"input[0].content[0]", responsesDispatch, FamilyOtherEncrypted, false, false}, // input_text
		{"input[2].content[0]", responsesDispatch, FamilyOtherEncrypted, false, false}, // output_text
		{"input[0]", responsesDispatch, FamilyOtherEncrypted, false, false},            // a plain message
		{"input[8].content[0]", responsesDispatch, FamilyOtherEncrypted, true, false},
		{"input[8]", responsesDispatch, FamilyOtherEncrypted, true, false},
		{"input[0].content[4]", responsesDispatch, FamilyOtherEncrypted, false, false},
		{"input[5]", responsesDispatch, FamilyAgentMessage, true, false},
		{"input[5].content[1]", responsesDispatch, FamilyAgentMessage, true, false},
		{"input[5].content[0]", responsesDispatch, FamilyAgentMessage, false, false},   // the text part
		{"input[5].content[1]", responsesDispatch, FamilyOtherEncrypted, false, false}, // agent_message owns it
		{"input[5]", responsesDispatch, FamilyOtherEncrypted, false, false},
		{"input[6]", responsesDispatch, FamilyCollabCall, true, false},
		{"input[7]", responsesDispatch, FamilyCollabCall, false, false}, // an ordinary function call
		{"input[6]", responsesDispatch, FamilyOtherEncrypted, false, false},
		{"input[1]", responsesDispatch, FamilyReasoning, false, true}, // no missing form for input items
		{"input[1]", responsesDispatch, Family{}, false, false},
		{"input[1]", `{"input":"text"}`, FamilyReasoning, false, false},
		{"input[1]", `not json`, FamilyReasoning, false, false},
		{"messages.1.content.0", messagesDispatch, FamilyClaudeThinking, true, false},
		{"messages.1.content.0.signature", messagesDispatch, FamilyClaudeThinking, false, true}, // it has one
		{"messages.1.content.1", messagesDispatch, FamilyClaudeThinking, false, false},          // a text block
		{"messages.1.content.2", messagesDispatch, FamilyClaudeThinking, true, false},           // redacted_thinking with data
		{"messages.1.content.3", messagesDispatch, FamilyClaudeThinking, false, false},          // no signature
		{"messages.1.content.3.thinking.signature", messagesDispatch, FamilyClaudeThinking, true, true},
		{"messages.1.content.1", messagesDispatch, FamilyClaudeThinking, false, true},
		{"messages.0.content.0", messagesDispatch, FamilyClaudeThinking, false, false}, // string content has no blocks
		{"messages.2.content.0", messagesDispatch, FamilyClaudeSearch, true, false},
		{"messages.2.content.1", messagesDispatch, FamilyClaudeSearch, false, false}, // an error result, no ciphertext
		{"contents[0].parts[1]", geminiDispatch, FamilyGeminiSignature, true, false},
		{"contents[0].parts[1]", geminiDispatch, FamilyGeminiSignature, false, true}, // it is signed
		{"contents[0].parts[2]", geminiDispatch, FamilyGeminiSignature, false, false},
		{"contents[0].parts[2]", geminiDispatch, FamilyGeminiSignature, true, true},  // an unsigned call
		{"contents[0].parts[0]", geminiDispatch, FamilyGeminiSignature, false, true}, // text carries no signature
		{"contents[0].parts[3]", geminiDispatch, FamilyGeminiSignature, false, false},
		{"contents[0].parts[1]", geminiDispatch, FamilyReasoning, false, false},
	}
	for _, c := range cases {
		cand := ProjectParam(c.param).Candidate()
		require.False(t, cand.IsZero(), c.param)
		sent, _, seq := dispatched(t, c.body, TenantDigester{})
		verify := cand.Verify
		if c.missing {
			verify = cand.VerifyMissing
		}
		loc, ok := verify(sent, c.family)
		require.Equal(t, c.ok, ok, "%s %s missing=%v", c.param, c.family, c.missing)
		if !ok {
			require.True(t, loc.IsZero())
			continue
		}
		require.Equal(t, cand.Indices(), loc.Indices())
		require.Equal(t, cand.Position(), loc.Position())
		require.Equal(t, LocatorNamedIndex, loc.Source(), "a verified index is named_index, never named_id")
		require.Equal(t, SeqRef(seq), loc.Seq())
		require.Equal(t, c.family, loc.Family())
		require.True(t, loc.Item().IsZero())
	}

	for _, bad := range [][]int{{}, {1, 2, 3}, {-1}, {maxLocatorIndex + 1}} {
		_, ok := NewLocationCandidate(PositionInputItem, bad...)
		require.False(t, ok, bad)
	}
	_, ok := NewLocationCandidate(PositionMessageContent, 1)
	require.False(t, ok)
	_, ok = NewLocationCandidate(PositionContentBlock, 1)
	require.False(t, ok, "an ordinal alone cannot be verified")
	_, ok = NewLocationCandidate(PositionItemDigest, 1)
	require.False(t, ok)
	cand, _ := NewLocationCandidate(PositionInputItem, 1)
	_, ok = cand.Verify(DispatchBody{}, FamilyReasoning)
	require.False(t, ok, "an unbound body verifies nothing")
}

// A body is bound to a dispatch the pinned recorder issued.
func TestOpaqueStateDispatched(t *testing.T) {
	r := NewRecorder()
	ctx := NewContext(context.Background(), r)
	require.True(t, Dispatched(ctx, 1, []byte(`{}`)).IsZero(), "not issued yet")
	seq := r.BeginDispatch(DispatchStart{AccountID: 1})
	require.False(t, Dispatched(ctx, seq, []byte(`{}`)).IsZero())
	require.Equal(t, SeqRef(seq), Dispatched(ctx, seq, nil).Seq())
	require.True(t, Dispatched(ctx, 0, []byte(`{}`)).IsZero())
	require.True(t, Dispatched(context.Background(), seq, []byte(`{}`)).IsZero(), "no recorder")
	require.True(t, Dispatched(WithBinding(ctx, nil), seq, []byte(`{}`)).IsZero(), "masked")
}

// The named-ID contract: exactly one item carries the named ID, the item
// proves the family, and an index given with it agrees. Everything else
// fails, so learned=true can only follow a real match.
func TestOpaqueStateVerifyNamedID(t *testing.T) {
	tenant := testTenant(t, 42)
	named := func(id string) NamedItem {
		return NamedItemFromError([]byte(`{"error":{"code":"invalid_encrypted_content","item_id":"` + id + `"}}`))
	}
	sent, _, seq := dispatched(t, responsesDispatch, tenant)
	ev, ok := VerifyNamedID(sent, FamilyReasoning, named("rs_a"), LocationCandidate{})
	require.True(t, ok)
	require.False(t, ev.IsZero())
	loc := ev.Locator()
	require.Equal(t, LocatorNamedID, loc.Source())
	require.Equal(t, PositionInputItem, loc.Position())
	require.Equal(t, []int{1}, loc.Indices())
	require.True(t, ev.Item().Equal(tenant.Sum(DomainItemID, StringPart("rs_a"))), "digested in the turn's tenant scope")
	require.Equal(t, SeqRef(seq), ev.Seq())
	require.Equal(t, FamilyReasoning, ev.Family())

	agree := ProjectParam("input[1].encrypted_content").Candidate()
	_, ok = VerifyNamedID(sent, FamilyReasoning, named("rs_a"), agree)
	require.True(t, ok, "an index that agrees")
	conflict := ProjectParam("input[3]").Candidate()
	_, ok = VerifyNamedID(sent, FamilyReasoning, named("rs_a"), conflict)
	require.False(t, ok, "an index that points elsewhere")
	_, ok = VerifyNamedID(sent, FamilyReasoning, named("rs_a"), ProjectParam("messages.1.content.0").Candidate())
	require.False(t, ok, "an index of another protocol")

	_, ok = VerifyNamedID(sent, FamilyReasoning, named("rs_missing"), LocationCandidate{})
	require.False(t, ok, "absent ID")
	_, ok = VerifyNamedID(sent, FamilyCompaction, named("rs_a"), LocationCandidate{})
	require.False(t, ok, "the item does not prove the family")
	_, ok = VerifyNamedID(sent, FamilyReasoning, named("rs_c"), LocationCandidate{})
	require.False(t, ok, "a reasoning item without ciphertext")
	_, ok = VerifyNamedID(sent, FamilyClaudeThinking, named("rs_a"), LocationCandidate{})
	require.False(t, ok, "a family located outside input items")
	_, ok = VerifyNamedID(sent, FamilyReasoning, NamedItem{}, LocationCandidate{})
	require.False(t, ok, "nothing named")

	dup := `{"input":[{"type":"reasoning","id":"rs_d","encrypted_content":"a"},{"type":"reasoning","id":"rs_d","encrypted_content":"b"}]}`
	sentDup, _, _ := dispatched(t, dup, tenant)
	_, ok = VerifyNamedID(sentDup, FamilyReasoning, named("rs_d"), LocationCandidate{})
	require.False(t, ok, "a repeated ID")
	twoIDs := `{"input":[{"type":"reasoning","id":"rs_e","id":"rs_f","encrypted_content":"a"}]}`
	sentTwo, _, _ := dispatched(t, twoIDs, tenant)
	_, ok = VerifyNamedID(sentTwo, FamilyReasoning, named("rs_f"), LocationCandidate{})
	require.False(t, ok, "an item with two ID keys")
	escaped := `{"input":[{"type":"reasoning","id":"rs_g","encrypted_content":"a"}]}`
	sentEsc, _, _ := dispatched(t, escaped, tenant)
	_, ok = VerifyNamedID(sentEsc, FamilyReasoning, named("rs_g"), LocationCandidate{})
	require.True(t, ok, "IDs compare decoded")
	twoInputs := `{"input":[{"type":"reasoning","id":"rs_h","encrypted_content":"a"}],"input":[]}`
	sentTwoInputs, _, _ := dispatched(t, twoInputs, tenant)
	_, ok = VerifyNamedID(sentTwoInputs, FamilyReasoning, named("rs_h"), LocationCandidate{})
	require.False(t, ok, "a body with two input arrays")

	noTenant, _, _ := dispatched(t, responsesDispatch, TenantDigester{})
	_, ok = VerifyNamedID(noTenant, FamilyReasoning, named("rs_a"), LocationCandidate{})
	require.False(t, ok, "no trusted tenant, no item digest, no evidence")

	// Two reasoning items without IDs: whatever the error says, nothing
	// yields named_id evidence; an index yields named_index only.
	anonymous := `{"input":[{"role":"user","content":"a"},{"type":"reasoning","encrypted_content":"a"},{"type":"reasoning","encrypted_content":"b"}]}`
	sentAnon, rec, seqAnon := dispatched(t, anonymous, tenant)
	_, ok = VerifyNamedID(sentAnon, FamilyReasoning, named("rs_x"), ProjectParam("input[2]").Candidate())
	require.False(t, ok)
	loc, ok = ProjectParam("input[2]").Candidate().Verify(sentAnon, FamilyReasoning)
	require.True(t, ok)
	require.Equal(t, LocatorNamedIndex, loc.Source())
	id := rec.RecordLearnedAction(LearnedAction{TriggerSeq: SeqRef(seqAnon), Code: ActionReasoningOmit}, NegativeEvidence{})
	require.NotZero(t, id, "the action is recorded")
	require.False(t, rec.Snapshot().Actions[0].Learned(), "without evidence it is not learned")
	require.Equal(t, 1, rec.Snapshot().Invalid)
}

// The ID an error names comes from its error object or its anchored
// sentence; conflicting names name nothing, and the ID never prints.
func TestOpaqueStateNamedItemFromError(t *testing.T) {
	cases := map[string]string{
		`{"error":{"code":"invalid_encrypted_content","item_id":"rs_1"}}`:                                                          "rs_1",
		`{"error":{"itemId":"rs_2","message":"x"}}`:                                                                                "rs_2",
		`{"type":"response.failed","response":{"error":{"message":"The encrypted content for item rs_3 could not be verified."}}}`: "rs_3",
		`{"error":{"message":"{\"error\":{\"item_id\":\"rs_4\"}}"}}`:                                                               "rs_4",
		`The encrypted content for item rs_5 could not be verified.`:                                                               "rs_5",
		`{"error":{"item_id":"rs_6","message":"The encrypted content for item rs_6 could not be verified."}}`:                      "rs_6",
		`{"error":{"item_id":"rs_7","message":"The encrypted content for item rs_8 could not be verified."}}`:                      "",
		`{"error":{"item_id":"rs_9","itemId":"rs_10"}}`:                                                                            "",
		`{"error":{"code":"invalid_encrypted_content","param":"input[2]"}}`:                                                        "",
		`{"error":{"item_id":"` + strings.Repeat("a", maxNamedItemLength+1) + `"}}`:                                                "",
		``: "",
	}
	for body, want := range cases {
		require.Equal(t, want, NamedItemFromError([]byte(body)).id, body)
	}
	require.True(t, NamedItemFromError(make([]byte, MaxProjectedInput+1)).IsZero())
	n := NamedItemFromError([]byte(`{"error":{"item_id":"rs_secretish"}}`))
	for _, out := range []string{fmt.Sprint(n), fmt.Sprintf("%+v", n), fmt.Sprintf("%#v", n), n.String()} {
		require.NotContains(t, out, "rs_secretish")
	}
	raw, err := json.Marshal(n)
	require.NoError(t, err)
	require.Equal(t, "null", string(raw), "a named ID has no JSON form")
}

// The weak contract counts candidates: only exactly one yields a position,
// labelled sole_candidate (or unmatched_name), and it is never evidence.
func TestOpaqueStateSoleCandidate(t *testing.T) {
	tenant := testTenant(t, 7)
	named := func(id string) NamedItem { return NamedItemFromError([]byte(`{"error":{"item_id":"` + id + `"}}`)) }
	one := `{"input":[{"type":"reasoning","summary":[]},{"role":"user","content":"x"},{"type":"reasoning","encrypted_content":"a"}]}`
	two := `{"input":[{"type":"reasoning","encrypted_content":"a"},{"type":"reasoning","id":"rs_b","encrypted_content":"b"}]}`

	sent, _, seq := dispatched(t, one, tenant)
	loc, ok := SoleCandidate(sent, FamilyReasoning, NamedItem{})
	require.True(t, ok)
	require.Equal(t, LocatorSoleCandidate, loc.Source())
	require.Equal(t, []int{2}, loc.Indices(), "the reasoning item without ciphertext is no candidate")
	require.Equal(t, SeqRef(seq), loc.Seq())
	require.False(t, loc.Source().Learnable())

	loc, ok = SoleCandidate(sent, FamilyReasoning, named("rs_gone"))
	require.True(t, ok)
	require.Equal(t, LocatorUnmatchedName, loc.Source())
	require.Equal(t, []int{2}, loc.Indices())

	sentTwo, _, _ := dispatched(t, two, tenant)
	loc, ok = SoleCandidate(sentTwo, FamilyReasoning, NamedItem{})
	require.False(t, ok, "two candidates")
	require.True(t, loc.IsZero())
	loc, ok = SoleCandidate(sentTwo, FamilyReasoning, named("rs_gone"))
	require.False(t, ok)
	require.Equal(t, LocatorUnmatchedName, loc.Source())
	require.Equal(t, PositionItemDigest, loc.Position())
	require.True(t, loc.Item().Equal(tenant.Sum(DomainItemID, StringPart("rs_gone"))))
	require.Empty(t, loc.Indices())
	_, ok = SoleCandidate(sentTwo, FamilyReasoning, named("rs_b"))
	require.False(t, ok, "a named ID in the body is not a weak case")

	sentNoTenant, _, _ := dispatched(t, two, TenantDigester{})
	loc, ok = SoleCandidate(sentNoTenant, FamilyReasoning, named("rs_gone"))
	require.False(t, ok)
	require.Equal(t, LocatorUnmatchedName, loc.Source())
	require.True(t, loc.Position().IsZero(), "no tenant: source only")

	sentMsg, _, _ := dispatched(t, messagesDispatch, tenant)
	_, ok = SoleCandidate(sentMsg, FamilyClaudeThinking, NamedItem{})
	require.False(t, ok, "a thinking block and a redacted block")
	loc, ok = SoleCandidate(sentMsg, FamilyClaudeSearch, NamedItem{})
	require.True(t, ok)
	require.Equal(t, []int{2, 0}, loc.Indices())
	sentGem, _, _ := dispatched(t, geminiDispatch, tenant)
	loc, ok = SoleCandidate(sentGem, FamilyGeminiSignature, NamedItem{})
	require.True(t, ok)
	require.Equal(t, PositionGeminiPart, loc.Position())
	require.Equal(t, []int{0, 1}, loc.Indices())
	_, ok = SoleCandidate(sentGem, FamilyRelayState, NamedItem{})
	require.False(t, ok, "a family that names no item")
}

// A verified locator belongs to its dispatch and family; recording it on
// another dispatch, family or turn drops it. Only NegativeEvidence of the
// trigger dispatch records learned=true.
func TestOpaqueStateLocatorBinding(t *testing.T) {
	tenant := testTenant(t, 42)
	r := NewRecorder()
	r.RecordCensus(Census{})
	ctx := WithBinding(context.Background(), testBinding{r: r, d: tenant})
	body := []byte(responsesDispatch)
	seq1 := r.BeginDispatch(DispatchStart{AccountID: 1, Credential: testCredential(t), Body: body})
	seq2 := r.BeginDispatch(DispatchStart{AccountID: 1, Credential: testCredential(t), Body: body})
	sent1 := Dispatched(ctx, seq1, body)
	loc, ok := ProjectParam("input[1]").Candidate().Verify(sent1, FamilyReasoning)
	require.True(t, ok)
	ev, ok := VerifyNamedID(sent1, FamilyReasoning, NamedItemFromError([]byte(`{"error":{"item_id":"rs_a"}}`)), LocationCandidate{})
	require.True(t, ok)

	r.RecordRejection(Rejection{Seq: SeqRef(seq1), Kind: KindCiphertextUnverifiable, Family: FamilyReasoning, Locator: loc})
	r.RecordRejection(Rejection{Seq: SeqRef(seq2), Kind: KindCiphertextUnverifiable, Family: FamilyReasoning, Locator: loc})
	r.RecordRejection(Rejection{Seq: SeqRef(seq1), Kind: KindCiphertextUnverifiable, Family: FamilyCompaction, Locator: loc})
	r.RecordRejection(Rejection{Seq: SeqRef(seq1), Kind: KindItemMissing, Family: FamilyReasoning, Locator: SourceLocator(LocatorNone)})
	r.RecordRejection(Rejection{Seq: SeqRef(seq1), Kind: KindItemMissing, Family: FamilyReasoning, Locator: SourceLocator(LocatorNamedID)})
	other := NewRecorder()
	other.RecordCensus(Census{})
	other.BeginDispatch(DispatchStart{AccountID: 1})
	other.RecordRejection(Rejection{Seq: SeqRef(seq1), Kind: KindCiphertextUnverifiable, Family: FamilyReasoning, Locator: loc})

	s := r.Snapshot()
	require.Equal(t, []int{1}, s.Rejections[0].Locator.Indices())
	require.True(t, s.Rejections[1].Locator.IsZero(), "another dispatch")
	require.True(t, s.Rejections[2].Locator.IsZero(), "another family")
	require.Equal(t, LocatorNone, s.Rejections[3].Locator.Source())
	require.True(t, s.Rejections[4].Locator.IsZero(), "SourceLocator only says none")
	require.Equal(t, 2, s.Invalid)
	require.True(t, other.Snapshot().Rejections[0].Locator.IsZero(), "another turn")
	require.Equal(t, 1, other.Snapshot().Invalid)

	item := func(seq int) LearnedAction {
		return LearnedAction{TriggerSeq: SeqRef(seq), Code: ActionReasoningOmit, Scope: ScopeItem, Count: 1}
	}
	beforeRejection := r.RecordLearnedAction(item(seq1), ev)
	r.RecordRejection(Rejection{Seq: SeqRef(seq1), Kind: KindCiphertextUnverifiable, Family: FamilyReasoning,
		Form: FormNamedID, Locator: ev.Locator()})
	crossSeq := r.RecordLearnedAction(item(seq2), ev)
	crossCode := r.RecordLearnedAction(LearnedAction{TriggerSeq: SeqRef(seq1), Code: ActionCompactionOmit, Scope: ScopeItem, Count: 1}, ev)
	wideScope := r.RecordLearnedAction(LearnedAction{TriggerSeq: SeqRef(seq1), Code: ActionReasoningOmit, Scope: ScopeFamily, Count: 1}, ev)
	twoItems := r.RecordLearnedAction(LearnedAction{TriggerSeq: SeqRef(seq1), Code: ActionReasoningOmit, Scope: ScopeItem, Count: 2}, ev)
	learned := r.RecordLearnedAction(item(seq1), ev)
	again := r.RecordLearnedAction(item(seq1), ev)
	plain := r.RecordAction(Action{TriggerSeq: SeqRef(seq1), Code: ActionReasoningOmit})
	otherTurn := other.RecordLearnedAction(item(seq1), ev)
	s = r.Snapshot()
	byID := map[ActionID]Action{}
	for _, a := range s.Actions {
		byID[a.ID] = a
	}
	require.True(t, byID[learned].Learned())
	require.True(t, r.Learned(learned))
	require.Equal(t, FamilyReasoning, byID[learned].Family)
	for name, id := range map[string]ActionID{"no rejection with this locator yet": beforeRejection,
		"another dispatch": crossSeq, "another family's repair": crossCode, "not the item alone": wideScope,
		"more than the item": twoItems, "the evidence was used": again, "not a learned action": plain} {
		require.NotZero(t, id, name+": the action itself is recorded")
		require.False(t, byID[id].Learned(), name)
		require.False(t, r.Learned(id), name)
	}
	require.Equal(t, 2+6, s.Invalid)
	require.False(t, other.Snapshot().Actions[0].Learned())
	require.NotZero(t, otherTurn)
}

// Verification reads each body once within byte and entry budgets; beyond
// them, or on malformed input, nothing is verified.
func TestOpaqueStateVerifyBudgets(t *testing.T) {
	cand := ProjectParam("input[0]").Candidate()
	item := `{"type":"reasoning","encrypted_content":"x"}`

	huge := `{"input":[{"type":"reasoning","encrypted_content":"` + strings.Repeat("a", MaxVerifyBodyBytes) + `"}]}`
	sent, _, _ := dispatched(t, huge, TenantDigester{})
	_, ok := cand.Verify(sent, FamilyReasoning)
	require.False(t, ok, "a body beyond MaxVerifyBodyBytes is not verified")

	many := `{"input":[` + strings.Repeat(`1,`, MaxVerifyEntries) + `1]}`
	sent, _, _ = dispatched(t, many, TenantDigester{})
	_, ok = SoleCandidate(sent, FamilyReasoning, NamedItem{})
	require.False(t, ok, "more entries than MaxVerifyEntries")

	for _, body := range []string{
		`{"input":[` + item + `]`,           // truncated
		`{"input":[` + item + `]} trailing`, // trailing bytes
		`{"input":[` + item + `],"input":[` + item + `]}`,
		`[` + item + `]`,
		`{"input":[{"type":"reasoning","encrypted_content":"x}]}`, // unterminated string
	} {
		sent, _, _ := dispatched(t, body, TenantDigester{})
		_, ok := cand.Verify(sent, FamilyReasoning)
		require.False(t, ok, body)
	}
	sent, _, _ = dispatched(t, `{"model":"m","input":[`+item+`],"tools":[{"parameters":{"a":[[{"b":"\"]}"}]]}}]}`, TenantDigester{})
	_, ok = cand.Verify(sent, FamilyReasoning)
	require.True(t, ok, "nested values and escaped quotes are skipped")
}

func TestOpaqueStateLocatorJSON(t *testing.T) {
	td := testTenant(t, 9)
	sent, _, _ := dispatched(t, responsesDispatch, td)
	ev, ok := VerifyNamedID(sent, FamilyReasoning, NamedItemFromError([]byte(`{"error":{"item_id":"rs_a"}}`)), LocationCandidate{})
	require.True(t, ok)
	item := td.Sum(DomainItemID, StringPart("rs_a"))
	out, err := json.Marshal(Rejection{Kind: KindCiphertextUnverifiable, Locator: ev.Locator()})
	require.NoError(t, err)
	require.Contains(t, string(out), `"locator":{"source":"named_id","position":"input_item","idx":[1],"item":"`+item.Hex()+`"}`)

	out, err = json.Marshal(SourceLocator(LocatorNone))
	require.NoError(t, err)
	require.JSONEq(t, `{"source":"none"}`, string(out))
	require.True(t, SourceLocator(LocatorUnmatchedName).IsZero(), "a weak source needs its verification")

	out, err = json.Marshal(Rejection{Kind: KindItemMissing})
	require.NoError(t, err)
	require.NotContains(t, string(out), "locator", "the zero locator is left out")

	// Indices returned by accessors are copies.
	loc := ev.Locator()
	idx := loc.Indices()
	idx[0] = 42
	require.Equal(t, []int{1}, loc.Indices())
}
