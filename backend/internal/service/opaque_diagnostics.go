package service

import (
	"context"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
)

func opaqueDiagnosticTenant(c *gin.Context) opaquestate.TenantDigester {
	if c == nil {
		return opaquestate.TenantDigester{}
	}
	return logredact.Tenant(c.Request)
}

type accountReasonOrigin uint8

const gatewayAccountReason accountReasonOrigin = 1

// Inference account-state writers explicitly identify their locally assembled
// reasons after projecting any upstream segments. Unknown inputs fail closed.
func accountReasonForStorage(ctx context.Context, message string, origin ...accountReasonOrigin) string {
	if len(origin) == 1 && origin[0] == gatewayAccountReason {
		return message
	}
	return logredact.OpaqueText(message, opaquestate.DigesterFromContext(ctx))
}
