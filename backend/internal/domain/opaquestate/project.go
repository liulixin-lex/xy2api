package opaquestate

import (
	"bytes"
	"encoding/json"
	"strconv"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/pkg/jsonutil"
)

// MaxProjectedInput is the prefix of an error body or text a projection
// reads; longer input is reported as oversize with its full length.
const MaxProjectedInput = 64 << 10

// maxUnwrapDepth bounds nested and string-wrapped error objects.
const maxUnwrapDepth = 8

// ErrorCode is a structured upstream error code from the code table. Codes
// outside the table are CodeOther; their text is never stored.
type ErrorCode struct {
	_ tag[ErrorCode]
	enum
}

var (
	// Opaque-state codes.
	CodeInvalidEncryptedContent          = ErrorCode{enum: enum{"invalid_encrypted_content"}}
	CodeEncryptedContextInvalid          = ErrorCode{enum: enum{"encrypted_context_invalid"}}
	CodeEncryptedContentRejected         = ErrorCode{enum: enum{"encrypted_content_rejected"}}
	CodeEncryptedContentDecryptionFailed = ErrorCode{enum: enum{"encrypted_content_decryption_failed"}}
	CodeThinkingSignatureInvalid         = ErrorCode{enum: enum{"thinking_signature_invalid"}}
	CodeInvalidCompaction                = ErrorCode{enum: enum{"invalid_compaction"}}
	CodeCompactionDecodeError            = ErrorCode{enum: enum{"compaction_decode_error"}}
	CodePreviousResponseNotFound         = ErrorCode{enum: enum{"previous_response_not_found"}}
	CodeResponseItemNotFound             = ErrorCode{enum: enum{"response_item_not_found"}}
	CodeItemNotFound                     = ErrorCode{enum: enum{"item_not_found"}}
	CodeResponseItemResourceMismatch     = ErrorCode{enum: enum{"response_item_resource_mismatch"}}
	CodeRelayOwnerRateLimited            = ErrorCode{enum: enum{"encrypted_agent_recovery_owner_rate_limited"}}
	CodeRelayOwnerOverloaded             = ErrorCode{enum: enum{"encrypted_agent_recovery_owner_overloaded"}}
	CodeRelayOwnerOther                  = ErrorCode{enum: enum{"encrypted_agent_recovery_other"}} // any other encrypted_agent_recovery_ suffix
	// Common unrelated codes, kept for diagnosis.
	CodeContextLengthExceeded  = ErrorCode{enum: enum{"context_length_exceeded"}}
	CodeInsufficientQuota      = ErrorCode{enum: enum{"insufficient_quota"}}
	CodeRateLimitExceeded      = ErrorCode{enum: enum{"rate_limit_exceeded"}}
	CodeInvalidAPIKey          = ErrorCode{enum: enum{"invalid_api_key"}}
	CodeModelNotFound          = ErrorCode{enum: enum{"model_not_found"}}
	CodeContentPolicyViolation = ErrorCode{enum: enum{"content_policy_violation"}}
	CodeServerError            = ErrorCode{enum: enum{"server_error"}}
	CodeUnsupportedParameter   = ErrorCode{enum: enum{"unsupported_parameter"}}
	CodeUnknownParameter       = ErrorCode{enum: enum{"unknown_parameter"}}
	CodeInvalidValue           = ErrorCode{enum: enum{"invalid_value"}}
	CodeOther                  = ErrorCode{enum: enum{"other"}}
	CodeInvalidToolArguments   = ErrorCode{enum: enum{"invalid_tool_arguments"}}
	CodePermissionDenied       = ErrorCode{enum: enum{"permission_denied"}}
	CodeServiceUnavailable     = ErrorCode{enum: enum{"service_unavailable"}}
	CodeUpstreamCapacityShed   = ErrorCode{enum: enum{"upstream_capacity_shed"}}
	CodeCyberPolicy            = ErrorCode{enum: enum{"cyber_policy"}}
	CodeIPBlocked              = ErrorCode{enum: enum{"ip_blocked"}}
)

// Evidence recognizes the classifier vocabulary. Persistence also recognizes
// diagnostic codes and types used by the gateway.
var classifierErrorCodes = newRegistry(CodeInvalidEncryptedContent, CodeEncryptedContextInvalid,
	CodeEncryptedContentRejected, CodeEncryptedContentDecryptionFailed, CodeThinkingSignatureInvalid,
	CodeInvalidCompaction, CodeCompactionDecodeError, CodePreviousResponseNotFound,
	CodeResponseItemNotFound, CodeItemNotFound, CodeResponseItemResourceMismatch,
	CodeRelayOwnerRateLimited, CodeRelayOwnerOverloaded, CodeRelayOwnerOther,
	CodeContextLengthExceeded, CodeInsufficientQuota, CodeRateLimitExceeded, CodeInvalidAPIKey,
	CodeModelNotFound, CodeContentPolicyViolation, CodeServerError, CodeUnsupportedParameter,
	CodeUnknownParameter, CodeInvalidValue, CodeOther)

var errorCodes = newRegistry(append(classifierErrorCodes.list(),
	CodeInvalidToolArguments, CodePermissionDenied, CodeServiceUnavailable, CodeUpstreamCapacityShed, CodeCyberPolicy, CodeIPBlocked)...)

func ErrorCodes() []ErrorCode { return errorCodes.list() }

const relayRecoveryPrefix = "encrypted_agent_recovery_"

// ParseErrorCode compares raw after lower-casing and whitespace
// normalization. It returns the zero value for an empty code, a table entry
// with known=true, or CodeOther with known=false.
func ParseErrorCode(raw string) (code ErrorCode, known bool) {
	return parseErrorCode(raw, errorCodes)
}

func parseErrorCode(raw string, codes registry[ErrorCode]) (ErrorCode, bool) {
	norm := strings.ToLower(strings.Join(strings.Fields(raw), " "))
	if norm == "" {
		return ErrorCode{}, false
	}
	if c, ok := codes.parse(norm); ok && c != CodeOther && c != CodeRelayOwnerOther {
		return c, true
	}
	if strings.HasPrefix(norm, relayRecoveryPrefix) && len(norm) > len(relayRecoveryPrefix) {
		return CodeRelayOwnerOther, true
	}
	return CodeOther, false
}

