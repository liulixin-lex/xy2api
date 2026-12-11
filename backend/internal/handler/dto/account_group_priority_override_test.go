package dto

import (
	"encoding/json"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

func TestAccountGroupFromServicePriorityOverride(t *testing.T) {
	override := 0
	src := &service.AccountGroup{AccountID: 1, GroupID: 2, PriorityOverride: &override}
	got := AccountGroupFromService(src)
	require.NotNil(t, got.PriorityOverride)
	require.Equal(t, 0, *got.PriorityOverride)
	override = 5
	require.Equal(t, 0, *got.PriorityOverride, "DTO must hold its own copy")
	raw, err := json.Marshal(got)
	require.NoError(t, err)
	require.Contains(t, string(raw), `"priority_override":0`)

	inherited := AccountGroupFromService(&service.AccountGroup{AccountID: 1, GroupID: 3})
	require.Nil(t, inherited.PriorityOverride)
	raw, err = json.Marshal(inherited)
	require.NoError(t, err)
	require.NotContains(t, string(raw), "priority_override", "inherited membership omits the field")
}
