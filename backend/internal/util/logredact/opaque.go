package logredact

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

// Tenant uses the trusted turn when available. A nil Gin request cannot supply
// a tenant, as can happen in standalone adapters and tests.
func Tenant(req *http.Request) opaquestate.TenantDigester {
	if req == nil {
		return opaquestate.TenantDigester{}
	}
	return opaquestate.DigesterFromContext(req.Context())
}

// OpaqueText returns the storage-safe representation of a diagnostic message.
func OpaqueText(text string, tenant opaquestate.TenantDigester) string {
	if text == "" {
		return ""
	}
	return projectedJSON(opaquestate.ProjectText(text, tenant))
}

// OpaqueErrorBody records only the allow-listed error fields.
func OpaqueErrorBody(body []byte, tenant opaquestate.TenantDigester) string {
	if len(body) == 0 {
		return ""
	}
	return projectedJSON(opaquestate.ProjectUpstreamError(body, tenant))
}

// OpaqueErrorText projects an error body held in a string.
func OpaqueErrorText(body string, tenant opaquestate.TenantDigester) string {
	if body == "" {
		return ""
	}
	return projectedJSON(opaquestate.ProjectUpstreamErrorText(body, tenant))
}

// OpaqueCode preserves a known code and describes an unknown code by digest.
func OpaqueCode(code string, tenant opaquestate.TenantDigester) string {
	projected := opaquestate.ProjectErrorCode(code, tenant)
	if projected.Length == 0 {
		return projected.Code.String()
	}
	return projectedJSON(projected)
}

// OmittedBody describes a body that has no diagnostic schema.
func OmittedBody(body []byte, tenant opaquestate.TenantDigester) string {
	return projectedJSON(opaquestate.ProjectPayload(body, tenant))
}

func projectedJSON(value any) string {
	encoded, err := json.Marshal(value)
	if err != nil {
		return `{"reason":"projection_failed"}`
	}
	// The projection's code field is a closed error enum. The credential
	// scrubber reserves that field name for OAuth codes in untyped payloads.
	return redactProjectedText(string(encoded))
}

// UpstreamRequestID retains bounded provider correlation IDs. Malformed values
// can contain arbitrary response-header content and are represented by a digest.
func UpstreamRequestID(value string, tenant opaquestate.TenantDigester) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	opaqueLooking := len(value) >= 25 && strings.HasPrefix(value, "gAAAA")
	if len(value) < 64 && !opaqueLooking && strings.IndexFunc(value, func(r rune) bool {
		alphanumeric := r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9'
		return !alphanumeric && !strings.ContainsRune("-_.:", r)
	}) < 0 {
		return value
	}
	digest := tenant.UpstreamRequestID(value)
	if digest.IsZero() {
		return "unavailable"
	}
	return digest.Digest().Hex()
}

// UpstreamResponseHeader formats provider-controlled HTTP metadata at log
// writers. Trace IDs and known protocol values remain useful for correlation.
func UpstreamResponseHeader(name, value string, tenant opaquestate.TenantDigester) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	switch strings.ToLower(name) {
	case "x-request-id":
		return UpstreamRequestID(value, tenant)
	case "cf-ray":
		if validRayID(value) {
			return value
		}
		if id := tenant.UpstreamRequestID(value); !id.IsZero() {
			return id.Digest().Hex()
		}
		return "unavailable"
	case "via":
		protocol, peer, ok := strings.Cut(value, " ")
		if ok {
			switch protocol {
			case "1.0", "1.1", "2", "3", "HTTP/1.0", "HTTP/1.1", "HTTP/2", "HTTP/3":
				return protocol + " " + OpaqueText(peer, tenant)
			}
		}
	case "server":
		switch value {
		case "cloudflare", "nginx", "envoy", "Google Frontend":
			return value
		}
	case "cf-mitigated":
		if value == "challenge" {
			return value
		}
	case "content-type":
		switch value {
		case "application/json", "application/json; charset=utf-8", "text/html", "text/html; charset=utf-8", "text/event-stream", "application/sdp":
			return value
		}
	}
	return OpaqueText(value, tenant)
}

func validRayID(value string) bool {
	if len(value) > 36 {
		return false
	}
	id, colo, suffix := strings.Cut(value, "-")
	if len(id) < 8 || len(id) > 32 || suffix && len(colo) != 3 {
		return false
	}
	for _, c := range id {
		switch {
		case c >= '0' && c <= '9', c >= 'a' && c <= 'f', c >= 'A' && c <= 'F':
		default:
			return false
		}
	}
	for _, c := range colo {
		if c < 'A' || c > 'Z' {
			return false
		}
	}
	return true
}

// ItemID produces only a tenant-scoped digest for IDs from a protocol body.
func ItemID(value string, tenant opaquestate.TenantDigester) string {
	if value == "" {
		return ""
	}
	digest := tenant.Sum(opaquestate.DomainItemID,
		opaquestate.StringPart(value[:min(len(value), opaquestate.MaxProjectedInput)]))
	if digest.IsZero() {
		return "len=" + strconv.Itoa(len(value))
	}
	return digest.Hex()
}
