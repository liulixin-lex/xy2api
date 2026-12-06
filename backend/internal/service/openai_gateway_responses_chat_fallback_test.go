//go:build unit

package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai_compat"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestForwardResponses_ForceChatCompletionsRoutesNonStreamingToChatCompletions(t *testing.T) {
	gin.SetMode(gin.TestMode)

	body := []byte(`{"model":"gpt-5.4","input":"hello","stream":false,"service_tier":"priority"}`)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")

	upstream := &httpUpstreamRecorder{resp: &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}, "x-request-id": []string{"rid_resp_chat_json"}},
		Body: io.NopCloser(strings.NewReader(
			`{"id":"chatcmpl_json","object":"chat.completion","model":"gpt-5.4","service_tier":"default","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5,"prompt_tokens_details":{"cached_tokens":1}}}`,
		)),
	}}
	svc := &OpenAIGatewayService{
		cfg:          rawChatCompletionsTestConfig(),
		httpUpstream: upstream,
	}
	SetActualOpenAIUpstreamEndpoint(c, "/v1/responses")

	result, err := svc.Forward(context.Background(), c, forceChatResponsesFallbackAccount(), body)
	require.NoError(t, err)
	require.NotNil(t, result)
	require.Equal(t, "http://upstream.example/v1/chat/completions", upstream.lastReq.URL.String())
	require.Equal(t, "/v1/chat/completions", GetActualOpenAIUpstreamEndpoint(c))
	require.Equal(t, HTTPUpstreamProfileOpenAI, HTTPUpstreamProfileFromContext(upstream.lastReq.Context()))
	require.Equal(t, "hello", gjson.GetBytes(upstream.lastBody, "messages.0.content").String())
	require.False(t, gjson.GetBytes(upstream.lastBody, "input").Exists())
	require.Equal(t, "response", gjson.Get(rec.Body.String(), "object").String())
	require.Equal(t, "ok", gjson.Get(rec.Body.String(), "output.0.content.0.text").String())
	require.Equal(t, 3, result.Usage.InputTokens)
	require.Equal(t, 2, result.Usage.OutputTokens)
	require.Equal(t, 1, result.Usage.CacheReadInputTokens)
	require.NotNil(t, result.ServiceTier)
	require.Equal(t, "priority", *result.ServiceTier)
	require.Equal(t, "default", result.UpstreamResponseServiceTier)
	require.False(t, result.Stream)
}

// Scenario: 第三方 API Key 请求保留显式 none。
func TestForwardResponses_ForceChatCompletionsPreservesExplicitNoneReasoningEffort(t *testing.T) {
	gin.SetMode(gin.TestMode)

	body := []byte(`{"model":"company-coding-model","input":"hello","reasoning":{"effort":"none"},"stream":false}`)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")

	upstream := &httpUpstreamRecorder{resp: &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body: io.NopCloser(strings.NewReader(
			`{"id":"chatcmpl_none","object":"chat.completion","model":"company-coding-model","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}`,
		)),
	}}
	svc := &OpenAIGatewayService{
		cfg:          rawChatCompletionsTestConfig(),
		httpUpstream: upstream,
	}

	result, err := svc.Forward(context.Background(), c, forceChatResponsesFallbackAccount(), body)
	require.NoError(t, err)
	require.NotNil(t, result)
	require.Equal(t, "company-coding-model", gjson.GetBytes(upstream.lastBody, "model").String())
	require.Equal(t, "none", gjson.GetBytes(upstream.lastBody, "reasoning_effort").String())
	require.NotNil(t, result.ReasoningEffort)
	require.Equal(t, "none", *result.ReasoningEffort)
}

func TestForwardResponses_PassthroughFlagWithUnsupportedResponsesUsesAccountMapping(t *testing.T) {
	gin.SetMode(gin.TestMode)

	for _, path := range []string{"/v1/responses", "/v1/responses/compact"} {
		path := path
		t.Run(path, func(t *testing.T) {
			body := []byte(`{"model":"gpt-5.4-channel","input":"hello","stream":false}`)
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")

			upstream := &httpUpstreamRecorder{resp: &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body: io.NopCloser(strings.NewReader(
					`{"id":"chatcmpl_mapping","object":"chat.completion","model":"gpt-5.4-account","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}`,
				)),
			}}
			svc := &OpenAIGatewayService{
				cfg:          rawChatCompletionsTestConfig(),
				httpUpstream: upstream,
			}
			account := rawChatCompletionsTestAccount()
			account.Credentials["model_mapping"] = map[string]any{
				"gpt-5.4-channel": "gpt-5.4-account",
			}
			account.Credentials["compact_model_mapping"] = map[string]any{
				"gpt-5.4-account": "gpt-5.4-compact",
			}
			account.Extra = map[string]any{
				"openai_passthrough":                     true,
				openai_compat.ExtraKeyResponsesSupported: false,
			}

			result, err := svc.Forward(context.Background(), c, account, body)
			require.NoError(t, err)
			require.NotNil(t, result)
			require.Equal(t, "http://upstream.example/v1/chat/completions", upstream.lastReq.URL.String())
			require.Equal(t, "gpt-5.4-account", gjson.GetBytes(upstream.lastBody, "model").String())
		})
	}
}

func TestForwardResponses_ForceChatCompletionsRoutesStreamingToChatCompletions(t *testing.T) {
	gin.SetMode(gin.TestMode)

	body := []byte(`{"model":"gpt-5.4","input":"hello","stream":true}`)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")

	upstreamBody := strings.Join([]string{
		`data: {"id":"chatcmpl_stream","object":"chat.completion.chunk","model":"gpt-5.4","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}`,
		"",
		`data: {"id":"chatcmpl_stream","object":"chat.completion.chunk","model":"gpt-5.4","choices":[{"index":0,"delta":{"content":"he"},"finish_reason":null}]}`,
		"",
		`data: {"id":"chatcmpl_stream","object":"chat.completion.chunk","model":"gpt-5.4","choices":[{"index":0,"delta":{"content":"llo"},"finish_reason":null}]}`,
		"",
		`data: {"id":"chatcmpl_stream","object":"chat.completion.chunk","model":"gpt-5.4","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}`,
		"",
		`data: {"id":"chatcmpl_stream","object":"chat.completion.chunk","model":"gpt-5.4","choices":[],"usage":{"prompt_tokens":4,"completion_tokens":3,"total_tokens":7}}`,
		"",
		"data: [DONE]",
		"",
	}, "\n")
	upstream := &httpUpstreamRecorder{resp: &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"text/event-stream"}, "x-request-id": []string{"rid_resp_chat_stream"}},
		Body:       io.NopCloser(strings.NewReader(upstreamBody)),
	}}
	svc := &OpenAIGatewayService{
		cfg:          rawChatCompletionsTestConfig(),
		httpUpstream: upstream,
	}

	result, err := svc.Forward(context.Background(), c, forceChatResponsesFallbackAccount(), body)
	require.NoError(t, err)
	require.NotNil(t, result)
	require.Equal(t, "http://upstream.example/v1/chat/completions", upstream.lastReq.URL.String())
	require.True(t, gjson.GetBytes(upstream.lastBody, "stream_options.include_usage").Bool())
	require.Contains(t, rec.Body.String(), "event: response.output_text.delta")
	require.Contains(t, rec.Body.String(), `"delta":"he"`)
	require.Contains(t, rec.Body.String(), "event: response.completed")
	require.Contains(t, rec.Body.String(), `"input_tokens":4`)
	require.Contains(t, rec.Body.String(), "data: [DONE]")
	require.Equal(t, 4, result.Usage.InputTokens)
	require.Equal(t, 3, result.Usage.OutputTokens)
	require.True(t, result.Stream)
	require.NotNil(t, result.FirstTokenMs)
}

