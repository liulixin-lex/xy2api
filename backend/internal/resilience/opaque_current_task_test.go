//go:build unit

package resilience

import (
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestChildTaskShadowRequiresDeliveredMarker(t *testing.T) {
	var pre opaquestate.PreCounts
	pre.Add(opaquestate.PreM3LegacyCurrentTask, 2)
	d := opaquestate.Dispatch{Seq: 1, Pre: pre, Delivery: opaquestate.DeliveryNone}
	snap := opaquestate.Snapshot{Dispatch: []opaquestate.Dispatch{d}}
	require.Empty(t, recordExposureShadows(snap))
	snap.Dispatch[0].Delivery = opaquestate.DeliveryCompleted
	sh := recordExposureShadows(snap)
	require.Len(t, sh, 1)
	require.Equal(t, opaquestate.WouldRefuseCurrentTask, sh[0].Would)
	snap.Shadow = sh
	require.Empty(t, recordExposureShadows(snap))
}