// ErrorCodeProjection records the code table entry and an unknown-code digest.
type ErrorCodeProjection struct {
	Code   ErrorCode `json:"code,omitzero"`
	Length int       `json:"code_len,omitempty"`
	Digest Digest    `json:"code_digest,omitzero"`
}

func ProjectErrorCode(raw string, d TenantDigester) ErrorCodeProjection {
	code, known := ParseErrorCode(raw)
	p := ErrorCodeProjection{Code: code}
	if !known && !code.IsZero() {
		p.Length = len(raw)
		p.Digest = d.Sum(DomainUnknownCode, StringPart(strings.ToLower(strings.TrimSpace(raw[:min(len(raw), MaxProjectedInput)]))))
	}
	return p
}

// Kind returns the kind a code implies. thinking_signature_invalid means a
// ciphertext rejection in Responses requests and a signature rejection in
// Messages requests, so the protocol is an input.
func (c ErrorCode) Kind(messagesProtocol bool) Kind {
	switch c {
	case CodeInvalidEncryptedContent, CodeEncryptedContextInvalid, CodeEncryptedContentRejected,
		CodeEncryptedContentDecryptionFailed, CodeInvalidCompaction, CodeCompactionDecodeError:
		return KindCiphertextUnverifiable
	case CodeThinkingSignatureInvalid:
		if messagesProtocol {
			return KindSignatureInvalid
		}
		return KindCiphertextUnverifiable
	case CodePreviousResponseNotFound:
		return KindContinuationMissing
	case CodeResponseItemNotFound, CodeItemNotFound:
		return KindItemMissing
	case CodeResponseItemResourceMismatch:
		return KindResourceMismatch
	case CodeRelayOwnerRateLimited, CodeRelayOwnerOverloaded:
		return KindRelayOwnerBusy
	case CodeRelayOwnerOther:
		return KindRelayOwnerOther
	case CodeContextLengthExceeded, CodeInsufficientQuota, CodeRateLimitExceeded, CodeInvalidAPIKey,
		CodeModelNotFound, CodeContentPolicyViolation:
		return KindNone
	}
	return Kind{}
}

// ErrorType is an allow-listed error object or frame type.
type ErrorType struct {
	_ tag[ErrorType]
	enum
}

var (
	TypeInvalidRequestError = ErrorType{enum: enum{"invalid_request_error"}}
	TypeAuthenticationError = ErrorType{enum: enum{"authentication_error"}}
	TypePermissionError     = ErrorType{enum: enum{"permission_error"}}
	TypeNotFoundError       = ErrorType{enum: enum{"not_found_error"}}
	TypeRateLimitError      = ErrorType{enum: enum{"rate_limit_error"}}
	TypeOverloadedError     = ErrorType{enum: enum{"overloaded_error"}}
	TypeAPIError            = ErrorType{enum: enum{"api_error"}}
	TypeServerError         = ErrorType{enum: enum{"server_error"}}
	TypeUpstreamError       = ErrorType{enum: enum{"upstream_error"}}
	TypeTimeoutError        = ErrorType{enum: enum{"timeout_error"}}
	TypeRequestTooLarge     = ErrorType{enum: enum{"request_too_large"}}
	TypeBillingError        = ErrorType{enum: enum{"billing_error"}}
	TypeInsufficientQuota   = ErrorType{enum: enum{"insufficient_quota"}}
	TypeErrorFrame          = ErrorType{enum: enum{"error"}}
	TypeResponseFailed      = ErrorType{enum: enum{"response.failed"}}
	TypeProxyUpstreamError  = ErrorType{enum: enum{"proxy.upstream_error"}}
	TypeOther               = ErrorType{enum: enum{"other"}}
	TypeAccessDenied        = ErrorType{enum: enum{"access_denied"}}
)

var classifierErrorTypes = newRegistry(TypeInvalidRequestError, TypeAuthenticationError, TypePermissionError,
	TypeNotFoundError, TypeRateLimitError, TypeOverloadedError, TypeAPIError, TypeServerError,
	TypeUpstreamError, TypeTimeoutError, TypeRequestTooLarge, TypeBillingError, TypeInsufficientQuota,
	TypeErrorFrame, TypeResponseFailed, TypeProxyUpstreamError, TypeOther)

var errorTypes = newRegistry(append(classifierErrorTypes.list(), TypeAccessDenied)...)

func ErrorTypes() []ErrorType { return errorTypes.list() }

// ParseErrorType returns the allow-listed type, TypeOther for any other
// non-empty value, or the zero value.
func ParseErrorType(raw string) ErrorType {
	return parseErrorType(raw, errorTypes)
}

func parseErrorType(raw string, types registry[ErrorType]) ErrorType {
	norm := strings.ToLower(strings.TrimSpace(raw))
	if norm == "" {
		return ErrorType{}
	}
	if t, ok := types.parse(norm); ok {
		return t
	}
	return TypeOther
}

// RPCStatus is an allow-listed google.rpc status name (Gemini "status").
type RPCStatus struct {
	_ tag[RPCStatus]
	enum
}

var (
	RPCInvalidArgument    = RPCStatus{enum: enum{"INVALID_ARGUMENT"}}
	RPCFailedPrecondition = RPCStatus{enum: enum{"FAILED_PRECONDITION"}}
	RPCOutOfRange         = RPCStatus{enum: enum{"OUT_OF_RANGE"}}
	RPCUnauthenticated    = RPCStatus{enum: enum{"UNAUTHENTICATED"}}
	RPCPermissionDenied   = RPCStatus{enum: enum{"PERMISSION_DENIED"}}
	RPCNotFound           = RPCStatus{enum: enum{"NOT_FOUND"}}
	RPCAborted            = RPCStatus{enum: enum{"ABORTED"}}
	RPCAlreadyExists      = RPCStatus{enum: enum{"ALREADY_EXISTS"}}
	RPCResourceExhausted  = RPCStatus{enum: enum{"RESOURCE_EXHAUSTED"}}
	RPCCancelled          = RPCStatus{enum: enum{"CANCELLED"}}
	RPCDataLoss           = RPCStatus{enum: enum{"DATA_LOSS"}}
	RPCUnknown            = RPCStatus{enum: enum{"UNKNOWN"}}
	RPCInternal           = RPCStatus{enum: enum{"INTERNAL"}}
	RPCNotImplemented     = RPCStatus{enum: enum{"NOT_IMPLEMENTED"}}
	RPCUnavailable        = RPCStatus{enum: enum{"UNAVAILABLE"}}
	RPCDeadlineExceeded   = RPCStatus{enum: enum{"DEADLINE_EXCEEDED"}}
	RPCOther              = RPCStatus{enum: enum{"OTHER"}}
)

