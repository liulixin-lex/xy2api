//go:build unit

package service

import (
	"net/http"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

func TestOpenAIRefusesReasoningLevel(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
		want   bool
	}{
		{"parameter", 400, `{"error":{"message":"Unsupported value","type":"invalid_request_error","param":"reasoning.effort","code":"unsupported_value"}}`, true},
		{"chat parameter", 400, `{"error":{"message":"Unsupported value","param":"reasoning_effort"}}`, true},
		{"object parameter", 400, `{"error":{"message":"reasoning level not available","param":"reasoning"}}`, true},
		{"message", 400, `{"error":{"message":"reasoningEffort must be one of low, medium, high"}}`, true},
		{"reasoning only", 400, `{"error":{"code":"invalid_request","message":"This model cannot run with reasoning disabled","param":"","type":"invalid_request"}}`, true},
		{"thinking", 422, `{"message":"unknown thinking level"}`, true},
		{"code only", 400, `{"error":{"message":"Bad request","code":"invalid_reasoning_effort"}}`, true},
		{"wrapped", 400, `{"error":{"message":"{\"error\":{\"message\":\"unsupported reasoning effort\"}}"}}`, true},
		{"detail", 400, `{"detail":"Invalid reasoning effort"}`, true},
		{"chinese", 400, `{"error":{"message":"当前分组不支持该思考等级"}}`, true},
		{"levels listed", 400, `{"error":{"message":"level \"disabled\" not supported, valid levels: low, medium, high"}}`, true},
		{"model parameter", 400, `{"error":{"message":"This model does not support reasoning effort 'disabled'","param":"model","code":"model_not_supported"}}`, true},
		{"status as parameter", 400, `{"error":{"message":"Unsupported reasoning effort","param":"400"}}`, true},
		{"bare string", 400, `{"error":"unsupported reasoning effort: disabled"}`, true},
		{"wrapped parameter", 400, `{"error":{"message":"{\"error\":{\"message\":\"Unsupported value\",\"param\":\"reasoning.effort\"}}"}}`, true},
		{"stream event", 400, `{"type":"response.failed","response":{"error":{"code":"invalid_request_error","message":"reasoning effort is not supported"}}}`, true},

		{"bare", 400, `{"error":{"message":"Upstream request failed"}}`, false},
		{"server error", 502, `{"error":{"message":"unsupported reasoning effort"}}`, false},
		{"not found", 404, `{"error":{"message":"unsupported reasoning effort"}}`, false},
		{"not JSON", 400, `unsupported reasoning effort`, false},
		{"another parameter", 400, `{"error":{"message":"reasoning is not supported","param":"input[2]"}}`, false},
		{"summary parameter", 400, `{"error":{"message":"Unsupported value","param":"reasoning.summary"}}`, false},
		{"history item", 400, `{"error":{"message":"Item 'rs_1' of type 'reasoning' was provided without its required following item."}}`, false},
		{"encrypted content", 400, `{"error":{"message":"The encrypted content for the reasoning could not be verified.","code":"invalid_encrypted_content"}}`, false},
		{"history content", 400, `{"error":{"message":"The reasoning_content must be passed back"}}`, false},
		{"thinking signature", 400, `{"error":{"message":"Invalid signature in thinking block"}}`, false},
		{"chinese history", 400, `{"error":{"message":"推理内容的签名无效"}}`, false},
		{"missing model", 400, `{"error":{"message":"This reasoning model is not supported","param":"model"}}`, false},
		{"wrapped history parameter", 400, `{"error":{"message":"{\"error\":{\"message\":\"reasoning is not supported\",\"param\":\"input[2]\"}}"}}`, false},
		{"tool schema", 400, `{"error":{"message":"Invalid schema for function 'run': 'effort' is required","param":""}}`, false},
		{"tool parameter", 400, `{"error":{"message":"Invalid value","param":"tools[0].parameters.properties.effort"}}`, false},
		{"flagged prompt", 400, `{"error":{"message":"Your prompt was flagged as potentially violating our usage policy. See https://platform.openai.com/docs/guides/reasoning#advice-on-prompting","code":"invalid_request"}}`, false},
		{"policy", 400, `{"error":{"message":"reasoning effort","code":"cyber_policy"}}`, false},
		{"context length", 400, `{"error":{"message":"reasoning effort","code":"context_length_exceeded"}}`, false},
		{"chain", 400, `{"error":{"message":"Unsupported parameter: previous_response_id","param":"previous_response_id"}}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, openAIRefusesReasoningLevel(tc.status, []byte(tc.body)))
		})
	}
}

// The refusal is about one level, so nothing may count it against the account.
func TestOpenAIPersistentEffortRefusalIsNoAccountFault(t *testing.T) {
	failure := &UpstreamFailoverError{StatusCode: http.StatusBadRequest, Reason: OpenAIPersistentEffortRefusedReason,
		ResponseBody: []byte(`{"error":{"message":"reasoning effort \"disabled\" for this model is not supported, safety policy"}}`)}
	require.False(t, failure.ShouldReportAccountScheduleFailure())
	result := ClassifyFailoverError(failure)
	require.Equal(t, resilience.CategoryClientError, result.Category)
	require.False(t, result.ContentPolicy())
	require.False(t, result.Hard())
}
