package service

import (
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
	"strconv"
)

// Gemini facts are observations only. They do not choose delivery or pricing.
type geminiObservedFacts struct {
	known, usagePresent, terminalSeen, terminalValid bool
	source, kind                                     string
}

func (f *geminiObservedFacts) observe(payload []byte, kind string) {
	if !gjson.ValidBytes(payload) {
		return
	}
	root := gjson.ParseBytes(payload)
	if root.IsArray() {
		root.ForEach(func(_, v gjson.Result) bool { f.observe([]byte(v.Raw), kind); return true })
		return
	}
	if !root.IsObject() {
		return
	}
	if inner := root.Get("response"); inner.IsObject() {
		root = inner
	}
	f.known = true
	f.kind = kind
	if f.source == "" {
		f.source = "missing"
	}
	if usage := root.Get("usageMetadata"); usage.IsObject() {
		for _, key := range []string{"promptTokenCount", "candidatesTokenCount", "totalTokenCount", "cachedContentTokenCount", "thoughtsTokenCount"} {
			if value := usage.Get(key); value.Type == gjson.Number {
				if count, err := strconv.ParseInt(value.Raw, 10, 64); err != nil || count < 0 {
					continue
				}
				f.usagePresent = true
				f.source = "upstream_json"
				if kind == "sse" {
					f.source = "upstream_sse_progressive"
				}
				break
			}
		}
	}
	seen := root.Get("error").IsObject()
	if reason := root.Get("promptFeedback.blockReason"); reason.Type == gjson.String && reason.Str != "" && reason.Str != "BLOCKED_REASON_UNSPECIFIED" {
		seen = true
	}
	for _, candidate := range root.Get("candidates").Array() {
		if reason := candidate.Get("finishReason"); reason.Type == gjson.String && reason.Str != "" && reason.Str != "FINISH_REASON_UNSPECIFIED" {
			seen = true
		}
	}
	// Existing facts columns describe stream terminal events, not JSON finish fields.
	if kind == "sse" {
		f.terminalSeen = f.terminalSeen || seen
		f.terminalValid = f.terminalValid || seen
	}
	if seen && f.usagePresent && kind == "sse" {
		f.source = "upstream_sse_terminal"
	}
}

func (g *geminiAttempt) observeFacts(payload []byte, kind string) {
	if g == nil {
		return
	}
	g.mu.Lock()
	g.facts.observe(payload, kind)
	g.mu.Unlock()
}

func (g *geminiAttempt) finishFacts(c *gin.Context, account *Account, results ...*ForwardResult) {
	if g == nil {
		return
	}
	g.mu.Lock()
	facts := g.facts
	g.mu.Unlock()
	if !facts.known {
		return
	}
	for _, out := range results {
		if out == nil {
			continue
		}
		out.ResponseFactsKnown = true
		out.UsagePresent, out.UsageSource = facts.usagePresent, facts.source
		out.TerminalSeen, out.TerminalValid = facts.terminalSeen, facts.terminalValid
		out.ResponseBodyKind = facts.kind
	}
	if c != nil && c.Request != nil && account != nil {
		resilience.StateFrom(c.Request.Context()).SetGatewayResponseFacts(account.ID, true, facts.usagePresent, facts.source, facts.terminalSeen, facts.terminalValid, facts.kind)
	}
}
