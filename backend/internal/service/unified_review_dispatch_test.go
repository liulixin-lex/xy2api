//go:build unit

package service

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedReviewDispatchChatBackgroundForward(t *testing.T) {
	const body = `{"model":"gpt-5.4","input":"hi","background":true}`
	for _, native := range []bool{false, true} {
		t.Run(fmt.Sprintf("responses_supported_%t", native), func(t *testing.T) {
			up := &httpUpstreamRecorder{resp: openAICompatSSECompletedResponse("resp_fixture", "gpt-5.4")}
			svc := newOpenAIRejectedFieldTestService(up)
			svc.cfg.RunMode = config.RunModeSimple
			a := newOpenAIRejectedFieldTestAccount()
			a.Extra["openai_responses_supported"] = native
			c, rec := compatStreamContext("/v1/chat/completions", body)
			_, err := svc.ForwardAsChatCompletions(c.Request.Context(), c, a, []byte(body), "", "")
			require.ErrorIs(t, err, ErrBackgroundUnsupported)
			require.Equal(t, http.StatusBadRequest, rec.Code)
			require.Equal(t, "background_not_supported", gjson.Get(rec.Body.String(), "error.code").Str)
			require.Empty(t, up.requests)
		})
	}
}

func TestUnifiedReviewDispatchChatEndpointFallback(t *testing.T) {
	const chatReply = `{"id":"chatcmpl_fixture","object":"chat.completion","model":"gpt-5.1","choices":[{"index":0,"message":{"role":"assistant","content":"fallback reply"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}`
	for _, status := range []int{http.StatusNotFound, http.StatusMethodNotAllowed} {
		for _, tc := range []struct{ name, fields, nativeField, nativeValue string }{
			{"authorized_parent", `"input":"hi","previous_response_id":"resp_owned"`, "previous_response_id", "resp_owned"},
			{"native_conversation", `"input":"hi","conversation":"conv_fixture"`, "conversation", "conv_fixture"},
			{"parentless_chat", `"messages":[{"role":"user","content":"hi"}]`, "", ""},
			{"parentless_responses_shape", `"input":"hi"`, "", ""},
		} {
			t.Run(fmt.Sprintf("%d/%s", status, tc.name), func(t *testing.T) {
				up := &httpUpstreamRecorder{responses: []*http.Response{newOpenAIRejectedFieldTestResponse(status, `{"error":{"message":"endpoint unavailable"}}`), newOpenAIRejectedFieldTestResponse(200, chatReply)}}
				svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), httpUpstream: up}
				a := rawChatCompletionsTestAccount() // Unprobed API-key account can try both paths.
				body := `{"model":"gpt-5.1",` + tc.fields + `}`
				c, rec := compatStreamContext("/v1/chat/completions", body)
				ctx := c.Request.Context()
				if tc.nativeField == "previous_response_id" {
					owner := OpenAIHTTPParentOwner{Group: 4, User: 7, Key: 10}
					store := svc.getOpenAIWSStateStore()
					require.NoError(t, store.BindHTTPResponseOwner(ctx, owner.Group, tc.nativeValue, owner.User, owner.Key, time.Minute))
					require.NoError(t, store.BindResponseAccount(ctx, owner.Group, tc.nativeValue, a.ID, time.Minute))
					parent, err := svc.ResolveOpenAIHTTPParent(ctx, owner, tc.nativeValue)
					require.NoError(t, err)
					require.Equal(t, a.ID, parent.AccountID())
					ctx = svc.WithRecheckedOpenAIHTTPParent(ctx, owner, tc.nativeValue, parent)
					c.Request = c.Request.WithContext(ctx)
				}
				result, err := svc.ForwardAsChatCompletions(ctx, c, a, []byte(body), "", "")
				require.NotEmpty(t, up.requests, "first Responses send: %v", err)
				require.Equal(t, http.MethodPost, up.requests[0].Method)
				require.Equal(t, "/v1/responses", up.requests[0].URL.Path)
				if tc.nativeField != "" {
					require.Equal(t, tc.nativeValue, gjson.GetBytes(up.bodies[0], tc.nativeField).Str)
					require.Len(t, up.requests, 1)
					require.Error(t, err)
					require.Nil(t, result)
					return
				}
				require.NoError(t, err)
				require.Len(t, up.requests, 2)
				require.Equal(t, http.MethodPost, up.requests[1].Method)
				require.Equal(t, "/v1/chat/completions", up.requests[1].URL.Path)
				wire := gjson.ParseBytes(up.bodies[1])
				require.Len(t, wire.Get("messages").Array(), 1)
				require.Equal(t, "user", wire.Get("messages.0.role").Str)
				require.Equal(t, "hi", wire.Get("messages.0.content").Str)
				require.False(t, wire.Get("input").Exists())
				require.Equal(t, http.StatusOK, rec.Code)
				require.Equal(t, "fallback reply", gjson.Get(rec.Body.String(), "choices.0.message.content").Str)
			})
		}
	}
}

