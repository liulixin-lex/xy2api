<script setup lang="ts">
/**
 * ArcDial — the health-score dial. A 270° arc opening at the bottom, read like an instrument:
 * - the value arc is a gradient along the arc, faint at the start and most solid at the reading;
 * - scale ticks every 2 (minor) and every 10 (major); the threshold ticks (60 warn, 90 ok by default) in status colours;
 * - a needle at the reading (rotated with transform only);
 * - the reading itself goes in the default slot, centred in the dial.
 * Mirrors the prototype's `new Arc(host, { size }).update({ value, max, tone }, mode)` plus its geometry layer.
 *
 * A new reading moves nothing frame by frame on the main thread (no per-frame custom property, no repaint of the
 * gradient): the arc is two static faces, each a gradient drawn once for one value, that cross-fade, and the face of the
 * larger value also turns about the centre (transform) under a fixed mask of the scale, so its solid end travels with
 * the needle (core/dial.ts); the needle turns with transform. Opacity and transform only, played by the compositor
 * (Web Animations).
 * With reduced motion, `mode: 'none'` or no Web Animations the arc and needle land at once.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import './viz.css'
import { animOK, cssMs, easeOut } from './core/motion'
import { dialKeyframes } from './core/dial'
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
const deg = (v: number) => `${(270 * v).toFixed(2)}deg`

/* The two faces: `to` is the reading (the only one seen at rest), `from` the reading being left (seen while it fades). */
const fromV = ref(target.value)
const toV = ref(target.value)
const needle = ref<SVGGElement | null>(null)
const faceFrom = ref<HTMLElement | null>(null)
const faceTo = ref<HTMLElement | null>(null)
let anims: Animation[] = []
let move: { from: number; to: number; t0: number; dur: number } | null = null

/** Where the dial reads now (part-way through a move, the eased point between its ends). */
function current(): number {
  if (!move) return toV.value
  const t = Math.min(1, Math.max(0, (performance.now() - move.t0) / move.dur))
  return move.from + (move.to - move.from) * easeOut(t)
}
function stopMove() {
  anims.forEach((a) => a.cancel())
  anims = []
  move = null
}

watch(target, async (to) => {
  const from = current()
  stopMove()
  fromV.value = from
  toV.value = to
  const dur = cssMs('--motion-slow', 420)
  if (props.mode === 'none' || !animOK() || !(dur > 0) || from === to) return
  await nextTick() // the faces carry their new values
  const n = needle.value
  const a = faceFrom.value
  const b = faceTo.value
  if (!a || !b || typeof b.animate !== 'function' || toV.value !== to) return
  const timing = { duration: dur, easing: 'cubic-bezier(.16, 1, .3, 1)' }
  const keys = dialKeyframes(from, to)
  anims = [
    b.animate(keys.to, timing),
    a.animate(keys.from, timing),
    ...(n ? [n.animate([{ transform: `rotate(${deg(from)})` }, { transform: `rotate(${deg(to)})` }], timing)] : [])
  ]
  move = { from, to, t0: performance.now(), dur }
  const mine = anims
  void Promise.all(mine.map((x) => x.finished)).then(
    () => {
      if (anims === mine) {
        anims = []
        move = null
      }
    },
    () => {}
  )
})
onBeforeUnmount(stopMove)

const toneVar = computed(() => (props.tone ? `var(--${props.tone})` : 'var(--ink-1)'))
const R = computed(() => geo.value.r + props.stroke / 2)
const fillStyle = computed(() => ({
  left: `${geo.value.c - R.value}px`,
  top: `${geo.value.c - R.value}px`,
  width: `${2 * R.value}px`,
  height: `${2 * R.value}px`,
  '--w': `${props.stroke}px`,
  '--tone': toneVar.value,
  opacity: props.value == null ? 0 : 1
}))
const needleStyle = computed(() => ({
  transform: `rotate(${deg(toV.value)})`,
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
      <g v-if="ticks" ref="needle" class="xy-dial__needle" :style="needleStyle">
        <path :d="geo.needle" />
      </g>
    </svg>
    <i class="xy-arc__fill" aria-hidden="true" :style="fillStyle">
      <i class="xy-arc__sweep">
        <i ref="faceFrom" class="xy-arc__face" data-face="from" :style="{ '--v': String(fromV), opacity: 0 }" />
        <i ref="faceTo" class="xy-arc__face" data-face="to" :style="{ '--v': String(toV) }" />
      </i>
    </i>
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
/* The value arc, cut to a ring. Each face is a conic gradient from the start of the scale (225°) to its reading, drawn
   once; the sweep holds them to the scale's 270° (a face turned back towards the start would show in the opening). */
.xy-arc__fill {
  position: absolute;
  pointer-events: none;
}
.xy-arc__sweep {
  position: absolute;
  inset: 0;
  -webkit-mask: conic-gradient(from 225deg, #000 0deg, #000 270deg, transparent 270deg);
  mask: conic-gradient(from 225deg, #000 0deg, #000 270deg, transparent 270deg);
}
.xy-arc__face {
  position: absolute;
  inset: 0;
  transform-origin: 50% 50%;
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
