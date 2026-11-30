package service

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
)

func TestF15BackgroundShapeHasSingleInterpretation(t *testing.T) {
	const valid = `{"model":"fixture","input":"hello","background":true}`
	for _, tc := range []struct {
		name, ingress, wire string
		wantSends           int
	}{
		{"canonical", valid, valid, 1},
		{"duplicate model at admission", `{"model":"fixture","model":"other","input":"hello","background":true}`, "", 0},
		{"duplicate input at admission", `{"model":"fixture","input":"hello","input":[{"type":"function_call_output","call_id":"fixture","output":"changed"}],"background":true}`, "", 0},
		{"duplicate model at final dispatch", valid, `{"model":"fixture","model":"other","input":"hello","background":true}`, 0},
		{"duplicate input at final dispatch", valid, `{"model":"fixture","input":"hello","input":[],"background":true}`, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sends := 0
			effectiveModel := ""
			effectiveInput := ""
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				sends++
				var body map[string]any
				err := json.NewDecoder(r.Body).Decode(&body)
				if err != nil {
					http.Error(w, "fixture invalid JSON", 400)
					return
				}
				effectiveModel, _ = body["model"].(string)
				effectiveInput = fmt.Sprintf("%T", body["input"])
				w.Header().Set("Content-Type", "application/json")
				fmt.Fprint(w, `{"object":"response","model":"fixture","id":"resp_fixture","status":"queued","background":true}`)
			}))
			defer server.Close()
			gid := int64(3)
			key := &APIKey{ID: 2, UserID: 1, GroupID: &gid, Group: &Group{ID: gid, Status: StatusActive, Platform: PlatformOpenAI}, Status: StatusActive, User: &User{ID: 1, Status: StatusActive}}
			a := &Account{ID: 7, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Status: StatusActive, GroupIDs: []int64{gid}, Credentials: map[string]any{"base_url": server.URL, "api_key": "fixture"}, Extra: map[string]any{"openai_background_lifecycle": true}}
			s := &OpenAIGatewayService{cfg: &config.Config{RunMode: config.RunModeSimple}, cache: &backgroundTestStore{}}
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(tc.ingress))
			c.Set("api_key", key)
			SetOpenAIHTTPResponseOwner(c, 1, 2)
			admissionErr := s.AdmitBackground(c, key, 1, []byte(tc.ingress))
			var dispatchErr error
			if admissionErr == nil {
				wire := tc.wire
				if wire == "" {
					wire = tc.ingress
				}
				request, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost, server.URL+"/v1/responses", strings.NewReader(wire))
				require.NoError(t, err)
				request.Header.Set("Authorization", "Bearer fixture")
				dispatchErr = s.prepareBackgroundSend(c, a, request)
				if dispatchErr == nil {
					response, err := server.Client().Do(request)
					require.NoError(t, err)
					require.NoError(t, response.Body.Close())
				}
			}
			t.Logf("admission=%v dispatch=%v sends=%d effective_model=%q effective_input=%s", admissionErr, dispatchErr, sends, effectiveModel, effectiveInput)
			require.Equal(t, tc.wantSends, sends)
			if tc.wantSends == 1 {
				require.NoError(t, admissionErr)
				require.NoError(t, dispatchErr)
			} else {
				require.True(t, admissionErr != nil || dispatchErr != nil)
			}
		})
	}
}
