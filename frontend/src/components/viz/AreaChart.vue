<script setup lang="ts">
/**
 * AreaChart — the main chart. Mirrors the prototype's `new AreaChart(host, opts).update(d, mode)`:
 * `opts` are the props (height, pad, group, id, keys), `d` is `data`, `mode` is `mode`.
 *
 * - Monotone line, 2px; missing buckets break the line and are never bridged; with no samples only the grid shows.
 * - The area hugs the line: its gradient starts at the line's highest point and has faded out 30% of the plot height
 *   below the line's lowest point; 9 eased stops, no banding.
 * - Past → now: line, area and comparison fade in along time from half strength (a mask), the over-threshold run
 *   stays at full strength in its status colour.
 * - Yesterday (`compare`) is dotted; the running bucket (`partial`) is dashed.
 * - Cursor: hover / touch-drag / ←→. A rule fading out at the top, the point, a value chip on the right axis and a
 *   time chip on the x axis; the axis labels they cover hide meanwhile. Emits `read(i, how)` and `cursor(i | null)`.
 * - Charts with the same `group` share the cursor by time; outside a chart's range its rule hides (`out`).
 * - Changing metric or range morphs the curve (interpolated when the buckets line up, cross-faded otherwise);
 *   with reduced motion everything lands at once.
 */
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import './viz.css'
import ChartAxes from './internal/ChartAxes.vue'
import ChartCursor from './internal/ChartCursor.vue'
import { OUT, REST, useCartesian, vizUid } from './internal/useCartesian'
import { area, lastPoint, line, lineWithTail, type Slot } from './core/monotone'
import { isEmpty, locate, maxOf, niceMax } from './core/scale'
import { gridRows, xTickRows } from './core/axes'
import { AREA_STOPS, TREND_MAIN_STOPS, areaSpan } from './core/gradients'
import { coverX, coverY, xChipBox, yChipBox, X_CHIP_GAP } from './core/ticks'
import { Morpher, sameState, type MorphFrame, type MorphState } from './core/morph'
import { isOver, thresholdGeom } from './core/threshold'
import { formatCompactTokens } from '@/utils/compactNumber'
import {
  resolveColor,
  toneColor,
  type AreaChartData,
  type ChartMarker,
  type Metric,
  type MorphMode,
  type Pad,
  type ReadHow
} from './types'

const props = withDefaults(
  defineProps<{
    data: AreaChartData
    /** How the next `data` arrives: 'none' (polling), 'morph' (user changed range or metric), 'grow' (first entry). */
    mode?: MorphMode
    metric?: Metric
    height?: number
    pad?: Partial<Pad>
    /** Shared-cursor group name. */
    group?: string
    id?: string
    /** ← / → move the cursor (the chart joins the tab order). */
    keys?: boolean
    ariaLabel?: string
  }>(),
  { mode: 'morph', height: 280, keys: true }
)

const emit = defineEmits<{
  read: [i: number, how: ReadHow]
  cursor: [i: number | null]
  out: []
  marker: [m: ChartMarker]
}>()

const uid = vizUid('ac')
const host = ref<HTMLElement | null>(null)
const svg = ref<SVGSVGElement | null>(null)

const n = computed(() => Math.max(props.data.slots ?? props.data.values.length, 2))
const limit = computed(() => props.data.limit ?? props.data.values.length - 1)
const pin = computed(() => props.data.pin ?? limit.value)

/** No series has a sample: the grid alone, no cursor and no read-out (a single missing bucket still reads). */
const noSamples = computed(() =>
  isEmpty([props.data.values, props.data.compare, ...(props.data.overlays ?? []).map((o) => o.values)])
)

const cart = useCartesian({
  host,
  svg,
  height: () => props.height,
  pad: () => props.pad,
  defaultPad: { l: 20, r: 60, t: 18, b: 30 },
  n: () => n.value,
  limit: () => limit.value,
  pin: () => pin.value,
  times: () => props.data.times,
  bucketMs: () => props.data.bucketMs,
  group: () => props.group,
  id: props.id ?? uid,
  keys: () => props.keys,
  empty: () => noSamples.value,
  onRead: (i, how) => emit('read', i, how),
  onCursor: (i) => emit('cursor', i),
  onOut: () => emit('out')
})
const g = cart.g

