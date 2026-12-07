package opaquestate

// This file declares every enumerated value an observation record can carry.
// Wire names are final: they appear in stored JSON, events and queries.

// SchemaVersion is the "v" field of a record.
const SchemaVersion = 1

// Category is a class of opaque content counted in requests and dispatches.
type Category struct {
	_ tag[Category]
	enum
}

var (
	CategoryReasoning         = Category{enum: enum{"reasoning"}}          // OpenAI/Codex top-level reasoning item with encrypted_content
	CategoryCompaction        = Category{enum: enum{"compaction"}}         // compaction and compaction_summary items
	CategoryContextCompaction = Category{enum: enum{"context_compaction"}} // context_compaction items with non-empty encrypted_content only
	CategoryAgentMessage      = Category{enum: enum{"agent_message"}}      // encrypted parts of collaboration agent_message content
	CategoryFunctionOutput    = Category{enum: enum{"function_output"}}    // encrypted parts of function_call_output output
	CategoryCollabCall        = Category{enum: enum{"collab_call"}}        // encrypted collaboration function_call content and arguments
	CategoryOtherEncrypted    = Category{enum: enum{"other_encrypted"}}    // encrypted parts in any other container (custom_tool_call_output, message content, ...)
	CategoryClaudeThinking    = Category{enum: enum{"claude_thinking"}}    // Claude thinking blocks with a signature
	CategoryClaudeRedacted    = Category{enum: enum{"claude_redacted"}}    // Claude redacted_thinking blocks
	CategoryClaudeSearch      = Category{enum: enum{"claude_search"}}      // Anthropic search result ciphertext
	CategoryGeminiSignature   = Category{enum: enum{"gemini_signature"}}   // Gemini parts carrying thoughtSignature
	CategoryGrokReasoning     = Category{enum: enum{"grok_reasoning"}}     // xAI encrypted reasoning
)

var categories = newRegistry(CategoryReasoning, CategoryCompaction, CategoryContextCompaction,
	CategoryAgentMessage, CategoryFunctionOutput, CategoryCollabCall, CategoryOtherEncrypted,
	CategoryClaudeThinking, CategoryClaudeRedacted, CategoryClaudeSearch, CategoryGeminiSignature,
	CategoryGrokReasoning)

func (c Category) ordinal() int               { return categories.ordinal(c) }
func (Category) countKeys() []string          { return categories.names() }
func Categories() []Category                  { return categories.list() }
func ParseCategory(s string) (Category, bool) { return categories.parse(s) }

// CategoryCounts counts opaque items per Category.
type CategoryCounts = Counts[Category]

// ProtectedSlot is a kind of irreplaceable content.
type ProtectedSlot struct {
	_ tag[ProtectedSlot]
	enum
}

var (
	ProtectedCheckpoint  = ProtectedSlot{enum: enum{"checkpoint"}}   // the only compaction checkpoint and its required companions
	ProtectedCurrentTask = ProtectedSlot{enum: enum{"current_task"}} // a sub-agent's current task
)

var protectedSlots = newRegistry(ProtectedCheckpoint, ProtectedCurrentTask)

func (p ProtectedSlot) ordinal() int                    { return protectedSlots.ordinal(p) }
func (ProtectedSlot) countKeys() []string               { return protectedSlots.names() }
func ProtectedSlots() []ProtectedSlot                   { return protectedSlots.list() }
func ParseProtectedSlot(s string) (ProtectedSlot, bool) { return protectedSlots.parse(s) }

// ProtectedCounts counts protected slots per kind.
type ProtectedCounts = Counts[ProtectedSlot]

// RecordState says how complete a record is.
type RecordState struct {
	_ tag[RecordState]
	enum
}

var (
	RecordComplete  = RecordState{enum: enum{"complete"}}
	RecordSampled   = RecordState{enum: enum{"sampled"}}
	RecordTruncated = RecordState{enum: enum{"truncated"}} // a limit dropped entries or capped a count
	RecordUnknown   = RecordState{enum: enum{"unknown"}}
)

var recordStates = newRegistry(RecordComplete, RecordSampled, RecordTruncated, RecordUnknown)

func RecordStates() []RecordState                   { return recordStates.list() }
func ParseRecordState(s string) (RecordState, bool) { return recordStates.parse(s) }

// SentState says whether a dispatch reached the upstream.
type SentState struct {
	_ tag[SentState]
	enum
}

var (
	SentYes       = SentState{enum: enum{"yes"}}
	SentUncertain = SentState{enum: enum{"uncertain"}} // writing started but receipt cannot be confirmed
)

var sentStates = newRegistry(SentYes, SentUncertain)

func SentStates() []SentState                   { return sentStates.list() }
func ParseSentState(s string) (SentState, bool) { return sentStates.parse(s) }

// StreamStatus is the in-stream terminal status, separate from the HTTP status.
// The zero value is written as null (no stream terminal observed).
type StreamStatus struct {
	_ tag[StreamStatus]
	enum
}

var (
	StreamCompleted  = StreamStatus{enum: enum{"completed"}}
	StreamFailed     = StreamStatus{enum: enum{"failed"}}
	StreamIncomplete = StreamStatus{enum: enum{"incomplete"}}
	StreamError      = StreamStatus{enum: enum{"error"}}
)

var streamStatuses = newRegistry(StreamCompleted, StreamFailed, StreamIncomplete, StreamError)

func StreamStatuses() []StreamStatus                  { return streamStatuses.list() }
func ParseStreamStatus(s string) (StreamStatus, bool) { return streamStatuses.parse(s) }

// DispatchOutcome is how one dispatch ended.
type DispatchOutcome struct {
	_ tag[DispatchOutcome]
	enum
}

