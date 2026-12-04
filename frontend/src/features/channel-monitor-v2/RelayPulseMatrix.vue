<template>
  <section class="v2-viz flex min-h-[360px] flex-col" data-testid="pulse-matrix">
    <!-- The block's head: the title with what it shows and how to zoom in ⓘ, the bucket size, the score scale, reset. -->
    <div class="v2-viz__head">
      <h2 class="v2-viz__t">
        {{ t('channelMonitorV2.matrix.title') }}
        <UiHint :text="`${t('channelMonitorV2.matrix.description')}\n${t('channelMonitorV2.matrix.wheelZoomX')}`" />
      </h2>
      <span class="v2-tag">{{ bucketLabel }}</span>
      <span class="v2-viz__sp"></span>
      <span class="v2-scale" :aria-label="t('channelMonitorV2.matrix.legendAria')">
        <span>{{ t('channelMonitorV2.matrix.bad') }}</span>
        <!-- Round 14: the legend in the matrix's three pure hues, side by side; round 16: dark runs upstream's ramp (--health-legend) -->
        <i class="score-legend"></i>
        <span>{{ t('channelMonitorV2.matrix.good') }}</span>
      </span>
      <button type="button" class="btn btn-ghost btn-sm" :disabled="!zoomed" @click="resetMatrixZoom">
        {{ t('channelMonitorV2.matrix.resetZoom') }}
      </button>
    </div>

    <div class="min-h-0 flex-1">
      <div
        v-if="rows.length"
        ref="scrollRef"
        class="matrix-scroll max-h-[min(42vh,420px)] max-w-full overflow-auto"
        @wheel="onMatrixWheel"
      >
        <!-- Round 18: one grid for the header and every row (subgrid), so each column is as wide as its content and
             the pulse takes the rest; the channel's dimensions in columns of their own (platform, then the group and
             the model when the view has them), the figures right-aligned under right-aligned words. When the columns
             do not fit (a phone, a zoomed pulse) the whole matrix scrolls sideways. -->
        <div class="matrix-table" :style="tableStyle" data-testid="pulse-matrix-table">
          <div class="matrix-header matrix-row sticky top-0 z-[3]">
            <span v-for="(dim, di) in dims" :key="dim" class="matrix-dim-h" :class="{ 'matrix-dim-h--mark': di === 0 }">{{ dimLabel(dim) }}</span>
            <span class="matrix-num-h">{{ t('channelMonitorV2.metrics.successRate') }}</span>
            <span class="matrix-num-h">{{ t('channelMonitorV2.metrics.ttft') }}</span>
            <span v-if="showThroughput" class="matrix-num-h">{{ t('channelMonitorV2.metrics.tps') }}</span>
            <span class="matrix-num-h">{{ t('channelMonitorV2.metrics.cacheRate') }}</span>
            <span class="pulse-axis flex justify-between gap-3">
              <i class="not-italic">{{ axisStart }}</i>
              <i class="not-italic">{{ axisEnd }}</i>
            </span>
          </div>
          <div
            v-for="entry in alignedRows"
            :key="rowKey(entry.row)"
            class="matrix-row matrix-row--body"
          >
            <!-- the health mark before the first dimension (the header's first word starts where the name does) -->
            <div class="dimension-cell flex min-w-0 items-center gap-2" :data-dim="dims[0]">
              <span :class="['pulse-dot', cellClass(entry.row.health, entry.row.metrics.request_count), healthFillClass(cellClass(entry.row.health, entry.row.metrics.request_count))]"></span>
              <strong class="dimension-name">{{ entry.row.platform }}</strong>
            </div>
            <div v-if="dims.includes('group')" class="dimension-cell flex min-w-0 items-center" data-dim="group">
              <span class="dimension-name"><BreakText :text="groupLabel(entry.row)" kind="name" /></span>
            </div>
            <div v-if="dims.includes('model')" class="dimension-cell flex min-w-0 items-center" data-dim="model">
              <span class="dimension-name dimension-name--model"><BreakText :text="modelLabel(entry.row)" kind="slug" /></span>
            </div>
            <strong class="summary-value">
              {{ successRate(entry.row.metrics) }}
            </strong>
            <strong
              class="summary-value"
              :title="latencyPrivacy(entry.row.metrics.ttft)"
            >
              {{ formatMs(entry.row.metrics.ttft.p50_ms) }}
            </strong>
            <strong
              v-if="showThroughput"
              class="summary-value"
              :title="exactTps(entry.row.metrics.tpm)"
            >
              {{ formatTps(entry.row.metrics.tpm) }}
            </strong>
            <strong
              class="summary-value"
            >
              {{ formatPercent(entry.row.metrics.cache_rate) }}
            </strong>
            <div class="pulse-track grid items-stretch" :style="pulseStyle">
              <span
                v-for="slot in entry.slots"
                :key="slot.start"
                class="pulse-cell relative border-0 p-0 outline-offset-1"
                :class="[
                  slot.bucket ? cellClass(slot.bucket.health, slot.bucket.metrics.request_count) : 'health-unknown',
                  slot.bucket ? healthFillClass(cellClass(slot.bucket.health, slot.bucket.metrics.request_count)) : '',
                  slot.bucket ? 'has-data' : 'is-empty',
                ]"
                tabindex="0"
                role="img"
                :title="slot.bucket ? bucketTooltip(slot.bucket) : t('channelMonitorV2.matrix.noTrafficAt', { time: formatBucketRange(slot.start) })"
                :aria-label="slot.bucket ? bucketTooltip(slot.bucket) : t('channelMonitorV2.matrix.noTrafficAt', { time: formatBucketRange(slot.start) })"
                @mouseenter="showTooltip($event, slot)"
                @mousemove="moveTooltip($event)"
                @mouseleave="hideTooltip"
                @focus="showTooltip($event, slot)"
                @blur="hideTooltip"
              >
                <span class="pulse-tooltip" role="tooltip">
                  <template v-if="slot.bucket">
                    <span class="pulse-tooltip-line pulse-tooltip-title">{{ formatBucketRange(slot.start) }}</span>
                    <span class="pulse-tooltip-line">{{ t('channelMonitorV2.matrix.scoreLine', { score: formatScore(slot.bucket.health) }) }}</span>
                    <span class="pulse-tooltip-line">{{ t('channelMonitorV2.metrics.successRateValue', { value: successRate(slot.bucket.metrics) }) }}</span>
                    <span class="pulse-tooltip-line">{{ t('channelMonitorV2.metrics.ttftValue', { value: latencyPrivacy(slot.bucket.metrics.ttft) }) }}</span>
                    <span v-if="showThroughput" class="pulse-tooltip-line">{{ t('channelMonitorV2.metrics.tpsValue', { value: formatTps(slot.bucket.metrics.tpm) }) }}</span>
                    <span class="pulse-tooltip-line">{{ t('channelMonitorV2.metrics.cacheRateValue', { value: formatPercent(slot.bucket.metrics.cache_rate) }) }}</span>
                    <span class="pulse-tooltip-line">{{ t('channelMonitorV2.metrics.errorRateValue', { value: formatPercent(slot.bucket.metrics.error_rate) }) }}</span>
                    <span v-if="showThroughput" class="pulse-tooltip-line">{{ t('channelMonitorV2.metrics.rpmValue', { value: formatRate(slot.bucket.metrics.rpm) }) }}</span>
                    <span class="pulse-tooltip-line">{{ t('channelMonitorV2.metrics.durationValue', { value: latencyPrivacy(slot.bucket.metrics.duration) }) }}</span>
                  </template>
                  <template v-else>
                    <span class="pulse-tooltip-line pulse-tooltip-title">{{ formatBucketRange(slot.start) }}</span>
                    <span class="pulse-tooltip-line">{{ t('channelMonitorV2.matrix.noTraffic') }}</span>
                  </template>
                </span>
              </span>
            </div>
          </div>
        </div>
      </div>
      <div v-else class="flex min-h-[200px] items-center justify-center py-8">
        <EmptyState
          :title="t('channelMonitorV2.matrix.emptyTitle')"
          :description="t('channelMonitorV2.empty.description')"
        />
      </div>

    </div>

    <!-- The bucket's card, on the page's top layer: placed after it is measured (round 18): above the pointer (or the
         focused block), centred and shifted to stay inside the window, below it when there is no room above. -->
    <Teleport to="body">
      <div
        v-if="floatingTooltip.visible"
        ref="tooltipRef"
        class="matrix-floating-tooltip"
        :style="{ left: `${floatingTooltip.x}px`, top: `${floatingTooltip.y}px`, visibility: floatingTooltip.placed ? undefined : 'hidden' }"
        role="tooltip"
        data-testid="pulse-tooltip"
      >
        <span
          v-for="(line, index) in floatingTooltip.lines"
          :key="`${index}:${line}`"
          class="matrix-floating-tooltip-line"
          :class="index === 0 ? 'matrix-floating-tooltip-title' : ''"
        >
          {{ line }}
        </span>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import UiHint from '@/components/ui/UiHint.vue'
