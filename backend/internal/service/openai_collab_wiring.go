package service

import (
	"bytes"
	"context"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

type openAICollabRequestKey struct{}

// The inbound owner survives account retries and optional child contexts.
// Mutable collaboration data is confined to the request goroutine.
type openAICollabRequest struct {
	state            *resilience.CollabRequestState
	settings         *resilience.Settings
	ingress          resilience.CollabIngressObservation
	delivery         *openAICollabDeliveryWriter
	coverage         *collabPlaintextCoverage
	attempt          *openAICollabAttempt
	gateway          *OpenAIGatewayService
	observation      *resilience.CollabObservationAccumulator
	send             *openAICollabSendObservation
	client           resilience.CollabClient
	versionState     resilience.CollabVersionState
	version          string
	scope            resilience.CollabRecordScope
	itemPaths        []string
	thread           string
	readCtx          context.Context
	readCancel       context.CancelFunc
	dispositionsRead bool
	recordsRead      bool
	lookup           resilience.CollabRecordBatchResult
	failed           bool
	rejectedAccounts map[resilience.CollabDigest]bool
	borrowAttempted  bool
}

// BeginOpenAICollabRequest inspects validated ingress before route selection.
// Ordinary requests retain their existing context and allocate no extra state.
func BeginOpenAICollabRequest(c *gin.Context, body []byte, userID, groupID int64) (class opaquestate.PlaintextClass) {
	if c == nil || c.Request == nil {
		return
	}
	ctx := c.Request.Context()
	if openAICollabRequestFrom(ctx) != nil {
		return
	}
	owner := resilience.StateFrom(ctx)
	settings := owner.CollabSettingsSnapshot()
	if owner == nil {
		settings = resilience.Current()
	}
	ingress := resilience.InspectCollabIngress(body, resilience.CollabIngressValidationPassed, settings.CollaborationPlaintext.ObserveCoverage)
	countOpenAICollabIngress(c, body, ingress)
	if settings.CollaborationPlaintext.ObserveCoverage && ingress.Observed {
		switch {
		case ingress.Declared:
			class = opaquestate.PlaintextDeclared
		case ingress.EncryptedAgent || ingress.EncryptedTool || ingress.TaskOrEncryptedCall:
			class = opaquestate.PlaintextUndeclaredEvidence
		default:
			class = opaquestate.PlaintextNoEvidence
		}
	}
	if !ingress.Declared && !ingress.EncryptedAgent && !ingress.EncryptedTool {
		// Auxiliary ciphertext can reach the ladder without collaboration
		// declarations. Keep the additional parse behind its behavior gate.
		if !settings.CollabLadderOn() || len(ParseCollabBody(body).Items) == 0 {
			return
		}
	}
	if owner == nil {
		owner = resilience.NewRequestState()
		ctx = resilience.WithRequestState(ctx, owner)
	}
	settings = owner.CollabSettingsSnapshot()
	state := &resilience.CollabRequestState{
		UserID: userID, GroupID: groupID, Original: bytes.Clone(body),
		Role: resilience.CollabRoleUnknown, Kind: resilience.CollabRequestKindNormal,
		Order: settings.CollabOrder(), Execution: resilience.CollabExecutionUnknown,
		DeliveryHooks: &resilience.CollabDeliveryHooks{},
	}
	if !owner.SetCollabState(state) {
		return
	}
	request := &openAICollabRequest{state: state, settings: settings, ingress: ingress}
	request.initObservation(c)
	c.Request = c.Request.WithContext(context.WithValue(ctx, openAICollabRequestKey{}, request))
	request.delivery = &openAICollabDeliveryWriter{ResponseWriter: c.Writer, ctx: c.Request.Context(), hooks: state.DeliveryHooks}
	c.Writer = request.delivery
	return
}

func openAICollabRequestFrom(ctx context.Context) *openAICollabRequest {
	if ctx == nil {
		return nil
	}
	request, _ := ctx.Value(openAICollabRequestKey{}).(*openAICollabRequest)
	return request
}
