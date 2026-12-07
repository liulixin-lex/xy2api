//go:build unit

package resilience

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOpaqueClassifierCodes(t *testing.T) {
	tests := []struct {
		code     string
		messages bool
		kind     opaquestate.Kind
		takeover bool
	}{
		{" INVALID_ENCRYPTED_CONTENT  ", false, opaquestate.KindCiphertextUnverifiable, true},
		{"encrypted_context_invalid", false, opaquestate.KindCiphertextUnverifiable, true},
		{"encrypted_content_rejected", false, opaquestate.KindCiphertextUnverifiable, true},
		{"encrypted_content_decryption_failed", false, opaquestate.KindCiphertextUnverifiable, true},
		{"thinking_signature_invalid", false, opaquestate.KindCiphertextUnverifiable, true},
		{"thinking_signature_invalid", true, opaquestate.KindSignatureInvalid, true},
		{"invalid_compaction", false, opaquestate.KindCiphertextUnverifiable, true},
		{"compaction_decode_error", false, opaquestate.KindCiphertextUnverifiable, true},
		{"previous_response_not_found", false, opaquestate.KindContinuationMissing, true},
		{"response_item_not_found", false, opaquestate.KindItemMissing, true},
		{"item_not_found", false, opaquestate.KindItemMissing, true},
		{"response_item_resource_mismatch", false, opaquestate.KindResourceMismatch, false},
		{"encrypted_agent_recovery_owner_rate_limited", false, opaquestate.KindRelayOwnerBusy, true},
		{"encrypted_agent_recovery_owner_overloaded", false, opaquestate.KindRelayOwnerBusy, true},
		{"encrypted_agent_recovery_owner_unavailable", false, opaquestate.KindRelayOwnerOther, false},
		{"encrypted_agent_recovery_route_changed", false, opaquestate.KindRelayOwnerOther, false},
		{"encrypted_agent_recovery_wire_changed", false, opaquestate.KindRelayOwnerOther, false},
		{"encrypted_agent_recovery_owner_conflict", false, opaquestate.KindRelayOwnerOther, false},
		{"encrypted_agent_recovery_delivery_pending", false, opaquestate.KindRelayOwnerOther, false},
		{"encrypted_agent_recovery_storage_unavailable", false, opaquestate.KindRelayOwnerOther, false},
		{"encrypted_agent_recovery_novel", false, opaquestate.KindRelayOwnerOther, false},
		{"context_length_exceeded", false, opaquestate.KindNone, false},
		{"invalid_api_key", false, opaquestate.KindNone, false},
		{"insufficient_quota", false, opaquestate.KindNone, false},
		{"content_policy_violation", false, opaquestate.KindNone, false},
		{"unknown", false, opaquestate.KindNone, false},
	}
	for _, tc := range tests {
		t.Run(tc.code+map[bool]string{true: "/messages"}[tc.messages], func(t *testing.T) {
			raw, err := json.Marshal(map[string]string{"code": tc.code})
			require.NoError(t, err)
			r := ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{ErrorBody: raw, MessagesProtocol: tc.messages})
			require.Equal(t, tc.kind, r.Kind)
			require.Equal(t, tc.takeover, r.Takeover)
			require.Equal(t, opaquestate.PermissionNone, r.Permission)
		})
	}

	for _, platform := range []opaquestate.Platform{opaquestate.PlatformOpenAI, opaquestate.PlatformGrok} {
		raw := []byte(`{"error":{"code":"invalid_compaction"}}`)
		r := ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{ErrorBody: raw, Platform: platform})
		want := opaquestate.FamilyCompaction
		if platform == opaquestate.PlatformGrok {
			want = opaquestate.FamilyGrokReasoning
		}
		require.Equal(t, want, r.Family)
	}
}

func TestOpaqueClassifierSentences(t *testing.T) {
	for _, tc := range []struct {
		message  string
		kind     opaquestate.Kind
		takeover bool
	}{
		{"The encrypted content could not be verified (organization_id)", opaquestate.KindCiphertextUnverifiable, true},
		{"The encrypted content for item rs_test could not be verified (item_id)", opaquestate.KindCiphertextUnverifiable, true},
		{"Encrypted content item_id did not match the target item id", opaquestate.KindCiphertextUnverifiable, true},
		{"Encrypted content hydration failed", opaquestate.KindCiphertextUnverifiable, true},
		{"Encrypted function output content could not be decrypted", opaquestate.KindCiphertextUnverifiable, true},
		{"Encrypted function output content could not be decoded", opaquestate.KindCiphertextUnverifiable, true},
		{"Encrypted content is invalid for this conversation", opaquestate.KindCiphertextUnverifiable, true},
		{"Could not validate encrypted continuation context", opaquestate.KindCiphertextUnverifiable, true},
		{"Could not decrypt the provided encrypted_content", opaquestate.KindCiphertextUnverifiable, true},
		{"Could not decode the compaction blob", opaquestate.KindCiphertextUnverifiable, true},
		{"Invalid signature in thinking block", opaquestate.KindSignatureInvalid, true},
		{"Invalid signature in thinking block: signature does not match", opaquestate.KindSignatureInvalid, true},
		{"Invalid `signature` in `thinking` block; bound to a different conversation", opaquestate.KindPrefixMismatch, true},
		{"Thinking or redacted_thinking blocks from the last assistant message cannot be modified", opaquestate.KindBlocksModified, true},
		{"Expected thinking or redacted_thinking, but found text", opaquestate.KindThinkingMissing, true},
		{"messages.2.content.1.thinking.signature: Field required", opaquestate.KindThinkingMissing, true},
		{"Invalid encrypted_content in search_result block", opaquestate.KindCiphertextUnverifiable, true},
		{"Corrupted thought signature", opaquestate.KindSignatureInvalid, true},
		{"Thought signature is not valid", opaquestate.KindSignatureInvalid, true},
		{"Missing a thought_signature", opaquestate.KindThinkingMissing, true},
		{`Unknown name "thoughtSignature" at 'contents[1].parts[0].function_call'`, opaquestate.KindFieldMisplaced, false},
		{"Unsupported parameter: `thoughtSignature`", opaquestate.KindFieldUnsupported, false},
		{"The `reasoning_content` in the thinking mode must be passed back", opaquestate.KindReasoningPassbackMissing, true},
		{"reasoning_content is missing in assistant tool call message", opaquestate.KindReasoningPassbackMissing, true},
		{"Item 'rs_test' was provided without its required following item", opaquestate.KindStructureDependency, true},
		{"Item 'msg_test' was provided without its required 'reasoning' item", opaquestate.KindStructureDependency, true},
		{"Upstream encrypted content error (details redacted)", opaquestate.KindRelayRedacted, true},
		{"SigV4 request signature does not match; invalid signature in thinking block", opaquestate.KindNone, false},
		{"X-Amz-Date expired; the encrypted content could not be verified", opaquestate.KindNone, false},
		{"Keep the encrypted content field for the next request", opaquestate.KindNone, false},
	} {
		t.Run(tc.message, func(t *testing.T) {
			raw, err := json.Marshal(map[string]string{"status": "INVALID_ARGUMENT", "message": tc.message})
			require.NoError(t, err)
			r := ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{ErrorBody: raw})
			require.Equal(t, tc.kind, r.Kind)
			require.Equal(t, tc.takeover, r.Takeover)
			if tc.kind == opaquestate.KindRelayRedacted {
				require.Equal(t, opaquestate.FormRelayRedacted, r.Form)
			}
		})
	}
}

