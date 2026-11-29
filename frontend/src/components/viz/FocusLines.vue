<script setup lang="ts">
/**
 * FocusLines — one focus line over a field of quiet lines (Top 12 users). Mirrors the prototype's
 * `new FocusLines(host, opts).update(d, mode)` and `setFocus(focus, preview)`.
 *
 * - Every series is a thin background line (--m-spaghetti); the focus series is the metric-coloured 2px line with its
 *   own area, and its name (plus `endText`) is written at the line's end — no legend.
 * - `preview` (e.g. hovering a list row) draws that series a step stronger without moving the focus.
 * - Changing only `focus` / `preview` never moves a point; the line count stays fixed, so the field morphs as one.
 * - Cursor and shared group as in AreaChart (time chip only; the value goes to the page's read-out row).
 */
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import './viz.css'
import ChartAxes from './internal/ChartAxes.vue'
import ChartCursor from './internal/ChartCursor.vue'
import { OUT, REST, useCartesian, vizUid } from './internal/useCartesian'
import { area, lastPoint, line, lineWithTail, type Slot } from './core/monotone'
import { clamp, isEmpty, maxOf, niceMax } from './core/scale'
import { gridRows, xTickRows } from './core/axes'
import { AREA_STOPS, TREND_MAIN_STOPS, areaSpan } from './core/gradients'
import { coverX, xChipBox, X_CHIP_GAP } from './core/ticks'
import { Morpher, type MorphFrame, type MorphState } from './core/morph'
import { formatCompactTokens } from '@/utils/compactNumber'
import { resolveColor, type FocusLinesData, type Metric, type MorphMode, type Pad, type ReadHow } from './types'

type Id = string | number

const props = withDefaults(
  defineProps<{
    data: FocusLinesData
    mode?: MorphMode
    metric?: Metric
    /** Overrides data.focus without a redraw of the field. */
    focus?: Id | null
    /** Overrides data.preview (hover preview). */
    preview?: Id | null
    height?: number
    pad?: Partial<Pad>
    group?: string
    id?: string
    keys?: boolean
    ariaLabel?: string
  }>(),
  { mode: 'morph', height: 300, keys: true, focus: undefined, preview: undefined }
)

const emit = defineEmits<{
  read: [i: number, how: ReadHow]
  cursor: [i: number | null]
  out: []
  /** The end label (the focus series' name) was activated. */
  label: [id: Id]
}>()

const uid = vizUid('fl')
const host = ref<HTMLElement | null>(null)
const svg = ref<SVGSVGElement | null>(null)

const firstLen = computed(() => props.data.series[0]?.values.length ?? 2)
const n = computed(() => Math.max(props.data.slots ?? firstLen.value, 2))
const limit = computed(() => props.data.limit ?? firstLen.value - 1)
const pin = computed(() => props.data.pin ?? limit.value)
const focusId = computed<Id | null>(() => (props.focus !== undefined ? props.focus : props.data.focus))
const previewId = computed<Id | null>(() => {
  const p = props.preview !== undefined ? props.preview : (props.data.preview ?? null)
  return p != null && p !== focusId.value ? p : null
})

/** No series has a sample: the grid alone, no cursor and no read-out (a single missing bucket still reads). */
const noSamples = computed(() => isEmpty(props.data.series.map((s) => s.values)))