var rpcStatuses = newRegistry(RPCInvalidArgument, RPCFailedPrecondition, RPCOutOfRange,
	RPCUnauthenticated, RPCPermissionDenied, RPCNotFound, RPCAborted, RPCAlreadyExists,
	RPCResourceExhausted, RPCCancelled, RPCDataLoss, RPCUnknown, RPCInternal, RPCNotImplemented,
	RPCUnavailable, RPCDeadlineExceeded, RPCOther)

func RPCStatuses() []RPCStatus { return rpcStatuses.list() }

// ParseRPCStatus returns the allow-listed status, RPCOther for any other
// non-empty value, or the zero value.
func ParseRPCStatus(raw string) RPCStatus {
	norm := strings.ToUpper(strings.TrimSpace(raw))
	if norm == "" {
		return RPCStatus{}
	}
	if s, ok := rpcStatuses.parse(norm); ok {
		return s
	}
	return RPCOther
}

// TextReason is the fixed reason recorded instead of text.
type TextReason struct {
	_ tag[TextReason]
	enum
}

var (
	TextStructured      = TextReason{enum: enum{"structured"}}       // body parsed as a JSON error
	TextMatched         = TextReason{enum: enum{"matched"}}          // text matched a template
	TextEmpty           = TextReason{enum: enum{"empty"}}            // nothing to project
	TextUnparsed        = TextReason{enum: enum{"unparsed"}}         // body is not JSON
	TextOversize        = TextReason{enum: enum{"oversize"}}         // longer than MaxProjectedInput
	TextUnknownTemplate = TextReason{enum: enum{"unknown_template"}} // text matched no template
	TextUnknownShape    = TextReason{enum: enum{"unknown_shape"}}    // param is not a recognized structural path
	TextBodyOmitted     = TextReason{enum: enum{"body_omitted"}}
)

var textReasons = newRegistry(TextStructured, TextMatched, TextEmpty, TextUnparsed, TextOversize,
	TextUnknownTemplate, TextUnknownShape, TextBodyOmitted)

func TextReasons() []TextReason                   { return textReasons.list() }
func ParseTextReason(s string) (TextReason, bool) { return textReasons.parse(s) }

// Keyword is a fixed word whose presence in an unrecognized error is recorded
// as a bit (the word, not the text around it).
type Keyword struct {
	_ tag[Keyword]
	enum
}

var (
	KeywordEncrypted  = Keyword{enum: enum{"encrypted"}}
	KeywordSignature  = Keyword{enum: enum{"signature"}}
	KeywordThought    = Keyword{enum: enum{"thought"}}
	KeywordCompaction = Keyword{enum: enum{"compaction"}}
	KeywordDecrypt    = Keyword{enum: enum{"decrypt"}}
	KeywordVerify     = Keyword{enum: enum{"verify"}} // matches "verif" (verify, verified, verification)
	KeywordRedacted   = Keyword{enum: enum{"redacted"}}
	KeywordReasoning  = Keyword{enum: enum{"reasoning"}}
)

var keywords = newRegistry(KeywordEncrypted, KeywordSignature, KeywordThought, KeywordCompaction,
	KeywordDecrypt, KeywordVerify, KeywordRedacted, KeywordReasoning)

func Keywords() []Keyword { return keywords.list() }

// match is the lower-case text whose presence sets the keyword.
func (k Keyword) match() string {
	if k == KeywordVerify {
		return "verif"
	}
	return k.name
}

// KeywordSet is a bitmap of Keywords, written as a list of names.
type KeywordSet struct{ bits uint16 }

// Has reports whether w is in the set.
func (k KeywordSet) Has(w Keyword) bool {
	i := keywords.ordinal(w)
	return i >= 0 && k.bits&(1<<i) != 0
}

// Bits returns the bitmap (bit i = Keywords()[i]).
func (k KeywordSet) Bits() uint16 { return k.bits }

// IsZero reports whether no keyword was found.
func (k KeywordSet) IsZero() bool { return k.bits == 0 }

// MarshalJSON writes the names in declaration order.
func (k KeywordSet) MarshalJSON() ([]byte, error) {
	names := make([]string, 0, len(keywords.all))
	for i, w := range keywords.all {
		if k.bits&(1<<i) != 0 {
			names = append(names, w.name)
		}
	}
	return json.Marshal(names)
}

// ScanKeywords reports which keywords occur in the first MaxProjectedInput
// bytes of text, ignoring ASCII case (every keyword is ASCII, so the cost is
// one pass over the prefix whatever characters it holds).
func ScanKeywords(text []byte) KeywordSet {
	if len(text) > MaxProjectedInput {
		text = text[:MaxProjectedInput]
	}
	lower := text
	for i, c := range text {
		if c >= 'A' && c <= 'Z' {
			lower = bytes.Clone(text)
			for j, v := range lower[i:] {
				if v >= 'A' && v <= 'Z' {
					lower[i+j] = v + 'a' - 'A'
				}
			}
			break
		}
	}
	var set KeywordSet
	for i, w := range keywords.all {
		if bytes.Contains(lower, []byte(w.match())) {
			set.bits |= 1 << i
		}
	}
	return set
}

// TextProjection is what may be stored about a piece of text.
type TextProjection struct {
	Reason   TextReason `json:"reason"`
	Template TemplateID `json:"template,omitzero"`
	Length   int        `json:"len"`
	Digest   Digest     `json:"digest,omitzero"` // for unknown or oversize text only
	Item     Digest     `json:"item,omitzero"`   // item ID named by the template, digested
}

