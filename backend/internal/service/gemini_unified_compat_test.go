package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// A single blank PDF page (with its xref table) and a one-pixel PNG.
const unifiedTestPDF = "JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAzMDAgNDAwXSAvUmVzb3VyY2VzIDw8ID4+ID4+CmVuZG9iagp4cmVmCjAgNAowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNCAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKMjAzCiUlRU9GCg=="
const unifiedTestPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC"

func TestGeminiUnifiedSignatures(t *testing.T) {
	input := []byte(`{"contents":[{"parts":[{"functionCall":{"name":"f","args":{"thoughtSignature":"business","id":9007199254740993,"x":1.234500e+15}},"thoughtSignature":"original"},{"functionCall":{"name":"parallel"}}]},{"parts":[{"functionCall":{"name":"serial"}}]}],"metadata":{"thoughtSignature":"external"}}`)
	clean := CleanGeminiNativeThoughtSignatures(input)
	patched := ensureGeminiFunctionCallThoughtSignatures(input)
	for _, b := range [][]byte{clean, patched} {
		assert.Equal(t, "business", gjson.GetBytes(b, "contents.0.parts.0.functionCall.args.thoughtSignature").String())
		assert.Equal(t, "external", gjson.GetBytes(b, "metadata.thoughtSignature").String())
		assert.Equal(t, "9007199254740993", gjson.GetBytes(b, "contents.0.parts.0.functionCall.args.id").Raw)
		assert.Equal(t, "1.234500e+15", gjson.GetBytes(b, "contents.0.parts.0.functionCall.args.x").Raw)
	}
	assert.Equal(t, geminiDummyThoughtSignature, gjson.GetBytes(clean, "contents.0.parts.0.thoughtSignature").String())
	assert.Equal(t, "original", gjson.GetBytes(patched, "contents.0.parts.0.thoughtSignature").String())
	assert.False(t, gjson.GetBytes(patched, "contents.0.parts.1.thoughtSignature").Exists())
	assert.Equal(t, geminiDummyThoughtSignature, gjson.GetBytes(patched, "contents.1.parts.0.thoughtSignature").String())
}

func TestGeminiUnifiedMessagesOutbound(t *testing.T) {
	body := []byte(`{"model":"gemini-3.1-pro-preview","messages":[{"role":"user","content":[{"type":"text","text":"read"},{"type":"document","source":{"type":"base64","media_type":"application/pdf","data":"` + unifiedTestPDF + `"}},{"type":"document","source":{"type":"text","media_type":"text/plain","data":"café"}},{"type":"document","source":{"type":"url","url":"https://example.com/reference"}}]},{"role":"assistant","content":[{"type":"tool_use","id":"first","name":"read","signature":"signed","input":{"x":9007199254740993}},{"type":"tool_use","id":"second","name":"read","input":{}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"second"},{"type":"tool_result","tool_use_id":"first","is_error":true,"content":[{"type":"text","text":"failed"},{"type":"image","source":{"type":"base64","media_type":"image/png","data":"` + unifiedTestPNG + `"}}]}]}]}`)
	upstream := &queuedHTTPUpstreamStub{responses: []*http.Response{{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(`{"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":0,"candidatesTokenCount":1}}`))}}}
	svc := &GeminiMessagesCompatService{httpUpstream: upstream, cfg: &config.Config{}}
	c, w := newAntigravityCompatContext(http.MethodPost, "/v1/messages", body)
	result, err := svc.Forward(context.Background(), c, &Account{ID: 1, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "fixture"}}, body)
	require.NoError(t, err)
	require.Equal(t, 200, w.Code)
	require.Len(t, upstream.requestBodies, 1)
	wire := upstream.requestBodies[0]
	get := func(path string) string { return gjson.GetBytes(wire, path).String() }
	assert.Equal(t, "ok", gjson.Get(w.Body.String(), "content.0.text").String())
	assert.True(t, result.Usage.InputTokensPresent)
	assert.True(t, result.ResponseFactsKnown)
	assert.True(t, result.UsagePresent)
	assert.Equal(t, "upstream_json", result.UsageSource)
	assert.Equal(t, "read", get("contents.0.parts.0.text"))
	assert.Equal(t, unifiedTestPDF, get("contents.0.parts.1.inlineData.data"))
	assert.Equal(t, "application/pdf", get("contents.0.parts.1.inlineData.mimeType"))
	assert.Equal(t, base64.StdEncoding.EncodeToString([]byte("café")), get("contents.0.parts.2.inlineData.data"))
	assert.Equal(t, "https://example.com/reference", get("contents.0.parts.3.fileData.fileUri"))
	assert.Equal(t, "application/pdf", get("contents.0.parts.3.fileData.mimeType"))
	assert.Equal(t, "9007199254740993", gjson.GetBytes(wire, "contents.1.parts.0.functionCall.args.x").Raw)
	assert.Equal(t, "signed", get("contents.1.parts.0.thoughtSignature"))
	assert.Equal(t, "first", get("contents.1.parts.0.functionCall.id"))
	assert.Equal(t, "read", get("contents.2.parts.0.functionResponse.name"))
	assert.Equal(t, "first", get("contents.2.parts.0.functionResponse.id"))
	assert.Equal(t, "failed", get("contents.2.parts.0.functionResponse.response.error"))
	assert.Equal(t, "second", get("contents.2.parts.1.functionResponse.id"))
	assert.JSONEq(t, `{"content":""}`, get("contents.2.parts.1.functionResponse.response"))
	data := get("contents.2.parts.0.functionResponse.parts.0.inlineData.data")
	assert.Equal(t, unifiedTestPNG, data)
	if data != "" {
		decoded, err := base64.StdEncoding.DecodeString(data)
		require.NoError(t, err)
		_, err = png.Decode(bytes.NewReader(decoded))
		require.NoError(t, err)
	}
}

