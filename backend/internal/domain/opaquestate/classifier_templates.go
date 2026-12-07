package opaquestate

import (
	"regexp"
	"strings"
)

// A classifier match starts at the assertion, after an optional location.
// The general diagnostic projection also recognizes quoted or embedded text.
var classifierTemplates = []struct {
	id      TemplateID
	pattern *regexp.Regexp
}{
	{TemplateRequestSignature, regexp.MustCompile(`(?i)^(?:sigv4|(?:the )?request signature|signature does not match|signaturedoesnotmatch|x-amz-)`)},
	{TemplateItemNotVerified, regexp.MustCompile(`(?i)^(?:the )?encrypted content(?: for item [^\n]{1,300}?)? could not be verified\b`)},
	{TemplateItemIDMismatch, regexp.MustCompile(`(?i)^(?:encrypted content item_id did not match the target item id)`)},
	{TemplateHydrationFailed, regexp.MustCompile(`(?i)^(?:encrypted content hydration failed)`)},
	{TemplateFunctionOutputUndecryptable, regexp.MustCompile(`(?i)^(?:encrypted function output content could not be (?:decrypted|decoded))`)},
	{TemplateConversationInvalid, regexp.MustCompile(`(?i)^(?:encrypted content is invalid for this conversation)`)},
	{TemplateContinuationUnverifiable, regexp.MustCompile(`(?i)^(?:could not validate encrypted continuation context)`)},
	{TemplateGrokUndecryptable, regexp.MustCompile(`(?i)^(?:(?:could not )?(?:decrypt the provided encrypted_content|decode the compaction blob))`)},
	{TemplateThinkingSignatureOtherConversation, regexp.MustCompile(`(?i)^(?:invalid signature in thinking block[^\n]{0,200}bound to a different conversation)`)},
	{TemplateThinkingSignatureInvalid, regexp.MustCompile(`(?i)^(?:invalid signature in thinking block)`)},
	{TemplateThinkingBlocksModified, regexp.MustCompile(`(?i)^(?:thinking or redacted_thinking blocks[^\n]{0,200}cannot be modified)`)},
	{TemplateThinkingMissing, regexp.MustCompile(`(?i)^(?:expected thinking or redacted_thinking, but found|thinking\.signature: field required)`)},
	{TemplateSearchResultInvalid, regexp.MustCompile(`(?i)^(?:invalid encrypted_content in search_result block)`)},
	{TemplateGeminiSignatureCorrupted, regexp.MustCompile(`(?i)^(?:corrupted thought signature|thought signature is not valid)\b`)},
	{TemplateGeminiSignatureMissing, regexp.MustCompile(`(?i)^(?:(?:function call is )?missing a thought_signature)\b`)},
	{TemplateGeminiFieldMisplaced, regexp.MustCompile(`(?i)^(?:(?:(?:invalid json payload received\. |unable to submit request because ))?unknown name \\?"thoughtsignature\\?" at[^\n]{0,200}function_?call)`)},
	{TemplateGeminiFieldUnsupported, regexp.MustCompile(`(?i)^(?:unsupported parameter:\s*thoughtsignature(?:$|[\s,.;:!?)\]"']))`)},
	{TemplateReasoningPassbackMissing, regexp.MustCompile(`(?i)^(?:(?:the )?reasoning_content in the thinking mode must be passed back|reasoning_content is missing in assistant tool call message)`)},
	{TemplateStructureDependency, regexp.MustCompile(`(?i)^(?:item ['"][a-z0-9_-]{1,256}['"](?: of type '[a-z_]+')? (?:was )?provided without its required (?:following item|'reasoning' item))`)},
	{TemplateRelayRedacted, regexp.MustCompile(`(?i)^(?:upstream encrypted content error \(details redacted\))`)},
}

var templateLocationPrefix = regexp.MustCompile(`(?i)^(?:(?:messages\.\d+\.content\.\d+(?:\.type)?|contents\[\d+\]\.parts\[\d+\])[:.]\s*|\d{1,7}\. content block:\s*)`)

func matchClassifierTemplate(text string) (TemplateID, string) {
	if len(text) > MaxProjectedInput {
		text = text[:MaxProjectedInput]
	}
	text = strings.TrimSpace(text)
	if prefix := templateLocationPrefix.FindStringIndex(text); prefix != nil {
		text = strings.TrimSpace(text[prefix[1]:])
	}
	normalized := strings.ReplaceAll(text, "`", "")
	for _, r := range classifierTemplates {
		if r.pattern.MatchString(normalized) {
			if r.id == TemplateItemNotVerified {
				id, _ := learnableTextID(text, MaxProjectedInput)
				return r.id, id
			}
			return r.id, ""
		}
	}
	return TemplateID{}, ""
}

// IsRequestSignatureAssertion recognizes a request-signing error at the
// assertion boundary used by the classifier, including in outer envelopes.
func IsRequestSignatureAssertion(text string) bool {
	id, _ := matchClassifierTemplate(text)
	return id == TemplateRequestSignature
}