func TestForwardResponses_ChatFallbackKeepsIncompleteToolAtOutputLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)

	body := []byte(`{"model":"deepseek-v4-flash","input":"run the command","stream":true}`)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")

	upstreamBody := strings.Join([]string{
		`data: {"id":"chatcmpl_length_tool","object":"chat.completion.chunk","model":"deepseek-v4-flash","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_length","type":"function","function":{"name":"exec_command","arguments":"{\"cmd\":\"ssh root@HOST"}}]},"finish_reason":null}]}`,
		"",
		`data: {"id":"chatcmpl_length_tool","object":"chat.completion.chunk","model":"deepseek-v4-flash","choices":[{"index":0,"delta":{},"finish_reason":"length"}],"usage":{"prompt_tokens":4,"completion_tokens":6492,"total_tokens":6496}}`,
		"",
		"data: [DONE]",
		"",
	}, "\n")
	upstream := &httpUpstreamRecorder{resp: &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"text/event-stream"}, "x-request-id": []string{"rid_length_tool"}},
		Body:       io.NopCloser(strings.NewReader(upstreamBody)),
	}}
	svc := &OpenAIGatewayService{
		cfg:          rawChatCompletionsTestConfig(),
		httpUpstream: upstream,
	}

	result, err := svc.Forward(context.Background(), c, forceChatResponsesFallbackAccount(), body)
	require.NoError(t, err)
	require.Contains(t, rec.Body.String(), "event: response.incomplete")
	require.NotNil(t, result)
	require.Equal(t, 4, result.Usage.InputTokens)
	require.Equal(t, 6492, result.Usage.OutputTokens)
	require.NotContains(t, rec.Body.String(), "response.function_call_arguments.done")
	require.NotContains(t, rec.Body.String(), "response.output_item.done")
	require.Contains(t, rec.Body.String(), "data: [DONE]")
}

func TestForwardResponses_DeepSeekReasoningOnlyStreamProducesVisibleText(t *testing.T) {
	gin.SetMode(gin.TestMode)

	body := []byte(`{"model":"deepseek-reasoner","input":"hello","stream":true}`)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")

	upstreamBody := strings.Join([]string{
		`data: {"id":"chatcmpl_reasoning","object":"chat.completion.chunk","model":"deepseek-reasoner","choices":[{"index":0,"delta":{"role":"assistant","content":null,"reasoning_content":""},"finish_reason":null}]}`,
		"",
		`data: {"id":"chatcmpl_reasoning","object":"chat.completion.chunk","model":"deepseek-reasoner","choices":[{"index":0,"delta":{"reasoning_content":"visible fallback"},"finish_reason":null}]}`,
		"",
		`data: {"id":"chatcmpl_reasoning","object":"chat.completion.chunk","model":"deepseek-reasoner","choices":[{"index":0,"delta":{"content":""},"finish_reason":"length"}],"usage":{"prompt_tokens":4,"completion_tokens":3,"total_tokens":7}}`,
		"",
		"data: [DONE]",
		"",
	}, "\n")
	upstream := &httpUpstreamRecorder{resp: &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"text/event-stream"}, "x-request-id": []string{"rid_deepseek_reasoning_responses_stream"}},
		Body:       io.NopCloser(strings.NewReader(upstreamBody)),
	}}
	svc := &OpenAIGatewayService{
		cfg:          rawChatCompletionsTestConfig(),
		httpUpstream: upstream,
	}

	result, err := svc.Forward(context.Background(), c, forceChatResponsesFallbackAccount(), body)
	require.NoError(t, err)
	require.NotNil(t, result)
	require.True(t, result.Stream)
	require.Contains(t, rec.Body.String(), "event: response.output_text.delta")
	require.Contains(t, rec.Body.String(), `"delta":"visible fallback"`)
	require.Contains(t, rec.Body.String(), `"status":"incomplete"`)
	require.Contains(t, rec.Body.String(), "data: [DONE]")
}

func TestForwardResponses_AutoSupportedAccountStillUsesResponsesEndpoint(t *testing.T) {
	gin.SetMode(gin.TestMode)

	body := []byte(`{"model":"gpt-5.4","input":"hello","stream":false}`)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")

	upstream := &httpUpstreamRecorder{resp: &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}, "x-request-id": []string{"rid_resp_native"}},
		Body: io.NopCloser(strings.NewReader(
			`{"id":"resp_native","object":"response","model":"gpt-5.4","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"ok"}],"status":"completed"}],"usage":{"input_tokens":5,"output_tokens":2,"total_tokens":7}}`,
		)),
	}}
	svc := &OpenAIGatewayService{
		cfg:          rawChatCompletionsTestConfig(),
		httpUpstream: upstream,
	}
	account := rawChatCompletionsTestAccount()
	account.Extra = map[string]any{
		openai_compat.ExtraKeyResponsesMode:      string(openai_compat.ResponsesSupportModeAuto),
		openai_compat.ExtraKeyResponsesSupported: true,
	}

	result, err := svc.Forward(context.Background(), c, account, body)
	require.NoError(t, err)
	require.NotNil(t, result)
	require.Equal(t, "http://upstream.example/v1/responses", upstream.lastReq.URL.String())
	require.True(t, gjson.GetBytes(upstream.lastBody, "input").Exists())
	require.False(t, gjson.GetBytes(upstream.lastBody, "messages").Exists())
	require.Equal(t, "ok", gjson.Get(rec.Body.String(), "output.0.content.0.text").String())
}