var (
	OutcomeOK                 = DispatchOutcome{enum: enum{"ok"}}
	OutcomeRejected           = DispatchOutcome{enum: enum{"rejected"}}       // a classified opaque-state rejection
	OutcomeUpstreamError      = DispatchOutcome{enum: enum{"upstream_error"}} // any other upstream error
	OutcomeFirstOutputTimeout = DispatchOutcome{enum: enum{"first_output_timeout"}}
	OutcomeStallTimeout       = DispatchOutcome{enum: enum{"stall_timeout"}}
	OutcomeTransportError     = DispatchOutcome{enum: enum{"transport_error"}}
	OutcomeCanceled           = DispatchOutcome{enum: enum{"canceled"}}
	OutcomeUnknown            = DispatchOutcome{enum: enum{"unknown"}}
)

var dispatchOutcomes = newRegistry(OutcomeOK, OutcomeRejected, OutcomeUpstreamError,
	OutcomeFirstOutputTimeout, OutcomeStallTimeout, OutcomeTransportError, OutcomeCanceled, OutcomeUnknown)

func DispatchOutcomes() []DispatchOutcome                   { return dispatchOutcomes.list() }
func ParseDispatchOutcome(s string) (DispatchOutcome, bool) { return dispatchOutcomes.parse(s) }

// Delivery is what the client had received.
type Delivery struct {
	_ tag[Delivery]
	enum
}

var (
	DeliveryNone             = Delivery{enum: enum{"none"}}              // HTTP headers not committed
	DeliveryHeadersCommitted = Delivery{enum: enum{"headers_committed"}} // headers (or keepalive) written, no semantic output
	DeliverySemanticOutput   = Delivery{enum: enum{"semantic_output"}}   // text, tool arguments, reasoning or an unknown event delivered
	DeliveryCompleted        = Delivery{enum: enum{"completed"}}         // the protocol terminal was delivered
)

var deliveries = newRegistry(DeliveryNone, DeliveryHeadersCommitted, DeliverySemanticOutput, DeliveryCompleted)

func Deliveries() []Delivery                  { return deliveries.list() }
func ParseDelivery(s string) (Delivery, bool) { return deliveries.parse(s) }

// Platform is the upstream platform family of a rejection.
type Platform struct {
	_ tag[Platform]
	enum
}

var (
	PlatformOpenAI      = Platform{enum: enum{"openai"}}
	PlatformAnthropic   = Platform{enum: enum{"anthropic"}}
	PlatformGemini      = Platform{enum: enum{"gemini"}}
	PlatformAntigravity = Platform{enum: enum{"antigravity"}}
	PlatformGrok        = Platform{enum: enum{"grok"}}
	PlatformOther       = Platform{enum: enum{"other"}}
)

var platforms = newRegistry(PlatformOpenAI, PlatformAnthropic, PlatformGemini, PlatformAntigravity, PlatformGrok, PlatformOther)

func Platforms() []Platform { return platforms.list() }

// ParsePlatform maps a platform name; an unknown non-empty name is
// PlatformOther and the empty name is the zero value.
func ParsePlatform(s string) Platform {
	if s == "" {
		return Platform{}
	}
	if p, ok := platforms.parse(s); ok {
		return p
	}
	return PlatformOther
}

// Carrier is how a rejection reached the gateway.
type Carrier struct {
	_ tag[Carrier]
	enum
}

var (
	CarrierHTTP       = Carrier{enum: enum{"http"}}        // non-2xx HTTP response
	CarrierJSONFailed = Carrier{enum: enum{"json_failed"}} // HTTP 200 with status=failed
	CarrierSSEFailed  = Carrier{enum: enum{"sse_failed"}}  // SSE response.failed
	CarrierSSEError   = Carrier{enum: enum{"sse_error"}}   // SSE error event
	CarrierWSError    = Carrier{enum: enum{"ws_error"}}    // WebSocket error frame
	CarrierWSFailed   = Carrier{enum: enum{"ws_failed"}}   // WebSocket response.failed
	CarrierBridge     = Carrier{enum: enum{"bridge"}}      // a protocol bridge's own failure path
)

var carriers = newRegistry(CarrierHTTP, CarrierJSONFailed, CarrierSSEFailed, CarrierSSEError, CarrierWSError, CarrierWSFailed, CarrierBridge)

func Carriers() []Carrier                   { return carriers.list() }
func ParseCarrier(s string) (Carrier, bool) { return carriers.parse(s) }

// Kind is the classified kind of an opaque-state rejection.
type Kind struct {
	_ tag[Kind]
	enum
}

var (
	KindCiphertextUnverifiable   = Kind{enum: enum{"ciphertext_unverifiable"}}
	KindSignatureInvalid         = Kind{enum: enum{"signature_invalid"}}
	KindPrefixMismatch           = Kind{enum: enum{"prefix_mismatch"}}
	KindBlocksModified           = Kind{enum: enum{"blocks_modified"}}
	KindThinkingMissing          = Kind{enum: enum{"thinking_missing"}}
	KindFieldMisplaced           = Kind{enum: enum{"field_misplaced"}}
	KindFieldUnsupported         = Kind{enum: enum{"field_unsupported"}}
	KindContinuationMissing      = Kind{enum: enum{"continuation_missing"}}
	KindItemMissing              = Kind{enum: enum{"item_missing"}}
	KindResourceMismatch         = Kind{enum: enum{"resource_mismatch"}}
	KindStructureDependency      = Kind{enum: enum{"structure_dependency"}}
	KindRelayOwnerBusy           = Kind{enum: enum{"relay_owner_busy"}}
	KindRelayOwnerOther          = Kind{enum: enum{"relay_owner_other"}}
	KindRelayRedacted            = Kind{enum: enum{"relay_redacted"}}
	KindReasoningPassbackMissing = Kind{enum: enum{"reasoning_passback_missing"}}
	KindNone                     = Kind{enum: enum{"none"}}
	// KindUnconfirmed: the gateway acted on the response as a rejection (a
	// broad built-in or operator-configured pattern matched) but the error
	// confirms none of the classified kinds above. Never a vendor diagnosis.
	KindUnconfirmed = Kind{enum: enum{"unconfirmed"}}
)

var kinds = newRegistry(KindCiphertextUnverifiable, KindSignatureInvalid, KindPrefixMismatch,
	KindBlocksModified, KindThinkingMissing, KindFieldMisplaced, KindFieldUnsupported,
	KindContinuationMissing, KindItemMissing, KindResourceMismatch, KindStructureDependency,
	KindRelayOwnerBusy, KindRelayOwnerOther, KindRelayRedacted, KindReasoningPassbackMissing, KindNone, KindUnconfirmed)

