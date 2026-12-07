package service

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// Predicate versions describe the provider-specific result supplied by the
// caller. Compatibility paths use the protocol of the upstream error.
const (
	openAIRejectionLegacyVersion      = 2
	claudeSignatureLegacyVersion      = 1
	geminiSignatureLegacyVersion      = 1
	grokRejectionLegacyVersion        = 1
	antigravitySignatureLegacyVersion = 1
)

func opaqueClassifierTurnForRequest(c *gin.Context) *resilience.OpaqueTurn {
	if c == nil || c.Request == nil {
		return nil
	}
	return resilience.OpaqueClassifierTurnFrom(c.Request.Context())
}

// A connection context may be pinned to an earlier WS turn. The state has
// the snapshot installed by the logical-turn hook.
func opaqueClassifierTurnForWS(ctx context.Context, state *resilience.RequestState) *resilience.OpaqueTurn {
	if state != nil {
		return state.OpaqueTurn().ClassifierShadow()
	}
	return resilience.OpaqueClassifierTurnFrom(ctx)
}

func observeOpaqueRejection(shadow *resilience.OpaqueTurn, account *Account, root opaquestate.DispatchRoot, carrier opaquestate.Carrier, stream opaquestate.StreamStatus,
	status, wrappedStatus int, output bool, protocol string, resp *http.Response, req *http.Request, payload []byte, version int, legacy bool, rawSSEEvent ...string) {
	if shadow == nil {
		return
	}
	defer func() {
		if recover() != nil {
			resilience.CountOpaqueClassifierPanic()
		}
	}()
	in := resilience.OpaqueStateRejectionInput{
		Platform: opaquestate.PlatformOther, DispatchRoot: root, Carrier: carrier, HTTPStatus: status,
		WrappedStatus: wrappedStatus, StreamStatus: stream, Delivery: opaquestate.DeliveryNone,
		MessagesProtocol: protocol == PreOutputProtocolAnthropic, ErrorBody: payload,
	}
	if len(rawSSEEvent) > 0 {
		in.RawSSEEvent = rawSSEEvent[0]
	}
	if account != nil {
		in.Platform = opaquestate.ParsePlatform(account.Platform)
	}
	if output {
		in.Delivery = opaquestate.DeliverySemanticOutput
	}
	if req == nil && resp != nil {
		req = resp.Request
	}
	var host, retryAfter string
	if req != nil && req.URL != nil && len(req.URL.Host) <= 512 {
		host = req.URL.Hostname()
	}
	if resp != nil {
		retryAfter = resp.Header.Get("Retry-After")
	}
	var ctx context.Context
	if req != nil {
		ctx = req.Context()
	}
	shadow.ObserveHTTPDispatchRejection(ctx, in, version, legacy, host, retryAfter)
}

func observeOpaqueHTTPRejection(shadow *resilience.OpaqueTurn, account *Account, root opaquestate.DispatchRoot, resp *http.Response, req *http.Request, payload []byte, protocol string, version int, legacy bool) {
	if shadow == nil || resp == nil {
		return
	}
	observeOpaqueRejection(shadow, account, root, opaquestate.CarrierHTTP, opaquestate.StreamStatus{}, resp.StatusCode, 0, false,
		protocol, resp, req, payload, version, legacy)
}

func observeOpenAIHTTPRejection(shadow *resilience.OpaqueTurn, account *Account, resp *http.Response, req *http.Request, payload []byte, legacy bool) {
	observeOpaqueHTTPRejection(shadow, account, opaquestate.DispatchRootRequest, resp, req, payload, PreOutputProtocolResponses, openAIRejectionLegacyVersion, legacy)
}

func observeOpenAISSETerminalRejection(shadow *resilience.OpaqueTurn, account *Account, resp *http.Response, event string, wrappedStatus int, payload []byte, output, legacy bool) {
	if shadow == nil {
		return
	}
	carrier, stream := opaquestate.CarrierSSEError, opaquestate.StreamError
	if event == "response.failed" {
		carrier, stream = opaquestate.CarrierSSEFailed, opaquestate.StreamFailed
	}
	observeOpaqueRejection(shadow, account, opaquestate.DispatchRootRequest, carrier, stream, 0, wrappedStatus, output,
		PreOutputProtocolResponses, resp, nil, payload, openAIRejectionLegacyVersion, legacy)
}

func observeOpenAIJSONRejection(shadow *resilience.OpaqueTurn, account *Account, resp *http.Response, payload []byte) {
	if shadow == nil || resp == nil {
		return
	}
	// The existing failed-JSON exit preserves the upstream error and performs
	// no opaque-state recovery.
	observeOpaqueRejection(shadow, account, opaquestate.DispatchRootRequest, opaquestate.CarrierJSONFailed, opaquestate.StreamFailed, resp.StatusCode, 0, false,
		PreOutputProtocolResponses, resp, nil, payload, openAIRejectionLegacyVersion, false)
}

func observeOpenAIWSRejection(shadow *resilience.OpaqueTurn, account *Account, frame *resilience.FrameDispatch, event string, payload []byte, output, legacy bool) {
	if shadow == nil {
		return
	}
	carrier, stream := opaquestate.CarrierWSError, opaquestate.StreamError
	if event == "response.failed" {
		carrier, stream = opaquestate.CarrierWSFailed, opaquestate.StreamFailed
	}
	defer func() {
		if recover() != nil {
			resilience.CountOpaqueClassifierPanic()
		}
	}()
	in := resilience.OpaqueStateRejectionInput{
		Platform: opaqueAccountPlatform(account), DispatchRoot: opaquestate.DispatchRootWSResponseCreate,
		Carrier: carrier, StreamStatus: stream, Delivery: opaquestate.DeliveryNone, ErrorBody: payload,
	}
	if account == nil {
		in.Platform = opaquestate.PlatformOther
	}
	if output {
		in.Delivery = opaquestate.DeliverySemanticOutput
	}
	shadow.ObserveFrameDispatchRejection(frame, in, openAIRejectionLegacyVersion, legacy)
}

func opaqueWSLegacyReason(reason string) bool {
	return reason == openAIWSFallbackReasonInvalidEncryptedContent || reason == "previous_response_not_found"
}

// The stream repair dispatcher can also return ordinary rejected-field
// repairs. Those never enter the existing opaque-state recovery path.
func opaqueLegacyStreamRepair(err error) bool {
	if signal, ok := err.(*openAIRequestRepairSignal); ok {
		return signal.kind == resilience.ReasonEncryptedContent || signal.kind == string(OpenAIStateRepairReason)
	}
	return err != nil
}