func forceChatResponsesFallbackAccount() *Account {
	account := rawChatCompletionsTestAccount()
	account.Extra = map[string]any{
		openai_compat.ExtraKeyResponsesMode: string(openai_compat.ResponsesSupportModeForceChatCompletions),
	}
	return account
}

type reasoningRecordingCache struct {
	stubGatewayCache
	sets            map[ReasoningContentKey][]string
	reads           [][]ReasoningContentKey
	readBudget      time.Duration
	readDeadlines   []time.Time
	readErr         error
	legacy          map[string]string
	legacyReads     [][]string
	legacyDeadlines []time.Time
	afterScopedRead func()
	beforeWrite     func(context.Context)
	writeDeadlines  []time.Time
}

func (c *reasoningRecordingCache) SetReasoningContent(ctx context.Context, key ReasoningContentKey, parts []string) error {
	if c.sets == nil {
		c.sets = make(map[ReasoningContentKey][]string)
	}
	c.sets[key] = parts
	if deadline, ok := ctx.Deadline(); ok {
		c.writeDeadlines = append(c.writeDeadlines, deadline)
	}
	if c.beforeWrite != nil {
		c.beforeWrite(ctx)
	}
	return nil
}

func (c *reasoningRecordingCache) GetReasoningContents(ctx context.Context, keys []ReasoningContentKey, budget *ReasoningCacheReadBytes) map[ReasoningContentKey]ReasoningContentResult {
	c.reads = append(c.reads, keys)
	if deadline, ok := ctx.Deadline(); ok {
		c.readBudget = time.Until(deadline)
		c.readDeadlines = append(c.readDeadlines, deadline)
	}
	results := make(map[ReasoningContentKey]ReasoningContentResult, len(keys))
	for _, key := range keys {
		if parts, ok := c.sets[key]; ok || c.readErr != nil {
			if c.readErr == nil {
				raw, _ := json.Marshal(parts)
				if len(raw) > budget.Remaining {
					budget.Remaining = 0
					break
				}
				budget.Remaining -= len(raw)
			}
			results[key] = ReasoningContentResult{Parts: parts, Err: c.readErr}
		}
	}
	if c.afterScopedRead != nil {
		c.afterScopedRead()
	}
	return results
}

func (c *reasoningRecordingCache) GetLegacyReasoningContents(ctx context.Context, ids []string, budget *ReasoningCacheReadBytes) map[string]string {
	c.legacyReads = append(c.legacyReads, ids)
	if deadline, ok := ctx.Deadline(); ok {
		c.legacyDeadlines = append(c.legacyDeadlines, deadline)
	}
	results := make(map[string]string)
	for _, id := range ids {
		if text := c.legacy[id]; text != "" {
			if len(text) > budget.Remaining {
				budget.Remaining = 0
				break
			}
			budget.Remaining -= len(text)
			results[id] = text
		}
	}
	return results
}

// 流式响应里的 reasoning_content 应按 reasoning item id 写入缓存，供后续轮次
// 客户端不回传明文 summary 时回注（DeepSeek thinking mode 400 修复的写入侧）。
func TestForwardResponses_ChatFallbackCachesStreamedReasoning(t *testing.T) {
	gin.SetMode(gin.TestMode)

	body := []byte(`{"model":"deepseek-reasoner","input":"hello","stream":true}`)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request.Header.Set("Session-Id", "scope-1")
	c.Set("api_key", &APIKey{ID: 7, UserID: 1})

	upstreamBody := strings.Join([]string{
		`data: {"id":"chatcmpl_rc","object":"chat.completion.chunk","model":"deepseek-reasoner","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}`,
		"",
		`data: {"choices":[{"index":0,"delta":{"reasoning_content":""}}]}`,
		"",
		`data: {"id":"chatcmpl_rc","object":"chat.completion.chunk","model":"deepseek-reasoner","choices":[{"index":0,"delta":{"reasoning_content":"  think "},"finish_reason":null}]}`,
		"",
		`data: {"choices":[{"index":0,"delta":{"reasoning_content":""}}]}`,
		"",
		`data: {"id":"chatcmpl_rc","object":"chat.completion.chunk","model":"deepseek-reasoner","choices":[{"index":0,"delta":{"reasoning_content":"\nfirst \t"},"finish_reason":null}]}`,
		"",
		`data: {"id":"chatcmpl_rc","object":"chat.completion.chunk","model":"deepseek-reasoner","choices":[{"index":0,"delta":{"content":"answer"},"finish_reason":"stop"}]}`,
		"",
		`data: {"id":"chatcmpl_rc","object":"chat.completion.chunk","model":"deepseek-reasoner","choices":[],"usage":{"prompt_tokens":4,"completion_tokens":3,"total_tokens":7}}`,
		"",
		"data: [DONE]",
		"",
	}, "\n")
	upstream := &httpUpstreamRecorder{resp: &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"text/event-stream"}, "x-request-id": []string{"rid_reasoning_cache_stream"}},
		Body:       io.NopCloser(strings.NewReader(upstreamBody)),
	}}
	cache := &reasoningRecordingCache{}
	svc := &OpenAIGatewayService{
		cfg:          rawChatCompletionsTestConfig(),
		httpUpstream: upstream,
		cache:        cache,
	}

	svc.cfg.JWT.Secret = "fixture-reasoning-cache-secret"
	// The DeepSeek adapter covers the one-space fallback on a cold miss.
	account := openaiPlatformDeepSeekAccount()
	result, err := svc.Forward(c.Request.Context(), c, account, body)
	require.NoError(t, err)
	require.NotNil(t, result)

	var itemID string
	for _, line := range strings.Split(rec.Body.String(), "\n") {
		payload, ok := strings.CutPrefix(line, "data: ")
		if ok && gjson.Get(payload, "type").String() == "response.output_item.done" && gjson.Get(payload, "item.type").String() == "reasoning" {
			itemID = gjson.Get(payload, "item.id").String()
			break
		}
	}
	require.NotEmpty(t, itemID)
	key := svc.responsesReasoningCache(c.Request.Context(), c, body).key(itemID)
	require.Equal(t, map[ReasoningContentKey][]string{key: {"", "  think ", "", "\nfirst \t"}}, cache.sets)
	for _, tt := range []struct {
		name, session, want string
		keyID, userID       int64
		reads               int
	}{
		{"same scope", "scope-1", "  think \nfirst \t", 7, 1, 1},
		{"other key of same user", "scope-1", " ", 8, 1, 1},
		{"other user", "scope-1", " ", 9, 2, 1},
		{"other session", "scope-2", " ", 7, 1, 1},
		{"no explicit session cannot read an explicit scope", "", " ", 7, 1, 1},
		{"no authenticated tenant", "scope-1", " ", 0, 0, 0},
	} {
		t.Run(tt.name, func(t *testing.T) {
			body := []byte(fmt.Sprintf(`{"model":"deepseek-reasoner","input":[
				{"type":"reasoning","id":%q,"summary":[],"encrypted_content":"opaque"},
				{"type":"message","role":"assistant","content":"answer"},
				{"type":"message","role":"user","content":"next"}]}`, itemID))
			c := newDeepSeekChatFallbackContext(t, body)
			c.Request.Header.Set("Session-Id", tt.session)
			if tt.keyID > 0 {
				c.Set("api_key", &APIKey{ID: tt.keyID, UserID: tt.userID})
			}
			cache.reads = nil
			upstream := newOKChatCompletionsUpstream("rid_reasoning_roundtrip", deepSeekChatFallbackOKBody)
			svc.httpUpstream = upstream
			_, err := svc.Forward(c.Request.Context(), c, account, body)
			require.NoError(t, err)
			require.Equal(t, tt.want, gjson.GetBytes(upstream.lastBody, "messages.0.reasoning_content").String())
			require.Len(t, cache.reads, tt.reads)
		})
	}
}

