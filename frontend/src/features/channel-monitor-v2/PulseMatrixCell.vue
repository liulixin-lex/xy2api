<template>
  <span
    class="pulse-cell relative border-0 p-0 outline-offset-1"
    :class="[tone, bucket ? healthFillClass(tone) : '', bucket ? 'has-data' : 'is-empty']"
    tabindex="0"
    role="img"
    :title="label"
    :aria-label="label"
    @mouseenter="show"
    @mousemove="emit('move', $event)"
    @mouseleave="emit('hide')"
    @focus="show"
    @blur="emit('hide')"
  >
    <span class="pulse-tooltip" role="tooltip" style="display: none">
      <span v-for="(line, i) in lines" :key="i" class="pulse-tooltip-line" :class="{ 'pulse-tooltip-title': i === 0 }">{{ line }}</span>
    </span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { MonitorMatrixBucket } from '@/api/channelMonitorV2'
import { healthFillClass, healthScoreClass, type HealthDisplayMode } from './monitorFormat'

const props = defineProps<{
  start: string
  bucket?: MonitorMatrixBucket
  healthMode: HealthDisplayMode
  describe: (start: string, bucket?: MonitorMatrixBucket) => string[]
  emptyLabel: (start: string) => string
}>()
const emit = defineEmits<{
  show: [event: MouseEvent | FocusEvent, lines: string[]]
  move: [event: MouseEvent]
  hide: []
}>()
const tone = computed(() => props.bucket
  ? healthScoreClass(props.bucket.health, props.healthMode, props.bucket.metrics.request_count)
  : 'health-unknown')
// The native title, screen-reader label and floating card use the same formatted reading.
const lines = computed(() => props.describe(props.start, props.bucket))
const label = computed(() => props.bucket ? lines.value.join('\n') : props.emptyLabel(props.start))
function show(event: MouseEvent | FocusEvent) {
  emit('show', event, lines.value)
}
</script>
