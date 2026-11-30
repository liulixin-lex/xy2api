package service

import (
	"io"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestM08PassthroughParentAfterNormalization(t *testing.T) {
	body := []byte(`{"model":"wire-model","previous_response_id":"resp_parent","input":"follow up"}`)
	account := newOpenAIRejectedFieldTestAccount()
	account.Platform = PlatformKimi
	account.Credentials["api_protocol"] = APIProtocolResponses
	require.True(t, account.UsesNativeCNResponses())
	s := newOpenAIRejectedFieldTestService(nil)
	for _, authenticated := range []bool{true, false} {
		c := newOpenAIRejectedFieldTestContext(body)
		ctx := c.Request.Context()
		if authenticated {
			parent := &OpenAIHTTPParent{record: openAIParentRecord{ID: "resp_parent", Route: OpenAIHTTPParentRouteForAccount(account, "wire-model")}}
			ctx = WithOpenAIHTTPParentContext(ctx, parent)
		}
		req, err := s.buildUpstreamRequestOpenAIPassthrough(ctx, c, account, body, "fixture")
		if authenticated {
			var why *HTTPContinuationError
			require.ErrorAs(t, err, &why)
			require.Equal(t, "http_continuation_unsupported", why.Code)
			require.Nil(t, req)
			t.Logf("authenticated=true builder_request=nil code=%s", why.Code)
			continue
		}
		require.NoError(t, err)
		wire, err := io.ReadAll(req.Body)
		require.NoError(t, err)
		require.NoError(t, req.Body.Close())
		require.False(t, gjson.GetBytes(wire, "previous_response_id").Exists())
		require.Equal(t, "wire-model", gjson.GetBytes(wire, "model").String())
		t.Logf("authenticated=false builder_wire=%s", wire)
	}
}
