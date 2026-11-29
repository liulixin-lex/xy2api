<script setup lang="ts">
/**
 * Histogram — fixed latency buckets with percentile marks. Mirrors the prototype's
 * `new Histogram(host, { height }).update(d)`.
 * - Bars fade from a solid top to 44% at the base, each capped with a 2px solid line.
 * - `focus` selects one bar: the others recede to the metric colour at --single-dim, the selected count becomes a
 *   read-out pill; without a focus every bar carries its count.
 * - Percentile rules fall from their labels towards the base and fade as they go; labels stack in rows, never overlap.
 * - Reading: hover / touch-drag / ←→ report the bucket under the pointer (`read`, `cursor`); the page decides what
 *   to select. No threshold line for total duration.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import './viz.css'
import { useWidth, vizUid } from './internal/useCartesian'
import { BAR_STOPS, BASE_STOPS, GRID_STOPS, PMARK_STOPS } from './core/gradients'
import { placeMarks } from './core/histogram'
import { bindPointer } from './core/pointer'
import { clamp } from './core/scale'
import { useTextProbe } from './internal/probe'
import { formatDuration } from './core/format'
import { formatCompactRequests } from '@/utils/compactNumber'
import { resolveColor, type HistogramData, type Metric, type ReadHow } from './types'

const props = withDefaults(
  defineProps<{
    data: HistogramData
    metric?: Metric
    height?: number
    keys?: boolean
    ariaLabel?: string
    /** Mark label, default "P50 1.70s". */
    fmtMark?: (key: string, ms: number) => string
  }>(),
  { height: 200, keys: true }
)

const emit = defineEmits<{
  read: [i: number, how: ReadHow]
  cursor: [i: number | null]
}>()

const uid = vizUid('hg')
const host = ref<HTMLElement | null>(null)
const svg = ref<SVGSVGElement | null>(null)
const width = useWidth(host, 400)
const { measure } = useTextProbe(host)
const color = computed(() => resolveColor(props.data.color, props.metric, 'var(--ink-3)'))
const fmtCount = computed(() => props.data.fmtCount ?? formatCompactRequests)
const markText = (key: string, ms: number) => (props.fmtMark ? props.fmtMark(key, ms) : `${key} ${formatDuration(ms)}`)

const L = 16
const R = 16
const B = 30
/** A second row of bucket labels, and the room kept between two labels on one row. */
const LABEL_ROW = 14
const LABEL_GAP = 6
/** A percentile label's row: 12px digits (round 10) and their background. */
const ROW = 15

const layout = computed(() => {
  const d = props.data
  const W = width.value || 400
  const H = props.height
  const nm = (d.marks ?? []).length
  const single = d.focus != null && d.focus >= 0
  /* The focused count is a pill 24px above its bar; when that bar is the tallest the pill must still clear the last
     label row (3 + rows·ROW), so a focus reserves 7px more than the plain count text needs. */
  const T = 24 + Math.min(nm, 4) * ROW + (single ? 7 : 0)
  const n = Math.max(1, d.buckets.length)
  const bw = (W - L - R) / n
  const max = Math.max(1, ...d.buckets.map((b) => b.count ?? 0))
  /* Bucket labels are centred under their bars. When two neighbours would touch (narrow bars, "100–200 ms"), every
     other label drops to a second row, so each keeps twice the room and none is cut or hidden. */
  const labW = d.buckets.map((b) => (b.label ? measure(b.label, 'axis') : 0))
  const stagger = labW.some((w, i) => i > 0 && (w + labW[i - 1]) / 2 + LABEL_GAP > bw)
  const base = H - B - (stagger ? LABEL_ROW : 0)
  const by = base + 0.5
  const grid = [1, 2, 3].map((k) => Math.round(T + (base - T) * (1 - k / 3)) + 0.5)
  const bars = d.buckets.map((b, i) => {
    const c = b.count ?? 0
    const h = c > 0 ? Math.max(2, (c / max) * (base - T)) : 0
    const focus = single && i === d.focus
    const fill = single && !focus ? `color-mix(in oklab, ${color.value} var(--single-dim, 26%), var(--surface-base))` : color.value
    const text = b.count == null ? null : fmtCount.value(b.count)
    const cx = L + i * bw + bw / 2
    const pw = text ? Math.max(34, measure(text, 'pill') + 14) : 0
    return { i, x: L + i * bw + 3, w: Math.max(1, bw - 6), y: by - h, h, fill, focus, text, cx, pw, label: b.label }
  })
  const marks = placeMarks(d.buckets, d.marks ?? [], {
    L,
    bw,
    W,
    R,
    labelW: (t) => measure(t, 'mark'),
    text: (m) => markText(m.key, m.ms)
  })
  return { W, H, T, by, bw, n, grid, bars, marks, single, stagger }
})

/* ---------- reading ---------- */
/** No bucket, or no bucket with a count: nothing to point at or read. */
const noSamples = computed(() => !props.data.buckets.some((b) => b.count != null))
const cursor = ref<number | null>(null)
let off: (() => void) | null = null
function setCursor(i: number | null) {
  if (i != null && (noSamples.value || i >= props.data.buckets.length)) i = null
  if (i === cursor.value) return
  cursor.value = i
  emit('cursor', i)
  if (i != null) emit('read', i, 'pointer')
  else if (!noSamples.value && props.data.focus != null && props.data.focus < props.data.buckets.length) emit('read', props.data.focus, 'pin')
}
// The buckets emptied under an active cursor: drop it
watch(noSamples, (none) => {
  if (none) setCursor(null)
})
onMounted(() => {
  if (!svg.value) return
  const el = svg.value
  off = bindPointer(el, {
    index: (e) => {
      const r = el.getBoundingClientRect()
      const Lo = layout.value
      return clamp(Math.floor((e.clientX - r.left - L) / Lo.bw), 0, Lo.n - 1)
    },
    move: (i) => setCursor(i),
    leave: () => setCursor(null),
    keys: props.keys
      ? (dir) => {
          if (noSamples.value) return
          const base = cursor.value ?? props.data.focus ?? (dir > 0 ? -1 : layout.value.n)
          setCursor(clamp(base + dir, 0, layout.value.n - 1))
        }
      : null
  })
})
onBeforeUnmount(() => off?.())
</script>