const color = computed(() => resolveColor(props.data.color, props.metric, 'var(--ink-2)'))
const fmtY = computed(() => props.data.fmtY ?? formatCompactTokens)
const fmtChip = computed(() => props.data.fmtChip ?? fmtY.value)

const layout = computed(() => {
  const d = props.data
  const G = g.value
  const N = n.value
  const over = (d.overlays ?? []).map((o) => o.values)
  const all = [d.values, d.compare, ...over]
  const max = niceMax(maxOf(all) * 1.06, 4)
  const empty = isEmpty(all)
  const X = (i: number) => G.L + (i * (G.W - G.L - G.R)) / (N - 1)
  const Y = (v: number) => G.T + (1 - v / max) * (G.H - G.B - G.T)
  const map = (a: ReadonlyArray<number | null> | null | undefined): Slot[] =>
    (a ?? []).map((v, k) => (v == null || !Number.isFinite(v) ? null : { x: X(k), y: Y(v) }))
  const state: MorphState = { v: map(d.values) }
  if (d.compare) state.c = map(d.compare)
  ;(d.overlays ?? []).forEach((o, k) => (state[`o${k}`] = map(o.values)))
  const rows = gridRows(max, Y, fmtY.value, empty)
  const ticks = xTickRows(N, X, d.tickLabels ?? d.labels ?? [], d.maxTicks ?? 10, d.unit ?? 'hour')
  const th = d.threshold ?? null
  const thg = thresholdGeom(th, max, Y, G.H)
  const by = G.H - G.B + 0.5
  const markers = (d.markers ?? []).flatMap((m) => {
    const i = locate(d.times, d.bucketMs ?? 0, m.ts)
    if (i < 0 || !d.times || !d.bucketMs) return []
    const x = X(i) + ((m.ts - d.times[i]) / d.bucketMs) * (X(1) - X(0))
    return [{ m, x }]
  })
  return { max, empty, X, Y, state, rows, ticks, th, thg, by, markers }
})

/* ---------- drawing (morph) ---------- */
interface Paths {
  color: string
  solid: string
  tail: string
  area: string
  cmp: string
  over: string
  overlays: Array<{ d: string; color: string; dash: boolean }>
  end: { x: number; y: number } | null
  span: { y1: number; y2: number } | null
}
const frame = shallowRef<MorphFrame | null>(null)
const ghost = shallowRef<Paths | null>(null)
const morph = new Morpher(
  (f) => {
    frame.value = f
    if (f.ghostOpacity == null) ghost.value = null
  },
  () => {
    ghost.value = paths.value
  }
)

const paths = computed<Paths | null>(() => {
  const f = frame.value
  if (!f) return null
  const s = f.state
  const G = g.value
  const base = G.H - G.B
  const lt = lineWithTail(s.v ?? [], !!props.data.partial)
  return {
    color: color.value,
    solid: lt.solid,
    tail: lt.tail,
    area: area(s.v ?? [], base),
    cmp: s.c ? line(s.c) : '',
    over: layout.value.thg.on ? lt.solid + lt.tail : '',
    overlays: (props.data.overlays ?? []).map((o, k) => ({
      d: line(s[`o${k}`] ?? []),
      color: o.color ?? 'var(--ink-3)',
      dash: !!o.dash
    })),
    end: lastPoint(s.v ?? []),
    span: areaSpan((s.v ?? []).map((p) => p?.y), base, base - G.T, 0.3)
  }
})

let lastData: AreaChartData | null = null
let entered = false
onMounted(() => {
  watch(
    layout,
    (L) => {
      const mode: MorphMode = props.data === lastData || (entered && props.mode === 'grow') ? 'none' : props.mode
      if (!L.empty) entered = true
      lastData = props.data
      if (!sameState(morph.state, L.state)) morph.set(L.state, mode, g.value.H - g.value.B)
      if (cart.cursor.value === REST && !L.empty) emit('read', pin.value, 'pin')
    },
    { immediate: true }
  )
})
onBeforeUnmount(() => morph.cancel())

/* ---------- threshold ---------- */
const thTone = computed(() => layout.value.th?.tone ?? 'err')

