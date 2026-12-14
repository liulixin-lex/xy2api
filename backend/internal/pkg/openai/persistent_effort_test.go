package openai

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestIsPersistentReasoningEffort(t *testing.T) {
	for _, v := range []string{"disabled", "persistent", " Persistent ", "DISABLED"} {
		require.True(t, IsPersistentReasoningEffort(v), v)
	}
	for _, v := range []string{"", "none", "minimal", "low", "max", "ultra", "disable", "off"} {
		require.False(t, IsPersistentReasoningEffort(v), v)
	}
}
