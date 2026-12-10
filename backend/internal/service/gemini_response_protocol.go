package service

import (
	"bytes"
	"encoding/json"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/tidwall/gjson"
)

// Validate the provider envelope before relaying native bytes. Google error
// and safety envelopes retain their established signal/error policy handling.
func validateGeminiResponseProtocol(raw []byte) error {
	if !json.Valid(raw) {
		return geminiProtocolMismatch()
	}
	raw, _ = unwrapGeminiResponse(raw)
	v := gjson.ParseBytes(raw)
	if v.IsArray() {
		for _, item := range v.Array() {
			if err := validateGeminiResponseProtocol([]byte(item.Raw)); err != nil {
				return err
			}
		}
		if len(v.Array()) == 0 {
			return geminiProtocolMismatch()
		}
		return nil
	}
	if !v.IsObject() {
		return geminiProtocolMismatch()
	}
	typeName := v.Get("type").String()
	if typeName == "message" || typeName == "error" || strings.HasPrefix(typeName, "message_") || strings.HasPrefix(typeName, "content_block_") || strings.HasPrefix(typeName, "response.") || v.Get("choices").Exists() || v.Get("object").String() == "response" {
		return geminiProtocolMismatch()
	}
	if e := v.Get("error"); e.IsObject() {
		// OpenAI error objects use type/param and often a string code.
		// Google Status uses a numeric code and optional status or message.
		code := e.Get("code")
		if e.Get("type").Exists() || e.Get("param").Exists() || (code.Exists() && code.Type != gjson.Number) {
			return geminiProtocolMismatch()
		}
		if code.Type == gjson.Number || e.Get("status").Type == gjson.String || e.Get("message").Type == gjson.String {
			return nil
		}
		return geminiProtocolMismatch()
	}
	if v.Get("candidates").IsArray() || v.Get("usageMetadata").IsObject() || v.Get("promptFeedback").IsObject() || v.Get("totalTokens").Type == gjson.Number {
		return nil
	}
	// Some providers send identity metadata before content.
	if v.Get("modelVersion").Type == gjson.String || v.Get("responseId").Type == gjson.String {
		return nil
	}
	return geminiProtocolMismatch()
}

// A small number of Gemini-compatible relays emit data: {} as a progress
// frame before the first response candidate. Accept it only in an SSE stream
// and leave it out of response facts so a later candidate or error frame owns
// the outcome.
func isGeminiEmptySSEPayload(raw []byte) bool {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || !gjson.ValidBytes(raw) {
		return false
	}
	value := gjson.ParseBytes(raw)
	if !value.IsObject() {
		return false
	}
	empty := true
	value.ForEach(func(_, _ gjson.Result) bool {
		empty = false
		return false
	})
	return empty
}

func geminiProtocolMismatch() error {
	return &apicompat.UpstreamConversionError{SourceProtocol: "gemini", Field: "response", Reason: "upstream response does not match the Gemini protocol"}
}

func geminiForeignSSELine(line string) bool {
	event := strings.TrimSpace(strings.TrimPrefix(line, "event:"))
	return strings.HasPrefix(event, "message_") || strings.HasPrefix(event, "content_block_") || strings.HasPrefix(event, "response.")
}
