//go:build unit

package opaquestate

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/rand"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// Synthetic canaries shaped like the four kinds of opaque values. They are
// random and carry no real data.
func canaries() map[string]string {
	rng := rand.New(rand.NewSource(20261205))
	blob := func(n int, enc *base64.Encoding) string {
		b := make([]byte, n)
		_, _ = rng.Read(b)
		return enc.EncodeToString(b)
	}
	return map[string]string{
		"openai_ciphertext": "gAAAAAB" + blob(180, base64.RawURLEncoding),
		"claude_signature":  blob(240, base64.StdEncoding),
		"claude_redacted":   "EmwKAhgB" + blob(200, base64.StdEncoding),
		"gemini_signature":  "Cv4B" + blob(160, base64.StdEncoding),
		"canary_item_id":    "rs_" + strings.ReplaceAll(blob(24, base64.RawURLEncoding), "-", "x"),
		"fragment_20_chars": blob(15, base64.RawURLEncoding)[:20],
		"fragment_16_chars": blob(12, base64.RawURLEncoding)[:16],
	}
}

func requireNoFragment(t *testing.T, out, canary, label string) {
	t.Helper()
	const window = 12
	for i := 0; i+window <= len(canary); i++ {
		if strings.Contains(out, canary[i:i+window]) {
			t.Fatalf("%s: output contains canary fragment %q: %s", label, canary[i:i+window], out)
		}
	}
}

func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func canaryBodies(c string) map[string]string {
	pad := strings.Repeat("x", MaxProjectedInput+10)
	inner := `{"error":{"code":"invalid_encrypted_content","message":` + jsonString("prefix "+c+" suffix") + `}}`
	return map[string]string{
		"message":        `{"error":{"type":"invalid_request_error","message":` + jsonString("The encrypted content "+c+" could not be verified.") + `}}`,
		"named_item":     `{"error":{"message":` + jsonString("The encrypted content for item "+c+" could not be verified.") + `}}`,
		"param":          `{"error":{"message":"bad","param":` + jsonString(c) + `}}`,
		"param_path":     `{"error":{"message":"bad","param":` + jsonString("input[3]."+c) + `}}`,
		"code":           `{"error":{"code":` + jsonString(c) + `,"message":"x"}}`,
		"type":           `{"error":{"type":` + jsonString(c) + `,"message":"x"}}`,
		"item_id":        `{"error":{"item_id":` + jsonString(c) + `,"message":"x"}}`,
		"status":         `{"error":{"status":` + jsonString(c) + `,"code":400}}`,
		"wrapped":        `{"error":{"type":"upstream_error","message":` + jsonString(inner) + `}}`,
		"nested":         `{"error":{"type":"upstream_error","error":{"message":` + jsonString(c) + `}}}`,
		"response":       `{"type":"response.failed","response":{"error":{"code":"x","message":` + jsonString(c) + `}}}`,
		"anthropic":      `{"type":"error","error":{"type":"invalid_request_error","message":` + jsonString("messages.1.content.0: Invalid `signature` in `thinking` block "+c) + `}}`,
		"truncated_json": `{"error":{"message":"` + c[:len(c)/2],
		"oversize":       `{"error":{"message":"` + pad + c + `"}}`,
		"multibyte":      `{"error":{"message":` + jsonString("错误：「"+c+"」。") + `}}`,
		"plain_text":     "upstream said: " + c,
		"json_key":       `{"error":{` + jsonString(c) + `:"x","message":"y"}}`,
		"error_string":   `{"error":` + jsonString(c) + `}`,
		"ws_frame":       `{"type":"error","code":"some_code","message":` + jsonString(c) + `}`,
	}
}

func TestOpaqueStateProjectionNeverEchoesCanaries(t *testing.T) {
	d := testTenant(t, 17)
	for name, c := range canaries() {
		for shape, body := range canaryBodies(c) {
			for _, digester := range []TenantDigester{d, {}} {
				out, err := json.Marshal(ProjectUpstreamError([]byte(body), digester))
				require.NoError(t, err)
				requireNoFragment(t, string(out), c, name+"/"+shape+"/body")
				text, err := json.Marshal(ProjectText(body, digester))
				require.NoError(t, err)
				requireNoFragment(t, string(text), c, name+"/"+shape+"/text")
				param, err := json.Marshal(ProjectParam(body))
				require.NoError(t, err)
				requireNoFragment(t, string(param), c, name+"/"+shape+"/param")
			}
		}
		perr, err := json.Marshal(ProjectError(fmt.Errorf("decode: %s", c), d))
		require.NoError(t, err)
		requireNoFragment(t, string(perr), c, name+"/error")
	}
}

