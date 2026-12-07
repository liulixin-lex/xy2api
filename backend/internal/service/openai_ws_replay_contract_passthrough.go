package service

import (
	"context"
	"sync"

	ws "github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

// wsReplaySuccessfulPassthroughID accepts only a validated successful terminal
// event whose response ID matches the relay's observed request ID.
func wsReplaySuccessfulPassthroughID(result *OpenAIForwardResult, relayErr error) string {
	if relayErr != nil || result == nil || result.PartialFailure {
		return ""
	}
	switch result.UpstreamTerminalEvent {
	case "response.completed", "response.done":
	default:
		return ""
	}
	return wsReplayCompletedID(result.UpstreamTerminalPayload, result.RequestID)
}

// Passthrough owns native continuation only. Bind its completed IDs to the
// authenticated lane, and validate each subsequent pointer before admission.
func (s *OpenAIGatewayService) proxyWSWithLaneBinding(ctx context.Context, c *gin.Context, client *ws.Conn, account *Account, token string, first []byte, hooks *OpenAIWSIngressHooks, decision OpenAIWSProtocolDecision) error {
	if err := validateWSParentField(first); err != nil {
		return err
	}
	credential := s.UpstreamCredentialVersion(account, token)
	var guarded OpenAIWSIngressHooks
	if hooks != nil {
		guarded = *hooks
	}
	var mu sync.Mutex
	firstLane := s.replayLane(c, account, credential, first, first, "passthrough")
	if _, err := s.wsReplayParent(ctx, c, openAIWSReplayHistory{}, firstLane, gjson.GetBytes(first, "previous_response_id").Str); err != nil {
		return err
	}
	lanes := map[int]openAIWSReplayLane{1: firstLane}
	var local openAIWSReplayHistory
	before, after := guarded.BeforeRequest, guarded.AfterTurn
	guarded.BeforeRequest = func(turn int, payload []byte, model string) error {
		if err := validateWSParentField(payload); err != nil {
			return err
		}
		lane := s.replayLane(c, account, credential, payload, payload, "passthrough")
		lane.model = model
		mu.Lock()
		prior := local
		mu.Unlock()
		lane = prior.inheritLiveExecution(lane, payload)
		if _, err := s.wsReplayParent(ctx, c, prior, lane, gjson.GetBytes(payload, "previous_response_id").Str); err != nil {
			return err
		}
		mu.Lock()
		lanes[turn] = lane
		mu.Unlock()
		prepareWSQualityReplay(ctx, openAIWSReplayHistory{}, payload)
		if before != nil {
			return before(turn, payload, model)
		}
		return nil
	}
	guarded.AfterTurn = func(turn int, result *OpenAIForwardResult, err error) {
		completedID := wsReplaySuccessfulPassthroughID(result, err)
		mu.Lock()
		lane, ok := lanes[turn]
		delete(lanes, turn)
		if ok && completedID != "" {
			local = openAIWSReplayHistory{id: completedID, lane: lane}
			local.bindTurnState(result.ResponseHeaders.Get(openAIWSTurnStateHeader))
			s.saveWSReplay(local)
			if local.id != "" {
				store := s.getOpenAIWSStateStore()
				logOpenAIWSBindResponseAccountWarn(ctx, lane.group, account.ID, local.id, store.BindResponseAccount(ctx, lane.group, local.id, account.ID, s.openAIWSResponseStickyTTL()))
			}
		}
		mu.Unlock()
		if after != nil {
			after(turn, result, err)
		}
	}
	return s.proxyResponsesWebSocketV2Passthrough(ctx, c, client, account, token, first, &guarded, decision)
}
