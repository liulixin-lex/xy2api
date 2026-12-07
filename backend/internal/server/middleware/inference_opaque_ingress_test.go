//go:build unit

package middleware

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// Ingress counts the inbound body for the request's turn (bounded, no
// decode) and keeps only the facts; it never begins a turn itself (the
// tenant is attached at admission) and never changes the request.
func TestInferenceIngressKeepsOpaqueFacts(t *testing.T) {
	gin.SetMode(gin.TestMode)
	body := []byte(`{"model":"m","input":[{"type":"reasoning","encrypted_content":"r1"},{"type":"compaction","encrypted_content":"c1"}]}`)
	for _, tc := range []struct {
		path  string
		taken bool
	}{
		{"/v1/responses", true}, {"/v1/messages", true}, {"/v1/chat/completions", true},
		{"/v1/messages/count_tokens", false}, {"/v1/embeddings", false}, {"/v1/images/generations", false},
		{"/v1beta/models/gemini:countTokens", false}, {"/v1/responses/input_tokens", false},
	} {
		t.Run(tc.path, func(t *testing.T) {
			var got resilience.OpaqueIngress
			var replay []byte
			r := gin.New()
			r.Use(func(c *gin.Context) {
				c.Set(string(ContextKeyAPIKey), &service.APIKey{ID: 9, Group: &service.Group{Platform: "openai"}})
				c.Request = c.Request.WithContext(resilience.WithRequestState(c.Request.Context(), resilience.NewRequestState()))
				c.Next()
			})
			r.Use(InferenceBodyValidation(1 << 20))
			r.POST("/*path", func(c *gin.Context) {
				got = service.OpaqueIngressFrom(c)
				replay, _ = readAllBody(c)
				require.Nil(t, opaquestate.FromContext(c.Request.Context()), "ingress begins no turn")
				c.Status(http.StatusNoContent)
			})
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, tc.path, bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			r.ServeHTTP(w, req)
			require.Equal(t, http.StatusNoContent, w.Code)
			require.Equal(t, body, replay, "the handler reads the exact wire bytes")
			require.Equal(t, tc.taken, got.Taken)
			if tc.taken {
				require.Equal(t, opaquestate.PlatformOpenAI, got.Platform)
				require.Equal(t, 1, got.Census.Items.Get(opaquestate.CategoryReasoning))
				require.Equal(t, 1, got.Census.Items.Get(opaquestate.CategoryCompaction))
				require.False(t, got.Body.IsZero())
			}
		})
	}
}

// Nothing reads the body for observation when no turn can follow: without
// request state, without an authenticated key, or with observation off.
func TestInferenceIngressReadsNothingWithoutATurn(t *testing.T) {
	gin.SetMode(gin.TestMode)
	body := []byte(`{"model":"m","input":[{"type":"reasoning","encrypted_content":"r1"}]}`)
	for _, tc := range []struct {
		name  string
		key   bool
		state bool
		on    bool
	}{
		{"no request state", true, false, true},
		{"no key", false, true, true},
		{"observation off", true, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			restore := resilience.SetOpaqueRecordingForTest(tc.on)
			defer restore()
			var got resilience.OpaqueIngress
			r := gin.New()
			r.Use(func(c *gin.Context) {
				if tc.key {
					c.Set(string(ContextKeyAPIKey), &service.APIKey{ID: 9, Group: &service.Group{Platform: "openai"}})
				}
				if tc.state {
					c.Request = c.Request.WithContext(resilience.WithRequestState(c.Request.Context(), resilience.NewRequestState()))
				}
				c.Next()
			})
			r.Use(InferenceBodyValidation(1 << 20))
			r.POST("/*path", func(c *gin.Context) {
				got = service.OpaqueIngressFrom(c)
				c.Status(http.StatusNoContent)
			})
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/v1/responses", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			r.ServeHTTP(w, req)
			require.Equal(t, http.StatusNoContent, w.Code)
			require.False(t, got.Taken)
		})
	}
}

func readAllBody(c *gin.Context) ([]byte, error) {
	var b bytes.Buffer
	_, err := b.ReadFrom(c.Request.Body)
	return b.Bytes(), err
}