func TestForwardResponses_ChatFallbackCachesBufferedReasoningForChatEntry(t *testing.T) {
	gin.SetMode(gin.TestMode)
	body := []byte(`{"model":"gpt-5.4","input":"start","prompt_cache_key":"body-session"}`)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	c.Set("api_key", &APIKey{ID: 7, UserID: 1})
	cache := &reasoningRecordingCache{}
	svc := &OpenAIGatewayService{
		cfg:          rawChatCompletionsTestConfig(),
		cache:        cache,
		httpUpstream: newOKChatCompletionsUpstream("rid_reasoning_buffered", `{"choices":[{"index":0,"message":{"role":"assistant","content":"answer","reasoning_content":"  native\ntext\t "},"finish_reason":"stop"}]}`),
	}
	svc.cfg.JWT.Secret = "fixture-reasoning-cache-secret"
	account := forceChatResponsesFallbackAccount()
	_, err := svc.Forward(c.Request.Context(), c, account, body)
	require.NoError(t, err)
	item := gjson.Get(rec.Body.String(), `output.#(type=="reasoning")`)
	itemID := item.Get("id").String()
	require.NotEmpty(t, itemID)
	require.False(t, item.Get("ChatReasoningParts").Exists())
	key := svc.responsesReasoningCache(c.Request.Context(), c, body).key(itemID)
	require.Equal(t, map[ReasoningContentKey][]string{key: {"  native\ntext\t "}}, cache.sets)

	for _, tt := range []struct {
		name string
		key  int64
		id   string
		want string
	}{
		{"same key", 7, itemID, "  native\ntext\t "},
		{"padded ID", 7, " \t" + itemID + "\u00a0", "  native\ntext\t "},
		{"other key", 8, itemID, ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			body := []byte(fmt.Sprintf(`{"model":"gpt-5.4","prompt_cache_key":"body-session","input":[
				{"type":"reasoning","id":%q,"summary":[]},
				{"role":"assistant","content":"answer"},
				{"role":"user","content":"next"}]}`, tt.id))
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", bytes.NewReader(body))
			c.Set("api_key", &APIKey{ID: tt.key, UserID: 1})
			upstream := newOKChatCompletionsUpstream("rid_reasoning_chat", `{"choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`)
			svc.httpUpstream = upstream
			_, err := svc.ForwardAsChatCompletions(c.Request.Context(), c, account, body, "", "")
			require.NoError(t, err)
			got := gjson.GetBytes(upstream.lastBody, "messages.0.reasoning_content")
			require.Equal(t, tt.want, got.String())
			require.Equal(t, tt.want != "", got.Exists())
		})
	}
}

// 请求侧：encrypted-only reasoning item（无明文 summary）经缓存回查补回
// reasoning_content。请求 summary 可以参与本次转换，缓存值由上游响应决定。
func TestForwardResponses_ChatFallbackRestoresReasoningFromCache(t *testing.T) {
	gin.SetMode(gin.TestMode)

	body := []byte(`{
		"model":"deepseek-reasoner",
		"stream":false,
		"prompt_cache_key":"body-session",
		"input":[
			{"type":"reasoning","id":"item_plain","summary":[{"type":"summary_text","text":"plain thinking"}]},
			{"type":"function_call","call_id":"call_0","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_0","output":"ok"},
			{"type":"reasoning","id":"item_enc1","summary":[],"encrypted_content":"opaque"},
			{"type":"function_call","call_id":"call_1","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_1","output":"ok"},
			{"type":"reasoning","id":"item_cold","summary":[]},
			{"type":"reasoning","id":"item_enc1","summary":[]},
			{"type":"message","role":"user","content":[{"type":"input_text","text":"go on"}]}
		]
	}`)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("api_key", &APIKey{ID: 10})

	upstream := &httpUpstreamRecorder{resp: &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}, "x-request-id": []string{"rid_reasoning_cache_restore"}},
		Body: io.NopCloser(strings.NewReader(
			`{"id":"chatcmpl_restore","object":"chat.completion","model":"deepseek-reasoner","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}`,
		)),
	}}
	cache := &reasoningRecordingCache{}
	svc := &OpenAIGatewayService{
		cfg:          rawChatCompletionsTestConfig(),
		httpUpstream: upstream,
		cache:        cache,
	}

	svc.cfg.JWT.Secret = "fixture-reasoning-cache-secret"
	scope := svc.responsesReasoningCache(c.Request.Context(), c, body)
	cache.legacy = map[string]string{"item_plain": "ignored legacy", "item_enc1": "ignored legacy", "item_cold": "legacy"}
	cache.sets = map[ReasoningContentKey][]string{
		scope.key("item_enc1"):  {"cached thinking"},
		scope.key("item_plain"): {"upstream thinking"},
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), time.Second)
	defer cancel()
	result, err := svc.Forward(ctx, c, forceChatResponsesFallbackAccount(), body)
	require.NoError(t, err)
	require.NotNil(t, result)

	// 明文 summary 的 assistant 工具调用消息：reasoning_content 来自 summary 本身。
	require.Equal(t, "plain thinking", gjson.GetBytes(upstream.lastBody, "messages.0.reasoning_content").String())
	require.Equal(t, "call_0", gjson.GetBytes(upstream.lastBody, "messages.0.tool_calls.0.id").String())
	require.Equal(t, "tool", gjson.GetBytes(upstream.lastBody, "messages.1.role").String())
	// encrypted-only 的 assistant 工具调用消息：reasoning_content 来自缓存回查。
	require.Equal(t, "cached thinking", gjson.GetBytes(upstream.lastBody, "messages.2.reasoning_content").String())
	require.Equal(t, "call_1", gjson.GetBytes(upstream.lastBody, "messages.2.tool_calls.0.id").String())
	require.Equal(t, "tool", gjson.GetBytes(upstream.lastBody, "messages.3.role").String())

	require.Equal(t, [][]ReasoningContentKey{{scope.key("item_enc1"), scope.key("item_cold")}}, cache.reads)
	require.Equal(t, [][]string{{"item_cold"}}, cache.legacyReads)
	require.Equal(t, cache.readDeadlines, cache.legacyDeadlines)
	require.Positive(t, cache.readBudget)
	require.LessOrEqual(t, cache.readBudget, time.Second)
	require.Len(t, cache.sets, 2)
	require.Equal(t, []string{"upstream thinking"}, cache.sets[scope.key("item_plain")])
}

