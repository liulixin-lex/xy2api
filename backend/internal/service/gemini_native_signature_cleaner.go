package service

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/pkg/antigravity"
	"github.com/tidwall/gjson"
)

const geminiDummyThoughtSignature = antigravity.DummyThoughtSignature

type geminiSignatureRewrite uint8

const (
	fillGeminiFirstCallSignature geminiSignatureRewrite = iota
	repairMalformedGeminiSignatures
	replaceExistingGeminiSignatures
)

// RepairMalformedGeminiPartSignatures replaces malformed existing Part values
// on recovery paths. Missing fields are handled by the normal first send.
func RepairMalformedGeminiPartSignatures(body []byte) []byte {
	repaired, _ := rewriteGeminiPartSignatures(body, repairMalformedGeminiSignatures)
	return repaired
}

// GeminiPartSignaturesOnAccountSwitch returns the dispatch body and, when it
// differs, the body that the previous account-switch cleaner would produce.
func GeminiPartSignaturesOnAccountSwitch(body []byte) (dispatchBody, baselineBody []byte) {
	dispatchBody, preserved := rewriteGeminiPartSignatures(body, repairMalformedGeminiSignatures)
	if preserved {
		baselineBody, _ = rewriteGeminiPartSignatures(body, replaceExistingGeminiSignatures)
	}
	return dispatchBody, baselineBody
}

type geminiSignatureSwitchRepairKey struct{}

// WithGeminiSignatureSwitchRepair carries the baseline body for retry decisions.
func WithGeminiSignatureSwitchRepair(ctx context.Context, baselineBody []byte) context.Context {
	return context.WithValue(ctx, geminiSignatureSwitchRepairKey{}, baselineBody)
}

func geminiSignatureSwitchBaseline(ctx context.Context) []byte {
	baselineBody, _ := ctx.Value(geminiSignatureSwitchRepairKey{}).([]byte)
	return baselineBody
}

func repairGeminiPartSignaturesAfterRejection(body, baselineBody []byte) (repaired, baselineRepaired []byte, retry bool) {
	repaired = RepairMalformedGeminiPartSignatures(body)
	// The previous cleaner's byte comparison controls replay. The baseline
	// body must undergo the same preprocessing first: re-encoding can expose
	// a later duplicate member that the account-switch cleaner never saw.
	baselineRepaired, _ = rewriteGeminiPartSignatures(baselineBody, replaceExistingGeminiSignatures)
	return repaired, baselineRepaired, !bytes.Equal(baselineBody, baselineRepaired)
}

// A parallel group only requires the signature on its first functionCall. A
// later model Content starts a new step and can require its own signature.
func ensureGeminiFunctionCallThoughtSignatures(body []byte) []byte {
	withSignatures, _ := rewriteGeminiPartSignatures(body, fillGeminiFirstCallSignature)
	return withSignatures
}

func rewriteGeminiPartSignatures(body []byte, mode geminiSignatureRewrite) ([]byte, bool) {
	contents := gjson.GetBytes(body, "contents")
	if !contents.IsArray() || !json.Valid(body) {
		return body, false
	}
	// Copy unchanged spans directly. Each source byte is copied at most once,
	// and numeric lexemes, escapes and whitespace outside edits stay intact.
	var out bytes.Buffer
	var preservedOriginal bool
	end := 0
	replacement := `"` + antigravity.DummyThoughtSignature + `"`
	for _, content := range contents.Array() {
		parts := content.Get("parts")
		if !parts.IsArray() {
			continue
		}
		firstCall := true
		for _, part := range parts.Array() {
			sig := part.Get("thoughtSignature")
			if mode == fillGeminiFirstCallSignature {
				if !firstCall || !part.Get("functionCall").IsObject() {
					continue
				}
				firstCall = false
				if sig.Type == gjson.String && strings.TrimSpace(sig.Str) != "" {
					continue
				}
			} else {
				if !sig.Exists() || sig.Str == geminiDummyThoughtSignature {
					continue
				}
				if mode == repairMalformedGeminiSignatures && sig.Type == gjson.String && strings.TrimSpace(sig.Str) != "" {
					preservedOriginal = true
					continue
				}
			}
			if sig.Exists() {
				_, _ = out.Write(body[end:sig.Index])
				_, _ = out.WriteString(replacement)
				end = sig.Index + len(sig.Raw)
			} else {
				// A functionCall part already has at least one member.
				closeBrace := part.Index + len(part.Raw) - 1
				_, _ = out.Write(body[end:closeBrace])
				_, _ = out.WriteString(`,"thoughtSignature":`)
				_, _ = out.WriteString(replacement)
				end = closeBrace
			}
		}
	}
	if end == 0 {
		return body, preservedOriginal
	}
	_, _ = out.Write(body[end:])
	return out.Bytes(), preservedOriginal
}
