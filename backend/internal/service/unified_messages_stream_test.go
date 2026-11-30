package service

import (
	"context"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestUnifiedMessagesInvalidStreamBeforeAnyUpstream(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, value := range []string{`"true"`, "1", "[]", "{}"} {
		t.Run(value, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
			// No transport or account services: invalid input must return before touching them.
			s := &OpenAIGatewayService{}
			result, err := s.ForwardAsAnthropic(context.Background(), c, &Account{Platform: PlatformOpenAI},
				[]byte(`{"model":"fixture","messages":[{"role":"user","content":"x"}],"stream":`+value+`}`), "", "")
			require.Error(t, err)
			require.Nil(t, result)
			require.Equal(t, http.StatusBadRequest, recorder.Code)
			require.Contains(t, recorder.Body.String(), "invalid_request_error")
			require.Contains(t, recorder.Body.String(), "invalid stream field type")
		})
	}
}