import BreakText from '@/components/common/BreakText.vue'
import './statusV2.css'
import { useI18n } from 'vue-i18n'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import type {
  LatencyMetric,
  MonitorCoverage,
  MonitorHealth,
  MonitorMatrixBucket,
  MonitorMatrixRow,
  MonitorMetric,
} from '@/api/channelMonitorV2'
import EmptyState from '@/components/common/EmptyState.vue'
import {
  formatLatencyPrivacy,
  formatMonitorMs,
  formatMonitorPercent,
  formatMonitorSuccessRateFromError,
  formatMonitorThroughput,
  formatMonitorTokensPerSecond,
  tokensPerSecondFromTpm,
  healthModeScore,
  healthScoreClass,
  healthFillClass,
} from '@/features/channel-monitor-v2/monitorFormat'
import {
  applyWheelZoom,
  clientXRatio,
  isZoomed,
  resetZoom,
  sliceByZoom,
  type ZoomState,
} from '@/features/channel-monitor-v2/monitorZoom'

type HealthMode = 'overall' | 'success' | 'ttft' | 'cache'
const { t, locale } = useI18n()

const props = withDefaults(
  defineProps<{
    rows: MonitorMatrixRow[]
    coverage: MonitorCoverage
    healthMode: HealthMode
    /** When false, RPM/TPM are omitted from tooltips (user scale privacy). */
    showThroughput?: boolean
  }>(),
  { showThroughput: true },
)