func TestResponsesReasoningCacheKeySeparatesScopeAndComponentBoundaries(t *testing.T) {
	derive := func(keyID int64, source openAISessionSource, session, item string) ReasoningContentKey {
		scope := scopedResponsesReasoningCache{scope: reasoningCacheScopeDigest("fixture-reasoning-cache-secret", keyID, source, session)}
		return scope.key(item)
	}
	base := derive(7, openAISessionHeader, "ab", "c")
	require.Equal(t, base, derive(7, openAISessionHeader, "ab", "c"))
	require.NotEqual(t, base, derive(7, openAISessionHeader, "a", "bc"))
	require.NotEqual(t, base, derive(8, openAISessionHeader, "ab", "c"))
	require.NotEqual(t, base, derive(7, openAISessionBody, "ab", "c"))
	require.NotEqual(t, base, derive(7, openAISessionGrokHeader, "ab", "c"))
	require.NotEqual(t, base, derive(7, openAISessionHeader, "ab", " c"))
	require.NotEqual(t, derive(7, openAISessionNone, "", "c"), derive(7, openAISessionBody, "", "c"))
}

func TestForwardResponses_ChatFallbackReasoningHistory(t *testing.T) {
	gin.SetMode(gin.TestMode)
	account := forceChatResponsesFallbackAccount()
	cache := &reasoningRecordingCache{}
	svc := &OpenAIGatewayService{
		cfg:          rawChatCompletionsTestConfig(),
		cache:        cache,
		httpUpstream: newOKChatCompletionsUpstream("rid_reasoning_first", `{"choices":[{"index":0,"message":{"role":"assistant","content":"answer","reasoning_content":"native"},"finish_reason":"stop"}]}`),
	}
	svc.cfg.JWT.Secret = "fixture-reasoning-cache-secret"

	newRequest := func(body []byte, keyID int64) (*gin.Context, *httptest.ResponseRecorder) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
		c.Set("api_key", &APIKey{ID: keyID, UserID: 1})
		return c, rec
	}
	initial := []byte(`{"model":"gpt-5.4","input":"start"}`)
	c, rec := newRequest(initial, 7)
	_, err := svc.Forward(c.Request.Context(), c, account, initial)
	require.NoError(t, err)
	itemID := gjson.Get(rec.Body.String(), `output.#(type=="reasoning").id`).String()
	require.Regexp(t, `^rs_[0-9a-f]{24}$`, itemID)
	require.Len(t, cache.sets, 1)

	for _, tc := range []struct {
		name, id, legacy, want string
		keyID                  int64
		readErr                error
		parts                  []string
		lookBack               bool
	}{
		{name: "cold miss", id: "rs_missing", keyID: 7, lookBack: true},
		{name: "upgrade hit", id: "rs_upgrade", legacy: "first\nsecond", want: "first\nsecond", keyID: 7, lookBack: true},
		{name: "no-session hit beats legacy", id: itemID, legacy: "legacy", want: "native", keyID: 7},
		{name: "whitespace-only scoped hit beats legacy", id: "rs_blank", legacy: "legacy", keyID: 7, parts: []string{"", "   ", ""}},
		{name: "other key", id: itemID, keyID: 8, lookBack: true},
		{name: "read error", id: itemID, legacy: "legacy", keyID: 7, readErr: context.DeadlineExceeded},
		{name: "conflict", id: itemID, legacy: "legacy", keyID: 7, readErr: ErrReasoningContentConflict},
		{name: "no declared item", keyID: 7},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cache.readErr = tc.readErr
			cache.legacy = map[string]string{tc.id: tc.legacy}
			if tc.parts != nil {
				key := svc.responsesReasoningCache(c.Request.Context(), c, initial).key(tc.id)
				cache.sets[key] = tc.parts
				defer delete(cache.sets, key)
			}
			initialWrites := len(cache.sets)
			for _, entry := range []string{"/v1/responses", "/v1/chat/completions"} {
				t.Run(entry, func(t *testing.T) {
					cache.legacyReads = nil
					reasoning := ""
					if tc.id != "" {
						reasoning = fmt.Sprintf(`{"type":"reasoning","id":%q,"summary":[],"encrypted_content":"opaque"},`, tc.id)
					}
					body := []byte(`{"model":"gpt-5.4","input":[` + reasoning + `
						{"type":"function_call","call_id":"call_1","name":"get_value","arguments":"{}"},
						{"type":"function_call_output","call_id":"call_1","output":"ok"},
						{"role":"user","content":"next"}]}`)
					upstream := newOKChatCompletionsUpstream("rid_reasoning_next", `{"choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`)
					svc.httpUpstream = upstream
					c, rec := newRequest(body, tc.keyID)
					c.Request.URL.Path = entry
					var err error
					if entry == "/v1/responses" {
						_, err = svc.Forward(c.Request.Context(), c, account, body)
					} else {
						_, err = svc.ForwardAsChatCompletions(c.Request.Context(), c, account, body, "", "")
					}
					require.NoError(t, err)
					require.Equal(t, http.StatusOK, rec.Code)
					require.Len(t, upstream.requests, 1)
					require.Equal(t, "/v1/chat/completions", upstream.lastReq.URL.Path)
					got := gjson.GetBytes(upstream.lastBody, "messages.0.reasoning_content")
					require.Equal(t, "call_1", gjson.GetBytes(upstream.lastBody, "messages.0.tool_calls.0.id").String())
					require.Equal(t, tc.want, got.String())
					require.Equal(t, tc.want != "", got.Exists())
					if tc.lookBack {
						require.Equal(t, [][]string{{tc.id}}, cache.legacyReads)
					} else {
						require.Empty(t, cache.legacyReads)
					}
					require.Len(t, cache.sets, initialWrites, "legacy hits must never be migrated")
				})
			}
		})
	}
}