func TestUnifiedReviewDispatchGrokNativeConversation(t *testing.T) {
	const body = `{"model":"grok-4","input":"hi","conversation":"conv_fixture"}`
	up := &httpUpstreamRecorder{resp: newOpenAIRejectedFieldTestResponse(400, `{"error":{"message":"unexpected dispatch"}}`)}
	svc := newOpenAIRejectedFieldTestService(up)
	a := newOpenAIRejectedFieldTestAccount()
	a.Platform = PlatformGrok
	c, rec := compatStreamContext("/v1/chat/completions", body)
	_, err := svc.ForwardAsChatCompletions(c.Request.Context(), c, a, []byte(body), "", "")
	require.Error(t, err)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	require.Equal(t, "native_responses_required", gjson.Get(rec.Body.String(), "error.code").Str)
	require.Equal(t, "conversation", gjson.Get(rec.Body.String(), "error.param").Str)
	require.Empty(t, up.requests)
}

func TestUnifiedReviewDispatchChatSchemaNumbers(t *testing.T) {
	const body = `{"model":"gpt-5.4","messages":[{"role":"user","content":"hi"}],"tools":[{"type":"function","function":{"name":"measure","parameters":{"type":"object","properties":{"id":{"type":"integer","enum":[9007199254740993,9007199254740992]},"ratio":{"type":"number","const":0.12345678901234567890123456789}}}}}]}`
	const cacheKey = "dispatch-fixture-key"
	for _, tc := range []struct {
		name    string
		account *Account
		url     string
	}{
		{"codex_transform", newOpenAIOAuthNamespaceTestAccount(), chatgptCodexURL},
		{"api_key_injection", newOpenAIRejectedFieldTestAccount(), "https://compat.example/v1/responses"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			up := &httpUpstreamRecorder{resp: openAICompatSSECompletedResponse("resp_fixture", "gpt-5.4")}
			svc := newOpenAIRejectedFieldTestService(up)
			c, rec := compatStreamContext("/v1/chat/completions", body)
			c.Set("api_key", &APIKey{ID: 99})
			_, err := svc.ForwardAsChatCompletions(c.Request.Context(), c, tc.account, []byte(body), cacheKey, "")
			require.NoError(t, err, rec.Body.String())
			require.Len(t, up.requests, 1)
			require.Equal(t, tc.url, up.requests[0].URL.String())
			wire := gjson.ParseBytes(up.bodies[0])
			if tc.account.Type == AccountTypeAPIKey {
				require.Equal(t, cacheKey, wire.Get("prompt_cache_key").Str)
			} else {
				require.Equal(t, "false", wire.Get("store").Raw)
				require.NotEmpty(t, wire.Get("prompt_cache_key").Str)
			}
			require.Equal(t, "measure", wire.Get("tools.0.name").Str)
			props := wire.Get("tools.0.parameters.properties")
			require.Equal(t, "9007199254740993", props.Get("id.enum.0").Raw)
			require.Equal(t, "9007199254740992", props.Get("id.enum.1").Raw)
			require.Equal(t, "0.12345678901234567890123456789", props.Get("ratio.const").Raw)
		})
	}
}

const reviewDispatchBackgroundBody = `{"model":"fixture","input":"hi","background":true}`

