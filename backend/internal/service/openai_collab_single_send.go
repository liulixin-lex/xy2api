package service

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptrace"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

const collabOriginalMaxBytes = 256 << 10

var errCollabSingleUnavailable = errors.New("collaboration original unavailable")

type collabSingleKey struct{}

// Only the saved terminal-error path can install this capability. The same
// object follows selection, preparation and the one native HTTP send.
type collabSingleAttempt struct {
	trigger opaquestate.SeqRef
	input   string
	tools   string
	choice  string
	used    bool
	ranked  int64
}

func collabSingleAttemptFrom(ctx context.Context) *collabSingleAttempt {
	if !resilience.CollabAttemptFrom(ctx).Optional {
		return nil
	}
	a, _ := ctx.Value(collabSingleKey{}).(*collabSingleAttempt)
	return a
}

func CollabSingleSendEnabled(c *gin.Context, body []byte, settings *resilience.Settings, session ...string) bool {
	if settings == nil || (settings.EncryptedState.CollabLosslessSend != resilience.CollabLosslessSendOn && len(settings.EncryptedState.GroupOverrides) == 0) {
		return false
	}
	ctx := c.Request.Context()
	r := openAICollabRequestFrom(ctx)
	if r == nil || (!r.ingress.EncryptedAgent && !r.ingress.EncryptedTool) {
		return false
	}
	// Arming precedes the first selection. Use its session hash for rollout
	// and verify the pinned turn's frozen assignment again at takeover.
	key := ""
	if len(session) > 0 {
		key = session[0]
	}
	return settings.EncryptedStateFor(resilience.StateFrom(ctx).EncryptedStateGroup(), key).CollabLosslessSend == resilience.CollabLosslessSendOn &&
		len(body) <= collabOriginalMaxBytes && !IsManagedBackground(c) && !IsOpenAINativeCompactionV2(c) &&
		GetOpenAIClientTransport(c) == OpenAIClientTransportHTTP && !gjson.GetBytes(body, "stream").Bool()
}

// BeginCollabSingleAttempt uses the request owner's ingress bytes, which precede
// per-account normalization, learning and any repair made on the failing turn.
func BeginCollabSingleAttempt(ctx context.Context, forwardBody []byte) (context.Context, bool) {
	r := openAICollabRequestFrom(ctx)
	if r == nil || r.settings.CollabLadderOn() || resilience.EncryptedStateFrom(ctx).CollabLosslessSend != resilience.CollabLosslessSendOn {
		return ctx, false
	}
	original := r.state.Original
	if len(original) > collabOriginalMaxBytes || (!r.ingress.EncryptedAgent && !r.ingress.EncryptedTool) || !collabClientTools(gjson.GetBytes(original, "tools")) {
		return ctx, false
	}
	input := gjson.GetBytes(original, "input")
	if !input.IsArray() || input.Raw != gjson.GetBytes(forwardBody, "input").Raw || !collabOriginalPairs(input) || gjson.GetBytes(original, "store").Bool() || gjson.GetBytes(original, "previous_response_id").Exists() {
		return ctx, false
	}
	attempt := &collabSingleAttempt{input: input.Raw, tools: gjson.GetBytes(original, "tools").Raw, choice: gjson.GetBytes(original, "tool_choice").Raw}
	if r.send != nil {
		rejected := resilience.DispatchSlotFrom(r.send.ctx).Current()
		if rejected.Rejected() {
			attempt.trigger = opaquestate.SeqRef(rejected.Seq())
		}
	}
	ctx = context.WithValue(ctx, collabSingleKey{}, attempt)
	ctx = resilience.WithCollabAttempt(ctx, resilience.CollabAttempt{Optional: true, Action: resilience.CollabActionSwitchOriginal})
	ctx = WithHTTPUpstreamSingleAttempt(WithHTTPUpstreamRedirectsDisabled(ctx))
	return ctx, true
}