func TestForwardResponses_ChatFallbackLongReasoningHistory(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, entry := range []string{"/v1/responses", "/v1/chat/completions"} {
		for _, count := range []int{65, 200, 1000} {
			t.Run(fmt.Sprintf("%s/%d", entry, count), func(t *testing.T) {
				cfg := rawChatCompletionsTestConfig()
				cfg.JWT.Secret = "fixture-reasoning-cache-secret"
				cache := &reasoningRecordingCache{
					sets: make(map[ReasoningContentKey][]string), legacy: make(map[string]string),
				}
				svc := &OpenAIGatewayService{cfg: cfg, cache: cache}
				account := forceChatResponsesFallbackAccount()
				forward := func(body []byte) []byte {
					rec := httptest.NewRecorder()
					c, _ := gin.CreateTestContext(rec)
					c.Request = httptest.NewRequest(http.MethodPost, entry, bytes.NewReader(body))
					c.Set("api_key", &APIKey{ID: 7})
					upstream := newOKChatCompletionsUpstream("rid_long_history", `{"choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`)
					svc.httpUpstream = upstream
					ctx := c.Request.Context()
					var err error
					if entry == "/v1/responses" {
						_, err = svc.Forward(ctx, c, account, body)
					} else {
						_, err = svc.ForwardAsChatCompletions(ctx, c, account, body, "", "")
					}
					require.NoError(t, err)
					require.Equal(t, http.StatusOK, rec.Code)
					require.Len(t, upstream.requests, 1)
					require.Equal(t, "/v1/chat/completions", upstream.lastReq.URL.Path)
					return upstream.lastBody
				}

				const assistantAndUser = `{"role":"assistant","content":"answer"},{"role":"user","content":"next"},`
				var idsOnly, inline strings.Builder
				scope := scopedResponsesReasoningCache{scope: reasoningCacheScopeDigest(cfg.JWT.Secret, 7, openAISessionNone, "")}
				for i := range count {
					id := fmt.Sprintf("rs_%024x", i)
					reasoning := fmt.Sprintf("step %d", i)
					fmt.Fprintf(&idsOnly, `{"type":"reasoning","id":%q},`+assistantAndUser, id)
					fmt.Fprintf(&inline, `{"type":"reasoning","id":%q,"summary":[{"type":"summary_text","text":%q}]},`+assistantAndUser, id, reasoning)
					cache.legacy[id] = reasoning
					cache.sets[scope.key(id)] = []string{"step ", fmt.Sprint(i)}
				}
				body := func(items *strings.Builder) []byte {
					return []byte(`{"model":"gpt-5.4","input":[` + strings.TrimSuffix(items.String(), ",") + `]}`)
				}
				want := forward(body(&inline))
				require.Empty(t, cache.reads)
				fields := gjson.GetBytes(want, "messages.#(role==assistant)#.reasoning_content").Array()
				require.Len(t, fields, count)
				for i, field := range fields {
					require.Equal(t, fmt.Sprintf("step %d", i), field.String())
				}

				batches := (count + responsesReasoningReadBatchSize - 1) / responsesReasoningReadBatchSize
				require.Equal(t, want, forward(body(&idsOnly)))
				require.Len(t, cache.reads, batches)
				require.Empty(t, cache.legacyReads)

				cache.reads = nil
				clear(cache.sets)
				require.Equal(t, want, forward(body(&idsOnly)))
				require.Len(t, cache.reads, batches)
				require.Len(t, cache.legacyReads, batches)
				for i, batch := range cache.legacyReads {
					start := i * responsesReasoningReadBatchSize
					require.Len(t, batch, min(responsesReasoningReadBatchSize, count-start))
					require.Len(t, cache.reads[i], len(batch))
				}
			})
		}
	}
}

func TestResponsesReasoningCacheUsesIngressSessionEvidence(t *testing.T) {
	gin.SetMode(gin.TestMode)
	svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), cache: &reasoningRecordingCache{}}
	svc.cfg.JWT.Secret = "fixture-reasoning-cache-secret"
	grok := newGrokCacheTestContext(7)
	grok.Request.Header.Set(grokConversationIDHeader, "native-session")
	scope := func(c *gin.Context, body string) ReasoningContentKey {
		return svc.responsesReasoningCache(c.Request.Context(), c, []byte(body)).key("item_fixture")
	}

	t.Run("Grok native header beats body and requires a Grok group", func(t *testing.T) {
		nativeOnly := `{"model":"grok","input":"hello"}`
		withBody := `{"model":"grok","input":"hello","prompt_cache_key":"body-session"}`
		require.Equal(t, "native-session", svc.ExtractSessionID(grok, []byte(withBody)))
		firstScope := scope(grok, nativeOnly)
		require.Equal(t, firstScope, scope(grok, withBody))
		grok.Request.Header.Set(grokConversationIDHeader, "other-session")
		require.NotEqual(t, firstScope, scope(grok, withBody))

		plain := newGrokCacheTestContext(7)
		plain.Set("api_key", &APIKey{ID: 7, Group: &Group{Platform: PlatformOpenAI}})
		require.Equal(t, scope(plain, withBody), scope(newGrokCacheTestContext(7), withBody))
		plain.Request.Header.Set(grokConversationIDHeader, "native-session")
		require.Equal(t, scope(plain, withBody), scope(newGrokCacheTestContext(7), withBody))
	})
	t.Run("sticky fallback seeds do not identify an explicit session", func(t *testing.T) {
		c := newGrokCacheTestContext(7)
		chain := `{"model":"grok","previous_response_id":"resp_fixture","input":"first"}`
		require.Equal(t, "grok-prev-resp:resp_fixture", svc.ExtractSessionID(c, []byte(chain)))
		require.Equal(t, scope(c, chain), scope(c, `{"model":"grok","input":"other"}`))
	})
	t.Run("body session uses the value sent upstream", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		body := []byte(`{"model":"gpt-5.4","prompt_cache_key":" review ","input":"hello"}`)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
		c.Set("api_key", &APIKey{ID: 7})
		upstream := newOKChatCompletionsUpstream("rid_session", `{"choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`)
		svc.httpUpstream = upstream
		_, err := svc.Forward(c.Request.Context(), c, forceChatResponsesFallbackAccount(), body)
		require.NoError(t, err)
		require.Equal(t, " review ", gjson.GetBytes(upstream.lastBody, "prompt_cache_key").String())
		require.NotEqual(t, scope(c, string(body)), scope(c, `{"prompt_cache_key":"review"}`))
	})
}