func Kinds() []Kind                   { return kinds.list() }
func ParseKind(s string) (Kind, bool) { return kinds.parse(s) }

// Family is the content family a rejection or action concerns. The first ten
// match resilience.StateFamily.
type Family struct {
	_ tag[Family]
	enum
}

var (
	FamilyReasoning                   = Family{enum: enum{"reasoning"}}
	FamilyAgentMessage                = Family{enum: enum{"agent_message"}}
	FamilyFunctionOutput              = Family{enum: enum{"function_output"}}
	FamilyConversationInvalid         = Family{enum: enum{"conversation_invalid"}}
	FamilyRelayState                  = Family{enum: enum{"relay_state"}}
	FamilyContinuationOwnerMismatch   = Family{enum: enum{"continuation_owner_mismatch"}}
	FamilyHTTPContinuationUnsupported = Family{enum: enum{"http_continuation_unsupported"}}
	FamilyToolOutputMissingCallID     = Family{enum: enum{"tool_output_missing_call_id"}}
	FamilyUpstreamContinuationExpired = Family{enum: enum{"upstream_continuation_expired"}}
	FamilyOtherEncrypted              = Family{enum: enum{"other_encrypted"}}
	FamilyCompaction                  = Family{enum: enum{"compaction"}}
	FamilyCollabCall                  = Family{enum: enum{"collab_call"}}
	FamilyClaudeThinking              = Family{enum: enum{"claude_thinking"}}
	FamilyClaudeSearch                = Family{enum: enum{"claude_search"}}
	FamilyGeminiSignature             = Family{enum: enum{"gemini_signature"}}
	FamilyGrokReasoning               = Family{enum: enum{"grok_reasoning"}}
)

var families = newRegistry(FamilyReasoning, FamilyAgentMessage, FamilyFunctionOutput,
	FamilyConversationInvalid, FamilyRelayState, FamilyContinuationOwnerMismatch,
	FamilyHTTPContinuationUnsupported, FamilyToolOutputMissingCallID, FamilyUpstreamContinuationExpired,
	FamilyOtherEncrypted, FamilyCompaction, FamilyCollabCall, FamilyClaudeThinking, FamilyClaudeSearch,
	FamilyGeminiSignature, FamilyGrokReasoning)

func Families() []Family                  { return families.list() }
func ParseFamily(s string) (Family, bool) { return families.parse(s) }

// Form is the form of the evidence that classified a rejection.
type Form struct {
	_ tag[Form]
	enum
}

var (
	FormNamedID        = Form{enum: enum{"named_id"}}        // structured code or anchored sentence naming an item ID in the dispatch
	FormNamedIndex     = Form{enum: enum{"named_index"}}     // ... naming an index of a type-compatible item
	FormSoleCandidate  = Form{enum: enum{"sole_candidate"}}  // ... with one candidate only (or a named ID absent from the dispatch)
	FormMultiUnlocated = Form{enum: enum{"multi_unlocated"}} // ... with several candidates and no location
	FormRelayRedacted  = Form{enum: enum{"relay_redacted"}}  // a relay's redacted wording
	FormWrappedOnly    = Form{enum: enum{"wrapped_only"}}    // only a wrapped 400 without code or sentence
	FormStatusOnly     = Form{enum: enum{"status_only"}}     // only a status code
	FormUnrelated      = Form{enum: enum{"unrelated"}}       // not an opaque-state rejection
)

var forms = newRegistry(FormNamedID, FormNamedIndex, FormSoleCandidate, FormMultiUnlocated,
	FormRelayRedacted, FormWrappedOnly, FormStatusOnly, FormUnrelated)

func Forms() []Form                   { return forms.list() }
func ParseForm(s string) (Form, bool) { return forms.parse(s) }

// LocatorSource says how the rejected item was located in the dispatch body.
type LocatorSource struct {
	_ tag[LocatorSource]
	enum
}

var (
	LocatorNamedID       = LocatorSource{enum: enum{"named_id"}}       // the error's item ID equals exactly one item of the dispatch
	LocatorNamedIndex    = LocatorSource{enum: enum{"named_index"}}    // the error's index points at a type-compatible item
	LocatorSoleCandidate = LocatorSource{enum: enum{"sole_candidate"}} // fallback: the only candidate of its family
	LocatorUnmatchedName = LocatorSource{enum: enum{"unmatched_name"}} // a named ID absent from the dispatch, then the fallback
	LocatorNone          = LocatorSource{enum: enum{"none"}}
)

var locatorSources = newRegistry(LocatorNamedID, LocatorNamedIndex, LocatorSoleCandidate, LocatorUnmatchedName, LocatorNone)

func LocatorSources() []LocatorSource                   { return locatorSources.list() }
func ParseLocatorSource(s string) (LocatorSource, bool) { return locatorSources.parse(s) }

// Learnable reports whether this source may write persistent negative
// evidence: named_id only, and only through NegativeEvidence (VerifyNamedID).
// A named index proves the position, not which item the upstream meant.
func (s LocatorSource) Learnable() bool { return s == LocatorNamedID }

// Position is the type of a structural position in a request body.
type Position struct {
	_ tag[Position]
	enum
}

var (
	PositionInputItem      = Position{enum: enum{"input_item"}}      // input[i] (optionally input[i].content[j])
	PositionMessageContent = Position{enum: enum{"message_content"}} // messages.{i}.content.{j}
	PositionContentBlock   = Position{enum: enum{"content_block"}}   // "N. content block" ordinal
	PositionGeminiPart     = Position{enum: enum{"gemini_part"}}     // contents[i].parts[j]
	PositionItemDigest     = Position{enum: enum{"item_digest"}}     // only a domain-separated item ID digest
	PositionNone           = Position{enum: enum{"none"}}
)

var positions = newRegistry(PositionInputItem, PositionMessageContent, PositionContentBlock,
	PositionGeminiPart, PositionItemDigest, PositionNone)

