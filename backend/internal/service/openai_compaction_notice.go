package service

import (
	"context"
	"crypto/sha256"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

const (
	compactionNoticeTimeout  = 50 * time.Millisecond
	compactionNoticeInformed = "informed"
	compactionNoticeStream   = "notified_stream"

	compactionNoticeMessage = "压缩后的上下文当前无法被上游读取，本轮已停止，网关没有删除任何内容。直接重新发送会以缩减后的上下文继续：之前的助手工作和工具结果会缺失，你的消息仍在；压缩后已执行的工具请先核对结果。也可以新开线程，或回到压缩前的节点。" +
		" The compacted context cannot be read by the upstream right now; this turn stopped and nothing was removed. Sending again continues with a reduced context: earlier assistant work and tool results will be missing, your messages remain; check results of tools run after compaction. You can also start a new thread or return to the point before compaction."
	compactionRefusedMessage = "压缩后的上下文当前无法被上游读取，本轮已停止，网关没有删除任何内容。请新开线程，或回到压缩前的节点；压缩后已执行的工具请先核对结果。" +
		" The compacted context cannot be read by the upstream right now; this turn stopped and nothing was removed. Start a new thread or return to the point before compaction; check results of tools run after compaction."
)

// The gateway cache implements these separately from sticky session storage.
type compactionNoticeStore interface {
	GetCompactionNotice(context.Context, string) (string, error)
	RecordCompactionNotice(context.Context, string, string, time.Duration, time.Time) error
	RefreshCompactionNotice(context.Context, string, time.Duration) (bool, error)
}

// Lossy grant uses are shared across requests and instances.
type lossyGrantStore interface {
	TakeLossyGrantUse(context.Context, resilience.LossyGrant) (bool, error)
}

func compactionNoticeKey(ctx context.Context, c *gin.Context, ciphertext string) string {
	tenant := opaquestate.DigesterFromContext(ctx)
	if !tenant.Usable() && resilience.OpaqueTurnFrom(ctx) == nil {
		tenant = opaquestate.ForTenant(getAPIKeyIDFromContext(c))
	}
	if !tenant.Usable() {
		return ""
	}
	// Use the ingress body. Some builders add a prompt_cache_key for the
	// upstream, which provides no evidence of a client session.
	original, _ := c.Get(openAIStateRejectionBodyKey)
	body, _ := original.([]byte)
	session := explicitOpenAISessionID(c, body)
	checkpoint := sha256.Sum256([]byte(ciphertext))
	digest := tenant.SumHex(opaquestate.DomainCompactionNotice, opaquestate.StringPart(session), opaquestate.BytesPart(checkpoint[:]))
	return "xy:enc:cmpnotice:" + digest[:32]
}

func compactionAction(rec *opaquestate.Recorder, rej openAIIrreplaceableRejection, code opaquestate.ActionCode) {
	rec.RecordAction(opaquestate.Action{
		TriggerSeq: rej.seq, Code: code, Scope: opaquestate.ScopeItem, Count: 1,
		Family: opaquestate.FamilyCompaction, Protected: opaquestate.ProtectedCheckpoint,
	})
}

// A non-nil plan contains the locator's single-checkpoint edit. Charge its
// same-account retry budget only after the grant or notice state permits it.
// A notice-state failure in inform_then_omit requests legacy repair.
func (s *OpenAIGatewayService) finishCompactionRejection(ctx context.Context, c *gin.Context, rej openAIIrreplaceableRejection, ciphertext string, plan *httpEncryptedRepairPlan, ttl time.Duration, decision resilience.CompactionDecision) (fallback bool, err error) {
	if c == nil || c.Writer == nil || !resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() {
		return false, nil
	}
	rec := opaquestate.FromContext(ctx)
	if decision.Mode == resilience.CompactionFail {
		return false, writeCompactionRejection(c, rej, rec, compactionRefusedMessage, opaquestate.ActionCompactionRefused, opaquestate.ActionReason{})
	}
	st := resilience.StateFrom(ctx)
	budget := st.Budget()
	remaining := budget.AdmissionRemaining(time.Now(), false)
	admissible := plan != nil && !rej.outputStarted && !openAIStreamClientOutputStarted(c, false) &&
		ctx.Err() == nil && st.LocalDispatchBudgetAvailable() && !openAIRequestMayRunToolsUpstream(rej.body) &&
		(remaining == 0 || remaining >= 2*time.Second) && (budget == nil || budget.Attempts()+1 < budget.MaxAttempts())
	if decision.Mode == resilience.CompactionOmit {
		grants, _ := s.cache.(lossyGrantStore)
		if admissible && grants != nil {
			storeCtx, cancel := context.WithTimeout(ctx, compactionNoticeTimeout)
			taken, err := grants.TakeLossyGrantUse(storeCtx, decision.Grant)
			cancel()
			if err == nil && taken && consumeHTTPEncryptedRepair(ctx, rej.account) {
				plan.CheckpointOmit = opaquestate.ActionCompactionOmit
				plan.GrantVersion = decision.Grant.Version
				return false, nil
			}
		}
	}

	store, _ := s.cache.(compactionNoticeStore)
	key := compactionNoticeKey(ctx, c, ciphertext)
	reason := opaquestate.ReasonFirst
	if store == nil || key == "" {
		reason = opaquestate.ReasonStateUnreadable
	} else {
		storeCtx, cancel := context.WithTimeout(ctx, compactionNoticeTimeout)
		state, err := store.GetCompactionNotice(storeCtx, key)
		cancel()
		switch {
		case err != nil:
			reason = opaquestate.ReasonStateUnreadable
		case state == compactionNoticeStream:
			reason = opaquestate.ReasonStreamPending
		case state == compactionNoticeInformed && !admissible:
			reason = opaquestate.ReasonOmitNotAdmissible
		case state == compactionNoticeInformed:
			storeCtx, cancel := context.WithTimeout(ctx, compactionNoticeTimeout)
			refreshed, err := store.RefreshCompactionNotice(storeCtx, key, ttl)
			cancel()
			if err != nil || (!refreshed && decision.Configured == resilience.CompactionInformThenOmit) {
				reason = opaquestate.ReasonStateUnreadable
			} else if refreshed {
				if consumeHTTPEncryptedRepair(ctx, rej.account) {
					plan.CheckpointOmit = opaquestate.ActionCompactionOmitInformed
					return false, nil
				}
				reason = opaquestate.ReasonOmitNotAdmissible
			}
		}
	}
	// Preserve the informed TTL when the request cannot retry. A failed read
	// gives no evidence of what a new write would replace.
	if reason != opaquestate.ReasonOmitNotAdmissible && reason != opaquestate.ReasonStateUnreadable {
		if err := recordCompactionNoticeBeforeDelivery(ctx, c, store, key, ttl); err != nil {
			reason = opaquestate.ReasonStateUnreadable
		}
	}
	if reason == opaquestate.ReasonStateUnreadable {
		compactionAction(rec, rej, opaquestate.ActionCompactionNoticeStateError)
		if decision.Configured == resilience.CompactionInformThenOmit {
			return true, nil
		}
	}
	return false, writeCompactionRejection(c, rej, rec, compactionNoticeMessage, opaquestate.ActionCompactionNotice, reason)
}

func recordCompactionNoticeBeforeDelivery(ctx context.Context, c *gin.Context, store compactionNoticeStore, key string, ttl time.Duration) error {
	writer := c.Writer
	heartbeat := keepaliveFrom(c)
	if heartbeat != nil {
		// Freeze the carrier during the bounded write. On failure let the
		// heartbeat continue through the normal repair/replay path.
		heartbeat.mu.Lock()
		defer heartbeat.mu.Unlock()
		writer = heartbeat.writer
	}
	state := compactionNoticeInformed
	if writer.Written() && strings.Contains(strings.ToLower(writer.Header().Get("Content-Type")), "text/event-stream") {
		state = compactionNoticeStream
	}
	storeCtx, cancel := context.WithTimeout(ctx, compactionNoticeTimeout)
	defer cancel()
	if err := store.RecordCompactionNotice(storeCtx, key, state, ttl, time.Now()); err != nil {
		return err
	}
	if heartbeat != nil {
		heartbeat.closed = true
		heartbeat.markStoppedLocked()
	}
	return nil
}

func writeCompactionRejection(c *gin.Context, rej openAIIrreplaceableRejection, rec *opaquestate.Recorder, message string, code opaquestate.ActionCode, reason opaquestate.ActionReason) error {
	if id := c.Writer.Header().Get("X-Request-ID"); id != "" && len(message)+len(id)+len(" Request ID: ") <= 1024 {
		message += " Request ID: " + id
	}
	StopOpenAICompactSSEKeepaliveCommitted(c)
	suppressHTTPStateRejectionRetry(c)
	protocol := openAIHTTPErrorProtocol(c)
	claimed, _, stream := writeTargetProtocolError(c, protocol, http.StatusBadRequest,
		"invalid_request_error", "encrypted_content_rejected", "", message, true)
	rejection := &OpenAIRequestRejectionError{&openAIEncryptedContentRejectionError{
		upstreamError: upstreamErrorWithProjection("", message, "upstream rejected a compaction checkpoint"),
	}}
	if !claimed {
		return rejection
	}
	if code == opaquestate.ActionCompactionRefused {
		compactionAction(rec, rej, code)
		return rejection
	}
	carrier := opaquestate.NoticeHTTP
	if stream {
		carrier = opaquestate.NoticeStream
	}
	rec.RecordAction(opaquestate.Action{
		TriggerSeq: rej.seq, Code: code, Scope: opaquestate.ScopeItem, Count: 1,
		Family: opaquestate.FamilyCompaction, Protected: opaquestate.ProtectedCheckpoint,
		Carrier: carrier, Reason: reason,
	})
	return rejection
}