// The request and the error carry the same item ID: only its digest may be
// stored, and it matches the digest of the dispatched item.
func TestOpaqueStateProjectionDigestsNamedItem(t *testing.T) {
	d := testTenant(t, 17)
	id := canaries()["canary_item_id"]
	body := `{"error":{"code":"invalid_encrypted_content","item_id":"` + id + `","message":"The encrypted content for item ` + id + ` could not be verified."}}`
	p := ProjectUpstreamError([]byte(body), d)
	want := d.Sum(DomainItemID, StringPart(id))
	require.True(t, p.Item.Equal(want))
	require.True(t, p.Message.Item.Equal(want))
	require.Equal(t, TemplateItemNotVerified, p.Message.Template)
	require.Equal(t, CodeInvalidEncryptedContent, p.Code)
	require.Equal(t, len(id), p.ItemLength)
	out, err := json.Marshal(p)
	require.NoError(t, err)
	requireNoFragment(t, string(out), id, "named item")
}

func TestOpaqueStateProjectStructuredErrors(t *testing.T) {
	d := testTenant(t, 17)

	p := ProjectUpstreamError([]byte(`{"error":{"type":"invalid_request_error","code":" Invalid_Encrypted_Content ","param":"input[12]","message":"The encrypted content could not be verified. Reason: organization_id did not match."}}`), d)
	require.Equal(t, TextStructured, p.Parse)
	require.Equal(t, CodeInvalidEncryptedContent, p.Code)
	require.Zero(t, p.CodeLength)
	require.Equal(t, TypeInvalidRequestError, p.Type)
	require.Equal(t, PositionInputItem, p.Param.Position)
	require.Equal(t, []int{12}, p.Param.Candidate().Indices())
	require.Equal(t, TemplateItemNotVerified, p.Message.Template)
	require.True(t, p.Message.Digest.IsZero(), "matched text needs no digest")
	require.True(t, p.Keywords.Has(KeywordEncrypted))
	require.True(t, p.Keywords.Has(KeywordVerify), "verify matches verified")
	require.False(t, p.Keywords.Has(KeywordSignature))
	words, err := json.Marshal(p.Keywords)
	require.NoError(t, err)
	require.JSONEq(t, `["encrypted","verify"]`, string(words))

	p = ProjectUpstreamError([]byte(`{"error":{"code":400,"message":"Unable to submit request because Unknown name \"thoughtSignature\" at 'contents[1].parts[0].function_call': Cannot find field.","status":"INVALID_ARGUMENT"}}`), d)
	require.Equal(t, 400, p.NumericCode)
	require.Equal(t, RPCInvalidArgument, p.Status)
	require.Equal(t, TemplateGeminiFieldMisplaced, p.Message.Template)
	require.Equal(t, KindFieldMisplaced, p.Message.Template.Kind())

	p = ProjectUpstreamError([]byte(`{"type":"proxy.upstream_error","status":400,"error":{"type":"upstream_error","message":"{\"error\":{\"code\":\"thinking_signature_invalid\",\"message\":\"x\"}}"}}`), d)
	require.Equal(t, TypeProxyUpstreamError, p.Frame)
	require.Equal(t, 400, p.HTTPStatus)
	require.Equal(t, 1, p.Depth)
	require.Equal(t, CodeThinkingSignatureInvalid, p.Code)
	require.Equal(t, TypeUpstreamError, p.Type)

	p = ProjectUpstreamError([]byte(`{"type":"response.failed","response":{"error":{"code":"weird_new_code","message":"Upstream encrypted content error (details redacted)"}}}`), d)
	require.Equal(t, TypeResponseFailed, p.Frame)
	require.Equal(t, CodeOther, p.Code)
	require.Equal(t, len("weird_new_code"), p.CodeLength)
	require.False(t, p.CodeDigest.IsZero())
	require.Equal(t, TemplateRelayRedacted, p.Message.Template)

	p = ProjectUpstreamError([]byte(`{"error":{"code":"encrypted_agent_recovery_route_changed","message":"x"}}`), d)
	require.Equal(t, CodeRelayOwnerOther, p.Code)
	require.Equal(t, KindRelayOwnerOther, p.Code.Kind(false))

	p = ProjectUpstreamError([]byte("  "), d)
	require.Equal(t, TextEmpty, p.Parse)

	p = ProjectUpstreamError([]byte("Invalid signature in thinking block"), d)
	require.Equal(t, TextUnparsed, p.Parse)
	require.Equal(t, TemplateThinkingSignatureInvalid, p.Message.Template)
	require.False(t, p.Digest.IsZero())

	big := make([]byte, 8<<20)
	for i := range big {
		big[i] = 'a'
	}
	p = ProjectUpstreamError(big, d)
	require.Equal(t, TextOversize, p.Parse)
	require.Equal(t, 8<<20, p.Length)
}

