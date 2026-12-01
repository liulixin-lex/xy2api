<template>
  <div class="ad-ov" data-test="drawer-overview">
    <div class="ad-ov__bar">
      <UiSegmented v-model="days" size="sm" :options="DAY_OPTIONS" :aria-label="t('admin.accountsDesk.drawer.overview.daysLabel')" data-test="overview-days" />
      <span class="ad-ov__read num" aria-live="off">
        <template v-if="view && readIndex !== null">
          <span class="ad-ov__t">{{ view.dates[readIndex] }}</span>
          <span v-if="readIndex === view.rows.length - 1" class="ad-tag">{{ t('admin.accountsDesk.drawer.overview.inProgress') }}</span>
          <span v-if="!view.rows[readIndex]" class="ad-ov__none">{{ t('admin.accountsDesk.drawer.overview.noData') }}</span>
          <template v-else-if="metric === 'cost'">
            <span><i class="ad-key"></i>{{ t('admin.accountsDesk.drawer.overview.userCost') }} <b>{{ money(view.rows[readIndex]!.user_cost) }}</b></span>
            <span><i class="ad-key ad-key--line"></i>{{ t('admin.accountsDesk.drawer.overview.accountCost') }} <b>{{ money(view.rows[readIndex]!.actual_cost) }}</b></span>
            <span><i class="ad-key ad-key--ghost"></i>{{ t('admin.accountsDesk.drawer.overview.standard') }} <b>{{ money(view.rows[readIndex]!.cost) }}</b></span>
          </template>
          <span v-else>{{ metricLabel(metric) }} <b :style="{ color: `var(--m-${METRIC_COLOR[metric]}-ink)` }">{{ fullOf(metric, view.rows[readIndex]![METRIC_FIELD[metric]]) }}</b></span>
        </template>
      </span>
    </div>

    <p v-if="error" class="ad-empty">
      {{ t('admin.accountsDesk.drawer.overview.loadFailed') }}
      <button type="button" class="ad-link" @click="load">{{ t('admin.accountsDesk.drawer.overview.retry') }}</button>
    </p>
    <template v-else>
      <div class="ad-kpis" role="tablist" :aria-label="t('admin.accountsDesk.drawer.overview.metrics')" @keydown="onKpiKey">
        <button
          v-for="m in OVERVIEW_METRICS"
          :key="m"
          type="button"
          role="tab"
          class="ad-kpi"
          :aria-selected="m === metric ? 'true' : 'false'"
          :tabindex="m === metric ? 0 : -1"
          :data-m="m"
          :style="{ '--c': `var(--m-${METRIC_COLOR[m]})` }"
          @click="metric = m"
        >
          <span class="ad-kpi__lab"><i class="ad-kpi__key kpi__key--tile"><Icon :name="KPI_METRIC_ICON[METRIC_COLOR[m]]" size="xs" :stroke-width="2" /></i><span>{{ metricLabel(m) }}</span><span class="ad-kpi__at num">{{ hoverIndex !== null && view ? view.labels[hoverIndex] : '' }}</span></span>
          <span class="ad-kpi__v t-num2 num"><NumberRoll :value="kpiValue(m)" :kind="HERO_KIND[m]" /></span>
          <span class="ad-kpi__sub num">
            <template v-if="m === 'cost'">
              <span>{{ t('admin.accountsDesk.drawer.overview.accountCost') }} <b>{{ money(kpiSub('actual_cost')) }}</b></span>
              <span>{{ t('admin.accountsDesk.drawer.overview.standard') }} <b>{{ money(kpiSub('cost')) }}</b></span>
            </template>
            <template v-else-if="hoverIndex === null && view">
              <span>{{ t('admin.accountsDesk.drawer.overview.dailyAvg') }} <b>{{ compactOf(m, view.active ? (view.sums[METRIC_FIELD[m]] ?? 0) / view.active : null) }}</b></span>
              <span>{{ t('admin.accountsDesk.drawer.overview.activeDays', { n: view.active }) }}</span>
            </template>
          </span>
          <span class="ad-kpi__sp"><Spark v-if="view" :data="sparkData(m)" :cursor="hoverIndex ?? pin" :metric="METRIC_COLOR[m]" :mode="sparkMode" :pad="0" /></span>
        </button>
      </div>
      <div class="ad-chart">
        <AreaChart v-if="view" :data="chartData" :metric="METRIC_COLOR[metric]" :mode="chartMode" :height="220" :pad="{ l: 20, r: 60, t: 16, b: 28 }" @read="onRead" @cursor="onCursor" />
        <div v-else class="ad-chart__ph" aria-hidden="true"></div>
      </div>

      <div v-if="stats" class="dsec">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.accountsDesk.drawer.overview.today') }}</span>
          <span v-if="stats.summary.today" class="dsec__read num">{{ stats.summary.today.date }}</span>
        </div>
        <dl class="dkv" style="--dkv-cols: 4">
          <!-- Round 10: each figure in its metric's or amount's ink, as the table's today cell. -->
          <div><dt>{{ t('admin.accountsDesk.drawer.overview.requests') }}</dt><dd class="num ad-today" data-key="requests">{{ full(today?.requests) }}</dd></div>
          <div><dt>{{ t('admin.accountsDesk.drawer.overview.tokens') }}</dt><dd class="num ad-today" data-key="tokens">{{ full(today?.tokens) }}</dd></div>
          <div><dt>{{ t('admin.accountsDesk.drawer.overview.userCost') }}</dt><dd class="num ad-today" data-key="user_cost">{{ money(today?.user_cost) }}</dd></div>
          <div><dt>{{ t('admin.accountsDesk.drawer.overview.accountCost') }}</dt><dd class="num ad-today" data-key="cost">{{ money(today?.cost) }}</dd></div>
        </dl>
      </div>

      <div v-if="stats" class="dsec ad-models">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.accountsDesk.drawer.overview.models', { metric: metric === 'cost' ? t('admin.accountsDesk.drawer.overview.accountCost') : metricLabel(metric) }) }}</span>
          <span class="dsec__read num">{{ t('admin.accountsDesk.drawer.overview.countTotal', { n: models.length, total: compactOf(metric, modelTotal) }) }}</span>
        </div>
        <div class="ad-rank" :style="{ '--c': `var(--m-${METRIC_COLOR[metric]})` }">
          <div v-for="(row, i) in models" :key="row.model" class="ad-rank__row">
            <span class="ad-rank__nm">{{ row.model }}</span>
            <span class="ad-rank__v num">{{ compactOf(metric, row[MODEL_FIELD[metric]]) }}</span>
            <span class="ad-rank__s num">{{ pct(modelShares[i]) }}</span>
            <span class="ad-rank__bar"><i :style="{ transform: `scaleX(${Math.max(modelShares[i], 0.005)})` }"></i></span>
            <span class="ad-rank__meta num">{{ t('admin.accountsDesk.drawer.overview.rankMeta', { requests: full(row.requests), tokens: compactOf('tokens', row.total_tokens), account: money(row.account_cost ?? row.actual_cost), standard: money(row.cost) }) }}</span>
          </div>
          <p v-if="!models.length" class="ad-empty">{{ t('admin.accountsDesk.drawer.overview.noData') }}</p>
        </div>
      </div>

      <div v-if="stats" class="dsec ad-eps">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.accountsDesk.drawer.overview.endpoints') }}</span>
          <span class="dsec__read">{{ t('admin.accountsDesk.drawer.overview.upstream') }} <b>{{ upstream || '—' }}</b></span>
        </div>
        <div class="ad-rank" :style="{ '--c': `var(--m-${METRIC_COLOR[metric]})` }">
          <div v-for="(row, i) in endpoints" :key="row.endpoint" class="ad-rank__row">
            <span class="ad-rank__nm">{{ row.endpoint }}</span>
            <span class="ad-rank__v num">{{ compactOf(metric, row[ENDPOINT_FIELD[metric]]) }}</span>
            <span class="ad-rank__s num">{{ pct(endpointShares[i]) }}</span>
            <span class="ad-rank__bar"><i :style="{ transform: `scaleX(${Math.max(endpointShares[i], 0.005)})` }"></i></span>
          </div>
          <p v-if="!endpoints.length" class="ad-empty">{{ t('admin.accountsDesk.drawer.overview.noData') }}</p>
        </div>
      </div>
      <div class="dsec ad-acts">
        <button type="button" class="btn btn--ghost btn--sm" data-test="overview-full-stats" @click="emit('full-stats')">
          <Icon name="chartBar" size="sm" />{{ t('admin.accountsDesk.drawer.overview.allStats') }}
        </button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * The account drawer's overview (prototype §抽屉 概览): 7 / 30 / 90 days (30 by default, each asked for on its own),
 * three metric cells (requests, tokens, charged) that are tabs for the chart, the selected one's area chart with the
 * account cost and the standard price over it for "charged", today's figures, then the models and the inbound endpoints
 * over the same days. The chart's reading goes on the bar above; pointing at a day writes that day into the cells.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import Icon from '@/components/icons/Icon.vue'