func Positions() []Position                   { return positions.list() }
func ParsePosition(s string) (Position, bool) { return positions.parse(s) }

// Permission is what a classified rejection authorizes.
type Permission struct {
	_ tag[Permission]
	enum
}

var (
	PermissionNone          = Permission{enum: enum{"none"}}
	PermissionRequestScoped = Permission{enum: enum{"request_scoped"}}
	PermissionPersistent    = Permission{enum: enum{"persistent"}}
)

var permissions = newRegistry(PermissionNone, PermissionRequestScoped, PermissionPersistent)

func Permissions() []Permission                   { return permissions.list() }
func ParsePermission(s string) (Permission, bool) { return permissions.parse(s) }

// Attribution says whom a rejection is charged to.
type Attribution struct {
	_ tag[Attribution]
	enum
}

var (
	AttributionRequestScoped = Attribution{enum: enum{"request_scoped"}} // not an account fault
	AttributionAccount       = Attribution{enum: enum{"account"}}        // the existing classification applies
	AttributionUnknown       = Attribution{enum: enum{"unknown"}}
)

var attributions = newRegistry(AttributionRequestScoped, AttributionAccount, AttributionUnknown)

func Attributions() []Attribution                   { return attributions.list() }
func ParseAttribution(s string) (Attribution, bool) { return attributions.parse(s) }

// ClientRetry is the retry advice for the client.
type ClientRetry struct {
	_ tag[ClientRetry]
	enum
}

var (
	RetryTerminal     = ClientRetry{enum: enum{"terminal"}}
	RetryAfter        = ClientRetry{enum: enum{"after"}} // with RetryAfterSeconds
	RetryClientReplay = ClientRetry{enum: enum{"client_replay"}}
	RetryOriginal     = ClientRetry{enum: enum{"original"}}
)

var clientRetries = newRegistry(RetryTerminal, RetryAfter, RetryClientReplay, RetryOriginal)

func ClientRetries() []ClientRetry                  { return clientRetries.list() }
func ParseClientRetry(s string) (ClientRetry, bool) { return clientRetries.parse(s) }

// ActionScope is the extent of an action.
type ActionScope struct {
	_ tag[ActionScope]
	enum
}

var (
	ScopeItem    = ActionScope{enum: enum{"item"}}
	ScopeFamily  = ActionScope{enum: enum{"family"}}
	ScopeRequest = ActionScope{enum: enum{"request"}}
)

var actionScopes = newRegistry(ScopeItem, ScopeFamily, ScopeRequest)

func ActionScopes() []ActionScope                   { return actionScopes.list() }
func ParseActionScope(s string) (ActionScope, bool) { return actionScopes.parse(s) }

// NoticeCarrier is how a compaction notice reached the client.
type NoticeCarrier struct {
	_ tag[NoticeCarrier]
	enum
}

var (
	NoticeHTTP   = NoticeCarrier{enum: enum{"http"}}   // HTTP 400 before headers were committed
	NoticeStream = NoticeCarrier{enum: enum{"stream"}} // response.failed in a committed stream
)

var noticeCarriers = newRegistry(NoticeHTTP, NoticeStream)

func NoticeCarriers() []NoticeCarrier                   { return noticeCarriers.list() }
func ParseNoticeCarrier(s string) (NoticeCarrier, bool) { return noticeCarriers.parse(s) }

// ActionReason refines an action. Each action accepts only the reasons listed
// in actionReasons (actions.go).
type ActionReason struct {
	_ tag[ActionReason]
	enum
}

var (
	// compaction_notice
	ReasonFirst             = ActionReason{enum: enum{"first"}}
	ReasonStateUnreadable   = ActionReason{enum: enum{"state_unreadable"}}
	ReasonStreamPending     = ActionReason{enum: enum{"stream_pending"}}
	ReasonOmitNotAdmissible = ActionReason{enum: enum{"omit_not_admissible"}}
	// grok_compact_as_upstream and grok_compact_nonterminal
	ReasonUpstreamFailed     = ActionReason{enum: enum{"upstream_failed"}}
	ReasonUpstreamIncomplete = ActionReason{enum: enum{"upstream_incomplete"}}
	ReasonMissingStatus      = ActionReason{enum: enum{"missing_status"}}
	ReasonNoArtifact         = ActionReason{enum: enum{"no_artifact"}}
	// compact_supplement_refused
	ReasonMultipleCandidates = ActionReason{enum: enum{"multiple_candidates"}}
	ReasonNoCiphertext       = ActionReason{enum: enum{"no_ciphertext"}}
	// budget_locked
	ReasonBehaviorLimit = ActionReason{enum: enum{"behavior_limit"}}
	ReasonGroupShare    = ActionReason{enum: enum{"group_share"}}
	ReasonChildTerminal = ActionReason{enum: enum{"child_terminal"}}
)

var actionReasons = newRegistry(ReasonFirst, ReasonStateUnreadable, ReasonStreamPending,
	ReasonOmitNotAdmissible, ReasonUpstreamFailed, ReasonUpstreamIncomplete, ReasonMissingStatus,
	ReasonNoArtifact, ReasonMultipleCandidates, ReasonNoCiphertext, ReasonBehaviorLimit,
	ReasonGroupShare, ReasonChildTerminal)

func ActionReasons() []ActionReason                   { return actionReasons.list() }
func ParseActionReason(s string) (ActionReason, bool) { return actionReasons.parse(s) }

// GrantPhase says where a lossy action authorized by a grant took effect.
type GrantPhase struct {
	_ tag[GrantPhase]
	enum
}

var (
	GrantPreDelete          = GrantPhase{enum: enum{"pre_delete"}}          // removed before sending
	GrantAttemptUndelivered = GrantPhase{enum: enum{"attempt_undelivered"}} // sent, not delivered
	GrantDelivered          = GrantPhase{enum: enum{"delivered"}}           // sent and fully delivered
)

var grantPhases = newRegistry(GrantPreDelete, GrantAttemptUndelivered, GrantDelivered)

