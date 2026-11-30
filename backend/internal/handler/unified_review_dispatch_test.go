//go:build unit

package handler

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedReviewDispatchChatBackgroundIngress(t *testing.T) {
	withHandlerResilience(t, nil)
	for _, tc := range []struct {
		name, mode string
		extra      map[string]any
		background bool
	}{
		{"switch_off", config.RunModeSimple, map[string]any{"openai_background_lifecycle": false}, true},
		{"standard_with_switch_on", config.RunModeStandard, map[string]any{"openai_background_lifecycle": true}, true},
		{"ordinary_api_key", config.RunModeSimple, nil, true},
		{"native_eligible_account_still_uses_chat_ingress", config.RunModeSimple, map[string]any{"openai_background_lifecycle": true}, true},
		{"sync", config.RunModeSimple, nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var paths []string
			up := &captureUpstream{reply: func(_ int, r *http.Request, _ []byte) (*http.Response, error) {
				paths = append(paths, r.Method+" "+r.URL.Path)
				return captureResponse(http.StatusOK, captureSSE(), true), nil
			}}
			_, _, router := captureFixture(t, service.Account{Extra: tc.extra}, up, captureOptions{configure: func(cfg *config.Config) { cfg.RunMode = tc.mode }})
			body := fmt.Sprintf(`{"model":"gpt-5.1","input":"hi","background":%t,"stream":false}`, tc.background)
			rec := captureRequest(router, "/v1/chat/completions", body)
			if tc.background {
				require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
				require.Equal(t, "background_not_supported", gjson.Get(rec.Body.String(), "error.code").Str)
				require.Empty(t, paths)
				return
			}
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			require.Equal(t, []string{"POST /v1/responses"}, paths)
			require.Equal(t, "hi", gjson.GetBytes(up.bodies[0], "input").Str)
			require.NotEqual(t, gjson.True, gjson.GetBytes(up.bodies[0], "background").Type)
			require.Equal(t, "answer", gjson.Get(rec.Body.String(), "choices.0.message.content").Str)
		})
	}
}
