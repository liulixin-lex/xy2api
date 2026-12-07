package service

import (
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

// Session-key provenance (record field session_source). It is measured
// only: anything that needs evidence reads Trusted(), and only an explicit
// session header is evidence. Nothing here changes how a session hash is
// derived, and nothing here reads the request: the provenance is the fixed
// value the function that chose the hash returns with it, for the branch
// it took (GatewayService.GenerateSessionHashWithSource,
// explicitOpenAIRequestSessionIDWithSource). An entry that does not report
// one is exported as unknown.
//
// Handlers derive the session hash before or after the request is admitted
// (and its turn begins), so the provenance is kept on the gin context and
// recorded into the turn when it begins (RecordOpaqueSessionSource), or at
// once when the turn already exists. The first provenance of a request
// wins, except that a fallback key replaces "none".

const opaqueSessionSourceKey = "xy2api.opaque_session_source"

// NoteSessionSource notes the provenance the session hash's selector
// returned for this request.
func NoteSessionSource(c *gin.Context, src opaquestate.SessionSource) {
	noteOpaqueSessionSource(c, src)
}

func noteOpaqueSessionSource(c *gin.Context, src opaquestate.SessionSource) {
	if c == nil || src.IsZero() {
		return
	}
	if prev, ok := OpaqueSessionSourceFrom(c); ok && (prev != opaquestate.SessionNone || src != opaquestate.SessionFallback) {
		return
	}
	c.Set(opaqueSessionSourceKey, src)
	if c.Request != nil {
		RecordOpaqueSessionSource(c, opaquestate.FromContext(c.Request.Context()))
	}
}

// OpaqueSessionSourceFrom returns the provenance noted for the request.
func OpaqueSessionSourceFrom(c *gin.Context) (opaquestate.SessionSource, bool) {
	if c == nil {
		return opaquestate.SessionSource{}, false
	}
	v, ok := c.Get(opaqueSessionSourceKey)
	if !ok {
		return opaquestate.SessionSource{}, false
	}
	src, ok := v.(opaquestate.SessionSource)
	return src, ok
}

// RecordOpaqueSessionSource records the noted provenance into rec (a turn's
// recorder), keeping a provenance rec already has unless it is "none" and
// the noted one is a fallback key.
func RecordOpaqueSessionSource(c *gin.Context, rec *opaquestate.Recorder) {
	src, ok := OpaqueSessionSourceFrom(c)
	if !ok || rec == nil {
		return
	}
	if prev := rec.SessionSource(); !prev.IsZero() && (prev != opaquestate.SessionNone || src != opaquestate.SessionFallback) {
		return
	}
	rec.RecordSessionSource(src)
}

// NoteContentSessionSource notes a session key derived from the request's
// content (not named by the client): a content seed, not session evidence.
func NoteContentSessionSource(c *gin.Context) {
	noteOpaqueSessionSource(c, opaquestate.SessionContentSeed)
}
