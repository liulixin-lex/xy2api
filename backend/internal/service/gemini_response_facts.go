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
	// Candidate identity is sticky across every payload of this response.
	finishSeen, failureSeen bool
	requestScopedFailure    bool
	candidateIndexMode      uint8
}

const (
	geminiCandidateIndexUnset uint8 = iota
	geminiCandidateIndexOmitted
	geminiCandidateIndexZero
	geminiCandidateIndexAmbiguous
)

func (f *geminiObservedFacts) observe(payload []byte, kind string) {
	if !gjson.ValidBytes(payload) {
		if len(payload) > 0 && string(payload) != "[DONE]" {
			f.candidateIndexMode = geminiCandidateIndexAmbiguous
		}
		return
	}
	root := gjson.ParseBytes(payload)
	if root.IsArray() {
		root.ForEach(func(_, v gjson.Result) bool { f.observe([]byte(v.Raw), kind); return true })
		return
	}
	if !root.IsObject() {
		f.candidateIndexMode = geminiCandidateIndexAmbiguous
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
		f.requestScopedFailure = true
	}
	f.failureSeen = f.failureSeen || seen
	candidates := root.Get("candidates")
	items := candidates.Array()
	if candidates.Exists() && !candidates.IsArray() || len(items) > 1 {
		f.candidateIndexMode = geminiCandidateIndexAmbiguous
	}
	for _, candidate := range items {
		mode, finished := geminiCandidateFinish(candidate)
		if finished {
			seen, f.finishSeen = true, true
			if isGeminiContentFilterFinishReason(candidate.Get("finishReason").String()) {
				f.failureSeen = true
				f.requestScopedFailure = true
			}
		}
		if f.candidateIndexMode == geminiCandidateIndexUnset {
			f.candidateIndexMode = mode
		} else if f.candidateIndexMode != mode {
			f.candidateIndexMode = geminiCandidateIndexAmbiguous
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

// Read identity and the finish reason in the same pass. The reader's existing
// terminal fact uses the first finishReason, as gjson.Get does.
func geminiCandidateFinish(candidate gjson.Result) (mode uint8, finished bool) {
	if !candidate.IsObject() {
		return geminiCandidateIndexAmbiguous, false
	}
	mode = geminiCandidateIndexOmitted
	var reasonSeen bool
	candidate.ForEach(func(key, value gjson.Result) bool {
		switch key.Str {
		case "index":
			if mode == geminiCandidateIndexOmitted && value.Type == gjson.Number && value.Raw == "0" {
				mode = geminiCandidateIndexZero
			} else {
				mode = geminiCandidateIndexAmbiguous
			}
		case "finishReason":
			if reasonSeen {
				mode = geminiCandidateIndexAmbiguous
			} else {
				reasonSeen = true
				finished = value.Type == gjson.String && geminiFinishedReason(value.Str)
			}
		}
		return true
	})
	return mode, finished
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

// opaqueDelivery is what the reader of an attempt's response established,
// from the facts it keeps for itself (observeFacts, observeGeminiStream; no
// response byte is read for it): finished when a candidate ended with a
// finish reason other than FINISH_REASON_UNSPECIFIED while no error, blocked
// prompt, second candidate in one payload, or candidate index other than a
// consistent zero-or-omitted identity was seen; content when the stream
// relayed text, a function call or inline data. A nil attempt (a reader
// without one) establishes nothing.
func (g *geminiAttempt) opaqueDelivery() (finished, content bool) {
	if g == nil {
		return false, false
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	f := g.facts
	return f.known && f.finishSeen && !f.failureSeen && f.candidateIndexMode != geminiCandidateIndexAmbiguous, g.content
}
