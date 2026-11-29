<template>
  <section class="ops-cell ops-lat" :aria-label="t('admin.ops.board.latency')" data-od-id="ops-latency">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('admin.ops.board.latency') }}</h2>
      <div class="cell-head__read ops-read">
        <template v-if="shownBucket">
          <span class="ops-read__t num">{{ shownBucket.label }}</span>
          <span class="ops-read__v num" style="color: var(--m-request-ink)">{{ fmtInt(shownBucket.count) }}</span>
          <span><b class="num">{{ total ? fmtShare((shownBucket.count ?? 0) / total) : NO }}</b></span>
        </template>
        <span v-else-if="!miss && histogram === null && !loading" class="ops-read__none">{{ t('admin.ops.board.noSample') }}</span>
      </div>
    </header>
    <div class="ops-hist">
      <Histogram
        :data="histData"
        :height="histHeight"
        :aria-label="t('admin.ops.board.latency')"
        :fmt-mark="(k: string, ms: number) => `${k} ${fmtDur(ms)}`"
        @cursor="(i: number | null) => (hoverBucket = i)"
        @click="pick"
      />
    </div>
    <table class="ops-pct" data-od-id="ops-latency-percentiles">
      <thead>
        <tr>
          <th scope="col"><span class="sr-only">{{ t('admin.ops.board.metric') }}</span></th>
          <th v-for="c in COLS" :key="c" scope="col">{{ c === 'avg' ? t('admin.ops.board.avg') : c === 'max' ? t('admin.ops.board.max') : c.toUpperCase() }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in pctRows" :key="r.key">
          <th scope="row">
            <button v-if="r.preset" type="button" class="ops-link" :data-od-id="`ops-latency-${r.key}`" @click="emit('openRequestDetails', r.preset)">{{ r.name }}</button>
            <template v-else>{{ r.name }}</template>
          </th>
          <td v-for="c in COLS" :key="c" class="num" :data-tone="r.tone?.(c) || undefined">{{ r.none ? (c === 'p50' ? t('admin.ops.board.noSample') : '') : fmtDur(r.p?.[`${c}_ms`]) }}</td>
        </tr>
      </tbody>
    </table>
    <div class="ops-lat__foot">
      <span>{{ t('admin.ops.board.success') }} <b class="num">{{ fmtInt(total) }}</b></span>
      <span>{{ t('admin.ops.board.queryMode') }} {{ t(`admin.ops.board.mode.${queryMode}`) }}</span>
      <span v-if="outputTps" class="ops-lat__speed">
        <span>{{ t('admin.ops.board.outputSpeed') }}</span>
        <span>P50 <b class="num">{{ fmt1(outputTps.p50) }}</b></span>
        <span>P10 <b class="num">{{ fmt1(outputTps.p10) }}</b></span>
        <span>P5 <b class="num">{{ fmt1(outputTps.p5) }}</b></span>
        <span>{{ t('admin.ops.board.avg') }} <b class="num">{{ fmt1(outputTps.avg) }}</b> tokens/s</span>
        <span>{{ t('admin.ops.board.health.samples', { n: fmtInt(outputTps.sample_count) }) }}</span>
      </span>
    </div>
    <div v-if="miss" class="ops-miss"><div class="empty"><p class="empty__t">{{ miss }}</p></div></div>
  </section>
</template>

<script setup lang="ts">
/*
 * Total duration (prototype pages/ops.js §lat): the fixed-bucket histogram with the window's P50–P99 marks, one bar in
 * focus (the P50 bucket until another is picked; hover previews). Under it the old cards' percentiles, written out:
 * total duration, end-to-end first output and the last attempt's first token (P50 · P90 · P95 · P99 · average · max),
 * each opening its request details; then successes, the query mode and the per-request output speed.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Histogram, type HistogramData } from '@/components/viz'
import type { OpsDashboardOverview, OpsLatencyHistogramResponse, OpsMetricThresholds, OpsPercentiles } from '@/api/admin/ops'
import type { OpsRequestDetailsPreset } from './OpsRequestDetailsModal.vue'
import { NO, fmtDur, fmtInt, fmtShare, latencyBucketOf, latencyBuckets, overMax } from '../utils/opsBoard'

type Col = 'p50' | 'p90' | 'p95' | 'p99' | 'avg' | 'max'
const COLS: Col[] = ['p50', 'p90', 'p95', 'p99', 'avg', 'max']

const props = defineProps<{
  overview: OpsDashboardOverview | null
  histogram: OpsLatencyHistogramResponse | null
  thresholds: OpsMetricThresholds | null
  queryMode: string
  loading: boolean
  histHeight: number
  miss?: string | null
}>()

const emit = defineEmits<{ (e: 'openRequestDetails', preset: OpsRequestDetailsPreset): void }>()
const { t } = useI18n()

const buckets = computed(() => latencyBuckets(props.histogram))
const total = computed(() => props.histogram?.total_requests ?? null)
const focus = ref<number | null>(null)
const hoverBucket = ref<number | null>(null)
watch(
  () => props.overview?.duration?.p50_ms,
  (p50) => {
    focus.value = latencyBucketOf(p50)
  },
  { immediate: true }
)
const shownIdx = computed(() => hoverBucket.value ?? focus.value)
const shownBucket = computed(() => (props.histogram && shownIdx.value != null ? buckets.value[shownIdx.value] : null))

function pick() {
  if (hoverBucket.value != null) focus.value = hoverBucket.value
}

const histData = computed<HistogramData>(() => {
  const d = props.overview?.duration
  const ok = !!props.histogram
  return {
    buckets: buckets.value,
    marks: ok && d ? [{ key: 'P50', ms: d.p50_ms ?? null }, { key: 'P90', ms: d.p90_ms ?? null }, { key: 'P95', ms: d.p95_ms ?? null }, { key: 'P99', ms: d.p99_ms ?? null }] : [],
    color: 'var(--m-request)',
    focus: ok ? shownIdx.value : null,
    fmtCount: (c) => fmtInt(c)
  }
})

const e2eSamples = computed(() => props.overview?.e2e_first_output_sample_count ?? 0)
const pctRows = computed<Array<{ key: string; name: string; p: OpsPercentiles | undefined; none?: boolean; tone?: (c: Col) => string | null; preset?: OpsRequestDetailsPreset }>>(() => [
  {
    key: 'duration',
    name: t('admin.ops.board.latency'),
    p: props.overview?.duration,
    preset: { title: t('admin.ops.latencyDuration'), sort: 'duration_desc' }
  },
  {
    key: 'e2e',
    name: t('admin.ops.board.e2e'),
    p: props.overview?.e2e_first_output,
    none: e2eSamples.value <= 0,
    preset: { title: t('admin.ops.e2eFirstOutput.detailsTitle'), kind: 'success', sort: 'e2e_first_output_desc' }
  },
  {
    key: 'ttft',
    name: t('admin.ops.board.ttft'),
    p: props.overview?.ttft,
    tone: (c) => (c === 'p99' && overMax(props.overview?.ttft?.p99_ms, props.thresholds?.ttft_p99_ms_max) ? 'err' : null)
  }
])

const outputTps = computed(() => props.overview?.output_tps ?? null)
const fmt1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? NO : v.toFixed(1))
</script>