func TestOpaqueClassifierCarriersAndLimits(t *testing.T) {
	for _, carrier := range opaquestate.Carriers() {
		for _, status := range []int{0, 200, 400, 409, 422, 502} {
			in := OpaqueStateRejectionInput{Carrier: carrier, HTTPStatus: status,
				ErrorBody: []byte(`{"type":"response.failed","response":{"status":"failed","error":{"message":"The encrypted content could not be verified"}}}`)}
			r := ClassifyOpaqueStateRejection(in)
			require.Equal(t, opaquestate.KindCiphertextUnverifiable, r.Kind)
			require.Equal(t, opaquestate.AttributionRequestScoped, r.Attribution)
			require.True(t, r.Takeover)
		}
	}

	raw := []byte(`{"code":"invalid_encrypted_content"}`)
	for i := range 9 {
		if i == 8 {
			r := ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{ErrorBody: raw})
			require.True(t, r.Takeover, "eight nested JSON string wrappers")
		}
		quoted, err := json.Marshal(string(raw))
		require.NoError(t, err)
		raw = append(append([]byte(`{"message":`), quoted...), '}')
	}
	require.False(t, ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{ErrorBody: raw}).Takeover)
	r := ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{HTTPStatus: 409})
	require.Equal(t, opaquestate.FormStatusOnly, r.Form)
	require.False(t, r.Takeover)
	r = ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{Carrier: opaquestate.CarrierSSEFailed, WrappedStatus: 400,
		ErrorBody: []byte(`{"type":"response.failed","response":{"error":{"code":"400","message":"bad request","status_code":400,"type":"upstream_error"}}}`)})
	require.Equal(t, opaquestate.FormWrappedOnly, r.Form)
	require.Equal(t, opaquestate.AttributionUnknown, r.Attribution)

	require.False(t, ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{
		ErrorBody: []byte(strings.Repeat(" ", 8<<20) + "The encrypted content could not be verified"),
	}).Takeover)
	require.False(t, ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{
		ErrorBody: []byte(`{"code":"invalid_encrypted_content","type":"authentication_error","message":"The encrypted content could not be verified"}`),
	}).Takeover)
	require.False(t, ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{
		ErrorBody: []byte(`{"type":"authentication_error","error":{"code":"invalid_encrypted_content","type":"invalid_request_error"}}`),
	}).Takeover)

	r = ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{Carrier: opaquestate.CarrierWSFailed,
		ErrorBody: []byte(`{"type":"response.failed","response":{"error":{"code":"previous_response_not_found"}}}`)})
	require.Equal(t, opaquestate.RetryClientReplay, r.ClientRetry)
	r = ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{Carrier: opaquestate.CarrierHTTP, HTTPStatus: 429, RetryAfterSeconds: 3,
		ErrorBody: []byte(`{"error":{"code":"encrypted_agent_recovery_owner_rate_limited"}}`)})
	require.Equal(t, opaquestate.RetryAfter, r.ClientRetry)
	require.Equal(t, 3, r.RetryAfterSeconds)
}

