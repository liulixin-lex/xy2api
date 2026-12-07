package service

import (
	"encoding/json"
	"strconv"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
)

// An attempt retains the projected body and the original, bounded diagnostic
// sample used by the existing request-local classification.
const opsRawDetailLimit = 2048

type opsBodyDiagnostic struct {
	projected string
	sample    string
}

func projectOpsBodyAtSource(raw string, tenant opaquestate.TenantDigester) opsBodyDiagnostic {
	return opsBodyDiagnostic{projected: logredact.OpaqueErrorText(raw, tenant), sample: boundedOpsRawDetail(raw)}
}

func projectOpsBytesAtSource(raw []byte, tenant opaquestate.TenantDigester) opsBodyDiagnostic {
	end := min(len(raw), opsRawDetailLimit)
	return opsBodyDiagnostic{projected: logredact.OpaqueErrorBody(raw, tenant), sample: string(raw[:end])}
}

func boundedOpsRawDetail(raw string) string {
	if len(raw) <= opsRawDetailLimit {
		return raw
	}
	return strings.Clone(raw[:opsRawDetailLimit])
}

type opsErrorProjection struct {
	tenant opaquestate.TenantDigester
	body   map[string]string
	text   map[string]string
}

func newOpsErrorProjection(entry *OpsInsertErrorLogInput) *opsErrorProjection {
	var tenant opaquestate.TenantDigester
	if entry.APIKeyID != nil {
		tenant = opaquestate.ForTenant(*entry.APIKeyID)
	}
	return &opsErrorProjection{tenant: tenant, body: make(map[string]string), text: make(map[string]string)}
}

func (p *opsErrorProjection) projectBody(raw string) string {
	if raw == "" {
		return ""
	}
	if projected, ok := p.body[raw]; ok {
		return projected
	}
	projected := logredact.OpaqueErrorText(raw, p.tenant)
	p.body[raw] = projected
	return projected
}

func (p *opsErrorProjection) projectText(raw string) string {
	if raw == "" {
		return ""
	}
	if projected, ok := p.text[raw]; ok {
		return projected
	}
	projected := logredact.OpaqueText(raw, p.tenant)
	p.text[raw] = projected
	return projected
}

// A trusted terminal sentence does not confer provenance on other fields
// of its response (a streaming envelope can also contain a peer's response ID).
func (p *opsErrorProjection) gatewayBody(raw, message string) string {
	if raw == "" {
		return ""
	}
	var envelope map[string]any
	if len(raw) <= 8192 && json.Unmarshal([]byte(raw), &envelope) == nil && gatewayEnvelopeFields(envelope, message, true) {
		// Re-encode the decoded object so duplicate JSON keys cannot smuggle
		// unexamined text into the stored copy.
		buf, _ := json.Marshal(envelope)
		safe, _ := sanitizeErrorBodyForStorage(string(buf), OpsErrorLogQueueBodyMaxBytes)
		return safe
	}
	// Preserve the gateway wording for searches even when the envelope also
	// carries untrusted fields. Store only the projection of those fields.
	projected := p.projectBody(raw)
	buf, _ := json.Marshal(struct {
		Message    string          `json:"gateway_message"`
		Diagnostic json.RawMessage `json:"diagnostic"`
	}{message, json.RawMessage(projected)})
	return string(buf)
}