func (t TextProjection) MarshalJSON() ([]byte, error) {
	type projection TextProjection
	return json.Marshal(struct {
		projection
		Sentence string `json:"sentence,omitempty"`
	}{projection(t), t.Template.CanonicalSentence()})
}

// IsZero reports whether nothing was projected.
func (t TextProjection) IsZero() bool { return t.Reason.IsZero() }

// ProjectText projects text: a template ID when it matches a known sentence,
// otherwise a fixed reason, its length and a digest. Digests are tenant
// scoped: with an unusable d (no trusted tenant) only reasons, template IDs
// and lengths are produced. The length decides oversize before anything
// else reads the text, so the work is bounded by MaxProjectedInput.
func ProjectText(text string, d TenantDigester) TextProjection {
	p := TextProjection{Length: len(text)}
	if len(text) > MaxProjectedInput {
		p.Reason = TextOversize
		p.Digest = d.Sum(DomainUnknownText, StringPart(text[:MaxProjectedInput]))
		return p
	}
	if strings.TrimSpace(text) == "" {
		p.Reason = TextEmpty
		return p
	}
	p = matchProjectedText(text, len(text), d)
	if p.Reason == TextUnknownTemplate && d.Usable() {
		p.Digest = d.Sum(DomainUnknownText, StringPart(text))
	}
	return p
}

func matchProjectedText(prefix string, length int, d TenantDigester) TextProjection {
	p := TextProjection{Reason: TextUnknownTemplate, Length: length}
	if id, item := matchTemplate(prefix); !id.IsZero() {
		p.Reason, p.Template = TextMatched, id
		if item != "" {
			p.Item = d.Sum(DomainItemID, StringPart(item))
		}
	}
	return p
}

// ProjectPayload describes an omitted body without parsing any of its fields.
func ProjectPayload(body []byte, d TenantDigester) TextProjection {
	p := TextProjection{Reason: TextBodyOmitted, Length: len(body)}
	if len(body) == 0 {
		p.Reason = TextEmpty
		return p
	}
	p.Digest = d.Sum(DomainDiagnosticBody, BytesPart(body[:min(len(body), MaxProjectedInput)]))
	return p
}

// ProjectError projects an internal error the same way as text: error
// strings may embed upstream text, so they are never stored verbatim.
func ProjectError(err error, d TenantDigester) TextProjection {
	if err == nil {
		return TextProjection{Reason: TextEmpty}
	}
	return ProjectText(err.Error(), d)
}

// ParamProjection is what may be stored about an error "param": a fixed
// reason, the position type of a recognized structural path, and the length.
// The indices the path names are not part of it: they are only a
// LocationCandidate (Candidate), which must be verified against the dispatch
// body before a Rejection may record them.
type ParamProjection struct {
	Reason   TextReason `json:"reason"`
	Position Position   `json:"position,omitzero"`
	Length   int        `json:"len"`

	candidate LocationCandidate
}

// IsZero reports whether nothing was projected.
func (p ParamProjection) IsZero() bool { return p.Reason.IsZero() }

// Candidate returns the unverified location the param names. It is zero
// when no param was given; for a param that was given but is not a
// recognized path it is zero too, with Uncertain() true, so named-ID
// verification does not mistake "a position it cannot read" for "no
// position".
func (p ParamProjection) Candidate() LocationCandidate { return p.candidate }

const (
	maxParamLength     = 256
	maxParamIndexWidth = 7
)

// paramFields are the field names that may follow a recognized position.
var paramFields = map[string]bool{
	"encrypted_content": true, "summary": true, "output": true, "arguments": true, "thought_signature": true,
	"thoughtsignature": true, "signature": true, "data": true, "reasoning": true, "tool_calls": true,
	"function_call": true, "functioncall": true, "text": true, "id": true, "type": true,
	"thinking": true, "encrypted_index": true, "extra_content": true, "google": true, "content": true,
}

// paramToken is one name or one index of a param path.
type paramToken struct {
	name  string // lower-cased; "" for an index
	index int
}

// tokenizeParam splits a dotted path whose segments are a name followed by
// zero or more complete [digits] groups, or a bare number (a dotted index:
// messages.1.content.0). Every byte must be consumed: an unclosed bracket, a
// stray character or an empty segment refuses the whole path.
func tokenizeParam(path string) ([]paramToken, bool) {
	var out []paramToken
	for _, seg := range strings.Split(path, ".") {
		if seg == "" {
			return nil, false
		}
		if v, ok := paramIndex(seg); ok {
			out = append(out, paramToken{index: v})
			continue
		}
		end := 0
		for end < len(seg) && isParamNameByte(seg[end], end == 0) {
			end++
		}
		if end == 0 {
			return nil, false
		}
		out = append(out, paramToken{name: strings.ToLower(seg[:end])})
		rest := seg[end:]
		for rest != "" {
			if rest[0] != '[' {
				return nil, false
			}
			closeAt := strings.IndexByte(rest, ']')
			if closeAt < 0 {
				return nil, false
			}
			v, ok := paramIndex(rest[1:closeAt])
			if !ok {
				return nil, false
			}
			out = append(out, paramToken{index: v})
			rest = rest[closeAt+1:]
		}
	}
	return out, true
}

func isParamNameByte(c byte, first bool) bool {
	if c == '_' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') {
		return true
	}
	return !first && c >= '0' && c <= '9'
}

// ProjectParam recognizes the paths vendors name in error params, consuming
// the whole path:
//
//	input[i]  input[i].content[j]          followed by field names
//	messages.{i}.content.{j}               followed by field names
//	contents[i].parts[j]                   followed by field names
//
// (indices in bracket or dotted form). Anything else is unknown_shape with
// its length. The raw length is checked first, so the work is bounded.
func ProjectParam(param string) ParamProjection {
	p := ParamProjection{Length: len(param)}
	if len(param) > maxParamLength {
		p.Reason, p.candidate = TextUnknownShape, LocationCandidate{uncertain: true}
		return p
	}
	trimmed := strings.TrimSpace(param)
	if trimmed == "" {
		p.Reason = TextEmpty
		return p
	}
	cand, ok := parseParamPath(trimmed)
	if !ok {
		p.Reason, p.candidate = TextUnknownShape, LocationCandidate{uncertain: true}
		return p
	}
	p.Reason, p.Position, p.candidate = TextMatched, cand.position, cand
	return p
}

