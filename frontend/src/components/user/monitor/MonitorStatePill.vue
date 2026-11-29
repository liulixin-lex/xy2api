<template>
  <span class="mstate" :class="monitorPillClass(status)" :data-band="monitorBand(status)">
    <i :class="monitorDotClass(status)" aria-hidden="true"></i>{{ statusLabel(status ?? '') }}
  </span>
</template>

<script setup lang="ts">
/** A monitor's state as a pale capsule in its own hue with a dot: the user's cards and detail, the admin list and drawer. */
import type { MonitorStatus } from '@/api/admin/channelMonitor'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { monitorBand, monitorDotClass, monitorPillClass } from '@/components/admin/monitor/monitorStatus'
import './monitorDesk.css'

defineProps<{ status: MonitorStatus | '' | null | undefined }>()

const { statusLabel } = useChannelMonitorFormat()
</script>
