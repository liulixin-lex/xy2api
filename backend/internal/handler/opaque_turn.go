package handler

import (
	"context"
	"sync"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
)

// beginOpaqueRequestTurn gives an admitted gateway request its logical turn
// (the opaque-state record's owner). It runs after authentication, so the
// tenant digester is the authenticated API key's, and after the gateway
// request record exists, so the turn is bound to the record whose claim
// exports it.
//
// An HTTP request begins its turn here and pins it to c.Request; a handler
// that took a local context before this call must take it again from
// c.Request. A WebSocket connection began its first turn before admission
// (beginOpaqueWSFirstTurn): the record is bound to it and nothing is pinned
// to the connection's request, whose context outlives the turn.
// Embeddings carry no opaque state and get no turn.
func beginOpaqueRequestTurn(c *gin.Context, apiKey *service.APIKey, scope resilience.GatewayRequestScope) {
	if c == nil || c.Request == nil || apiKey == nil || scope == resilience.GatewayRequestScopeEmbedding {
		return
	}
	ctx := c.Request.Context()
	st := resilience.StateFrom(ctx)
	if st == nil {
		return
	}
	if t := st.OpaqueTurn(); t != nil {
		st.BindOpaqueTurn(t)
		service.RecordOpaqueSessionSource(c, t.OpaqueRecorder())
		if resilience.OpaqueTurnFrom(ctx) == nil && service.GetOpenAIClientTransport(c) != service.OpenAIClientTransportWS {
			c.Request = c.Request.WithContext(resilience.WithOpaqueTurn(ctx, t))
		}
		return
	}
	if turn := st.StartOpaqueTurn(apiKey.ID, service.OpaqueIngressFrom(c)); turn != nil {
		service.RecordOpaqueSessionSource(c, turn.OpaqueRecorder())
		c.Request = c.Request.WithContext(resilience.WithOpaqueTurn(ctx, turn))
	}
}

// opaqueIngressPlatform is the authenticated group's platform: it selects
// the census categories (xAI reasoning) and labels the denominator.
func opaqueIngressPlatform(apiKey *service.APIKey) opaquestate.Platform {
	if apiKey == nil || apiKey.Group == nil {
		return opaquestate.Platform{}
	}
	return opaquestate.ParsePlatform(apiKey.Group.Platform)
}

// openAIWSOpaqueTurns tracks the logical turns of one Responses WebSocket
// connection: each admitted turn begins its own turn (and record); the map
// lets the work of turn N (its billing handoff) carry turn N even after turn
// N+1 began. The connection's own context never carries a turn.
type openAIWSOpaqueTurns struct {
	c        *gin.Context
	apiKey   *service.APIKey
	platform opaquestate.Platform

	mu      sync.Mutex
	turns   map[int]*resilience.OpaqueTurn
	pending map[int]resilience.OpaqueIngress
}

func newOpenAIWSOpaqueTurns(c *gin.Context, apiKey *service.APIKey) *openAIWSOpaqueTurns {
	return &openAIWSOpaqueTurns{c: c, apiKey: apiKey, platform: opaqueIngressPlatform(apiKey),
		turns: map[int]*resilience.OpaqueTurn{}, pending: map[int]resilience.OpaqueIngress{}}
}

func (w *openAIWSOpaqueTurns) state() *resilience.RequestState {
	if w == nil || w.c == nil || w.c.Request == nil {
		return nil
	}
	return resilience.StateFrom(w.c.Request.Context())
}

// beginFirst begins the connection's first turn with the client's first
// frame as its census. A connection without request state gets its turn at
// admission instead (beginOpaqueRequestTurn).
func (w *openAIWSOpaqueTurns) beginFirst(frame []byte) {
	st := w.state()
	if st == nil || w.apiKey == nil {
		return
	}
	turn := st.StartOpaqueTurnBeforeAdmission(w.apiKey.ID, w.ingress(frame))
	w.mu.Lock()
	w.turns[1] = turn
	w.mu.Unlock()
}

// noteRequest keeps the census of a later turn's client frame until the
// turn begins.
func (w *openAIWSOpaqueTurns) noteRequest(turn int, payload []byte) {
	if w == nil || turn <= 1 {
		return
	}
	in := w.ingress(payload)
	w.mu.Lock()
	w.pending[turn] = in
	w.mu.Unlock()
}

// ingress counts a client's response.create frame (the request inside it)
// within one ingress budget; nothing is read when observation is off.
func (w *openAIWSOpaqueTurns) ingress(frame []byte) resilience.OpaqueIngress {
	if !resilience.OpaqueObservationEnabled() {
		return resilience.OpaqueIngress{Platform: w.platform}
	}
	return resilience.TakeOpaqueIngress(frame, w.platform, opaquestate.DispatchRootWSResponseCreate)
}

// beginNext begins a later turn when its gateway request turn begins. The
// turn keeps the connection's account and session.
func (w *openAIWSOpaqueTurns) beginNext(turn int) {
	st := w.state()
	if st == nil || w.apiKey == nil || turn <= 1 {
		return
	}
	w.mu.Lock()
	in, ok := w.pending[turn]
	delete(w.pending, turn)
	w.mu.Unlock()
	if !ok {
		in = resilience.OpaqueIngress{Platform: w.platform}
	}
	t := st.StartOpaqueConnectionTurn(w.apiKey.ID, in)
	service.RecordOpaqueSessionSource(w.c, t.OpaqueRecorder())
	w.mu.Lock()
	w.turns[turn] = t
	for n := range w.turns {
		if n < turn-1 {
			delete(w.turns, n) // the handoffs of older turns are done
		}
	}
	w.mu.Unlock()
}

// context pins turn's opaque turn to ctx for that turn's work (or masks
// the binding when the turn has none).
func (w *openAIWSOpaqueTurns) context(ctx context.Context, turn int) context.Context {
	if w == nil {
		return ctx
	}
	w.mu.Lock()
	t := w.turns[turn]
	w.mu.Unlock()
	return resilience.WithOpaqueTurn(ctx, t)
}
