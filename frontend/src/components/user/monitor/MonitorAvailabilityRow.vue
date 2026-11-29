<template>
  <span class="mc-fig mc-fig--avail">
    <span class="mc-fig__k">{{ windowLabel }}</span>
    <span class="mc-fig__v" :class="toneClass">{{ displayValue }}<span v-if="value !== null && !Number.isNaN(value)" class="mc-fig__u">%</span></span>
    <span v-if="samplesLabel" class="mc-fig__s">{{ samplesLabel }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { MONITOR_INK, availabilityBand } from '@/components/admin/monitor/monitorStatus'

const props = defineProps<{
  windowLabel: string
  value: number | null
  samplesLabel?: string
}>()

const { t } = useI18n()

const displayValue = computed(() => {
  if (props.value === null || Number.isNaN(props.value)) return t('monitorCommon.latencyEmpty')
  return props.value.toFixed(2)
})

/** The availability in its band's ink: green from 99%, amber from 95%, red below; quiet when there is none. */
const toneClass = computed(() => {
  const band = availabilityBand(props.value)
  return band === 'none' ? 'is-none' : MONITOR_INK[band]
})
</script>
