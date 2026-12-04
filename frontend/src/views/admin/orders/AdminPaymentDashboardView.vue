<template>
  <AppLayout>
    <!-- The floating bar: the period (7 / 30 / 90 days) and refresh. On a phone the closed bar shows the chosen period
         and opens to all three (the phone shell, theme/phone.css). -->
    <PageBar :stamp="barStamp" :refreshing="loading">
      <template #scope>
        <UiSegmented size="sm" :model-value="days" :options="dayOptions" :aria-label="t('payment.admin.paymentDistribution')" data-test="pay-days" @update:model-value="days = Number($event)" />
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :label="t('admin.commerceDesk.refresh')" :disabled="loading" data-test="pay-refresh" @click="loadDashboard" />
      </template>
    </PageBar>

    <UiPaper class="pd" :metric="metric === 'revenue' ? 'cost' : 'request'" data-test="pay-dashboard">
      <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
      <!-- The band: the period's revenue and orders (tabs: the chart below follows), today, the average order. -->
      <KpiBand class="pd-kpis" :cells="cells" :model-value="metric" :values="kpiValues" :aria-label="t('payment.admin.dailyRevenue')" @update:model-value="metric = $event as PayMetric">
        <template #at-revenue>{{ t('admin.payDesk.days', { n: days }) }}</template>
        <template #at-orders>{{ t('admin.payDesk.days', { n: days }) }}</template>
        <!-- Each sub line holds its line before the first answer (review 11): the band keeps its height when the
             figures arrive, so the chart and the breakdowns under it do not jump (980t load CLS). -->
        <template #sub-revenue>
          <span v-if="!stats" class="pd-hold" aria-hidden="true" data-test="pay-sub-hold">&#8203;</span>
          <span v-else-if="otherAmounts(stats.total_amount, lead)">{{ otherAmounts(stats.total_amount, lead) }}</span>
          <span v-else>{{ t('admin.payDesk.ordersN', { n: stats.total_count.toLocaleString() }) }}</span>
        </template>
        <template #sub-orders>
          <span v-if="!stats" class="pd-hold" aria-hidden="true" data-test="pay-sub-hold">&#8203;</span>
          <span v-else>{{ t('admin.payDesk.today') }} {{ stats.today_count.toLocaleString() }}</span>
        </template>
        <template #sub-today>
          <span v-if="!stats" class="pd-hold" aria-hidden="true" data-test="pay-sub-hold">&#8203;</span>
          <span v-else>{{ [t('admin.payDesk.ordersN', { n: stats.today_count.toLocaleString() }), otherAmounts(stats.today_amount, lead)].filter(Boolean).join(' · ') }}</span>
        </template>
        <template #sub-avg>
          <span v-if="stats && otherAmounts(stats.avg_amount, lead)">{{ otherAmounts(stats.avg_amount, lead) }}</span>
        </template>
      </KpiBand>

      <section class="pd-trend" :aria-label="t('payment.admin.dailyRevenue')">
        <header class="cell-head pd-trend__head">
          <div class="pd-read num" data-test="pay-read">
            <template v-if="readDay">
              <span class="pd-read__t">{{ readDay.date }}</span>
              <span class="pd-read__v">{{ metric === 'revenue' ? money(lead, readDay.amount?.[lead] ?? 0) : readDay.count.toLocaleString() }}</span>
              <span v-if="metric === 'revenue'">{{ t('admin.payDesk.ordersN', { n: readDay.count.toLocaleString() }) }}</span>
              <span v-else>{{ money(lead, readDay.amount?.[lead] ?? 0) }}</span>
              <span v-if="otherAmounts(readDay.amount, lead)">{{ otherAmounts(readDay.amount, lead) }}</span>
            </template>
          </div>
        </header>
        <div v-if="!loading && !series.length" class="pd-empty">{{ t('admin.payDesk.noData') }}</div>
        <AreaChart v-else class="pd-trend__chart" :data="chartData" :metric="metric === 'revenue' ? 'cost' : 'request'" :mode="chartMode" :height="phone ? 220 : 280" :pad="phone ? { l: 8, r: 56, t: 18, b: 28 } : { l: 20, r: 70, t: 20, b: 30 }" group="payments" @read="onRead" />
      </section>

      <div class="pd-row">
        <section class="pd-cell" data-test="pay-methods">
          <header class="cell-head"><span class="pd-cell__t">{{ t('payment.admin.paymentDistribution') }}</span></header>
          <p v-if="!stats?.payment_methods?.length" class="pd-empty pd-empty--cell">{{ t('payment.admin.noData') }}</p>
          <ul v-else class="pd-methods">
            <li v-for="method in methods" :key="method.type" class="pd-methods__row">
              <span class="pd-methods__name" data-test="pay-method-name">{{ t(paymentMethodLabelKey(method.type, true), method.type) }}</span>
              <HBar class="pd-methods__bar" :value="method.share" :max="1" :color="toneMark(categoryTone('paymentMethod', method.type))" :aria-label="t(paymentMethodLabelKey(method.type, true), method.type)" />
              <!-- Round 18 (G1): the amounts (one line per currency) and the order count are two tracks, each right-aligned
                   on one edge down the list (the rows share the list's columns). -->
              <span class="pd-methods__v num" data-test="pay-method-amounts">
                <template v-if="method.amounts.length > 2">
                  <span class="pd-methods__amt amt-paid">{{ money(...method.amounts[0]) }}</span>
                  <HelpTooltip trigger="click">
                    <template #trigger><button type="button" class="ld-link" data-test="pay-currencies">{{ t('admin.payDesk.currencies', { n: method.amounts.length }) }}</button></template>
                    <dl class="ld-kv"><template v-for="[currency, amount] in method.amounts" :key="currency"><dt>{{ currency }}</dt><dd class="ld-num">{{ money(currency, amount) }}</dd></template></dl>
                  </HelpTooltip>
                </template>
                <template v-else>
                  <span v-for="[currency, amount] in method.amounts" :key="currency" class="pd-methods__amt amt-paid">{{ money(currency, amount) }}</span>
                </template>
              </span>
              <span class="pd-methods__n num" data-test="pay-method-count">{{ t('admin.payDesk.ordersN', { n: method.count.toLocaleString() }) }}</span>
            </li>
          </ul>
        </section>
        <section class="pd-cell" data-test="pay-top-users">
          <header class="cell-head"><span class="pd-cell__t">{{ t('payment.admin.topUsers') }}</span></header>
          <p v-if="!topGroups.length" class="pd-empty pd-empty--cell">{{ t('payment.admin.noData') }}</p>
          <div v-for="group in topGroups" v-else :key="group.currency" class="pd-top">
            <p v-if="topGroups.length > 1" class="pd-top__cur">{{ group.currency }}</p>
            <RankBars :items="group.items" color="var(--m-cost)" :aria-label="t('payment.admin.topUsers')" />
          </div>
        </section>
      </div>
    </UiPaper>
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * The payment dashboard (batch 3 page guide, the chart list page after the usage page): the period in the bar, one
 * paper holding the KPI band (the period's revenue and orders as tabs choosing the chart, today and the average order
 * as readings), the daily chart with its reading line, then the payment methods (share bars) and the top payers
 * (ranked bars) side by side. Amounts come per currency: the lead currency carries the figures, the others follow.
 */
import { computed, ref, watch, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { adminPaymentAPI } from '@/api/admin/payment'
import { extractI18nErrorMessage } from '@/utils/apiError'
import { paymentMethodLabelKey } from '@/components/payment/paymentFlow'
import { categoryTone, toneMark } from '@/utils/categoryTone'
import type { DashboardStats, DailyPaymentStats } from '@/types/payment'
import type { KpiCellDef, SegmentedOption } from '@/components/ui/types'
import type { AreaChartData, MorphMode, ReadHow } from '@/components/viz/types'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import UiPaper from '@/components/ui/UiPaper.vue'
import KpiBand from '@/components/ui/KpiBand.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import AreaChart from '@/components/viz/AreaChart.vue'
import HelpTooltip from '@/components/common/HelpTooltip.vue'
import HBar from '@/components/viz/HBar.vue'
import RankBars, { type RankItem } from '@/components/viz/RankBars.vue'
import { usePhoneViewport } from '@/composables/useTableViewport'
import '@/components/admin/commerceDesk/commerceDesk.css'
import { chartGridStep, countAxis, currencies, dayStart, daySeries, money, moneyAxis, moneyChip, moneyHero, otherAmounts } from './paymentDashboard'

type PayMetric = 'revenue' | 'orders'

const { t, locale } = useI18n()
const appStore = useAppStore()
const phone = usePhoneViewport()

const DAYS_OPTIONS = [7, 30, 90] as const
const days = ref<number>(30)
const loading = ref(false)
const stats = ref<DashboardStats | null>(null)
const syncedAt = ref<number | null>(null)
const metric = ref<PayMetric>('revenue')
const chartMode = ref<MorphMode>('grow')

const dayOptions = computed<SegmentedOption<number>[]>(() => DAYS_OPTIONS.map((d) => ({ value: d, label: t('admin.payDesk.days', { n: d }) })))
const barStamp = computed(() => (syncedAt.value === null ? null : stampTime(new Date(syncedAt.value))))

// ---- The band ----
const allCurrencies = computed(() => currencies(stats.value))
const lead = computed(() => allCurrencies.value[0] ?? 'CNY')
const cells = computed<KpiCellDef[]>(() => [
  { id: 'revenue', label: t('admin.payDesk.revenue'), metric: 'cost', format: moneyHero(lead.value) },
  { id: 'orders', label: t('admin.payDesk.orders'), metric: 'request', numberKind: 'int' },
  { id: 'today', label: t('payment.admin.todayRevenue'), role: 'read', format: moneyHero(lead.value) },
  { id: 'avg', label: t('payment.admin.avgAmount'), role: 'read', format: moneyHero(lead.value) }
])
const kpiValues = computed(() => {
  const s = stats.value
  if (!s) return {}
  return {
    revenue: s.total_amount?.[lead.value] ?? 0,
    orders: s.total_count,
    today: s.today_amount?.[lead.value] ?? 0,
    avg: s.avg_amount?.[lead.value] ?? 0
  }
})

// ---- The chart: the chosen metric per day; the other currencies dashed over the revenue ----
const series = computed<DailyPaymentStats[]>(() => stats.value?.daily_series ?? [])
const chartData = computed<AreaChartData>(() => {
  const list = series.value
  const isRevenue = metric.value === 'revenue'
  const values = daySeries(list, isRevenue ? lead.value : 'count')
  const overlays = isRevenue ? allCurrencies.value.slice(1).map((c) => ({ values: daySeries(list, c), dash: true, color: 'var(--ink-3)' })) : []
  // The labels' decimals follow the grid step, so neighbouring lines never read the same (review 10 #4: cents read "$0").
  const step = chartGridStep([values, ...overlays.map((o) => o.values)])
  return {
    values,
    times: list.map((d) => dayStart(d.date)),
    bucketMs: 86400000,
    labels: list.map((d) => d.date),
    tickLabels: list.map((d) => d.date.slice(5)),
    slots: list.length,
    unit: 'day',
    maxTicks: phone.value ? 5 : 10,
    overlays,
    fmtY: (v: number) => (isRevenue ? moneyAxis(lead.value, v, locale.value, step) : countAxis(v, locale.value)),
    fmtChip: (v: number) => (isRevenue ? moneyChip(lead.value, v) : Math.round(v).toLocaleString()),
    ariaLabel: t('payment.admin.dailyRevenue')
  }
})
const readIdx = ref(-1)
const onRead = (i: number, _how: ReadHow) => {
  readIdx.value = i
}
const readDay = computed(() => series.value[readIdx.value >= 0 ? readIdx.value : series.value.length - 1] ?? null)
watch(metric, () => (chartMode.value = 'morph'))

// ---- The breakdowns ----
const methods = computed(() => {
  const list = stats.value?.payment_methods ?? []
  const total = list.reduce((sum, m) => sum + m.count, 0) || 1
  return [...list]
    .sort((a, b) => b.count - a.count)
    .map((m) => ({ type: m.type, count: m.count, share: m.count / total, amounts: Object.entries(m.amount || {}).sort(([a], [b]) => a.localeCompare(b)) }))
})
/** A method's bar in its hue (the same as its tag on the orders and rebates); an unknown method in neutral ink. */
const topGroups = computed(() =>
  Object.entries(stats.value?.top_users ?? {})
    .filter(([, users]) => users.length > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, users]) => ({
      currency,
      items: users.map<RankItem>((user) => ({ id: user.user_id, label: user.email, value: user.amount, display: money(currency, user.amount) }))
    }))
)

