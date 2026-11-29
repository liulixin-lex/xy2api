<template>
  <KpiBand
    class="ops-band"
    :cells="cells"
    :values="values"
    :roll="roll"
    columns="repeat(4, minmax(0, .75fr)) minmax(0, 1.5fr)"
    :aria-label="t('admin.ops.board.kpi.band')"
    :class="{ 'is-reading': reading }"
    data-od-id="ops-kpi-band"
  >
    <!-- QPS / TPS: the realtime window (its own, apart from the bar's range) -->
    <template v-for="k in ['qps', 'tps']" :key="`at-${k}`" #[`at-${k}`]>
      <span v-if="reading" class="num">{{ readLabel }}</span>
      <button
        v-else
        type="button"
        class="ops-kpi__rt"
        :aria-label="t('admin.ops.board.realtime.menu')"
        aria-haspopup="menu"
        :data-od-id="`ops-kpi-${k}-window`"
        @click="openRtMenu($event)"
      >
        {{ realtimeOn ? t(`admin.ops.board.realtime.${rtWindow}`) : t('admin.ops.board.realtime.off') }}
        <Icon name="chevronDown" size="xs" />
      </button>
    </template>
    <template #at-sla><span v-if="reading" class="num">{{ readLabel }}</span></template>
    <template #at-err><span v-if="reading" class="num">{{ readLabel }}</span></template>

    <template #sub-sla>
      <template v-if="reading">
        <span v-if="row && row.D != null && row.D > 0">{{ t('admin.ops.board.success') }} <b>{{ fmtInt(row.p.request_count - (row.e?.error_count_total ?? 0)) }}</b> / {{ fmtInt(row.D) }}</span>
        <span v-else>{{ t('admin.ops.board.noSlaSample') }}</span>
      </template>
      <template v-else-if="overview">
        <span>{{ t('admin.ops.board.success') }} <b>{{ fmtInt(rates.success) }}</b> / {{ fmtInt(rates.D) }}</span>
        <button type="button" class="ops-link" data-od-id="ops-kpi-sla-anomalies" @click="emit('openRequestDetails', { title: t('admin.ops.requestDetails.title'), kind: 'error' })">
          {{ t('admin.ops.board.anomalies') }} <b>{{ fmtInt(anomalies) }}</b>
        </button>
        <span v-if="thresholds?.sla_percent_min != null">{{ t('admin.ops.board.floor') }} <b>{{ thresholds.sla_percent_min }}%</b></span>
      </template>
    </template>

    <template #sub-err>
      <template v-if="reading">
        <template v-if="row?.e">
          <span>{{ t('admin.ops.board.slaErrors') }} <b>{{ fmtInt(row.e.error_count_sla) }}</b></span>
          <span>{{ t('admin.ops.board.businessLimited') }} <b>{{ fmtInt(row.e.business_limited_count) }}</b></span>
        </template>
        <span v-else>{{ t('admin.ops.board.noSample') }}</span>
      </template>
      <template v-else-if="overview">
        <button type="button" class="ops-link" data-od-id="ops-kpi-err-sla" @click="emit('openErrorDetails', 'request')">
          {{ t('admin.ops.board.slaErrors') }} <b>{{ fmtInt(overview.error_count_sla) }}</b>
        </button>
        <span>{{ t('admin.ops.board.businessLimited') }} <b>{{ fmtInt(overview.business_limited_count) }}</b></span>
        <span v-if="thresholds?.request_error_rate_percent_max != null">{{ t('admin.ops.board.ceiling') }} <b>{{ thresholds.request_error_rate_percent_max }}%</b></span>
      </template>
    </template>

    <template #sub-qps>
      <template v-if="reading">
        <span v-if="row">{{ t('admin.ops.board.requests') }} <b>{{ fmtInt(row.p.request_count) }}</b></span>
      </template>
      <template v-else>
        <span>{{ t('admin.ops.board.peak') }} <b>{{ fmtRate(realtime?.qps?.peak) }}</b></span>
        <span>{{ t('admin.ops.board.avg') }} <b>{{ fmtRate(realtime?.qps?.avg) }}</b></span>
        <button v-if="overview" type="button" class="ops-link" data-od-id="ops-kpi-qps-requests" @click="emit('openRequestDetails', { title: t('admin.ops.requestDetails.title') })">
          {{ t('admin.ops.board.windowRequests') }} <b>{{ fmtInt(overview.request_count_total) }}</b>
        </button>
        <span v-if="overview">{{ t('admin.ops.board.windowAvg') }} <b>{{ fmtRate(overview.qps?.avg) }}</b></span>
      </template>
    </template>

    <template #sub-tps>
      <template v-if="reading">
        <span v-if="row">{{ t('admin.ops.board.tokens') }} <b>{{ fmtCompact(row.p.token_consumed) }}</b></span>
      </template>
      <template v-else>
        <span>{{ t('admin.ops.board.peak') }} <b>{{ fmtCompact(realtime?.tps?.peak) }}</b></span>
        <span>{{ t('admin.ops.board.avg') }} <b>{{ fmtCompact(realtime?.tps?.avg) }}</b></span>
        <span v-if="overview">{{ t('admin.ops.board.windowTokens') }} <b>{{ fmtCompact(overview.token_consumed) }}</b></span>
        <span v-if="overview">{{ t('admin.ops.board.windowAvg') }} <b>{{ fmtCompact(overview.tps?.avg) }}</b></span>
      </template>
    </template>

    <template v-for="k in SPARK_IDS" :key="`spark-${k}`" #[`spark-${k}`]>
      <Spark :data="sparks.data[k]" :mode="sparks.mode[k]" />
    </template>

    <template #cell-health>
      <span class="kpi__lab">
        <span class="kpi__name">{{ t('admin.ops.board.kpi.health') }}</span>
        <span class="kpi__at">{{ overview ? '' : t('admin.ops.board.missing') }}</span>
      </span>
      <div class="ops-health__body">
        <button
          type="button"
          class="ops-health__gauge"
          :data-health="tone || undefined"
          :aria-label="t('admin.ops.board.health.open', { score: score ?? NO })"
          data-od-id="ops-health-dial"
          @click="emit('openHealth', 'diagnosis')"
        >
          <ArcDial :value="score" :max="100" :tone="tone" :size="116" :mode="arcMode" :aria-label="`${t('admin.ops.board.kpi.health')} ${score ?? NO}`">
            <span class="ops-health__num t-hero num">{{ score ?? NO }}</span>
          </ArcDial>
        </button>
        <div class="ops-health__list">
          <button type="button" class="ops-health__row" :data-tone="upTone" data-od-id="ops-health-upstream" @click="emit('openErrorDetails', 'upstream')">
            <span class="ops-health__k"><i class="ops-dot"></i>{{ t('admin.ops.board.health.upstreamRate') }}</span>
            <span class="ops-health__v num">{{ fmtPct(upRate) }}<small v-if="thresholds?.upstream_error_rate_percent_max != null">/ {{ thresholds.upstream_error_rate_percent_max }}%</small></span>
          </button>
          <button
            type="button"
            class="ops-health__row"
            :data-tone="ttftTone"
            data-od-id="ops-health-ttft"
            @click="emit('openHealth', 'diagnosis')"
          >
            <span class="ops-health__k"><i class="ops-dot"></i>{{ t('admin.ops.board.health.ttftP99') }}</span>
            <span class="ops-health__v num">{{ fmtDur(overview?.ttft?.p99_ms) }}<small v-if="thresholds?.ttft_p99_ms_max != null">/ {{ fmtDur(thresholds.ttft_p99_ms_max) }}</small></span>
          </button>
          <button
            type="button"
            class="ops-health__row"
            data-tone="neutral"
            data-od-id="ops-health-e2e"
            @click="emit('openRequestDetails', { title: t('admin.ops.e2eFirstOutput.detailsTitle'), kind: 'success', sort: 'e2e_first_output_desc' })"
          >
            <span class="ops-health__k"><i class="ops-dot"></i>{{ t('admin.ops.board.health.e2eP50') }}</span>
            <span class="ops-health__v num">
              {{ e2eSamples > 0 ? fmtDur(overview?.e2e_first_output?.p50_ms) : NO }}<small>{{ e2eSamples > 0 ? t('admin.ops.board.health.samples', { n: fmtCompact(e2eSamples) }) : t('admin.ops.board.noSample') }}</small>
            </span>
          </button>
          <button type="button" class="ops-health__row" :data-tone="jobs.tone" data-od-id="ops-health-jobs" @click="emit('openHealth', 'jobs')">
            <span class="ops-health__k"><i class="ops-dot"></i>{{ t('admin.ops.board.health.jobs') }}</span>
            <span class="ops-health__v num">{{ jobs.text }}</span>
          </button>
        </div>
      </div>
    </template>
  </KpiBand>

  <UiMenu v-model:open="rtMenuOpen" :anchor="rtAnchor" :items="rtItems" :aria-label="t('admin.ops.board.realtime.menu')" @select="(it) => (rtWindow = it.key as RealtimeWindow)" />
</template>

<script setup lang="ts">
/*
 * The ops board's band (prototype pages/ops.js §KPI): four reading cells — SLA, error rate, QPS, TPS — and the health
 * score. Reading cells are not tabs; they follow the shared 'ops' cursor (the bucket's value while a time chart is
 * read, the window's otherwise). QPS and TPS lead with the realtime window (its own range: 1 / 5 / 30 min or 1 h, never
 * longer than the bar's) and keep the window's totals and averages under it. Every secondary figure that had a
 * details link in the old header opens the same details from here.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import KpiBand from '@/components/ui/KpiBand.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import Icon from '@/components/icons/Icon.vue'
import { ArcDial, Spark, crosshairGroup, locate, type MorphMode, type SparkData } from '@/components/viz'
import type { KpiCellDef, MenuItem } from '@/components/ui/types'
import type { HeroParts } from '@/components/ui/heroNumber'
import { opsAPI, type OpsDashboardOverview, type OpsMetricThresholds, type OpsRealtimeTrafficSummary } from '@/api/admin/ops'
import { useAdminSettingsStore } from '@/stores'
import type { OpsRequestDetailsPreset } from './OpsRequestDetailsModal.vue'
import {
  NO,
  fmtCompact,
  fmtDur,
  fmtInt,
  fmtPct,
  fmtRate,
  healthTone,
  jobCounts,
  overMax,
  underMin,
  windowRates,
  type OpsBucketRow
} from '../utils/opsBoard'

type RealtimeWindow = '1min' | '5min' | '30min' | '1h'
type SparkId = 'sla' | 'err' | 'qps' | 'tps'

const props = defineProps<{
  overview: OpsDashboardOverview | null
  rows: OpsBucketRow[]
  times: number[]
  bucketMs: number
  labels: string[]
  thresholds: OpsMetricThresholds | null
  platform: string
  groupId: number | null
  timeRange: string
  refreshToken: number
  /** An automatic refresh: the changed figures roll */
  roll: boolean
  /** How the curves change: grow on entry, morph on a range change, none on refresh */
  mode: MorphMode
}>()

