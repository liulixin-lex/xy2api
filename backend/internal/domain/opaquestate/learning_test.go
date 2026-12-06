//go:build unit

package opaquestate

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// The learnable name of an error is read strictly: repeated keys, two
// spellings or wrapper layers that disagree, an anomalous ID field and any
// "for item" that is not one clean token of an anchored sentence name
// nothing. The diagnostic template match is a separate, lenient reading.
func TestOpaqueStateNamedItemIsStrict(t *testing.T) {
	cases := []struct {
		body, want, why string
	}{
		{`{"error":{"item_id":"rs_1","item_id":"rs_2"}}`, "", "a repeated key keeps no last value"},
		{`{"error":{"item_id":"rs_1","item_id":"rs_1"}}`, "", "an escaped spelling repeats the key"},
		{`{"error":{"item_id":"rs_1","code":"a","code":"b"}}`, "", "any repeated key makes the body unreadable"},
		{`{"error":{"item_id":"rs_1","itemId":"rs_1"}}`, "rs_1", "two spellings that agree"},
		{`{"error":{"item_id":"rs_1","itemId":"rs_2"}}`, "", "two spellings that differ"},
		{`{"item_id":"rs_9","error":{"item_id":"rs_1"}}`, "", "the frame and its error disagree"},
		{`{"error":{"item_id":"rs_1","error":{"item_id":"rs_2"}}}`, "", "wrapper layers disagree"},
		{`{"error":{"item_id":"rs_1","message":"{\"error\":{\"item_id\":\"rs_2\"}}"}}`, "", "an encoded inner error disagrees"},
		{`{"error":{"message":"{\"error\":{\"item_id\":\"rs_2\",\"item_id\":\"rs_3\"}}"}}`, "", "an encoded inner error repeats a key"},
		{`{"error":{"message":"{\"error\":{\"message\":\"The encrypted content for item rs_4 could not be verified.\"},\"x\":1,\"x\":2}"}}`, "", "an unreadable inner error is not reread as text"},
		{`{"error":{"item_id":12}}`, "", "an ID of another type"},
		{`{"error":{"item_id":null,"message":"The encrypted content for item rs_5 could not be verified."}}`, "rs_5", "null is no designation"},
		{`{"error":{"item_id":"rs 5"}}`, "", "an ID outside the token alphabet"},
		{`{"error":{"item_id":"rs_` + strings.Repeat("a", maxNamedItemLength) + `"}}`, "", "an ID beyond 256 bytes"},
		{`{"error":{"item_id":"rs_6"}} trailing`, "", "malformed JSON names nothing"},
		{`["The encrypted content for item rs_7 could not be verified."]`, "", "JSON that is not an error object"},
		{`The encrypted content for item rs_8 could not be verified. Reason: Encrypted content could not be decrypted or parsed.`, "rs_8", "the anchored sentence"},
		{`The encrypted content for item ` + "`rs_9`" + ` could not be verified.`, "rs_9", "a token in backticks"},
		{`Encrypted content could not be verified for item amsg_1; ciphertext=x`, "amsg_1", "the trailing form, delimited"},
		{`The encrypted content could not be verified for item amsg_2.`, "amsg_2", "the trailing form at a full stop"},
		{`Encrypted content could not be verified for item amsg_3.x`, "", "a full stop that does not end the token"},
		{`Encrypted content could not be verified for item amsg_4/extra`, "", "a token without a boundary"},
		{`The encrypted content for item rs_10x? could not be verified.`, "", "a token running into other characters"},
		{`The encrypted content for item rs_11 and rs_12 could not be verified.`, "", "more than the token before the sentence goes on"},
		{`The encrypted content for item rs_13 could not be verified for item rs_14.`, "", "for item twice"},
		{`Thinking failed for item rs_15.`, "", "for item in another wording is an anomaly"},
		{"The encrypted content for item `rs_16 could not be verified.", "", "an unclosed backtick"},
		{`{"error":{"item_id":"rs_17","message":"Encrypted content could not be verified for item rs_18"}}`, "", "structure and text disagree"},
		{`{"error":{"item_id":"rs_19","message":"Something failed for item rs_19 here"}}`, "", "an anomalous sentence vetoes the structured ID"},
		{`{"type":"response.failed","response":{"error":{"code":"invalid_encrypted_content","message":"The encrypted content for item rs_20 could not be verified."}}}`, "rs_20", "a stream failure frame"},
		{`The encrypted content gAAAAB could not be verified.`, "", "a ciphertext prefix is not an item"},
	}
	for _, tc := range cases {
		require.Equal(t, tc.want, NamedItemFromError([]byte(tc.body)).id, tc.why)
	}
	// The diagnostic reading still recognizes the sentence and digests the
	// ID it captures.
	tenant := testTenant(t, 7)
	proj := ProjectText("The encrypted content for item rs_8 could not be verified.", tenant)
	require.Equal(t, TemplateItemNotVerified, proj.Template)
	require.False(t, proj.Item.IsZero())
}

