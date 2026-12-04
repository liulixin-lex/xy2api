<script setup lang="ts">
/**
 * FlowRibbons — ribbons flowing from the main chart into the list on its right (models). The list is the legend: each
 * ribbon lands centred on its row (same `rowH` / `rowTop` as the list). Mirrors the prototype's `ribbon(svg, o)` and
 * `ribbonDim(svg, id)` (`dim`).
 * - Body: 7 eased stops along x — solid at the source, most transparent at two thirds, back up where it lands.
 * - A thin top edge fades in towards the landing; the landing bar is 2px.
 * - Dark mode: the gap between two neighbouring ribbons is filled with their own colours near the source and fades out
 *   by the middle, where the gap has opened into a wedge (--viz-rib-seam). A light ribbon next to a 2px strip of
 *   near-black paper no longer reads as a black outline.
 * Decorative (aria-hidden): every value is written in the list.
 */
import { computed } from 'vue'
import './viz.css'
import { vizUid } from './internal/useCartesian'
import { RIBBON_EDGE_STOPS, RIBBON_MIX, RIBBON_SEAM_STOPS } from './core/gradients'
import { DST_W, ribbonLayout, type RibbonItem } from './core/ribbon'

type Id = string | number

const props = withDefaults(
  defineProps<{
    items: readonly RibbonItem[]
    rowH?: number
    rowTop?: number
    width?: number
    gap?: number
    /** Highlight one ribbon; the others recede. */
    dim?: Id | null
  }>(),
  { rowH: 46, rowTop: 6, width: 120, gap: 2, dim: null }
)

const uid = vizUid('rib')
// Round 19: labels, counts and fresh row objects can change independently of the paths.
const bands = computed<RibbonItem[]>((previous) => {
  const next = props.items.map(({ id, share, color }) => ({ id, share, color }))
  return previous?.length === next.length && next.every((b, i) =>
    b.id === previous[i].id && b.share === previous[i].share && b.color === previous[i].color)
    ? previous : next
})
const layout = computed(() =>
  ribbonLayout(bands.value, { rowH: props.rowH, rowTop: props.rowTop, width: props.width, gap: props.gap })
)
const A = '(var(--ribbon-a) * var(--viz-rib-src))'
const B = '(var(--ribbon-b) * var(--viz-rib-mid))'
const bodyStops = RIBBON_MIX.map(([o, w]) => ({ o, op: `calc(${A} * ${w} + ${B} * ${Math.round((1 - w) * 100) / 100})` }))
const seamStops = RIBBON_SEAM_STOPS.map(([o, w]) => ({ o, op: `calc(${A} * var(--viz-rib-seam) * ${w})` }))
</script>

<template>
  <svg
    class="xy-ribbons"
    aria-hidden="true"
    focusable="false"
    :width="width"
    :height="layout.height"
    :viewBox="`0 0 ${width} ${layout.height}`"
  >
    <defs>
      <template v-for="(b, k) in layout.bands" :key="b.id">
        <linearGradient :id="`${uid}-${k}`" x1="0" y1="0" x2="1" y2="0">
          <stop v-for="s in bodyStops" :key="s.o" :offset="s.o" :style="{ stopColor: b.color, stopOpacity: s.op }" />
        </linearGradient>
        <linearGradient :id="`${uid}-${k}-e`" gradientUnits="userSpaceOnUse" :x1="layout.x0" :x2="layout.x1" y1="0" y2="0">
          <stop v-for="s in RIBBON_EDGE_STOPS" :key="s[0]" :offset="s[0]" :style="{ stopColor: b.color, stopOpacity: s[1] }" />
        </linearGradient>
      </template>
      <linearGradient
        v-for="(sm, k) in layout.seams"
        :id="`${uid}-s${k}`"
        :key="`s${k}`"
        gradientUnits="userSpaceOnUse"
        :x1="layout.x0"
        :x2="layout.x1"
        y1="0"
        y2="0"
      >
        <stop
          v-for="s in seamStops"
          :key="s.o"
          :offset="s.o"
          :style="{ stopColor: `color-mix(in oklab, ${sm.above} 50%, ${sm.below})`, stopOpacity: s.op }"
        />
      </linearGradient>
    </defs>
    <path
      v-for="(sm, k) in layout.seams"
      :key="`s${k}`"
      class="xy-ribbon__seam"
      :class="{ 'is-dim': dim != null }"
      :d="sm.d"
      :fill="`url(#${uid}-s${k})`"
    />
    <g
      v-for="(b, k) in layout.bands"
      :key="b.id"
      class="xy-ribbon"
      :class="{ 'is-dim': dim != null && dim !== b.id }"
      :data-id="b.id"
    >
      <path class="xy-ribbon__body" :d="b.d" :fill="`url(#${uid}-${k})`" />
      <rect class="xy-ribbon__src" x="0" :y="b.y0" :width="layout.x0" :height="b.th" :style="{ fill: b.color }" />
      <rect class="xy-ribbon__dst" :x="layout.x1" :y="b.yr" :width="DST_W" :height="b.th" :style="{ fill: b.color }" />
      <path class="xy-ribbon__edge" :d="b.edge" :stroke="`url(#${uid}-${k}-e)`" />
    </g>
  </svg>
</template>

<style>
.xy-ribbons {
  display: block;
  overflow: visible;
}
</style>