func TestOpaqueClassifierVerifiedDispatchEvidence(t *testing.T) {
	digester, err := opaquestate.NewDigester([]byte("synthetic-key"))
	require.NoError(t, err)
	const reasoning = `{"type":"reasoning","id":"rs_exact","encrypted_content":"fixture"}`
	const compaction = `{"type":"context_compaction","id":"cmp_exact","encrypted_content":"fixture"}`
	const agentMessage = `{"type":"agent_message","id":"amsg_exact","content":[{"type":"encrypted_content","encrypted_content":"fixture"}]}`
	tests := []struct {
		name, dispatch, evidence string
		form                     opaquestate.Form
		permission               opaquestate.Permission
		position                 opaquestate.Position
		indices                  []int
	}{
		{"exact ID", reasoning, `"message":"The encrypted content for item rs_exact could not be verified"`, opaquestate.FormNamedID, opaquestate.PermissionPersistent, opaquestate.PositionInputItem, []int{0}},
		{"case-sensitive ID", reasoning, `"item_id":"RS_EXACT"`, opaquestate.FormSoleCandidate, opaquestate.PermissionNone, opaquestate.PositionInputItem, []int{0}},
		{"conflicting IDs", reasoning, `"item_id":"rs_exact","message":"The encrypted content for item rs_other could not be verified"`, opaquestate.FormMultiUnlocated, opaquestate.PermissionNone, opaquestate.Position{}, nil},
		{"duplicate IDs", reasoning + "," + reasoning, `"item_id":"rs_exact"`, opaquestate.FormMultiUnlocated, opaquestate.PermissionNone, opaquestate.Position{}, nil},
		{"unique index", reasoning, `"param":"input[0].encrypted_content"`, opaquestate.FormNamedIndex, opaquestate.PermissionNone, opaquestate.PositionInputItem, []int{0}},
		{"index out of range", reasoning, `"param":"input[1]"`, opaquestate.FormMultiUnlocated, opaquestate.PermissionNone, opaquestate.Position{}, nil},
		{"dependent message", reasoning + `,{"type":"message","id":"msg_next"}`, `"param":"input[0]"`, opaquestate.FormNamedIndex, opaquestate.PermissionNone, opaquestate.PositionInputItem, []int{0}},
		{"same family multi", reasoning + "," + reasoning, `"message":"The encrypted content could not be verified"`, opaquestate.FormMultiUnlocated, opaquestate.PermissionNone, opaquestate.Position{}, nil},
		{"dependent tool after named reasoning", reasoning + `,{"type":"custom_tool_call","id":"call_next"}`, `"item_id":"rs_exact"`, opaquestate.FormNamedID, opaquestate.PermissionNone, opaquestate.PositionInputItem, []int{0}},
		{"protected compaction", compaction, `"item_id":"cmp_exact"`, opaquestate.FormNamedID, opaquestate.PermissionNone, opaquestate.PositionInputItem, []int{0}},
		{"older compaction", compaction + `,{"type":"compaction","encrypted_content":"new"}`, `"item_id":"cmp_exact"`, opaquestate.FormNamedID, opaquestate.PermissionPersistent, opaquestate.PositionInputItem, []int{0}},
		{"no ciphertext", `{"type":"context_compaction","id":"cmp_exact"}`, `"item_id":"cmp_exact"`, opaquestate.FormMultiUnlocated, opaquestate.PermissionNone, opaquestate.Position{}, nil},
		{"agent message", agentMessage, `"item_id":"amsg_exact"`, opaquestate.FormNamedID, opaquestate.PermissionNone, opaquestate.PositionInputItem, []int{0}},
		{"wrong nested field", agentMessage, `"param":"input[0].output[0]"`, opaquestate.FormMultiUnlocated, opaquestate.PermissionNone, opaquestate.Position{}, nil},
		{"name absent from a numbered empty input", "", `"item_id":"rs_exact"`, opaquestate.FormMultiUnlocated, opaquestate.PermissionNone, opaquestate.PositionItemDigest, nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			r := classifyNumberedFixture(t, digester, OpaqueStateRejectionInput{
				ErrorBody:    []byte(`{"error":{"code":"invalid_encrypted_content",` + tc.evidence + `}}`),
				DispatchBody: []byte(`{"input":[` + tc.dispatch + `]}`), Digester: digester.ForTenant(1), Delivery: opaquestate.DeliverySemanticOutput,
			})
			require.Equal(t, tc.form, r.Form)
			require.Equal(t, tc.permission, r.Permission)
			require.Equal(t, tc.position, r.Locator.Position())
			require.Equal(t, tc.indices, r.Locator.Indices())
			if tc.name == "exact ID" {
				require.True(t, r.Locator.Item().Equal(digester.ForTenant(1).Sum(opaquestate.DomainItemID, opaquestate.StringPart("rs_exact"))))
			}
		})
	}
	claude := []byte(`{"messages":[{"content":[{"type":"thinking","signature":"fixture"}]}]}`)
	for _, param := range []string{"messages.0.content.0.signature", ""} {
		body, marshalErr := json.Marshal(map[string]string{"message": "1. content block: invalid signature in thinking block", "param": param})
		require.NoError(t, marshalErr)
		r := classifyNumberedFixture(t, digester, OpaqueStateRejectionInput{ErrorBody: body, DispatchBody: claude, MessagesProtocol: true})
		require.Equal(t, opaquestate.FormNamedIndex, r.Form)
		require.Equal(t, opaquestate.PermissionNone, r.Permission)
	}
	gemini := classifyNumberedFixture(t, digester, OpaqueStateRejectionInput{
		ErrorBody:    []byte(`{"error":{"message":"contents[0].parts[0]: Missing a thought_signature"}}`),
		DispatchRoot: opaquestate.DispatchRootGeminiRequest, DispatchBody: []byte(`{"request":{"contents":[{"parts":[{"functionCall":{"name":"tool"}}]}]}}`),
	})
	require.Equal(t, opaquestate.PositionGeminiPart, gemini.Locator.Position())
	require.Equal(t, opaquestate.FormNamedIndex, gemini.Form)

	longDispatch := append(bytes.Repeat([]byte(" "), MaxOpaqueDispatchBytes), []byte(`{"input":[`+reasoning+`]}`)...)
	r := classifyNumberedFixture(t, digester, OpaqueStateRejectionInput{
		ErrorBody: []byte(`{"code":"invalid_encrypted_content","item_id":"rs_exact"}`), DispatchBody: longDispatch,
	})
	require.True(t, r.Takeover)
	require.Equal(t, opaquestate.PermissionNone, r.Permission)
}

func classifyNumberedFixture(t *testing.T, d *opaquestate.Digester, in OpaqueStateRejectionInput) OpaqueStateRejection {
	t.Helper()
	rec := opaquestate.NewRecorder()
	st := NewRequestState()
	turn, _ := st.BeginOpaqueTurn(rec, d.ForTenant(1))
	seq := rec.BeginDispatch(classifierDispatchStart(d, in.DispatchBody))
	return ClassifyDispatchedOpaqueStateRejection(WithOpaqueTurn(context.Background(), turn), seq, in)
}

func classifierDispatchStart(d *opaquestate.Digester, body []byte) opaquestate.DispatchStart {
	return opaquestate.DispatchStart{Body: body, AccountID: 1, Credential: d.Credential(opaquestate.StringPart("test-version"))}
}