// Learning-grade verification needs the very body slice the dispatch
// started with, its account and credential, a trusted tenant, a body that
// passes a full syntax check within MaxLearnBodyBytes, and at most a
// single-level index; the diagnostic contracts do not.
func TestOpaqueStateVerifyNamedIDIsLearningGrade(t *testing.T) {
	tenant := testTenant(t, 42)
	cred := testCredential(t)
	named := NamedItemFromError([]byte(`{"error":{"item_id":"rs_a"}}`))
	body := []byte(responsesDispatch)
	bind := func(d DispatchStart, sent []byte) DispatchBody {
		r := NewRecorder()
		seq := r.BeginDispatch(d)
		return Dispatched(WithBinding(context.Background(), testBinding{r: r, d: tenant}), seq, sent)
	}
	ok := func(sent DispatchBody) bool {
		_, ok := VerifyNamedID(sent, FamilyReasoning, named, LocationCandidate{})
		return ok
	}
	require.True(t, ok(bind(DispatchStart{AccountID: 1, Credential: cred, Body: body}, body)))
	copied := append([]byte(nil), body...)
	require.False(t, ok(bind(DispatchStart{AccountID: 1, Credential: cred, Body: body}, copied)), "equal bytes in another slice")
	require.False(t, ok(bind(DispatchStart{AccountID: 1, Credential: cred, Body: body}, body[:len(body)-1])), "another length")
	require.False(t, ok(bind(DispatchStart{AccountID: 1, Credential: cred}, body)), "no body at dispatch start")
	require.False(t, ok(bind(DispatchStart{AccountID: 1, Body: body}, body)), "no credential")
	require.False(t, ok(bind(DispatchStart{Credential: cred, Body: body}, body)), "no account")
	diag := bind(DispatchStart{AccountID: 1}, copied)
	_, located := ProjectParam("input[1]").Candidate().Verify(diag, FamilyReasoning)
	require.True(t, located, "the named index needs none of it")

	// Over the entry limit the dispatch keeps its number but nothing else.
	r := NewRecorder()
	for i := 0; i < MaxDispatches; i++ {
		r.BeginDispatch(DispatchStart{AccountID: 1})
	}
	seq := r.BeginDispatch(DispatchStart{AccountID: 1, Credential: cred, Body: body})
	require.False(t, ok(Dispatched(WithBinding(context.Background(), testBinding{r: r, d: tenant}), seq, body)))

	learn := func(s string) bool {
		sent, _, _ := dispatched(t, s, tenant)
		_, ok := VerifyNamedID(sent, FamilyReasoning, named, LocationCandidate{})
		return ok
	}
	item := `{"type":"reasoning","id":"rs_a","encrypted_content":"x"}`
	require.True(t, learn(`{"input":[`+item+`]}`))
	require.True(t, learn(`{"input":[`+item+`],"tools":[{"a":1,"a":2}]}`), "a repeated key outside the named item")
	for name, s := range map[string]string{
		"a control byte in a skipped value":     `{"input":[` + item + `],"tools":[{"a":` + "\x01" + `}]}`,
		"a skipped value that is not JSON":      `{"input":[` + item + `],"tools":[{"a":tru}]}`,
		"a skipped container of the wrong kind": `{"input":[` + item + `],"tools":[{"a":[1}]]}`,
		"invalid UTF-8 in a skipped string":     `{"input":[` + item + `],"instructions":"` + "\xff" + `"}`,
		"a repeated ciphertext key in the item": `{"input":[{"type":"reasoning","id":"rs_a","encrypted_content":"x","encrypted_content":"y"}]}`,
		"a repeated type key in the item":       `{"input":[{"type":"reasoning","type":"message","id":"rs_a","encrypted_content":"x"}]}`,
		"a ciphertext of another type":          `{"input":[{"type":"reasoning","id":"rs_a","encrypted_content":7}]}`,
	} {
		require.False(t, learn(s), name)
	}
	big := `{"input":[` + item + `],"pad":"` + strings.Repeat("a", MaxLearnBodyBytes) + `"}`
	require.False(t, learn(big), "beyond MaxLearnBodyBytes")
	bigSent, _, _ := dispatched(t, big, tenant)
	_, located = ProjectParam("input[0]").Candidate().Verify(bigSent, FamilyReasoning)
	require.True(t, located, "the diagnostic walk still reads it")

	sent, _, _ := dispatched(t, responsesDispatch, tenant)
	for name, cand := range map[string]LocationCandidate{
		"a two-level index":            ProjectParam("input[1].content[0]").Candidate(),
		"a position it cannot read":    ProjectParam("input[x]").Candidate(),
		"a position beyond the budget": ProjectParam(strings.Repeat("a", 300)).Candidate(),
	} {
		_, ok := VerifyNamedID(sent, FamilyReasoning, named, cand)
		require.False(t, ok, name)
	}
	require.True(t, ProjectParam("input[x]").Candidate().Uncertain())
	require.True(t, ProjectParam("input[x]").Candidate().IsZero())
	require.False(t, ProjectParam("").Candidate().Uncertain(), "no param is not an uncertain position")
	_, ok1 := VerifyNamedID(sent, FamilyReasoning, named, ProjectParam("input[1]").Candidate())
	require.True(t, ok1)
}

