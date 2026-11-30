<template>
  <span class="mc-tl">
    <span class="mc-tl__head">
      <span>{{ t('monitorCommon.history60pts', { n: length }) }}</span>
      <span class="num">{{ t('monitorCommon.nextUpdateIn', { n: countdownSeconds }) }}</span>
    </span>
    <span v-if="maintenance" class="mc-tl__maint">{{ t('monitorCommon.maintenancePaused') }}</span>
    <span v-else class="mc-tl__bars" :style="{ '--n': length }">
      <span
        v-for="(bar, idx) in displayBars"
        :key="idx"
        class="mc-tl__bar"
        :class="bar.colorClass"
        :title="bar.title"
      ></span>
    </span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MonitorTimelinePoint } from '@/api/channelMonitor'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import { MONITOR_FILL } from '@/components/admin/monitor/monitorStatus'

const props = withDefaults(defineProps<{
  buckets?: MonitorTimelinePoint[]
  countdownSeconds: number
  length?: number
  maintenance?: boolean
}>(), {
  buckets: () => [],
  length: 60,
  maintenance: false,
})

const { t } = useI18n()
const { statusLabel, formatLatency, formatRelativeTime } = useChannelMonitorFormat()

interface Bar {
  colorClass: string
  title: string
}

// Round 11 (C1): every check is the same square bar, its state in its colour (fresh green, amber, coral); a slot not
// yet checked is a pale bar of the same height, so the row reads as one even strip.
const STATUS_COLOR: Record<string, string> = {
  operational: MONITOR_FILL.ok,
  degraded: MONITOR_FILL.warn,
  failed: MONITOR_FILL.err,
  error: MONITOR_FILL.err,
  empty: MONITOR_FILL.none,
}

const displayBars = computed<Bar[]>(() => {
  // Real points come newest-first; convert to oldest-first so the rightmost
  // bar represents "now". Pad the left with empty placeholders to keep the
  // bar count stable at `length`.
  const real = [...(props.buckets ?? [])]
    .slice(0, props.length)
    .reverse()

  const padCount = Math.max(0, props.length - real.length)
  const bars: Bar[] = []

  for (let i = 0; i < padCount; i += 1) {
    bars.push({
      colorClass: STATUS_COLOR.empty,
      title: '',
    })
  }

  for (const point of real) {
    const colorClass = STATUS_COLOR[point.status] ?? STATUS_COLOR.empty
    const latency = formatLatency(point.latency_ms)
    const relative = formatRelativeTime(point.checked_at)
    const label = statusLabel(point.status)
    bars.push({
      colorClass,
      title: `${relative} · ${label} · ${latency}ms`,
    })
  }

  return bars
})
</script>