func TestOpaqueClassifierCopiedDispatchDiagnostics(t *testing.T) {
	d, err := opaquestate.NewDigester([]byte("synthetic-key"))
	require.NoError(t, err)
	wire := []byte(`{"type":"response.create","response":{"input":[{"type":"reasoning","id":"rs_exact","encrypted_content":"fixture"}]}}`)
	rec := opaquestate.NewRecorder()
	seq := rec.BeginDispatch(classifierDispatchStart(d, wire))
	job := opaqueClassifierJob{rec: rec, seq: opaquestate.SeqRef(seq), in: OpaqueStateRejectionInput{
		Digester: d.ForTenant(1), DispatchBody: bytes.Clone(wire), DispatchRoot: opaquestate.DispatchRootWSResponseCreate,
	}}
	for _, tc := range []struct {
		name, designation string
		form              opaquestate.Form
		source            opaquestate.LocatorSource
		indices           []int
	}{
		{"found name alone", `,"item_id":"rs_exact"`, opaquestate.FormMultiUnlocated, opaquestate.LocatorNone, nil},
		{"found name and explicit index", `,"item_id":"rs_exact","param":"input[0]"`, opaquestate.FormNamedIndex, opaquestate.LocatorNamedIndex, []int{0}},
		{"sole without name", "", opaquestate.FormSoleCandidate, opaquestate.LocatorSoleCandidate, []int{0}},
		{"sole with absent name", `,"item_id":"rs_absent"`, opaquestate.FormSoleCandidate, opaquestate.LocatorUnmatchedName, []int{0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			job.in.ErrorBody = []byte(`{"code":"invalid_encrypted_content"` + tc.designation + `}`)
			job.run(&opaqueClassifierQueue{}, func(in OpaqueStateRejectionInput, sent opaquestate.DispatchBody) (OpaqueStateRejection, opaquestate.ErrorProjection, opaquestate.CategoryCounts) {
				require.Equal(t, opaquestate.DispatchRootWSResponseCreate, sent.Root())
				require.Equal(t, job.seq, sent.Seq())
				got, p, items := classifyOpaqueStateRejection(in, sent)
				require.Equal(t, tc.form, got.Form)
				require.Equal(t, tc.source, got.Locator.Source())
				require.Equal(t, tc.indices, got.Locator.Indices())
				require.Equal(t, opaquestate.PermissionNone, got.Permission)
				return got, p, items
			})
		})
	}

	// Even the job's own binding gets learning-grade evidence only for the
	// registered array. Both bodies have identical bytes and the same root.
	ctx := opaquestate.WithBinding(context.Background(), &job)
	named := opaquestate.NamedItemFromError([]byte(`{"item_id":"rs_exact"}`))
	for _, b := range []struct {
		wire     []byte
		verified bool
	}{{wire, true}, {job.in.DispatchBody, false}} {
		sent := opaquestate.DispatchedIn(ctx, seq, b.wire, job.in.DispatchRoot)
		ev, ok := opaquestate.VerifyNamedID(sent, opaquestate.FamilyReasoning, named, opaquestate.LocationCandidate{})
		require.Equal(t, b.verified, ok)
		require.Equal(t, !ok, ev.IsZero())
	}
}

func TestOpaqueClassifierDeclaredDispatchRoots(t *testing.T) {
	d, err := opaquestate.NewDigester([]byte("synthetic-key"))
	require.NoError(t, err)
	const input = `"input":[{"type":"reasoning","id":"rs_exact","encrypted_content":"fixture"}]`
	const contents = `"contents":[{"parts":[{"thoughtSignature":"fixture"}]}]`
	const messages = `"messages":[{"content":[{"type":"thinking","signature":"fixture"}]}]`
	const named = `{"code":"invalid_encrypted_content","item_id":"rs_exact"}`
	const gemini = `{"message":"contents[0].parts[0]: corrupted thought signature"}`
	const claude = `{"message":"messages.0.content.0: invalid signature in thinking block"}`
	for _, tc := range []struct {
		name            string
		root            opaquestate.DispatchRoot
		wire, rejection string
		form            opaquestate.Form
		category        opaquestate.Category
		count           int
	}{
		{"flat WS", opaquestate.DispatchRootWSResponseCreate, `{"type":"response.create",` + input + `}`, named, opaquestate.FormNamedID, opaquestate.CategoryReasoning, 1},
		{"nested WS", opaquestate.DispatchRootWSResponseCreate, `{"type":"response.create","response":{` + input + `}}`, named, opaquestate.FormNamedID, opaquestate.CategoryReasoning, 1},
		{"incorrect WS type", opaquestate.DispatchRootWSResponseCreate, `{"type":"other","response":{` + input + `}}`, named, opaquestate.FormMultiUnlocated, opaquestate.CategoryReasoning, 0},
		{"WS double input", opaquestate.DispatchRootWSResponseCreate, `{"type":"response.create",` + input + `,"response":{` + input + `}}`, named, opaquestate.FormMultiUnlocated, opaquestate.CategoryReasoning, 0},
		{"Gemini contents", opaquestate.DispatchRootGeminiRequest, `{"request":{` + contents + `}}`, gemini, opaquestate.FormNamedIndex, opaquestate.CategoryGeminiSignature, 1},
		{"undeclared Gemini wrapper", opaquestate.DispatchRoot{}, `{"request":{` + contents + `}}`, gemini, opaquestate.FormMultiUnlocated, opaquestate.CategoryGeminiSignature, 0},
		{"Gemini double contents", opaquestate.DispatchRootGeminiRequest, `{` + contents + `,"request":{` + contents + `}}`, gemini, opaquestate.FormMultiUnlocated, opaquestate.CategoryGeminiSignature, 0},
		{"wrapped messages", opaquestate.DispatchRootGeminiRequest, `{"request":{` + messages + `}}`, claude, opaquestate.FormNamedIndex, opaquestate.CategoryClaudeThinking, 1},
		{"double messages", opaquestate.DispatchRootRequest, `{` + messages + `,"request":{` + messages + `}}`, claude, opaquestate.FormMultiUnlocated, opaquestate.CategoryClaudeThinking, 0},
		{"root input and request messages", opaquestate.DispatchRootRequest, `{` + input + `,"request":{` + messages + `}}`, named, opaquestate.FormMultiUnlocated, opaquestate.CategoryReasoning, 0},
		{"root messages and response contents", opaquestate.DispatchRootRequest, `{` + messages + `,"response":{` + contents + `}}`, claude, opaquestate.FormMultiUnlocated, opaquestate.CategoryClaudeThinking, 0},
		{"flat WS with request contents", opaquestate.DispatchRootWSResponseCreate, `{"type":"response.create",` + input + `,"request":{` + contents + `}}`, named, opaquestate.FormMultiUnlocated, opaquestate.CategoryReasoning, 0},
		{"nested WS with request contents", opaquestate.DispatchRootWSResponseCreate, `{"type":"response.create","response":{` + input + `},"request":{` + contents + `}}`, named, opaquestate.FormMultiUnlocated, opaquestate.CategoryReasoning, 0},
		{"Gemini with response input", opaquestate.DispatchRootGeminiRequest, `{"request":{` + contents + `},"response":{` + input + `}}`, gemini, opaquestate.FormMultiUnlocated, opaquestate.CategoryGeminiSignature, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			in := OpaqueStateRejectionInput{ErrorBody: []byte(tc.rejection), DispatchBody: []byte(tc.wire), DispatchRoot: tc.root}
			got := classifyNumberedFixture(t, d, in)
			require.Equal(t, tc.form, got.Form)
			if tc.form == opaquestate.FormNamedID {
				require.Equal(t, opaquestate.PermissionPersistent, got.Permission)
			} else {
				require.Equal(t, opaquestate.PermissionNone, got.Permission)
			}
			if tc.form == opaquestate.FormMultiUnlocated {
				require.Equal(t, opaquestate.LocatorNone, got.Locator.Source())
				require.True(t, got.Locator.Position().IsZero())
			}
			candidates, items := inspectOpaqueDispatch(in, got.Family, got.Kind, opaquestate.ErrorEvidence{})
			require.Equal(t, tc.count > 0, candidates.valid)
			require.Equal(t, tc.count, items.Get(tc.category))
		})
	}
}