func GrantPhases() []GrantPhase                   { return grantPhases.list() }
func ParseGrantPhase(s string) (GrantPhase, bool) { return grantPhases.parse(s) }

// PreStep is a processing step applied to a dispatch body before sending.
type PreStep struct {
	_ tag[PreStep]
	enum
}

var (
	// Registered protocol normalizations (not lossy).
	PreStoreFalseNormalize        = PreStep{enum: enum{"store_false_normalize"}}
	PreOAuthReasoningIDStrip      = PreStep{enum: enum{"oauth_reasoning_id_strip"}}
	PreModelMap                   = PreStep{enum: enum{"model_map"}}
	PreCollabPlaintextDeclaration = PreStep{enum: enum{"collab_plaintext_declaration"}}
	PreReasoningContentStrip      = PreStep{enum: enum{"reasoning_content_strip"}}
	PreNegativeHitProtectedSkip   = PreStep{enum: enum{"negative_hit_protected_skip"}} // old evidence hit a protected item; not removed
	// Exposure annotation. The existing M3 action or derive step accounts for the edit.
	PreM3LegacyCurrentTask = PreStep{enum: enum{"m3_legacy_current_task"}}
	// Lossy pre-send processing.
	PreNegativeHit                 = PreStep{enum: enum{"negative_hit"}}
	PreM3Derive                    = PreStep{enum: enum{"m3_derive"}}
	PreGeminiSentinelBridge        = PreStep{enum: enum{"gemini_sentinel_bridge"}}
	PreGeminiSentinelNativeUnknown = PreStep{enum: enum{"gemini_sentinel_native_unknown"}}
	PreGeminiUnknownBlockOmit      = PreStep{enum: enum{"gemini_unknown_block_omit"}}
	PreClaudeFirstsendFilter       = PreStep{enum: enum{"claude_firstsend_filter"}}
	PreWebsearchFilter             = PreStep{enum: enum{"websearch_filter"}}
)

var preSteps = newRegistry(PreStoreFalseNormalize, PreOAuthReasoningIDStrip, PreModelMap,
	PreCollabPlaintextDeclaration, PreReasoningContentStrip, PreNegativeHitProtectedSkip,
	PreNegativeHit, PreM3Derive, PreM3LegacyCurrentTask, PreGeminiSentinelBridge, PreGeminiSentinelNativeUnknown,
	PreGeminiUnknownBlockOmit, PreClaudeFirstsendFilter, PreWebsearchFilter)

func (p PreStep) ordinal() int              { return preSteps.ordinal(p) }
func (PreStep) countKeys() []string         { return preSteps.names() }
func PreSteps() []PreStep                   { return preSteps.list() }
func ParsePreStep(s string) (PreStep, bool) { return preSteps.parse(s) }

// Lossy reports whether the step loses content.
func (p PreStep) Lossy() bool {
	switch p {
	case PreNegativeHit, PreM3Derive, PreGeminiSentinelBridge, PreGeminiSentinelNativeUnknown,
		PreGeminiUnknownBlockOmit, PreClaudeFirstsendFilter, PreWebsearchFilter:
		return true
	}
	return false
}

// PreCounts counts pre-send steps.
type PreCounts = Counts[PreStep]

// PlaceholderKind is a gateway placeholder written into a dispatch body.
type PlaceholderKind struct {
	_ tag[PlaceholderKind]
	enum
}

var (
	PlaceholderClaudeRetryText  = PlaceholderKind{enum: enum{"claude_retry_text"}}
	PlaceholderClaudeToolText   = PlaceholderKind{enum: enum{"claude_tool_text"}}
	PlaceholderClaudeFirstsend  = PlaceholderKind{enum: enum{"claude_firstsend"}}
	PlaceholderAssistantRemoved = PlaceholderKind{enum: enum{"assistant_removed"}} // "(assistant content removed)" exits
	PlaceholderWebsearch        = PlaceholderKind{enum: enum{"websearch"}}
	PlaceholderM3               = PlaceholderKind{enum: enum{"m3"}}
)

var placeholderKinds = newRegistry(PlaceholderClaudeRetryText, PlaceholderClaudeToolText,
	PlaceholderClaudeFirstsend, PlaceholderAssistantRemoved, PlaceholderWebsearch, PlaceholderM3)

func (p PlaceholderKind) ordinal() int                      { return placeholderKinds.ordinal(p) }
func (PlaceholderKind) countKeys() []string                 { return placeholderKinds.names() }
func PlaceholderKinds() []PlaceholderKind                   { return placeholderKinds.list() }
func ParsePlaceholderKind(s string) (PlaceholderKind, bool) { return placeholderKinds.parse(s) }

// PlaceholderCounts counts placeholders per kind.
type PlaceholderCounts = Counts[PlaceholderKind]

// ShadowPolicy is a policy evaluated in shadow mode.
type ShadowPolicy struct {
	_ tag[ShadowPolicy]
	enum
}

var (
	PolicyM3Strict                     = ShadowPolicy{enum: enum{"m3_strict"}}
	PolicyClassifier                   = ShadowPolicy{enum: enum{"classifier"}}
	PolicyOriginRetry                  = ShadowPolicy{enum: enum{"origin_retry"}}
	PolicyCompactionOnReject           = ShadowPolicy{enum: enum{"compaction_on_reject"}}
	PolicyCurrentTaskOnReject          = ShadowPolicy{enum: enum{"current_task_on_reject"}}
	PolicyGeminiNativeMissingSignature = ShadowPolicy{enum: enum{"gemini_native_missing_signature"}}
	PolicyGeminiBridgeSentinel         = ShadowPolicy{enum: enum{"gemini_bridge_sentinel"}}
	PolicyGrokCompactFailedStatus      = ShadowPolicy{enum: enum{"grok_compact_failed_status"}}
	PolicyPhysicalDispatchLimit        = ShadowPolicy{enum: enum{"physical_dispatch_limit"}}
)

