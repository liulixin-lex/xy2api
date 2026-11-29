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

/** Colour only says something is wrong: body ink from 99%, the warning ink below, the error ink under 95%. */
const toneClass = computed(() => {
  const v = props.value
  if (v === null || Number.isNaN(v)) return 'is-none'
  if (v >= 99) return ''
  return v >= 95 ? 'is-warn' : 'is-err'
})
</script>
