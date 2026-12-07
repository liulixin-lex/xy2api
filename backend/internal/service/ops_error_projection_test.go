//go:build unit

package service

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/require"
)

func TestOpsProjectionPreservesChannelMonitorCategories(t *testing.T) {
	upstreamServiceUnavailable := 503
	for _, tc := range []struct {
		message, detail, aggregate, detailCategory string
		status                                     int
		upstream                                   *int
	}{
		{"Content policy rejected the request", "", "content_policy", "content_policy", 400, nil},
		{"Invalid API key", "", "authentication", "authentication", 502, nil},
		{"Missing required parameter", "", "invalid_request", "invalid_request", 400, nil},
		{"Upstream rate limit exceeded", "", "rate_or_capacity", "rate_or_capacity", 502, nil},
		{"Access forbidden", "", "upstream_forbidden", "upstream_forbidden", 403, nil},
		{"Resource not found", "", "not_found", "not_found", 404, nil},
		{"Gateway internal error", "", "internal", "internal", 500, nil},
		{"Upstream server refused", "", "upstream_5xx", "upstream_5xx", 502, &upstreamServiceUnavailable},
		{"Uncategorized fixture", "", "other", "other", 409, nil},
		{"No available accounts", "", "account_pool_unavailable", "account_pool_unavailable", 503, nil},
		{"context canceled", "", "client_cancelled", "client_cancelled", 500, nil},
		{"Maximum context length exceeded", "", "context_limit", "context_limit", 400, nil},
		{"Insufficient balance", "", "quota_or_balance", "quota_or_balance", 402, nil},
		{"group not allowed", "", "group_access", "group_access", 403, nil},
		{"Upstream request timeout", "", "timeout", "timeout", 502, nil},
		{"stream_read_error: unexpected EOF", "", "transport_or_stream", "transport_or_stream", 502, nil},
		{"unsupported model", "", "model_unsupported", "model_unsupported", 400, nil},
		{"upstream declined", "group not allowed", "group_access", "upstream_forbidden", 403, nil},
		{"groupXnotYallowed", "", "group_access", "upstream_forbidden", 403, nil},
		{"group not", "allowed", "group_access", "upstream_forbidden", 403, nil},
	} {
		t.Run(tc.message, func(t *testing.T) {
			entry := &OpsInsertErrorLogInput{ErrorMessage: tc.message, StatusCode: tc.status, UpstreamErrorDetail: &tc.detail, UpstreamStatusCode: tc.upstream}
			before := opsMonitorCategories(entry)
			require.Equal(t, opsErrorCategories{tc.aggregate, tc.detailCategory}, before)
			require.NoError(t, SanitizeOpsUpstreamErrorsForQueue(entry))
			var metadata map[string]any
			if strings.HasPrefix(entry.ErrorBody, `{"monitor_category":`) {
				require.NoError(t, json.Unmarshal([]byte(entry.ErrorBody), &metadata))
				require.Equal(t, tc.aggregate, metadata["monitor_category"])
				require.Equal(t, tc.detailCategory, metadata["monitor_detail_category"])
			} else {
				require.Equal(t, before, opsMonitorCategories(entry))
			}
		})
	}
}

func TestOpsProjectionTenantAndBlankMessage(t *testing.T) {
	d, err := opaquestate.NewDigester([]byte("fixture shared secret"))
	require.NoError(t, err)
	previous := opaquestate.DefaultDigester()
	t.Cleanup(func() { opaquestate.SetDefaultDigester(previous) })
	opaquestate.SetDefaultDigester(d)
	id1, id2 := int64(10), int64(20)
	blank := " \t\n "
	const body = `{"error":{"code":"invalid_encrypted_content","message":"unknown fixture"}}`
	newEntry := func(apiKeyID *int64) *OpsInsertErrorLogInput {
		return &OpsInsertErrorLogInput{APIKeyID: apiKeyID, ErrorBody: body, UpstreamErrorMessage: &blank,
			UpstreamErrors: []*OpsUpstreamErrorEvent{{UpstreamStatusCode: 400, UpstreamRequestID: "req_fixture", Detail: body}}}
	}
	first, second, anonymous := newEntry(&id1), newEntry(&id2), newEntry(nil)
	for _, entry := range []*OpsInsertErrorLogInput{first, second, anonymous} {
		require.NoError(t, SanitizeOpsUpstreamErrorsForQueue(entry))
		require.Nil(t, entry.UpstreamErrorMessage)
		require.Contains(t, *entry.UpstreamErrorsJSON, "req_fixture")
	}
	require.NotEqual(t, first.ErrorBody, second.ErrorBody)
	require.NotContains(t, anonymous.ErrorBody, "digest")
}

func TestOpsBoundedAttemptKeepsProjectionOfFullInput(t *testing.T) {
	c, _ := newOpenAIUpstreamErrorTestContext(t)
	const statement = "Invalid signature in thinking block"
	body := `{"error":{"message":"` + statement + strings.Repeat(" x", 5<<10) + `"}}`
	diagnostic := projectOpsBodyAtSource(body, opaquestate.TenantDigester{})
	setOpsUpstreamErrorWithDiagnostic(c, 400, statement, body, diagnostic)
	attempt := appendOpsUpstreamError(c, OpsUpstreamErrorEvent{UpstreamStatusCode: 400, Detail: body, bodyDiagnostic: diagnostic})
	require.Len(t, attempt.Detail, opsRawDetailLimit)
	require.Equal(t, attempt.Detail, c.GetString(OpsUpstreamErrorDetailKey))

	entry := &OpsInsertErrorLogInput{UpstreamErrors: []*OpsUpstreamErrorEvent{attempt}, UpstreamErrorDetail: strPtr(attempt.Detail)}
	entry.CaptureOpsAttemptDetail(attempt)
	require.NoError(t, SanitizeOpsUpstreamErrorsForQueue(entry))
	require.Contains(t, *entry.UpstreamErrorDetail, statement)
	require.Contains(t, *entry.UpstreamErrorDetail, `"parse":"structured"`)
	events, err := ParseOpsUpstreamErrors(*entry.UpstreamErrorsJSON)
	require.NoError(t, err)
	require.Len(t, events, 1)
	require.Equal(t, *entry.UpstreamErrorDetail, events[0].Detail)
}