var shadowPolicies = newRegistry(PolicyM3Strict, PolicyClassifier, PolicyOriginRetry,
	PolicyCompactionOnReject, PolicyCurrentTaskOnReject, PolicyGeminiNativeMissingSignature,
	PolicyGrokCompactFailedStatus, PolicyPhysicalDispatchLimit, PolicyGeminiBridgeSentinel)

func ShadowPolicies() []ShadowPolicy                  { return shadowPolicies.list() }
func ParseShadowPolicy(s string) (ShadowPolicy, bool) { return shadowPolicies.parse(s) }

// Would is what a shadow policy would have done. Counter returns the shadow
// counter name ("would_" + name): an exposure upper bound, not a forecast.
type Would struct {
	_ tag[Would]
	enum
}

var (
	WouldRefuseCheckpoint           = Would{enum: enum{"refuse_checkpoint"}}
	WouldRefuseCurrentTask          = Would{enum: enum{"refuse_current_task"}}
	WouldFailMissingSignatureNative = Would{enum: enum{"fail_missing_signature_native"}}
	WouldFailMissingSignatureBridge = Would{enum: enum{"fail_missing_signature_bridge"}}
	WouldFailGrokCompact            = Would{enum: enum{"fail_grok_compact"}}
	WouldFailM3Strict               = Would{enum: enum{"fail_m3_strict"}}
	WouldNotTrigger                 = Would{enum: enum{"not_trigger"}}
	WouldFailClassifier             = Would{enum: enum{"fail_classifier"}}
	WouldExceedLimitThenSucceed     = Would{enum: enum{"exceed_limit_then_succeed"}}
	WouldOriginRetry                = Would{enum: enum{"origin_retry"}}
	WouldCandidateRetry             = Would{enum: enum{"candidate_retry"}}
	WouldNoAction                   = Would{enum: enum{"no_action"}}
)

var woulds = newRegistry(WouldRefuseCheckpoint, WouldRefuseCurrentTask, WouldFailMissingSignatureNative,
	WouldFailGrokCompact, WouldFailM3Strict, WouldNotTrigger, WouldFailClassifier,
	WouldExceedLimitThenSucceed, WouldOriginRetry, WouldCandidateRetry, WouldNoAction, WouldFailMissingSignatureBridge)

func Woulds() []Would                   { return woulds.list() }
func ParseWould(s string) (Would, bool) { return woulds.parse(s) }

// Counter returns the shadow counter name, e.g. "would_refuse_checkpoint".
func (w Would) Counter() string {
	if w.IsZero() {
		return ""
	}
	return "would_" + w.name
}

// FinalOutcome is the request's terminal outcome.
type FinalOutcome struct {
	_ tag[FinalOutcome]
	enum
}

var (
	FinalCompleted         = FinalOutcome{enum: enum{"completed"}}
	FinalFailed            = FinalOutcome{enum: enum{"failed"}}              // failed before semantic output
	FinalFailedAfterOutput = FinalOutcome{enum: enum{"failed_after_output"}} // failed after semantic output
	FinalCanceled          = FinalOutcome{enum: enum{"canceled"}}
	FinalUnknown           = FinalOutcome{enum: enum{"unknown"}}
)

var finalOutcomes = newRegistry(FinalCompleted, FinalFailed, FinalFailedAfterOutput, FinalCanceled, FinalUnknown)

func FinalOutcomes() []FinalOutcome                   { return finalOutcomes.list() }
func ParseFinalOutcome(s string) (FinalOutcome, bool) { return finalOutcomes.parse(s) }

// Behavior is a protective behavior that the trial stop line counts per group
// (budget keys are behavior x group x hour).
type Behavior struct {
	_ tag[Behavior]
	enum
}

var (
	BehaviorCheckpointProtection         = Behavior{enum: enum{"checkpoint_protection"}}
	BehaviorCurrentTaskProtection        = Behavior{enum: enum{"current_task_protection"}}
	BehaviorRootSlotProtection           = Behavior{enum: enum{"root_slot_protection"}}
	BehaviorGeminiNativeMissingSignature = Behavior{enum: enum{"gemini_native_missing_signature"}}
	BehaviorGeminiBridgeMissingSignature = Behavior{enum: enum{"gemini_bridge_missing_signature"}}
	BehaviorGeminiCorruptedSignature     = Behavior{enum: enum{"gemini_corrupted_signature"}}
	BehaviorGrokCompactTerminal          = Behavior{enum: enum{"grok_compact_terminal"}}
	BehaviorClaudeLateSignature          = Behavior{enum: enum{"claude_late_signature"}}
)

var behaviors = newRegistry(BehaviorCheckpointProtection, BehaviorCurrentTaskProtection,
	BehaviorRootSlotProtection, BehaviorGeminiNativeMissingSignature, BehaviorGeminiBridgeMissingSignature,
	BehaviorGeminiCorruptedSignature, BehaviorGrokCompactTerminal, BehaviorClaudeLateSignature)

func Behaviors() []Behavior                   { return behaviors.list() }
func ParseBehavior(s string) (Behavior, bool) { return behaviors.parse(s) }

// ChildTerminal reports whether terminals of this behavior count against the
// per-group sub-agent terminal line instead of the per-behavior line.
func (b Behavior) ChildTerminal() bool { return b == BehaviorCurrentTaskProtection }

// SessionSource is where the session key of a request came from.
type SessionSource struct {
	_ tag[SessionSource]
	enum
}

var (
	SessionHeader      = SessionSource{enum: enum{"header"}}       // explicit session header
	SessionBodyKey     = SessionSource{enum: enum{"body_key"}}     // session key in the request body; not proof of a session
	SessionContentSeed = SessionSource{enum: enum{"content_seed"}} // derived from content; not proof of a session
	SessionFallback    = SessionSource{enum: enum{"fallback"}}     // fallback key; not proof of a session
	SessionNone        = SessionSource{enum: enum{"none"}}
	// SessionParentResponse: the key was seeded from the request's
	// previous-response ID. It names the parent response, which proves
	// neither the same session nor a retry of the same turn.
	SessionParentResponse = SessionSource{enum: enum{"parent_response"}}
	// SessionUnknown: the entry did not report which branch chose its key.
	SessionUnknown = SessionSource{enum: enum{"unknown"}}
)