type AlignedSlot = { start: string; bucket?: MonitorMatrixBucket }

const floatingTooltip = reactive({
  visible: false,
  /** Whether x/y are the measured place yet (the card is hidden for the one frame before). */
  placed: false,
  x: 0,
  y: 0,
  lines: [] as string[],
})

/** The channel's dimensions the rows carry, each a column: the platform always, the group and the model when present. */
type Dim = 'platform' | 'group' | 'model'
const dims = computed<Dim[]>(() => {
  const out: Dim[] = ['platform']
  if (props.rows.some((row) => row.group_name || row.group_id)) out.push('group')
  if (props.rows.some((row) => row.model)) out.push('model')
  return out
})
function dimLabel(dim: Dim): string {
  return t(`channelMonitorV2.filters.${dim}`)
}
function groupLabel(row: MonitorMatrixRow): string {
  return row.group_name || (row.group_id ? `#${row.group_id}` : '')
}
function modelLabel(row: MonitorMatrixRow): string {
  if (!row.model) return ''
  return row.model === '__other__' ? t('channelMonitorV2.otherModels') : row.model
}

const scrollRef = ref<HTMLElement | null>(null)
const tooltipRef = ref<HTMLElement | null>(null)
const zoom = ref<ZoomState>(resetZoom())
const zoomed = computed(() => isZoomed(zoom.value))