<template>
  <div ref="host" class="xy-chart xy-chart--hist" :data-single="layout.single ? '' : undefined">
    <svg
      ref="svg"
      class="xy-chart__svg"
      role="img"
      :aria-label="ariaLabel"
      :width="layout.W"
      :height="layout.H"
      :viewBox="`0 0 ${layout.W} ${layout.H}`"
    >
      <defs>
        <linearGradient :id="`${uid}-grid`" gradientUnits="userSpaceOnUse" :x1="L" :x2="layout.W - R" y1="0" y2="0">
          <stop v-for="s in GRID_STOPS" :key="s[0]" :offset="s[0]" :style="{ stopColor: 'var(--grid)', stopOpacity: s[1] }" />
        </linearGradient>
        <linearGradient :id="`${uid}-base`" gradientUnits="userSpaceOnUse" :x1="L" :x2="layout.W - R" y1="0" y2="0">
          <stop v-for="s in BASE_STOPS" :key="s[0]" :offset="s[0]" :style="{ stopColor: 'var(--line-strong)', stopOpacity: s[1] }" />
        </linearGradient>
        <linearGradient :id="`${uid}-barg`" x1="0" y1="0" x2="0" y2="1">
          <stop v-for="s in BAR_STOPS" :key="s[0]" :offset="s[0]" stop-color="#fff" :stop-opacity="s[1]" />
        </linearGradient>
        <mask :id="`${uid}-bar`" maskContentUnits="objectBoundingBox">
          <rect x="0" y="0" width="1" height="1" :fill="`url(#${uid}-barg)`" />
        </mask>
        <linearGradient :id="`${uid}-vg`" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" :y2="layout.by">
          <stop v-for="s in PMARK_STOPS" :key="s[0]" :offset="s[0]" stop-color="#fff" :stop-opacity="s[1]" />
        </linearGradient>
        <mask :id="`${uid}-vm`" maskUnits="userSpaceOnUse" x="0" y="0" :width="layout.W" :height="layout.H">
          <rect x="0" y="0" :width="layout.W" :height="layout.H" :fill="`url(#${uid}-vg)`" />
        </mask>
      </defs>

      <line
        v-for="y in layout.grid"
        :key="y"
        class="xy-gridline"
        :x1="L"
        :x2="layout.W - R"
        :y1="y"
        :y2="y"
        :stroke="`url(#${uid}-grid)`"
      />

      <g v-for="b in layout.bars" :key="b.i" class="xy-hbar" :class="{ 'is-focus': b.focus, 'is-hover': cursor === b.i }">
        <template v-if="b.h > 0">
          <rect class="xy-bar" :x="b.x" :y="b.y" :width="b.w" :height="b.h" :style="{ fill: b.fill }" :mask="`url(#${uid}-bar)`" />
          <rect class="xy-bar__cap" :x="b.x" :y="b.y" :width="b.w" :height="Math.min(2, b.h)" :style="{ fill: b.fill }" />
        </template>
        <text class="xy-axis-label" :x="b.cx" :y="layout.by + 17 + (layout.stagger && b.i % 2 ? LABEL_ROW : 0)" text-anchor="middle">{{ b.label }}</text>
        <g v-if="b.text != null && b.focus" class="xy-pill">
          <rect :x="b.cx - b.pw / 2" :y="b.y - 25" :width="b.pw" height="19" :style="{ fill: color }" />
          <text :x="b.cx" :y="b.y - 11.3" text-anchor="middle">{{ b.text }}</text>
        </g>
        <text v-else-if="b.text != null && !layout.single" class="xy-axis-label xy-bar__val" :x="b.cx" :y="b.y - 5" text-anchor="middle">{{ b.text }}</text>
      </g>

      <line class="xy-baseline" :x1="L" :x2="layout.W - R" :y1="layout.by" :y2="layout.by" :stroke="`url(#${uid}-base)`" />
      <line class="xy-cap" :x1="Math.round(layout.W - R) + 0.5" :x2="Math.round(layout.W - R) + 0.5" :y1="layout.by - 3.5" :y2="layout.by + 3.5" />

      <g class="xy-pmarks">
        <line
          v-for="m in layout.marks"
          :key="m.key"
          class="xy-pmark__rule"
          :x1="m.x"
          :x2="m.x"
          :y1="4 + m.row * ROW"
          :y2="layout.by"
          :mask="`url(#${uid}-vm)`"
        />
      </g>
      <g class="xy-pmarks__labels">
        <g v-for="m in layout.marks" :key="m.key" class="xy-pmark__tag">
          <rect class="xy-pmark__bg" :x="m.left ? m.x0 : m.x + 1" :y="3 + m.row * ROW" :width="m.x1 - m.x0 - 1" :height="ROW" />
          <text class="xy-pmark__label" :x="m.left ? m.x - 4 : m.x + 4" :y="14.6 + m.row * ROW" :text-anchor="m.left ? 'end' : 'start'">{{
            markText(m.key, m.ms)
          }}</text>
        </g>
      </g>
    </svg>
  </div>
</template>
