package service

import (
	"bytes"
	"encoding/json"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/pkg/antigravity"
	"github.com/tidwall/gjson"
)

const geminiDummyThoughtSignature = antigravity.DummyThoughtSignature

// CleanGeminiNativeThoughtSignatures replaces existing Part signatures on the
// recovery paths selected by the caller. Function arguments and responses are
// opaque, even when they contain keys named thoughtSignature.
func CleanGeminiNativeThoughtSignatures(body []byte) []byte {
	return rewriteGeminiPartSignatures(body, false)
}

// A parallel group only requires the signature on its first functionCall. A
// later model Content starts a new step and can require its own signature.
func ensureGeminiFunctionCallThoughtSignatures(body []byte) []byte {
	return rewriteGeminiPartSignatures(body, true)
}

func rewriteGeminiPartSignatures(body []byte, fillMissing bool) []byte {
	contents := gjson.GetBytes(body, "contents")
	if !contents.IsArray() || !json.Valid(body) {
		return body
	}
	// Copy unchanged spans directly. Each source byte is copied at most once,
	// and numeric lexemes, escapes and whitespace outside edits stay intact.
	var out bytes.Buffer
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
			if fillMissing {
				if !firstCall || !part.Get("functionCall").IsObject() {
					continue
				}
				firstCall = false
				if sig.Type == gjson.String && strings.TrimSpace(sig.Str) != "" {
					continue
				}
			} else if !sig.Exists() || sig.Str == antigravity.DummyThoughtSignature {
				continue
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
		return body
	}
	_, _ = out.Write(body[end:])
	return out.Bytes()
}
