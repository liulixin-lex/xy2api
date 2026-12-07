package service

import (
	"bytes"
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

// Only an identified child can produce a parent-facing terminal. Parent hints
// from different carriers must agree with the one frozen at ingress.
func consistentOpenAIM3Parent(c *gin.Context, body []byte, parent string) bool {
	header := ""
	if c != nil && c.Request != nil {
		header = c.GetHeader(codexTurnMetadataHeader)
	}
	if header == "" && !bytes.Contains(body, []byte("client_metadata")) {
		return true
	}
	payload := openAIRequestPayloadView(body)
	for _, id := range []string{
		codexParentThreadIDFromMetadata(header),
		strings.TrimSpace(payload.Get("client_metadata.x-codex-parent-thread-id").String()),
		codexParentThreadIDFromMetadata(payload.Get("client_metadata.x-codex-turn-metadata").String()),
	} {
		if id != "" && id != parent {
			return false
		}
	}
	return true
}

type openAIM3TaskPolicy struct {
	child    bool
	tail     int
	decision resilience.CurrentTaskDecision
}

func openAIM3TaskPolicyFrom(ctx context.Context) openAIM3TaskPolicy {
	p := openAIM3TaskPolicy{child: openAIRejectionScope(ctx).hasParent}
	if !p.child {
		return p
	}
	st := resilience.StateFrom(ctx)
	s := st.CollabSettingsSnapshot()
	if s == nil || len(s.EncryptedState.GroupOverrides) == 0 {
		return p
	}
	view := resilience.EncryptedStateFrom(ctx)
	if s.EncryptedState.GroupOverrides[view.GroupID].CurrentTaskOnReject != nil {
		p.decision = view.CurrentTaskOnRejectAt(time.Now())
	}
	return p
}

func (p openAIM3TaskPolicy) enforcing() bool {
	return p.decision.Mode == resilience.CurrentTaskFail || p.decision.Mode == resilience.CurrentTaskMarker
}

func (p openAIM3TaskPolicy) protected(slot openAIM3Slot) bool {
	// A progress report, tool call or further instruction cannot prove that
	// the parent has retired an earlier instruction.
	return p.child && (slot.itemIndex >= p.tail || slot.id.kind == openAIM3AgentMessage)
}

// A container-only locator identifies a part only when it has one encrypted
// part. If both an ID and a parameter are supplied they must identify the
// same slot, including the content/output array and its index.
func openAIM3NamedSlots(payload []byte, slots []openAIM3Slot, ids map[string]int) ([]openAIM3Slot, bool) {
	_, evidence := opaquestate.InspectUpstreamError(payload, opaquestate.TenantDigester{}, 0, "")
	if evidence.AmbiguousEnvelope || evidence.AmbiguousLocation || evidence.ConflictingItemID {
		return nil, true
	}
	id, param := evidence.ItemID, evidence.Param
	if id == "" && param == "" {
		return nil, false
	}
	if id != "" && (ids[id] != 1 || evidence.NamedItem().IsZero()) {
		return nil, true
	}
	var named []openAIM3Slot
	for _, slot := range slots {
		if id != "" && slot.itemID != id {
			continue
		}
		if param != "" && !openAIM3SlotParam(param, slot) {
			continue
		}
		named = append(named, slot)
	}
	return named, true
}

func openAIM3SlotParam(param string, slot openAIM3Slot) bool {
	item := strconv.Itoa(slot.itemIndex)
	part := strconv.Itoa(slot.id.part)
	container := "content"
	if slot.id.kind == openAIM3FunctionOutput {
		container = "output"
	}
	for _, prefix := range []string{"input[" + item + "]", "input." + item} {
		if param == prefix {
			return true
		}
		field := prefix + "." + container
		if param == field {
			return true
		}
		for _, path := range []string{field + "[" + part + "]", field + "." + part} {
			if param == path || param == path+".encrypted_content" {
				return true
			}
		}
	}
	return false
}

// Only a validated relay envelope may delegate a locator to its upstream
// body. Do not discard contradictory designations outside that body.
func openAIM3InnerRejection(payload []byte, wrapped int) ([]byte, bool) {
	if wrapped == 0 {
		return payload, false
	}
	if len(payload) > opaquestate.MaxProjectedInput {
		return nil, true
	}
	root := parseRawJSONView(payload)
	if !codexCollabUnambiguousJSON(root) {
		return nil, true
	}
	inner := root.Get("upstream_body")
	alternative := root.Get("response.error.upstream_body")
	if !inner.Exists() && !alternative.Exists() {
		return payload, false
	}
	if inner.Exists() && alternative.Exists() {
		return nil, true
	}
	status, valid, malformed := openAIWrappedUpstreamErrorStatus("error", payload)
	if !valid || malformed || status != wrapped {
		return nil, true
	}
	for _, outer := range []gjson.Result{root, root.Get("error"), root.Get("response"), root.Get("response.error")} {
		if outer.Get("param").Exists() || outer.Get("item_id").Exists() || outer.Get("itemId").Exists() ||
			strings.Contains(strings.ToLower(outer.Get("message").String()), "for item ") {
			return nil, true
		}
	}
	if !inner.Exists() {
		inner = alternative
	}
	if inner.Type == gjson.String {
		return []byte(inner.Str), false
	}
	if inner.IsObject() {
		return []byte(inner.Raw), false
	}
	return nil, true
}

type openAIM3GrantStore interface {
	TakeLossyGrantUse(context.Context, resilience.LossyGrant) (bool, error)
}

// OpenAIM3TaskRejection ends this request without penalizing an account. A
// named current task can be counted only after the original-send rescue and
// delivery decision.
type OpenAIM3TaskRejection struct {
	seq opaquestate.SeqRef
}

func (*OpenAIM3TaskRejection) Error() string {
	return "upstream rejected encrypted collaboration input"
}

type openAIM3TaskRepair struct {
	slots         []openAIM3Slot
	grantVersion  int64
	retryOriginal bool
}

func (a *openAIM3Attempt) selectTaskRepair(ctx context.Context, p openAIM3TaskPolicy, body, payload []byte, status, wrapped int, family resilience.StateFamily, selected []openAIM3Slot, ids map[string]int) (openAIM3TaskRepair, *OpenAIM3TaskRejection) {
	classification, conflict := openAIM3InnerRejection(payload, wrapped)
	if conflict {
		return openAIM3TaskRepair{}, nil
	}
	named, located := openAIM3NamedSlots(classification, selected, ids)
	if located {
		if len(named) == 0 {
			return openAIM3TaskRepair{}, nil
		}
		rej := openAIStateRejection(classification, "")
		kind := named[0].id.kind // All matches belong to the same verified item.
		if !rej.Encrypted && rej.Family != resilience.StateConversationInvalid ||
			rej.Family == resilience.StateFunctionOutput && kind != openAIM3FunctionOutput ||
			rej.Family == resilience.StateAgentMessage && kind != openAIM3AgentMessage {
			return openAIM3TaskRepair{}, nil
		}
	}
	if len(named) == 1 {
		slot := named[0]
		if !p.protected(slot) {
			// Only a unique ID naming a single encrypted part can be learned
			// across requests. An index or a multi-part container is turn-local.
			if slot.id.ref != "" && slot.itemID != "" && httpEncryptedNamedItem(classification) == slot.itemID {
				parts := 0
				for _, s := range selected {
					if s.itemIndex == slot.itemIndex {
						parts++
					}
				}
				if parts == 1 {
					a.persist(ctx, []openAIBadEncryptedSlot{slot.id.openAIBadEncryptedSlot})
				}
			}
			return openAIM3TaskRepair{slots: named}, nil
		}
		if p.decision.Mode == resilience.CurrentTaskMarker {
			if store, ok := a.service.cache.(openAIM3GrantStore); ok {
				if taken, err := store.TakeLossyGrantUse(ctx, p.decision.Grant); taken && err == nil {
					return openAIM3TaskRepair{slots: named, grantVersion: p.decision.Grant.Version}, nil
				}
			}
		}
		return openAIM3TaskRepair{}, a.taskRejection(ctx, body, payload, status, slot)
	}
	candidates := selected
	if located {
		candidates = named
	}
	var old []openAIM3Slot
	for _, slot := range candidates {
		if !p.protected(slot) && (family != resilience.StateFunctionOutput || slot.id.kind == openAIM3FunctionOutput) {
			old = append(old, slot)
		}
	}
	if len(old) > 0 {
		return openAIM3TaskRepair{slots: old}, nil
	}
	// A wrapped 400 without a locator would spend one M3 replay editing the
	// remaining slots. Spend that same attempt with the task intact, then let
	// no_growth take the ordinary request-scoped switch on another rejection.
	if !located && wrapped == http.StatusBadRequest && !a.state.replayed && !a.state.retriedTaskOriginal {
		return openAIM3TaskRepair{retryOriginal: true}, nil
	}
	return openAIM3TaskRepair{}, nil
}

func (a *openAIM3Attempt) taskRejection(ctx context.Context, body, payload []byte, status int, slot openAIM3Slot) *OpenAIM3TaskRejection {
	f := opaquestate.FamilyAgentMessage
	if slot.id.kind == openAIM3FunctionOutput {
		f = opaquestate.FamilyFunctionOutput
	}
	recordOpaqueRepairTrigger(ctx, a.account, payload, status, f)
	seq := opaquestate.SeqRef(resilience.DispatchSlotFrom(ctx).Current().Seq())
	openAIIrreplaceableBeforeExit(ctx, a.c, openAIIrreplaceableRejection{account: a.account, body: body, slot: opaquestate.ProtectedCurrentTask, route: openAIRouteOther, location: openAILocationNamed, seq: seq})
	return &OpenAIM3TaskRejection{seq: seq}
}

func noteOpaqueM3LegacyTask(ctx context.Context, n int) {
	defer opaqueGuard()
	noteOpaquePre(ctx, opaquestate.PreM3LegacyCurrentTask, n)
}

func (e *OpenAIM3TaskRejection) Write(c *gin.Context) bool {
	suppressHTTPStateRejectionRetry(c)
	message := "当前上游无法读取子代理的任务内容。网关保留了原文。请父代理核对已执行的工具并重新派发任务。 The upstream could not read the child task. Check completed tool actions and ask the parent agent to send the task again."
	if id := resilience.StateFrom(c.Request.Context()).GatewayRequestID(); id != "" {
		message += " (" + id + ")"
	}
	return WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "encrypted_content_rejected", "", message)
}

func (e *OpenAIM3TaskRejection) RecordTerminal(ctx context.Context, stream bool) {
	defer opaqueGuard()
	rec := opaquestate.FromContext(ctx)
	final := opaquestate.Final{Outcome: opaquestate.FinalFailed, Delivery: opaquestate.DeliveryNone, HTTPStatus: http.StatusBadRequest, Action: opaquestate.ActionCurrentTaskRefused, Child: true}
	if stream {
		final.Delivery = opaquestate.DeliveryHeadersCommitted
		final.StreamStatus = opaquestate.StreamFailed
	}
	if rec.RecordFinal(final) {
		rec.RecordAction(opaquestate.Action{TriggerSeq: e.seq, Code: opaquestate.ActionCurrentTaskRefused, Scope: opaquestate.ScopeItem, Protected: opaquestate.ProtectedCurrentTask, Count: 1})
	}
}
