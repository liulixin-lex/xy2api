<script setup lang="ts">
/**
 * The cursor of a time chart: a solid rule that fades out at the top, is most solid at the data point and eases down
 * to the time chip; the point itself; the value chip on the right axis (with a dotted lead from the point); the time
 * chip on the x axis. The rule carries a little of the metric's hue (--viz-c).
 */
import { computed } from 'vue'
import { cursorStops } from '../core/gradients'
import { CHIP_BASE, type ChipBox } from '../core/ticks'
import type { Pt } from '../core/monotone'
import type { ChartGeom } from '../types'

const props = defineProps<{
  uid: string
  g: ChartGeom
  /** Pixel x of the bucket (already snapped). */
  x: number
  pinned: boolean
  dot: Pt | null
  dotColor: string
  ghost?: Pt | null
  ychip?: { box: ChipBox; text: string; color: string } | null
  xchip?: { box: ChipBox; text: string } | null
}>()

const y1 = computed(() => props.g.T - 4)
const y2 = computed(() => props.g.H - props.g.B)
const stops = computed(() => {
  const h = Math.max(1, y2.value - y1.value)
  return cursorStops(props.dot ? (props.dot.y - y1.value) / h : null)
})
const leadY = computed(() => (props.dot ? Math.round(props.dot.y) + 0.5 : 0))
</script>

<template>
  <g class="xy-cursor" :class="{ 'is-pinned': pinned }">
    <defs>
      <linearGradient :id="`${uid}-cur`" gradientUnits="userSpaceOnUse" x1="0" x2="0" :y1="y1" :y2="y2">
        <stop v-for="(s, k) in stops" :key="k" :offset="s[0]" :style="{ stopColor: 'var(--viz-cur)', stopOpacity: s[1] }" />
      </linearGradient>
    </defs>
    <line
      v-if="dot && ychip"
      class="xy-ychip__lead"
      :x1="dot.x"
      :x2="ychip.box.x"
      :y1="leadY"
      :y2="leadY"
    />
    <line class="xy-cursor__line" :x1="x" :x2="x" :y1="y1" :y2="y2" :stroke="`url(#${uid}-cur)`" />
    <circle v-if="ghost" class="xy-cursor__ghost" :cx="ghost.x" :cy="ghost.y" r="2.5" />
    <circle v-if="dot" class="xy-cursor__dot" :cx="dot.x" :cy="dot.y" r="4.5" :style="{ fill: dotColor }" />
    <g v-if="ychip" class="xy-ychip">
      <rect class="xy-chip" :x="ychip.box.x" :y="ychip.box.y" :width="ychip.box.w" :height="ychip.box.h" :style="{ fill: ychip.color }" />
      <text :x="ychip.box.x + ychip.box.w / 2" :y="ychip.box.y + CHIP_BASE" text-anchor="middle">{{ ychip.text }}</text>
    </g>
    <g v-if="xchip" class="xy-xchip">
      <rect class="xy-chip" :x="xchip.box.x" :y="xchip.box.y" :width="xchip.box.w" :height="xchip.box.h" />
      <text :x="xchip.box.x + xchip.box.w / 2" :y="xchip.box.y + CHIP_BASE" text-anchor="middle">{{ xchip.text }}</text>
    </g>
  </g>
</template>