const allBucketStarts = computed(() => {
  // X-axis always spans the UI-selected range [requested_start, requested_end).
  // Partial backfill leaves empty cells until coverage_start/data_through fill in.
  const step = Math.max(60, props.coverage.bucket_seconds) * 1000
  const requestedStart = new Date(props.coverage.requested_start).getTime()
  const requestedEndRaw = props.coverage.requested_end
    ? new Date(props.coverage.requested_end).getTime()
    : NaN
  // Fallback for older payloads without requested_end.
  const dataThrough = new Date(props.coverage.data_through).getTime()
  const end = Number.isFinite(requestedEndRaw) && requestedEndRaw > requestedStart
    ? requestedEndRaw
    : dataThrough
  if (![requestedStart, end].every(Number.isFinite) || requestedStart >= end) return []
  const starts: string[] = []
  for (let cursor = Math.floor(requestedStart / step) * step; cursor < end; cursor += step) {
    starts.push(new Date(cursor).toISOString())
  }
  return starts
})
/** Visible bucket window after X zoom (cursor-centered), not always the tail. */
const bucketStarts = computed(() => sliceByZoom(allBucketStarts.value, zoom.value))
/**
 * The columns: the dimensions as wide as their content (a group up to 15 characters, a model up to 27, wrapping at their
 * natural points past that), the figures as wide as theirs, the pulse the rest — never under 160px, and as wide as a
 * zoomed pulse needs (the table then scrolls sideways).
 */
const tableStyle = computed(() => {
  const dimTracks = dims.value.map((dim) => (dim === 'platform' ? 'auto' : dim === 'group' ? 'fit-content(176px)' : 'fit-content(216px)'))
  const numTracks = Array.from({ length: props.showThroughput ? 4 : 3 }, () => 'auto')
  const pulseMin = zoomed.value ? `max(160px, ${pulseMinWidth.value})` : '160px'
  return {
    '--bucket-count': String(Math.max(1, bucketStarts.value.length)),
    gridTemplateColumns: [...dimTracks, ...numTracks, `minmax(${pulseMin}, 1fr)`].join(' '),
  }
})
const pulseMinWidth = computed(() => {
  const count = Math.max(1, bucketStarts.value.length)
  if (!zoomed.value) return '0px'
  // Zoom in = fewer columns + wider min cell (span shrinks → intensity grows).
  const intensity = Math.min(12, Math.round((1 - zoom.value.span) / 0.08))
  const width = 6 + intensity * 4
  const gap = intensity >= 4 ? 3 : 2
  return `${count * width + Math.max(0, count - 1) * gap}px`
})
const pulseStyle = computed(() => {
  const count = Math.max(1, bucketStarts.value.length)
  const intensity = zoomed.value ? Math.min(12, Math.round((1 - zoom.value.span) / 0.08)) : 0
  const gapPx = !zoomed.value ? (count > 24 ? 1 : 2) : intensity >= 4 ? 3 : 2
  const heightPx = 16
  // Unzoomed: equal flex fractions. Zoomed: enforce growing min width so blocks lengthen.
  const minCell = !zoomed.value ? '0' : `${6 + intensity * 4}px`
  return {
    gridTemplateColumns: `repeat(${count}, minmax(${minCell}, 1fr))`,
    gap: `${gapPx}px`,
    height: `${heightPx}px`,
    minWidth: pulseMinWidth.value,
  }
})
const axisStart = computed(() =>
  bucketStarts.value.length ? formatAxisTime(bucketStarts.value[0]) : '时间脉冲'
)
const axisEnd = computed(() =>
  bucketStarts.value.length ? formatAxisTime(bucketStarts.value[bucketStarts.value.length - 1]) : ''
)
const bucketLabel = computed(() => {
  const minutes = props.coverage.bucket_seconds / 60
  if (minutes < 60) return t('channelMonitorV2.bucket.minutes', { count: minutes })
  const hours = minutes / 60
  if (hours < 24) return t('channelMonitorV2.bucket.hours', { count: hours })
  return t('channelMonitorV2.bucket.days', { count: hours / 24 })
})

/** Shared ISO start → column index for the visible window (rebuilt when zoom/coverage changes). */
const bucketStartIndex = computed(() => {
  const map = new Map<string, number>()
  bucketStarts.value.forEach((start, index) => map.set(start, index))
  return map
})

