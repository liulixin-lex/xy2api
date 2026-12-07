package admin

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/operatoraccess"
	"github.com/liulixin-lex/xy2api/internal/pkg/response"
	"github.com/liulixin-lex/xy2api/internal/service"
)

func (h *AccountHandler) SetUpstreamFingerprintService(s *service.UpstreamFingerprintService) {
	h.upstreamFingerprint = s
}

func (h *AccountHandler) GetUpstreamFingerprints(c *gin.Context) {
	if h.upstreamFingerprint == nil {
		response.Error(c, http.StatusServiceUnavailable, "Upstream fingerprint inventory unavailable")
		return
	}
	rows, err := h.upstreamFingerprint.List(c.Request.Context())
	if err != nil {
		response.Error(c, http.StatusServiceUnavailable, "Upstream fingerprint inventory unavailable")
		return
	}
	if scope := operatoraccess.ScopeFrom(c.Request.Context()); scope != nil && !scope.Has(operatoraccess.FlagAccountsUpstreamAddress) {
		for i := range rows {
			rows[i] = rows[i].WithoutUpstreamAddress()
		}
	}
	response.Success(c, gin.H{"enabled": h.upstreamFingerprint.Enabled(), "hosts": rows})
}

func (h *AccountHandler) RefreshUpstreamFingerprints(c *gin.Context) {
	if !h.upstreamFingerprint.Trigger() {
		response.Error(c, http.StatusServiceUnavailable, "Upstream fingerprint probe is disabled")
		return
	}
	response.Accepted(c, gin.H{"queued": true})
}