const emit = defineEmits<{
  (e: 'openRequestDetails', preset: OpsRequestDetailsPreset): void
  (e: 'openErrorDetails', kind: 'request' | 'upstream'): void
  (e: 'openHealth', tab: 'diagnosis' | 'jobs'): void
}>()

const { t } = useI18n()
const adminSettings = useAdminSettingsStore()
const SPARK_IDS: SparkId[] = ['sla', 'err', 'qps', 'tps']

/* ---------- the shared cursor ---------- */
const hover = ref(-1)
const group = crosshairGroup('ops')
const off = group.subscribe((ts) => {
  hover.value = ts == null ? -1 : locate(props.times, props.bucketMs, ts)
})
onBeforeUnmount(off)
watch(() => props.times, () => (hover.value = -1))

const reading = computed(() => hover.value >= 0 && !!props.rows[hover.value])
const row = computed(() => (reading.value ? props.rows[hover.value] : null))
const readLabel = computed(() => (reading.value ? props.labels[hover.value] ?? '' : ''))

/* ---------- realtime window ---------- */
const RT_MINUTES: Record<RealtimeWindow, number> = { '1min': 1, '5min': 5, '30min': 30, '1h': 60 }
const RANGE_MINUTES: Record<string, number> = { '5m': 5, '30m': 30, '1h': 60, '6h': 360, '24h': 1440 }
const rtWindow = ref<RealtimeWindow>('1min')
const realtime = ref<OpsRealtimeTrafficSummary | null>(null)
const realtimeOn = computed(() => adminSettings.opsRealtimeMonitoringEnabled)
const rtMenuOpen = ref(false)
const rtAnchor = ref<HTMLElement | null>(null)
const rtItems = computed<MenuItem[]>(() => {
  const cap = RANGE_MINUTES[props.timeRange] ?? 60
  return (Object.keys(RT_MINUTES) as RealtimeWindow[])
    .filter((w) => RT_MINUTES[w] <= cap)
    .map((w) => ({ key: w, label: t(`admin.ops.board.realtime.${w}`), checked: w === rtWindow.value }))
})

