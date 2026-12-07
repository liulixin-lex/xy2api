//go:build unit

package service

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const (
	childInstruction = `{"type":"agent_message","id":"amsg_task","content":[{"type":"encrypted_content","encrypted_content":"fixture-task"}]}`
	childSupplement  = `{"type":"agent_message","id":"amsg_extra","content":[{"type":"encrypted_content","encrypted_content":"fixture-extra"}]}`
	childProgress    = `{"type":"message","role":"assistant","phase":"commentary","content":[{"type":"output_text","text":"working"}]}`
	childTool        = `{"type":"function_call","name":"tool","call_id":"call_tool","arguments":"{}"}`
	childReceipt     = `{"type":"function_call_output","id":"receipt_old","call_id":"call_tool","output":[{"type":"encrypted_content","encrypted_content":"fixture-result"}]}`
	childStandalone  = `{"type":"function_call_output","id":"receipt_new","name":"tool","output":[{"type":"encrypted_content","encrypted_content":"fixture-new"}]}`
	childNamedError  = `{"error":{"code":"invalid_encrypted_content","message":"Encrypted content could not be verified for item amsg_task"}}`
)

func childM3Attempt(t *testing.T, svc *OpenAIGatewayService, items string) (*openAIM3Attempt, *webSearchReplayRequest, []byte) {
	t.Helper()
	body := []byte(`{"model":"fixture","input":[` + items + `]}`)
	req := newWebSearchReplayRequest(t)
	resilience.StateFrom(req.ctx).SetGroup(18)
	req.c.Request.Header.Set(openAIWSThreadIDHeader, "child")
	req.c.Request.Header.Set(codexParentThreadIDHeader, "parent")
	req.ctx = WithOpenAITerminalRejectionScope(req.ctx, req.c, body)
	req.c.Request = req.c.Request.WithContext(req.ctx)
	return svc.armOpenAIM3(req.c, webSearchReplayAccount(false), body, "fixture-version"), req, body
}

func childTaskSettings(t *testing.T, mode resilience.CurrentTaskOnRejectMode, grants ...resilience.LossyGrant) {
	t.Helper()
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.EncryptedState = resilience.LegacyEncryptedStateSettings()
		s.EncryptedState.GroupOverrides = map[int64]resilience.EncryptedStateOverride{18: {CurrentTaskOnReject: &mode}}
		s.EncryptedState.LossyGrants = grants
	})
}

func TestChildTaskM3UsesGlobalPolicyAndGroupRollback(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.EncryptedState.CurrentTaskOnReject = resilience.CurrentTaskFail
	})
	a, req, body := childM3Attempt(t, &OpenAIGatewayService{}, childInstruction)
	policy := openAIM3TaskPolicyFrom(req.ctx)
	require.Equal(t, resilience.CurrentTaskFail, policy.decision.Configured)
	err := a.learn(req.ctx, body, []byte(childNamedError), extractUpstreamErrorMessage([]byte(childNamedError)), 400, 0)
	var terminal *OpenAIM3TaskRejection
	require.ErrorAs(t, err, &terminal, "global fail protects identified child tasks")

	withResilienceSettings(t, func(s *resilience.Settings) {
		mode := resilience.CurrentTaskLegacyMarker
		s.EncryptedState.GroupOverrides[18] = resilience.EncryptedStateOverride{CurrentTaskOnReject: &mode}
	})
	a, req, body = childM3Attempt(t, &OpenAIGatewayService{}, childInstruction)
	policy = openAIM3TaskPolicyFrom(req.ctx)
	require.Equal(t, resilience.CurrentTaskLegacyMarker, policy.decision.Configured)
	require.False(t, policy.enforcing(), "an explicit legacy group override keeps the previous repair")
	err = a.learn(req.ctx, body, []byte(childNamedError), extractUpstreamErrorMessage([]byte(childNamedError)), 400, 0)
	var repair *openAIRequestRepairSignal
	require.ErrorAs(t, err, &repair)
	require.JSONEq(t, openAIM3Placeholder, gjson.GetBytes(repair.next, "input.0.content.0").Raw)
}

