package service

import (
	"context"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// stripHTTPEncryptedContentForAttempt returns the body with items earlier
// evidence marked unreadable on this account removed, and how many it
// removed.
func (s *OpenAIGatewayService) stripHTTPEncryptedContentForAttempt(c *gin.Context, account *Account, body []byte, credentialVersion string) ([]byte, int) {
	if !resilience.CollabAttemptFrom(httpEncryptedRepairContext(c)).AccountEffectsAllowed() {
		return body, 0
	}
	removed := 0
	if lineage := s.beginOpenAIM3(c, body); lineage != nil && account != nil {
		body, removed = s.stripHTTPInvalidEncryptedContentWithProtection(body, lineage.encryptedLineageGroup, lineage.session, account.ID, credentialVersion,
			openAIHTTPErrorProtocol(c) == PreOutputProtocolResponses && resilience.CompactionProtectionEnabled(httpEncryptedRepairContext(c)))
	}
	return body, removed
}

func isHTTPEncryptedContentFailure(body, payload []byte, message string, status int) bool {
	return (status == 0 || status == http.StatusBadRequest || status == http.StatusBadGateway) && isHTTPReasoningEncryptedRejection(body, payload, message)
}

// httpEncryptedRepairPlan is one same-account replay for an encrypted
// rejection; Selected is the selection the terminal error also reports.
type httpEncryptedRepairPlan struct {
	Selected       httpRejectedEncryptedItem
	Next           []byte
	Digests        []string
	KindCounts     httpEncryptedItemKindCounts
	Bulk           bool
	CheckpointOmit opaquestate.ActionCode
	GrantVersion   int64
}

type httpEncryptedItemKindCounts struct {
	reasoning  int
	compaction int
}

// planHTTPEncryptedContentRepair consumes the shared in-place budget only
// when it returns true. The first rejection repairs the uniquely located
// item; with several encrypted items and no usable location (E24) it clears
// all top-level ciphertext once, as the earlier whole-request repair did. A
// further rejection that does not point at an item already cleared shows
// more than one item failed, so the remaining ciphertext is cleared once.
func planHTTPEncryptedContentRepair(ctx context.Context, c *gin.Context, account *Account, r *openAIRequestRepair, body, payload []byte) (httpEncryptedRepairPlan, bool) {
	plan, ok := prepareHTTPEncryptedContentRepair(ctx, c, account, r, body, payload, false)
	return plan, ok && consumeHTTPEncryptedRepair(ctx, account)
}

func consumeHTTPEncryptedRepair(ctx context.Context, account *Account) bool {
	return resilience.StateFrom(ctx).Budget().ConsumeInPlaceRetry(account.ID, false, time.Now())
}

func prepareHTTPEncryptedContentRepair(ctx context.Context, c *gin.Context, account *Account, r *openAIRequestRepair, body, payload []byte, protect bool) (httpEncryptedRepairPlan, bool) {
	if !resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() {
		return httpEncryptedRepairPlan{}, false
	}
	selected, err := openAIRequestEncryptedContentRepairBodyWithProtection(c, body, payload, protect)
	plan := httpEncryptedRepairPlan{Selected: selected}
	if err != nil || selected.LocationMismatch || r == nil || account == nil || r.accountID != account.ID || r.encryptedBulkTried || ctx.Err() != nil {
		return plan, false
	}
	if protect && selected.ItemIndex >= 0 {
		items := openAIInputItems(body)
		if selected.ItemIndex < len(items) && httpCheckpointRepairProtected(items, selected.ItemIndex, latestHTTPCheckpoint(items)) {
			return plan, false
		}
	}
	if !r.encryptedTried && selected.Changed {
		plan.Next, plan.Digests = selected.Body, []string{selected.Digest}
	} else {
		if !r.encryptedTried && !selected.Unlocated {
			return plan, false
		}
		if selected.ItemIndex >= 0 && !selected.Changed {
			return plan, false
		}
		// The item types are kept only for the opaque-state record (and only
		// when the turn records one).
		next, digests, kindCounts, err := stripHTTPTopLevelEncryptedItemsWithProtection(body, opaquestate.FromContext(ctx) != nil, protect)
		if err != nil || len(digests) == 0 {
			return plan, false
		}
		plan.Next, plan.Digests, plan.KindCounts, plan.Bulk = next, digests, kindCounts, true
	}
	return plan, true
}

func (r *openAIRequestRepair) noteHTTPEncryptedRepair(ctx context.Context, plan httpEncryptedRepairPlan) {
	if r == nil {
		return
	}
	r.encryptedTried = true
	recordOpenAIEncryptedRepair(ctx, plan)
	if plan.Bulk {
		r.encryptedBulkTried = true
		// Clearing items the upstream did not name drops their context.
		resilience.RecordConversionNotices(ctx, apicompat.ConversionNotice{Field: "input[].encrypted_content", Action: "omit"})
	}
}

// Both HTTP and buffered/pre-output SSE use this same repair budget.
func (s *OpenAIGatewayService) newHTTPEncryptedContentRepairSignal(ctx context.Context, c *gin.Context, account *Account, body, payload []byte, message string, status int, sse bool) error {
	if !isHTTPEncryptedContentFailure(body, payload, message, status) {
		return nil
	}
	carrier := opaquestate.CarrierHTTP
	if sse {
		carrier = opaquestate.CarrierSSEFailed
	}
	recordOpenAIEncryptedRejection(ctx, account, payload, status, carrier, opaquestate.DeliveryNone)
	plan, ok, err := s.planCheckpointAwareHTTPRepair(ctx, c, account, openAIRequestRepairFrom(c), body, payload, openAIRouteOther)
	if err != nil {
		return err
	}
	if ok {
		return &openAIRequestRepairSignal{kind: resilience.ReasonEncryptedContent, next: plan.Next, encrypted: plan}
	}
	return s.terminateHTTPEncryptedContentWith(ctx, c, account, body, payload, message, status, false, sse, plan.Selected)
}

func (s *OpenAIGatewayService) terminateHTTPEncryptedContent(ctx context.Context, c *gin.Context, account *Account, body, payload []byte, message string, status int, outputStarted, sse bool) error {
	if !isHTTPEncryptedContentFailure(body, payload, message, status) {
		return nil
	}
	selected, _ := openAIRequestEncryptedContentRepairBodyWithProtection(c, body, payload, resilience.CompactionProtectionEnabled(ctx))
	return s.terminateHTTPEncryptedContentWith(ctx, c, account, body, payload, message, status, outputStarted, sse, selected)
}

func (s *OpenAIGatewayService) terminateHTTPEncryptedContentWith(ctx context.Context, c *gin.Context, account *Account, body, payload []byte, message string, status int, outputStarted, sse bool, selected httpRejectedEncryptedItem) error {
	path := "native_http"
	if c != nil && c.GetBool("openai_passthrough") {
		path = "passthrough_http"
	}
	if sse || outputStarted {
		path = "native_sse"
		if c != nil && c.GetBool("openai_passthrough") {
			path = "passthrough_sse"
		}
	}
	carrier, delivery := opaquestate.CarrierHTTP, opaquestate.DeliveryNone
	if sse || outputStarted {
		carrier = opaquestate.CarrierSSEFailed
	}
	if outputStarted {
		delivery = opaquestate.DeliverySemanticOutput
	}
	recordOpenAIEncryptedRejection(ctx, account, payload, status, carrier, delivery)
	if outputStarted {
		if err := s.compactionNoticeAfterOutput(ctx, c, account, body, payload, selected); err != nil {
			return err
		}
	}
	openAICheckpointAtTerminal(ctx, c, account, body, payload, selected, outputStarted, openAIRouteOther)
	captureOpenAIStateRejection(c, account, payload, message, path, outputStarted, body, status)
	rejection := newOpenAIEncryptedContentRejection(ctx, c, account, body, payload, selected)
	writeOpenAIEncryptedContentRejection(c, openAIHTTPErrorProtocol(c), rejection)
	return &OpenAIRequestRejectionError{rejection}
}

func openAIHTTPRepairBody(c *gin.Context) []byte {
	if r := openAIRequestRepairFrom(c); r != nil {
		return r.body
	}
	if c != nil {
		body, _ := c.Get(openAIStateRejectionBodyKey)
		if body, ok := body.([]byte); ok {
			return body
		}
	}
	return nil
}

func httpEncryptedRepairContext(c *gin.Context) context.Context {
	if c != nil && c.Request != nil {
		return c.Request.Context()
	}
	return context.Background()
}

// Flush already accepted semantic bytes before writing a single failure. The
// failing upstream frame itself has not entered the downstream buffer yet.
func (s *OpenAIGatewayService) finishHTTPEncryptedContentAfterOutput(ctx context.Context, c *gin.Context, account *Account, payload []byte, message string, status int, flush func() error) error {
	body := openAIHTTPRepairBody(c)
	if !isHTTPEncryptedContentFailure(body, payload, message, status) {
		return nil
	}
	if flush != nil {
		if err := flush(); err != nil {
			return err
		}
	}
	return s.terminateHTTPEncryptedContent(ctx, c, account, body, payload, message, status, true, true)
}

func (s *OpenAIGatewayService) handleHTTPEncryptedContentFrame(ctx context.Context, c *gin.Context, account *Account, payload []byte, status int, outputStarted bool, flush func() error, upstreamRequestID string) error {
	message := extractOpenAISSEErrorMessage(payload)
	if outputStarted {
		rejection := s.finishHTTPEncryptedContentAfterOutput(ctx, c, account, payload, message, status, flush)
		if rejection != nil && isHTTPEncryptedContentFailure(openAIHTTPRepairBody(c), payload, message, status) {
			s.recordOpenAIStreamUpstreamError(c, account, c != nil && c.GetBool("openai_passthrough"), upstreamRequestID, "stream_failed", payload, message, status)
		}
		return rejection
	}
	return s.newHTTPEncryptedContentRepairSignal(ctx, c, account, openAIHTTPRepairBody(c), payload, message, status, true)
}