// Only the latest period's answer is written: one that comes back after the period changed again is dropped.
let dashboardSeq = 0
async function loadDashboard() {
  const mine = ++dashboardSeq
  loading.value = true
  try {
    const res = await adminPaymentAPI.getDashboard(days.value)
    if (mine !== dashboardSeq) return
    stats.value = res.data
    syncedAt.value = Date.now()
    readIdx.value = -1
  } catch (err: unknown) {
    if (mine !== dashboardSeq) return
    appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
  } finally {
    if (mine === dashboardSeq) loading.value = false
  }
}

watch(days, () => {
  chartMode.value = 'morph'
  void loadDashboard()
})
onMounted(() => loadDashboard())
</script>

<style scoped>
.pd {
  position: relative;
  container-type: inline-size;
}
.pd-trend {
  border-top: 1px solid var(--line);
}
.pd-trend__head {
  min-height: 50px;
}
.pd-read {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 16px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.pd-read__t {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.pd-read__v {
  color: var(--ink-1);
  font-size: var(--fs-ui);
  font-weight: var(--fw-strong);
}
.pd-trend__chart {
  padding: 0 0 8px;
}
.pd-empty {
  display: grid;
  min-height: 220px;
  place-items: center;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.pd-empty--cell {
  min-height: 140px;
  margin: 0;
}
.pd-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  border-top: 1px solid var(--line);
}
.pd-cell {
  min-width: 0;
  padding-bottom: 16px;
}
.pd-cell + .pd-cell {
  border-left: 1px solid var(--line);
}
.pd-cell__t {
  color: var(--ink-2);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
}
.pd-methods {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) max-content max-content;
  column-gap: 16px;
  margin: 0;
  padding: 4px var(--cell-pad-x) 0;
  list-style: none;
}
/* Each row on the list's four tracks (subgrid), so the amounts and the counts line up down the list. */
.pd-methods__row {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: center;
  min-height: 44px;
  padding: 6px 0;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-small);
}
.pd-methods__row:last-child {
  border-bottom: 0;
}
/* The method's share bar in its hue (utils/categoryTone.ts: Alipay sky, WeChat green, Stripe indigo …); its name beside the
   bar in the body ink (round 11 D1: the name in the same hue said the method twice on one line). */
.pd-methods__name {
  justify-self: start;
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.pd-methods__v {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  color: var(--ink-1);
}
.pd-methods__n {
  justify-self: end;
  color: var(--ink-3);
  font-size: var(--fs-small);
  white-space: nowrap;
}
.pd-top {
  padding: 4px var(--cell-pad-x) 0;
}
.pd-top__cur {
  margin: 8px 0 4px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  letter-spacing: 0.06em;
}
@media (max-width: 1023px) {
  .pd-row {
    grid-template-columns: minmax(0, 1fr);
  }
  .pd-cell + .pd-cell {
    border-top: 1px solid var(--line);
    border-left: 0;
  }
}
/* The band: each cell at least as wide as its figure (a nine-figure revenue keeps every digit and its cents), the room
   left shared; four across while the paper holds them, two by two, then one under another. No sparklines here, so
   no air under the figures either. */
.pd :deep(.pd-kpis) {
  grid-template-columns: repeat(4, minmax(max-content, 1fr)) !important;
}
@container (max-width: 1119px) {
  .pd :deep(.pd-kpis) {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  }
}
@container (max-width: 559px) {
  .pd :deep(.pd-kpis) {
    grid-template-columns: minmax(0, 1fr) !important;
  }
}
</style>
