package service

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

type unifiedChatFileTransport struct {
	HTTPUpstream
	client *http.Client
}

func (t unifiedChatFileTransport) Do(r *http.Request, _ string, _ int64, _ int) (*http.Response, error) {
	return t.client.Do(r)
}

func TestUnifiedSameAccountChatFileReference(t *testing.T) {
	var sends int
	var body, auth, path string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sends++
		raw, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		body, auth, path = string(raw), r.Header.Get("Authorization"), r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"id":"chatcmpl-file","object":"chat.completion","model":"fixture","choices":[{"index":0,"message":{"role":"assistant","content":"read file"},"finish_reason":"stop"}],"usage":{"prompt_tokens":4,"completion_tokens":2,"total_tokens":6}}`)
	}))
	defer server.Close()
	svc := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: unifiedChatFileTransport{client: server.Client()}}
	account := &Account{ID: 6, Type: AccountTypeAPIKey, Platform: PlatformOpenAI, Status: StatusActive, Credentials: map[string]any{"api_key": "scoped-fixture", "base_url": server.URL}}
	raw := `{"model":"fixture","input":[{"role":"user","content":[{"type":"input_file","file_id":"file_test_owned"},{"type":"input_text","text":"Summarize"}]}]}`
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(raw))
	_, err := svc.forwardResponsesViaRawChatCompletions(c.Request.Context(), c, account, []byte(raw))
	t.Logf("sends=%d status=%d error=%v upstream_path=%s upstream_file_id=%q", sends, recorder.Code, err, path, gjson.Get(body, "messages.0.content.0.file.file_id").Str)
	require.NoError(t, err)
	require.Equal(t, 1, sends)
	require.Equal(t, "/v1/chat/completions", path)
	require.Equal(t, "Bearer scoped-fixture", auth)
	require.Equal(t, "file_test_owned", gjson.Get(body, "messages.0.content.0.file.file_id").Str)
	require.Contains(t, recorder.Body.String(), "read file")
}

func TestUnifiedChatResourcePolicyRemainsScoped(t *testing.T) {
	for _, raw := range []string{
		`{"input":[{"role":"user","content":[{"type":"input_image","file_id":"file_private"}]}]}`,
		`{"input":[{"role":"user","content":[{"type":"input_file","file_id":"file_private","container_id":"container_private"}]}]}`,
		`{"input":[{"role":"user","content":[{"type":"input_file","type":"input_image","file_id":"file_private"}]}]}`,
		`{"tools":[{"type":"file_search","vector_store_ids":["vs_private"]}]}`,
	} {
		require.NotEmpty(t, (resourceBridgePolicy{chatFiles: true}).field([]byte(raw)), raw)
	}
	raw := []byte(`{"input":[{"role":"user","content":[{"type":"input_file","file_id":"file_scoped"}]}]}`)
	require.Empty(t, (resourceBridgePolicy{chatFiles: true}).field(raw))
	require.NotEmpty(t, ProviderResourceBridgeField(raw), "cross-provider reference must remain guarded")
}