func TestGeminiUnifiedTargetAndCallAssociation(t *testing.T) {
	for _, tc := range []struct{ name, model, callID, block, field string }{
		{"older target", "gemini-2.5-flash", "a", `{"type":"image","source":{"type":"base64","media_type":"image/png","data":"` + unifiedTestPNG + `"}}`, "messages[1].content[0].content[0]"},
		{"missing call", "gemini-3.1-pro-preview", "orphan", `{"type":"image","source":{"type":"url","url":"https://example.com/tool.png"}}`, "messages[1].content[0].tool_use_id"},
		{"provider file id", "gemini-3.1-pro-preview", "a", `{"type":"document","source":{"type":"file","file_id":"file-fixture"}}`, "messages[1].content[0].content[0].source"},
		{"non HTTP URL", "gemini-3.1-pro-preview", "a", `{"type":"document","source":{"type":"url","url":"file:///fixture.pdf"}}`, "messages[1].content[0].content[0].source"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := []byte(`{"model":"` + tc.model + `","messages":[{"role":"assistant","content":[{"type":"tool_use","id":"a","name":"read","input":{}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"` + tc.callID + `","content":[` + tc.block + `]}]}]}`)
			upstream := &queuedHTTPUpstreamStub{}
			svc := &GeminiMessagesCompatService{httpUpstream: upstream, cfg: &config.Config{}}
			c, _ := newAntigravityCompatContext(http.MethodPost, "/v1/messages", body)
			_, err := svc.Forward(c.Request.Context(), c, &Account{ID: 1, Type: AccountTypeAPIKey}, body)
			var conversion *apicompat.UnsupportedConversionError
			require.ErrorAs(t, err, &conversion)
			require.Equal(t, tc.field, conversion.Field)
			require.Empty(t, upstream.requestBodies)
		})
	}
}

func TestGeminiUnifiedLegacyContent(t *testing.T) {
	body := []byte(`{"model":"gemini-2.5-flash","max_tokens":32,"temperature":0.500,"top_p":1e-1,"messages":[{"role":"user","content":[{"type":"text","text":"read"},{"type":"image","source":{"type":"base64","data":"` + unifiedTestPNG + `","media_type":"image/png"}}]},{"role":"assistant","content":[{"type":"tool_use","id":"a","name":"read","input":{}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"a","content":[{"type":"text","text":"one"},{"type":"text","text":" two"}]}]}]}`)
	wire, err := buildGeminiAPIKeyCompatRequest(body, "gemini-2.5-flash", apicompat.ConversionOptions{})
	require.NoError(t, err)
	require.Equal(t, unifiedTestPNG, gjson.GetBytes(wire, "contents.0.parts.1.inlineData.data").String())
	require.Equal(t, geminiDummyThoughtSignature, gjson.GetBytes(wire, "contents.1.parts.0.thoughtSignature").String())
	require.False(t, gjson.GetBytes(wire, "contents.1.parts.0.functionCall.id").Exists())
	require.JSONEq(t, `{"name":"read","response":{"content":"one two"}}`, gjson.GetBytes(wire, "contents.2.parts.0.functionResponse").Raw)
	require.Equal(t, "0.500", gjson.GetBytes(wire, "generationConfig.temperature").Raw)
	require.Equal(t, "1e-1", gjson.GetBytes(wire, "generationConfig.topP").Raw)
	require.Equal(t, "32", gjson.GetBytes(wire, "generationConfig.maxOutputTokens").Raw)
}

func TestGeminiUnifiedFunctionResponseFileData(t *testing.T) {
	request := []byte(`{"messages":[{"role":"assistant","content":[{"type":"tool_use","id":"c","name":"lookup","input":{}}]},{"role":"user","content":[{"type":"tool_result","tool_use_id":"c","is_error":false,"content":[{"type":"image","source":{"type":"url","url":"https://example.com/item.webp?version=2"}},{"type":"document","source":{"type":"url","url":"https://example.com/document"}}]}]}]}`)
	wire, err := buildGeminiAPIKeyCompatRequest(request, "gemini-3.1-pro", apicompat.ConversionOptions{})
	require.NoError(t, err)
	fr := gjson.GetBytes(wire, "contents.1.parts.0.functionResponse")
	require.Equal(t, "c", fr.Get("id").String())
	require.False(t, fr.Get("response.error").Exists())
	require.JSONEq(t, `[{"fileData":{"mimeType":"image/webp","fileUri":"https://example.com/item.webp?version=2"}},{"fileData":{"mimeType":"application/pdf","fileUri":"https://example.com/document"}}]`, fr.Get("parts").Raw)
}