// The request is read where the transport carries it: the request object,
// inside a WebSocket response.create frame or inside the Gemini request
// envelope; nowhere else, and never from two places at once.
func TestOpaqueStateDispatchRoots(t *testing.T) {
	tenant := testTenant(t, 42)
	named := NamedItemFromError([]byte(`{"error":{"item_id":"rs_a"}}`))
	input := `"input":[{"type":"message","role":"user","content":"hi"},{"type":"reasoning","id":"rs_a","encrypted_content":"x"}]`
	cand := ProjectParam("input[1]").Candidate()
	cases := []struct {
		root DispatchRoot
		body string
		want bool
	}{
		{DispatchRootRequest, `{` + input + `}`, true},
		{DispatchRootWSResponseCreate, `{"type":"response.create","response":{` + input + `}}`, true},
		{DispatchRootWSResponseCreate, `{"type":"response.create",` + input + `}`, true},
		{DispatchRootWSResponseCreate, `{"type":"response.cancel","response":{` + input + `}}`, false},
		{DispatchRootWSResponseCreate, `{"response":{` + input + `}}`, false},
		{DispatchRootWSResponseCreate, `{"type":"response.create","response":{` + input + `},` + input + `}`, false},
		{DispatchRootWSResponseCreate, `{"type":"response.create","response":[]}`, false},
		{DispatchRootRequest, `{"type":"response.create","response":{` + input + `}}`, false},
		{DispatchRootGeminiRequest, `{"project":"p","request":{` + input + `}}`, true},
		{DispatchRootGeminiRequest, `{"project":"p","request":{` + input + `},` + input + `}`, false},
		{DispatchRootGeminiRequest, `{"project":"p","request":{` + input + `},"request":{}}`, false},
	}
	for _, tc := range cases {
		sent, _, _ := dispatchedIn(t, tc.body, tenant, tc.root)
		_, okIndex := cand.Verify(sent, FamilyReasoning)
		_, okID := VerifyNamedID(sent, FamilyReasoning, named, cand)
		require.Equal(t, tc.want, okIndex, "%s %s", tc.root, tc.body)
		require.Equal(t, tc.want, okID, "%s %s", tc.root, tc.body)
	}
	gemini := `{"project":"p","request":{"contents":[{"role":"model","parts":[{"functionCall":{"name":"f"},"thoughtSignature":"s"}]}]}}`
	sent, _, _ := dispatchedIn(t, gemini, tenant, DispatchRootGeminiRequest)
	_, ok := ProjectParam("contents[0].parts[0]").Candidate().Verify(sent, FamilyGeminiSignature)
	require.True(t, ok, "a Gemini part inside the envelope")
	r := NewRecorder()
	seq := r.BeginDispatch(DispatchStart{AccountID: 1})
	require.True(t, DispatchedIn(NewContext(context.Background(), r), seq, []byte(gemini), DispatchRoot{}).IsZero(),
		"an undeclared root")
	require.Equal(t, []string{"request", "ws_response_create", "gemini_request"}, dispatchRoots.names())
}

