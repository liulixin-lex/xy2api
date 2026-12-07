package domain

import (
	"encoding/json"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestIQTargetsPatchLegacyShapeKeepsOnlyExplicitModel(t *testing.T) {
	var p IQTargetsPatch
	require.NoError(t, json.Unmarshal([]byte(`{"enabled":true,"model":"gpt-6-astra","reasoning_effort":"high","interval_minutes":15,"timeout_seconds":90,"output_mode":"strict"}`), &p))
	require.Equal(t, []IQTargetSettings{{Model: IQModelAstra, Enabled: boolPtr(true), ReasoningEffort: strPtr("high"), IntervalMinutes: intPtr(15), TimeoutSeconds: intPtr(90)}}, p.Targets)
}

func TestIQTargetsPatchLegacySettingsWithoutModelStaysEmpty(t *testing.T) {
	var p IQTargetsPatch
	require.NoError(t, json.Unmarshal([]byte(`{"enabled":true,"reasoning_effort":"high"}`), &p))
	require.Empty(t, p.Targets)
}

func boolPtr(value bool) *bool { return &value }
