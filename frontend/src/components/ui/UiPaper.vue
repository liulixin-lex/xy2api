<template>
  <section class="paper" :data-metric="metric || undefined" :style="metric ? { '--metric': `var(--m-${metric})` } : undefined">
    <slot />
  </section>
</template>

<script setup lang="ts">
/*
 * A sheet of paper (theme/shell.css .paper, fx-space.css): square, frosted, no frame. Its blocks are divided by
 * short rules fading at both ends; a KPI band placed first is more see-through, its selected cell the paper itself.
 * With a metric the paper carries data-metric and --metric, and tells the shell (the backdrop's light follows).
 */
import { useShellMetric } from '@/composables/useShellMetric'
import type { KpiMetric } from './types'

const props = withDefaults(defineProps<{ metric?: KpiMetric | null }>(), { metric: null })

useShellMetric(() => props.metric)
</script>
