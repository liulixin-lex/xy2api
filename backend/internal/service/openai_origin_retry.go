package service

import (
	"context"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

// The lossless layer for rejected irreplaceable content
// (encrypted_state.origin_retry). This version only records.
//
// An irreplaceable item (the request's only compaction checkpoint, or a
// sub-agent's current task) is rejected by the upstream. The planned layer
// would send the unchanged request once to an account the request has not
// tried before the existing path deletes or replaces the item. This version
// has no such send. Where an existing exit handles such a rejection it calls
// the layer's entry, which records what the layer would have done and why,
// from facts the exit already holds, and always leaves the exit to the
// caller. It selects nothing, queries nothing, waits for nothing and writes
// nothing but the request's recorder.
//
// Modes: off records nothing; shadow records. on cannot be saved in this
// version; the settings view evaluates a stored on as shadow (and buckets it
// as shadow), so this layer never sees it.

// openAILosslessResult is the layer's answer to the exit that called it.
type openAILosslessResult uint8

const (
	// openAILosslessNotApplicable: the layer did not act. The caller goes on
	// with its own exit (repair, notice or terminal) exactly as it decided.
	// This version returns nothing else.
	openAILosslessNotApplicable openAILosslessResult = iota
)

// openAIRejectionRoute is how the rejected dispatch was sent and answered.
type openAIRejectionRoute uint8

const (
	// openAIRouteNativeHTTP: the native HTTP Responses send, rejected with an
	// HTTP error status.
	openAIRouteNativeHTTP openAIRejectionRoute = iota + 1
	// openAIRouteOther: rejected in band (SSE), on passthrough, on a
	// converted entry (Messages, Chat Completions) or in a slot repair.
	openAIRouteOther
)

// openAIRejectionLocation is how firmly the rejection is tied to the
// irreplaceable item.
type openAIRejectionLocation uint8

const (
	// openAILocationNotNamed: the rejection is not located on the item (no
	// usable location, or another item was named), but the exit's repair
	// removes the item as well.
	openAILocationNotNamed openAIRejectionLocation = iota
	// openAILocationSoleCandidate: the item was selected only as the sole
	// encrypted item; the error names neither its index nor its ID.
	openAILocationSoleCandidate
	// openAILocationNamed: the error names the item by its index or its ID.
	openAILocationNamed
)

// openAIIrreplaceableRejection is the entry's input: one rejection of an
// irreplaceable item, as the exit that handles it holds it.
type openAIIrreplaceableRejection struct {
	account  *Account
	body     []byte // the dispatch body that received the rejection
	slot     opaquestate.ProtectedSlot
	route    openAIRejectionRoute
	location openAIRejectionLocation
	// outputStarted: client output had started before the exit wrote
	// anything. The entry also checks the response itself.
	outputStarted bool
	// informed: the item already went through this layer within its notice
	// TTL. The protective exit that keeps notices sets it.
	informed bool
	// seq is the dispatch that received the rejection. Dispatches are not
	// numbered before the recorder is wired, so it is 0 (null) for now.
	seq opaquestate.SeqRef
}

// openAIIrreplaceableBeforeExit is the entry of the lossless layer. An exit
// calls it once for each rejection of an irreplaceable item it handles,
// after it decided its own action and before it writes anything to the
// client. In this version it returns openAILosslessNotApplicable in every
// mode and the caller continues with its own action; in shadow it records
// what the layer would have done first. It never panics into the caller.
func openAIIrreplaceableBeforeExit(ctx context.Context, c *gin.Context, rej openAIIrreplaceableRejection) (result openAILosslessResult) {
	result = openAILosslessNotApplicable
	defer func() { _ = recover() }()
	rec := openAIOriginRetryRecorder(ctx)
	if rec == nil {
		return result
	}
	would, _ := decideOpenAIOriginRetry(openAIOriginRetryFactsFor(ctx, c, rej))
	// No candidate is selected and no gate is evaluated, so GatePassed stays
	// false ("not evaluated"). The weak origin hints (earlier dispatches, the
	// sticky owner) are not in hand, so the proof is none.
	rec.RecordOriginClue(opaquestate.OriginClue{Seq: rej.seq, Protected: rej.slot, Proof: opaquestate.ProofNone, Would: would})
	rec.RecordShadow(opaquestate.Shadow{Seq: rej.seq, Policy: opaquestate.PolicyOriginRetry, Would: would})
	return result
}

// openAIOriginRetryRecorder returns the recorder the layer writes to, or nil
// when there is nothing to do: no recorder is pinned, or the mode is off.
// The recorder is checked first, so a request without one reads nothing else.
func openAIOriginRetryRecorder(ctx context.Context) *opaquestate.Recorder {
	rec := opaquestate.FromContext(ctx)
	if rec == nil || resilience.EncryptedStateFrom(ctx).OriginRetry == resilience.OriginRetryOff {
		return nil
	}
	return rec
}

// ---- decision ----

// openAIOriginRetryFacts are what an exit holds when it handles the
// rejection. Nothing in them is queried for the decision.
type openAIOriginRetryFacts struct {
	Slot          opaquestate.ProtectedSlot
	Route         openAIRejectionRoute
	Location      openAIRejectionLocation
	OutputStarted bool
	Informed      bool
	APIKeyAccount bool
	// Continuation: the request continues a stored response
	// (previous_response_id).
	Continuation bool
	// ExcludedRequest: a compact, background, collaboration or WebSocket
	// client request.
	ExcludedRequest bool
	// UpstreamTools: the request declares tools that may run upstream.
	UpstreamTools bool
}

// openAIOriginRetryReason says why the layer would or would not act.
type openAIOriginRetryReason string

const (
	originRetryEligible         openAIOriginRetryReason = "eligible"
	originRetryNotIrreplaceable openAIOriginRetryReason = "not_irreplaceable"
	// The current task's identity (the active sub-task's original
	// instruction and its companions) is not established yet.
	originRetryCurrentTask openAIOriginRetryReason = "current_task"
	// Only the native HTTP Responses send could compare its outbound bytes.
	originRetryRoute         openAIOriginRetryReason = "route"
	originRetryNotNamed      openAIOriginRetryReason = "not_named"
	originRetrySoleCandidate openAIOriginRetryReason = "sole_candidate"
	originRetryOutputStarted openAIOriginRetryReason = "output_started"
	originRetryInformed      openAIOriginRetryReason = "informed"
	// OAuth accounts may send through a transport plugin after any byte
	// comparison.
	originRetryAccountKind     openAIOriginRetryReason = "account_kind"
	originRetryContinuation    openAIOriginRetryReason = "continuation"
	originRetryExcludedRequest openAIOriginRetryReason = "excluded_request"
	// Without end-to-end idempotency, a resend may run such a tool twice.
	originRetryUpstreamTools openAIOriginRetryReason = "upstream_tools"
)

// decideOpenAIOriginRetry is what the layer would do with a rejection, and
// why. It is a pure function of the facts. would_candidate_retry is an upper
// bound of the exposure, not a forecast: whether an untried candidate exists
// and whether the request's attempts, physical sends and time would cover the
// borrowed send together with everything the existing path may still do are
// not evaluated in this version.
func decideOpenAIOriginRetry(f openAIOriginRetryFacts) (opaquestate.Would, openAIOriginRetryReason) {
	no := opaquestate.WouldNoAction
	switch {
	case f.Slot.IsZero():
		return no, originRetryNotIrreplaceable
	case f.Slot == opaquestate.ProtectedCurrentTask:
		return no, originRetryCurrentTask
	case f.Route != openAIRouteNativeHTTP:
		return no, originRetryRoute
	case f.Location == openAILocationNotNamed:
		return no, originRetryNotNamed
	case f.Location == openAILocationSoleCandidate:
		return no, originRetrySoleCandidate
	case f.OutputStarted:
		return no, originRetryOutputStarted
	case f.Informed:
		return no, originRetryInformed
	case !f.APIKeyAccount:
		return no, originRetryAccountKind
	case f.Continuation:
		return no, originRetryContinuation
	case f.ExcludedRequest:
		return no, originRetryExcludedRequest
	case f.UpstreamTools:
		return no, originRetryUpstreamTools
	}
	return opaquestate.WouldCandidateRetry, originRetryEligible
}

// openAIOriginRetryFactsFor collects the facts from what the exit passed and
// from the request it is answering. It reads no storage.
func openAIOriginRetryFactsFor(ctx context.Context, c *gin.Context, rej openAIIrreplaceableRejection) openAIOriginRetryFacts {
	f := openAIOriginRetryFacts{
		Slot: rej.slot, Route: rej.route, Location: rej.location,
		OutputStarted: rej.outputStarted || (c != nil && openAIStreamClientOutputStarted(c, false)),
		Informed:      rej.informed,
		APIKeyAccount: rej.account != nil && rej.account.Type == AccountTypeAPIKey,
		Continuation:  strings.TrimSpace(gjson.GetBytes(rej.body, "previous_response_id").String()) != "",
		UpstreamTools: openAIRequestMayRunToolsUpstream(rej.body),
	}
	f.ExcludedRequest = ctx.Value(collabSendObserverKey{}) != nil || openAICollabRequestFrom(ctx) != nil
	if c != nil {
		f.ExcludedRequest = f.ExcludedRequest || isOpenAIResponsesCompactPath(c) || IsManagedBackground(c) ||
			GetOpenAIClientTransport(c) == OpenAIClientTransportWS
	}
	return f
}

// openAIRequestMayRunToolsUpstream reports tools that may run upstream. Only
// function and custom tools are executed by the client; every other type,
// including unknown ones, may already have run when a send's outcome is
// unknown.
func openAIRequestMayRunToolsUpstream(body []byte) bool {
	found := false
	gjson.GetBytes(body, "tools").ForEach(func(_, tool gjson.Result) bool {
		switch tool.Get("type").String() {
		case "function", "custom":
			return true
		}
		found = true
		return false
	})
	return found
}

// ---- identification on the dispatch body ----

// openAIInputItems returns the input items: a single input object counts as
// one item at index 0, as the existing locator treats it.
func openAIInputItems(body []byte) []gjson.Result {
	input := gjson.GetBytes(body, "input")
	switch {
	case input.IsArray():
		return input.Array()
	case input.IsObject():
		return []gjson.Result{input}
	}
	return nil
}

func openAICheckpointItem(item gjson.Result) bool {
	switch item.Get("type").String() {
	case "compaction", "compaction_summary", "context_compaction":
		cipher := item.Get("encrypted_content")
		return cipher.Type == gjson.String && cipher.String() != ""
	}
	return false
}

// openAIUniqueCheckpointIndex returns the index of the dispatch's only
// compaction checkpoint: the last checkpoint item carrying non-empty
// ciphertext; -1 when there is none.
func openAIUniqueCheckpointIndex(body []byte) int {
	index := -1
	for i, item := range openAIInputItems(body) {
		if openAICheckpointItem(item) {
			index = i
		}
	}
	return index
}

// openAIRepairRemovesCheckpoint reports whether next no longer carries the
// checkpoint item of body: the same type, ID and ciphertext. Another item
// that happens to carry the same ciphertext does not keep the checkpoint.
func openAIRepairRemovesCheckpoint(body, next []byte) bool {
	index := openAIUniqueCheckpointIndex(body)
	if index < 0 || len(next) == 0 {
		return false
	}
	checkpoint := openAIInputItems(body)[index]
	kind, id, cipher := checkpoint.Get("type").String(), checkpoint.Get("id").String(), checkpoint.Get("encrypted_content").String()
	for _, item := range openAIInputItems(next) {
		if item.Get("type").String() == kind && item.Get("id").String() == id && item.Get("encrypted_content").String() == cipher {
			return false
		}
	}
	return true
}

// openAICheckpointLocation tells how firmly the rejection that selected is
// tied to the checkpoint of body.
func openAICheckpointLocation(body, payload []byte, selected httpRejectedEncryptedItem) openAIRejectionLocation {
	index := openAIUniqueCheckpointIndex(body)
	if index < 0 || selected.Unlocated || selected.ItemIndex != index {
		return openAILocationNotNamed
	}
	if openAIRejectionNamesItem(payload, index, openAIInputItems(body)[index].Get("id").String()) {
		return openAILocationNamed
	}
	return openAILocationSoleCandidate
}

// openAIRejectionNamesItem reports whether the structured error fields the
// existing locator reads name the item at index, by that index or by its ID.
func openAIRejectionNamesItem(payload []byte, index int, id string) bool {
	object := openAIStreamErrorObject(payload)
	if !object.IsObject() {
		object = openAITopLevelStreamError(payload)
	}
	for _, field := range []string{"code", "param", "message", "item_id"} {
		value := object.Get(field)
		if value.Type != gjson.String {
			continue
		}
		text := value.String()
		if field == "item_id" {
			if id != "" && text == id {
				return true
			}
			continue
		}
		for _, match := range httpEncryptedIndexPattern.FindAllStringSubmatch(text, -1) {
			if n, err := strconv.Atoi(firstNonEmpty(match[1], match[2])); err == nil && n == index {
				return true
			}
		}
		if id == "" {
			continue
		}
		for _, match := range httpEncryptedItemPattern.FindAllStringSubmatch(text, -1) {
			if firstNonEmpty(match[1], match[2]) == id {
				return true
			}
		}
	}
	return false
}

// openAICurrentTaskTail returns the index of the first input item after the
// last model output item, by the same classification the collaboration body
// uses. Items from there on are the sub-agent's current task. -1 when the
// body has no input items.
func openAICurrentTaskTail(body []byte) int {
	items := openAIInputItems(body)
	if items == nil {
		return -1
	}
	tail := 0
	for i, item := range items {
		if collabModelOutput(item) {
			tail = i + 1
		}
	}
	return tail
}

// ---- today's exits ----

// openAICheckpointAtRepair runs where an exit decided, with its budget
// already taken, to resend a dispatch whose repair no longer carries the only
// checkpoint.
func openAICheckpointAtRepair(ctx context.Context, c *gin.Context, account *Account, body, payload []byte, plan httpEncryptedRepairPlan, route openAIRejectionRoute) {
	defer func() { _ = recover() }()
	if openAIOriginRetryRecorder(ctx) == nil || !openAIRepairRemovesCheckpoint(body, plan.Next) {
		return
	}
	openAIIrreplaceableBeforeExit(ctx, c, openAIIrreplaceableRejection{account: account, body: body,
		slot: opaquestate.ProtectedCheckpoint, route: route, location: openAICheckpointLocation(body, payload, plan.Selected)})
}

// openAICheckpointAtTerminal runs where an exit is about to end the request
// with the rejection, before it writes it. Only a rejection selected on the
// checkpoint is about the checkpoint.
func openAICheckpointAtTerminal(ctx context.Context, c *gin.Context, account *Account, body, payload []byte, selected httpRejectedEncryptedItem, outputStarted bool, route openAIRejectionRoute) {
	defer func() { _ = recover() }()
	if openAIOriginRetryRecorder(ctx) == nil {
		return
	}
	location := openAICheckpointLocation(body, payload, selected)
	if location == openAILocationNotNamed {
		return
	}
	openAIIrreplaceableBeforeExit(ctx, c, openAIIrreplaceableRejection{account: account, body: body,
		slot: opaquestate.ProtectedCheckpoint, route: route, location: location, outputStarted: outputStarted})
}

// openAICurrentTaskAtRepair runs where M3 decided, with its budget already
// taken, to replace slots of a dispatch; it records when a slot belongs to the
// current task.
func openAICurrentTaskAtRepair(ctx context.Context, account *Account, body []byte, selected []openAIM3Slot) {
	defer func() { _ = recover() }()
	if openAIOriginRetryRecorder(ctx) == nil {
		return
	}
	tail := openAICurrentTaskTail(body)
	if tail < 0 {
		return
	}
	for _, slot := range selected {
		if slot.itemIndex >= tail {
			openAIIrreplaceableBeforeExit(ctx, nil, openAIIrreplaceableRejection{account: account, body: body,
				slot: opaquestate.ProtectedCurrentTask, route: openAIRouteOther})
			return
		}
	}
}