const cart = useCartesian({
  host,
  svg,
  height: () => props.height,
  pad: () => props.pad,
  defaultPad: { l: 20, r: 132, t: 20, b: 30 },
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

/* Coordinates depend on the series only, never on focus or preview. */
const layout = computed(() => {
  const d = props.data
  const G = g.value
  const N = n.value
  const vals = d.series.map((s) => s.values)
  const max = niceMax(maxOf(vals) * 1.06, 4)
  const empty = isEmpty(vals)
  const X = (i: number) => G.L + (i * (G.W - G.L - G.R)) / (N - 1)
  const Y = (v: number) => G.T + (1 - v / max) * (G.H - G.B - G.T)
  const state: MorphState = {}
  d.series.forEach((s, k) => {
    state[`s${k}`] = s.values.map((v, j): Slot => (v == null || !Number.isFinite(v) ? null : { x: X(j), y: Y(v) }))
  })
  return {
    X,
    empty,
    state,
    rows: gridRows(max, Y, fmtY.value, empty),
    ticks: xTickRows(N, X, d.tickLabels ?? d.labels ?? [], d.maxTicks ?? 10, d.unit ?? 'hour')
  }
})

const frame = shallowRef<MorphFrame | null>(null)
const ghost = shallowRef<{ spag: string[] } | null>(null)
const morph = new Morpher(
  (f) => {
    frame.value = f
    if (f.ghostOpacity == null) ghost.value = null
  },
  () => {
    ghost.value = drawn.value ? { spag: drawn.value.spag.map((s) => s.d) } : null
  }
)

const focusIndex = computed(() => props.data.series.findIndex((s) => s.id === focusId.value))
const drawn = computed(() => {
  const f = frame.value
  if (!f) return null
  const G = g.value
  const base = G.H - G.B
  const s = f.state
  const fk = focusIndex.value
  const fp: Slot[] = fk >= 0 ? (s[`s${fk}`] ?? []) : []
  const lt = lineWithTail(fp, !!props.data.partial)
  const pk = previewId.value != null ? props.data.series.findIndex((x) => x.id === previewId.value) : -1
  return {
    spag: props.data.series.map((se, k) => ({
      key: se.id,
      d: line(s[`s${k}`] ?? []),
      focus: k === fk,
      preview: k === pk
    })),
    area: area(fp, base),
    solid: lt.solid,
    tail: lt.tail,
    prev: pk >= 0 ? line(s[`s${pk}`] ?? []) : '',
    end: lastPoint(fp),
    span: areaSpan(fp.map((p) => p?.y), base, base - G.T, 0.3)
  }
})

let lastData: FocusLinesData | null = null
onMounted(() => {
  watch(
    layout,
    (L) => {
      const mode: MorphMode = props.data !== lastData ? props.mode : 'none'
      lastData = props.data
      morph.set(L.state, mode, g.value.H - g.value.B)
      if (cart.cursor.value === REST && !L.empty) emit('read', pin.value, 'pin')
    },
    { immediate: true }
  )
})
onBeforeUnmount(() => morph.cancel())

/* ---------- end label ---------- */
const focusSeries = computed(() => (focusIndex.value >= 0 ? props.data.series[focusIndex.value] : null))
const endLabel = computed(() => {
  const d = drawn.value
  const se = focusSeries.value
  if (!d?.end || !se) return null
  const G = g.value
  const ly = clamp(d.end.y, G.T + 10, G.H - G.B - 20)
  const et = props.data.endText
  const sub = typeof et === 'function' ? et(se) : (et ?? '')
  return { x: d.end.x, y: d.end.y, ly, name: se.name, sub }
})
const instance = getCurrentInstance()
const labelLive = computed(() => !!instance?.vnode.props?.onLabel)
function activateLabel() {
  if (labelLive.value && focusId.value != null) emit('label', focusId.value)
}
function onLabelKey(e: KeyboardEvent) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    activateLabel()
  }
}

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
  const fk = focusIndex.value
  const p = fk >= 0 ? (f.state[`s${fk}`]?.[i] ?? null) : null
  const lab = props.data.labels?.[i]
  const xchip = lab != null ? { text: String(lab), box: xChipBox(x, cart.measure(String(lab), 'chip'), G.L, G.W - G.R, G.H - G.B) } : null
  return { x, p, xchip, pinned: c < 0 }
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
const noCover = computed(() => layout.value.rows.map(() => false))

const label = computed(() => props.ariaLabel ?? props.data.ariaLabel ?? undefined)
const svgStyle = computed(() => ({ '--viz-c': color.value }))

defineExpose({
  relayout: () => morph.redraw(layout.value.state),
  svg
})
</script>

<template>
  <div ref="host" class="xy-chart xy-chart--focus" :data-cursor="cart.cursor.value === OUT ? 'out' : undefined">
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
          :y1="drawn?.span?.y1 ?? g.T"
          :y2="drawn?.span?.y2 ?? g.H - g.B"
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
      </defs>

      <ChartAxes :uid="uid" :g="g" :rows="layout.rows" :ticks="layout.ticks" y-side="left" :covered-x="coveredX" :covered-y="noCover" />

      <g v-if="ghost && frame && frame.ghostOpacity != null" class="xy-data xy-data--ghost" :style="{ opacity: frame.ghostOpacity }" aria-hidden="true">
        <path v-for="(d, k) in ghost.spag" :key="k" class="xy-spagline" :d="d" :mask="`url(#${uid}-mask)`" />
      </g>

      <g v-if="drawn" class="xy-data" :style="{ opacity: frame?.opacity ?? 1 }">
        <g class="xy-spag">
          <path
            v-for="s in drawn.spag"
            :key="s.key"
            class="xy-spagline"
            :class="{ 'is-focus': s.focus, 'is-preview': s.preview }"
            :d="s.d"
            :mask="`url(#${uid}-mask)`"
          />
        </g>
        <path class="xy-area" :d="drawn.area" :fill="`url(#${uid}-area)`" :mask="`url(#${uid}-mask)`" />
        <path class="xy-line xy-line--preview" :d="drawn.prev" :style="{ stroke: color }" :mask="`url(#${uid}-mask)`" />
        <path class="xy-line" :d="drawn.solid" :style="{ stroke: color }" :mask="`url(#${uid}-mask)`" />
        <path class="xy-line xy-line--tail" :d="drawn.tail" :style="{ stroke: color }" :mask="`url(#${uid}-mask)`" />
      </g>

      <g
        v-if="endLabel"
        class="xy-endlabel"
        :role="labelLive ? 'button' : undefined"
        :tabindex="labelLive ? 0 : undefined"
        @click="activateLabel"
        @keydown="onLabelKey"
      >
        <circle class="xy-enddot" :cx="endLabel.x" :cy="endLabel.y" r="3.5" :style="{ fill: color }" />
        <text class="xy-endlabel__name" :x="endLabel.x + 10" :y="endLabel.ly - 1">{{ endLabel.name }}</text>
        <text v-if="endLabel.sub" class="xy-axis-label xy-endlabel__val" :x="endLabel.x + 10" :y="endLabel.ly + 14">{{ endLabel.sub }}</text>
      </g>

      <ChartCursor
        v-if="cur"
        :uid="uid"
        :g="g"
        :x="cur.x"
        :pinned="cur.pinned"
        :dot="cur.p"
        :dot-color="color"
        :xchip="cur.xchip"
      />
    </svg>
  </div>
</template>