func parseParamPath(path string) (LocationCandidate, bool) {
	tokens, ok := tokenizeParam(path)
	if !ok || len(tokens) < 2 || tokens[0].name == "" || tokens[1].name != "" {
		return LocationCandidate{}, false
	}
	var position Position
	indices := []int{tokens[1].index}
	rest := tokens[2:]
	nested := func(child string) bool {
		if len(rest) < 2 || rest[0].name != child || rest[1].name != "" {
			return false
		}
		indices = append(indices, rest[1].index)
		rest = rest[2:]
		return true
	}
	switch tokens[0].name {
	case "input":
		position = PositionInputItem
		nested("content")
	case "messages":
		position = PositionMessageContent
		if !nested("content") {
			return LocationCandidate{}, false
		}
	case "contents":
		position = PositionGeminiPart
		if !nested("parts") {
			return LocationCandidate{}, false
		}
	default:
		return LocationCandidate{}, false
	}
	for _, t := range rest { // trailing field names only, no further index
		if t.name == "" || !paramFields[t.name] {
			return LocationCandidate{}, false
		}
	}
	return NewLocationCandidate(position, indices...)
}

func paramIndex(s string) (int, bool) {
	if s == "" || len(s) > maxParamIndexWidth {
		return 0, false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return 0, false
		}
	}
	v, err := strconv.Atoi(s)
	if err != nil || v > maxLocatorIndex {
		return 0, false
	}
	return v, true
}

// ErrorProjection is what may be stored about an upstream error body:
// allow-listed fields, fixed reasons, lengths and digests only.
type ErrorProjection struct {
	Length      int             `json:"len"`
	Parse       TextReason      `json:"parse"`
	Digest      Digest          `json:"digest,omitzero"` // unparsed or oversize bodies: first MaxProjectedInput bytes
	Frame       ErrorType       `json:"frame,omitzero"`  // top-level frame type (error, response.failed, proxy.upstream_error)
	Depth       int             `json:"depth,omitempty"` // wrapped error objects unwrapped
	HTTPStatus  int             `json:"http_status,omitempty"`
	Code        ErrorCode       `json:"code,omitzero"`
	CodeLength  int             `json:"code_len,omitempty"`   // CodeOther only
	CodeDigest  Digest          `json:"code_digest,omitzero"` // CodeOther only
	NumericCode int             `json:"numeric_code,omitempty"`
	ReasonCode  ErrorCode       `json:"reason_code,omitzero"`
	Type        ErrorType       `json:"type,omitzero"`
	Status      RPCStatus       `json:"status,omitzero"`
	Param       ParamProjection `json:"param,omitzero"`
	Message     TextProjection  `json:"message,omitzero"`
	Item        Digest          `json:"item,omitzero"`
	ItemLength  int             `json:"item_len,omitempty"`
	Keywords    KeywordSet      `json:"keywords,omitzero"`
}

// Bound encoding/json's map allocations before decoding, including ignored
// subtrees and duplicate keys. The JSON decoder remains the syntax authority.
const maxDiagnosticKeys = 64
const maxDiagnosticDepth = 16

func diagnosticJSONTooComplex[T ~string | ~[]byte](body T, remainingKeys *int, depth int) bool {
	quoted := false
	for i := 0; i < len(body); i++ {
		if quoted {
			switch body[i] {
			case '\\':
				i++
			case '"':
				quoted = false
			}
			continue
		}
		switch body[i] {
		case '"':
			quoted = true
		case ':':
			*remainingKeys--
			if *remainingKeys < 0 {
				return true
			}
		case '{', '[':
			depth++
			if depth > maxDiagnosticDepth {
				return true
			}
		case '}', ']':
			depth--
		}
	}
	return false
}

// ProjectUpstreamError projects an upstream error body (JSON error object,
// SSE/WS error frame payload or plain text). Digests are tenant scoped; with
// an unusable d (no trusted tenant) the projection holds fixed reasons,
// allow-listed values and lengths only.
// Only the fields of the error object are decoded; other values are skipped.
func ProjectUpstreamError(body []byte, d TenantDigester) ErrorProjection {
	p := ErrorProjection{Length: len(body)}
	// The raw length decides oversize before anything reads the body, so the
	// work is bounded by MaxProjectedInput whatever the body holds.
	if len(body) > MaxProjectedInput {
		prefix := body[:MaxProjectedInput]
		p.Parse = TextOversize
		p.Keywords = ScanKeywords(prefix)
		p.Digest = d.Sum(DomainUnknownText, BytesPart(prefix))
		return p
	}
	remainingKeys := maxDiagnosticKeys
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) > 0 && (trimmed[0] == '{' || trimmed[0] == '[') && diagnosticJSONTooComplex(trimmed, &remainingKeys, 0) {
		return ErrorProjection{Length: len(body), Parse: TextOversize}
	}
	p.Keywords = ScanKeywords(body)
	if len(trimmed) == 0 {
		p.Parse = TextEmpty
		return p
	}
	var root rawObject
	var ok bool
	if trimmed[0] == '{' {
		root, ok = decodeRawObject(trimmed)
	}
	if !ok {
		p.Parse = TextUnparsed
		p.Digest = d.Sum(DomainUnknownText, BytesPart(body))
		// The body digest already covers the original text. Only the template
		// matcher needs its prefix here.
		p.Message = matchProjectedText(string(body[:min(len(body), maxTemplateInput)]), len(body), d)
		return p
	}
	p.Parse = TextStructured
	if t, ok := root.str("type"); ok {
		p.Frame = ParseErrorType(t)
	}
	if n, ok := root.num("status"); ok {
		p.HTTPStatus = n
	}
	p.projectErrorObject(locateErrorObject(root), d, 0, &remainingKeys)
	return p
}

