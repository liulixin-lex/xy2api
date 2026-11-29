<template>
  <BaseDialog :show="show" :title="t('admin.accounts.usageStatistics')" width="extra-wide" @close="emit('close')">
    <div class="asm" data-test="account-stats">
      <header v-if="account" class="asm__who">
        <span class="asm__name">{{ account.name }}</span>
        <span class="asm__status"><StatusDot :tone="statusTone" />{{ statusText }}</span>
        <span class="asm__range">{{ t('admin.accounts.last30DaysUsage') }}</span>
      </header>

      <div v-if="loading && !stats" class="asm__ph" aria-busy="true">
        <span v-for="i in 3" :key="i" class="asm__ph-row"></span>
      </div>

      <template v-else-if="stats && view">
        <!-- 30 days: the totals, the daily averages and how the account ran -->
        <dl class="dkv asm__sum" data-test="account-stats-summary">
          <div>
            <dt>{{ t('admin.accounts.stats.totalCost') }}</dt>
            <dd class="num asm__big">{{ money(sum.total_cost) }}</dd>
            <dd class="asm__sub num">{{ t('usage.userBilled') }} {{ money(sum.total_user_cost) }} · {{ t('admin.accounts.stats.standardCost') }} {{ money(sum.total_standard_cost) }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.accounts.stats.totalRequests') }}</dt>
            <dd class="num asm__big">{{ full(sum.total_requests) }}</dd>
            <dd class="asm__sub num">{{ t('admin.accounts.stats.avgDailyRequests') }} {{ full(sum.avg_daily_requests) }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.accounts.stats.accumulatedTokens') }}</dt>
            <dd class="num asm__big">{{ tokens(sum.total_tokens) }}</dd>
            <dd class="asm__sub num">{{ t('admin.accounts.stats.dailyAvgTokens') }} {{ tokens(sum.avg_daily_tokens) }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.accounts.stats.avgDailyCost') }}</dt>
            <dd class="num asm__big">{{ money(sum.avg_daily_cost) }}</dd>
            <dd class="asm__sub num">{{ t('usage.userBilled') }} {{ money(sum.avg_daily_user_cost) }} · {{ t('admin.accounts.stats.basedOnActualDays', { days: sum.actual_days_used }) }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.accounts.stats.avgResponseTime') }}</dt>
            <dd class="num asm__big">{{ duration(sum.avg_duration_ms) }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.accounts.stats.daysActive') }}</dt>
            <dd class="num asm__big">{{ sum.actual_days_used }}<span class="asm__of"> / {{ sum.days }}</span></dd>
          </div>
        </dl>

        <!-- The days: one metric at a time, with its reading -->
        <section class="dsec asm__trend">
          <div class="dsec__head">
            <span class="dsec__title">{{ t('admin.accounts.stats.usageTrend') }}</span>
            <UiSegmented v-model="metric" size="sm" :options="metricOptions" :aria-label="t('admin.accountsDesk.drawer.overview.metrics')" data-test="account-stats-metric" />
          </div>
          <p class="asm__read num" aria-live="off">
            <template v-if="readIndex !== null">
              <span class="asm__t">{{ view.dates[readIndex] }}</span>
              <span v-if="!view.rows[readIndex]" class="asm__none">{{ t('admin.accountsDesk.drawer.overview.noData') }}</span>
              <template v-else-if="metric === 'cost'">
                <span>{{ t('admin.accountsDesk.drawer.overview.userCost') }} <b>{{ money(view.rows[readIndex]!.user_cost) }}</b></span>
                <span>{{ t('admin.accountsDesk.drawer.overview.accountCost') }} <b>{{ money(view.rows[readIndex]!.actual_cost) }}</b></span>
                <span>{{ t('admin.accountsDesk.drawer.overview.standard') }} <b>{{ money(view.rows[readIndex]!.cost) }}</b></span>
              </template>
              <template v-else>
                <span>{{ metricLabel(metric) }} <b>{{ metric === 'tokens' ? full(view.rows[readIndex]!.tokens) : full(view.rows[readIndex]!.requests) }}</b></span>
                <span>{{ t('admin.accountsDesk.drawer.overview.userCost') }} <b>{{ money(view.rows[readIndex]!.user_cost) }}</b></span>
              </template>
            </template>
          </p>
          <AreaChart :data="chartData" :metric="METRIC_COLOR[metric]" :mode="chartMode" :height="240" :pad="{ l: 20, r: 62, t: 16, b: 28 }" @read="onRead" />
        </section>

        <!-- Three days worth singling out -->
        <div class="asm__days">
          <section class="dsec">
            <div class="dsec__head">
              <span class="dsec__title">{{ t('admin.accounts.stats.todayOverview') }}</span>
              <span v-if="sum.today" class="dsec__read num">{{ sum.today.date }}</span>
            </div>
            <dl class="dkv" style="--dkv-cols: 2">
              <div><dt>{{ t('admin.accountsDesk.drawer.overview.accountCost') }}</dt><dd class="num">{{ money(sum.today?.cost ?? 0) }}</dd></div>
              <div><dt>{{ t('usage.userBilled') }}</dt><dd class="num">{{ money(sum.today?.user_cost ?? 0) }}</dd></div>
              <div><dt>{{ t('admin.accounts.stats.requests') }}</dt><dd class="num">{{ full(sum.today?.requests ?? 0) }}</dd></div>
              <div><dt>{{ t('admin.accounts.stats.tokens') }}</dt><dd class="num">{{ tokens(sum.today?.tokens ?? 0) }}</dd></div>
            </dl>
          </section>
          <section class="dsec">
            <div class="dsec__head">
              <span class="dsec__title">{{ t('admin.accounts.stats.highestCostDay') }}</span>
              <span class="dsec__read num">{{ sum.highest_cost_day?.label || '—' }}</span>
            </div>
            <dl class="dkv" style="--dkv-cols: 2">
              <div><dt>{{ t('admin.accountsDesk.drawer.overview.accountCost') }}</dt><dd class="num">{{ money(sum.highest_cost_day?.cost ?? 0) }}</dd></div>
              <div><dt>{{ t('usage.userBilled') }}</dt><dd class="num">{{ money(sum.highest_cost_day?.user_cost ?? 0) }}</dd></div>
              <div><dt>{{ t('admin.accounts.stats.requests') }}</dt><dd class="num">{{ full(sum.highest_cost_day?.requests ?? 0) }}</dd></div>
            </dl>
          </section>
          <section class="dsec">
            <div class="dsec__head">
              <span class="dsec__title">{{ t('admin.accounts.stats.highestRequestDay') }}</span>
              <span class="dsec__read num">{{ sum.highest_request_day?.label || '—' }}</span>
            </div>
            <dl class="dkv" style="--dkv-cols: 2">
              <div><dt>{{ t('admin.accounts.stats.requests') }}</dt><dd class="num">{{ full(sum.highest_request_day?.requests ?? 0) }}</dd></div>
              <div><dt>{{ t('admin.accountsDesk.drawer.overview.accountCost') }}</dt><dd class="num">{{ money(sum.highest_request_day?.cost ?? 0) }}</dd></div>
              <div><dt>{{ t('usage.userBilled') }}</dt><dd class="num">{{ money(sum.highest_request_day?.user_cost ?? 0) }}</dd></div>
            </dl>
          </section>
        </div>

        <!-- Where it went: models, then the inbound and upstream endpoints, by the chosen metric -->
        <section v-for="list in lists" :key="list.key" class="dsec" :data-test="`account-stats-${list.key}`">
          <div class="dsec__head">
            <span class="dsec__title">{{ list.title }}</span>
            <span class="dsec__read num">{{ t('admin.accountsDesk.drawer.overview.countTotal', { n: list.rows.length, total: compact(list.total) }) }}</span>
          </div>
          <div class="asm-rank" :style="{ '--c': `var(--m-${METRIC_COLOR[metric]})` }">
            <div v-for="row in list.rows" :key="row.name" class="asm-rank__row">
              <span class="asm-rank__nm">{{ row.name }}</span>
              <span class="asm-rank__v num">{{ compact(row.value) }}</span>
              <span class="asm-rank__s num">{{ pct(row.share) }}</span>
              <span class="asm-rank__bar"><i :style="{ transform: `scaleX(${Math.max(row.share, 0.005)})` }"></i></span>
              <span class="asm-rank__meta num">{{ row.meta }}</span>
            </div>
            <p v-if="!list.rows.length" class="asm__none">{{ t('admin.accountsDesk.drawer.overview.noData') }}</p>
          </div>
        </section>
      </template>

      <p v-else-if="!loading" class="asm__empty">{{ t('admin.accounts.stats.noData') }}</p>
    </div>

    <template #footer>
      <UiButton variant="secondary" :label="t('common.close')" @click="emit('close')" />
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
/**
 * An account's full usage statistics over 30 days ("查看统计" in the row menu, "完整统计" in the drawer): the totals and
 * daily averages, the days as an area chart with its reading (charged, with the account cost and the standard price
 * over it; or requests; or tokens), today and the highest cost and request days, then the models and the inbound and
 * upstream endpoints ranked by the same metric. The chart components (components/viz) and the drawer's overview
 * conventions (accountOverview.ts), no chart library.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import AreaChart from '@/components/viz/AreaChart.vue'
import type { AreaChartData, MorphMode, ReadHow } from '@/components/viz/types'
import { adminAPI } from '@/api/admin'
import type { Account, AccountUsageStatsResponse } from '@/types'
import { formatCompactMoney, formatCompactRequests, formatCompactTokens } from '@/utils/compactNumber'
import { DAY_MS, ENDPOINT_FIELD, METRIC_FIELD, MODEL_FIELD, OVERVIEW_METRICS, buildOverview, shares, type OverviewMetric } from './drawer/accountOverview'

const props = defineProps<{
  show: boolean
  account: Account | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const { t } = useI18n()
const DAYS = 30
const METRIC_COLOR: Record<OverviewMetric, 'request' | 'token' | 'cost'> = { requests: 'request', tokens: 'token', cost: 'cost' }

const loading = ref(false)
const stats = ref<AccountUsageStatsResponse | null>(null)
const metric = ref<OverviewMetric>('cost')
const chartMode = ref<MorphMode>('grow')
const readIndex = ref<number | null>(null)
let request = 0

async function load() {
  const account = props.account
  if (!account) return
  const own = ++request
  loading.value = true
  try {
    const answer = await adminAPI.accounts.getStats(account.id, DAYS)
    if (own === request) stats.value = answer
  } catch {
    if (own === request) stats.value = null
  } finally {
    if (own === request) loading.value = false
  }
}

watch(
  () => [props.show, props.account?.id] as const,
  ([show]) => {
    if (!show) return
    stats.value = null
    readIndex.value = null
    chartMode.value = 'grow'
    void load()
  },
  { immediate: true }
)
watch(metric, () => (chartMode.value = 'morph'))

const view = computed(() => (stats.value ? buildOverview(stats.value, DAYS) : null))
/** The account's state beside its name (the list's words; one the list has no word for is written as it comes) */
const STATUS_KEY: Record<string, string> = { active: 'active', inactive: 'inactive', disabled: 'inactive', error: 'error', expired: 'expired', rate_limited: 'rateLimited', unschedulable: 'unschedulable', temp_unschedulable: 'tempUnschedulable' }
const statusText = computed(() => {
  const status = props.account?.status ?? ''
  return STATUS_KEY[status] ? t(`admin.accounts.status.${STATUS_KEY[status]}`) : status
})
const statusTone = computed(() => (props.account?.status === 'active' ? 'ok' : props.account?.status === 'error' ? 'error' : 'off'))
const sum = computed(() => stats.value!.summary)

const metricLabel = (m: OverviewMetric) => t(`admin.accountsDesk.drawer.overview.${m === 'cost' ? 'userCost' : m}`)
const metricOptions = computed(() => OVERVIEW_METRICS.map((m) => ({ value: m, label: metricLabel(m) })))

const full = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'))
/** A real amount under one cent keeps four decimals (as the dialog always did: $0.0042, never $0.00); zero is $0.00. */
const subCent = (v: number) => v !== 0 && Math.abs(v) < 0.01
const fourPlaces = (v: number) => `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(4)}`
const money = (v: number | null | undefined) =>
  v == null ? '—' : subCent(v) ? fourPlaces(v) : `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const tokens = (v: number | null | undefined) => (v == null ? '—' : formatCompactTokens(v))
const duration = (ms: number | null | undefined) => (ms == null ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`)
const compactMoney = (v: number) => (subCent(v) ? fourPlaces(v) : formatCompactMoney(v))
const compact = (v: number | null | undefined) =>
  v == null ? '—' : metric.value === 'cost' ? compactMoney(v) : metric.value === 'tokens' ? formatCompactTokens(v) : formatCompactRequests(v)
const pct = (share: number) => {
  const p = share * 100
  return p > 0 && p < 0.1 ? '<0.1%' : `${p.toFixed(p < 10 ? 1 : 0)}%`
}

/* ---- the days ---- */
const pin = computed(() => (view.value ? Math.max(0, view.value.rows.length - 2) : 0))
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
    maxTicks: 10,
    partial: true,
    limit: v.rows.length - 1,
    pin: pin.value,
    overlays: m === 'cost' ? [{ values: values('actual_cost'), color: 'var(--ink-2)' }, { values: values('cost'), color: 'var(--m-ghost)', dash: true }] : [],
    fmtY: m === 'cost' ? axisMoney : (n: number) => (m === 'tokens' ? formatCompactTokens(n) : formatCompactRequests(n)),
    fmtChip: (n: number) => compact(n),
    ariaLabel: t('admin.accountsDesk.drawer.overview.trend', { metric: metricLabel(m) })
  }
})
function onRead(i: number, _how: ReadHow) {
  readIndex.value = i
}

/* ---- where it went ---- */
interface RankRow {
  name: string
  value: number
  share: number
  meta: string
}
function rank<T>(items: T[], name: (item: T) => string, value: (item: T) => number, meta: (item: T) => string): { rows: RankRow[]; total: number } {
  const sorted = [...items].sort((a, b) => value(b) - value(a))
  const parts = shares(sorted, value)
  return {
    rows: sorted.map((item, i) => ({ name: name(item), value: value(item), share: parts[i], meta: meta(item) })),
    total: sorted.reduce((acc, item) => acc + value(item), 0)
  }
}
const lists = computed(() => {
  const s = stats.value
  if (!s) return []
  const m = metric.value
  const models = rank(
    s.models ?? [],
    (row) => row.model,
    (row) => row[MODEL_FIELD[m]] ?? 0,
    (row) =>
      t('admin.accountsDesk.drawer.overview.rankMeta', {
        requests: full(row.requests),
        tokens: formatCompactTokens(row.total_tokens ?? 0),
        account: money(row.account_cost ?? row.actual_cost),
        standard: money(row.cost)
      })
  )
  // Every endpoint row keeps both prices, as the old tables' columns did: what it actually cost, and the standard price.
  const endpointMeta = (row: { requests: number; total_tokens: number; actual_cost: number; cost: number }) =>
    [
      `${t('admin.accounts.stats.requests')} ${full(row.requests)}`,
      `Token ${formatCompactTokens(row.total_tokens ?? 0)}`,
      `${t('admin.dashboard.actual')} ${money(row.actual_cost)}`,
      `${t('admin.dashboard.standard')} ${money(row.cost)}`
    ].join(' · ')
  const inbound = rank(s.endpoints ?? [], (row) => row.endpoint, (row) => row[ENDPOINT_FIELD[m]] ?? 0, endpointMeta)
  const upstream = rank(s.upstream_endpoints ?? [], (row) => row.endpoint, (row) => row[ENDPOINT_FIELD[m]] ?? 0, endpointMeta)
  return [
    { key: 'models', title: t('admin.accountsDesk.drawer.overview.models', { metric: m === 'cost' ? t('admin.accountsDesk.drawer.overview.accountCost') : metricLabel(m) }), ...models },
    { key: 'inbound', title: t('usage.inboundEndpoint'), ...inbound },
    { key: 'upstream', title: t('usage.upstreamEndpoint'), ...upstream }
  ]
})
</script>

<style scoped>
.asm {
  --cell-pad-x: 0px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.asm__who {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 14px;
}
.asm__name {
  font-family: var(--font-display);
  font-size: var(--fs-ui);
  font-weight: var(--fw-strong);
  color: var(--ink-1);
  overflow-wrap: anywhere;
}
.asm__status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-small);
  color: var(--ink-2);
}
.asm__range {
  font-size: var(--fs-small);
  color: var(--ink-3);
}
.asm__sum {
  --dkv-cols: 3;
}
.asm__big {
  font-size: 22px;
  font-weight: var(--fw-medium);
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}
.asm__of {
  font-size: var(--fs-small);
  color: var(--ink-3);
}
.asm__sub {
  margin-top: 4px;
  font-size: var(--fs-micro);
  color: var(--ink-3);
  overflow-wrap: anywhere;
}
.asm__trend .dsec__head {
  flex-wrap: wrap;
  justify-content: space-between;
  row-gap: 8px;
}
.asm__read {
  display: flex;
  min-height: 20px;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin: 0 0 6px;
  font-size: var(--fs-small);
  color: var(--ink-3);
}
.asm__read > span {
  white-space: nowrap;
}
.asm__read b {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.asm__t {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.asm__days {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0 24px;
}
.asm__days > .dsec {
  border-top: 0;
}
.asm-rank {
  display: flex;
  flex-direction: column;
}
.asm-rank__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 52px;
  grid-template-areas: 'nm v s' 'bar bar bar' 'meta meta meta';
  column-gap: 12px;
  row-gap: 4px;
  padding: 8px 0;
  border-top: 1px solid var(--line);
}
.asm-rank__row:first-child {
  border-top: 0;
}
.asm-rank__nm {
  grid-area: nm;
  min-width: 0;
  font-size: var(--fs-small);
  color: var(--ink-1);
  overflow-wrap: anywhere;
}
.asm-rank__v {
  grid-area: v;
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
  color: var(--ink-1);
  text-align: right;
}
.asm-rank__s {
  grid-area: s;
  font-size: var(--fs-micro);
  color: var(--ink-3);
  text-align: right;
}
.asm-rank__bar {
  grid-area: bar;
  height: 2px;
  background: var(--grid);
  overflow: hidden;
}
.asm-rank__bar > i {
  display: block;
  height: 100%;
  background: var(--c);
  transform-origin: 0 50%;
}
.asm-rank__meta {
  grid-area: meta;
  font-size: var(--fs-micro);
  color: var(--ink-3);
  overflow-wrap: anywhere;
}
.asm__none,
.asm__empty {
  margin: 0;
  padding: 8px 0;
  font-size: var(--fs-small);
  color: var(--ink-3);
}
.asm__empty {
  padding: 40px 0;
  text-align: center;
}
.asm__ph {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.asm__ph-row {
  height: 72px;
  background: var(--grid);
  opacity: 0.5;
}
@media (max-width: 820px) {
  .asm__sum {
    --dkv-cols: 2;
  }
  .asm__days {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
