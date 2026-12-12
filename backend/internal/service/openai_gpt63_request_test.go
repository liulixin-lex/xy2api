//go:build unit

package service

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// Codex resolves the GPT-6.3 Astra "persistent" picker level to the Responses
// effort "disabled" (openai/codex 219674a394f6, reasoning_effort.rs). The
// gateway must forward it unchanged, and keep the GPT-6.2 contract otherwise.
func TestGPT63AstraResponsesReasoningWire(t *testing.T) {
	for _, route := range []string{"api", "oauth", "passthrough"} {
		for _, tc := range []struct{ effort, want string }{
			{"disabled", "disabled"},
			{"max", "max"},
			{"high", "high"},
		} {
			t.Run(route+"/"+tc.effort, func(t *testing.T) {
				body, err := json.Marshal(map[string]any{
					"model":     "gpt-6.3-astra",
					"input":     "hello",
					"reasoning": map[string]string{"effort": tc.effort},
				})
				require.NoError(t, err)
				a := &Account{ID: 1, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "fixture", "access_token": "fixture"}, Extra: map[string]any{"codex_fingerprint_mode": "off"}}
				switch route {
				case "oauth":
					a.Type = AccountTypeOAuth
				case "passthrough":
					a.Extra["openai_passthrough"] = true
				}
				u := &httpUpstreamRecorder{resp: openAICompatSSECompletedResponse("resp_fixture", "gpt-6.3-astra")}
				s := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: u}
				err = gpt62Forward(t, context.Background(), s, a, "/v1/responses", body)
				require.NotNil(t, u.lastReq, "%v", err)
				wire := gjson.ParseBytes(u.lastBody)
				require.Equal(t, tc.want, wire.Get("reasoning.effort").String())
				require.Equal(t, "gpt-6.3-astra", wire.Get("model").String())
			})
		}
	}
}

func TestGPT63AstraRejectsNoneLikeGPT62(t *testing.T) {
	body := []byte(`{"model":"gpt-6.3-astra","input":"hello","reasoning":{"effort":"none"}}`)
	a := &Account{ID: 1, Platform: PlatformOpenAI, Type: AccountTypeOAuth, Credentials: map[string]any{"access_token": "fixture"}, Extra: map[string]any{"codex_fingerprint_mode": "off"}}
	u := &httpUpstreamRecorder{resp: openAICompatSSECompletedResponse("resp_fixture", "gpt-6.3-astra")}
	s := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: u}
	err := gpt62Forward(t, context.Background(), s, a, "/v1/responses", body)
	require.ErrorContains(t, err, "gpt-6.3-astra does not support reasoning effort")
	require.Nil(t, u.lastReq)
}