// A field that is present but empty, null or of another type is an
// anomaly: it is neither evidence nor a missing field.
func TestOpaqueStateFieldStates(t *testing.T) {
	tenant := testTenant(t, 42)
	verify := func(body, param string, family Family, missing bool) bool {
		sent, _, _ := dispatched(t, body, tenant)
		c := ProjectParam(param).Candidate()
		if missing {
			_, ok := c.VerifyMissing(sent, family)
			return ok
		}
		_, ok := c.Verify(sent, family)
		return ok
	}
	claude := func(block string) string {
		return `{"messages":[{"role":"assistant","content":[` + block + `]}]}`
	}
	for block, want := range map[string][2]bool{ // {Verify, VerifyMissing}
		`{"type":"thinking","thinking":"t","signature":"s"}`:  {true, false},
		`{"type":"thinking","thinking":"t"}`:                  {false, true},
		`{"type":"thinking","thinking":"t","signature":""}`:   {false, false},
		`{"type":"thinking","thinking":"t","signature":null}`: {false, false},
		`{"type":"thinking","thinking":"t","signature":5}`:    {false, false},
		`{"type":"redacted_thinking","data":""}`:              {false, false},
	} {
		require.Equal(t, want[0], verify(claude(block), "messages.0.content.0", FamilyClaudeThinking, false), block)
		require.Equal(t, want[1], verify(claude(block), "messages.0.content.0", FamilyClaudeThinking, true), block)
	}
	gemini := func(part string) string { return `{"contents":[{"role":"model","parts":[` + part + `]}]}` }
	for part, want := range map[string][2]bool{
		`{"functionCall":{"name":"f"},"thoughtSignature":"s"}`:  {true, false},
		`{"functionCall":{"name":"f"}}`:                         {false, true},
		`{"functionCall":{"name":"f"},"thoughtSignature":""}`:   {false, false},
		`{"functionCall":{"name":"f"},"thoughtSignature":null}`: {false, false},
		`{"functionCall":"f"}`:                                  {false, false},
	} {
		require.Equal(t, want[0], verify(gemini(part), "contents[0].parts[0]", FamilyGeminiSignature, false), part)
		require.Equal(t, want[1], verify(gemini(part), "contents[0].parts[0]", FamilyGeminiSignature, true), part)
	}
	call := func(args string) string {
		return `{"input":[{"type":"function_call","call_id":"c","name":"spawn","arguments":"{}","encrypted_function_args":` + args + `}]}`
	}
	for args, want := range map[string]bool{
		`["message"]`:        true,
		`["message","task"]`: true,
		`[]`:                 false, // the plaintext marker
		`null`:               false,
		`{}`:                 false,
		`""`:                 false,
		`"message"`:          false,
		`[""]`:               false,
		`[1]`:                false,
		`["message",null]`:   false,
	} {
		require.Equal(t, want, verify(call(args), "input[0]", FamilyCollabCall, false), args)
		require.False(t, verify(call(args), "input[0]", FamilyOtherEncrypted, false), "a collaboration call is never other_encrypted: "+args)
	}
	search := func(result string) string {
		return claude(`{"type":"web_search_tool_result","tool_use_id":"w","content":[` + result + `]}`)
	}
	require.True(t, verify(search(`{"type":"web_search_result","encrypted_content":"e"}`), "messages.0.content.0", FamilyClaudeSearch, false))
	require.False(t, verify(search(`{"type":"web_search_result","encrypted_content":"e","encrypted_content":"f"}`),
		"messages.0.content.0", FamilyClaudeSearch, false), "a result repeating its ciphertext")
	require.False(t, verify(search(`{"type":"web_search_result","encrypted_content":""}`), "messages.0.content.0", FamilyClaudeSearch, false))
}