import NumberRoll from '@/components/ui/NumberRoll.vue'
import { KPI_METRIC_ICON } from '@/components/ui/types'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import AreaChart from '@/components/viz/AreaChart.vue'
import Spark from '@/components/viz/Spark.vue'
import type { AreaChartData, MorphMode, ReadHow, SparkData } from '@/components/viz/types'
import type { AccountUsageStatsResponse } from '@/types'
import { formatCompactMoney, formatCompactRequests, formatCompactTokens } from '@/utils/compactNumber'
import { DAY_MS, ENDPOINT_FIELD, METRIC_FIELD, MODEL_FIELD, OVERVIEW_METRICS, buildOverview, shares, type OverviewMetric } from './accountOverview'

const props = defineProps<{ accountId: number }>()
const emit = defineEmits<{ 'full-stats': [] }>()
const { t } = useI18n()

const DAY_OPTIONS = [7, 30, 90].map((n) => ({ value: n, label: t('admin.accountsDesk.drawer.overview.days', { n }) }))
const METRIC_COLOR: Record<OverviewMetric, 'request' | 'token' | 'cost'> = { requests: 'request', tokens: 'token', cost: 'cost' }
const HERO_KIND: Record<OverviewMetric, 'requests' | 'tokens' | 'money'> = { requests: 'requests', tokens: 'tokens', cost: 'money' }

