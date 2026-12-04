<script setup lang="ts">
/**
 * Spark — sparkline. The left end disappears (the past fades in), the right end is now.
 * - variant 'kpi' (KPI cell bottom): area + line, scaled to the shape (not from 0 unless `minZero`), dotted comparison,
 *   dashed running bucket, a dot at `cursor`. Mirrors the prototype's `new Spark(svg).update(d, mode)`.
 * - variant 'row' (list rows, e.g. Top 12): a thin line over a hairline base, scaled from 0 against `max` (shared by
 *   the rows so they compare), metric colour and a heavier line when `active`.
 * Decorative (aria-hidden): the numbers it draws are always written next to it.
 *
 * The cursor (the dot) is a prop of its own: moving it never replays the shape's animation. The shape animates (by
 * `mode`) only when the series itself changes — a new data object with the same values is not a change.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import './viz.css'
import { useSize, vizUid } from './internal/useCartesian'
import { area, line, lineWithTail, type Slot } from './core/monotone'
import { AREA_STOPS, TREND_SPARK_STOPS, areaSpan } from './core/gradients'
import { Morpher, type MorphFrame, type MorphState } from './core/morph'
import { resolveColor, type Metric, type MorphMode, type SparkData } from './types'

const props = withDefaults(
  defineProps<{
    data: SparkData
    mode?: MorphMode
    metric?: Metric
    variant?: 'kpi' | 'row'
    /** Inner horizontal padding (kpi), never less than the cursor dot's reach (DOT_REACH). */
    pad?: number
    /** Row variant: shared top of the scale. */
    max?: number | null
    /** Row variant: the selected row. */
    active?: boolean
    /** The bucket the dot sits on (the shared cursor, or the pinned bucket); left out, `data.cursor` is used. */
    cursor?: number | null
  }>(),
  { mode: 'none', variant: 'kpi', pad: 2, max: null, active: false, cursor: undefined }
)

/**
 * The cursor dot's radius, and how far it reaches from its centre: half its 1.5px stroke (viz.css .xy-dot) and a hair
 * for antialiasing. A KPI spark keeps that much room inside its box at both ends and at the bottom, so a dot on the first
 * or last bucket, or on a zero, is drawn whole where its cell clips (the account drawer's overview cells, 12-01).
 */
const DOT_R = 2.6
const DOT_REACH = 3.5

const uid = vizUid('sp')
const el = ref<SVGSVGElement | null>(null)
const isRow = computed(() => props.variant === 'row')
const size = useSize(el, isRow.value ? { w: 84, h: 20 } : { w: 100, h: 44 })
const W = computed(() => size.w.value || (isRow.value ? 84 : 100))
const H = computed(() => size.h.value || (isRow.value ? 20 : 44))
/* Rows that are not selected stay weak but keep a trace of the metric's hue (not a grey line). */
const color = computed(() => {
  const c = resolveColor(props.data.color, props.metric, '')
  if (isRow.value && !props.active) return c ? `color-mix(in oklab, ${c} 34%, var(--ink-4))` : 'var(--ink-4)'
  return c || 'var(--ink-3)'
})

// Compare a value snapshot so replacing the API object and editing a reactive array in
// place both work. Colour and cursor changes have no bearing on the path geometry.
const series = computed<SparkData>((old) => {
  const { values, compare, slots, minZero } = props.data
  const next = { values: [...values], compare: compare ? [...compare] : undefined, slots, minZero }
  return old && old.slots === slots && old.minZero === minZero &&
    sameValues(old.values, next.values) && sameValues(old.compare, next.compare) ? old : next
})

const geom = computed(() => {
  const d = series.value
  const w = W.value
  const h = H.value
  const n = Math.max(d.slots ?? d.values.length, isRow.value ? 1 : 2)
  if (isRow.value) {
    const top = props.max ?? Math.max(0, ...d.values.map((v) => v ?? 0))
    const X = (i: number) => (n > 1 ? (i * w) / (n - 1) : w / 2)
    const Y = (v: number) => h - 1.5 - (v / (top || 1)) * (h - 4)
    return { X, Y }
  }
  const pad = Math.max(props.pad, DOT_REACH)
  const bottom = h - DOT_REACH
  const vals = [...d.values, ...(d.compare ?? [])].filter((v): v is number => v != null && Number.isFinite(v))
  const hi = vals.length ? Math.max(...vals) : 1
  const lo = vals.length ? Math.min(...vals) : 0
  const span = hi - lo || hi || 1
  const min = d.minZero ? 0 : Math.max(0, lo - span * 0.18)
  const max = hi + span * 0.1
  const X = (i: number) => pad + (i * (w - pad * 2)) / (n - 1)
  const Y = (v: number) => bottom - ((v - min) / (max - min || 1)) * (bottom - 5)
  return { X, Y }
})

const target = computed<MorphState>(() => {
  const { X, Y } = geom.value
  const map = (a: ReadonlyArray<number | null> | null | undefined): Slot[] =>
    (a ?? []).map((v, i) => (v == null || !Number.isFinite(v) ? null : { x: X(i), y: Y(v) }))
  const s: MorphState = { v: map(series.value.values) }
  if (series.value.compare && !isRow.value) s.c = map(series.value.compare)
  return s
})

