<template>
  <svg class="home-ribbons" :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" aria-hidden="true" focusable="false">
    <defs>
      <!-- Along the flow: born from the air at the left, gathering density towards the landing (eased stops, no edge) -->
      <linearGradient :id="`${uid}-flow`" gradientUnits="userSpaceOnUse" x1="0" y1="0" :x2="LAND" y2="0">
        <stop v-for="s in FLOW_STOPS" :key="s[0]" :offset="s[0]" stop-color="currentColor" :stop-opacity="s[1]" />
      </linearGradient>
      <linearGradient :id="`${uid}-edge`" gradientUnits="userSpaceOnUse" x1="0" y1="0" :x2="LAND" y2="0">
        <stop offset="0" stop-color="currentColor" stop-opacity="0" />
        <stop offset=".35" stop-color="currentColor" stop-opacity=".18" />
        <stop offset=".75" stop-color="currentColor" stop-opacity=".55" />
        <stop offset="1" stop-color="currentColor" stop-opacity=".8" />
      </linearGradient>
      <linearGradient :id="`${uid}-out`" gradientUnits="userSpaceOnUse" :x1="LAND" y1="0" :x2="W" y2="0">
        <stop offset="0" stop-color="currentColor" stop-opacity=".9" />
        <stop offset=".55" stop-color="currentColor" stop-opacity=".35" />
        <stop offset="1" stop-color="currentColor" stop-opacity="0" />
      </linearGradient>
    </defs>
    <g v-for="(r, i) in ribbons" :key="i" class="home-ribbons__band" :style="{ '--i': i, '--k': r.k }">
      <path class="home-ribbons__fill" :d="r.body" :fill="`url(#${uid}-flow)`" />
      <path class="home-ribbons__edge" :d="r.edge" :stroke="`url(#${uid}-edge)`" fill="none" vector-effect="non-scaling-stroke" />
    </g>
    <path class="home-ribbons__land" :d="land" vector-effect="non-scaling-stroke" />
    <path class="home-ribbons__out" :d="out" :stroke="`url(#${uid}-out)`" fill="none" vector-effect="non-scaling-stroke" />
  </svg>
</template>

<script setup lang="ts">
/*
 * The home page's one artistic element (the curve layer's flow ribbons, without numbers and without being a chart):
 * six bands born from the air on the left, spread over the height, flowing with horizontal tangents into one narrow
 * landing on the right and leaving it as a single fading line — many sources, one way out. Monochrome ink tinted by
 * the sky, so it takes the theme's light; the density is a 7-stop eased ramp along the flow (研究5 K5), the top edge a
 * hairline that fades in. Decorative: hidden from assistive technology. Entrance is opacity and transform only.
 */
import { useId } from 'vue'
import { ribbonGeometry } from './homeRibbons'

const W = 1000
const H = 640
const LAND = 820
const FLOW_STOPS: Array<[number, number]> = [
  [0, 0],
  [0.12, 0.16],
  [0.3, 0.38],
  [0.48, 0.52],
  [0.64, 0.6],
  [0.82, 0.78],
  [1, 1]
]

const uid = `hr-${useId()}`
const { ribbons, land, out } = ribbonGeometry({ width: W, height: H, landX: LAND })
</script>