func TestChildTaskM3Selection(t *testing.T) {
	childTaskSettings(t, resilience.CurrentTaskFail)
	double := strings.Replace(childInstruction, `"}]}`, `"},{"type":"encrypted_content","encrypted_content":"fixture-second"}]}`, 1)
	mixed := strings.Join([]string{childReceipt, childInstruction, childProgress, childSupplement, childTool, childStandalone}, ",")
	for _, tc := range []struct {
		name, items, payload string
		wrapped              int
		repaired             string
		named                bool
	}{
		{"first turn", childInstruction, childNamedError, 0, "", true},
		{"after tool", childInstruction + "," + childTool, childNamedError, 0, "", true},
		{"progress then supplement", mixed, childNamedError, 0, "", true},
		{"supplement remains active", mixed, strings.ReplaceAll(childNamedError, "amsg_task", "amsg_extra"), 0, "", true},
		{"parallel result", childTool + "," + childReceipt + "," + childStandalone, `{"error":{"message":"Encrypted function output content could not be decrypted","item_id":"receipt_old"}}`, 0, "", true},
		{"standalone result", childTool + "," + childReceipt + "," + childStandalone, `{"error":{"message":"Encrypted function output content could not be decrypted","param":"input[2].output[0].encrypted_content"}}`, 0, "", true},
		{"old named result only", mixed, `{"error":{"message":"Encrypted function output content could not be decrypted","item_id":"receipt_old"}}`, 0, "input.0.output.0", false},
		{"only old slots", childReceipt + "," + childProgress, `{"error":{"message":"Encrypted function output content could not be decrypted"}}`, 0, "input.0.output.0", false},
		{"wrapped mixed", mixed, `{"error":{"message":"request rejected"}}`, 400, "input.0.output.0", false},
		{"unlocated current only", childInstruction, `{"error":{"message":"request rejected"}}`, 400, "", false},
		{"ambiguous part", double, childNamedError, 0, "", false},
		{"exact second part", double, strings.Replace(childNamedError, `"code":`, `"param":"input.0.content.1","code":`, 1), 0, "", true},
		{"conflicting wrapper", childInstruction, `{"type":"response.failed","response":{"error":{"type":"upstream_error","code":"400","status_code":400,"item_id":"amsg_other"}},"upstream_body":` + childNamedError + `}`, 400, "", false},
		{"named wrapped rejection", childInstruction, `{"type":"response.failed","response":{"error":{"type":"upstream_error","code":"400","status_code":400}},"upstream_body":` + childNamedError + `}`, 400, "", true},
		{"conflicting param", mixed, strings.Replace(childNamedError, `"code":`, `"param":"input.3.content.0","code":`, 1), 0, "", false},
		{"unrelated wrapped 400", childInstruction, `{"error":{"message":"bad output format","item_id":"amsg_task"}}`, 400, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, req, body := childM3Attempt(t, &OpenAIGatewayService{}, tc.items)
			payload := []byte(tc.payload)
			err := a.learn(req.ctx, body, payload, extractUpstreamErrorMessage(payload), 400, tc.wrapped)
			if tc.repaired != "" {
				var repair *openAIRequestRepairSignal
				require.ErrorAs(t, err, &repair)
				slots, _, scanErr := openAIM3Slots(body)
				require.NoError(t, scanErr)
				for _, slot := range slots {
					got := gjson.GetBytes(repair.next, slot.path)
					if slot.path == tc.repaired {
						require.JSONEq(t, openAIM3Placeholder, got.Raw)
					} else {
						require.Equal(t, gjson.GetBytes(body, slot.path).Raw, got.Raw)
					}
				}
				return
			}
			if tc.named {
				var term *OpenAIM3TaskRejection
				require.ErrorAs(t, err, &term)
			} else if tc.name == "unlocated current only" {
				var replay *openAIRequestRepairSignal
				require.ErrorAs(t, err, &replay)
				require.Equal(t, body, replay.next)
				err = a.learn(req.ctx, replay.next, payload, extractUpstreamErrorMessage(payload), 400, tc.wrapped)
			}
			if !tc.named {
				var failover *UpstreamFailoverError
				require.ErrorAs(t, err, &failover)
				require.Equal(t, OpenAIStateRepairReason, failover.Reason)
				require.Equal(t, GatewayFailureScopeRequest, failover.Scope)
			}
			require.Empty(t, a.state.replaced)
			require.Empty(t, a.state.pending)
			require.Empty(t, req.session.failures)
		})
	}
}