func reviewDispatchBackground(t *testing.T, a *Account, up *httpUpstreamRecorder) (*OpenAIGatewayService, *gin.Context, *backgroundTestStore) {
	t.Helper()
	gid := int64(3)
	a.GroupIDs = []int64{gid}
	a.Extra["openai_background_lifecycle"] = true
	key := &APIKey{ID: 2, UserID: 1, GroupID: &gid, Status: StatusActive, Group: &Group{ID: gid, Platform: PlatformOpenAI, Status: StatusActive}, User: &User{ID: 1, Status: StatusActive}}
	store := new(backgroundTestStore)
	svc := &OpenAIGatewayService{httpUpstream: up, cache: store, cfg: &config.Config{RunMode: config.RunModeSimple}}
	c, _ := compatStreamContext("/v1/responses", reviewDispatchBackgroundBody)
	c.Set("api_key", key)
	SetOpenAIHTTPResponseOwner(c, key.UserID, key.ID)
	SetOpenAIClientTransport(c, OpenAIClientTransportHTTP)
	require.NoError(t, svc.AdmitBackground(c, key, key.UserID, []byte(reviewDispatchBackgroundBody)))
	require.NoError(t, svc.CheckBackgroundAccount(c, a))
	return svc, c, store
}

func TestUnifiedReviewDispatchBackgroundAccountHeaderOverride(t *testing.T) {
	const queued = `{"object":"response","id":"resp_fixture","model":"fixture","status":"queued","background":true,"output":[]}`
	for _, pass := range []bool{false, true} {
		for _, header := range []string{"openai-project", "openai-organization", "x-fixture"} {
			t.Run(fmt.Sprintf("passthrough_%t/%s", pass, header), func(t *testing.T) {
				a := newOpenAIRejectedFieldTestAccount()
				a.Extra["openai_passthrough"] = pass
				a.Credentials["header_override_enabled"] = true
				a.Credentials["header_overrides"] = map[string]any{header: "fixture"}
				up := &httpUpstreamRecorder{resp: newOpenAIRejectedFieldTestResponse(200, queued)}
				svc, c, store := reviewDispatchBackground(t, a, up)
				_, err := svc.Forward(c.Request.Context(), c, a, []byte(reviewDispatchBackgroundBody))
				if header == "x-fixture" {
					require.NoError(t, err)
					require.Len(t, up.requests, 1)
					require.Equal(t, http.MethodPost, up.requests[0].Method)
					require.Equal(t, "/v1/responses", up.requests[0].URL.Path)
					require.Equal(t, []string{"fixture"}, up.requests[0].Header[header])
					require.Equal(t, "resp_fixture", store.binding.ID)
					return
				}
				require.ErrorIs(t, err, ErrBackgroundUnsupported)
				require.Equal(t, http.StatusBadRequest, c.Writer.Status())
				require.Empty(t, up.requests)
				require.Empty(t, store.binding.ID)
			})
		}
	}
}

func TestUnifiedReviewDispatchBackgroundWireHeaderCase(t *testing.T) {
	for _, header := range []string{"openai-project", "Openai-Project", "OPENAI-PROJECT", "oPeNaI-pRoJeCt", "openai-organization", "Openai-Organization", "OPENAI-ORGANIZATION", "oPeNaI-OrGaNiZaTiOn"} {
		t.Run(header, func(t *testing.T) {
			a := newOpenAIRejectedFieldTestAccount()
			up := &httpUpstreamRecorder{}
			svc, c, store := reviewDispatchBackground(t, a, up)
			req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost, "https://compat.example/v1/responses", strings.NewReader(reviewDispatchBackgroundBody))
			require.NoError(t, err)
			req.Header.Set("Authorization", "Bearer "+a.GetOpenAIApiKey())
			req.Header[header] = []string{"fixture"} // Set would canonicalize before the gate.
			err = svc.prepareBackgroundSend(c, a, req)
			if err == nil {
				_, err = up.Do(req, "", a.ID, a.Concurrency)
			}
			require.Empty(t, up.requests)
			require.ErrorIs(t, err, ErrBackgroundUnsupported)
			require.Empty(t, store.binding.ID)
		})
	}
}