var sessionSources = newRegistry(SessionHeader, SessionBodyKey, SessionContentSeed, SessionFallback, SessionNone,
	SessionParentResponse, SessionUnknown)

func SessionSources() []SessionSource                   { return sessionSources.list() }
func ParseSessionSource(s string) (SessionSource, bool) { return sessionSources.parse(s) }

// Trusted reports whether the source is evidence of a real client session:
// only a session the client named explicitly in a request header. A key
// found in the body (a cache key, a user ID, a parent response ID) or
// derived from it is not.
func (s SessionSource) Trusted() bool { return s == SessionHeader }

// Bucket is a session's bucket for an experiment switch or protective default.
type Bucket struct {
	_ tag[Bucket]
	enum
}

var (
	BucketTrial   = Bucket{enum: enum{"trial"}}   // the configured value applies
	BucketControl = Bucket{enum: enum{"control"}} // concurrent control: the previous behavior applies
	BucketHoldout = Bucket{enum: enum{"holdout"}} // protective default held out: the previous behavior applies
)

var buckets = newRegistry(BucketTrial, BucketControl, BucketHoldout)

func Buckets() []Bucket                   { return buckets.list() }
func ParseBucket(s string) (Bucket, bool) { return buckets.parse(s) }

// LateStage is a stage of the late Claude signature recovery funnel.
type LateStage struct {
	_ tag[LateStage]
	enum
}

var (
	LateEligible   = LateStage{enum: enum{"eligible"}}
	LatePrepared   = LateStage{enum: enum{"prepared"}}
	LateSent       = LateStage{enum: enum{"sent"}}
	LateFailed     = LateStage{enum: enum{"failed"}}
	LateDelivered  = LateStage{enum: enum{"delivered"}}
	LateCanceled   = LateStage{enum: enum{"canceled"}}
	LateIneligible = LateStage{enum: enum{"ineligible"}}
)

var lateStages = newRegistry(LateEligible, LatePrepared, LateSent, LateDelivered, LateCanceled, LateIneligible, LateFailed)

func LateStages() []LateStage                   { return lateStages.list() }
func ParseLateStage(s string) (LateStage, bool) { return lateStages.parse(s) }

// LateSkip explains why recovery did not advance past the recorded stage.
type LateSkip struct {
	_ tag[LateSkip]
	enum
}

var (
	LateSkipEarly            = LateSkip{enum: enum{"early"}}       // arrived within the fixed retry window
	LateSkipClockFixed       = LateSkip{enum: enum{"clock_fixed"}} // fixed clock configured or control bucket
	LateSkipNoBudget         = LateSkip{enum: enum{"no_budget"}}
	LateSkipCustomPattern    = LateSkip{enum: enum{"custom_pattern"}} // matched an account keyword only
	LateSkipAuthExcluded     = LateSkip{enum: enum{"auth_excluded"}}  // authentication or request signature error
	LateSkipAlreadyUsed      = LateSkip{enum: enum{"already_used"}}
	LateSkipNotReplayable    = LateSkip{enum: enum{"not_replayable"}}
	LateSkipBodyUnchanged    = LateSkip{enum: enum{"body_unchanged"}}
	LateSkipCanceled         = LateSkip{enum: enum{"canceled"}}
	LateSkipOutputDelivered  = LateSkip{enum: enum{"output_delivered"}}
	LateSkipInsufficientTime = LateSkip{enum: enum{"insufficient_time"}}
)

var lateSkips = newRegistry(LateSkipEarly, LateSkipClockFixed, LateSkipNoBudget, LateSkipCustomPattern,
	LateSkipAuthExcluded, LateSkipAlreadyUsed, LateSkipNotReplayable, LateSkipBodyUnchanged,
	LateSkipCanceled, LateSkipOutputDelivered, LateSkipInsufficientTime)

func LateSkips() []LateSkip                   { return lateSkips.list() }
func ParseLateSkip(s string) (LateSkip, bool) { return lateSkips.parse(s) }

// OriginProof is the strength of the evidence for a rejected item's origin.
type OriginProof struct {
	_ tag[OriginProof]
	enum
}

var (
	ProofVerifiedOrigin = OriginProof{enum: enum{"verified_origin"}} // unique delivery evidence; account and credential verifiable
	ProofPriorDispatch  = OriginProof{enum: enum{"prior_dispatch"}}  // dispatched earlier in this request (weak)
	ProofStickyOwner    = OriginProof{enum: enum{"sticky_owner"}}    // session's sticky owner (weak)
	ProofCollabConsumer = OriginProof{enum: enum{"collab_consumer"}} // a collaboration record consumed it (weak)
	ProofObservedHint   = OriginProof{enum: enum{"observed_hint"}}   // observed-ownership ledger hint (weak)
	ProofNone           = OriginProof{enum: enum{"none"}}
)

var originProofs = newRegistry(ProofVerifiedOrigin, ProofPriorDispatch, ProofStickyOwner,
	ProofCollabConsumer, ProofObservedHint, ProofNone)

func OriginProofs() []OriginProof                   { return originProofs.list() }
func ParseOriginProof(s string) (OriginProof, bool) { return originProofs.parse(s) }

// PlaintextClass classifies an entry request for collaboration plaintext coverage.
type PlaintextClass struct {
	_ tag[PlaintextClass]
	enum
}

var (
	PlaintextDeclared           = PlaintextClass{enum: enum{"declared"}}            // carries a collaboration declaration
	PlaintextUndeclaredEvidence = PlaintextClass{enum: enum{"undeclared_evidence"}} // no declaration, collaboration ciphertext or task seen
	PlaintextNoEvidence         = PlaintextClass{enum: enum{"no_evidence"}}
)

var plaintextClasses = newRegistry(PlaintextDeclared, PlaintextUndeclaredEvidence, PlaintextNoEvidence)

func PlaintextClasses() []PlaintextClass                  { return plaintextClasses.list() }
func ParsePlaintextClass(s string) (PlaintextClass, bool) { return plaintextClasses.parse(s) }