/** Pre-aligned sparse slots per row so wheel zoom does not rebuild Maps every paint. */
const alignedRows = computed(() => {
  const starts = bucketStarts.value
  const indexByStart = bucketStartIndex.value
  return props.rows.map((row) => {
    const slots: AlignedSlot[] = starts.map((start) => ({ start }))
    for (const bucket of row.buckets || []) {
      const key = new Date(bucket.bucket_start).toISOString()
      const index = indexByStart.get(key)
      if (index != null) slots[index] = { start: starts[index], bucket }
    }
    return { row, slots }
  })
})

/*
 * Round 19 (P1, the owner: "刷新和滚动流畅丝滑，毫无卡顿"): the wheel belongs to the page. A plain vertical wheel over the
 * matrix scrolls (the matrix's own rows, then the page) and is never held back (round 18 zoomed on it: the page did not
 * scroll with the pointer over the matrix, 18.9 fps). Ctrl/⌘ + wheel (a trackpad pinch sends the same) zooms the range
 * around the pointer. A sideways swipe (or Shift + wheel) pans a zoomed pulse; unzoomed, it scrolls the matrix sideways
 * as any box does. Only a vertical move is ever left to the browser undecided: nothing here cancels one.
 */
function onMatrixWheel(event: WheelEvent) {
  const pulse = (event.target as HTMLElement | null)?.closest<HTMLElement>('.pulse-track') ?? null
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault()
    zoom.value = applyWheelZoom(zoom.value, { deltaY: event.deltaY, deltaX: 0, shiftKey: false }, clientXRatio(event.clientX, pulse || scrollRef.value))
    return
  }
  const sideways = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)
  if (!sideways || !pulse || zoom.value.span >= 1) return
  event.preventDefault()
  // Shift + wheel moves on either axis (Chromium on Windows turns it into deltaX): the larger one pans.
  const delta = Math.abs(event.deltaX) >= Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  zoom.value = applyWheelZoom(zoom.value, { deltaX: delta, deltaY: 0, shiftKey: false }, clientXRatio(event.clientX, pulse))
}

function resetMatrixZoom() {
  zoom.value = resetZoom()
}

watch(
  () => [
    props.coverage.requested_start,
    props.coverage.requested_end,
    props.coverage.coverage_start,
    props.coverage.data_through,
    props.coverage.bucket_seconds,
  ],
  () => {
    zoom.value = resetZoom()
  },
)

function cellClass(health: MonitorHealth, requestCount: number): string {
  return healthScoreClass(health, props.healthMode, requestCount)
}

function rowKey(row: MonitorMatrixRow): string {
  return [row.platform, row.group_id || 0, row.model || ''].join(':')
}

function successRate(metrics: MonitorMetric): string {
  // Empty traffic: no request count and no throughput signal.
  // When throughput is hidden for privacy, still show success from error_rate.
  const noCount = metrics.request_count <= 0
  const noTP = (metrics.rpm || 0) <= 0 && (metrics.tpm || 0) <= 0
  if (noCount && noTP && props.showThroughput) return '-'
  return formatMonitorSuccessRateFromError(metrics.error_rate)
}

function formatScore(health: MonitorHealth): string {
  const score = healthModeScore(health, props.healthMode)
  if (score == null) return '—'
  return `${Math.round(score)}`
}

function bucketTooltip(bucket: MonitorMatrixBucket): string {
  return bucketTooltipLines(bucket).join('\n')
}

function bucketTooltipLines(bucket: MonitorMatrixBucket): string[] {
  const metrics = bucket.metrics
  const lines = [
    formatBucketRange(bucket.bucket_start),
    t('channelMonitorV2.matrix.scoreLine', { score: formatScore(bucket.health) }),
    t('channelMonitorV2.metrics.successRateValue', { value: successRate(metrics) }),
    t('channelMonitorV2.metrics.ttftValue', { value: latencyPrivacy(metrics.ttft) }),
  ]
  if (props.showThroughput) {
    lines.push(t('channelMonitorV2.metrics.tpsValue', { value: formatTps(metrics.tpm) }))
  }
  lines.push(
    t('channelMonitorV2.metrics.cacheRateValue', { value: formatPercent(metrics.cache_rate) }),
    t('channelMonitorV2.metrics.errorRateValue', { value: formatPercent(metrics.error_rate) }),
  )
  if (props.showThroughput) {
    lines.push(t('channelMonitorV2.metrics.rpmValue', { value: formatRate(metrics.rpm) }))
  }
  lines.push(t('channelMonitorV2.metrics.durationValue', { value: latencyPrivacy(metrics.duration) }))
  return lines
}
function emptyTooltipLines(start: string): string[] {
  return [formatBucketRange(start), t('channelMonitorV2.matrix.noTraffic')]
}

