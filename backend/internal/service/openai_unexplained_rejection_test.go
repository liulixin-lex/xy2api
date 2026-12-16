//go:build unit

package service

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestOpenAIUnexplainedRejection(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
		want   GatewayFailureReason
	}{
		{"bare wording", 400, `{"error":{"message":"Upstream request failed","type":"upstream_error"}}`, OpenAIUnexplainedRejectionReason},
		{"request error type", 400, `{"error":{"message":"Upstream request failed.","type":"invalid_request_error"}}`, OpenAIUnexplainedRejectionReason},
		{"null fields", 400, `{"error":{"message":"Bad Request","type":null,"param":null,"code":null}}`, OpenAIUnexplainedRejectionReason},
		{"top level", 400, `{"message":"internal error"}`, OpenAIUnexplainedRejectionReason},
		{"no message", 400, `{"error":{"type":"upstream_error"}}`, ""},
		{"empty", 400, ``, ""},
		{"plain text", 400, `Bad Request`, ""},
		{"explained", 400, `{"error":{"message":"Upstream request failed: model is busy","type":"upstream_error"}}`, ""},
		{"specific type", 400, `{"error":{"message":"Bad request","type":"content_policy_violation"}}`, ""},
		{"code", 400, `{"error":{"message":"Bad request","code":"invalid_value"}}`, ""},
		{"param", 400, `{"error":{"message":"Bad request","param":"tools[0]"}}`, ""},
		{"detail beside the error", 400, `{"error":{"message":"Bad request"},"detail":"tools[0] is invalid"}`, ""},
		{"detail inside the error", 400, `{"error":{"message":"Bad request","metadata":{"raw":"tools[0] is invalid"}}}`, ""},
		{"error is text", 400, `{"error":"Bad request"}`, ""},

		{"router", 404, `{"error":{"code":404,"message":"Route not found."},"success":false}`, OpenAIUnexplainedNotFoundReason},
		{"router, top level", 404, `{"code":404,"message":"无可用渠道","data":null}`, OpenAIUnexplainedNotFoundReason},
		{"another code", 404, `{"error":{"code":40401,"message":"Route not found."}}`, ""},
		{"no code", 404, `{"error":{"message":"Item with id 'rs_1' not found."}}`, ""},
		{"typed", 404, `{"error":{"code":404,"message":"gone","type":"file_not_found"}}`, ""},
		{"not found param", 404, `{"error":{"code":404,"message":"gone","param":"previous_response_id"}}`, ""},
		{"model", 404, `{"error":{"code":404,"message":"model not available"}}`, ""},
		{"continuation", 404, `{"error":{"code":404,"message":"Previous response with id 'resp_1' not found."}}`, ""},
		{"string code", 404, `{"error":{"code":"404","message":"Route not found."}}`, ""},
		{"no message", 404, `{"error":{"code":404}}`, ""},
		{"file", 404, `{"error":{"code":404,"message":"No such File object: file-abc"}}`, ""},
		{"stored item", 404, `{"error":{"code":404,"message":"Item with id 'rs_abc' not found."}}`, ""},
		{"capability", 404, `{"error":{"code":404,"message":"No endpoints found that support image input"}}`, ""},
		{"moderation", 404, `{"error":{"code":404,"message":"Your request was flagged"}}`, ""},
		{"reason names the file", 404, `{"code":404,"message":"not found","reason":"FILE_NOT_FOUND"}`, ""},
		{"nested provider answer", 404, `{"error":{"code":404,"message":"Provider returned error","metadata":{"raw":"{\"error\":{\"param\":\"tools[0]\"}}"}}}`, ""},
		{"provider refusal", 404, `{"error":{"code":404,"message":"refused (code: cyber_policy)"}}`, ""},

		{"other status", 422, `{"error":{"message":"Bad request"}}`, ""},
		{"server error", 502, `{"error":{"message":"Upstream request failed","type":"upstream_error"}}`, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, openAIUnexplainedRejection(tc.status, http.Header{}, []byte(tc.body)))
		})
	}
}

func TestVagueRelayRejectionKeepsPunctuationOnly(t *testing.T) {
	for message, want := range map[string]bool{"": true, "...": true, "!": true, "bad request.": true, "the request could not be processed": true, "bad request: x": false} {
		require.Equal(t, want, isVagueRelayRejection(message, []byte(`{}`)), message)
	}
}
