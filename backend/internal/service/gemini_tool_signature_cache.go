package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/json"
	"fmt"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

// Clients may discard provider-specific extensions when replaying tool calls.
// Reuse the bounded, conflict-aware reasoning store for same-source signatures.
// Keys bind the tenant, account, mapped model, call ID, name and arguments.
type geminiToolSignatureCache struct {
	store ResponsesReasoningCache
	scope ReasoningContentKey
	time  reasoningCacheTimeBudget
}

const geminiToolSignatureCacheKey = "gemini_tool_signature_cache"

func (s *GeminiMessagesCompatService) restoreToolSignatures(ctx context.Context, c *gin.Context, account *Account, model string, body []byte) []byte {
	c.Set(geminiToolSignatureCacheKey, nil)
	store, ok := s.cache.(ResponsesReasoningCache)
	if !ok || s.cfg == nil || s.cfg.JWT.Secret == "" || getAPIKeyIDFromContext(c) <= 0 {
		return body
	}
	mac := hmac.New(sha256.New, []byte(s.cfg.JWT.Secret))
	_, _ = fmt.Fprintf(mac, "gemini_tool_signatures/%d/%d/%s", getAPIKeyIDFromContext(c), account.ID, model)
	cache := &geminiToolSignatureCache{store: store}
	mac.Sum(cache.scope[:0])
	c.Set(geminiToolSignatureCacheKey, cache)

	type missingCall struct {
		path string
		key  ReasoningContentKey
	}
	var missing []missingCall
	var keys []ReasoningContentKey
	for i, message := range gjson.GetBytes(body, "messages").Array() {
		if message.Get("role").String() != "assistant" {
			continue
		}
		for j, block := range message.Get("content").Array() {
			if block.Get("type").String() != "tool_use" || block.Get("signature").String() != "" {
				continue
			}
			key := cache.key(block.Get("id").String(), block.Get("name").String(), block.Get("input").Raw)
			if key != (ReasoningContentKey{}) {
				missing = append(missing, missingCall{path: fmt.Sprintf("messages.%d.content.%d.signature", i, j), key: key})
				keys = append(keys, key)
			}
		}
	}
	if len(keys) == 0 {
		return body
	}
	readCtx, finish := cache.time.start(ctx, false)
	if readCtx == nil {
		return body
	}
	budget := &ReasoningCacheReadBytes{Remaining: 4 << 20}
	results := store.GetReasoningContents(readCtx, keys, budget)
	finish()
	for _, call := range missing {
		result := results[call.key]
		if result.Err == nil && len(result.Parts) == 1 {
			if restored, err := sjson.SetBytes(body, call.path, result.Parts[0]); err == nil {
				body = restored
			}
		}
	}
	return body
}

func (s *geminiToolSignatureCache) key(id, name, arguments string) ReasoningContentKey {
	if id == "" || name == "" {
		return ReasoningContentKey{}
	}
	var args any
	if decodeOpenAIJSONUseNumber([]byte(arguments), &args) != nil {
		return ReasoningContentKey{}
	}
	canonical, err := json.Marshal(args)
	if err != nil {
		return ReasoningContentKey{}
	}
	mac := hmac.New(sha256.New, s.scope[:])
	for i, value := range [][]byte{[]byte(id), []byte(name), canonical} {
		_, _ = mac.Write(appendReasoningKeyPart(nil, byte(i), value))
	}
	var key ReasoningContentKey
	mac.Sum(key[:0])
	return key
}

func rememberGeminiToolSignature(c *gin.Context, id, name, arguments, signature string) {
	v, _ := c.Get(geminiToolSignatureCacheKey)
	cache, _ := v.(*geminiToolSignatureCache)
	if cache == nil || signature == "" || !apicompat.ReasoningCachePartsFit([]string{signature}) {
		return
	}
	key := cache.key(id, name, arguments)
	if key == (ReasoningContentKey{}) {
		return
	}
	ctx, finish := cache.time.start(c.Request.Context(), true)
	if ctx == nil {
		return
	}
	err := cache.store.SetReasoningContent(ctx, key, []string{signature})
	finish()
	if err != nil {
		resilienceNotice := apicompat.ConversionNotice{Field: "tool.signature_cache", Action: "unavailable"}
		recordGeminiConversion(geminiCompatResponseOptions(c), resilienceNotice.Field, resilienceNotice.Action)
	}
}