/* ---------- cursor ---------- */
const cur = computed(() => {
  const c = cart.cursor.value
  const f = frame.value
  const L = layout.value
  const G = g.value
  if (!f || c === OUT) return null
  const i = c >= 0 ? c : pin.value
  if (i == null || i < 0 || i >= n.value || L.empty) return null
  const x = Math.round(L.X(i)) + 0.5
  const base = G.H - G.B
  const p = f.state.v?.[i] ?? null
  const v = props.data.values[i]
  const pc = isOver(v, L.th, L.thg.on) ? toneColor(thTone.value) : color.value
  let ychip = null
  if (p && v != null) {
    const text = fmtChip.value(v)
    ychip = { box: yChipBox(p.y, cart.measure(text, 'chip'), G.W - G.R), text, color: pc }
  }
  const lab = props.data.labels?.[i]
  let xchip = null
  if (lab != null) {
    const text = String(lab)
    xchip = { box: xChipBox(x, cart.measure(text, 'chip'), G.L, G.W - G.R, base), text }
  }
  return { i, x, p, pc, ghost: f.state.c?.[i] ?? null, ychip, xchip, pinned: c < 0 }
})
const coveredY = computed(() => {
  const c = cur.value
  const rows = layout.value.rows
  if (!c?.ychip || !c.p) return rows.map(() => false)
  return coverY(rows, c.p.y - 11.5, c.p.y + 11.5)
})
const labelledTicks = computed(() => layout.value.ticks.filter((t) => t.label != null))
const coveredX = computed(() => {
  const c = cur.value
  const ticks = labelledTicks.value
  if (!c?.xchip) return ticks.map(() => false)
  const b = c.xchip.box
  return coverX(
    ticks.map((t) => ({ x: t.x, w: cart.measure(t.label as string), start: t.start })),
    b.x - X_CHIP_GAP,
    b.x + b.w + X_CHIP_GAP
  )
})

/* ---------- markers ---------- */
const instance = getCurrentInstance()
const markersLive = computed(() => !!instance?.vnode.props?.onMarker)
function onMarkerKey(e: KeyboardEvent, m: ChartMarker) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    emit('marker', m)
  }
}

const label = computed(() => props.ariaLabel ?? props.data.ariaLabel ?? undefined)
const svgStyle = computed(() => ({ '--viz-c': color.value, '--plot-height': `${g.value.H}px` }))

defineExpose({
  /** Redraw at once (e.g. after a layout change the resize observer cannot see). */
  relayout: () => morph.redraw(layout.value.state),
  svg
})
</script>

