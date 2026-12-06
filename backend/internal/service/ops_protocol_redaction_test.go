package service

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestUnifiedOpsProtocolValuesRedactedBeforeQueue(t *testing.T) {
	raw := `{"error":{"code":"invalid_tool_arguments","param":"tools[0].parameters","message":"parameter rejected","arguments":{"text":"private-command"},"grammar":"private-grammar","thoughtSignature":"private-signature","encrypted_content":"private-ciphertext","file_data":"private-file","input":[{"text":"private-prompt"}]},"usage":{"input_tokens":10,"output_tokens":0}}`
	entry := &OpsInsertErrorLogInput{UpstreamErrors: []*OpsUpstreamErrorEvent{{UpstreamStatusCode: 400, Message: raw, Detail: raw, UpstreamResponseBody: raw}}}
	require.NoError(t, SanitizeOpsUpstreamErrorsForQueue(entry))
	require.Nil(t, entry.UpstreamErrors)
	require.NotNil(t, entry.UpstreamErrorsJSON)
	for _, secret := range []string{"private-command", "private-grammar", "private-signature", "private-ciphertext", "private-file", "private-prompt"} {
		require.NotContains(t, *entry.UpstreamErrorsJSON, secret)
	}
	require.Contains(t, *entry.UpstreamErrorsJSON, "invalid_tool_arguments")
	require.NotContains(t, *entry.UpstreamErrorsJSON, "tools[0].parameters")
	require.NotContains(t, *entry.UpstreamErrorsJSON, "input_tokens")
	require.NotContains(t, *entry.UpstreamErrorsJSON, "parameter rejected")
	require.Contains(t, *entry.UpstreamErrorsJSON, "unknown_shape")
}