// ProjectUpstreamErrorText avoids copying an oversized string in full.
func ProjectUpstreamErrorText(body string, d TenantDigester) ErrorProjection {
	if len(body) <= MaxProjectedInput {
		return ProjectUpstreamError([]byte(body), d)
	}
	prefix := []byte(body[:MaxProjectedInput])
	return ErrorProjection{Length: len(body), Parse: TextOversize,
		Keywords: ScanKeywords(prefix), Digest: d.Sum(DomainUnknownText, BytesPart(prefix))}
}

// rawObject is a JSON object whose member values are decoded on demand.
type rawObject map[string]json.RawMessage

func decodeRawObject(b []byte) (rawObject, bool) {
	b = bytes.TrimSpace(b)
	if len(b) == 0 || b[0] != '{' {
		return nil, false
	}
	var o rawObject
	if json.Unmarshal(b, &o) != nil || o == nil {
		return nil, false
	}
	return o, true
}

func (o rawObject) str(key string) (string, bool) {
	raw := o[key]
	if len(raw) == 0 || raw[0] != '"' {
		return "", false
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		return "", false
	}
	return s, true
}

func (o rawObject) obj(key string) (rawObject, bool) { return decodeRawObject(o[key]) }

// num returns an integer member in 0..999 (HTTP-like status codes).
func (o rawObject) num(key string) (int, bool) {
	raw := o[key]
	if len(raw) == 0 || len(raw) > 3 {
		return 0, false
	}
	n, err := strconv.Atoi(string(raw))
	if err != nil || n < 0 {
		return 0, false
	}
	return n, true
}

// locateErrorObject finds the error object of a body or frame.
func locateErrorObject(m rawObject) rawObject {
	if e, ok := m.obj("error"); ok {
		return e
	}
	if resp, ok := m.obj("response"); ok {
		if e, ok := resp.obj("error"); ok {
			return e
		}
	}
	return m // the frame itself carries code and message (WebSocket error frames)
}

func (p *ErrorProjection) projectErrorObject(e rawObject, d TenantDigester, depth int, remainingKeys *int) {
	p.Depth = depth
	// A nested error object or a JSON-encoded message is a wrapped upstream
	// error: the innermost object describes the real rejection.
	if depth < maxUnwrapDepth {
		if inner, ok := e.obj("error"); ok {
			p.noteOuter(e, errorTypes)
			p.projectErrorObject(inner, d, depth+1, remainingKeys)
			return
		}
	}
	message, hasMessage := e.str("message")
	if depth < maxUnwrapDepth && hasMessage {
		trimmed := strings.TrimSpace(message)
		if strings.HasPrefix(trimmed, "{") {
			if diagnosticJSONTooComplex(trimmed, remainingKeys, depth+1) {
				*p = ErrorProjection{Length: p.Length, Parse: TextOversize}
				return
			}
			if inner, ok := decodeRawObject([]byte(trimmed)); ok {
				p.noteOuter(e, errorTypes)
				p.projectErrorObject(locateErrorObject(inner), d, depth+1, remainingKeys)
				return
			}
		}
	}

	p.projectErrorFields(e, d, errorCodes, errorTypes)
	if details, ok := e.obj("details"); ok {
		if reason, ok := details.str("reason"); ok {
			if code, known := ParseErrorCode(reason); known {
				p.ReasonCode = code
			}
		}
	}
	if hasMessage {
		p.Message = ProjectText(message, d)
	} else if raw := e["message"]; len(raw) > 0 && !bytes.Equal(raw, []byte("null")) {
		p.Message = TextProjection{Reason: TextUnknownTemplate, Length: len(raw)}
	}
	if s, ok := e.str("error"); ok && p.Message.IsZero() {
		p.Message = ProjectText(s, d)
	}
	for _, key := range []string{"item_id", "itemId"} {
		if id, ok := e.str(key); ok && id != "" {
			p.Item = d.Sum(DomainItemID, StringPart(id))
			p.ItemLength = len(id)
			break
		}
	}
}

// noteOuter keeps the outer wrapper's type and numeric status when the inner
// object lacks them.
func (p *ErrorProjection) noteOuter(e rawObject, types registry[ErrorType]) {
	if t, ok := e.str("type"); ok && p.Type.IsZero() {
		p.Type = parseErrorType(t, types)
	}
	for _, key := range []string{"status_code", "status"} {
		if n, ok := e.num(key); ok && p.HTTPStatus == 0 {
			p.HTTPStatus = n
		}
	}
}

func (p *ErrorProjection) projectErrorFields(e rawObject, d TenantDigester, codes registry[ErrorCode], types registry[ErrorType]) {
	if v, ok := e.str("code"); ok {
		code, known := parseErrorCode(v, codes)
		p.Code = code
		if !known && !code.IsZero() {
			p.CodeLength = len(v)
			p.CodeDigest = d.Sum(DomainUnknownCode, StringPart(strings.ToLower(strings.TrimSpace(v))))
		}
	} else if n, ok := e.num("code"); ok {
		p.NumericCode = n
	}
	if t, ok := e.str("type"); ok {
		p.Type = parseErrorType(t, types)
	}
	if v, ok := e.str("status"); ok {
		p.Status = ParseRPCStatus(v)
	} else if n, ok := e.num("status"); ok && p.HTTPStatus == 0 {
		p.HTTPStatus = n
	}
	if param, ok := e.str("param"); ok {
		p.Param = ProjectParam(param)
	}
}

// ErrorEvidence is the transient input to rejection matching. Its raw fields
// are deliberately excluded from JSON and must never enter a record or log.
type ErrorEvidence struct {
	Code              string       `json:"-"`
	Type              string       `json:"-"`
	Status            string       `json:"-"`
	Message           string       `json:"-"`
	Param             string       `json:"-"`
	ItemID            string       `json:"-"`
	AmbiguousEnvelope bool         `json:"-"`
	AmbiguousLocation bool         `json:"-"`
	ConflictingItemID bool         `json:"-"`
	Outer             []ErrorLayer `json:"-"`
	named             NamedItem
}

// ErrorLayer carries exclusion evidence from an envelope outside the selected error.
type ErrorLayer struct {
	Code    string `json:"-"`
	Type    string `json:"-"`
	Status  string `json:"-"`
	Message string `json:"-"`
}