<template>
  <div ref="host" class="xy-chart" :data-cursor="cart.cursor.value === OUT ? 'out' : undefined">
    <svg
      ref="svg"
      class="xy-chart__svg"
      role="img"
      :aria-label="label"
      :width="g.W"
      :height="g.H"
      :viewBox="`0 0 ${g.W} ${g.H}`"
      :style="svgStyle"
    >
      <defs>
        <linearGradient
          :id="`${uid}-area`"
          gradientUnits="userSpaceOnUse"
          x1="0"
          x2="0"
          :y1="paths?.span?.y1 ?? g.T"
          :y2="paths?.span?.y2 ?? g.H - g.B"
        >
          <stop
            v-for="s in AREA_STOPS"
            :key="s[0]"
            :offset="s[0]"
            :style="{ stopColor: 'var(--viz-c)', stopOpacity: `calc(var(--area-top) * ${s[1]})` }"
          />
        </linearGradient>
        <linearGradient :id="`${uid}-trend`" gradientUnits="userSpaceOnUse" :x1="g.L" :x2="g.W - g.R" y1="0" y2="0">
          <stop v-for="s in TREND_MAIN_STOPS" :key="s[0]" :offset="s[0]" stop-color="#fff" :stop-opacity="s[1]" />
        </linearGradient>
        <mask :id="`${uid}-mask`" maskUnits="userSpaceOnUse" :x="-g.W * 0.05" :y="-g.H * 0.2" :width="g.W * 1.1" :height="g.H * 1.4">
          <rect :x="-g.W * 0.05" :y="-g.H * 0.2" :width="g.W * 1.1" :height="g.H * 1.4" :fill="`url(#${uid}-trend)`" />
        </mask>
        <clipPath :id="`${uid}-over`">
          <rect x="0" :y="layout.thg.clipY" :width="g.W" :height="layout.thg.clipH" />
        </clipPath>
      </defs>

      <ChartAxes
        :uid="uid"
        :g="g"
        :rows="layout.rows"
        :ticks="layout.ticks"
        y-side="right"
        :covered-x="coveredX"
        :covered-y="coveredY"
      />

      <g v-if="ghost && frame && frame.ghostOpacity != null" class="xy-data xy-data--ghost" :style="{ opacity: frame.ghostOpacity }" aria-hidden="true">
        <path class="xy-area" :d="ghost.area" :fill="`url(#${uid}-area)`" :mask="`url(#${uid}-mask)`" />
        <path class="xy-ghost" :d="ghost.cmp" :mask="`url(#${uid}-mask)`" />
        <path class="xy-line" :d="ghost.solid" :style="{ stroke: ghost.color }" :mask="`url(#${uid}-mask)`" />
        <path class="xy-line xy-line--tail" :d="ghost.tail" :style="{ stroke: ghost.color }" :mask="`url(#${uid}-mask)`" />
      </g>

      <g v-if="paths" class="xy-data" :style="{ opacity: frame?.opacity ?? 1 }">
        <path class="xy-area" :d="paths.area" :fill="`url(#${uid}-area)`" :mask="`url(#${uid}-mask)`" />
        <path class="xy-ghost xy-ghost--compare" :d="paths.cmp" :mask="`url(#${uid}-mask)`" />
        <path
          v-for="(o, k) in paths.overlays"
          :key="k"
          class="xy-line xy-line--overlay"
          :d="o.d"
          :stroke-dasharray="o.dash ? '3 3' : undefined"
          :style="{ stroke: o.color }"
          :mask="`url(#${uid}-mask)`"
        />
        <path class="xy-line" :d="paths.solid" :style="{ stroke: paths.color }" :mask="`url(#${uid}-mask)`" />
        <path
          v-if="paths.over"
          class="xy-line xy-line--over"
          :d="paths.over"
          :clip-path="`url(#${uid}-over)`"
          :style="{ stroke: toneColor(thTone) }"
        />
        <path class="xy-line xy-line--tail" :d="paths.tail" :style="{ stroke: paths.color }" :mask="`url(#${uid}-mask)`" />
        <circle v-if="paths.end" class="xy-enddot" :cx="paths.end.x" :cy="paths.end.y" r="3.5" :style="{ fill: paths.color }" />
      </g>

      <g v-if="layout.thg.on && layout.th" class="xy-limit" :data-tone="thTone">
        <line class="xy-limit__rule" :x1="g.L" :x2="g.W - g.R" :y1="Math.round(layout.thg.y) + 0.5" :y2="Math.round(layout.thg.y) + 0.5" />
        <text v-if="layout.th.label" class="xy-limit__tag" :x="g.L + 2" :y="Math.round(layout.thg.y) - 4.5">{{ layout.th.label }}</text>
      </g>

      <g class="xy-marks">
        <g
          v-for="(mk, k) in layout.markers"
          :key="`${mk.m.ts}-${k}`"
          :class="['xy-mark', `xy-mark--${mk.m.tone ?? 'err'}`]"
          :role="markersLive ? 'button' : undefined"
          :tabindex="markersLive ? 0 : undefined"
          :aria-label="mk.m.label"
          @click.stop="markersLive && emit('marker', mk.m)"
          @keydown="markersLive && onMarkerKey($event, mk.m)"
        >
          <line class="xy-mark__rule" :x1="mk.x" :x2="mk.x" :y1="g.T" :y2="layout.by" />
          <rect class="xy-mark__box" :x="mk.x - 3.5" :y="layout.by - 3.5" width="7" height="7" />
          <rect class="xy-mark__hit" :x="mk.x - 11" :y="layout.by - 14" width="22" height="22" fill="transparent" />
        </g>
      </g>

      <ChartCursor
        v-if="cur"
        :uid="uid"
        :g="g"
        :x="cur.x"
        :pinned="cur.pinned"
        :dot="cur.p"
        :dot-color="cur.pc"
        :ghost="cur.ghost"
        :ychip="cur.ychip"
        :xchip="cur.xchip"
      />
    </svg>
  </div>
</template>

<style>
/* Round 19: the plot has an explicit height. Its width observer and text probe live on
   the host outside this boundary, as do the reading row and any table below it. */
:is(.dash-trend__chart, .ux-trend__chart, .ops-chart > .xy-chart) > .xy-chart__svg {
  content-visibility: auto;
  contain-intrinsic-size: auto var(--plot-height);
}
</style>