func gatewayEnvelopeFields(fields map[string]any, message string, outer bool) bool {
	if len(fields) == 0 {
		return false
	}
	for k, v := range fields {
		text, _ := v.(string)
		switch k {
		case "error":
			nested, ok := v.(map[string]any)
			if !outer || !ok || !gatewayEnvelopeFields(nested, message, false) {
				return false
			}
		case "message":
			if text != message {
				return false
			}
		case "type":
			if t := opaquestate.ParseErrorType(text); t.IsZero() || t == opaquestate.TypeOther || t.String() != text {
				return false
			}
		case "status":
			if t := opaquestate.ParseRPCStatus(text); t.IsZero() || t == opaquestate.RPCOther || t.String() != text {
				return false
			}
		case "code":
			if number, ok := v.(float64); ok && number >= 100 && number <= 599 && number == float64(int(number)) {
				continue
			}
			if !knownGatewayDiagnosticCode(text) {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func knownGatewayDiagnosticCode(code string) bool {
	if c, ok := opaquestate.ParseErrorCode(code); ok && c.String() == code {
		return true
	}
	if isGeminiContentFilterFinishReason(code) {
		return true
	}
	switch code {
	case OpenAIUpstreamHTTP2StreamErrorCode, OpenAIUpstreamStreamReadErrorCode, OpenAIUpstreamStreamTruncatedCode, OpenAIUpstreamProtocolErrorCode,
		"permission_denied", "gateway_queue_full", "gateway_concurrency_limit", "server_is_overloaded", "upstream_ws_failover_exhausted", "service_unavailable":
		return true
	}
	return false
}

func (p *opsErrorProjection) terminal(entry *OpsInsertErrorLogInput) {
	if entry.errorDiagnosticsProjected {
		return
	}
	before := opsMonitorCategories(entry)
	rawMessage := entry.ErrorMessage
	if entry.RecoveredUpstreamError && entry.UpstreamErrorMessage != nil {
		if text := strings.TrimSpace(*entry.UpstreamErrorMessage); text != "" {
			entry.ErrorMessage += ": " + text
		}
		before = opsMonitorCategories(entry)
		entry.ErrorMessage = rawMessage
	}
	if !entry.GatewayErrorMessage {
		entry.ErrorMessage = entry.ErrorMessagePrefix + p.projectText(rawMessage)
	}
	if entry.GatewayErrorBody {
		entry.ErrorBody, _ = sanitizeErrorBodyForStorage(entry.ErrorBody, OpsErrorLogQueueBodyMaxBytes)
	} else if entry.GatewayErrorMessage {
		entry.ErrorBody = p.gatewayBody(entry.ErrorBody, rawMessage)
	} else {
		projected := entry.ErrorBodyDiagnostic
		if projected == "" {
			projected = p.projectBody(entry.ErrorBody)
		}
		entry.ErrorBody = projected
	}
	entry.ErrorBodyDiagnostic = ""
	if entry.UpstreamErrorMessage != nil {
		message := strings.TrimSpace(*entry.UpstreamErrorMessage)
		if !entry.GatewayUpstreamMessage {
			message = p.projectText(message)
		}
		entry.UpstreamErrorMessage = nilIfEmpty(message)
	}
	if entry.UpstreamErrorDetail != nil {
		detail := entry.upstreamDetailDiagnostic.projected
		if detail == "" {
			detail = p.projectBody(strings.TrimSpace(*entry.UpstreamErrorDetail))
		}
		entry.UpstreamErrorDetail = nilIfEmpty(detail)
		entry.upstreamDetailDiagnostic = opsBodyDiagnostic{}
	}
	if entry.RecoveredUpstreamError && entry.UpstreamErrorMessage != nil {
		entry.ErrorMessage += ": " + *entry.UpstreamErrorMessage
	}
	if before != opsMonitorCategories(entry) {
		entry.ErrorBody = before.addToBody(entry.ErrorBody)
	}
	entry.errorDiagnosticsProjected = true
}

func nilIfEmpty(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func opsText(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

// Aggregation used all four text columns. The detail view classified the first
// available column, limited to 600 characters. Preserve each existing result
// before removing the text that could have selected its category.
type opsErrorCategories struct {
	aggregate string
	detail    string
}

func opsMonitorCategories(entry *OpsInsertErrorLogInput) opsErrorCategories {
	input := ChannelMonitorV2ErrorInput{
		ErrorType: entry.ErrorType, ErrorSource: entry.ErrorSource, ErrorOwner: entry.ErrorOwner,
		StatusCode: entry.StatusCode,
	}
	if entry.UpstreamStatusCode != nil {
		input.UpstreamStatusCode = *entry.UpstreamStatusCode
	}
	message, detail := opsText(entry.UpstreamErrorMessage), opsText(entry.UpstreamErrorDetail)
	var columns []string
	for _, column := range []string{entry.ErrorMessage, message, detail, entry.ErrorBody} {
		if stored := strings.TrimSpace(column); stored != "" {
			columns = append(columns, stored)
		}
	}
	input.Message = strings.Join(columns, " ")
	aggregate := classifyChannelMonitorV2Error(input, channelMonitorV2SQLContainsAny)
	input.Message = truncateOpsMonitorMessage(firstNonEmpty(message, entry.ErrorMessage, detail, entry.ErrorBody, entry.ErrorType))
	return opsErrorCategories{aggregate: aggregate, detail: ClassifyChannelMonitorV2Error(input)}
}

func truncateOpsMonitorMessage(text string) string {
	const limit = 600
	var n int
	for i := range text {
		if n == limit {
			return text[:i]
		}
		n++
	}
	return text
}

func (c opsErrorCategories) addToBody(body string) string {
	// Keep the projection's existing shape. Prefix both categories so readers
	// can also distinguish these rows from legacy, arbitrarily formatted bodies.
	prefix := `{"monitor_category":` + strconv.Quote(c.aggregate) + `,"monitor_detail_category":` + strconv.Quote(c.detail)
	if len(body) > 2 && strings.HasPrefix(body, "{") && json.Valid([]byte(body)) {
		return prefix + "," + body[1:]
	}
	if body != "" {
		quote, _ := json.Marshal(body)
		return prefix + `,"gateway_detail":` + string(quote) + "}"
	}
	return prefix + "}"
}
