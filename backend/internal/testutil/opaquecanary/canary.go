//go:build unit

package opaquecanary

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

type Sample struct {
	Name    string
	Secret  string
	ItemID  string
	Text    string
	Body    []byte
	Valid   []byte
	Request []byte
}

func Matrix(t *testing.T, run func(*testing.T, Sample)) {
	t.Helper()
	for _, fixture := range []struct{ name, value string }{
		{"openai_ciphertext", "gAAAA-XlQ9khcA4mJEU6zoN8jVKnL5w2rbCtGDsHYZp3F"},
		{"claude_signature", "EslNhvARg7bkXfmpE5uqiFT6JGa9AvK63ZjrtB84PoH"},
		{"claude_redacted", "GkMLtcaRjW8MsNqaPKX6cAhoTJ4uQDzypmHNuSrx7"},
		{"gemini_signature", "CoIBMBbJGP2RnMNs4N3UYcqJkVtwaCoqTh65CH9dFVr"},
	} {
		for _, shape := range []string{"interior", "truncated", "oversize", "unicode"} {
			name := fixture.name + "/" + shape
			t.Run(name, func(t *testing.T) {
				value := fixture.value
				if shape == "interior" {
					value = value[8:29]
				}
				if shape == "unicode" {
					value = "前🪪" + value + "後é"
				}
				id := "rs_" + fixture.value
				text := "The encrypted content for item " + id + " could not be verified: " + value
				valid, _ := json.Marshal(map[string]any{"type": "response.failed", "response": map[string]any{
					"error": map[string]any{"code": value, "message": text, "param": "input[0]." + value, "item_id": id},
				}})
				body := valid
				switch shape {
				case "truncated":
					body = valid[:len(valid)-9]
				case "oversize":
					body = append([]byte(strings.Repeat(" ", opaquestate.MaxProjectedInput+1)), valid...)
				}
				request, _ := json.Marshal(map[string]any{"input": []map[string]string{
					{"type": "reasoning", "id": id, "encrypted_content": fixture.value},
				}})
				run(t, Sample{Name: name, Secret: fixture.value, ItemID: id, Text: text, Body: body, Valid: valid, Request: request})
			})
		}
	}
}

// Check checks every minimum-length fragment, covering any longer match too.
func (s Sample) Check(t *testing.T, output string) {
	t.Helper()
	for _, value := range []string{s.Secret, s.ItemID} {
		for i := 0; i+16 <= len(value); i++ {
			if strings.Contains(output, value[i:i+16]) {
				t.Fatalf("diagnostic disclosed a fragment starting at byte %d", i)
			}
		}
		if strings.Contains(output, value[:8]) || strings.Contains(output, value[len(value)-8:]) {
			t.Fatal("diagnostic disclosed a prefix or suffix")
		}
	}
}
