<template>
  <div class="app-bg" :data-metric="metric || undefined" aria-hidden="true">
    <div class="bg-1"></div>
    <div class="fx-sky"></div>
    <div class="bg-2"></div>
    <div class="bg-3"></div>
  </div>
</template>

<script setup lang="ts">
/*
 * The far layer (theme/fx-space.css, halo.css): air, the sky light and its far echo, the metric's light behind the
 * KPI band. No grain (round nine): the gradients' stops keep them free of banding. Fixed behind everything; nothing in
 * it takes pointer events.
 */
import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import { useCurrentShellMetric } from '@/composables/useShellMetric'

/**
 * Carries the page's metric (data-metric on itself: the light changes colour here, and switching restyles only this
 * layer, not the document) and leans the metric's light toward the selected KPI cell: 45% of
 * the distance between the cell's centre and the light's resting centre (60% of the viewport's width), as --sp-lean.
 * The CSS moves the light with a 640ms transform; with reduced motion it lands at once.
 */
const LEAN = 0.45
const REST_X = 0.6

const metric = useCurrentShellMetric()
let frame = 0

function lean() {
  frame = 0
  const root = document.documentElement
  const cell = document.querySelector<HTMLElement>('.paper .kpi-band > .kpi-band__cell.is-selected')
  let dx = 0
  if (cell && metric.value) {
    const r = cell.getBoundingClientRect()
    if (r.width > 0) dx = Math.round((r.left + r.width / 2 - window.innerWidth * REST_X) * LEAN)
  }
  root.style.setProperty('--sp-lean', `${dx}px`)
}

function leanSoon() {
  if (!frame) frame = requestAnimationFrame(lean)
}

watch(metric, () => void nextTick(leanSoon), { immediate: true })

onMounted(() => {
  window.addEventListener('resize', leanSoon)
  leanSoon()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', leanSoon)
  if (frame) cancelAnimationFrame(frame)
})
</script>
