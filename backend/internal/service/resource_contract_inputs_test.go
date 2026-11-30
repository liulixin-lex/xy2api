package service

import (
	"encoding/json"
	"fmt"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestF15ResourceBridge(t *testing.T) {
	for _, tc := range []struct{ raw, field string }{
		{`{"input":"plain text"}`, ""}, {`{"input":[{"type":"reasoning","encrypted_content":"opaque"}],"tools":[{"type":"file_search"}]}`, ""}, {`{"tools":[{"type":"file_search","vector_store_ids":[]}]}`, ""}, {`{"input":[{"role":"user","content":[{"type":"input_file","file_id":"file-x"}]}]}`, "input[0].content[0].file_id"}, {`{"tools":[{"type":"namespace","tools":[{"type":"file_search","vector_store_ids":["vs_x"]}]}]}`, "tools[0].tools[0].vector_store_ids"}, {`{"tools":[{"type":"shell","environment":{"type":"container_reference","container_id":"cntr_x"}}]}`, "tools[0].environment"}, {`{"input":[{"type":"function_call","arguments":"{\"file_id\":\"business\"}"}],"metadata":{"file_id":"ignore"}}`, ""}} {
		require.Equal(t, tc.field, ProviderResourceBridgeField([]byte(tc.raw)), tc.raw)
	}
}
func TestF15InlineAndURL(t *testing.T) {
	pdf := "data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA3MiA3Ml0gL1Jlc291cmNlcyA8PCA+PiAvQ29udGVudHMgNCAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCAyMyA+PgpzdHJlYW0KMCAwIDEgcmcgMSAxIDggOCByZSBmCgplbmRzdHJlYW0KZW5kb2JqCnhyZWYKMCA1CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDAwMDAwIG4gCjAwMDAwMDAxMTUgMDAwMDAgbiAKMDAwMDAwMDIxNyAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDUgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjI4OQolJUVPRgo="
	png := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
	u := "https://media.example.test/a.png?signature=fixture"
	input := fmt.Sprintf(`[{"role":"user","content":[{"type":"input_image","image_url":%q},{"type":"input_file","filename":"page.pdf","file_data":%q},{"type":"input_image","image_url":%q}]}]`, png, pdf, u)
	require.Empty(t, ProviderResourceBridgeField([]byte(`{"input":`+input+"}")))
	rr := &apicompat.ResponsesRequest{Model: "fixture", Input: json.RawMessage(input)}
	chat, err := apicompat.ResponsesToChatCompletionsRequest(rr)
	require.NoError(t, err)
	ct := chat.Messages[0].Content
	require.Equal(t, png, gjson.GetBytes(ct, "0.image_url.url").String())
	require.Equal(t, pdf, gjson.GetBytes(ct, "1.file.file_data").String())
	require.Equal(t, u, gjson.GetBytes(ct, "2.image_url.url").String())
	anth, err := apicompat.ResponsesToAnthropicRequest(rr)
	require.NoError(t, err)
	ac := anth.Messages[0].Content
	require.Equal(t, "document", gjson.GetBytes(ac, "1.type").String())
	require.Equal(t, strings.TrimPrefix(pdf, "data:application/pdf;base64,"), gjson.GetBytes(ac, "1.source.data").String())
	require.Equal(t, u, gjson.GetBytes(ac, "2.source.url").String())
}
func TestF15NativeFileWire(t *testing.T) {
	const id = "file_test_owned"
	var calls int
	var lastBody, lastAuth, lastPath string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		raw, _ := io.ReadAll(req.Body)
		calls++
		lastBody, lastAuth, lastPath = string(raw), req.Header.Get("Authorization"), req.URL.Path
		t.Logf("native file %s %s headers=%v body=%s", req.Method, req.URL.Path, req.Header, raw)
		w.Header().Set("Content-Type", "application/json")
		if req.Method != "POST" || req.Header.Get("Authorization") != "Bearer scoped-fixture" {
			w.WriteHeader(403)
			return
		}
		if req.URL.Path == "/v1/responses" {
			if gjson.GetBytes(raw, "input.0.content.0.file_id").Str != id {
				w.WriteHeader(403)
				return
			}
			fmt.Fprint(w, `{"object":"response","id":"resp_file","status":"completed","output":[],"usage":{"input_tokens":1,"output_tokens":1}}`)
			return
		}
		if req.URL.Path == "/v1/chat/completions" && gjson.GetBytes(raw, "messages.0.content.0.file.file_id").Str == id {
			fmt.Fprint(w, `{"id":"chatcmpl_file","object":"chat.completion","model":"fixture","choices":[{"index":0,"message":{"role":"assistant","content":"read file"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}`)
			return
		}
		w.WriteHeader(403)
	}))
	defer server.Close()
	svc := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: backgroundTestTransport{client: server.Client()}}
	a := &Account{ID: 6, Type: AccountTypeAPIKey, Platform: PlatformOpenAI, Status: StatusActive, Credentials: map[string]any{"api_key": "scoped-fixture", "base_url": server.URL}}
	raw := `{"model":"fixture","input":[{"role":"user","content":[{"type":"input_file","file_id":"file_test_owned"}]}]}`
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest("POST", "/v1/responses", strings.NewReader(raw))
	SetOpenAIClientTransport(c, OpenAIClientTransportHTTP)
	_, err := svc.Forward(c.Request.Context(), c, a, []byte(raw))
	require.NoError(t, err)
	require.Equal(t, 1, calls)
	require.Equal(t, 200, rec.Code)
	chatRecorder := httptest.NewRecorder()
	c, _ = gin.CreateTestContext(chatRecorder)
	c.Request = httptest.NewRequest("POST", "/v1/responses", strings.NewReader(raw))
	_, err = svc.forwardResponsesViaRawChatCompletions(c.Request.Context(), c, a, []byte(raw))
	require.NoError(t, err)
	require.Equal(t, 2, calls)
	require.Equal(t, "Bearer scoped-fixture", lastAuth)
	require.Equal(t, "/v1/chat/completions", lastPath)
	require.Equal(t, "file_test_owned", gjson.Get(lastBody, "messages.0.content.0.file.file_id").String())
	require.Contains(t, chatRecorder.Body.String(), "read file")
	t.Log("same-account file_id: one native Responses POST and one legacy Chat bridge POST; ID and credentials preserved")
}
