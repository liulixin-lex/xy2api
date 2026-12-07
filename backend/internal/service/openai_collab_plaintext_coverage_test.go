//go:build unit

package service

import (
	"encoding/json"
	"strings"

	"github.com/tidwall/gjson"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

func TestCollabPlaintextCoverageIngress(t *testing.T) {
	for _, on := range []bool{false, true} {
		withResilienceSettings(t, func(s *resilience.Settings) { s.CollaborationPlaintext.ObserveCoverage = on })
		for _, tc := range []struct {
			body  string
			class opaquestate.PlaintextClass
		}{
			{collabWiringBody, opaquestate.PlaintextDeclared},
			{`{"input":[{"type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"private"}]}]}`, opaquestate.PlaintextUndeclaredEvidence},
			{`{"input":[{"type":"agent_message","content":[{"type":"input_text","text":"Message Type: NEW_TASK\nTask name: test"}]}]}`, opaquestate.PlaintextUndeclaredEvidence},
			{`{"input":[{"type":"function_call","namespace":"collaboration","name":"send_message","encrypted_function_args":["message"]}]}`, opaquestate.PlaintextUndeclaredEvidence},
			{`{"input":"Message Type: NEW_TASK"}`, opaquestate.PlaintextNoEvidence},
		} {
			c := collabTestContext()
			class := BeginOpenAICollabRequest(c, []byte(tc.body), 1, 1)
			if !on {
				require.True(t, class.IsZero())
				continue
			}
			require.Equal(t, tc.class, class)
			state := resilience.NewRequestState()
			rec := opaquestate.NewRecorder()
			turn, _ := state.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
			ctx := resilience.WithOpaqueTurn(c.Request.Context(), turn)
			RecordOpenAICollabIngressClass(ctx, class)
			entry := rec.Snapshot().Plaintext
			require.NotNil(t, entry)
			require.Equal(t, class, entry.Class)
			if class != opaquestate.PlaintextDeclared {
				require.True(t, entry.Skip.IsZero())
			}
		}
	}
}

func TestCollabCoverageRetainsRawPlannerReason(t *testing.T) {
	for _, tc := range []struct {
		name, prefix string
		reason       opaquestate.PlaintextSkip
	}{
		{"previous", `"previous_response_id":"resp_fixture",`, opaquestate.PlaintextSkipPreviousResponseID},
		{"stored", `"store":true,`, opaquestate.PlaintextSkipStoreTrue},
		{"choice", `"tool_choice":{"type":"function","name":"required"},`, opaquestate.PlaintextSkipToolChoiceConflict},
		{"alias", "", opaquestate.PlaintextSkipAliasCollision},
	} {
		for _, incremental := range []bool{false, true} {
			withResilienceSettings(t, func(s *resilience.Settings) {
				s.CollaborationPlaintext = resilience.CollaborationPlaintextSettings{Enabled: true, Models: []string{"gpt-5.4"}, ObserveCoverage: true}
				s.Collab.IncrementalDeclarations = incremental
			})
			body := []byte("{" + tc.prefix + collabWiringBody[1:])
			if tc.name == "alias" {
				body = []byte(strings.Replace(string(body), `"tools":[{`, `"tools":[{"type":"namespace","name":"collaboration-xy"},{`, 1))
			}
			c := collabTestContext()
			class := BeginOpenAICollabRequest(c, body, 1, 1)
			state := resilience.StateFrom(c.Request.Context())
			rec := opaquestate.NewRecorder()
			turn, _ := state.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
			ctx := resilience.WithOpaqueTurn(c.Request.Context(), turn)
			c.Request = c.Request.WithContext(ctx)
			RecordOpenAICollabIngressClass(ctx, class)
			blocked, _ := planOpenAICollabIngress(c, body)
			require.True(t, blocked)
			p := openAICollabRequestFrom(ctx).coverage
			p.decision(opaquestate.PlaintextSkip{})
			require.Equal(t, tc.reason, rec.Snapshot().Plaintext.Skip)
			p.dispatched()
			p.decision(opaquestate.PlaintextSkipAccountNotEnabled)
			require.Equal(t, &opaquestate.PlaintextEntry{Class: opaquestate.PlaintextDeclared, Applied: true}, rec.Snapshot().Plaintext)
		}
	}
}

// Model the client handing the restored parent arguments to the child. The
// same native forwarding entry point handles both sides of the exchange.
func TestCollabPlaintextChildReceivesRestoredTask(t *testing.T) {
	enableCollabTest(t)
	up := &httpUpstreamRecorder{resp: newOpenAIRejectedFieldTestResponse(200, `{"id":"resp_parent","output":[`+collabWiringCall+`],"usage":{"input_tokens":1,"output_tokens":1}}`)}
	svc := newOpenAIRejectedFieldTestService(up)
	a := newOpenAIRejectedFieldTestAccount()
	a.Extra = map[string]any{"openai_collaboration_plaintext": true}
	parent, delivered := newOpenAIAstraProRetryContext(nil)
	parent.Request.Header.Set("User-Agent", "codex_cli_rs/0.166.0")
	SetOpenAIClientTransport(parent, OpenAIClientTransportHTTP)
	_, err := svc.Forward(parent.Request.Context(), parent, a, []byte(collabWiringBody))
	require.NoError(t, err)
	call := gjson.GetBytes(delivered.Body.Bytes(), "output.0")
	require.Equal(t, "collaboration", call.Get("namespace").String())
	require.Equal(t, "[]", call.Get("encrypted_function_args").Raw)
	task := gjson.Get(call.Get("arguments").String(), "message").String()
	require.Equal(t, "hello world", task)
	child := collabTestContext()
	body, err := json.Marshal(map[string]any{"model": "gpt-5.4", "input": []any{map[string]any{"type": "agent_message", "id": "amsg_task",
		"content": []any{map[string]string{"type": "input_text", "text": task}}}}})
	require.NoError(t, err)
	up.resp = newOpenAIRejectedFieldTestResponse(200, `{"id":"resp_child","output":[],"usage":{"input_tokens":1}}`)
	_, err = svc.Forward(child.Request.Context(), child, a, body)
	require.NoError(t, err)
	require.Equal(t, "input_text", gjson.GetBytes(up.lastBody, "input.0.content.0.type").String())
	require.Equal(t, task, gjson.GetBytes(up.lastBody, "input.0.content.0.text").String())
}
