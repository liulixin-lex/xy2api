<script setup lang="ts">
/**
 * Grid, baseline and time axis of a time chart. Grid lines are solid hairlines fading in from the left with a 5px notch
 * at the right end; the baseline fades in from the left and ends in a 7px cap (a dimension line); y labels sit right
 * (AreaChart) or above the line at the left (FocusLines). Labels covered by a cursor chip hide (`coveredX/Y`).
 */
import { computed } from 'vue'
import { BASE_STOPS, GRID_STOPS } from '../core/gradients'
import type { GridRow, TickRow } from '../core/axes'
import type { ChartGeom } from '../types'

const props = defineProps<{
  uid: string
  g: ChartGeom
  rows: readonly GridRow[]
  ticks: readonly TickRow[]
  ySide: 'right' | 'left'
  coveredX: readonly boolean[]
  coveredY: readonly boolean[]
}>()

const by = computed(() => props.g.H - props.g.B + 0.5)
const right = computed(() => props.g.W - props.g.R)
const labelled = computed(() => props.ticks.filter((t) => t.label != null))
const capX = computed(() => Math.round(right.value) + 0.5)
</script>

<template>
  <g class="xy-axes">
    <defs>
      <linearGradient :id="`${uid}-grid`" gradientUnits="userSpaceOnUse" :x1="g.L" :x2="right" y1="0" y2="0">
        <stop v-for="s in GRID_STOPS" :key="s[0]" :offset="s[0]" :style="{ stopColor: 'var(--grid)', stopOpacity: s[1] }" />
      </linearGradient>
      <linearGradient :id="`${uid}-base`" gradientUnits="userSpaceOnUse" :x1="g.L" :x2="right" y1="0" y2="0">
        <stop
          v-for="s in BASE_STOPS"
          :key="s[0]"
          :offset="s[0]"
          :style="{ stopColor: 'var(--line-strong)', stopOpacity: s[1] }"
        />
      </linearGradient>
    </defs>
    <g class="xy-grid">
      <template v-for="(r, k) in rows" :key="r.v">
        <line class="xy-gridline" :x1="g.L" :x2="right" :y1="r.y" :y2="r.y" :stroke="`url(#${uid}-grid)`" />
        <line class="xy-notch" :x1="right" :x2="right + 5" :y1="r.y" :y2="r.y" />
        <text
          v-if="r.label != null && ySide === 'right'"
          class="xy-axis-label"
          :class="{ 'is-covered': coveredY[k] }"
          :x="right + 10"
          :y="r.y + 3.5"
        >{{ r.label }}</text>
        <text v-else-if="r.label != null" class="xy-axis-label" :x="g.L" :y="r.y - 5">{{ r.label }}</text>
      </template>
    </g>
    <g class="xy-axis">
      <line class="xy-baseline" :x1="g.L" :x2="right" :y1="by" :y2="by" :stroke="`url(#${uid}-base)`" />
      <line class="xy-cap" :x1="capX" :x2="capX" :y1="by - 3.5" :y2="by + 3.5" />
      <line v-for="t in ticks" :key="t.i" class="xy-tick" :x1="t.x" :x2="t.x" :y1="by" :y2="by + (t.major ? 5 : 2.5)" />
      <text
        v-for="(t, k) in labelled"
        :key="`l${t.i}`"
        class="xy-axis-label"
        :class="{ 'is-covered': coveredX[k] }"
        :x="t.x"
        :y="by + 17"
        :text-anchor="t.start ? 'start' : 'middle'"
      >{{ t.label }}</text>
    </g>
  </g>
</template>
