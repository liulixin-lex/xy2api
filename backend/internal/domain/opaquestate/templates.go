package opaquestate

import (
	"regexp"
	"strings"
)

// TemplateID names a recognized upstream error sentence. A projection stores
// the template ID instead of the sentence.
type TemplateID struct {
	_ tag[TemplateID]
	enum
}

var (
	// Exclusion first: "signature" outside a thinking or thought context
	// (AWS SigV4, request signing) is not an opaque-state rejection.
	TemplateRequestSignature = TemplateID{enum: enum{"request_signature"}}

	TemplateItemNotVerified                    = TemplateID{enum: enum{"item_not_verified"}}
	TemplateItemIDMismatch                     = TemplateID{enum: enum{"item_id_mismatch"}}
	TemplateHydrationFailed                    = TemplateID{enum: enum{"hydration_failed"}}
	TemplateFunctionOutputUndecryptable        = TemplateID{enum: enum{"function_output_undecryptable"}}
	TemplateConversationInvalid                = TemplateID{enum: enum{"conversation_invalid"}}
	TemplateContinuationUnverifiable           = TemplateID{enum: enum{"continuation_unverifiable"}}
	TemplateGrokUndecryptable                  = TemplateID{enum: enum{"grok_undecryptable"}}
	TemplateThinkingSignatureOtherConversation = TemplateID{enum: enum{"thinking_signature_other_conversation"}}
	TemplateThinkingSignatureInvalid           = TemplateID{enum: enum{"thinking_signature_invalid"}}
	TemplateThinkingBlocksModified             = TemplateID{enum: enum{"thinking_blocks_modified"}}
	TemplateThinkingMissing                    = TemplateID{enum: enum{"thinking_missing"}}
	TemplateSearchResultInvalid                = TemplateID{enum: enum{"search_result_invalid"}}
	TemplateGeminiSignatureCorrupted           = TemplateID{enum: enum{"gemini_signature_corrupted"}}
	TemplateGeminiSignatureMissing             = TemplateID{enum: enum{"gemini_signature_missing"}}
	TemplateGeminiFieldMisplaced               = TemplateID{enum: enum{"gemini_field_misplaced"}}
	TemplateGeminiFieldUnsupported             = TemplateID{enum: enum{"gemini_field_unsupported"}}
	TemplateReasoningPassbackMissing           = TemplateID{enum: enum{"reasoning_passback_missing"}}
	TemplateStructureDependency                = TemplateID{enum: enum{"structure_dependency"}}
	TemplateRelayRedacted                      = TemplateID{enum: enum{"relay_redacted"}}
)

// templateRule is one anchored sentence. Patterns are matched case-insensitively
// after removing backticks. itemGroup is the submatch holding an item ID (0 =
// none); the ID is only ever digested.
type templateRule struct {
	id        TemplateID
	kind      Kind
	family    Family
	pattern   *regexp.Regexp
	itemGroup int
}