const days = ref(30)
const metric = ref<OverviewMetric>('cost')
const stats = ref<AccountUsageStatsResponse | null>(null)
const error = ref(false)
const chartMode = ref<MorphMode>('grow')
const sparkMode = ref<MorphMode>('grow')
const hoverIndex = ref<number | null>(null)
const readIndex = ref<number | null>(null)
let request = 0

/** When the shown answer was asked for: its range ends on that day. */
let askedAt = Date.now()
async function load() {
  const id = props.accountId
  const own = ++request
  const at = Date.now()
  error.value = false
  try {
    const answer = await adminAPI.accounts.getStats(id, days.value)
    if (own !== request) return
    askedAt = at
    stats.value = answer
  } catch {
    if (own === request) error.value = true
  }
}
watch(() => props.accountId, () => {
  stats.value = null
  chartMode.value = 'grow'
  sparkMode.value = 'grow'
  void load()
}, { immediate: true })
watch(days, () => {
  chartMode.value = 'morph'
  sparkMode.value = 'morph'
  void load()
})
watch(metric, () => {
  chartMode.value = 'morph'
  sparkMode.value = 'none'
})
onBeforeUnmount(() => {
  request++
})

const view = computed(() => (stats.value ? buildOverview(stats.value, days.value, askedAt) : null))
const today = computed(() => stats.value?.summary.today ?? null)