// InspectUpstreamError checks the bounded upstream envelope and returns the
// transient evidence needed to classify the current dispatch.
func InspectUpstreamError(body []byte, d TenantDigester, wrappedStatus int, rawEvent string) (ErrorProjection, ErrorEvidence) {
	var e ErrorEvidence
	p := inspectUpstreamError(body, d, wrappedStatus, rawEvent, &e)
	if !e.AmbiguousEnvelope && !e.AmbiguousLocation && !e.ConflictingItemID && e.ItemID != "" {
		named := namedItemFromError(body, MaxProjectedInput)
		if e.ItemID == named.id {
			e.named = named
		} else {
			e.AmbiguousLocation = true
			e.ItemID = ""
		}
	}
	return p, e
}

func inspectUpstreamError(body []byte, d TenantDigester, wrappedStatus int, rawEvent string, evidence *ErrorEvidence) ErrorProjection {
	p := ErrorProjection{Length: len(body)}
	// The raw length decides oversize before anything reads the body, so the
	// work is bounded by MaxProjectedInput whatever the body holds.
	if len(body) > MaxProjectedInput {
		p.Parse = TextOversize
		prefix := body[:MaxProjectedInput]
		p.Keywords = ScanKeywords(prefix)
		p.Digest = d.Sum(DomainUnknownText, BytesPart(prefix))
		return p
	}
	p.Keywords = ScanKeywords(body)
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		p.Parse = TextEmpty
		return p
	}
	if trimmed[0] == '{' && !uniqueErrorObject(trimmed) {
		p.Parse = TextUnparsed
		p.Digest = d.Sum(DomainUnknownText, BytesPart(body))
		return p
	}
	root, ok := decodeRawObject(trimmed)
	if !ok {
		p.Parse = TextUnparsed
		p.Digest = d.Sum(DomainUnknownText, BytesPart(body))
		if trimmed[0] == '{' || trimmed[0] == '[' {
			return p
		}
		p.projectMessage(string(body), d, evidence)
		return p
	}
	p.Parse = TextStructured
	if t, ok := root.str("type"); ok {
		p.Frame = parseErrorType(t, classifierErrorTypes)
	}
	if n, ok := root.num("status"); ok {
		p.HTTPStatus = n
	}
	if p.Frame == TypeResponseFailed {
		response, _ := root.obj("response")
		outerError, _ := response.obj("error")
		if len(root["upstream_body"]) > 0 && len(outerError["upstream_body"]) > 0 {
			evidence.AmbiguousEnvelope = true
		}
	}
	if inner, ok := relayErrorBody(root, wrappedStatus, rawEvent); ok {
		checkErrorEnvelope(root, evidence)
		p.inspectOuter(root, evidence)
		p.noteOuterEnvelope(root, evidence)
		p.inspectErrorObject(p.locateErrorObject(inner, evidence), d, 1, evidence)
	} else {
		p.inspectErrorObject(p.locateErrorObject(root, evidence), d, 0, evidence)
	}
	if p.Message.IsZero() {
		p.Digest = d.Sum(DomainUnknownText, BytesPart(body))
	}
	return p
}

// NamedItem returns the name selected by the same validated error projection.
func (e ErrorEvidence) NamedItem() NamedItem { return e.named }

func uniqueErrorObject(raw []byte) bool {
	return jsonutil.HasUniqueJSONMembersWithin(raw, 8192)
}

func checkErrorEnvelope(m rawObject, evidence *ErrorEvidence) {
	response, _ := m.obj("response")
	if len(m["error"]) > 0 && len(response["error"]) > 0 {
		evidence.AmbiguousEnvelope = true
	}
}

func (p *ErrorProjection) locateErrorObject(m rawObject, evidence *ErrorEvidence) rawObject {
	checkErrorEnvelope(m, evidence)
	if e, ok := m.obj("error"); ok {
		evidence.AmbiguousEnvelope = evidence.AmbiguousEnvelope || len(m["code"]) > 0
		p.inspectOuter(m, evidence)
		return e
	}
	if resp, ok := m.obj("response"); ok {
		if e, ok := resp.obj("error"); ok {
			evidence.AmbiguousEnvelope = evidence.AmbiguousEnvelope || len(m["code"]) > 0 || len(resp["code"]) > 0
			p.inspectOuter(m, evidence)
			p.inspectOuter(resp, evidence)
			return e
		}
	}
	return m // the frame itself carries code and message (WebSocket error frames)
}