func TestOpaqueStateTemplates(t *testing.T) {
	cases := map[string]TemplateID{
		"The encrypted content for item rs_1 could not be verified. Reason: Encrypted content organization_id did not match the target organization.": TemplateItemNotVerified,
		"Encrypted content item_id did not match the target item id.":                                                                                 TemplateItemIDMismatch,
		"Encrypted content hydration failed":                                                                                         TemplateHydrationFailed,
		"Encrypted function output content could not be decoded":                                                                     TemplateFunctionOutputUndecryptable,
		"Encrypted content is invalid for this conversation":                                                                         TemplateConversationInvalid,
		"Could not validate encrypted continuation context":                                                                          TemplateContinuationUnverifiable,
		"Could not decrypt the provided encrypted_content":                                                                           TemplateGrokUndecryptable,
		"messages.1.content.0: Invalid `signature` in `thinking` block":                                                              TemplateThinkingSignatureInvalid,
		"Invalid signature in thinking block: the signature is bound to a different conversation":                                    TemplateThinkingSignatureOtherConversation,
		"thinking or redacted_thinking blocks in the latest assistant message cannot be modified":                                    TemplateThinkingBlocksModified,
		"messages.3.content.0.type: Expected `thinking` or `redacted_thinking`, but found `text`":                                    TemplateThinkingMissing,
		"messages.1.content.0.thinking.signature: Field required":                                                                    TemplateThinkingMissing,
		"Invalid encrypted_content in search_result block":                                                                           TemplateSearchResultInvalid,
		"Corrupted thought signature.":                                                                                               TemplateGeminiSignatureCorrupted,
		"Function call is missing a thought_signature in functionCall parts.":                                                        TemplateGeminiSignatureMissing,
		`Invalid JSON payload received. Unknown name "thoughtSignature" at 'contents[1].parts[0].function_call': Cannot find field.`: TemplateGeminiFieldMisplaced,
		"Unsupported parameter: thoughtSignature":                                                                                    TemplateGeminiFieldUnsupported,
		"The reasoning_content in the thinking mode must be passed back to the API.":                                                 TemplateReasoningPassbackMissing,
		"Item 'msg_1' of type 'message' was provided without its required 'reasoning' item: 'rs_1'.":                                 TemplateStructureDependency,
		"Upstream encrypted content error (details redacted)":                                                                        TemplateRelayRedacted,
		"The request signature we calculated does not match the signature you provided (SigV4)":                                      TemplateRequestSignature,
		"x-amz-content-sha256 signature mismatch":                                                                                    TemplateRequestSignature,
	}
	for text, want := range cases {
		got := ProjectText(text, TenantDigester{})
		require.Equal(t, TextMatched, got.Reason, text)
		require.Equal(t, want, got.Template, text)
	}
	require.Equal(t, TextUnknownTemplate, ProjectText("something else entirely", TenantDigester{}).Reason)
	require.Equal(t, TextEmpty, ProjectText("   ", TenantDigester{}).Reason)
	require.Equal(t, TextOversize, ProjectText(strings.Repeat("a", MaxProjectedInput+1), TenantDigester{}).Reason)
	require.Equal(t, KindNone, TemplateRequestSignature.Kind())
	require.Equal(t, FamilyClaudeSearch, TemplateSearchResultInvalid.Family())

	require.Equal(t, KindSignatureInvalid, CodeThinkingSignatureInvalid.Kind(true))
	require.Equal(t, KindCiphertextUnverifiable, CodeThinkingSignatureInvalid.Kind(false))
	require.Equal(t, KindContinuationMissing, CodePreviousResponseNotFound.Kind(false))
	require.Equal(t, KindNone, CodeContextLengthExceeded.Kind(false))
	require.True(t, CodeOther.Kind(false).IsZero())
}

