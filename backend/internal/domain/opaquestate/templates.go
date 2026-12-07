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
	TemplateContextWindowExceeded              = TemplateID{enum: enum{"context_window_exceeded"}}
	TemplateWorkspaceForbidden                 = TemplateID{enum: enum{"workspace_forbidden"}}
	TemplateIPBlocked                          = TemplateID{enum: enum{"ip_blocked"}}
	TemplateEdgeRejection                      = TemplateID{enum: enum{"edge_rejection"}}
	TemplateUnauthorized                       = TemplateID{enum: enum{"unauthorized"}}
	TemplateAPIKeyInvalid                      = TemplateID{enum: enum{"api_key_invalid"}}
	TemplateConversationSignatureInvalid       = TemplateID{enum: enum{"conversation_signature_invalid"}}
	TemplateEncryptedContentUndecryptable      = TemplateID{enum: enum{"encrypted_content_undecryptable"}}
	TemplateInvalidCiphertext                  = TemplateID{enum: enum{"invalid_ciphertext"}}
	TemplateUsageLimitReached                  = TemplateID{enum: enum{"usage_limit_reached"}}
	TemplateWalletSpendLimit                   = TemplateID{enum: enum{"wallet_spend_limit"}}
	TemplateAccountNotAuthorized               = TemplateID{enum: enum{"account_not_authorized"}}
	TemplateInstructionsRequired               = TemplateID{enum: enum{"instructions_required"}}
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
	starts    []string
	sentence  string
}