// Replaceability is decided by the foundation from the family, what the
// dispatch body shows about the item and the turn's protected slots; the
// caller cannot claim it.
func TestOpaqueStateReplaceable(t *testing.T) {
	tenant := testTenant(t, 42)
	evidence := func(body, id string, family Family) NegativeEvidence {
		sent, _, _ := dispatched(t, body, tenant)
		ev, ok := VerifyNamedID(sent, family, NamedItemFromError([]byte(`{"error":{"item_id":"`+id+`"}}`)), LocationCandidate{})
		require.True(t, ok, body)
		return ev
	}
	var none, task ProtectedCounts
	task.Add(ProtectedCurrentTask, 1)
	reasoning := `{"type":"reasoning","id":"rs_a","encrypted_content":"x"}`
	require.True(t, Replaceable(evidence(`{"input":[`+reasoning+`]}`, "rs_a", FamilyReasoning), none))
	require.True(t, Replaceable(evidence(`{"input":[`+reasoning+`,{"type":"message","role":"assistant","content":"a"}]}`, "rs_a", FamilyReasoning), none),
		"a following message without an ID does not depend on it")
	require.False(t, Replaceable(evidence(`{"input":[`+reasoning+`,{"type":"message","id":"msg_1","role":"assistant","content":"a"}]}`, "rs_a", FamilyReasoning), none),
		"an identified message right after it depends on it")
	require.False(t, Replaceable(evidence(`{"input":[`+reasoning+`,{"type":"function_call","id":"fc_1","call_id":"c","name":"f","arguments":"{}"}]}`, "rs_a", FamilyReasoning), none))
	require.True(t, Replaceable(evidence(`{"input":[`+reasoning+`,{"type":"reasoning","id":"rs_b","encrypted_content":"y"}]}`, "rs_a", FamilyReasoning), none))

	compaction := func(id string) string {
		return `{"type":"compaction","id":"` + id + `","encrypted_content":"c"}`
	}
	require.False(t, Replaceable(evidence(`{"input":[`+compaction("cmp_a")+`]}`, "cmp_a", FamilyCompaction), none), "the checkpoint")
	require.True(t, Replaceable(evidence(`{"input":[`+compaction("cmp_a")+`,`+compaction("cmp_b")+`]}`, "cmp_a", FamilyCompaction), none),
		"an earlier compaction item")
	require.False(t, Replaceable(evidence(`{"input":[`+compaction("cmp_a")+`,{"type":"compaction","encrypted_content":"c","type":"x"}]}`, "cmp_a", FamilyCompaction), none),
		"a later item that cannot be read cleanly does not make it older")

	agent := func(parts string) string {
		return `{"input":[{"type":"agent_message","id":"amsg_1","content":[` + parts + `]}]}`
	}
	one := `{"type":"encrypted_content","encrypted_content":"e"}`
	ev := evidence(agent(`{"type":"input_text","text":"t"},`+one), "amsg_1", FamilyAgentMessage)
	require.True(t, Replaceable(ev, none))
	require.False(t, Replaceable(ev, task), "the turn has a current task")
	require.False(t, Replaceable(evidence(agent(one+`,`+one), "amsg_1", FamilyAgentMessage), none), "two encrypted parts")

	collab := `{"input":[{"type":"function_call","id":"fc_1","call_id":"c","name":"spawn","arguments":"{}","encrypted_function_args":["message"]}]}`
	require.False(t, Replaceable(evidence(collab, "fc_1", FamilyCollabCall), none), "collaboration arguments are irreplaceable")
	message := `{"input":[{"type":"message","id":"msg_1","role":"user","content":[` + one + `]}]}`
	require.False(t, Replaceable(evidence(message, "msg_1", FamilyOtherEncrypted), none), "message ciphertext is irreplaceable")
	require.False(t, Replaceable(NegativeEvidence{}, none))
}