function openRtMenu(e: MouseEvent) {
  if (!realtimeOn.value) return
  rtAnchor.value = e.currentTarget as HTMLElement
  rtMenuOpen.value = true
}

let rtSeq = 0
async function loadRealtime() {
  if (!realtimeOn.value) {
    realtime.value = null
    return
  }
  const seq = ++rtSeq
  try {
    const res = await opsAPI.getRealtimeTrafficSummary(rtWindow.value, props.platform, props.groupId)
    if (seq !== rtSeq) return
    if (res && res.enabled === false) adminSettings.setOpsRealtimeMonitoringEnabledLocal(false)
    realtime.value = res?.summary ?? null
  } catch (err) {
    if (seq !== rtSeq) return
    console.error('[OpsKpiBand] Failed to load realtime traffic summary', err)
    realtime.value = null
  }
}

watch(
  () => props.timeRange,
  () => {
    // The realtime window stays inside the bar's range.
    rtWindow.value = '1min'
  }
)
watch(() => [rtWindow.value, props.platform, props.groupId, props.refreshToken, realtimeOn.value] as const, loadRealtime, { immediate: true })

/* ---------- figures ---------- */
const rates = computed(() => windowRates(props.overview))
const anomalies = computed(() => (props.overview ? (props.overview.request_count_sla ?? 0) - (props.overview.success_count ?? 0) : null))