// templateRules is ordered: the first match wins. Sources: the OpenAI
// Responses, Anthropic Messages and Gemini API error texts observed in public
// SDK issues and vendor documentation for encrypted reasoning, thinking
// signatures and thought signatures.
var templateRules = []templateRule{
	{TemplateRequestSignature, KindNone, Family{}, regexp.MustCompile(`(?i)^(?:sigv4|request signature|signature does not match|signaturedoesnotmatch|x-amz-)`), 0, []string{"sigv4", "request signature", "signature does not match", "signaturedoesnotmatch", "x-amz-"}, "Request signature does not match."},
	{TemplateItemNotVerified, KindCiphertextUnverifiable, FamilyReasoning, regexp.MustCompile(`(?i)^(?:the encrypted content(?: for item ([A-Za-z0-9_\-]{1,256}))?.{0,40}?could not be verified)`), 1, []string{"the encrypted content"}, "The encrypted content could not be verified."},
	{TemplateItemIDMismatch, KindCiphertextUnverifiable, FamilyReasoning, regexp.MustCompile(`(?i)^(?:encrypted content item_id did not match the target item id)`), 0, []string{"encrypted content item_id"}, "Encrypted content item_id did not match the target item ID."},
	{TemplateHydrationFailed, KindCiphertextUnverifiable, FamilyAgentMessage, regexp.MustCompile(`(?i)^(?:encrypted content hydration failed)`), 0, []string{"encrypted content hydration"}, "Encrypted content hydration failed."},
	{TemplateFunctionOutputUndecryptable, KindCiphertextUnverifiable, FamilyFunctionOutput, regexp.MustCompile(`(?i)^(?:encrypted function output content could not be (?:decrypted|decoded))`), 0, []string{"encrypted function output"}, "Encrypted function output content could not be decrypted."},
	{TemplateConversationInvalid, KindCiphertextUnverifiable, FamilyConversationInvalid, regexp.MustCompile(`(?i)^(?:encrypted content is invalid for this conversation)`), 0, []string{"encrypted content is invalid"}, "Encrypted content is invalid for this conversation."},
	{TemplateContinuationUnverifiable, KindCiphertextUnverifiable, Family{}, regexp.MustCompile(`(?i)^(?:could not validate encrypted continuation context)`), 0, []string{"could not validate encrypted"}, "Could not validate encrypted continuation context."},
	{TemplateGrokUndecryptable, KindCiphertextUnverifiable, FamilyGrokReasoning, regexp.MustCompile(`(?i)^(?:could not decrypt the provided encrypted_content|decode the compaction blob)`), 0, []string{"could not decrypt", "decode the compaction"}, "Could not decrypt the provided encrypted_content or decode the compaction blob."},
	{TemplateThinkingSignatureOtherConversation, KindPrefixMismatch, FamilyClaudeThinking, regexp.MustCompile(`(?i)^(?:invalid signature in thinking block[^\n]{0,200}bound to a different conversation)`), 0, []string{"invalid signature in thinking block"}, "Invalid signature in thinking block: bound to a different conversation."},
	{TemplateThinkingSignatureInvalid, KindSignatureInvalid, FamilyClaudeThinking, regexp.MustCompile(`(?i)^(?:invalid signature in thinking block)`), 0, []string{"invalid signature in thinking block"}, "Invalid signature in thinking block."},
	{TemplateThinkingBlocksModified, KindBlocksModified, FamilyClaudeThinking, regexp.MustCompile(`(?i)^(?:thinking or redacted_thinking blocks[^\n]{0,200}cannot be modified)`), 0, []string{"thinking or redacted_thinking"}, "Thinking or redacted_thinking blocks cannot be modified."},
	{TemplateThinkingMissing, KindThinkingMissing, FamilyClaudeThinking, regexp.MustCompile(`(?i)^(?:expected thinking or redacted_thinking, but found|thinking\.signature: field required)`), 0, []string{"expected thinking or redacted_thinking", "thinking.signature"}, "Expected thinking or redacted_thinking, but found a different block. thinking.signature: field required."},
	{TemplateSearchResultInvalid, KindCiphertextUnverifiable, FamilyClaudeSearch, regexp.MustCompile(`(?i)^(?:invalid encrypted_content in search_result block)`), 0, []string{"invalid encrypted_content"}, "Invalid encrypted_content in search_result block."},
	{TemplateGeminiSignatureCorrupted, KindSignatureInvalid, FamilyGeminiSignature, regexp.MustCompile(`(?i)^(?:corrupted thought signature|thought signature is not valid)`), 0, []string{"corrupted thought signature", "thought signature is not valid"}, "Corrupted thought signature: thought signature is not valid."},
	{TemplateGeminiSignatureMissing, KindThinkingMissing, FamilyGeminiSignature, regexp.MustCompile(`(?i)^(?:missing a thought_signature)`), 0, []string{"missing a thought_signature"}, "Missing a thought_signature."},
	{TemplateGeminiFieldMisplaced, KindFieldMisplaced, FamilyGeminiSignature, regexp.MustCompile(`(?i)^(?:unknown name \\?"thoughtsignature\\?" at[^\n]{0,200}function_?call)`), 0, []string{"unknown name"}, "Unknown name \"thoughtSignature\" at functionCall: cannot find field."},
	{TemplateGeminiFieldUnsupported, KindFieldUnsupported, FamilyGeminiSignature, regexp.MustCompile(`(?i)^(?:unsupported parameter: ?thoughtsignature)`), 0, []string{"unsupported parameter:"}, "Unsupported parameter: thoughtSignature."},
	{TemplateReasoningPassbackMissing, KindReasoningPassbackMissing, Family{}, regexp.MustCompile(`(?i)^(?:reasoning_content in the thinking mode must be passed back|reasoning_content is missing in assistant tool call message)`), 0, []string{"reasoning_content in the thinking mode", "reasoning_content is missing"}, "reasoning_content in the thinking mode must be passed back. reasoning_content is missing in assistant tool call message."},
	{TemplateStructureDependency, KindStructureDependency, FamilyReasoning, regexp.MustCompile(`(?i)^(?:was provided without its required following item|provided without its required 'reasoning' item)`), 0, []string{"was provided without", "provided without"}, "An item was provided without its required following item. An item was provided without its required 'reasoning' item."},
	{TemplateRelayRedacted, KindRelayRedacted, FamilyRelayState, regexp.MustCompile(`(?i)^(?:upstream encrypted content error \(details redacted\))`), 0, []string{"upstream encrypted content error"}, "Upstream encrypted content error (details redacted)."},
	{TemplateContextWindowExceeded, KindNone, Family{}, regexp.MustCompile(`(?i)^(?:(?:input exceeds the context window|maximum context length exceeded)[.!]?$)`), 0, []string{"input exceeds the context window", "maximum context length exceeded"}, "Input exceeds the context window."},
	{TemplateWorkspaceForbidden, KindNone, Family{}, regexp.MustCompile(`(?i)^workspace forbidden by policy`), 0, []string{"workspace forbidden by policy"}, "workspace forbidden by policy"},
	{TemplateIPBlocked, KindNone, Family{}, regexp.MustCompile(`(?i)^ip_blocked`), 0, []string{"ip_blocked"}, "ip_blocked"},
	{TemplateEdgeRejection, KindNone, Family{}, regexp.MustCompile(`(?i)^temporary edge rejection`), 0, []string{"temporary edge rejection"}, "temporary edge rejection"},
	{TemplateUnauthorized, KindNone, Family{}, regexp.MustCompile(`(?i)^Unauthorized`), 0, []string{"unauthorized"}, "Unauthorized"},
	{TemplateAPIKeyInvalid, KindNone, Family{}, regexp.MustCompile(`(?i)^invalid api key`), 0, []string{"invalid api key"}, "invalid api key"},
	{TemplateConversationSignatureInvalid, KindNone, Family{}, regexp.MustCompile(`(?i)^not valid for (?:this|the current) conversation`), 0, []string{"not valid for"}, "Not valid for this conversation. Not valid for the current conversation."},
	{TemplateEncryptedContentUndecryptable, KindNone, Family{}, regexp.MustCompile(`(?i)^cannot decrypt[^\n]{0,200}encrypted content`), 0, []string{"cannot decrypt"}, "Cannot decrypt encrypted content."},
	{TemplateInvalidCiphertext, KindNone, Family{}, regexp.MustCompile(`(?i)^invalid ciphertext`), 0, []string{"invalid ciphertext"}, "Invalid ciphertext."},
	{TemplateUsageLimitReached, KindNone, Family{}, regexp.MustCompile(`(?i)^usage limit`), 0, []string{"usage limit"}, "Usage limit reached."},
	{TemplateWalletSpendLimit, KindNone, Family{}, regexp.MustCompile(`(?i)^organization spend limit exceeded`), 0, []string{"organization spend limit exceeded"}, "Organization spend limit exceeded."},
	{TemplateAccountNotAuthorized, KindNone, Family{}, regexp.MustCompile(`(?i)^your account is not authorized`), 0, []string{"your account is not authorized"}, "Your account is not authorized."},
	{TemplateInstructionsRequired, KindNone, Family{}, regexp.MustCompile(`(?i)^Instructions are required`), 0, []string{"instructions are required"}, "Instructions are required"},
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

// CanonicalSentence is fixed gateway text for search and statistics.
func (t TemplateID) CanonicalSentence() string {
	for _, rule := range templateRules {
		if rule.id == t {
			return rule.sentence
		}
	}
	return ""
}

// Vendor sentences and their protocol prefixes fit within this window.
const maxTemplateInput = 768

// matchTemplate searches for a literal trigger in a bounded prefix before
// trying an anchored rule. Upstream wrappers may precede the sentence.
func matchTemplate(text string) (TemplateID, string) {
	text = strings.ReplaceAll(text[:min(len(text), maxTemplateInput)], "`", "")
	folded := []byte(text)
	for i, c := range folded {
		if c >= 'A' && c <= 'Z' {
			folded[i] = c + 'a' - 'A'
		}
	}
	lower := string(folded)
	for _, rule := range templateRules {
		if rule.itemGroup != 0 && !strings.Contains(lower, "could not be verified") {
			continue
		}
		for _, prefix := range rule.starts {
			for offset := 0; offset < len(lower); {
				i := strings.Index(lower[offset:], prefix)
				if i < 0 {
					break
				}
				start := offset + i
				offset = start + len(prefix)
				if rule.itemGroup == 0 {
					if rule.pattern.MatchString(text[start:]) {
						return rule.id, ""
					}
					continue
				}
				m := rule.pattern.FindStringSubmatchIndex(text[start:])
				if m == nil {
					continue
				}
				if index := 2 * rule.itemGroup; m[index] >= 0 {
					return rule.id, text[start+m[index] : start+m[index+1]]
				}
				return rule.id, ""
			}
		}
	}
	return TemplateID{}, ""
}
