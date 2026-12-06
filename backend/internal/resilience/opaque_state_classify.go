package resilience

import (
	"context"
	"net/http"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

// OpaqueStateRejectionInput describes an error and the wire body of the same
// dispatch. A caller without that body must leave DispatchBody empty. Retry
// hints are resolved by the caller, which owns the HTTP headers and clock.
type OpaqueStateRejectionInput struct {
	Platform           opaquestate.Platform
	Carrier            opaquestate.Carrier
	HTTPStatus         int
	StreamStatus       opaquestate.StreamStatus
	MessagesProtocol   bool
	WrappedStatus      int
	RawSSEEvent        string
	RetryAfterSeconds  int
	ErrorBody          []byte
	DispatchBody       []byte
	DispatchRoot       opaquestate.DispatchRoot // zero selects the request object
	Delivery           opaquestate.Delivery
	Digester           opaquestate.TenantDigester
	errorBodyLength    int
	registeredDispatch opaquestate.DispatchBody
}

func (in OpaqueStateRejectionInput) root() opaquestate.DispatchRoot {
	if in.DispatchRoot.IsZero() {
		return opaquestate.DispatchRootRequest
	}
	return in.DispatchRoot
}

// OpaqueStateRejection is a classification and its evidence. Permission
// describes the content evidence only. Dispatch, replay and storage each
// require their own gates, including the actual credential for persistence.
type OpaqueStateRejection struct {
	Takeover          bool
	Kind              opaquestate.Kind
	Family            opaquestate.Family
	Form              opaquestate.Form
	Locator           opaquestate.Locator
	Permission        opaquestate.Permission
	Attribution       opaquestate.Attribution
	ClientRetry       opaquestate.ClientRetry
	RetryAfterSeconds int
	Delivery          opaquestate.Delivery
}

// ClassifyOpaqueStateRejection performs no I/O and does not mutate its input.
// The error prefix, envelope depth and amount of dispatch JSON examined are
// bounded independently.
func ClassifyOpaqueStateRejection(in OpaqueStateRejectionInput) OpaqueStateRejection {
	result, _, _ := classifyOpaqueStateRejection(in, opaquestate.DispatchBody{})
	return result
}

// ClassifyDispatchedOpaqueStateRejection verifies location on a numbered
// dispatch. The caller supplies the actual bytes sent on that dispatch.
func ClassifyDispatchedOpaqueStateRejection(ctx context.Context, seq int, in OpaqueStateRejectionInput) OpaqueStateRejection {
	in.Digester = opaquestate.DigesterFromContext(ctx)
	result, _, _ := classifyOpaqueStateRejection(in, opaquestate.DispatchedIn(ctx, seq, in.DispatchBody, in.root()))
	return result
}

func classifyOpaqueStateRejection(in OpaqueStateRejectionInput, sent opaquestate.DispatchBody) (OpaqueStateRejection, opaquestate.ErrorProjection, opaquestate.CategoryCounts) {
	var p opaquestate.ErrorProjection
	var evidence opaquestate.ErrorEvidence
	if in.errorBodyLength > opaquestate.MaxProjectedInput {
		p = opaquestate.ErrorProjection{
			Length: in.errorBodyLength, Parse: opaquestate.TextOversize,
			Keywords: opaquestate.ScanKeywords(in.ErrorBody),
			Digest:   in.Digester.Sum(opaquestate.DomainUnknownText, opaquestate.BytesPart(in.ErrorBody)),
		}
	} else {
		p, evidence = opaquestate.InspectUpstreamError(in.ErrorBody, in.Digester, in.WrappedStatus, in.RawSSEEvent)
	}
	result := OpaqueStateRejection{
		Kind: opaquestate.KindNone, Form: opaquestate.FormUnrelated,
		Permission: opaquestate.PermissionNone, Attribution: opaquestate.AttributionAccount,
		ClientRetry: opaquestate.RetryOriginal, Delivery: in.Delivery,
	}
	var items opaquestate.CategoryCounts
	if opaqueErrorExcluded(p, evidence) {
		if opaqueUnknownKeywords(p.Keywords) {
			_, items = inspectOpaqueDispatch(in, result.Family, result.Kind, evidence)
		}
		return result, p, items
	}
	result.Kind, result.Family = opaqueErrorClass(in, p, evidence)
	if result.Kind == opaquestate.KindNone {
		switch {
		case in.WrappedStatus == http.StatusBadRequest:
			result.Form, result.Attribution = opaquestate.FormWrappedOnly, opaquestate.AttributionUnknown
		case p.Message.Reason.IsZero() || p.Message.Reason == opaquestate.TextEmpty:
			if p.Code.IsZero() && (in.HTTPStatus != 0 || in.StreamStatus != (opaquestate.StreamStatus{}) || p.NumericCode != 0) {
				result.Form = opaquestate.FormStatusOnly
			}
		}
		if opaqueUnknownKeywords(p.Keywords) {
			_, items = inspectOpaqueDispatch(in, result.Family, result.Kind, evidence)
		}
		return result, p, items
	}

	result.Attribution = opaquestate.AttributionRequestScoped
	result.Takeover = result.Kind != opaquestate.KindRelayOwnerOther &&
		result.Kind != opaquestate.KindFieldMisplaced && result.Kind != opaquestate.KindFieldUnsupported &&
		result.Kind != opaquestate.KindResourceMismatch
	result.Form = opaquestate.FormMultiUnlocated
	switch result.Kind {
	case opaquestate.KindRelayRedacted:
		result.Form = opaquestate.FormRelayRedacted
	case opaquestate.KindRelayOwnerBusy:
		if in.RetryAfterSeconds > 0 {
			result.ClientRetry, result.RetryAfterSeconds = opaquestate.RetryAfter, in.RetryAfterSeconds
		}
	case opaquestate.KindContinuationMissing:
		if in.Carrier == opaquestate.CarrierWSError || in.Carrier == opaquestate.CarrierWSFailed || in.Carrier == opaquestate.CarrierBridge {
			result.ClientRetry = opaquestate.RetryClientReplay
		}
	case opaquestate.KindItemMissing, opaquestate.KindResourceMismatch, opaquestate.KindStructureDependency,
		opaquestate.KindFieldMisplaced, opaquestate.KindFieldUnsupported, opaquestate.KindRelayOwnerOther,
		opaquestate.KindReasoningPassbackMissing:
		// These are structure, routing or compatibility errors. A location
		// here does not provide permission to delete an opaque item.
	default:
		result.ClientRetry = opaquestate.RetryTerminal
	}

	candidates, items := inspectOpaqueDispatch(in, result.Family, result.Kind, evidence)
	if result.Form != opaquestate.FormRelayRedacted {
		result.verifyLocation(sent, candidates, evidence)
	}
	if result.Family.IsZero() {
		result.Family = opaquestate.FamilyOtherEncrypted
		if candidates.count > 0 && !candidates.mixedFamilies {
			result.Family = candidates.sole.family
		}
	}
	return result, p, items
}

func (r *OpaqueStateRejection) verifyLocation(sent opaquestate.DispatchBody, candidates opaqueCandidates, evidence opaquestate.ErrorEvidence) {
	r.Locator = opaquestate.SourceLocator(opaquestate.LocatorNone)
	if sent.IsZero() || !candidates.valid || candidates.ambiguous {
		return
	}
	selected, form, source := candidates.selectLocation()
	named := evidence.NamedItem()
	family := r.Family
	if !selected.family.IsZero() {
		family = selected.family
	}
	index, _, _ := opaqueEvidenceLocation(evidence)
	if source == opaquestate.LocatorNamedID && !named.IsZero() {
		if ev, ok := opaquestate.VerifyNamedID(sent, family, named, index); ok {
			r.Form, r.Family, r.Locator = form, family, ev.Locator()
			// The classifier has no turn census. Only families whose
			// replaceability depends entirely on the dispatch are eligible.
			switch family {
			case opaquestate.FamilyReasoning, opaquestate.FamilyGrokReasoning, opaquestate.FamilyCompaction:
				if r.Kind == opaquestate.KindCiphertextUnverifiable && r.Takeover && opaquestate.Replaceable(ev, opaquestate.ProtectedCounts{}) {
					r.Permission = opaquestate.PermissionPersistent
				}
			}
			return
		}
		// A copied body can still verify an independently named index.
		if !index.IsZero() {
			source = opaquestate.LocatorNamedIndex
		}
	}
	if source == opaquestate.LocatorNamedIndex {
		if index.IsZero() {
			index, _ = opaquestate.NewLocationCandidate(selected.position, selected.indices[:selected.depth]...)
		}
		verify := index.Verify
		if r.Kind == opaquestate.KindThinkingMissing {
			verify = index.VerifyMissing
		}
		if locator, ok := verify(sent, family); ok {
			r.Form, r.Family, r.Locator = opaquestate.FormNamedIndex, family, locator
		}
		return
	}
	if candidates.hasPosition {
		return
	}
	if family.IsZero() || family == opaquestate.FamilyOtherEncrypted {
		if candidates.count > 0 && !candidates.mixedFamilies {
			family = candidates.sole.family
		}
	}
	if locator, ok := opaquestate.SoleCandidate(sent, family, named); ok {
		r.Form, r.Family, r.Locator = opaquestate.FormSoleCandidate, family, locator
	} else if locator.Source() == opaquestate.LocatorUnmatchedName {
		r.Family, r.Locator = family, locator
	}
}

func opaqueErrorClass(in OpaqueStateRejectionInput, p opaquestate.ErrorProjection, evidence opaquestate.ErrorEvidence) (opaquestate.Kind, opaquestate.Family) {
	switch p.Code {
	case opaquestate.CodeThinkingSignatureInvalid:
		if in.MessagesProtocol {
			return opaquestate.KindSignatureInvalid, opaquestate.FamilyClaudeThinking
		}
		return opaquestate.KindCiphertextUnverifiable, opaquestate.FamilyReasoning
	case opaquestate.CodeInvalidCompaction, opaquestate.CodeCompactionDecodeError:
		if in.Platform == opaquestate.PlatformGrok {
			return opaquestate.KindCiphertextUnverifiable, opaquestate.FamilyGrokReasoning
		}
		return opaquestate.KindCiphertextUnverifiable, opaquestate.FamilyCompaction
	case opaquestate.CodePreviousResponseNotFound:
		return opaquestate.KindContinuationMissing, opaquestate.FamilyUpstreamContinuationExpired
	case opaquestate.CodeRelayOwnerRateLimited, opaquestate.CodeRelayOwnerOverloaded, opaquestate.CodeRelayOwnerOther:
		return p.Code.Kind(in.MessagesProtocol), opaquestate.FamilyRelayState
	}
	switch strings.ToLower(strings.TrimSpace(evidence.Code)) {
	case "previous_response_owner_mismatch":
		return opaquestate.KindContinuationMissing, opaquestate.FamilyContinuationOwnerMismatch
	case "http_continuation_unsupported":
		return opaquestate.KindContinuationMissing, opaquestate.FamilyHTTPContinuationUnsupported
	case "tool_output_missing_call_id":
		return opaquestate.KindStructureDependency, opaquestate.FamilyToolOutputMissingCallID
	case "upstream_continuation_expired":
		return opaquestate.KindContinuationMissing, opaquestate.FamilyUpstreamContinuationExpired
	case "client_tool_continuation_unavailable":
		return opaquestate.KindContinuationMissing, opaquestate.FamilyRelayState
	}

	kind, family := p.Code.Kind(in.MessagesProtocol), p.Message.Template.Family()
	// An exact code supplies the kind. A compatible sentence can give it a
	// more specific family and location.
	switch {
	case !kind.IsZero():
		if p.Message.Template.Kind() != kind {
			family = opaquestate.Family{}
		}
	case !p.Message.Template.Kind().IsZero():
		kind = p.Message.Template.Kind()
	default:
		return opaquestate.KindNone, opaquestate.Family{}
	}
	if kind == opaquestate.KindCiphertextUnverifiable &&
		(family.IsZero() || p.Message.Template == opaquestate.TemplateItemNotVerified || p.Message.Template == opaquestate.TemplateItemIDMismatch) {
		// The generic verification sentence can refer to several item types.
		// A typed name narrows the candidates but never proves a location.
		family = opaqueItemNameFamily(evidence.ItemID, in.Platform)
	}
	return kind, family
}

func opaqueItemNameFamily(id string, platform opaquestate.Platform) opaquestate.Family {
	switch {
	case strings.HasPrefix(id, "rs_"):
		if platform == opaquestate.PlatformGrok {
			return opaquestate.FamilyGrokReasoning
		}
		return opaquestate.FamilyReasoning
	case strings.HasPrefix(id, "cmp_"):
		return opaquestate.FamilyCompaction
	case strings.HasPrefix(id, "amsg_"):
		return opaquestate.FamilyAgentMessage
	default:
		return opaquestate.Family{}
	}
}

// Exclusions at either boundary win over opaque-state evidence at any layer.
func opaqueErrorExcluded(p opaquestate.ErrorProjection, e opaquestate.ErrorEvidence) bool {
	if e.AmbiguousEnvelope || opaqueAccountErrorType(p.Frame) || p.Message.Template == opaquestate.TemplateRequestSignature ||
		opaqueLayerExcluded(e.Code, e.Type, e.Status, e.Message) {
		return true
	}
	for _, outer := range e.Outer {
		message := strings.TrimSpace(outer.Message)
		if strings.HasPrefix(message, "{") || strings.HasPrefix(message, "[") {
			message = "" // text is interpreted at the decoded inner layer
		}
		if opaqueLayerExcluded(outer.Code, outer.Type, outer.Status, message) {
			return true
		}
	}
	return false
}

func opaqueLayerExcluded(rawCode, rawType, rawStatus, message string) bool {
	if opaqueAccountErrorType(opaquestate.ParseErrorType(rawType)) {
		return true
	}
	switch opaquestate.ParseRPCStatus(rawStatus) {
	case opaquestate.RPCUnauthenticated, opaquestate.RPCPermissionDenied, opaquestate.RPCResourceExhausted:
		return true
	}
	code := strings.ToLower(strings.TrimSpace(rawCode))
	switch code {
	case "context_window_exceeded", "invalid_prompt", "cyber_policy_violation", "request_check_blocked",
		"unauthenticated", "authentication_error", "permission_denied", "unauthorized", "invalid_token",
		"billing_error", "quota_exceeded", "signaturedoesnotmatch", "invalidsignatureexception":
		return true
	}
	known, _ := opaquestate.ParseErrorCode(code)
	msg := strings.ToLower(message)
	return opaquestate.IsRequestSignatureAssertion(message) ||
		known.Kind(false) == opaquestate.KindNone || contentPolicyCode(code, strings.ToLower(strings.TrimSpace(rawType)), "") ||
		contentPolicyText(http.StatusBadRequest, msg, msg) || strings.Contains(msg, "maximum context length")
}

func opaqueAccountErrorType(t opaquestate.ErrorType) bool {
	switch t {
	case opaquestate.TypeAuthenticationError, opaquestate.TypePermissionError, opaquestate.TypeBillingError,
		opaquestate.TypeInsufficientQuota, opaquestate.TypeRateLimitError:
		return true
	default:
		return false
	}
}

func opaqueUnknownKeywords(k opaquestate.KeywordSet) bool {
	return k.Has(opaquestate.KeywordEncrypted) || k.Has(opaquestate.KeywordSignature) || k.Has(opaquestate.KeywordThought)
}
