<template>
  <div class="v2-kpi" :title="title || undefined">
    <span class="v2-kpi__k">{{ label }}</span>
    <strong class="v2-kpi__v" :class="stateClass"><StatusDot v-if="resolvedState" :tone="dotTone" />{{ value }}</strong>
    <span v-if="detailParts.length > 1" class="v2-kpi__parts">
      <span v-for="(part, index) in detailParts" :key="`${index}:${part}`" class="v2-kpi__part">{{ part }}</span>
    </span>
    <small v-else-if="detail" class="v2-kpi__d">{{ detail }}</small>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { HealthState } from '@/api/channelMonitorV2'
import StatusDot from '@/components/common/StatusDot.vue'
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

/** Colour only says something is wrong: the value is body ink when healthy, the warning or error ink otherwise. */
const stateClass = computed(() => {
  if (!resolvedState.value) return missingValue.value ? 'is-none' : ''
  if (resolvedState.value === 'warning') return 'is-warn'
  if (resolvedState.value === 'critical') return 'is-err'
  if (resolvedState.value === 'unknown') return 'is-none'
  return ''
})

const dotTone = computed(() => {
  if (resolvedState.value === 'healthy') return 'ok'
  if (resolvedState.value === 'warning') return 'back'
  if (resolvedState.value === 'critical') return 'error'
  return 'off'
})
</script>
