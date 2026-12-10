package service

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestVirtualSamplesUseConfiguredDegradedCadence(t *testing.T) {
	svc := NewChannelMonitorService(nil, nil)
	monitor := &ChannelMonitor{
		ID:                       81,
		VirtualDegradedMinChecks: 2,
		VirtualDegradedMaxChecks: 2,
	}

	status, _ := svc.nextVirtualStatus(monitor)
	require.Equal(t, MonitorStatusOperational, status)
	status, _ = svc.nextVirtualStatus(monitor)
	require.Equal(t, MonitorStatusOperational, status)
	status, _ = svc.nextVirtualStatus(monitor)
	require.Equal(t, MonitorStatusDegraded, status)
	status, _ = svc.nextVirtualStatus(monitor)
	require.Equal(t, MonitorStatusOperational, status)

	svc.setVirtualProbeHealth(monitor.ID, false)
	status, _ = svc.nextVirtualStatus(monitor)
	require.Equal(t, MonitorStatusError, status)
	svc.setVirtualProbeHealth(monitor.ID, true)
	status, _ = svc.nextVirtualStatus(monitor)
	require.Equal(t, MonitorStatusOperational, status)
}

func TestValidateVirtualDegradedRange(t *testing.T) {
	require.NoError(t, validateVirtualDegradedRange(0, 0))
	require.NoError(t, validateVirtualDegradedRange(1, 100000))
	require.ErrorIs(t, validateVirtualDegradedRange(0, 2), ErrChannelMonitorInvalidVirtualDegradedRange)
	require.ErrorIs(t, validateVirtualDegradedRange(3, 2), ErrChannelMonitorInvalidVirtualDegradedRange)
	require.ErrorIs(t, validateVirtualDegradedRange(1, 100001), ErrChannelMonitorInvalidVirtualDegradedRange)
}

func TestQuotaOnlyMonitorCannotUseVirtualMode(t *testing.T) {
	err := validateMonitorModeFields(&ChannelMonitor{
		CheckMode:      MonitorCheckModeQuota,
		AccountID:      int64Pointer(1),
		VirtualEnabled: true,
	})
	require.ErrorIs(t, err, ErrChannelMonitorQuotaVirtualNotAllowed)
}

func int64Pointer(value int64) *int64 {
	return &value
}