func (p *ErrorProjection) inspectErrorObject(e rawObject, d TenantDigester, depth int, evidence *ErrorEvidence) {
	p.Depth = depth
	// A nested error object or a JSON-encoded message is a wrapped upstream
	// error: the innermost object describes the real rejection.
	if depth < maxUnwrapDepth {
		if inner, ok := e.obj("error"); ok {
			if len(e["code"]) > 0 || len(e["message"]) > 0 || len(e["detail"]) > 0 {
				evidence.AmbiguousEnvelope = true
			}
			p.inspectOuter(e, evidence)
			p.inspectErrorObject(inner, d, depth+1, evidence)
			return
		}
		for _, key := range []string{"message", "error", "detail"} {
			msg, ok := e.str(key)
			if !ok || !strings.HasPrefix(strings.TrimSpace(msg), "{") {
				continue
			}
			inner, decoded := decodeWrappedObject(msg)
			for _, sibling := range []string{"message", "error", "detail"} {
				if sibling != key && len(e[sibling]) > 0 {
					evidence.AmbiguousEnvelope = true
				}
			}
			// A coded business error's text can echo arbitrary JSON.
			// Only an uncoded wrapper or an explicit upstream wrapper
			// can select another error from a string member.
			t, _ := e.str("type")
			wrapperType := parseErrorType(t, classifierErrorTypes)
			if !decoded || len(e["code"]) > 0 || (t != "" && wrapperType != TypeUpstreamError && wrapperType != TypeErrorFrame) {
				evidence.AmbiguousEnvelope = true
				continue
			}
			p.inspectOuter(e, evidence)
			p.inspectErrorObject(p.locateErrorObject(inner, evidence), d, depth+1, evidence)
			return
		}
	}

	evidence.Code, _ = e.str("code")
	evidence.Type, _ = e.str("type")
	evidence.Status, _ = e.str("status")
	var validParam bool
	evidence.Param, validParam = e.str("param")
	if len(e["param"]) > 0 && !validParam {
		evidence.AmbiguousLocation = true
	}
	p.projectErrorFields(e, d, classifierErrorCodes, classifierErrorTypes)
	if v, ok := e.str("message"); ok {
		// An unparsed JSON string here is an incomplete envelope, not a
		// standalone upstream sentence.
		p.projectMessage(v, d, evidence)
	} else if raw := e["message"]; len(raw) > 0 && string(raw) != "null" {
		p.Message = TextProjection{Reason: TextUnknownTemplate, Length: len(raw)}
	}
	for _, key := range []string{"error", "detail"} {
		if s, ok := e.str(key); ok && strings.TrimSpace(s) != "" {
			if p.Message.IsZero() {
				p.projectMessage(s, d, evidence)
			} else if s != evidence.Message {
				evidence.AmbiguousEnvelope = true
			}
		}
	}
	kind := p.Message.Template.Kind()
	if coded := p.Code.Kind(false); !coded.IsZero() && !kind.IsZero() && kind != coded && kind != p.Code.Kind(true) {
		evidence.AmbiguousEnvelope = true
	}
	for _, key := range []string{"item_id", "itemId"} {
		id, ok := e.str(key)
		if len(e[key]) > 0 && (!ok || !validItemID(id)) {
			evidence.AmbiguousLocation = true
		}
		if ok && id != "" {
			p.Item = d.Sum(DomainItemID, StringPart(id))
			p.ItemLength = len(id)
			if !evidence.ConflictingItemID && (evidence.ItemID == "" || evidence.ItemID == id) {
				evidence.ItemID = id
			} else {
				evidence.ItemID = ""
				evidence.ConflictingItemID = true
			}
		}
	}
}

func decodeWrappedObject(message string) (rawObject, bool) {
	message = strings.TrimSpace(message)
	if !strings.HasPrefix(message, "{") {
		return nil, false
	}
	body := []byte(message)
	if !uniqueErrorObject(body) {
		return nil, false
	}
	return decodeRawObject(body)
}

func projectClassifierText(text string, d TenantDigester) (TextProjection, string) {
	p := TextProjection{Length: len(text)}
	if len(text) > MaxProjectedInput {
		p.Reason = TextOversize
		p.Digest = d.Sum(DomainUnknownText, StringPart(text[:MaxProjectedInput]))
		return p, ""
	}
	if strings.TrimSpace(text) == "" {
		p.Reason = TextEmpty
		return p, ""
	}
	if id, item := matchClassifierTemplate(text); !id.IsZero() {
		p.Reason, p.Template = TextMatched, id
		if item != "" {
			p.Item = d.Sum(DomainItemID, StringPart(item))
		}
		return p, item
	}
	p.Reason = TextUnknownTemplate
	p.Digest = d.Sum(DomainUnknownText, StringPart(text))
	return p, ""
}

func (p *ErrorProjection) projectMessage(message string, d TenantDigester, evidence *ErrorEvidence) {
	trimmed := strings.TrimSpace(message)
	if strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "[") {
		// A partial or depth-limited envelope is never a text assertion.
		return
	}
	messageProjection, item := projectClassifierText(message, d)
	p.Message = messageProjection
	p.Keywords.bits |= ScanKeywords([]byte(message)).bits
	if !messageProjection.IsZero() && messageProjection.Reason != TextEmpty && messageProjection.Digest.IsZero() {
		p.Message.Digest = d.Sum(DomainUnknownText, StringPart(message))
	}
	evidence.Message = message
	evidence.ItemID = item
	if item == "" && strings.Contains(asciiLower(message), "for item") {
		evidence.AmbiguousLocation = true
	}
}

func (p *ErrorProjection) inspectOuter(e rawObject, evidence *ErrorEvidence) {
	if len(e["param"]) > 0 || len(e["item_id"]) > 0 || len(e["itemId"]) > 0 {
		evidence.AmbiguousLocation = true
	}
	var raw ErrorLayer
	raw.Code, _ = e.str("code")
	raw.Type, _ = e.str("type")
	raw.Status, _ = e.str("status")
	raw.Message, _ = e.str("message")
	if raw != (ErrorLayer{}) {
		evidence.Outer = append(evidence.Outer, raw)
	}
	p.noteOuter(e, classifierErrorTypes)
}

// The carrier supplies the validated status. E1 also requires the raw SSE
// event name at that boundary. Here the envelope must agree with that status.
func relayErrorBody(root rawObject, status int, rawEvent string) (rawObject, bool) {
	frame, _ := root.str("type")
	switch parseErrorType(frame, classifierErrorTypes) {
	case TypeProxyUpstreamError:
		actual, _ := root.num("status")
		if status == 0 && rawEvent == "error" {
			status = actual
		}
		if actual != status {
			return nil, false
		}
	case TypeResponseFailed:
		response, _ := root.obj("response")
		e, _ := response.obj("error")
		kind, _ := e.str("type")
		actual, _ := e.num("status_code")
		code, _ := e.str("code")
		if status == 0 {
			status = actual
		}
		if parseErrorType(kind, classifierErrorTypes) != TypeUpstreamError || actual != status || code != strconv.Itoa(status) {
			return nil, false
		}
		if len(root["upstream_body"]) == 0 {
			root = e
		}
	default:
		return nil, false
	}
	if status < 400 || status > 599 {
		return nil, false
	}
	if inner, ok := root.obj("upstream_body"); ok {
		return inner, true
	}
	if inner, ok := root.str("upstream_body"); ok {
		return decodeWrappedObject(inner)
	}
	return nil, false
}

func (p *ErrorProjection) noteOuterEnvelope(root rawObject, evidence *ErrorEvidence) {
	if e, ok := root.obj("error"); ok {
		p.inspectOuter(e, evidence)
	}
	if response, ok := root.obj("response"); ok {
		p.inspectOuter(response, evidence)
		if e, ok := response.obj("error"); ok {
			p.inspectOuter(e, evidence)
		}
	}
}