func TestOpaqueStateProjectParam(t *testing.T) {
	cases := []struct {
		in       string
		position Position
		indices  []int
	}{
		{"input[12]", PositionInputItem, []int{12}},
		{"input[3].content[1]", PositionInputItem, []int{3, 1}},
		{"input[3].encrypted_content", PositionInputItem, []int{3}},
		{"messages.1.content.0", PositionMessageContent, []int{1, 0}},
		{"messages.1.content.0.signature", PositionMessageContent, []int{1, 0}},
		{"contents[2].parts[0].thoughtSignature", PositionGeminiPart, []int{2, 0}},
		{"contents.2.parts.0", PositionGeminiPart, []int{2, 0}},
		{"messages[1].content[0].thinking", PositionMessageContent, []int{1, 0}},
		{" input[0] ", PositionInputItem, []int{0}},
	}
	for _, c := range cases {
		p := ProjectParam(c.in)
		require.Equal(t, TextMatched, p.Reason, c.in)
		require.Equal(t, c.position, p.Position, c.in)
		require.Equal(t, c.indices, p.Candidate().Indices(), c.in)
		require.Equal(t, c.position, p.Candidate().Position(), c.in)
	}
	// The whole path must be consumed: an incomplete bracket, a stray
	// character, a missing level or an extra index refuses it.
	for _, in := range []string{"reasoning.effort", "input[x]", "input[1]extra", "1.content", "input[12345678]",
		"input[1].content[2].parts[3].x[4]", "input[1].unknownfield", "free text here", strings.Repeat("input[1].", 40),
		"input[2][", "input[", "input[]", "input[1]]", "input[1][2]", "input.1x", "input..content", "input[1].",
		"messages.1.content", "messages.1", "messages.1.content.0.5", "contents[1].parts", "contents[1]",
		"input[1].content[2].summary[0]", "input[-1]", "messages.a.content.0"} {
		p := ProjectParam(in)
		require.Equal(t, TextUnknownShape, p.Reason, in)
		require.Equal(t, len(in), p.Length)
		require.True(t, p.Candidate().IsZero(), in)
		require.True(t, p.Position.IsZero(), in)
	}
	require.Equal(t, TextEmpty, ProjectParam("").Reason)
	require.Equal(t, TextUnknownShape, ProjectParam(strings.Repeat(" ", maxParamLength)+"input[1]").Reason, "the raw length is checked first")

	// The persistable projection carries no index: only the candidate does.
	out, err := json.Marshal(ProjectUpstreamError([]byte(`{"error":{"param":"input[7].content[3]","message":"x"}}`), TenantDigester{}))
	require.NoError(t, err)
	require.NotContains(t, string(out), "idx")
	require.NotContains(t, string(out), "7")
	require.Contains(t, string(out), `"param":{"reason":"matched","position":"input_item","len":19}`)
}

func TestOpaqueStateProjectionIsBounded(t *testing.T) {
	d := testTenant(t, 17)
	c := canaries()["openai_ciphertext"]
	var b strings.Builder
	_, _ = b.WriteString(`{"error":{"message":"x","values":[`)
	for i := 0; b.Len() < MaxProjectedInput-len(c)-16; i++ {
		if i > 0 {
			_ = b.WriteByte(',')
		}
		_, _ = b.WriteString(jsonString(c[:40]))
	}
	_, _ = b.WriteString(`]}}`)
	body := []byte(b.String())
	require.LessOrEqual(t, len(body), MaxProjectedInput)

	// Wall-clock bounds are not asserted: shared CI and development hosts are
	// too noisy. Allocation counts are deterministic and show the cost does
	// not grow with the number of values in the body.
	allocs := testing.AllocsPerRun(20, func() { _ = ProjectUpstreamError(body, d) })
	require.LessOrEqual(t, allocs, 64.0)
	durations := make([]time.Duration, 50)
	for i := range durations {
		start := time.Now()
		_ = ProjectUpstreamError(body, d)
		durations[i] = time.Since(start)
	}
	slices.Sort(durations)
	t.Logf("projection of a %d-byte body: %.0f allocs, median %s, p99 %s", len(body), allocs, durations[len(durations)/2], durations[len(durations)*99/100])

	huge := make([]byte, 8<<20)
	p := ProjectUpstreamError(huge, d)
	require.Equal(t, TextOversize, p.Parse)
	require.LessOrEqual(t, testing.AllocsPerRun(5, func() { _ = ProjectUpstreamError(huge, d) }), 16.0, "only the bounded prefix is read")
}

