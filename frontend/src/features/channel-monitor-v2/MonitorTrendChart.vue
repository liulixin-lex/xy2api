<template>
  <section class="v2-viz flex min-h-[360px] flex-col" data-testid="trend-chart">
    <!-- The block's head: the title (what it shows in ⓘ), the bucket, reset; then the reading: the bucket under the
         cursor (the latest at rest) and the three series in their own inks with their values. -->
    <div class="v2-viz__head">
      <h2 class="v2-viz__t">
        {{ t('channelMonitorV2.chart.title') }}
        <UiHint :text="`${t('channelMonitorV2.chart.description')}\n${t('channelMonitorV2.chart.wheelZoomX')}`" />
      </h2>
      <span class="v2-tag">{{ bucketLabel }}</span>
      <span class="v2-viz__sp"></span>
      <button type="button" class="btn btn-ghost btn-sm" :disabled="!zoomed" @click="resetChartZoom">
        {{ t('channelMonitorV2.chart.resetZoom') }}
      </button>
    </div>
    <div class="min-h-0 flex-1">
      <div v-if="loading" class="v2-trend__state">
        <div class="v2-state">{{ t('common.loading') }}</div>
      </div>
      <template v-else-if="series">
        <div class="v2-read" data-testid="trend-read">
          <span class="v2-read__t num">{{ series.labels[readAt] }}</span>
          <span class="v2-series"><i class="is-err bg-(--err)"></i>{{ t('channelMonitorV2.metrics.errorRate') }}<b class="num">{{ pct(series.error[readAt]) }}</b></span>
          <span class="v2-series"><i class="is-cache"></i>{{ t('channelMonitorV2.metrics.cacheRate') }}<b class="num">{{ pct(series.cache[readAt]) }}</b></span>
          <span class="v2-series"><i class="is-ttft"></i>{{ t('channelMonitorV2.metrics.ttftP50') }}<b class="num">{{ formatMonitorMs(series.ttft[readAt]) }}</b></span>
        </div>
        <!-- Two charts on one cursor: the rates (error with its area, cache over it) on a percent scale, the first
             token's P50 in milliseconds under them. Ctrl/⌘ + wheel zooms the time range around the pointer, a sideways
             swipe (or Shift + wheel) pans it; a plain wheel scrolls the page (round 19). -->
        <div ref="chartRef" class="v2-trend" @wheel="onChartWheel">
          <AreaChart
            :data="rateData"
            :mode="chartMode"
            :height="phone ? 172 : 192"
            :pad="{ ...chartPad, b: 22 }"
            :group="group"
            :aria-label="`${t('channelMonitorV2.chart.title')} · ${t('channelMonitorV2.metrics.errorRate')} · ${t('channelMonitorV2.metrics.cacheRate')}`"
            @read="onRead"
            @cursor="onCursor"
          />
          <AreaChart
            :data="ttftData"
            :mode="chartMode"
            :height="phone ? 120 : 132"
            :pad="chartPad"
            :group="group"
            :keys="false"
            :aria-label="`${t('channelMonitorV2.chart.title')} · ${t('channelMonitorV2.metrics.ttftP50')}`"
            @read="onRead"
            @cursor="onCursor"
          />
        </div>
      </template>
      <div v-else class="v2-trend__state">
        <EmptyState
          :title="t('channelMonitorV2.chart.emptyTitle')"
          :description="t('channelMonitorV2.empty.description')"
        />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
/*
 * Channel status V2's trend (the redesign's AreaChart, components/viz): drawn in SVG with the theme's tokens, so a
 * theme switch repaints it at once. The rates and the first token's P50 have different units, so they are two charts
 * sharing one cursor rather than one chart with two axes. Zoom and pan stay the page's (monitorZoom: the window of
 * buckets handed to the charts), as they were before.
 */
import UiHint from '@/components/ui/UiHint.vue'
import './statusV2.css'
import { useI18n } from 'vue-i18n'
import { computed, ref, useId, watch } from 'vue'
import { AreaChart, type AreaChartData, type MorphMode, type TimeUnit } from '@/components/viz'
import EmptyState from '@/components/common/EmptyState.vue'
import { usePhoneViewport } from '@/composables/useTableViewport'
import type { MonitorCoverage, MonitorMetric, MonitorHealth } from '@/api/channelMonitorV2'
import { formatMonitorMs, formatMonitorPercent } from '@/features/channel-monitor-v2/monitorFormat'
import {
  applyWheelZoom,
  clientXRatio,
  isZoomed,
  resetZoom,
  sliceByZoom,
  type ZoomState,
} from '@/features/channel-monitor-v2/monitorZoom'

const { t, locale } = useI18n()

const props = defineProps<{
  trend: Array<{ bucket_start: string; metrics: MonitorMetric; health: MonitorHealth }>
  coverage: MonitorCoverage | null
  loading?: boolean
}>()

const phone = usePhoneViewport()
const group = `v2-trend-${useId()}`
const chartRef = ref<HTMLElement | null>(null)
const zoom = ref<ZoomState>(resetZoom())
const zoomed = computed(() => isZoomed(zoom.value))
/** How the next data lands: grown in at first, morphed on a new window of time, at once while zooming. */
const chartMode = ref<MorphMode>('grow')
const chartPad = computed(() => (phone.value ? { l: 8, r: 56, t: 12, b: 26 } : { l: 12, r: 62, t: 14, b: 28 }))

