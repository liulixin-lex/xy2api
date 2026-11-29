<template>
  <div class="v2-kpi" :title="title || undefined">
    <span class="v2-kpi__k">{{ label }}</span>
    <strong class="v2-kpi__v" :class="stateClass" :data-band="band"><i v-if="resolvedState" class="v2-dot" :class="MONITOR_FILL[band]" aria-hidden="true"></i>{{ value }}</strong>
    <span v-if="detailParts.length > 1" class="v2-kpi__parts">
      <span v-for="(part, index) in detailParts" :key="`${index}:${part}`" class="v2-kpi__part">{{ part }}</span>
    </span>
    <small v-else-if="detail" class="v2-kpi__d">{{ detail }}</small>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { HealthState } from '@/api/channelMonitorV2'
import { MONITOR_FILL, MONITOR_INK } from '@/components/admin/monitor/monitorStatus'
import { healthBand } from './monitorFormat'
import './statusV2.css'

const props = defineProps<{
  label: string
  value: string
  detail: string
  state?: HealthState
  /** Exact numeric tooltip (e.g. uncompacted RPM/TPM). */
  title?: string
}>()

/** Split "AVG 475ms · P90 800ms" into chips so nothing is ellipsized. */
const detailParts = computed(() => {
  const raw = (props.detail || '').trim()
  if (!raw || raw === '-') return []
  return raw
    .split(/\s*[·|]\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
})

const missingValue = computed(() => {
  const value = (props.value || '').trim()
  return value === '' || value === '-' || value === '—'
})

const resolvedState = computed(() => (missingValue.value ? undefined : props.state))

/** The state's band: the value in its ink with a dot of its fill (green healthy, amber warning, red critical). */
const band = computed(() => healthBand(null, resolvedState.value))

const stateClass = computed(() => {
  if (missingValue.value) return 'is-none'
  if (!resolvedState.value) return ''
  return band.value === 'none' ? 'is-none' : MONITOR_INK[band.value]
})
</script>