// The learning permit: census recorded, the item replaceable, the rejection
// recorded with the evidence's locator, the repair of the evidence's family
// covering the item alone, and the evidence used once.
func TestOpaqueStateLearningPermit(t *testing.T) {
	tenant := testTenant(t, 42)
	cred := testCredential(t)
	setup := func(body string, census *Census) (*Recorder, NegativeEvidence, int) {
		r := NewRecorder()
		if census != nil {
			r.RecordCensus(*census)
		}
		b := []byte(body)
		seq := r.BeginDispatch(DispatchStart{AccountID: 7, Credential: cred, Body: b})
		sent := Dispatched(WithBinding(context.Background(), testBinding{r: r, d: tenant}), seq, b)
		named := NamedItemFromError([]byte(`{"error":{"item_id":"amsg_1"}}`))
		ev, ok := VerifyNamedID(sent, FamilyAgentMessage, named, LocationCandidate{})
		require.True(t, ok)
		r.RecordRejection(Rejection{Seq: SeqRef(seq), Kind: KindCiphertextUnverifiable, Family: FamilyAgentMessage,
			Form: FormNamedID, Locator: ev.Locator()})
		return r, ev, seq
	}
	body := `{"input":[{"type":"agent_message","id":"amsg_1","content":[{"type":"encrypted_content","encrypted_content":"e"}]}]}`
	m3 := func(seq int) LearnedAction {
		return LearnedAction{TriggerSeq: SeqRef(seq), Code: ActionM3Marker, Scope: ScopeItem, Count: 1}
	}

	r, ev, seq := setup(body, nil)
	id := r.RecordLearnedAction(m3(seq), ev)
	require.False(t, r.Learned(id), "no census: the turn's protected slots are unknown")

	var task Census
	task.Protected.Add(ProtectedCurrentTask, 1)
	r, ev, seq = setup(body, &task)
	require.False(t, r.Learned(r.RecordLearnedAction(m3(seq), ev)), "the turn has a current task")

	r, ev, seq = setup(body, &Census{})
	first := r.RecordLearnedAction(m3(seq), ev)
	copied := ev
	second := r.RecordLearnedAction(m3(seq), copied)
	require.True(t, r.Learned(first))
	require.False(t, r.Learned(second), "a copy is the same evidence, already used")
	require.Equal(t, 1, r.Snapshot().Invalid)
	key := ev.Key()
	require.Equal(t, int64(42), key.Tenant())
	require.Equal(t, int64(7), key.AccountID())
	require.True(t, key.Credential().Equal(cred))
	require.Equal(t, FamilyAgentMessage, key.Family())
	require.True(t, key.Item().Equal(tenant.Sum(DomainItemID, StringPart("amsg_1"))))
	require.Equal(t, key, ev.Key(), "comparable: a map key")
	require.True(t, NegativeEvidence{}.Key().IsZero())

	// Another evidence for the same item is a new permit.
	b := []byte(body)
	seq2 := r.BeginDispatch(DispatchStart{AccountID: 7, Credential: cred, Body: b})
	sent2 := Dispatched(WithBinding(context.Background(), testBinding{r: r, d: tenant}), seq2, b)
	ev2, ok := VerifyNamedID(sent2, FamilyAgentMessage, NamedItemFromError([]byte(`{"error":{"item_id":"amsg_1"}}`)), LocationCandidate{})
	require.True(t, ok)
	r.RecordRejection(Rejection{Seq: SeqRef(seq2), Kind: KindCiphertextUnverifiable, Family: FamilyAgentMessage,
		Form: FormNamedID, Locator: ev2.Locator()})
	require.True(t, r.Learned(r.RecordLearnedAction(m3(seq2), ev2)))

	// A sealed record takes no permit.
	r.Seal()
	require.Zero(t, r.RecordLearnedAction(m3(seq2), ev2))
}

// Sealing makes an exported record final: later writes are dropped and
// counted, and reading still works.
func TestOpaqueStateRecorderSeal(t *testing.T) {
	r := NewRecorder()
	seq := r.BeginDispatch(DispatchStart{AccountID: 1})
	r.AddOutputItems(CategoryReasoning, 1)
	r.Seal()
	require.True(t, r.Sealed())
	// Sealing applies the export's caps (here: no session source reported
	// becomes unknown); what is sealed is what later reads see.
	before, err := r.JSON()
	require.NoError(t, err)
	require.Contains(t, string(before), `"session_source":"unknown"`)
	start := WritesAfterSeal()
	r.AddOutputItems(CategoryReasoning, 1)
	r.FinishDispatch(seq, DispatchResult{HTTPStatus: 200})
	require.Zero(t, r.BeginDispatch(DispatchStart{AccountID: 1}))
	require.Zero(t, r.RecordAction(Action{Code: ActionReasoningOmit}))
	require.False(t, r.RecordFinal(Final{Outcome: FinalCompleted}))
	r.MarkUnknown()
	a := r.NewAttempt()
	a.NotePre(PreNegativeHit, 0) // invalid input on a sealed record is dropped too
	require.Zero(t, a.Begin(DispatchStart{AccountID: 1}))
	require.GreaterOrEqual(t, WritesAfterSeal()-start, uint64(8))
	after, err := r.JSON()
	require.NoError(t, err)
	require.Equal(t, string(before), string(after))
	require.False(t, r.Empty())
}

