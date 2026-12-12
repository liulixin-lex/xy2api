package openai

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
)

// The embed is a byte-exact slice of openai/codex
// 219674a394f68f29af6b2a10225c5bd176c9b74c codex-rs/models-manager/models.json.
func TestGPT63AstraOfficialMetadataPinned(t *testing.T) {
	require.Len(t, CodexGPT63AstraMetadata, 69902)
	sum := sha256.Sum256(CodexGPT63AstraMetadata)
	require.Equal(t, "48cdb90d31bf1fea5dc04d3a1c2f87b4c249ec118ad91f45f0ab2a2c27b91731", hex.EncodeToString(sum[:]))
	var descriptor struct {
		Slug                 string   `json:"slug"`
		MinimalClientVersion string   `json:"minimal_client_version"`
		InputModalities      []string `json:"input_modalities"`
	}
	require.NoError(t, json.Unmarshal(CodexGPT63AstraMetadata, &descriptor))
	require.Equal(t, "gpt-6.3-astra", descriptor.Slug)
	require.Equal(t, "0.177.0", descriptor.MinimalClientVersion)
	require.Equal(t, []string{"text", "image", "audio"}, descriptor.InputModalities)
}

func TestGPT63AstraModelSpellings(t *testing.T) {
	for _, id := range []string{"gpt-6.3-astra", "GPT_6.3_ASTRA", "openai/gpt-6.3-astra"} {
		require.True(t, IsGPT63AstraModelSpelling(id), id)
		require.False(t, IsGPT62AstraModelSpelling(id), id)
		require.Equal(t, CodexGPT63AstraMetadata, CodexOfficialModelMetadata(id), id)
	}
	for _, id := range []string{"", "gpt-6.3", "gpt-6.3-astra-high", "gpt-6.3-astra-openai-compact", "gpt-6.3-sol", "gpt-6.2-astra"} {
		require.False(t, IsGPT63AstraModelSpelling(id), id)
	}
}

func TestGPT63AstraJoinsGPT62RequestFamily(t *testing.T) {
	for _, id := range []string{"gpt-6.3-astra", "openai/GPT_6.3_ASTRA", "gpt-6.3-astra-high", "gpt-6.3-astra-max", "gpt-6.3-astra-openai-compact"} {
		require.Equal(t, "gpt-6.3-astra", GPT62ModelID(id), id)
		require.True(t, RequiresResponsesForToolCalls(id), id)
	}
	for _, id := range []string{"gpt-6.3-sol", "gpt-6.3-astra-pro", "gpt-6.3"} {
		require.Empty(t, GPT62ModelID(id), id)
	}
	require.Error(t, ValidateRequiredReasoningEffort("gpt-6.3-astra", "none"))
	require.Error(t, ValidateRequiredReasoningEffort("gpt-6.3-astra-minimal", ""))
	require.NoError(t, ValidateRequiredReasoningEffort("gpt-6.3-astra", "high"))
	require.NotEmpty(t, CodexBaseInstructionsForModel("gpt-6.3-astra"))
	require.Contains(t, DefaultModelIDs(), "gpt-6.3-astra")
}