// templateRules is ordered: the first match wins. Sources: the OpenAI
// Responses, Anthropic Messages and Gemini API error texts observed in public
// SDK issues and vendor documentation for encrypted reasoning, thinking
// signatures and thought signatures.
var templateRules = []templateRule{
	{TemplateRequestSignature, KindNone, Family{}, regexp.MustCompile(`(?i)sigv4|request signature|signature does not match|signaturedoesnotmatch|x-amz-`), 0},
	{TemplateItemNotVerified, KindCiphertextUnverifiable, FamilyReasoning, regexp.MustCompile(`(?i)the encrypted content(?: for item ([A-Za-z0-9_\-]{1,256}))?.{0,40}?could not be verified`), 1},
	{TemplateItemIDMismatch, KindCiphertextUnverifiable, FamilyReasoning, regexp.MustCompile(`(?i)encrypted content item_id did not match the target item id`), 0},
	{TemplateHydrationFailed, KindCiphertextUnverifiable, FamilyAgentMessage, regexp.MustCompile(`(?i)encrypted content hydration failed`), 0},
	{TemplateFunctionOutputUndecryptable, KindCiphertextUnverifiable, FamilyFunctionOutput, regexp.MustCompile(`(?i)encrypted function output content could not be (?:decrypted|decoded)`), 0},
	{TemplateConversationInvalid, KindCiphertextUnverifiable, FamilyConversationInvalid, regexp.MustCompile(`(?i)encrypted content is invalid for this conversation`), 0},
	{TemplateContinuationUnverifiable, KindCiphertextUnverifiable, Family{}, regexp.MustCompile(`(?i)could not validate encrypted continuation context`), 0},
	{TemplateGrokUndecryptable, KindCiphertextUnverifiable, FamilyGrokReasoning, regexp.MustCompile(`(?i)could not decrypt the provided encrypted_content|decode the compaction blob`), 0},
	{TemplateThinkingSignatureOtherConversation, KindPrefixMismatch, FamilyClaudeThinking, regexp.MustCompile(`(?i)invalid signature in thinking block[^\n]{0,200}bound to a different conversation`), 0},
	{TemplateThinkingSignatureInvalid, KindSignatureInvalid, FamilyClaudeThinking, regexp.MustCompile(`(?i)invalid signature in thinking block`), 0},
	{TemplateThinkingBlocksModified, KindBlocksModified, FamilyClaudeThinking, regexp.MustCompile(`(?i)thinking or redacted_thinking blocks[^\n]{0,200}cannot be modified`), 0},
	{TemplateThinkingMissing, KindThinkingMissing, FamilyClaudeThinking, regexp.MustCompile(`(?i)expected thinking or redacted_thinking, but found|thinking\.signature: field required`), 0},
	{TemplateSearchResultInvalid, KindCiphertextUnverifiable, FamilyClaudeSearch, regexp.MustCompile(`(?i)invalid encrypted_content in search_result block`), 0},
	{TemplateGeminiSignatureCorrupted, KindSignatureInvalid, FamilyGeminiSignature, regexp.MustCompile(`(?i)corrupted thought signature|thought signature is not valid`), 0},
	{TemplateGeminiSignatureMissing, KindThinkingMissing, FamilyGeminiSignature, regexp.MustCompile(`(?i)missing a thought_signature`), 0},
	{TemplateGeminiFieldMisplaced, KindFieldMisplaced, FamilyGeminiSignature, regexp.MustCompile(`(?i)unknown name \\?"thoughtsignature\\?" at[^\n]{0,200}function_?call`), 0},
	{TemplateGeminiFieldUnsupported, KindFieldUnsupported, FamilyGeminiSignature, regexp.MustCompile(`(?i)unsupported parameter: ?thoughtsignature`), 0},
	{TemplateReasoningPassbackMissing, KindReasoningPassbackMissing, Family{}, regexp.MustCompile(`(?i)reasoning_content in the thinking mode must be passed back|reasoning_content is missing in assistant tool call message`), 0},
	{TemplateStructureDependency, KindStructureDependency, FamilyReasoning, regexp.MustCompile(`(?i)was provided without its required following item|provided without its required 'reasoning' item`), 0},
	{TemplateRelayRedacted, KindRelayRedacted, FamilyRelayState, regexp.MustCompile(`(?i)upstream encrypted content error \(details redacted\)`), 0},
}

var templateIDs = func() registry[TemplateID] {
	ids := make([]TemplateID, len(templateRules))
	for i, r := range templateRules {
		ids[i] = r.id
	}
	return newRegistry(ids...)
}()

func TemplateIDs() []TemplateID                   { return templateIDs.list() }
func ParseTemplateID(s string) (TemplateID, bool) { return templateIDs.parse(s) }

// Kind returns the kind the sentence implies (KindNone for the exclusion).
// The structured code table can refine it; see ParseErrorCode.
func (t TemplateID) Kind() Kind {
	for _, r := range templateRules {
		if r.id == t {
			return r.kind
		}
	}
	return Kind{}
}

// Family returns the content family the sentence implies, or the zero value
// when the sentence alone does not decide it.
func (t TemplateID) Family() Family {
	for _, r := range templateRules {
		if r.id == t {
			return r.family
		}
	}
	return Family{}
}

// maxTemplateInput bounds the text a template is matched against.
const maxTemplateInput = 64 << 10

// matchTemplate returns the first matching template and the item ID it names
// ("" when none). The item ID must only be digested, never stored.
func matchTemplate(text string) (TemplateID, string) {
	if len(text) > maxTemplateInput {
		text = text[:maxTemplateInput]
	}
	text = strings.ReplaceAll(text, "`", "")
	for _, r := range templateRules {
		m := r.pattern.FindStringSubmatchIndex(text)
		if m == nil {
			continue
		}
		item := ""
		if g := r.itemGroup; g > 0 && 2*g+1 < len(m) && m[2*g] >= 0 {
			item = text[m[2*g]:m[2*g+1]]
		}
		return r.id, item
	}
	return TemplateID{}, ""
}