func TestForwardResponses_ChatFallbackStoreFalseReasoning(t *testing.T) {
	gin.SetMode(gin.TestMode)
	chat := forceChatResponsesFallbackAccount()
	cache := &reasoningRecordingCache{}
	svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), cache: cache}
	svc.cfg.JWT.Secret = "fixture-reasoning-cache-secret"

	forward := func(account *Account, body []byte, upstream *httpUpstreamRecorder) (*httptest.ResponseRecorder, error) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
		c.Set("api_key", &APIKey{ID: 7})
		svc.httpUpstream = upstream
		_, err := svc.Forward(c.Request.Context(), c, account, body)
		return rec, err
	}
	initial := []byte(`{"model":"gpt-5.4","prompt_cache_key":"session","input":"start"}`)
	upstream := newOKChatCompletionsUpstream("rid_store_initial", `{"choices":[{"index":0,"message":{"role":"assistant","content":[{"type":"thinking","thinking":"native"},{"type":"thinking","thinking":"second"},{"type":"text","text":"answer"}]},"finish_reason":"stop"}]}`)
	rec, err := forward(chat, initial, upstream)
	require.NoError(t, err)
	firstID := gjson.Get(rec.Body.String(), "output.0.id").String()
	secondID := gjson.Get(rec.Body.String(), "output.1.id").String()
	require.Regexp(t, `^rs_[0-9a-f]{24}$`, firstID)
	require.Regexp(t, `^rs_[0-9a-f]{24}$`, secondID)
	require.Len(t, cache.sets, 2)
	// Baseline cleanup drops the first item and strips the second item's ID
	// before either protocol receives the request.
	body := []byte(fmt.Sprintf(`{"model":"gpt-5.4","prompt_cache_key":"session","store":false,"input":[{"type":"reasoning","id":%q,"summary":[]},{"type":"function_call","call_id":"call_a","name":"get_value","arguments":"{}"},{"type":"function_call_output","call_id":"call_a","output":"ok"},{"type":"reasoning","id":%q,"summary":[],"encrypted_content":"opaque"},{"type":"function_call","call_id":"call_b","name":"get_value","arguments":"{}"},{"type":"function_call_output","call_id":"call_b","output":"ok"}]}`, firstID, secondID))
	t.Run("Chat preserves baseline cleanup", func(t *testing.T) {
		upstream := newOKChatCompletionsUpstream("rid_store_chat", `{"choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`)
		rec, err := forward(chat, body, upstream)
		require.NoError(t, err)
		require.Equal(t, http.StatusOK, rec.Code)
		require.Equal(t, "/v1/chat/completions", upstream.lastReq.URL.Path)
		require.False(t, gjson.GetBytes(upstream.lastBody, "messages.0.reasoning_content").Exists())
		require.False(t, gjson.GetBytes(upstream.lastBody, "messages.2.reasoning_content").Exists())
		require.Empty(t, cache.reads)
		require.Empty(t, cache.legacyReads)
	})

	t.Run("native Responses keeps established wire bytes", func(t *testing.T) {
		cache.reads = nil
		native := rawChatCompletionsTestAccount()
		native.Extra = map[string]any{openai_compat.ExtraKeyResponsesMode: string(openai_compat.ResponsesSupportModeForceResponses)}
		upstream := newOKChatCompletionsUpstream("rid_store_native", `{"id":"resp_fixture","object":"response","status":"completed","output":[]}`)
		rec, err := forward(native, body, upstream)
		require.NoError(t, err)
		require.Equal(t, http.StatusOK, rec.Code)
		require.Empty(t, cache.reads)
		require.Equal(t, "/v1/responses", upstream.lastReq.URL.Path)
		require.Equal(t, `{"model":"gpt-5.4","prompt_cache_key":"session","store":false,"input":[{"type":"function_call","call_id":"call_a","name":"get_value","arguments":"{}"},{"type":"function_call_output","call_id":"call_a","output":"ok"},{"encrypted_content":"opaque","summary":[],"type":"reasoning"},{"type":"function_call","call_id":"call_b","name":"get_value","arguments":"{}"},{"type":"function_call_output","call_id":"call_b","output":"ok"}]}`, string(upstream.lastBody))
	})
}

func TestResponsesReasoningCacheSharesReadBudget(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx := t.Context()
		started := time.Now()
		store := &reasoningRecordingCache{afterScopedRead: func() { time.Sleep(500 * time.Millisecond) }}
		cache := &scopedResponsesReasoningCache{store: store}
		cache.lookup(ctx, c, []string{"rs_first"})
		time.Sleep(3 * time.Second)
		retry := &scopedResponsesReasoningCache{store: store}
		store.afterScopedRead = func() { time.Sleep(1500 * time.Millisecond) }
		retry.lookup(ctx, c, []string{"rs_second"})
		retry.lookup(ctx, c, []string{"rs_third"})
		require.Equal(t, []time.Time{started.Add(2 * time.Second), started.Add(5 * time.Second)}, store.readDeadlines)
		require.Equal(t, []time.Time{started.Add(2 * time.Second)}, store.legacyDeadlines)
	})
}

func TestResponsesReasoningCacheSharesReadBytesAcrossChunksAndAttempts(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx := t.Context()
	budget := &reasoningCacheReadBudget{bytes: ReasoningCacheReadBytes{Remaining: 12}}
	c.Set(responsesReasoningReadBudgetKey, budget)
	store := &reasoningRecordingCache{
		sets:   make(map[ReasoningContentKey][]string),
		legacy: map[string]string{"first": "old", "too-large": "large", "after": "x"},
	}
	cache := &scopedResponsesReasoningCache{store: store}
	store.sets[cache.key("second")] = []string{"new"}
	ids := make([]string, responsesReasoningReadBatchSize*2+1)
	for i := range ids {
		ids[i] = fmt.Sprintf("rs_%d", i)
	}
	ids[0], ids[1] = "first", "second"
	ids[responsesReasoningReadBatchSize] = "too-large"
	ids[len(ids)-1] = "after"
	require.Equal(t, map[string]string{"first": "old", "second": "new"}, cache.lookup(ctx, c, ids))
	require.Zero(t, budget.bytes.Remaining)
	require.Len(t, store.reads, 2)
	require.Len(t, store.legacyReads, 2)
	retry := &scopedResponsesReasoningCache{store: store}
	require.Empty(t, retry.lookup(ctx, c, []string{"after"}))
	require.Len(t, store.reads, 2)
	require.Len(t, store.legacyReads, 2)
}

