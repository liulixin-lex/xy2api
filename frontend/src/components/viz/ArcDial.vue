<script setup lang="ts">
/**
 * ArcDial — the health-score dial. A 270° arc opening at the bottom, read like an instrument:
 * - the value arc is a gradient along the arc, faint at the start and most solid at the reading;
 * - scale ticks every 2 (minor) and every 10 (major); the threshold ticks (60 warn, 90 ok by default) in status colours;
 * - a needle at the reading (rotated with transform only);
 * - the reading itself goes in the default slot, centred in the dial.
 * Mirrors the prototype's `new Arc(host, { size }).update({ value, max, tone }, mode)` plus its geometry layer.
 * With reduced motion the arc and needle land at once.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import './viz.css'
import { cssMs, tween } from './core/motion'
import { clamp } from './core/scale'
import type { MorphMode, Tone } from './types'

const props = withDefaults(
  defineProps<{
    value: number | null
    max?: number
    tone?: Tone | null
    /** Outer size in px (the dial is size × 0.88 tall). */
    size?: number
    /** Arc stroke width. */
    stroke?: number
    /** Scale ticks and needle. */
    ticks?: boolean
    /** Threshold ticks as [value, tone]. */
    thresholds?: ReadonlyArray<readonly [number, Tone]>
    mode?: MorphMode
    ariaLabel?: string
  }>(),
  { max: 100, tone: null, size: 116, stroke: 6, ticks: true, mode: 'morph', thresholds: () => [[60, 'warn'], [90, 'ok']] }
)

const A0 = Math.PI * 0.75
const SPAN = Math.PI * 1.5
const f2 = (v: number) => v.toFixed(2)

const geo = computed(() => {
  const s = props.size
  const r = s / 2 - 8
  const c = s / 2
  const at = (rad: number, a: number) => [c + rad * Math.cos(a), c + rad * Math.sin(a)] as const
  const arc = (rad: number, a: number, b: number) => {
    const s0 = A0 + SPAN * a
    const s1 = A0 + SPAN * Math.max(a + 0.0001, b)
    const p0 = at(rad, s0)
    const p1 = at(rad, s1)
    return `M${f2(p0[0])},${f2(p0[1])}A${rad},${rad} 0 ${s1 - s0 > Math.PI ? 1 : 0} 1 ${f2(p1[0])},${f2(p1[1])}`
  }
  const seg = (a: number, ri: number, ro: number) => {
    const p = at(ri, a)
    const q = at(ro, a)
    return `M${f2(p[0])} ${f2(p[1])}L${f2(q[0])} ${f2(q[1])}`
  }
  let minor = ''
  let major = ''
  for (let v = 0; v <= 100; v += 2) {
    const a = A0 + (SPAN * v) / 100
    const isMajor = v % 10 === 0
    const d = seg(a, r - 7 - (isMajor ? 5.5 : 2.5), r - 7)
    if (isMajor) major += d
    else minor += d
  }
  const thr = props.thresholds.map(([v, tone]) => ({ tone, d: seg(A0 + (SPAN * v) / 100, r - 15, r + 7) }))
  return {
    s,
    h: s * 0.88,
    r,
    c,
    track: arc(r, 0, 1),
    rim: arc(r + 7.5, 0, 1),
    minor,
    major,
    thr,
    needle: seg(A0, r - 13, r + 7.5)
  }
})

const target = computed(() => (props.value == null ? 0 : clamp(props.value / (props.max || 100), 0, 1)))
const shown = ref(target.value)
let stop: (() => void) | null = null
watch(target, (to) => {
  stop?.()
  const from = shown.value
  if (props.mode === 'none') {
    shown.value = to
    return
  }
  stop = tween(cssMs('--motion-slow', 420), (t) => (shown.value = from + (to - from) * t))
})
onBeforeUnmount(() => stop?.())

