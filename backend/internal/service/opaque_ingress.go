package service

import (
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// opaqueIngressKey holds what HTTP ingress learned from the inbound body for
// the opaque-state record (census, platform, body fingerprint; never the
// body) until the request is admitted and its turn begins.
const opaqueIngressKey = "xy2api.opaque_ingress"

// SetOpaqueIngress keeps the ingress facts for the request's turn.
func SetOpaqueIngress(c *gin.Context, in resilience.OpaqueIngress) {
	if c != nil {
		c.Set(opaqueIngressKey, in)
	}
}

// OpaqueIngressFrom returns the ingress facts (Taken=false when ingress took
// no census: a path without a JSON inference body).
func OpaqueIngressFrom(c *gin.Context) resilience.OpaqueIngress {
	if c == nil {
		return resilience.OpaqueIngress{}
	}
	if v, ok := c.Get(opaqueIngressKey); ok {
		if in, ok := v.(resilience.OpaqueIngress); ok {
			return in
		}
	}
	return resilience.OpaqueIngress{}
}