const series = computed<Record<SparkId, Array<number | null>>>(() => ({
  sla: props.rows.map((r) => r.sla),
  err: props.rows.map((r) => r.err),
  qps: props.rows.map((r) => r.p.qps ?? null),
  tps: props.rows.map((r) => r.p.tps ?? null)
}))

const values = computed<Record<string, number | null>>(() => {
  if (reading.value) {
    const i = hover.value
    return { sla: series.value.sla[i], err: series.value.err[i], qps: series.value.qps[i], tps: series.value.tps[i] }
  }
  return {
    sla: rates.value.sla,
    err: rates.value.err,
    qps: realtimeOn.value ? (realtime.value?.qps?.current ?? null) : null,
    tps: realtimeOn.value ? (realtime.value?.tps?.current ?? null) : null
  }
})

const pctParts = (v: number | null | undefined): HeroParts =>
  v == null || !Number.isFinite(v) ? { pre: '', num: NO, post: '', empty: true } : { pre: '', num: v.toFixed(2), post: '%' }
const rateParts = (v: number | null | undefined): HeroParts =>
  v == null || !Number.isFinite(v) ? { pre: '', num: NO, post: '', empty: true } : { pre: '', num: fmtRate(v), post: '' }

const slaTone = computed(() => (underMin(values.value.sla, props.thresholds?.sla_percent_min) ? 'err' : null))
const errTone = computed(() => (overMax(values.value.err, props.thresholds?.request_error_rate_percent_max) ? 'err' : null))