const metricLabel = (m: OverviewMetric) => t(`admin.accountsDesk.drawer.overview.${m === 'cost' ? 'userCost' : m}`)
const full = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'))
const money = (v: number | null | undefined) => (v == null ? '—' : `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const compactOf = (m: OverviewMetric, v: number | null | undefined) =>
  v == null ? '—' : m === 'cost' ? formatCompactMoney(v) : m === 'tokens' ? formatCompactTokens(v) : formatCompactRequests(v)
const fullOf = (m: OverviewMetric, v: number | null | undefined) => (m === 'cost' ? money(v) : full(v))
const pct = (share: number) => {
  const p = share * 100
  return p > 0 && p < 0.1 ? '<0.1%' : `${p.toFixed(p < 10 ? 1 : 0)}%`
}

/** The cell's figure: the pointed day's, else the range's sum. */
const kpiValue = (m: OverviewMetric) => {
  const v = view.value
  if (!v) return null
  if (hoverIndex.value !== null) return v.rows[hoverIndex.value]?.[METRIC_FIELD[m]] ?? null
  return v.sums[METRIC_FIELD[m]]
}
const kpiSub = (field: 'actual_cost' | 'cost') => {
  const v = view.value
  if (!v) return null
  if (hoverIndex.value !== null) return v.rows[hoverIndex.value]?.[field] ?? null
  return v.sums[field]
}

const pin = computed(() => (view.value ? Math.max(0, view.value.rows.length - (view.value.partial ? 2 : 1)) : 0))
const sparkData = (m: OverviewMetric): SparkData => {
  const v = view.value!
  return {
    values: v.rows.map((row) => (row ? row[METRIC_FIELD[m]] : null)),
    slots: v.rows.length,
    partial: v.partial
  }
}
const axisMoney = (v: number) => (v >= 1000 ? formatCompactMoney(v) : `$${v >= 10 ? Math.round(v) : v.toFixed(1)}`)
const chartData = computed<AreaChartData>(() => {
  const v = view.value!
  const m = metric.value
  const values = (field: 'requests' | 'tokens' | 'user_cost' | 'actual_cost' | 'cost') => v.rows.map((row) => (row ? row[field] : null))
  return {
    values: values(METRIC_FIELD[m]),
    times: v.times,
    bucketMs: DAY_MS,
    labels: v.labels,
    unit: 'day',
    slots: v.rows.length,
    maxTicks: 8,
    partial: v.partial,
    limit: v.rows.length - 1,
    pin: pin.value,
    overlays: m === 'cost' ? [{ values: values('actual_cost'), color: 'var(--ink-2)' }, { values: values('cost'), color: 'var(--m-ghost)', dash: true }] : [],
    fmtY: m === 'cost' ? axisMoney : (n: number) => (m === 'tokens' ? formatCompactTokens(n) : formatCompactRequests(n)),
    fmtChip: (n: number) => compactOf(m, n),
    ariaLabel: t('admin.accountsDesk.drawer.overview.trend', { metric: metricLabel(m) })
  }
})

function onRead(i: number, how: ReadHow) {
  readIndex.value = i
  hoverIndex.value = how === 'pointer' ? i : null
}
function onCursor(i: number | null) {
  if (i === null) hoverIndex.value = null
}

function onKpiKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  const i = OVERVIEW_METRICS.indexOf(metric.value)
  const next = OVERVIEW_METRICS[(i + (event.key === 'ArrowLeft' ? -1 : 1) + OVERVIEW_METRICS.length) % OVERVIEW_METRICS.length]
  metric.value = next
  ;(event.currentTarget as HTMLElement).querySelector<HTMLElement>(`.ad-kpi[data-m="${next}"]`)?.focus()
}

const models = computed(() => {
  const field = MODEL_FIELD[metric.value]
  return [...(stats.value?.models ?? [])].sort((a, b) => (b[field] ?? 0) - (a[field] ?? 0))
})
const modelShares = computed(() => shares(models.value, (row) => row[MODEL_FIELD[metric.value]] ?? 0))
const modelTotal = computed(() => models.value.reduce((sum, row) => sum + (row[MODEL_FIELD[metric.value]] ?? 0), 0))
const endpoints = computed(() => {
  const field = ENDPOINT_FIELD[metric.value]
  return [...(stats.value?.endpoints ?? [])].sort((a, b) => (b[field] ?? 0) - (a[field] ?? 0))
})
const endpointShares = computed(() => shares(endpoints.value, (row) => row[ENDPOINT_FIELD[metric.value]] ?? 0))
const upstream = computed(() => (stats.value?.upstream_endpoints ?? []).map((row) => row.endpoint).join('、'))
</script>

<style scoped>
.ad-ov__bar {
  display: flex;
  min-height: 36px;
  align-items: center;
  gap: 14px;
  padding: 10px var(--cell-pad-x);
}
.ad-ov__read {
  display: flex;
  min-width: 0;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 14px;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.ad-ov__read > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.ad-ov__read b {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.ad-ov__t {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.ad-ov__none {
  color: var(--ink-3);
}
.ad-tag {
  padding: 0 4px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-ctl);
  color: var(--ink-3);
  font-size: var(--fs-micro);
  line-height: 16px;
}
.ad-key {
  display: inline-block;
  width: 12px;
  height: 0;
  border-top: 2px solid var(--m-cost);
}
.ad-key--line {
  border-top: 1.5px solid var(--ink-2);
}
.ad-key--ghost {
  border-top: 1.25px dashed var(--m-ghost);
}
.ad-kpis {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-top: 1px solid var(--line);
}
.ad-kpi {
  all: unset;
  box-sizing: border-box;
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 124px;
  flex-direction: column;
  padding: 12px 16px 0;
  overflow: hidden;
  border-right: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  background: var(--surface-raised);
  cursor: pointer;
  transition: background-color var(--motion-base) var(--ease-out);
}
.ad-kpi:first-child {
  padding-left: var(--cell-pad-x);
}
.ad-kpi:last-child {
  border-right: 0;
}
.ad-kpi:hover:not([aria-selected='true']) {
  background: color-mix(in oklab, var(--surface-raised) 50%, var(--surface-base));
}
.ad-kpi[aria-selected='true'] {
  border-bottom-color: transparent;
  background: var(--surface-elevated);
}
.ad-kpi::after {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: 2px;
  background: transparent;
}
.ad-kpi[aria-selected='true']::after {
  background: var(--c);
}
.ad-kpi:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
.ad-kpi__lab {
  display: flex;
  height: 18px;
  align-items: center;
  gap: 8px;
  color: var(--ink-2);
  font-size: var(--fs-small);
  white-space: nowrap;
}
.ad-kpi__key {
  flex: none;
}
.ad-kpi__at {
  margin-left: auto;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.ad-kpi__v {
  margin-top: 8px;
  color: var(--ink-2);
  white-space: nowrap;
}
.ad-kpi[aria-selected='true'] .ad-kpi__v {
  color: var(--ink-1);
}
.ad-kpi__sub {
  display: flex;
  min-height: 16px;
  flex-wrap: wrap;
  gap: 2px 12px;
  margin-top: 6px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  line-height: 16px;
}
.ad-kpi__sub b {
  color: var(--ink-2);
  font-weight: var(--fw-medium);
}
/* 30px of curve under an 8px gap (content-box: the page's border-box would leave 22px), the spark filling it: its own
   44px would run past the cell's bottom, which clips it. */
.ad-kpi__sp {
  display: block;
  box-sizing: content-box;
  height: 30px;
  margin: auto -16px 0;
  padding-top: 8px;
  opacity: 0.6;
  transition: opacity var(--motion-base) var(--ease-out);
}
.ad-kpi__sp > :deep(.xy-spark) {
  height: 100%;
}
.ad-kpi:first-child .ad-kpi__sp {
  margin-left: calc(-1 * var(--cell-pad-x));
}
.ad-kpi[aria-selected='true'] .ad-kpi__sp {
  opacity: 1;
}
.ad-chart {
  padding: 6px 0 4px;
}
.ad-chart__ph {
  height: 220px;
}
.ad-empty {
  margin: 8px var(--cell-pad-x);
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.ad-link {
  margin-left: 8px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent-ink);
  cursor: pointer;
}
.ad-link:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.ad-rank {
  display: flex;
  flex-direction: column;
}
.ad-rank .ad-empty {
  margin: 4px 0 8px;
}
.ad-rank__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 52px;
  grid-template-rows: auto 2px auto;
  column-gap: 12px;
  row-gap: 5px;
  padding: 9px 0;
  border-top: 1px solid var(--line);
}
.ad-rank__row:first-child {
  padding-top: 2px;
  border-top: 0;
}
.ad-rank__nm {
  min-width: 0;
  color: var(--ink-1);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.ad-rank__v {
  color: var(--ink-1);
  font-size: var(--fs-small);
  text-align: right;
}
.ad-rank__s {
  color: var(--ink-3);
  font-size: var(--fs-micro);
  text-align: right;
}
.ad-rank__bar {
  position: relative;
  grid-column: 1 / -1;
  overflow: hidden;
  background: var(--grid);
}
.ad-rank__bar i {
  position: absolute;
  inset: 0;
  background: var(--c);
  transform-origin: left center;
}
.ad-rank__meta {
  grid-column: 1 / -1;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.ad-models .scope-tag {
  margin-left: 2px;
}
.ad-acts {
  display: flex;
  justify-content: flex-start;
}
.ad-today[data-key='requests'] {
  color: var(--m-request-ink);
}
.ad-today[data-key='tokens'] {
  color: var(--m-token-ink);
}
.ad-today[data-key='user_cost'] {
  color: var(--amt-paid);
}
.ad-today[data-key='cost'] {
  color: var(--amt-account);
}
</style>
