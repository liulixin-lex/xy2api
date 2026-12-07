package service

import (
	"context"
	"encoding/json"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

func openAIWSCompactionProtectionEnabled(ctx context.Context, state *resilience.RequestState) bool {
	if turn := state.OpaqueTurn(); turn != nil {
		return turn.CompactionProtectionEnabled()
	}
	return resilience.CompactionProtectionEnabled(ctx)
}

// The WS replay prefix is valid as a whole. A lossy edit of another item
// can discard the entire prefix, including a checkpoint and its dependencies.
func openAIWSContainsCheckpoint(body []byte, prefix []json.RawMessage) bool {
	if latestHTTPCheckpoint(openAIInputItems(body)) >= 0 {
		return true
	}
	for _, item := range prefix {
		if openAICheckpointItem(gjson.Parse(openAIWSPayloadStringView(item))) {
			return true
		}
	}
	return false
}

func latestHTTPCheckpoint(items []gjson.Result) int {
	for i := len(items) - 1; i >= 0; i-- {
		if openAICheckpointItem(items[i]) {
			return i
		}
	}
	return -1
}

// Preserve an otherwise empty reasoning predecessor when its removal would
// detach a following identified message or tool call.
func httpCheckpointRepairProtected(items []gjson.Result, index, checkpoint int) bool {
	if index == checkpoint {
		return true
	}
	item := items[index]
	if checkpoint < 0 || item.Get("type").String() != "reasoning" || index+1 == len(items) {
		return false
	}
	next := items[index+1]
	kind := next.Get("type").String()
	if next.Get("id").String() == "" || (kind != "message" && kind != "function_call") {
		return false
	}
	emptyAfterRepair := true
	item.ForEach(func(key, value gjson.Result) bool {
		switch key.String() {
		case "type", "encrypted_content":
		case "content":
			emptyAfterRepair = value.Type == gjson.Null
		default:
			emptyAfterRepair = false
		}
		return emptyAfterRepair
	})
	return emptyAfterRepair
}

func (s *OpenAIGatewayService) planCheckpointAwareHTTPRepair(ctx context.Context, c *gin.Context, account *Account, r *openAIRequestRepair, body, payload []byte, route openAIRejectionRoute) (httpEncryptedRepairPlan, bool, error) {
	if openAIHTTPErrorProtocol(c) != PreOutputProtocolResponses || !resilience.CompactionProtectionEnabled(ctx) {
		return legacyCheckpointHTTPRepair(ctx, c, account, r, body, payload, route)
	}
	if !resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() {
		return httpEncryptedRepairPlan{}, false, nil
	}

	plan, ok := prepareHTTPEncryptedContentRepair(ctx, c, account, r, body, payload, true)
	if ok && consumeHTTPEncryptedRepair(ctx, account) {
		return plan, true, nil
	}
	items := openAIInputItems(body)
	checkpoint := latestHTTPCheckpoint(items)
	if checkpoint < 0 || (plan.Selected.ItemIndex != checkpoint && !plan.Selected.Unlocated && !plan.Selected.LocationMismatch) {
		return plan, false, nil
	}

	// Only an exact selected checkpoint can authorize removing it. An
	// ambiguous error can veto batch deletion but cannot authorize it.
	var omit *httpEncryptedRepairPlan
	if plan.Selected.ItemIndex == checkpoint && r != nil && account != nil && r.accountID == account.ID && !r.encryptedBulkTried {
		edit := plan.Selected
		if edit.Changed && edit.family == httpEncryptedCompaction {
			plan.Next, plan.Digests, plan.Bulk = edit.Body, nil, false
			omit = &plan
		}
	}
	view := resilience.EncryptedStateFrom(ctx)
	decision := view.CompactionOnRejectAt(time.Time{})
	if decision.Mode == resilience.CompactionOmit {
		decision = view.CompactionOnRejectAt(time.Now())
	}
	fallback, err := s.applyCompactionPolicy(ctx, c, account, body, payload, items[checkpoint], plan.Selected, omit, false, route, view, decision)
	if fallback && !plan.Selected.LocationMismatch {
		return legacyCheckpointHTTPRepair(ctx, c, account, r, body, payload, route)
	}
	return plan, !plan.CheckpointOmit.IsZero(), err
}

func legacyCheckpointHTTPRepair(ctx context.Context, c *gin.Context, account *Account, r *openAIRequestRepair, body, payload []byte, route openAIRejectionRoute) (httpEncryptedRepairPlan, bool, error) {
	plan, ok := planHTTPEncryptedContentRepair(ctx, c, account, r, body, payload)
	if ok {
		openAICheckpointAtRepair(ctx, c, account, body, payload, plan, route)
	}
	return plan, ok, nil
}

func (s *OpenAIGatewayService) compactionNoticeAfterOutput(ctx context.Context, c *gin.Context, account *Account, body, payload []byte, selected httpRejectedEncryptedItem) error {
	if !resilience.CompactionProtectionEnabled(ctx) || !resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() {
		return nil
	}
	items := openAIInputItems(body)
	checkpoint := latestHTTPCheckpoint(items)
	if checkpoint < 0 || (selected.ItemIndex != checkpoint && !selected.Unlocated && !selected.LocationMismatch) {
		return nil
	}
	view := resilience.EncryptedStateFrom(ctx)
	_, err := s.applyCompactionPolicy(ctx, c, account, body, payload, items[checkpoint], selected, nil, true, openAIRouteOther, view, view.CompactionOnRejectAt(time.Time{}))
	return err
}

func (s *OpenAIGatewayService) applyCompactionPolicy(ctx context.Context, c *gin.Context, account *Account, body, payload []byte, checkpoint gjson.Result, selected httpRejectedEncryptedItem, plan *httpEncryptedRepairPlan, outputStarted bool, route openAIRejectionRoute, view resilience.EncryptedStateView, decision resilience.CompactionDecision) (bool, error) {
	if c == nil || c.Writer == nil || openAIHTTPErrorProtocol(c) != PreOutputProtocolResponses {
		return false, nil
	}
	rej := openAIIrreplaceableRejection{account: account, body: body, slot: opaquestate.ProtectedCheckpoint,
		route: route, location: openAICheckpointLocation(body, payload, selected), outputStarted: outputStarted,
		seq: opaquestate.SeqRef(resilience.DispatchSlotFrom(ctx).Current().Seq())}
	fallback, err := s.finishCompactionRejection(ctx, c, rej, checkpoint.Get("encrypted_content").String(), plan,
		time.Duration(view.CompactionNoticeTTLSeconds)*time.Second, decision)
	if !fallback {
		openAIIrreplaceableBeforeExit(ctx, c, rej)
	}
	return fallback, err
}

func repairHTTPEncryptedItemWithProtection(body []byte, input, item gjson.Result, index int, protect bool) (httpRejectedEncryptedItem, error) {
	if protect && item.Get("type").String() == "context_compaction" && openAICheckpointItem(item) && codexCollabUniqueObject(item) {
		return repairContextCompaction(body, input, item, index)
	}
	return repairHTTPEncryptedItem(body, input, item, index)
}

// Context compaction is supported by the protective selector only. Legacy
// deployments retain the existing locator and its set of replayable items.
func repairContextCompaction(body []byte, input, item gjson.Result, index int) (httpRejectedEncryptedItem, error) {
	path := "input"
	if input.IsArray() {
		path += "." + strconv.Itoa(index)
	}
	next, err := sjson.DeleteBytes(body, path)
	return httpRejectedEncryptedItem{
		Body: next, ItemIndex: index, ItemType: "context_compaction", ItemID: item.Get("id").String(),
		Digest: openAIEncryptedContentDigest(item.Get("encrypted_content").String()), family: httpEncryptedCompaction, Changed: err == nil,
	}, err
}
