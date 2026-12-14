//go:build unit

package service

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// Codex sends the GPT-6.3 Astra "persistent" level as reasoning.effort
// "disabled". The gateway forwards that value unchanged, records it as
// "persistent", and keeps group caps, mappings and effort multipliers away.
func TestPersistentEffortIsObservedAsPersistent(t *testing.T) {
	for _, body := range []string{
		`{"model":"gpt-6.3-astra","reasoning":{"effort":"disabled"}}`,
		`{"model":"gpt-6.3-astra","reasoning_effort":"disabled"}`,
		`{"model":"gpt-6.3-astra","reasoning":{"effort":"persistent"}}`,
	} {
		got := extractOpenAIReasoningEffortFromBody([]byte(body), "gpt-6.3-astra")
		require.NotNil(t, got, body)
		require.Equal(t, "persistent", *got, body)
		requested := CanonicalRequestedReasoningEffort([]byte(body), "gpt-6.3-astra")
		require.NotNil(t, requested, body)
		require.Equal(t, "persistent", *requested, body)
		ws := extractOpenAIWSLegacyReasoningEffort([]byte(body), "gpt-6.3-astra")
		require.NotNil(t, ws, body)
		require.Equal(t, "persistent", *ws, body)
	}
	// Outbound normalisation is untouched: nothing rewrites the wire value.
	require.Empty(t, normalizeOpenAICompatOutboundEffort("disabled", "gpt-6.3-astra"))
	require.Empty(t, normalizeOpenAIReasoningEffort("disabled"))
	// thinking.type=disabled keeps its own meaning.
	requested := CanonicalRequestedReasoningEffort([]byte(`{"model":"gpt-6.3-astra","thinking":{"type":"disabled"}}`))
	require.NotNil(t, requested)
	require.Equal(t, "none", *requested)
}

func TestPersistentEffortPassesGroupPolicy(t *testing.T) {
	body := []byte(`{"model":"gpt-6.3-astra","reasoning":{"effort":"disabled"}}`)
	for _, overLimit := range []string{"", ReasoningEffortOverLimitDeny} {
		out, changed, err := ApplyReasoningEffortPolicy(body, "low", []ReasoningEffortMapping{{From: "max", To: "xhigh"}}, overLimit)
		require.NoError(t, err, overLimit)
		require.False(t, changed, overLimit)
		require.Equal(t, "disabled", gjson.GetBytes(out, "reasoning.effort").String())
	}
}

func TestPersistentEffortHasNoBillingMultiplier(t *testing.T) {
	multipliers := map[string]float64{"max": 2, "xhigh": 1.5, "high": 1.2}
	require.Equal(t, 1.0, reasoningEffortBillingMultiplier("persistent", multipliers))
	require.Equal(t, 1.0, reasoningEffortBillingMultiplier("disabled", multipliers))
	require.Equal(t, 2.0, reasoningEffortBillingMultiplier("max", multipliers))
}

func TestPersistentEffortUsesHighEffortFirstOutputTimeout(t *testing.T) {
	s := &OpenAIGatewayService{cfg: &config.Config{}}
	s.cfg.Gateway.OpenAIFirstOutputTimeoutSeconds = 20
	s.cfg.Gateway.OpenAIHighEffortFirstOutputTimeoutSeconds = 45
	require.Equal(t, 45*time.Second, s.openAIFirstOutputTimeout("persistent"))
	require.Equal(t, 45*time.Second, s.openAIFirstOutputTimeout("max"))
	require.Equal(t, 20*time.Second, s.openAIFirstOutputTimeout("low"))
}

func TestPersistentEffortForwardKeepsWireAndRecordsPersistent(t *testing.T) {
	for _, route := range []string{"api", "oauth", "passthrough"} {
		t.Run(route, func(t *testing.T) {
			body := []byte(`{"model":"gpt-6.3-astra","input":"hello","reasoning":{"effort":"disabled"}}`)
			a := &Account{ID: 1, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "fixture", "access_token": "fixture"}, Extra: map[string]any{"codex_fingerprint_mode": "off"}}
			switch route {
			case "oauth":
				a.Type = AccountTypeOAuth
			case "passthrough":
				a.Extra["openai_passthrough"] = true
			}
			// A strict group cap must not touch the persistent level.
			ctx := WithOpenAIReasoningEffortPolicy(context.Background(), "low", nil, ReasoningEffortOverLimitDeny)
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
			SetOpenAIClientTransport(c, OpenAIClientTransportHTTP)
			u := &httpUpstreamRecorder{resp: openAICompatSSECompletedResponse("resp_fixture", "gpt-6.3-astra")}
			s := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: u}
			result, err := s.Forward(ctx, c, a, body)
			require.NoError(t, err)
			require.NotNil(t, u.lastReq)
			require.Equal(t, "disabled", gjson.GetBytes(u.lastBody, "reasoning.effort").String())
			require.NotNil(t, result)
			require.NotNil(t, result.ReasoningEffort)
			require.Equal(t, "persistent", *result.ReasoningEffort)
		})
	}
}