const toneVar = computed(() => (props.tone ? `var(--${props.tone})` : 'var(--ink-1)'))
const R = computed(() => geo.value.r + props.stroke / 2)
const fillStyle = computed(() => ({
  left: `${geo.value.c - R.value}px`,
  top: `${geo.value.c - R.value}px`,
  width: `${2 * R.value}px`,
  height: `${2 * R.value}px`,
  '--v': String(shown.value),
  '--w': `${props.stroke}px`,
  '--tone': toneVar.value,
  opacity: props.value == null ? 0 : 1
}))
const needleStyle = computed(() => ({
  transform: `rotate(${(270 * shown.value).toFixed(2)}deg)`,
  transformOrigin: `${geo.value.c}px ${geo.value.c}px`,
  opacity: props.value == null ? 0 : 1
}))
</script>

<template>
  <div class="xy-arc" role="img" :aria-label="ariaLabel" :style="{ width: `${geo.s}px`, height: `${geo.h}px` }">
    <svg :width="geo.s" :height="geo.h" :viewBox="`0 0 ${geo.s} ${geo.h}`" aria-hidden="true" focusable="false">
      <g v-if="ticks" class="xy-dial">
        <path class="xy-dial__minor" :d="geo.minor" />
        <path class="xy-dial__major" :d="geo.major" />
        <path v-for="t in geo.thr" :key="t.d" class="xy-dial__thr" :data-tone="t.tone" :d="t.d" />
        <path class="xy-dial__rim" :d="geo.rim" />
      </g>
      <path class="xy-arc__track" :d="geo.track" :style="{ strokeWidth: stroke }" />
      <g v-if="ticks" class="xy-dial__needle" :style="needleStyle">
        <path :d="geo.needle" />
      </g>
    </svg>
    <i class="xy-arc__fill" aria-hidden="true" :style="fillStyle" />
    <div class="xy-arc__read" :style="{ height: `${geo.s}px` }"><slot /></div>
  </div>
</template>

<style>
.xy-arc {
  position: relative;
  display: inline-block;
  flex: none;
}
.xy-arc svg {
  display: block;
  overflow: visible;
}
.xy-arc__track {
  fill: none;
  stroke: color-mix(in oklab, var(--ink-1) 7%, transparent);
  stroke-linecap: butt;
}
.xy-dial path {
  fill: none;
}
.xy-dial__minor {
  stroke: var(--viz-tick-minor);
  stroke-width: 1;
}
.xy-dial__major {
  stroke: var(--viz-tick);
  stroke-width: 1.25;
}
.xy-dial__rim {
  stroke: var(--line);
  stroke-width: 1;
}
.xy-dial__thr {
  stroke-width: 1.5;
  stroke-linecap: butt;
}
.xy-dial__thr[data-tone='ok'] {
  stroke: color-mix(in oklab, var(--ok) 80%, transparent);
}
.xy-dial__thr[data-tone='warn'] {
  stroke: color-mix(in oklab, var(--warn) 80%, transparent);
}
.xy-dial__thr[data-tone='err'] {
  stroke: color-mix(in oklab, var(--err) 80%, transparent);
}
.xy-dial__needle path {
  fill: none;
  stroke: var(--ink-1);
  stroke-width: 1.5;
  stroke-linecap: butt;
}
/* The value arc: a conic gradient from the start of the scale (225°) to the reading, cut to a ring. */
.xy-arc__fill {
  position: absolute;
  pointer-events: none;
  --end: calc(var(--v) * 270deg);
  background: conic-gradient(
    from 225deg,
    color-mix(in oklab, var(--tone) 12%, transparent) 0deg,
    color-mix(in oklab, var(--tone) 46%, transparent) calc(var(--end) * 0.5),
    color-mix(in oklab, var(--tone) 82%, transparent) calc(var(--end) * 0.85),
    var(--tone) calc(var(--end) - 0.3deg),
    transparent calc(var(--end) + 0.3deg)
  );
  -webkit-mask: radial-gradient(
    closest-side,
    transparent calc(100% - var(--w) - 0.4px),
    #000 calc(100% - var(--w) + 0.4px),
    #000 calc(100% - 0.6px),
    transparent 100%
  );
  mask: radial-gradient(
    closest-side,
    transparent calc(100% - var(--w) - 0.4px),
    #000 calc(100% - var(--w) + 0.4px),
    #000 calc(100% - 0.6px),
    transparent 100%
  );
}
/* Centred on the dial's centre (the box is cut off below the opening). */
.xy-arc__read {
  position: absolute;
  inset: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
</style>