func TestOpaqueClassifierComparisonProjection(t *testing.T) {
	old := Current()
	t.Cleanup(func() { Publish(*old) })
	oldDigester := opaquestate.DefaultDigester()
	d, err := opaquestate.NewDigester([]byte("synthetic-key"))
	require.NoError(t, err)
	opaquestate.SetDefaultDigester(d)
	t.Cleanup(func() { opaquestate.SetDefaultDigester(oldDigester) })

	settings := Defaults()
	settings.EncryptedState.GroupOverrides[13] = EncryptedStateOverride{Classifier: ptr(EncryptedClassifierShadow)}
	Publish(settings)
	st := NewRequestState()
	st.SetGroup(13)
	rec := opaquestate.NewRecorder()
	turn, _ := st.BeginOpaqueTurn(rec, d.ForTenant(1))
	ctx := WithOpaqueTurn(WithRequestState(context.Background(), st), turn)
	in := OpaqueStateRejectionInput{Platform: opaquestate.PlatformOpenAI, Carrier: opaquestate.CarrierSSEError, StreamStatus: opaquestate.StreamError,
		ErrorBody:    []byte(`{"error":{"code":"signature_canary_vendor_code","message":"unknown signature_canary_text","item_id":"signature_canary_item"}}`),
		DispatchBody: []byte(`{"input":[{"type":"reasoning","encrypted_content":"signature_canary_cipher"}]}`)}
	ObserveOpaqueStateRejection(ctx, in, 0, 7, true, "", "")
	ObserveOpaqueStateRejection(ctx, in, 0, 7, false, "", "")
	require.Eventually(t, func() bool { return !rec.ClassifierObservationsPending() }, time.Second, time.Millisecond)
	snap := rec.Snapshot()
	require.Len(t, snap.ClassifyDiffs, 1)
	require.Len(t, snap.ClassifyMatches, 1)
	require.Equal(t, 7, snap.ClassifyDiffs[0].LegacyVersion)
	require.Equal(t, opaqueClassifierPolicyVersion, snap.ClassifyDiffs[0].PolicyVersion)
	require.Len(t, snap.UnknownRejections, 2)
	u := snap.UnknownRejections[0]
	require.Equal(t, opaquestate.CodeOther, u.Code)
	require.True(t, u.Keywords.Has(opaquestate.KeywordSignature))
	require.Equal(t, 1, u.Items.Get(opaquestate.CategoryReasoning))
	require.False(t, u.CodeDigest.IsZero())
	require.False(t, u.MessageHash.IsZero())
	raw, err := rec.JSON()
	require.NoError(t, err)
	require.NotContains(t, string(raw), "signature_canary_")
	require.Empty(t, snap.Actions)
	require.Empty(t, snap.Rejections)

	legacy := opaquestate.NewRecorder()
	ObserveOpaqueStateRejection(opaquestate.NewContext(context.Background(), legacy), in, 0, 7, true, "", "")
	require.True(t, legacy.Empty())
	ObserveOpaqueStateRejection(context.Background(), in, 0, 7, true, "", "")
}

func FuzzClassifyOpaqueStateRejection(f *testing.F) {
	f.Add([]byte(`{"error":{"message":"The encrypted content for item rs_a could not be verified"}}`),
		[]byte(`{"input":[{"type":"reasoning","id":"rs_a","encrypted_content":"fixture"}]}`), 400)
	f.Add([]byte{0xff, '{'}, []byte(`{"input":null,"contents":[null]}`), 0)
	f.Add([]byte(`{"error":{"message":"messages.9999999999.content.0: Invalid signature in thinking block"}}`), []byte(`{}`), 502)
	f.Fuzz(func(t *testing.T, payload, dispatch []byte, status int) {
		ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{ErrorBody: payload, DispatchBody: dispatch, HTTPStatus: status})
	})
}

