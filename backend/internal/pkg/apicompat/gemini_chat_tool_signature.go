package apicompat

import (
	"bytes"
	"strings"

	"github.com/tidwall/gjson"
)

// ReadGeminiToolSignatures captures Google's Chat extension on the source
// occurrence. Only Gemini-bound callers invoke it. The extension stays off
// the Responses wire and never changes Chat validation.
func (r *ChatCompletionsRequest) ReadGeminiToolSignatures(body []byte) bool {
	if !bytes.Contains(body, []byte("extra_content")) && !bytes.ContainsRune(body, '\\') {
		return false
	}
	messages := uniqueGeminiChatMember(gjson.ParseBytes(body), "messages").Array()
	if len(messages) != len(r.Messages) {
		return false
	}
	var found bool
	for i, raw := range messages {
		m := &r.Messages[i]
		if m.Role != "assistant" || uniqueGeminiChatMember(raw, "role").Str != m.Role || len(m.ToolCalls) == 0 {
			continue
		}
		calls := uniqueGeminiChatMember(raw, "tool_calls").Array()
		if len(calls) != len(m.ToolCalls) {
			continue
		}
		for j, call := range calls {
			tc := &m.ToolCalls[j]
			function := uniqueGeminiChatMember(call, "function")
			id := uniqueGeminiChatMember(call, "id")
			name := uniqueGeminiChatMember(function, "name")
			args := uniqueGeminiChatMember(function, "arguments")
			if (tc.Type != "" && tc.Type != "function") ||
				id.Type != gjson.String || id.Str == "" || id.Str != tc.ID ||
				name.Type != gjson.String || name.Str == "" || name.Str != tc.Function.Name ||
				args.Type != gjson.String || args.Str != tc.Function.Arguments {
				continue
			}
			extra := uniqueGeminiChatMember(call, "extra_content")
			google := uniqueGeminiChatMember(extra, "google")
			sig := uniqueGeminiChatMember(google, "thought_signature")
			// Replay an explicit placeholder on this call just like any other nonblank value.
			if sig.Type == gjson.String && strings.TrimSpace(sig.Str) != "" {
				tc.geminiToolSignature = sig.Str
				found = true
			}
		}
	}
	r.geminiToolSignaturesRead = found
	return found
}

func uniqueGeminiChatMember(object gjson.Result, name string) gjson.Result {
	if !object.IsObject() {
		return gjson.Result{}
	}
	var out gjson.Result
	var seen bool
	object.ForEach(func(k, v gjson.Result) bool {
		if !strings.EqualFold(k.Str, name) {
			return true
		}
		if seen || k.Str != name {
			out = gjson.Result{}
			return false
		}
		seen, out = true, v
		return true
	})
	return out
}