func TestChildTaskM3CachedProtection(t *testing.T) {
	childTaskSettings(t, resilience.CurrentTaskFail)
	svc := &OpenAIGatewayService{openaiWSStateStore: NewOpenAIWSStateStore(nil)}
	a, req, oldBody := childM3Attempt(t, svc, childReceipt+","+childProgress)
	err := a.learn(req.ctx, oldBody, []byte(`{"error":{"message":"Encrypted function output content could not be decrypted"}}`), "Encrypted function output content could not be decrypted", 400, 0)
	var repair *openAIRequestRepairSignal
	require.ErrorAs(t, err, &repair)
	a.succeeded(req.ctx)
	clear(a.state.replaced)
	got, err := a.derive(req.ctx, oldBody)
	require.NoError(t, err)
	require.Contains(t, string(got), "[encrypted content omitted]")
	current := []byte(`{"model":"fixture","input":[` + childReceipt + `]}`)
	got, err = a.derive(req.ctx, current)
	require.NoError(t, err)
	require.Equal(t, current, got)
}

type childTaskGrantCache struct {
	GatewayCache
	uses    int
	allowed bool
	err     error
}

func (s *childTaskGrantCache) TakeLossyGrantUse(context.Context, resilience.LossyGrant) (bool, error) {
	s.uses++
	return s.allowed, s.err
}

func TestChildTaskM3AuthorizedMarker(t *testing.T) {
	for _, tc := range []struct {
		name   string
		cache  *childTaskGrantCache
		expiry time.Duration
		marker bool
		uses   int
	}{
		{"reserved", &childTaskGrantCache{allowed: true}, time.Hour, true, 1},
		{"exhausted", &childTaskGrantCache{}, time.Hour, false, 1},
		{"unavailable", &childTaskGrantCache{err: errors.New("unavailable")}, time.Hour, false, 1},
		{"missing store", nil, time.Hour, false, 0},
		{"expired", &childTaskGrantCache{allowed: true}, -time.Hour, false, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			grant := resilience.LossyGrant{Category: resilience.LossyGrantM3MarkerCurrentTask, Version: 3, GroupID: 18, MaxCount: 5, ExpiresAt: time.Now().Add(tc.expiry)}
			childTaskSettings(t, resilience.CurrentTaskMarker, grant)
			svc := &OpenAIGatewayService{}
			if tc.cache != nil {
				svc.cache = tc.cache
			}
			a, req, body := childM3Attempt(t, svc, childInstruction+","+childSupplement)
			ctx, st, turn := opaqueTestTurn(t, opaquestate.PlatformOpenAI)
			st.SetBudget(req.budget)
			st.SetGroup(18)
			ctx = WithOpenAITerminalRejectionScope(ctx, req.c, body)
			dispatch, err := http.NewRequestWithContext(resilience.PlanUnregisteredDispatch(ctx), http.MethodPost, "http://upstream.invalid/", strings.NewReader(string(body)))
			require.NoError(t, err)
			sendObserved(t, dispatch, 1)
			err = a.learn(ctx, body, []byte(childNamedError), "Encrypted content could not be verified for item amsg_task", 400, 0)
			if tc.marker {
				var signal *openAIRequestRepairSignal
				require.ErrorAs(t, err, &signal)
				require.JSONEq(t, openAIM3Placeholder, gjson.GetBytes(signal.next, "input.0.content.0").Raw)
				require.Equal(t, gjson.GetBytes(body, "input.1").Raw, gjson.GetBytes(signal.next, "input.1").Raw)
				snap := turn.OpaqueRecorder().Snapshot()
				require.Len(t, snap.Actions, 2)
				require.Equal(t, opaquestate.ActionLossyGrantUsed, snap.Actions[0].Code)
				require.EqualValues(t, 3, snap.Actions[0].GrantVersion)
				require.Equal(t, opaquestate.ActionM3MarkerCurrentTask, snap.Actions[1].Code)
				require.EqualValues(t, 3, snap.Actions[1].GrantVersion)
			} else {
				var term *OpenAIM3TaskRejection
				require.ErrorAs(t, err, &term)
			}
			if tc.cache != nil {
				require.Equal(t, tc.uses, tc.cache.uses)
			}
		})
	}
}