/** What the card points at: the pointer (a hover) or the focused block, in window coordinates. */
type Anchor = { x: number; top: number; bottom: number }
let anchor: Anchor | null = null

function showTooltip(event: MouseEvent | FocusEvent, slot: AlignedSlot) {
  const lines = slot.bucket ? bucketTooltipLines(slot.bucket) : emptyTooltipLines(slot.start)
  const changed = !floatingTooltip.visible || lines.join('\n') !== floatingTooltip.lines.join('\n')
  floatingTooltip.lines = lines
  floatingTooltip.visible = true
  anchor = anchorOf(event)
  if (changed) floatingTooltip.placed = false
  void nextTick(placeTooltip)
}

function moveTooltip(event: MouseEvent) {
  if (!floatingTooltip.visible) return
  anchor = anchorOf(event)
  placeTooltip()
}

function hideTooltip() {
  floatingTooltip.visible = false
  floatingTooltip.placed = false
  anchor = null
}

function anchorOf(event: MouseEvent | FocusEvent): Anchor | null {
  if ('clientX' in event) return { x: event.clientX, top: event.clientY - 12, bottom: event.clientY + 16 }
  const rect = (event.target as HTMLElement | null)?.getBoundingClientRect()
  return rect ? { x: rect.left + rect.width / 2, top: rect.top - 8, bottom: rect.bottom + 8 } : null
}

/**
 * The card's place (G6): centred over the anchor and shifted to stay 8px inside the window; above it, or below when the
 * room above is short and the room below is larger; never past the window's top or bottom edge.
 */
function placeTooltip() {
  const card = tooltipRef.value
  if (!card || !anchor) return
  const pad = 8
  const { width, height } = card.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  floatingTooltip.x = Math.round(Math.min(Math.max(pad, anchor.x - width / 2), Math.max(pad, vw - pad - width)))
  const above = anchor.top - height
  const roomBelow = vh - pad - anchor.bottom
  const y = above >= pad || anchor.top - pad >= roomBelow ? above : anchor.bottom
  floatingTooltip.y = Math.round(Math.min(Math.max(pad, y), Math.max(pad, vh - pad - height)))
  floatingTooltip.placed = true
}

function latencyPrivacy(metric: LatencyMetric) {
  return formatLatencyPrivacy(metric.p50_ms, metric.p90_ms, metric.avg_ms, metric.p95_ms)
}

function formatPercent(value: number) {
  return formatMonitorPercent(value)
}

function formatRate(value: number) {
  return formatMonitorThroughput(value)
}

function formatTps(tpm: number | null | undefined) {
  return formatMonitorTokensPerSecond(tpm)
}

function exactTps(tpm: number | null | undefined) {
  const tps = tokensPerSecondFromTpm(tpm)
  return Intl.NumberFormat(locale.value || undefined, { maximumFractionDigits: 3 }).format(tps)
}

function formatMs(value: number | null) {
  return formatMonitorMs(value)
}