const frame = shallowRef<MorphFrame | null>(null)
const morph = new Morpher((f) => (frame.value = f))
const sameValues = (a: ReadonlyArray<number | null> | null | undefined, b: ReadonlyArray<number | null> | null | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]))
let lastSeries: SparkData | undefined
let entered = false
onMounted(() => {
  watch(
    target,
    (s) => {
      const hasSamples = series.value.values.some(v => v != null && Number.isFinite(v))
      const mode: MorphMode = lastSeries === series.value || (entered && props.mode === 'grow') ? 'none' : props.mode
      if (hasSamples) entered = true
      lastSeries = series.value
      morph.set(s, mode, H.value)
    },
    { immediate: true }
  )
})
const cursorAt = computed(() => (props.cursor !== undefined ? props.cursor : props.data.cursor))
onBeforeUnmount(() => morph.cancel())

const drawn = computed(() => {
  const f = frame.value
  if (!f) return null
  const v = f.state.v ?? []
  const lt = lineWithTail(v, !!props.data.partial && !isRow.value)
  return {
    solid: lt.solid,
    tail: lt.tail,
    area: isRow.value ? '' : area(v, H.value),
    ghost: f.state.c ? line(f.state.c) : '',
    span: sparkSpan(v.map((p) => p?.y))
  }
})
/* A spark's area reaches 60% of the way from the line's top to the box bottom below its lowest point. */
function sparkSpan(ys: Array<number | undefined>) {
  const first = areaSpan(ys, H.value, 0, 0)
  return first ? areaSpan(ys, H.value, H.value - first.y1, 0.6) : null
}
const dot = computed(() => cursorAt.value == null ? null : frame.value?.state.v?.[cursorAt.value])
const span = computed(() => drawn.value?.span ?? null)

const svgStyle = computed(() => ({ '--viz-c': color.value }))
</script>

<template>
  <svg
    ref="el"
    :class="['xy-spark', isRow ? 'xy-spark--row' : 'xy-spark--kpi', { 'is-active': active }]"
    aria-hidden="true"
    focusable="false"
    :viewBox="`0 0 ${W} ${H}`"
    preserveAspectRatio="none"
    :style="svgStyle"
  >
    <template v-if="!isRow">
      <defs>
        <linearGradient :id="`${uid}-area`" gradientUnits="userSpaceOnUse" x1="0" x2="0" :y1="span?.y1 ?? 0" :y2="span?.y2 ?? H">
          <stop
            v-for="s in AREA_STOPS"
            :key="s[0]"
            :offset="s[0]"
            :style="{ stopColor: 'var(--viz-c)', stopOpacity: `calc(var(--area-top-spark) * ${s[1]})` }"
          />
        </linearGradient>
        <linearGradient :id="`${uid}-trend`" gradientUnits="userSpaceOnUse" x1="0" :x2="W" y1="0" y2="0">
          <stop v-for="s in TREND_SPARK_STOPS" :key="s[0]" :offset="s[0]" stop-color="#fff" :stop-opacity="s[1]" />
        </linearGradient>
        <mask :id="`${uid}-mask`" maskUnits="userSpaceOnUse" :x="-W * 0.05" :y="-H * 0.2" :width="W * 1.1" :height="H * 1.4">
          <rect :x="-W * 0.05" :y="-H * 0.2" :width="W * 1.1" :height="H * 1.4" :fill="`url(#${uid}-trend)`" />
        </mask>
      </defs>
      <g v-if="drawn" class="xy-spark__g" :style="{ opacity: frame?.opacity ?? 1 }">
        <path class="xy-area" :d="drawn.area" :fill="`url(#${uid}-area)`" :mask="`url(#${uid}-mask)`" />
        <path class="xy-ghost" :d="drawn.ghost" :mask="`url(#${uid}-mask)`" />
        <path class="xy-line xy-line--spark" :d="drawn.solid" :style="{ stroke: color }" :mask="`url(#${uid}-mask)`" />
        <path class="xy-line xy-line--spark xy-line--tail" :d="drawn.tail" :style="{ stroke: color }" :mask="`url(#${uid}-mask)`" />
      </g>
      <circle v-if="dot" class="xy-dot" :cx="dot.x" :cy="dot.y" :r="DOT_R" :style="{ fill: color }" />
    </template>
    <template v-else>
      <line class="xy-spark__base" x1="0" :x2="W" :y1="H - 0.5" :y2="H - 0.5" />
      <path v-if="drawn" class="xy-spark__line" :d="drawn.solid" :style="{ stroke: color }" />
      <circle v-if="dot" class="xy-spark__dot" :cx="dot.x" :cy="dot.y" :r="active ? 2.6 : 2" :style="{ fill: color }" />
    </template>
  </svg>
</template>

<style>
.xy-spark {
  display: block;
  overflow: visible;
}
.xy-spark--kpi {
  width: 100%;
  height: 44px;
}
.xy-spark--row {
  width: 84px;
  height: 20px;
  /* The past fades away to the left; now is at the right end. */
  -webkit-mask-image: linear-gradient(90deg, transparent, rgb(0 0 0 / 0.55) 22%, #000 58%);
  mask-image: linear-gradient(90deg, transparent, rgb(0 0 0 / 0.55) 22%, #000 58%);
}
.xy-spark__base {
  stroke: var(--line);
  stroke-width: 1;
}
.xy-spark__line {
  fill: none;
  stroke-width: 1.1;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.xy-spark--row.is-active .xy-spark__line {
  stroke-width: 1.6;
}
</style>