// The dispatch body and a named ID never print or serialize, whatever the
// verb.
func TestOpaqueStateDispatchBodyNeverPrints(t *testing.T) {
	r := NewRecorder()
	secret := []byte(`{"input":[{"type":"reasoning","id":"rs_secretish","encrypted_content":"ciphertext-secretish"}]}`)
	seq := r.BeginDispatch(DispatchStart{AccountID: 1, Body: secret})
	sent := Dispatched(NewContext(context.Background(), r), seq, secret)
	named := NamedItemFromError([]byte(`{"error":{"item_id":"rs_secretish"}}`))
	for _, v := range []any{sent, named, &sent, []any{sent, named}} {
		for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%d", "%x", "%q"} {
			out := fmt.Sprintf(verb, v)
			require.NotContains(t, out, "secretish", verb)
			require.NotContains(t, out, fmt.Sprintf("%x", "secretish"), verb)
		}
	}
	raw, err := json.Marshal(struct {
		Body DispatchBody
		Name NamedItem
	}{sent, named})
	require.NoError(t, err)
	require.Equal(t, `{"Body":null,"Name":null}`, string(raw))
}

// Differential check of the learning-grade path against the standard
// library: random byte mutations of a learnable body never yield evidence
// for a document encoding/json rejects, nor for one whose standard decoding
// does not show exactly one item with the ID, a reasoning item with a
// non-empty string ciphertext, at the evidence's index.
func TestOpaqueStateNamedIDDifferential(t *testing.T) {
	tenant := testTenant(t, 42)
	named := NamedItemFromError([]byte(`{"error":{"item_id":"rs_a"}}`))
	base := `{"model":"m","input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"h\"i"}]},` +
		`{"type":"reasoning","id":"rs_a","summary":[{"type":"summary_text","text":"s"}],"encrypted_content":"x"},` +
		`{"type":"function_call","call_id":"c","name":"f","arguments":"{\"a\":[1,2]}"}],"tools":[{"type":"function","parameters":{"a":{"b":[null,true,1.5e3]}}}]}`
	alphabet := []byte(`{}[]",:\ 0123456789abcdefnrtu_.-` + "\x00\xff")
	rng := rand.New(rand.NewSource(1))
	accepted, rejected, diagnosticOnly := 0, 0, 0
	index := ProjectParam("input[1]").Candidate()
	for i := 0; i < 20000; i++ {
		b := []byte(base)
		for n := 1 + rng.Intn(3); n > 0; n-- {
			switch pos := rng.Intn(len(b)); rng.Intn(3) {
			case 0:
				b[pos] = alphabet[rng.Intn(len(alphabet))]
			case 1:
				b = append(b[:pos], b[pos+1:]...)
			default:
				b = append(b[:pos], append([]byte{alphabet[rng.Intn(len(alphabet))]}, b[pos:]...)...)
			}
		}
		sent, _, _ := dispatched(t, string(b), tenant)
		if _, ok := index.Verify(sent, FamilyReasoning); ok && !json.Valid(b) {
			diagnosticOnly++ // the in-place walk alone is not a syntax check
		}
		ev, ok := VerifyNamedID(sent, FamilyReasoning, named, LocationCandidate{})
		if !ok {
			rejected++
			continue
		}
		accepted++
		require.True(t, json.Valid(b), "accepted a document the standard library rejects: %q", b)
		var doc struct {
			Input []map[string]json.RawMessage `json:"input"`
		}
		require.NoError(t, json.Unmarshal(b, &doc), "%q", b)
		matches, at := 0, -1
		for j, item := range doc.Input {
			var id string
			if json.Unmarshal(item["id"], &id) == nil && id == "rs_a" {
				matches, at = matches+1, j
			}
		}
		require.Equal(t, 1, matches, "%q", b)
		require.Equal(t, []int{at}, ev.Locator().Indices(), "%q", b)
		var typ, ciphertext string
		require.NoError(t, json.Unmarshal(doc.Input[at]["type"], &typ), "%q", b)
		require.NoError(t, json.Unmarshal(doc.Input[at]["encrypted_content"], &ciphertext), "%q", b)
		require.Equal(t, "reasoning", typ, "%q", b)
		require.NotEmpty(t, ciphertext, "%q", b)
	}
	t.Logf("mutations: %d yielded evidence, %d did not; the diagnostic index walk accepted %d invalid documents, evidence none",
		accepted, rejected, diagnosticOnly)
	require.Positive(t, accepted)
}
