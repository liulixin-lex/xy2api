<template>
  <section class="ops-cell ops-errc" :aria-label="t('admin.ops.board.kpi.errorRate')" data-od-id="ops-error-rate">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('admin.ops.board.kpi.errorRate') }}</h2>
      <div class="cell-head__read ops-read">
        <template v-if="cur">
          <span class="ops-read__t num">{{ labels[readAt] }}</span>
          <span v-if="cur.err == null" class="ops-read__none">{{ t('admin.ops.board.noSlaSample') }}</span>
          <span v-else class="ops-read__v num" :class="{ 'is-over': over }">{{ fmtPct(cur.err) }}</span>
          <template v-if="cur.e">
            <span>{{ t('admin.ops.board.slaErrors') }} <b class="num">{{ fmtInt(cur.e.error_count_sla) }}</b></span>
            <span>{{ t('admin.ops.board.businessLimited') }} <b class="num">{{ fmtInt(cur.e.business_limited_count) }}</b></span>
            <span>
              {{ t('admin.ops.board.upstream') }} <b class="num">{{ fmtInt(upstreamCount(cur.e)) }}</b>
              <small class="ops-read__part">429/529 <b class="num">{{ fmtInt((cur.e.upstream_429_count ?? 0) + (cur.e.upstream_529_count ?? 0)) }}</b></small>
            </span>
          </template>
          <span v-for="m in tags" :key="`${m.kind}-${m.id}`" class="ops-read__alert" :data-tone="m.tone"><i></i>{{ m.label }}</span>
        </template>
      </div>
      <span class="cell-head__spacer"></span>
      <button type="button" class="ops-head-btn" data-od-id="ops-error-rate-request" @click="emit('openErrorDetails', 'request')">{{ t('admin.ops.errorDetails.requestErrors') }}</button>
      <button type="button" class="ops-head-btn" data-od-id="ops-error-rate-upstream" @click="emit('openErrorDetails', 'upstream')">{{ t('admin.ops.errorDetails.upstreamErrors') }}</button>
    </header>
    <div class="ops-chart">
      <AreaChart
        :data="chartData"
        :mode="mode"
        :height="height"
        :pad="PAD"
        group="ops"
        id="err"
        :aria-label="t('admin.ops.board.kpi.errorRate')"
        @read="(i: number) => (readIdx = i)"
        @marker="(m) => emit('marker', m)"
      />
    </div>
    <div v-if="miss" class="ops-miss"><div class="empty"><p class="empty__t">{{ miss }}</p></div></div>
  </section>
</template>

<script setup lang="ts">
/*
 * Error rate per bucket (SLA errors / (requests − business-limited); a bucket with nothing to count breaks the line),
 * the error-rate ceiling as a threshold (the run over it in the error colour), alert marks. The read-out keeps the old
 * error trend's series as numbers: SLA errors, business-limited, upstream (429/529 apart). The head keeps the old
 * card's two ways into the error lists: client requests and upstream attempts.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AreaChart, type AreaChartData, type ChartMarker, type MorphMode, type TimeUnit } from '@/components/viz'
import type { OpsMetricThresholds } from '@/api/admin/ops'
import { fmtInt, fmtPct, overMax, upstreamCount, type OpsBucketRow } from '../utils/opsBoard'

const props = defineProps<{
  rows: OpsBucketRow[]
  times: number[]
  bucketMs: number
  labels: string[]
  unit: TimeUnit
  maxTicks: number
  markers: ChartMarker[]
  thresholds: OpsMetricThresholds | null
  mode: MorphMode
  height: number
  miss?: string | null
}>()

const emit = defineEmits<{
  (e: 'openErrorDetails', kind: 'request' | 'upstream'): void
  (e: 'marker', m: ChartMarker): void
}>()

const { t } = useI18n()
const PAD = { l: 20, r: 62, t: 16, b: 28 }
const readIdx = ref(-1)
const readAt = computed(() => (readIdx.value >= 0 && readIdx.value < props.rows.length ? readIdx.value : props.rows.length - 1))
const cur = computed(() => props.rows[readAt.value] ?? null)
const over = computed(() => overMax(cur.value?.err, props.thresholds?.request_error_rate_percent_max))
const tags = computed(() => {
  const t0 = props.times[readAt.value]
  if (t0 == null) return []
  return props.markers.filter((m) => m.ts >= t0 && m.ts < t0 + props.bucketMs).map((m) => ({ id: m.id, kind: m.kind as string, tone: m.tone, label: m.label }))
})

const chartData = computed<AreaChartData>(() => {
  const n = props.rows.length
  const max = props.thresholds?.request_error_rate_percent_max
  return {
    values: props.rows.map((r) => r.err),
    times: props.times,
    bucketMs: props.bucketMs,
    labels: props.labels,
    tickLabels: props.labels,
    unit: props.unit,
    maxTicks: props.maxTicks,
    slots: Math.max(n, 2),
    limit: Math.max(n - 1, 0),
    pin: Math.max(n - 1, 0),
    color: 'var(--ink-2)',
    threshold: max != null ? { value: max, tone: 'err', label: t('admin.ops.board.ceilingAt', { v: `${max}%` }) } : null,
    markers: props.markers,
    fmtY: (v) => `${v >= 10 ? Math.round(v) : +v.toFixed(1)}%`,
    fmtChip: (v) => `${v.toFixed(2)}%`,
    ariaLabel: t('admin.ops.board.kpi.errorRate')
  }
})
</script>