// Only client-executed tools may accompany a speculative replay. Inspect the
// members of a namespace explicitly; an unknown tool could run upstream.
func collabClientTools(tools gjson.Result) bool {
	if !tools.Exists() {
		return true
	}
	if !tools.IsArray() {
		return false
	}
	for _, t := range tools.Array() {
		switch t.Get("type").String() {
		case "function", "custom":
		case "namespace":
			members := t.Get("tools")
			if !members.IsArray() {
				return false
			}
			for _, member := range members.Array() {
				switch member.Get("type").String() {
				case "function", "custom":
				default:
					return false
				}
			}
		default:
			return false
		}
	}
	return true
}

// Each call ID has one expected output type. Keep consumed IDs in the map so
// a later call cannot reuse an ID even after its result has appeared.
func collabOriginalPairs(input gjson.Result) bool {
	expectedOutput := make(map[string]string)
	for _, item := range input.Array() {
		kind := item.Get("type").String()
		id := item.Get("call_id")
		switch kind {
		case "function_call", "custom_tool_call":
			if _, exists := expectedOutput[id.Str]; exists || id.Type != gjson.String || id.Str == "" {
				return false
			}
			expectedOutput[id.Str] = kind + "_output"
		case "function_call_output", "custom_tool_call_output":
			if id.Type != gjson.String || expectedOutput[id.Str] != kind {
				return false
			}
			expectedOutput[id.Str] = ""
		case "additional_tools":
			if !collabClientTools(item.Get("tools")) {
				return false
			}
		}
	}
	return true
}

// CollabOriginalHoldsAccountSlot distinguishes a counted acquisition from the
// scheduler's no-op success when it has no concurrency service.
func (s *OpenAIGatewayService) CollabOriginalHoldsAccountSlot(selection *AccountSelectionResult) bool {
	return s.concurrencyService != nil && selection.Acquired
}

func (a *collabSingleAttempt) prepare(ctx context.Context, account *Account, req *http.Request) bool {
	if a.used || account == nil || !account.IsOpenAIApiKey() || req == nil || req.Body == nil || ctx.Err() != nil {
		return false
	}
	// Check the actual request reader after account, group and compatibility
	// edits. Reconstruct it only from the exact bytes that passed the check.
	wire, err := io.ReadAll(io.LimitReader(req.Body, collabOriginalMaxBytes+1))
	_ = req.Body.Close()
	if err != nil || len(wire) > collabOriginalMaxBytes || !gjson.ValidBytes(wire) {
		return false
	}
	root := gjson.ParseBytes(wire)
	if !codexCollabUniqueObject(root) || root.Get("input").Raw != a.input || root.Get("tools").Raw != a.tools ||
		root.Get("tool_choice").Raw != a.choice || root.Get("previous_response_id").Exists() || root.Get("conversation").Exists() || root.Get("store").Bool() {
		return false
	}
	state := resilience.StateFrom(ctx)
	budget := state.Budget()
	if budget == nil || !state.LocalDispatchBudgetAvailable() || !budget.ConsumeInPlaceRetry(account.ID, false, time.Now()) {
		return false
	}
	req.Body = io.NopCloser(bytes.NewReader(wire))
	req.GetBody = nil
	a.used = true
	// Count writes at the transport, including any unexpected second write,
	// rather than crediting preparation or a rejected dial as a send.
	routed := a.ranked == account.ID
	applied := resilience.DispatchPlanFrom(req.Context())
	trace := &httptrace.ClientTrace{WroteRequest: func(info httptrace.WroteRequestInfo) {
		if info.Err == nil {
			defer opaqueGuard()
			if a.trigger > 0 && applied.Seq() > 0 {
				applied.Recorder().RecordAction(opaquestate.Action{Code: opaquestate.ActionCollabLosslessSend,
					Scope: opaquestate.ScopeRequest, TriggerSeq: a.trigger, AppliedSeq: opaquestate.SeqRef(applied.Seq()), Count: 1})
			}
			resilience.NoteOpaqueStateCounter(resilience.OpaqueCountCollabOriginalSent)
			if routed {
				resilience.NoteOpaqueStateCounter(resilience.OpaqueCountCollabRecordRouted)
			}
		}
	}}
	*req = *req.WithContext(httptrace.WithClientTrace(req.Context(), trace))
	return true
}