func TestOpaqueClassifierRejectsAmbiguousEvidence(t *testing.T) {
	const sent = `{"input":[{"type":"reasoning","id":"rs_a","encrypted_content":"fixture"}]}`
	const named = `{"error":{"code":"invalid_encrypted_content","item_id":"rs_a"}}`
	for _, tc := range []struct{ name, errorBody, dispatch string }{
		{"repeated error code", `{"error":{"code":"invalid_api_key","code":"invalid_encrypted_content","item_id":"rs_a"}}`, sent},
		{"repeated item type", named, `{"input":[{"type":"reasoning","type":"message","id":"rs_a","encrypted_content":"fixture"}]}`},
		{"ID with out-of-range position", `{"error":{"code":"invalid_encrypted_content","item_id":"rs_a","param":"input[9]"}}`, sent},
		{"ID with malformed position", `{"error":{"code":"invalid_encrypted_content","item_id":"rs_a","param":"input[-1]"}}`, sent},
		{"contradictory message path", `{"error":{"code":"invalid_encrypted_content","param":"input[0]","message":"input[9]: rejected"}}`, sent},
		{"bad typed param with valid name", `{"error":{"code":"invalid_encrypted_content","item_id":"rs_a","param":["input[9]"]}}`, sent},
		{"bad typed ID with valid alias", `{"error":{"code":"invalid_encrypted_content","item_id":9,"itemId":"rs_a"}}`, sent},
		{"conflicting sibling envelope", `{"error":{"code":"invalid_encrypted_content","item_id":"rs_a"},"response":{"error":{"type":"authentication_error"}}}`, sent},
		{"tool JSON echo", `{"error":{"code":"unknown_tool","message":"{\"code\":\"invalid_encrypted_content\",\"item_id\":\"rs_a\"}"}}`, sent},
		{"duplicated code in echoed JSON", `{"error":{"code":"invalid_encrypted_content","message":"{\"code\":\"invalid_api_key\",\"code\":\"invalid_encrypted_content\"}"}}`, sent},
		{"competing text IDs", `{"message":"The encrypted content for item rs_a and rs_b could not be verified"}`, sent},
		{"ambiguous text beside explicit ID", `{"code":"invalid_encrypted_content","item_id":"rs_a","message":"The encrypted content for item rs_a and rs_b could not be verified"}`, sent},
		{"competing code and text", `{"error":{"code":"invalid_encrypted_content","item_id":"rs_a","message":"Unsupported parameter: thoughtSignature"}}`, sent},
		{"competing relay bodies", `{"type":"response.failed","upstream_body":{"error":{"code":"invalid_encrypted_content","item_id":"rs_a"}},"response":{"error":{"type":"upstream_error","status_code":400,"code":"400","upstream_body":{"error":{"type":"permission_error"}}}}}`, sent},
		{"invalid identifier boundary", `{"code":"invalid_encrypted_content","item_id":"rs_a","message":"Encrypted content could not be verified for item rs_a/x"}`, sent},
		{"conflicting ID aliases", `{"error":{"code":"invalid_encrypted_content","item_id":"rs_a","itemId":"rs_b"}}`, sent},
		{"matching ID repeated on message", named, `{"input":[{"type":"reasoning","id":"rs_a","encrypted_content":"fixture"},{"type":"message","id":"rs_a"}]}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d, err := opaquestate.NewDigester([]byte("synthetic-key"))
			require.NoError(t, err)
			result := classifyNumberedFixture(t, d, OpaqueStateRejectionInput{ErrorBody: []byte(tc.errorBody), DispatchBody: []byte(tc.dispatch)})
			require.Equal(t, opaquestate.PermissionNone, result.Permission)
			require.Empty(t, result.Locator.Indices())
		})
	}
}

func TestOpaqueClassifierUnknownSequenceLeavesDispatchLedgerAlone(t *testing.T) {
	rec := opaquestate.NewRecorder()
	turn, _ := NewRequestState().BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
	q := opaqueClassifierQueue{start: time.Now(), jobs: make(chan opaqueClassifierJob, 1), slots: make(chan struct{}, 1)}
	first := rec.BeginDispatch(opaquestate.DispatchStart{AccountID: 17})
	require.Equal(t, 1, first)
	in := OpaqueStateRejectionInput{
		ErrorBody:    []byte(`{"code":"invalid_encrypted_content","item_id":"rs_a"}`),
		DispatchBody: []byte(`{"input":[{"type":"reasoning","id":"rs_a","encrypted_content":"fixture"}]}`),
	}
	q.offer(turn, in, 0, 1, false, "", "")
	job := <-q.jobs
	job.run(&q, classifyOpaqueStateRejection)
	job.rec.FinishClassifierObservation()
	snapshot := rec.Snapshot()
	require.Len(t, snapshot.Dispatch, 1)
	require.Equal(t, first, snapshot.Dispatch[0].Seq)
	require.Len(t, snapshot.ClassifyDiffs, 1)
	require.Zero(t, snapshot.ClassifyDiffs[0].Seq)
	require.Equal(t, opaquestate.FormMultiUnlocated, snapshot.ClassifyDiffs[0].Form)
	require.Equal(t, 2, rec.BeginDispatch(opaquestate.DispatchStart{AccountID: 17}))
	encoded, err := rec.JSON()
	require.NoError(t, err)
	require.Contains(t, string(encoded), `"classify_diff":[{"seq":null,`)
}

func TestOpaqueClassifierUsesRegisteredHTTPDispatch(t *testing.T) {
	ctx, rec := opaqueTurnContext(t)
	client := &http.Client{Transport: ObserveDispatchTransport(roundTripFunc(func(req *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusBadRequest, Body: http.NoBody, Request: req}, nil
	}), "direct")}
	wire := []byte(`{"input":[{"type":"reasoning","id":"rs_sent","encrypted_content":"fixture"}]}`)
	req, err := NewDispatchRequest(WithDispatchAccount(ctx, 7), http.MethodPost, "http://upstream.invalid", wire, opaquestate.DispatchRootRequest)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer synthetic")
	resp, err := client.Do(req)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())

	turn := OpaqueTurnFrom(ctx)
	raw := []byte(`{"error":{"code":"invalid_encrypted_content","item_id":"rs_sent"}}`)
	turn.ObserveHTTPDispatchRejection(resp.Request.Context(), OpaqueStateRejectionInput{
		Platform: opaquestate.PlatformOpenAI, HTTPStatus: resp.StatusCode, ErrorBody: raw,
	}, 1, false, "", "")
	clear(raw)

	require.Eventually(t, func() bool { return !rec.ClassifierObservationsPending() }, time.Second, time.Millisecond)
	snap := rec.Snapshot()
	require.Len(t, snap.Dispatch, 1)
	require.Len(t, snap.ClassifyDiffs, 1)
	require.Equal(t, opaquestate.SeqRef(snap.Dispatch[0].Seq), snap.ClassifyDiffs[0].Seq)
	require.Equal(t, opaquestate.FormNamedID, snap.ClassifyDiffs[0].Form)
}

type opaqueClassifierValueFault struct{ context.Context }

func (opaqueClassifierValueFault) Value(any) any { panic("fixture") }

func TestOpaqueClassifierLookupPanicIsContained(t *testing.T) {
	before := OpaqueClassifierMetrics()
	ObserveOpaqueStateRejection(opaqueClassifierValueFault{context.Background()}, OpaqueStateRejectionInput{}, 0, 1, false, "", "")
	after := OpaqueClassifierMetrics()
	require.Equal(t, before.Panics+1, after.Panics)
	require.Equal(t, before.Submitted, after.Submitted)
}

func TestOpaqueClassifierWrapperAndEchoBoundaries(t *testing.T) {
	for _, tc := range []struct {
		name, payload string
		status        int
		kind          opaquestate.Kind
	}{
		{"E1 object", `{"type":"proxy.upstream_error","status":400,"upstream_body":{"error":{"code":"invalid_encrypted_content"}}}`, 400, opaquestate.KindCiphertextUnverifiable},
		{"E1 string", `{"type":"proxy.upstream_error","status":400,"upstream_body":"{\"error\":{\"code\":\"invalid_encrypted_content\"}}"}`, 400, opaquestate.KindCiphertextUnverifiable},
		{"E1 without validation", `{"type":"proxy.upstream_error","status":400,"upstream_body":{"error":{"code":"invalid_encrypted_content"}}}`, 0, opaquestate.KindNone},
		{"E2 object", `{"type":"response.failed","response":{"error":{"type":"upstream_error","code":"400","status_code":400,"upstream_body":{"error":{"code":"invalid_encrypted_content"}}}}}`, 400, opaquestate.KindCiphertextUnverifiable},
		{"E2 inconsistent status", `{"type":"response.failed","response":{"error":{"type":"upstream_error","code":"403","status_code":400,"upstream_body":{"error":{"code":"invalid_encrypted_content"}}}}}`, 400, opaquestate.KindNone},
		{"outer auth", `{"error":{"type":"authentication_error","message":"{\"error\":{\"type\":\"invalid_request_error\",\"code\":\"invalid_encrypted_content\"}}"}}`, 0, opaquestate.KindNone},
		{"inner auth", `{"error":{"code":"invalid_encrypted_content","message":"{\"error\":{\"type\":\"authentication_error\",\"message\":\"Corrupted thought signature.\"}}"}}`, 0, opaquestate.KindNone},
		{"outer quota", `{"type":"proxy.upstream_error","status":400,"code":"insufficient_quota","upstream_body":{"error":{"code":"invalid_encrypted_content"}}}`, 400, opaquestate.KindNone},
		{"quoted tool", `{"error":{"code":"unknown_tool","message":"Unknown tool named 'invalid signature in thinking block'."}}`, 0, opaquestate.KindNone},
		{"quoted field", `{"error":{"code":"unknown_parameter","message":"Unknown field 'corrupted thought signature' in tool arguments."}}`, 0, opaquestate.KindNone},
		{"parameter echo", `{"error":{"param":"corrupted thought signature","message":"Unknown field."}}`, 0, opaquestate.KindNone},
		{"user text", `{"error":{"message":"User text: the encrypted content could not be verified"}}`, 0, opaquestate.KindNone},
		{"signature prefix", `{"error":{"code":"unknown_parameter","message":"Corrupted thought signatureMode is an unrecognized parameter."}}`, 0, opaquestate.KindNone},
		{"field prefix", `{"error":{"message":"Unsupported parameter: thoughtSignatureMode"}}`, 0, opaquestate.KindNone},
	} {
		t.Run(tc.name, func(t *testing.T) {
			result := ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{ErrorBody: []byte(tc.payload), WrappedStatus: tc.status})
			require.Equal(t, tc.kind, result.Kind)
		})
	}
	for _, key := range []string{"message", "error", "detail"} {
		t.Run(key+" depth", func(t *testing.T) {
			raw := []byte(`{"message":"Invalid signature in thinking block"}`)
			for range 8 {
				raw, _ = json.Marshal(map[string]string{key: string(raw)})
			}
			require.True(t, ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{ErrorBody: raw}).Takeover)
			raw, _ = json.Marshal(map[string]string{key: string(raw)})
			require.False(t, ClassifyOpaqueStateRejection(OpaqueStateRejectionInput{ErrorBody: raw}).Takeover)
		})
	}
}

func TestOpaqueClassifierShadowDigestAndWorkerLimits(t *testing.T) {
	d, err := opaquestate.NewDigester([]byte("synthetic-key"))
	require.NoError(t, err)
	rec := opaquestate.NewRecorder()
	job := opaqueClassifierJob{rec: rec, arrived: time.Now(), in: OpaqueStateRejectionInput{Digester: d.ForTenant(1)}}
	for _, trace := range []string{"a", "b"} {
		job.in.ErrorBody = []byte(`{"trace":"` + trace + `","error":{"message":"The request signature is invalid"}}`)
		job.run(&shadowClassifier, classifyOpaqueStateRejection)
	}
	snapshot := rec.Snapshot()
	require.Len(t, snapshot.UnknownRejections, 2)
	first, second := snapshot.UnknownRejections[0], snapshot.UnknownRejections[1]
	require.True(t, first.MessageHash.Equal(second.MessageHash))
	require.False(t, first.BodyPrefix)
	require.Equal(t, len("The request signature is invalid"), first.MessageLen)

	prior := opaqueClassifierPanics.Load()
	job.run(&shadowClassifier, func(OpaqueStateRejectionInput, opaquestate.DispatchBody) (OpaqueStateRejection, opaquestate.ErrorProjection, opaquestate.CategoryCounts) {
		panic("synthetic classifier failure")
	})
	require.Equal(t, prior+1, opaqueClassifierPanics.Load())
	require.Len(t, rec.Snapshot().ClassifyMatches, 2)

	require.Equal(t, 1, rec.Snapshot().Dropped)
}

func TestOpaqueClassifierConcurrentQueueAndBufferOwnership(t *testing.T) {
	const n = 48
	d, err := opaquestate.NewDigester([]byte("synthetic-key"))
	require.NoError(t, err)
	q := opaqueClassifierQueue{
		start: time.Now(),
		jobs:  make(chan opaqueClassifierJob, opaqueClassifierQueueSize),
		slots: make(chan struct{}, opaqueClassifierQueueSize),
	}
	var producers sync.WaitGroup
	for range n {
		producers.Go(func() {
			ctx, cancel := context.WithCancel(context.Background())
			st := NewRequestState()
			rec := opaquestate.NewRecorder()
			turn, _ := st.BeginOpaqueTurn(rec, d.ForTenant(1))
			ctx = WithOpaqueTurn(ctx, turn)
			errBody := []byte(`{"error":{"code":"invalid_encrypted_content","item_id":"rs_original"}}`)
			wire := []byte(`{"input":[{"type":"reasoning","id":"rs_original","encrypted_content":"fixture"}]}`)
			seq := rec.BeginDispatch(classifierDispatchStart(d, wire))
			q.offer(OpaqueTurnFrom(ctx), OpaqueStateRejectionInput{ErrorBody: errBody, DispatchBody: wire}, opaquestate.SeqRef(seq), 1, false, "", "")
			st.EndOpaqueTurn()
			cancel()
			clear(errBody)
			clear(wire)
		})
	}
	// Let the worker read immediately, including while producers are returning
	// their buffers. Verify the original evidence for every admitted sample.
	var worker sync.WaitGroup
	worker.Go(func() {
		for job := range q.jobs {
			job.run(&q, func(in OpaqueStateRejectionInput, sent opaquestate.DispatchBody) (OpaqueStateRejection, opaquestate.ErrorProjection, opaquestate.CategoryCounts) {
				result, p, items := classifyOpaqueStateRejection(in, sent)
				assert.Equal(t, opaquestate.KindCiphertextUnverifiable, result.Kind)
				assert.Equal(t, opaquestate.FormMultiUnlocated, result.Form)
				assert.Equal(t, opaquestate.PermissionNone, result.Permission)
				assert.Equal(t, 1, items.Get(opaquestate.CategoryReasoning))
				return result, p, items
			})
			job.rec.FinishClassifierObservation()
		}
	})
	producers.Wait()
	close(q.jobs)
	worker.Wait()
	stats := q.metrics()
	require.EqualValues(t, n, stats.Submitted)
	require.EqualValues(t, opaqueClassifierQueueSize, stats.Enqueued)
	require.EqualValues(t, n-opaqueClassifierQueueSize, stats.QueueFull)
	require.Equal(t, stats.Submitted, stats.Enqueued+stats.QueueFull+stats.ByteLimit+stats.TurnLimit+stats.AdmissionPanics)
}

func TestOpaqueClassifierExportFreezesPendingComparison(t *testing.T) {
	st := NewRequestState()
	rec := opaquestate.NewRecorder()
	turn, _ := st.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
	q := opaqueClassifierQueue{start: time.Now(), jobs: make(chan opaqueClassifierJob, 1), slots: make(chan struct{}, 1)}
	q.offer(turn, OpaqueStateRejectionInput{ErrorBody: []byte(`{"code":"invalid_encrypted_content"}`)}, 0, 1, false, "", "")
	require.Same(t, turn, st.EndOpaqueTurn())
	encoded, err := turn.Export()
	require.NoError(t, err)
	require.Contains(t, string(encoded), `"record":"unknown"`)
	require.Empty(t, rec.Snapshot().ClassifyDiffs)

	job := <-q.jobs
	job.run(&q, classifyOpaqueStateRejection)
	job.rec.FinishClassifierObservation()
	require.EqualValues(t, 1, q.metrics().Late)
	require.False(t, rec.ClassifierObservationsPending())
	rec.RecordClassifyDiff(opaquestate.ClassifyDiff{Kind: opaquestate.KindCiphertextUnverifiable})
	after, err := turn.Export()
	require.NoError(t, err)
	require.Equal(t, encoded, after)
}

func TestOpaqueClassifierByteBudgetAndOversize(t *testing.T) {
	st := NewRequestState()
	rec := opaquestate.NewRecorder()
	turn, _ := st.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
	q := opaqueClassifierQueue{start: time.Now(), jobs: make(chan opaqueClassifierJob, 1), slots: make(chan struct{}, 1)}
	q.bytes.Store(opaqueClassifierBytesPerWindow)
	q.offer(turn, OpaqueStateRejectionInput{ErrorBody: []byte("error")}, 0, 1, false, "", "")
	require.EqualValues(t, 1, q.metrics().ByteLimit)
	require.Equal(t, 1, rec.Snapshot().Dropped)

	q.bytes.Store(0)
	raw := append([]byte(`{"code":"invalid_encrypted_content","item_id":"rs_original"}`), bytes.Repeat([]byte(" "), opaquestate.MaxProjectedInput)...)
	q.offer(turn, OpaqueStateRejectionInput{ErrorBody: raw, DispatchBody: make([]byte, MaxOpaqueShadowDispatchBytes+1)}, 0, 1, false, "", "")
	job := <-q.jobs
	require.Len(t, job.in.ErrorBody, opaquestate.MaxProjectedInput)
	require.Equal(t, len(raw), job.in.errorBodyLength)
	require.Nil(t, job.in.DispatchBody)
	got, projection, _ := classifyOpaqueStateRejection(job.in, opaquestate.DispatchBody{})
	require.Equal(t, opaquestate.TextOversize, projection.Parse)
	require.Equal(t, opaquestate.PermissionNone, got.Permission)
	require.False(t, got.Takeover)
	job.rec.FinishClassifierObservation()
}

func TestOpaqueClassifierLegacyQueueAllocations(t *testing.T) {
	rec := opaquestate.NewRecorder()
	turn := &OpaqueTurn{recorder: rec}
	ctx := WithOpaqueTurn(context.Background(), turn)
	in := OpaqueStateRejectionInput{ErrorBody: make([]byte, opaquestate.MaxProjectedInput)}
	before := OpaqueClassifierMetrics()
	require.Zero(t, testing.AllocsPerRun(100, func() {
		ObserveOpaqueStateRejection(ctx, in, 0, 1, false, "", "")
	}))
	require.Equal(t, before, OpaqueClassifierMetrics())
	require.True(t, rec.Empty())
}
