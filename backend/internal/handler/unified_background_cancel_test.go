//go:build unit

package handler

import (
	"context"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/liulixin-lex/xy2api/internal/testutil"
	"github.com/stretchr/testify/require"
	"net/http/httptest"
	"strings"
	"testing"
)

type reviewCancelLookup struct {
	testutil.StubGatewayCache
	service.BackgroundStore
	reads int
}

func (s *reviewCancelLookup) ReadBackground(context.Context, string) (service.BackgroundBinding, string, error) {
	s.reads++
	return service.BackgroundBinding{}, "", service.ErrBackgroundMissing
}
func TestUnifiedReviewEmptyCancelJSON(t *testing.T) {
	for _, body := range []string{"", "{}", "  {}  ", "{ }", "{\n}", "null", "[]", "{} {}", "{\"model\":\"fixture\"}", strings.Repeat(" ", 1025)} {
		store := new(reviewCancelLookup)
		gw := service.NewOpenAIGatewayService(nil, nil, nil, nil, nil, nil, store, &config.Config{RunMode: config.RunModeSimple}, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
		group := int64(1)
		key := &service.APIKey{ID: 2, UserID: 3, GroupID: &group, Status: service.StatusActive, Group: &service.Group{ID: group, Status: service.StatusActive, Platform: service.PlatformOpenAI}, User: &service.User{ID: 3, Status: service.StatusActive}}
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("POST", "/v1/responses/resp_fixture/cancel", strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set(string(middleware.ContextKeyAPIKey), key)
		c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: 3})
		(&OpenAIGatewayHandler{gatewayService: gw}).BackgroundResource(c)
		t.Logf("body=%q status=%d reads=%d upstream=0", body, w.Code, store.reads)
		if body == "null" || body == "[]" || body == "{} {}" || strings.Contains(body, "model") || len(body) > 1024 {
			require.Equal(t, 400, w.Code)
			require.Zero(t, store.reads)
		} else {
			require.Equal(t, 404, w.Code)
			require.Equal(t, 1, store.reads)
		}
	}
}