func medianDuration(runs int, f func()) time.Duration {
	durations := make([]time.Duration, runs)
	for i := range durations {
		start := time.Now()
		f()
		durations[i] = time.Since(start)
	}
	slices.Sort(durations)
	return durations[len(durations)/2]
}

func percentile(runs int, q float64, f func()) time.Duration {
	durations := make([]time.Duration, runs)
	for i := range durations {
		start := time.Now()
		f()
		durations[i] = time.Since(start)
	}
	slices.Sort(durations)
	return durations[int(float64(len(durations)-1)*q)]
}

// The raw length decides oversize before anything reads the input, so an
// 8 MiB body of ASCII or multi-byte whitespace costs what its 64 KiB prefix
// costs. The assertion compares an 8 MiB input with one just over the limit
// (a wall-clock bound alone would be noisy on shared hosts); P50 and P99 are
// logged.
func TestOpaqueStateProjectionWorkIsBoundedByLength(t *testing.T) {
	d := testTenant(t, 17)
	const ideographicSpace = "　"
	inputs := map[string]struct{ big, justOver []byte }{
		// 8 MiB, and the smallest oversize input of the same characters.
		"ascii":     {[]byte(strings.Repeat(" \t\r\n", 2<<20)), []byte(strings.Repeat(" ", MaxProjectedInput+1))},
		"multibyte": {[]byte(strings.Repeat(ideographicSpace, (8<<20)/3+1)), []byte(strings.Repeat(ideographicSpace, MaxProjectedInput/3+1))},
	}
	for name, in := range inputs {
		body, justOver := in.big, in.justOver
		str := string(body)
		p := ProjectUpstreamError(body, d)
		require.Equal(t, TextOversize, p.Parse, name)
		require.Equal(t, len(body), p.Length, name)
		require.False(t, p.Digest.IsZero(), name)
		text := ProjectText(str, d)
		require.Equal(t, TextOversize, text.Reason, name)
		require.Equal(t, TextUnknownShape, ProjectParam(str).Reason, name)

		big := medianDuration(41, func() { _ = ProjectUpstreamError(body, d) })
		small := medianDuration(41, func() { _ = ProjectUpstreamError(justOver, d) })
		require.Less(t, big, 8*small+time.Millisecond, "%s: 8 MiB median %s vs prefix-sized median %s", name, big, small)
		t.Logf("%s 8 MiB: projection p50 %s p99 %s; text p99 %s; param p99 %s", name,
			percentile(150, 0.5, func() { _ = ProjectUpstreamError(body, d) }),
			percentile(150, 0.99, func() { _ = ProjectUpstreamError(body, d) }),
			percentile(150, 0.99, func() { _ = ProjectText(str, d) }),
			percentile(150, 0.99, func() { _ = ProjectParam(str) }))
	}
	// Within the limit, whitespace still projects as empty.
	require.Equal(t, TextEmpty, ProjectUpstreamError([]byte(strings.Repeat("　", 100)), d).Parse)
	require.Equal(t, TextEmpty, ProjectText(strings.Repeat(" ", MaxProjectedInput), d).Reason)
}

func TestOpaqueProjectionReadsValidatedErrorFields(t *testing.T) {
	body := []byte(`{"unused":[{"nested":["\"","} ] ,"]}],"error":{"code":"unknown",
		"co\u0064e":"invalid_encrypted_content","message":"Invalid signature in thinking block",
		"details":{"reason":"ip_blocked"}}}`)
	result := ProjectUpstreamError(body, TenantDigester{})
	require.Equal(t, TextStructured, result.Parse)
	require.Equal(t, CodeInvalidEncryptedContent, result.Code)
	require.Equal(t, CodeIPBlocked, result.ReasonCode)
	require.Equal(t, TemplateThinkingSignatureInvalid, result.Message.Template)
}
