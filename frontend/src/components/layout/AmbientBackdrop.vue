<template>
  <div class="app-bg" :data-metric="metric || undefined" aria-hidden="true">
    <div class="bg-1"></div>
  </div>
</template>

<script setup lang="ts">
/*
 * The page's ground (theme/shell.css .app-bg, fx-space.css): one plain surface fixed behind everything; nothing in it
 * takes pointer events. Round eleven took out the sky light, its echo and the metric's light that leaned toward the
 * selected KPI cell: the ground is a clean solid now. data-metric still names the page's metric for the stylesheet.
 */
import { useCurrentShellMetric } from '@/composables/useShellMetric'

const metric = useCurrentShellMetric()
</script>