// PlaintextSkip is why a declared entry was not rewritten to plaintext.
type PlaintextSkip struct {
	_ tag[PlaintextSkip]
	enum
}

var (
	PlaintextSkipModelNotListed      = PlaintextSkip{enum: enum{"model_not_listed"}}
	PlaintextSkipNotHTTP             = PlaintextSkip{enum: enum{"not_http"}} // inbound or outbound not HTTP/SSE
	PlaintextSkipPassthrough         = PlaintextSkip{enum: enum{"passthrough"}}
	PlaintextSkipCompact             = PlaintextSkip{enum: enum{"compact"}}
	PlaintextSkipBridge              = PlaintextSkip{enum: enum{"bridge"}}
	PlaintextSkipNamespaceFlattening = PlaintextSkip{enum: enum{"namespace_flattening"}}
	PlaintextSkipPreviousResponseID  = PlaintextSkip{enum: enum{"previous_response_id"}}
	PlaintextSkipStoreTrue           = PlaintextSkip{enum: enum{"store_true"}}
	PlaintextSkipToolChoiceConflict  = PlaintextSkip{enum: enum{"tool_choice_conflict"}}
	PlaintextSkipAliasCollision      = PlaintextSkip{enum: enum{"alias_collision"}}
	PlaintextSkipAccountNotEnabled   = PlaintextSkip{enum: enum{"account_not_enabled"}}
	PlaintextSkipOther               = PlaintextSkip{enum: enum{"other"}}
)

var plaintextSkips = newRegistry(PlaintextSkipModelNotListed, PlaintextSkipNotHTTP, PlaintextSkipPassthrough,
	PlaintextSkipCompact, PlaintextSkipBridge, PlaintextSkipNamespaceFlattening, PlaintextSkipPreviousResponseID,
	PlaintextSkipStoreTrue, PlaintextSkipToolChoiceConflict, PlaintextSkipAliasCollision,
	PlaintextSkipAccountNotEnabled, PlaintextSkipOther)

func PlaintextSkips() []PlaintextSkip                   { return plaintextSkips.list() }
func ParsePlaintextSkip(s string) (PlaintextSkip, bool) { return plaintextSkips.parse(s) }

// ContinuationFailure is why a continuation could not be used. The client
// error code does not change; only the record distinguishes the causes.
type ContinuationFailure struct {
	_ tag[ContinuationFailure]
	enum
}

var (
	ContinuationCacheError        = ContinuationFailure{enum: enum{"cache_error"}}
	ContinuationRecordExpired     = ContinuationFailure{enum: enum{"record_expired"}}
	ContinuationLaneConflict      = ContinuationFailure{enum: enum{"lane_conflict"}}
	ContinuationUnsupported       = ContinuationFailure{enum: enum{"unsupported"}}
	ContinuationCollabUnavailable = ContinuationFailure{enum: enum{"collab_unavailable"}}
	// ContinuationUnknown: the continuation was unavailable and the error
	// does not say why (a missing record, an unreadable store and an invalid
	// lookup can look the same).
	ContinuationUnknown = ContinuationFailure{enum: enum{"unknown"}}
)

var continuationFailures = newRegistry(ContinuationCacheError, ContinuationRecordExpired,
	ContinuationLaneConflict, ContinuationUnsupported, ContinuationCollabUnavailable, ContinuationUnknown)

func ContinuationFailures() []ContinuationFailure { return continuationFailures.list() }
func ParseContinuationFailure(s string) (ContinuationFailure, bool) {
	return continuationFailures.parse(s)
}

// ConvAction is a protocol conversion action: the three degradation values,
// and legacy_projection_unvalidated, which the Anthropic bridge reports when
// the root unions it removes from a tool schema cannot be checked locally.
type ConvAction struct {
	_ tag[ConvAction]
	enum
}

var (
	ConvOmit    = ConvAction{enum: enum{"omit"}}
	ConvMap     = ConvAction{enum: enum{"map"}}
	ConvDefault = ConvAction{enum: enum{"default"}}
	// ConvLegacyProjectionUnvalidated: a tool schema was sent with its root
	// unions (oneOf, anyOf, allOf) projected away, and the removed
	// constraints could not be compiled into the local validator, so the
	// tool arguments the model returns are not checked against them. The
	// gateway keeps it out of the request's degradations (it is not one of
	// their three values); here it is recorded as what it is.
	ConvLegacyProjectionUnvalidated = ConvAction{enum: enum{"legacy_projection_unvalidated"}}
)

var convActions = newRegistry(ConvOmit, ConvMap, ConvDefault, ConvLegacyProjectionUnvalidated)

// Lossy reports whether the action loses information the client sent. All
// four do: omit, map and default change or drop a value, and an unvalidated
// projection sends a schema without constraints the client declared and
// does not enforce them on the way back.
func (a ConvAction) Lossy() bool { return convActions.valid(a) }

func ConvActions() []ConvAction                   { return convActions.list() }
func ParseConvAction(s string) (ConvAction, bool) { return convActions.parse(s) }

// Event names written to ops_system_logs. Every event carries
// gateway_request_id.
const (
	EventRejection        = "opaque_state.rejection"
	EventAction           = "opaque_state.action"
	EventShadow           = "opaque_state.shadow"
	EventUnknownRejection = "opaque_state.unknown_rejection"
	EventMarker           = "opaque_state.marker"
	EventLedger           = "opaque_state.ledger" // sampled 1%
	EventDispatch         = "opaque_state.dispatch"
	EventClassifyDiff     = "opaque_state.classify_diff"
	EventEntryCount       = "opaque_state.entry_count" // per-minute coverage denominator
	EventBudget           = "opaque_state.budget"      // stop-line lock, unlock and grant use
	EventFingerprint      = "opaque_state.fingerprint" // upstream software fingerprint change
)

// EventNames lists every event name.
func EventNames() []string {
	return []string{EventRejection, EventAction, EventShadow, EventUnknownRejection, EventMarker,
		EventLedger, EventDispatch, EventClassifyDiff, EventEntryCount, EventBudget, EventFingerprint}
}