const bucketSeconds = computed(() => props.coverage?.bucket_seconds || 60)
const bucketLabel = computed(() => {
  const minutes = bucketSeconds.value / 60
  if (minutes < 60) return t('channelMonitorV2.bucket.minutes', { count: minutes })
  const hours = minutes / 60
  if (hours < 24) return t('channelMonitorV2.bucket.hours', { count: hours })
  return t('channelMonitorV2.bucket.days', { count: hours / 24 })
})
const unit = computed<TimeUnit>(() => (bucketSeconds.value < 3600 ? 'minute' : bucketSeconds.value < 86400 ? 'hour' : 'day'))

/** Window the series by zoom state around the cursor — not always the last N points. */
const visibleTrend = computed(() => sliceByZoom(props.trend || [], zoom.value))

/** The visible buckets as the charts' series (percent for the rates, ms for the first token), smoothed as before. */
const series = computed(() => {
  const points = visibleTrend.value
  if (!points.length) return null
  const full = new Intl.DateTimeFormat(locale.value || undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  const tick = new Intl.DateTimeFormat(
    locale.value || undefined,
    unit.value === 'day' ? { month: '2-digit', day: '2-digit' } : { hour: '2-digit', minute: '2-digit' }
  )
  const dates = points.map((p) => new Date(p.bucket_start))
  return {
    times: dates.map((d) => d.getTime()),
    labels: dates.map((d) => full.format(d)),
    ticks: dates.map((d) => tick.format(d)),
    error: smoothTrend(points.map((p) => (p.metrics.error_rate || 0) * 100)),
    cache: smoothTrend(points.map((p) => (p.metrics.cache_rate || 0) * 100)),
    ttft: smoothTrend(points.map((p) => p.metrics.ttft?.p50_ms ?? null)),
  }
})

const pct = (v: number | null | undefined) => (v == null ? '-' : formatMonitorPercent(v / 100))
const axisPct = (v: number) => `${Math.round(v * 10) / 10}%`

function axisData(s: NonNullable<typeof series.value>) {
  return {
    times: s.times,
    bucketMs: bucketSeconds.value * 1000,
    labels: s.labels,
    tickLabels: s.ticks,
    unit: unit.value,
    maxTicks: phone.value ? 4 : 8,
  }
}

/** The rates over the first token: the time labels are the lower chart's (the cursor's time chip shows on both). */
const rateData = computed<AreaChartData>(() => {
  const s = series.value!
  return {
    ...axisData(s),
    tickLabels: [],
    values: s.error,
    color: 'var(--err)',
    overlays: [{ values: s.cache, color: 'var(--m-cache)' }],
    fmtY: axisPct,
    fmtChip: pct,
  }
})

const ttftData = computed<AreaChartData>(() => {
  const s = series.value!
  return {
    ...axisData(s),
    values: s.ttft,
    color: 'var(--m-request)',
    fmtY: (v: number) => formatMonitorMs(v),
  }
})

/** The reading: the bucket under the cursor, the latest at rest. */
const readIdx = ref(-1)
const readAt = computed(() => {
  const last = (series.value?.times.length ?? 1) - 1
  return readIdx.value >= 0 && readIdx.value <= last ? readIdx.value : last
})
function onRead(i: number) {
  readIdx.value = i
}
function onCursor(i: number | null) {
  if (i == null) readIdx.value = -1
}

/*
 * Round 19 (P1): the wheel belongs to the page. A plain vertical wheel over the chart scrolls the page and is never
 * held back (round 18 zoomed on it); Ctrl/⌘ + wheel (a trackpad pinch) zooms the time range around the pointer, and a
 * sideways swipe (or Shift + wheel) pans a zoomed range. An unzoomed sideways swipe is the browser's.
 */
function onChartWheel(event: WheelEvent) {
  const zoomKey = event.ctrlKey || event.metaKey
  const sideways = !zoomKey && (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))
  if (!zoomKey && (!sideways || zoom.value.span >= 1)) return
  event.preventDefault()
  // Shift + wheel moves on either axis (Chromium on Windows turns it into deltaX): the larger one pans.
  const delta = Math.abs(event.deltaX) >= Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  const move = zoomKey ? { deltaY: event.deltaY, deltaX: 0, shiftKey: false } : { deltaX: delta, deltaY: 0, shiftKey: false }
  chartMode.value = 'none'
  zoom.value = applyWheelZoom(zoom.value, move, clientXRatio(event.clientX, chartRef.value))
}

function resetChartZoom() {
  chartMode.value = 'morph'
  zoom.value = resetZoom()
}

watch(() => props.trend, () => {
  chartMode.value = 'morph'
  zoom.value = resetZoom()
})

function smoothTrend(values: Array<number | null>): Array<number | null> {
  if (values.length <= 2) return values
  return values.map((value, index) => {
    if (value == null) return null
    const neighbors = values.slice(Math.max(0, index - 1), Math.min(values.length, index + 2))
      .filter((item): item is number => item != null)
    if (!neighbors.length) return value
    return neighbors.reduce((sum, item) => sum + item, 0) / neighbors.length
  })
}
</script>