const cells = computed<KpiCellDef[]>(() => [
  { id: 'sla', label: t('admin.ops.board.kpi.sla'), role: 'read', color: 'var(--ink-2)', format: pctParts, tone: slaTone.value },
  { id: 'err', label: t('admin.ops.board.kpi.errorRate'), role: 'read', color: 'var(--ink-2)', format: pctParts, tone: errTone.value },
  { id: 'qps', label: t('admin.ops.board.kpi.qps'), role: 'read', color: 'var(--m-request)', format: rateParts },
  { id: 'tps', label: t('admin.ops.board.kpi.tps'), role: 'read', color: 'var(--m-token)', numberKind: 'tokens' },
  { id: 'health', label: t('admin.ops.board.kpi.health'), role: 'static', key: false }
])

const SPARK_COLOR: Record<SparkId, string> = { sla: 'var(--ink-2)', err: 'var(--ink-2)', qps: 'var(--m-request)', tps: 'var(--m-token)' }
/*
 * Spark replays its mode whenever its data object is a new one. So each spark keeps its object while its values and
 * cursor stay, and a cursor-only change hands a new object with mode 'none': the sparks animate when the rows change,
 * not on every move of the shared cursor (which also kept re-reading the motion tokens from computed style).
 */
let lastSparks: Partial<Record<SparkId, SparkData>> = {}
const sparks = computed(() => {
  const n = props.rows.length
  const slots = Math.max(n, 2)
  const cursor = reading.value ? hover.value : n ? n - 1 : null
  const data = {} as Record<SparkId, SparkData>
  const mode = {} as Record<SparkId, MorphMode>
  for (const k of SPARK_IDS) {
    const values = series.value[k]
    const prev = lastSparks[k]
    if (prev && prev.values === values && prev.slots === slots) {
      data[k] = prev.cursor === cursor ? prev : { ...prev, cursor }
      mode[k] = 'none'
    } else {
      data[k] = { values, color: SPARK_COLOR[k], slots, cursor }
      mode[k] = props.mode
    }
  }
  lastSparks = data
  return { data, mode }
})

/* ---------- health ---------- */
const score = computed<number | null>(() => {
  const v = props.overview?.health_score
  return typeof v === 'number' && Number.isFinite(v) ? v : null
})
const tone = computed(() => healthTone(score.value))
const arcMode = computed<MorphMode>(() => (props.mode === 'none' ? 'none' : 'morph'))
const upRate = computed(() => (props.overview?.upstream_error_rate != null ? props.overview.upstream_error_rate * 100 : null))
const upTone = computed(() => {
  const max = props.thresholds?.upstream_error_rate_percent_max
  if (upRate.value == null || max == null) return 'neutral'
  return overMax(upRate.value, max) ? 'err' : 'ok'
})
const ttftTone = computed(() => {
  const v = props.overview?.ttft?.p99_ms
  const max = props.thresholds?.ttft_p99_ms_max
  if (v == null || max == null) return 'neutral'
  return overMax(v, max) ? 'err' : 'ok'
})
const e2eSamples = computed(() => props.overview?.e2e_first_output_sample_count ?? 0)

const jobs = computed(() => {
  const list = props.overview?.job_heartbeats
  if (!list) return { text: NO, tone: 'neutral' }
  if (!list.length) return { text: t('admin.ops.board.health.jobsNone'), tone: 'neutral' }
  const ref = props.overview?.end_time ? Date.parse(props.overview.end_time) : Date.now()
  const c = jobCounts(list, ref)
  const bad = (['fail', 'stale', 'unknown'] as const).filter((k) => c[k])
  const text = bad.length
    ? bad.map((k) => t(`admin.ops.board.health.jobState.${k}`, { n: c[k] })).join(' · ')
    : t('admin.ops.board.health.jobState.ok', { n: c.ok })
  return { text, tone: c.fail ? 'err' : c.stale ? 'warn' : c.ok ? 'ok' : 'neutral' }
})
</script>
