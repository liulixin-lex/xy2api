//go:build unit

package dto

import (
	"encoding/json"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

func TestOpaqueStateIsAdminOnly(t *testing.T) {
	rec := opaquestate.NewRecorder()
	rec.RecordNotSent()
	raw, err := rec.JSON()
	require.NoError(t, err)
	row := &service.UsageLog{OpaqueState: raw}
	user, err := json.Marshal(UsageLogFromService(row))
	require.NoError(t, err)
	require.NotContains(t, string(user), "opaque_state")
	admin := UsageLogFromServiceAdmin(row)
	row.OpaqueState[0] = 'x' // the DTO holds its own normalized copy
	out, err := json.Marshal(admin)
	require.NoError(t, err)
	require.Contains(t, string(out), `"opaque_state":{`)
	require.Nil(t, UsageLogFromServiceAdmin(&service.UsageLog{OpaqueState: json.RawMessage(`{"v":9}`)}).OpaqueState)
}