function formatAxisTime(value: string) {
  return new Intl.DateTimeFormat(locale.value || undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}

function formatBucketRange(value: string) {
  const start = new Date(value)
  const end = new Date(start.getTime() + props.coverage.bucket_seconds * 1000)
  return `${formatAxisTime(start.toISOString())} - ${new Intl.DateTimeFormat(locale.value || undefined, { hour: '2-digit', minute: '2-digit' }).format(end)}`
}
</script>

<style scoped>
/* The matrix (round 18): one grid (tableStyle: the dimensions | the figures | the pulse) shared by the header and every
   row (subgrid). It is at least the box's width and as wide as its columns need: past the box it scrolls sideways
   (.matrix-scroll), on a phone and with a zoomed pulse alike. */
.matrix-table {
  display: grid;
  width: max-content;
  min-width: 100%;
  column-gap: 16px;
}
.matrix-row {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: center;
  min-height: 2.25rem;
  padding: 4px 0;
}
.matrix-header {
  align-items: end;
  padding: 6px 0;
  white-space: nowrap;
}
/* The figures' words over their right edge; the first dimension's word past the health mark (8px) and its 8px gap */
.matrix-num-h {
  text-align: right;
}
.matrix-dim-h--mark {
  padding-left: 16px;
}
.dimension-name--model {
  font-family: var(--tp-code, var(--font-mono));
  font-weight: var(--fw-regular, 400);
}
.pulse-track {
  min-width: 0;
}
.pulse-dot {
  display: inline-block;
  height: 0.5rem;
  width: 0.5rem;
  flex: none;
  border-radius: var(--r-round);
}

/* The score's fill comes from monitorFormat's healthFillClass (round 14: red, yellow, green over the 11 bands, each a
   step of one pure hue, never two hues blended); no data is the pale --probe-empty. The legend runs the same ramp.
   Round 16: both come from the --health-* tokens (styles/category.css); in dark they are upstream's solid ramp and its
   gray-400 for a bucket it cannot score. */
.health-unknown { background: var(--health-unknown); }

.score-legend {
  background: var(--health-legend);
  border-radius: var(--r-probe, 2px);
}

/* A bucket is a block with the probe records' small radius (round 11, the owner's third reference: the channel
   status's probe records are the same blocks everywhere). Round 16 (the owner, on this matrix: "only make the corners a
   little squarer"): 1px, a square block with its corner just eased; V1's probe records keep --r-probe (a separate design). */
.pulse-cell {
  position: relative;
  min-width: 0;
  border-radius: 1px;
}
.pulse-cell.has-data {
  cursor: help;
}
.pulse-cell.is-empty {
  opacity: 0.55;
  cursor: default;
}
.pulse-cell.has-data:hover,
.pulse-cell.has-data:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
  z-index: 5;
}

/* CSS-only hover tooltip — no click modal, no absolute request counts.
   Native title is also provided so dense/scrolling layouts can always show the
   full content even when a browser clips transformed children. */
.pulse-tooltip {
  pointer-events: none;
  position: absolute;
  bottom: calc(100% + 8px);
  left: 50%;
  z-index: 40;
  min-width: 11.5rem;
  max-width: 16rem;
  transform: translateX(-50%) translateY(4px);
  border-radius: var(--r-ctl);
  border: 0;
  background: var(--surface-elevated);
  padding: 0.5rem 0.625rem;
  box-shadow: var(--shadow-dropdown, var(--drawer-shadow));
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.12s ease, transform 0.12s ease, visibility 0.12s;
  white-space: nowrap;
}
.pulse-tooltip-line {
  display: block;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ink-2);
}
.pulse-tooltip-title {
  margin-bottom: 0.2rem;
  font-weight: var(--fw-strong);
  color: var(--ink-1);
}
.pulse-cell:hover .pulse-tooltip,
.pulse-cell:focus-visible .pulse-tooltip {
  opacity: 1;
  visibility: visible;
  transform: translateX(-50%) translateY(0);
}
/* Keep semantic/test text in-cell, but render the visible tooltip through body
   Teleport so it cannot be clipped by the matrix viewport. */
.pulse-tooltip {
  display: none;
}
.matrix-floating-tooltip {
  pointer-events: none;
  position: fixed;
  z-index: 9999;
  min-width: 11.5rem;
  max-width: min(18rem, calc(100vw - 1rem));
  border-radius: var(--r-ctl);
  border: 0;
  background: var(--surface-elevated);
  padding: 0.5rem 0.625rem;
  box-shadow: var(--shadow-dropdown, var(--drawer-shadow));
  white-space: nowrap;
}
.matrix-floating-tooltip-line {
  display: block;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ink-2);
}
.matrix-floating-tooltip-title {
  margin-bottom: 0.2rem;
  font-weight: var(--fw-strong);
  color: var(--ink-1);
}

</style>