func TestResponsesReasoningCacheRetainsCompletedChunks(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	deadline, _ := ctx.Deadline()
	store := &reasoningRecordingCache{
		sets: make(map[ReasoningContentKey][]string), legacy: make(map[string]string),
	}
	scope := &scopedResponsesReasoningCache{store: store}
	ids := make([]string, 2*responsesReasoningReadBatchSize+1)
	for i := range ids {
		ids[i] = fmt.Sprintf("rs_%d", i)
	}
	store.legacy[ids[0]] = "from first legacy batch"
	store.sets[scope.key(ids[responsesReasoningReadBatchSize])] = []string{"from second scoped batch"}
	store.legacy[ids[responsesReasoningReadBatchSize+1]] = "would require a second legacy batch"
	store.sets[scope.key(ids[len(ids)-1])] = []string{"would require a third scoped batch"}
	store.afterScopedRead = func() {
		if len(store.reads) == 2 {
			cancel()
		}
	}
	require.Equal(t, map[string]string{
		ids[0]:                               "from first legacy batch",
		ids[responsesReasoningReadBatchSize]: "from second scoped batch",
	}, scope.lookup(ctx, c, ids))
	require.Equal(t, []time.Time{deadline, deadline}, store.readDeadlines)
	require.Equal(t, []time.Time{deadline}, store.legacyDeadlines)
}

func TestResponsesReasoningCacheSharesWriteBudget(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		started := time.Now()
		store := &reasoningRecordingCache{beforeWrite: func(context.Context) { time.Sleep(500 * time.Millisecond) }}
		cache := &scopedResponsesReasoningCache{store: store, writeParent: t.Context()}
		cache.cacheItem(&apicompat.ResponsesOutput{Type: "reasoning", ID: "  item_a\t", ChatReasoningParts: []string{"first"}})
		time.Sleep(3 * time.Second)
		store.beforeWrite = func(ctx context.Context) { <-ctx.Done() }
		cache.cacheItem(&apicompat.ResponsesOutput{Type: "reasoning", ID: "item_b", ChatReasoningParts: []string{"second"}})
		cache.cacheItem(&apicompat.ResponsesOutput{Type: "reasoning", ID: "item_c", ChatReasoningParts: []string{"skipped"}})
		require.Equal(t, []time.Time{started.Add(2 * time.Second), started.Add(5 * time.Second)}, store.writeDeadlines)
		require.Equal(t, []string{"first"}, store.sets[cache.key("item_a")])
		require.Len(t, store.sets, 2)
	})
}

func TestResponsesReasoningCacheWriteHonorsParentDeadlineDuringDrain(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		parent, cancel := context.WithTimeout(t.Context(), time.Second)
		deadline, _ := parent.Deadline()
		cancel()
		store := &reasoningRecordingCache{}
		cache := &scopedResponsesReasoningCache{store: store, writeParent: parent}
		item := &apicompat.ResponsesOutput{Type: "reasoning", ID: "item", ChatReasoningParts: []string{"first"}}
		cache.cacheItem(item)
		require.Len(t, store.writeDeadlines, 1)
		time.Sleep(time.Second)
		cache.cacheItem(item)
		require.Equal(t, []time.Time{deadline}, store.writeDeadlines)
	})
}

type delayedReasoningChunk struct {
	io.Reader
	delay time.Duration
}

func (r *delayedReasoningChunk) Read(p []byte) (int, error) {
	time.Sleep(r.delay)
	r.delay = 0
	return r.Reader.Read(p)
}

func TestForwardResponses_ChatFallbackCachesReasoningAcrossDelayedStreamItems(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		store := &reasoningRecordingCache{}
		svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), cache: store}
		svc.cfg.JWT.Secret = "fixture-reasoning-cache-secret"
		account := forceChatResponsesFallbackAccount()
		forward := func(body []byte) *httptest.ResponseRecorder {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
			c.Set("api_key", &APIKey{ID: 7})
			_, err := svc.Forward(c.Request.Context(), c, account, body)
			require.NoError(t, err)
			require.Equal(t, http.StatusOK, rec.Code)
			return rec
		}
		typedItem := func(text string) io.Reader {
			return strings.NewReader(fmt.Sprintf(`data: {"choices":[{"index":0,"delta":{"content":[{"type":"thinking","thinking":%q},{"type":"text","text":"answer"}]}}]}`+"\n\n", text))
		}
		texts := []string{"alpha", "beta", "gamma"}
		svc.httpUpstream = &httpUpstreamRecorder{resp: &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
			Body: io.NopCloser(io.MultiReader(typedItem(texts[0]),
				&delayedReasoningChunk{Reader: typedItem(texts[1]), delay: 2300 * time.Millisecond},
				&delayedReasoningChunk{Reader: typedItem(texts[2]), delay: 3 * time.Second},
				strings.NewReader(`data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}`+"\n\ndata: [DONE]\n\n"))),
		}}
		stream := forward([]byte(`{"model":"gpt-5.4","input":"start","stream":true}`))
		var ids []string
		for _, line := range strings.Split(stream.Body.String(), "\n") {
			if data, ok := strings.CutPrefix(line, "data: "); ok &&
				gjson.Get(data, "type").String() == "response.output_item.done" && gjson.Get(data, "item.type").String() == "reasoning" {
				ids = append(ids, gjson.Get(data, "item.id").String())
			}
		}
		require.Len(t, ids, len(texts))
		for i, id := range ids {
			body := []byte(fmt.Sprintf(`{"model":"gpt-5.4","input":[{"type":"reasoning","id":%q},{"role":"assistant","content":"answer"},{"role":"user","content":"next"}]}`, id))
			upstream := newOKChatCompletionsUpstream("rid_followup", `{"choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`)
			svc.httpUpstream = upstream
			forward(body)
			require.Len(t, upstream.requests, 1)
			require.Equal(t, texts[i], gjson.GetBytes(upstream.lastBody, "messages.0.reasoning_content").String())
		}
	})
}
