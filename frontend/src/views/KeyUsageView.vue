<template>
  <div class="kq">
    <AmbientBackdrop />
    <header class="kq-top">
      <router-link to="/home" class="kq-brand">
        <img :src="siteLogo || '/logo.svg'" alt="" class="kq-brand__logo" />
        <span class="kq-brand__name">{{ siteName }}</span>
      </router-link>
      <div class="kq-top__tools">
        <LocaleSwitcher />
        <a v-if="docUrl" :href="docUrl" target="_blank" rel="noopener noreferrer" class="kq-icon" :title="t('home.viewDocs')" :aria-label="t('home.viewDocs')">
          <Icon name="book" size="sm" />
        </a>
        <button type="button" class="kq-icon" :title="isDark ? t('home.switchToLight') : t('home.switchToDark')" :aria-label="isDark ? t('home.switchToLight') : t('home.switchToDark')" @click="toggleTheme">
          <Icon :name="isDark ? 'sun' : 'moon'" size="sm" />
        </button>
      </div>
    </header>

    <main class="kq-main">
      <h1 class="kq-title">{{ t('keyUsage.title') }}</h1>

      <!-- The key: kept in the page only (the lock says so), shown or hidden, Enter or the button asks. -->
      <div class="kq-search" :class="{ 'has-error': !!error }">
        <span class="kq-search__lock" tabindex="0" v-tip="t('keyUsage.privacyNote')" :aria-label="t('keyUsage.privacyNote')"><Icon name="lock" size="sm" /></span>
        <input
          v-model="apiKey"
          :type="keyVisible ? 'text' : 'password'"
          :placeholder="t('keyUsage.placeholder')"
          :aria-label="t('keyUsage.placeholder')"
          :aria-invalid="error ? 'true' : undefined"
          aria-describedby="kq-error"
          autocomplete="off"
          spellcheck="false"
          class="kq-search__in"
          data-testid="kq-key"
          @keydown.enter="queryKey"
          @input="error = ''"
        />
        <button type="button" class="kq-search__eye" :aria-label="keyVisible ? t('userInsight.keyUsage.hideKey') : t('userInsight.keyUsage.showKey')" :aria-pressed="keyVisible ? 'true' : 'false'" @click="keyVisible = !keyVisible">
          <Icon :name="keyVisible ? 'eyeOff' : 'eye'" size="sm" />
        </button>
        <button type="button" class="btn btn--primary kq-search__go" :disabled="isQuerying" data-testid="kq-query" @click="queryKey">
          {{ isQuerying ? t('keyUsage.querying') : t('keyUsage.query') }}
        </button>
      </div>
      <p id="kq-error" class="kq-err" role="alert">{{ error }}</p>

      <template v-if="showResults">
        <div v-if="showLoading" class="kq-wait" role="status" :aria-label="t('keyUsage.querying')"><i></i></div>

        <template v-else-if="resultData">
          <!-- The key's state, then the range the model list reads. -->
          <div class="kq-bar">
            <span v-if="statusInfo" class="kq-state" data-testid="kq-state">
              <StatusDot :tone="statusInfo.tone" />
              <b>{{ statusInfo.label }}</b>
              <span>{{ statusInfo.statusText }}</span>
            </span>
            <span class="kq-bar__sp"></span>
            <UiSegmented :model-value="currentRange" :options="rangeOptions" size="sm" :aria-label="t('keyUsage.dateRange')" data-testid="kq-range" @update:model-value="setDateRange($event as DateRangeKey)" />
            <span v-if="currentRange === 'custom'" class="kq-custom">
              <input v-model="customStartDate" type="date" class="kq-date" :aria-label="t('admin.insight.range.from')" />
              <span aria-hidden="true">–</span>
              <input v-model="customEndDate" type="date" class="kq-date" :aria-label="t('admin.insight.range.to')" />
              <button type="button" class="btn btn--secondary btn--sm" :disabled="!customStartDate || !customEndDate" @click="queryKey">{{ t('keyUsage.apply') }}</button>
            </span>
          </div>

          <UiPaper class="kq-paper" :metric="m.token" data-testid="kq-paper">
            <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
            <KpiBand
              class="kq-kpis"
              :cells="cells"
              :model-value="metric"
              :values="kpiValues"
              :aria-label="t('admin.insight.kpi.metrics')"
              columns="repeat(3, minmax(0, 1fr)) minmax(0, 1.5fr)"
              @update:model-value="metric = $event as InsightMetric"
            >
              <template v-for="id in METRIC_ORDER" :key="`at-${id}`" #[`at-${id}`]>{{ daysText }}</template>
              <template v-for="id in METRIC_ORDER" :key="`sub-${id}`" #[`sub-${id}`]>
                <span>{{ t('keyUsage.dateRangeToday') }} <b>{{ fig(usage?.today, id) }}</b></span>
                <span>{{ t('userInsight.keyUsage.allTime') }} <b>{{ fig(usage?.total, id) }}</b></span>
              </template>
              <template v-for="id in METRIC_ORDER" :key="`spark-${id}`" #[`spark-${id}`]>
                <Spark :data="{ values: series(id), slots: view.times.length, color: METRICS[id].color }" :cursor="view.pin" mode="none" />
              </template>
              <template #sub-left>
                <span>{{ t('keyUsage.rpmTpm') }} <b>{{ usage?.rpm || 0 }} / {{ usage?.tpm || 0 }}</b></span>
                <span>{{ t('keyUsage.avgDuration') }} <b>{{ avgDur }}</b></span>
              </template>
            </KpiBand>

            <div class="kq-row">
              <section class="kq-cell kq-trend" :aria-label="t('keyUsage.dailyDetail')">
                <header class="cell-head">
                  <div class="cell-head__read" data-testid="kq-read">
                    <template v-if="readRow">
                      <span class="num kq-read__t">{{ labels.full[readIdx] }}</span>
                      <b class="num" :style="{ color: m.ink }">{{ full(readRow[m.field], m.kind) }}</b>
                      <span v-if="m.id === 'cost'">{{ t('admin.insight.read.standard') }} <b class="num">{{ full(readRow.cost, 'money') }}</b></span>
                      <span v-else-if="m.id === 'tokens'">{{ t('admin.insight.read.input') }} <b class="num">{{ compact(readRow.input_tokens, 'tokens') }}</b> {{ t('admin.insight.read.output') }} <b class="num">{{ compact(readRow.output_tokens, 'tokens') }}</b></span>
                    </template>
                  </div>
                  <span class="cell-head__spacer"></span>
                  <UiSegmented :model-value="dailyUsageDays" :options="dailyUsageOptions" size="sm" :aria-label="t('keyUsage.dailyDetail')" data-testid="kq-days" @update:model-value="setDailyUsageDays($event as 7 | 30 | 90)" />
                </header>
                <AreaChart
                  v-if="showDailyUsage"
                  :data="trendData"
                  :height="isPhone ? 200 : 272"
                  :pad="isPhone ? { l: 8, r: 56, t: 18, b: 28 } : { l: 20, r: 62, t: 20, b: 30 }"
                  mode="morph"
                  group="kusage"
                  @read="(i: number) => (readIdx = i)"
                />
                <div v-else class="empty"><p class="empty__t">{{ t('keyUsage.noDailyUsage') }}</p></div>
              </section>

              <!-- The limits: each window's use against its limit, the balance when there is none. -->
              <section class="kq-cell kq-limits" :aria-label="t('userInsight.keyUsage.limits')" data-testid="kq-limits">
                <header class="cell-head"><h2 class="cell-head__title">{{ t('userInsight.keyUsage.limits') }}</h2></header>
                <div v-if="limits.length" class="kq-limits__rows">
                  <div v-for="l in limits" :key="l.title" class="kq-limit">
                    <div class="kq-limit__top">
                      <span>{{ l.title }}</span>
                      <b class="num">{{ l.amount }}</b>
                    </div>
                    <HBar :value="l.pct" :max="100" :warn-at="70" :err-at="90" />
                    <div class="kq-limit__sub num">
                      <span>{{ l.pct }}% {{ t('keyUsage.used') }}</span>
                      <span v-if="l.resetAt && formatResetTime(l.resetAt)">{{ formatResetTime(l.resetAt) }}</span>
                    </div>
                  </div>
                </div>
                <div v-else class="empty"><p class="empty__t">{{ t('userInsight.keys.unlimited') }}</p></div>
              </section>
            </div>
          </UiPaper>

          <!-- The details: the key's terms, then today and all time by kind. -->
          <section class="paper kq-detail" data-testid="kq-detail">
            <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
            <dl class="kq-kv">
              <div v-for="row in detailRows" :key="row.label">
                <dt>{{ row.label }}</dt>
                <dd class="num">{{ row.value }}</dd>
              </div>
            </dl>
            <div class="kq-scroll">
              <table class="kq-table" :aria-label="t('keyUsage.tokenStats')">
                <thead>
                  <tr>
                    <th scope="col"><span class="sr-only">{{ t('keyUsage.date') }}</span></th>
                    <th v-for="c in statCols" :key="c.key" scope="col" class="is-num">{{ c.label }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in statRows" :key="r.key" :data-row="r.key">
                    <th scope="row">{{ r.label }}</th>
                    <td v-for="c in statCols" :key="c.key" class="is-num num">{{ c.money ? usd(r.src?.[c.key]) : fmtNum(r.src?.[c.key]) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <!-- By day and by model. -->
          <section class="paper kq-lists">
            <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
            <header class="cell-head">
              <UiSegmented :model-value="listTab" :options="listTabs" size="sm" :aria-label="t('keyUsage.dailyDetail')" data-testid="kq-tabs" @update:model-value="listTab = $event as 'daily' | 'models'" />
              <span class="cell-head__spacer"></span>
              <span class="kq-lists__scope num">{{ listTab === 'daily' ? daysText : rangeText }}</span>
            </header>
            <SwapIn>
            <div v-if="listTab === 'daily'" class="kq-scroll">
              <table v-if="dailyUsageRows.length" class="kq-table" data-testid="kq-daily">
                <thead>
                  <tr>
                    <th scope="col">{{ t('keyUsage.date') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.requests') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.inputTokens') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.outputTokens') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.cacheReadTokens') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.cacheWriteTokens') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.cost') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in dailyRowsDesc" :key="row.date">
                    <th scope="row" class="num">{{ row.date }}</th>
                    <td class="is-num num">{{ fmtNum(row.requests) }}</td>
                    <td class="is-num num">{{ fmtNum(row.input_tokens) }}</td>
                    <td class="is-num num">{{ fmtNum(row.output_tokens) }}</td>
                    <td class="is-num num">{{ fmtNum(row.cache_read_tokens) }}</td>
                    <td class="is-num num">{{ fmtNum(row.cache_write_tokens) }}</td>
                    <td class="is-num num">{{ usd(row.actual_cost != null ? row.actual_cost : row.cost) }}</td>
                  </tr>
                </tbody>
              </table>
              <div v-else class="empty"><p class="empty__t">{{ t('keyUsage.noDailyUsage') }}</p></div>
            </div>
            <div v-else class="kq-scroll">
              <table v-if="modelStats.length" class="kq-table" data-testid="kq-models">
                <thead>
                  <tr>
                    <th scope="col">{{ t('keyUsage.model') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.requests') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.inputTokens') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.outputTokens') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.cacheCreationTokens') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.cacheReadTokens') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.totalTokens') }}</th>
                    <th scope="col" class="is-num">{{ t('keyUsage.cost') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, i) in modelStats" :key="i">
                    <th scope="row" class="kq-model">{{ row.model }}</th>
                    <td class="is-num num">{{ fmtNum(row.requests) }}</td>
                    <td class="is-num num">{{ fmtNum(row.input_tokens) }}</td>
                    <td class="is-num num">{{ fmtNum(row.output_tokens) }}</td>
                    <td class="is-num num">{{ fmtNum(row.cache_creation_tokens) }}</td>
                    <td class="is-num num">{{ fmtNum(row.cache_read_tokens) }}</td>
                    <td class="is-num num">{{ fmtNum(row.total_tokens) }}</td>
                    <td class="is-num num">{{ usd(row.actual_cost != null ? row.actual_cost : row.cost) }}</td>
                  </tr>
                </tbody>
              </table>
              <div v-else class="empty"><p class="empty__t">{{ t('userInsight.keyUsage.noModels') }}</p></div>
            </div>
            </SwapIn>
          </section>
        </template>
      </template>
    </main>

    <footer class="kq-foot">
      <span>&copy; {{ currentYear }} {{ siteName }}. {{ t('home.footer.allRightsReserved') }}</span>
      <a v-if="docUrl" :href="docUrl" target="_blank" rel="noopener noreferrer">{{ t('home.docs') }}</a>
      <a :href="githubUrl" target="_blank" rel="noopener noreferrer">GitHub</a>
    </footer>
  </div>
</template>

<script setup lang="ts">
import SwapIn from '@/components/ui/SwapIn'
/*
 * The public key usage page (batch 4, after the user dashboard): no shell. The key in one field; then the key's state
 * and the range the model list reads; one paper with the KPI band (requests, Token, charge over the daily window, with
 * today and all time under each; RPM/TPM and the average duration) running into the daily trend, the limits beside
 * it; the key's terms and today / all time by kind; by day and by model. The key never leaves the page except as the
 * request's Authorization header.
 */
import { vTip } from '@/utils/tip'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores'
import { FeatureFlags, resolveFeatureFlag } from '@/utils/featureFlags'
import LocaleSwitcher from '@/components/common/LocaleSwitcher.vue'
import Icon from '@/components/icons/Icon.vue'
import StatusDot, { type StatusDotTone } from '@/components/common/StatusDot.vue'
import AmbientBackdrop from '@/components/layout/AmbientBackdrop.vue'
import UiPaper from '@/components/ui/UiPaper.vue'
import KpiBand from '@/components/ui/KpiBand.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { AreaChart, HBar, Spark, type AreaChartData } from '@/components/viz'
import type { KpiCellDef } from '@/components/ui/types'
import { buildGatewayUrl } from '@/api/client'
import { formatDateLocalInput } from '@/utils/format'
import { sanitizeUrl } from '@/utils/url'
import { useAppearance } from '@/composables/useAppearance'
import { addDays, buildSlots, localDate, slotLabels } from '@/components/admin/insight/insightTime'
import { METRICS, METRIC_ORDER, axisFormat, compact, duration, full, known, type InsightMetric } from '@/components/admin/insight/insightFormat'
import '@/components/user/keyUsage/keyUsage.css'

const { t, locale } = useI18n()
const appStore = useAppStore()
const subscriptionFeatureEnabled = computed(() => resolveFeatureFlag(appStore.cachedPublicSettings, FeatureFlags.subscription))

/* ---------------- site ---------------- */
const siteName = computed(() => appStore.cachedPublicSettings?.site_name || appStore.siteName || 'XY2API')
const siteLogo = computed(() => sanitizeUrl(appStore.cachedPublicSettings?.site_logo || appStore.siteLogo || '', { allowRelative: true, allowDataUrl: true }))
const docUrl = computed(() => sanitizeUrl(appStore.cachedPublicSettings?.doc_url || appStore.docUrl || ''))
const githubUrl = 'https://github.com/liulixin-lex/xy2api'
// The site's one appearance state (composables/useAppearance): the switch here and the appearance menu agree.
const { isDark, toggleTheme } = useAppearance()
const currentYear = computed(() => new Date().getFullYear())

const isPhone = ref(false)
let mq: MediaQueryList | null = null
const onMq = () => (isPhone.value = !!mq?.matches)

/* ---------------- query state ---------------- */
const apiKey = ref('')
const keyVisible = ref(false)
const isQuerying = ref(false)
const showResults = ref(false)
const showLoading = ref(false)
const error = ref('')
// The gateway's /v1/usage answer (quota or wallet mode); its shape is the gateway's, read field by field below.
const resultData = ref<any>(null)
const now = ref(new Date())
let resetTimer: ReturnType<typeof setInterval> | null = null

type DateRangeKey = 'today' | '7d' | '30d' | 'custom'
const currentRange = ref<DateRangeKey>('today')
const customStartDate = ref('')
const customEndDate = ref('')
const dailyUsageDays = ref<7 | 30 | 90>(30)

const rangeOptions = computed(() => [
  { value: 'today', label: t('keyUsage.dateRangeToday') },
  { value: '7d', label: t('keyUsage.dateRange7d') },
  { value: '30d', label: t('keyUsage.dateRange30d') },
  { value: 'custom', label: t('keyUsage.dateRangeCustom') }
])
const dailyUsageOptions = computed(() => [
  { value: 7, label: t('keyUsage.dateRange7d') },
  { value: 30, label: t('keyUsage.dateRange30d') },
  { value: 90, label: t('keyUsage.dateRange90d') }
])
const rangeText = computed(() =>
  currentRange.value === 'custom' && customStartDate.value && customEndDate.value
    ? `${customStartDate.value} – ${customEndDate.value}`
    : (rangeOptions.value.find((o) => o.value === currentRange.value)?.label ?? '')
)
const daysText = computed(() => dailyUsageOptions.value.find((o) => o.value === dailyUsageDays.value)?.label ?? '')

function setDateRange(key: DateRangeKey) {
  currentRange.value = key
  if (key !== 'custom') void queryKey()
}
function setDailyUsageDays(days: 7 | 30 | 90) {
  if (dailyUsageDays.value === days) return
  dailyUsageDays.value = days
  if (resultData.value && apiKey.value.trim()) void queryKey()
}

function getBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

function getDateParams(): string {
  const d = new Date()
  const params = new URLSearchParams()
  if (currentRange.value === 'custom') {
    if (customStartDate.value && customEndDate.value) {
      params.set('start_date', customStartDate.value)
      params.set('end_date', customEndDate.value)
    }
  } else {
    // Both ends are whole days (the gateway counts the end date in full): the last 7 days are today and the 6 before.
    const end = formatDateLocalInput(d)
    const start = currentRange.value === 'today' ? end : addDays(end, currentRange.value === '7d' ? -6 : -29)
    params.set('start_date', start)
    params.set('end_date', end)
  }
  params.set('days', String(dailyUsageDays.value))
  params.set('timezone', getBrowserTimezone())
  return params.toString()
}

async function fetchUsage(key: string) {
  const url = buildGatewayUrl('/v1/usage') + '?' + getDateParams()
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + key } })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.error?.message || body?.message || `${t('keyUsage.queryFailed')} (${res.status})`)
  }
  return await res.json()
}

/** Each query reads the key and range as clicked; only the newest answer is shown, so the last choice always wins. */
let querySeq = 0
async function queryKey() {
  const key = apiKey.value.trim()
  if (!key) {
    error.value = t('keyUsage.enterApiKey')
    return
  }
  const seq = ++querySeq
  error.value = ''
  isQuerying.value = true
  showResults.value = true
  showLoading.value = !resultData.value
  try {
    const data = await fetchUsage(key)
    if (seq !== querySeq) return
    resultData.value = data
    showLoading.value = false
    readIdx.value = -1
  } catch (err) {
    if (seq !== querySeq) return
    showLoading.value = false
    resultData.value = null
    showResults.value = false
    error.value = (err as Error).message || t('keyUsage.queryFailedRetry')
  } finally {
    if (seq === querySeq) isQuerying.value = false
  }
}

/* ---------------- state ---------------- */
const statusInfo = computed<{ label: string; statusText: string; tone: StatusDotTone } | null>(() => {
  const data = resultData.value
  if (!data) return null
  if (data.mode === 'quota_limited') {
    const valid = data.isValid !== false
    const word = ['active', 'inactive', 'quota_exhausted', 'expired'].includes(data.status) ? t(`keys.status.${data.status}`) : data.status || '—'
    const tone: StatusDotTone = !valid || data.status === 'expired' ? 'error' : data.status === 'quota_exhausted' ? 'back' : data.status === 'active' ? 'ok' : 'off'
    return { label: t('keyUsage.quotaMode'), statusText: word, tone }
  }
  return { label: data.planName || t('keyUsage.walletBalance'), statusText: t('keys.status.active'), tone: 'ok' }
})

/* ---------------- KPI band and the daily trend ---------------- */
const usage = computed(() => resultData.value?.usage ?? null)
const metric = ref<InsightMetric>('cost')
const m = computed(() => METRICS[metric.value])
const cells = computed<KpiCellDef[]>((): KpiCellDef[] => [
  { id: 'requests', label: t('admin.insight.metric.requests'), metric: 'request', numberKind: 'requests' },
  { id: 'tokens', label: t('admin.insight.metric.tokens'), metric: 'token', numberKind: 'tokens' },
  { id: 'cost', label: t('admin.insight.metric.actual'), metric: 'cost', numberKind: 'money' },
  { id: 'left', label: t('keyUsage.remainingQuota'), role: 'static', key: false, numberKind: 'money', tone: leftTone.value }
])

interface DailyUsageRow {
  date: string
  requests: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  total_tokens?: number
  cost: number
  actual_cost?: number
}
const dailyUsageRows = computed<DailyUsageRow[]>(() => {
  const rows = resultData.value?.daily_usage
  return Array.isArray(rows) ? rows : []
})
const dailyRowsDesc = computed(() => dailyUsageRows.value.slice().sort((a, b) => b.date.localeCompare(a.date)))
const showDailyUsage = computed(() => Boolean(resultData.value && Array.isArray(resultData.value.daily_usage)))
/** The daily rows as trend points (total Token from its parts when the row has none). */
const points = computed(() =>
  dailyUsageRows.value.map((r) => ({
    date: r.date,
    requests: r.requests ?? 0,
    input_tokens: r.input_tokens ?? 0,
    output_tokens: r.output_tokens ?? 0,
    cache_read_tokens: r.cache_read_tokens ?? 0,
    cache_creation_tokens: r.cache_write_tokens ?? 0,
    total_tokens: r.total_tokens ?? (r.input_tokens ?? 0) + (r.output_tokens ?? 0) + (r.cache_read_tokens ?? 0) + (r.cache_write_tokens ?? 0),
    cost: r.cost ?? 0,
    actual_cost: r.actual_cost ?? r.cost ?? 0
  }))
)
const span = computed(() => {
  const end = localDate(now.value)
  return { start: addDays(end, -(dailyUsageDays.value - 1)), end }
})
const view = computed(() => buildSlots(points.value, { range: 'custom', span: span.value, gran: 'day', now: now.value.getTime() }))
const labels = computed(() => slotLabels(view.value, locale.value))
const series = (id: InsightMetric) => {
  const f = METRICS[id].field
  return view.value.live.map((p) => (p ? (p[f] ?? null) : null))
}
const sum = (id: InsightMetric) => {
  const f = METRICS[id].field
  return points.value.reduce((s, p) => s + (p[f] ?? 0), 0)
}
const remaining = computed<number | null>(() => {
  const data = resultData.value
  if (!data) return null
  if (data.mode === 'quota_limited') return data.quota ? data.quota.remaining : null
  return data.remaining ?? null
})
/** The remaining amount in the status ink: none left red, under a tenth of the quota (a wallet: under $10) amber. */
const leftTone = computed<'err' | 'warn' | null>(() => {
  const v = remaining.value
  if (v == null) return null
  const data = resultData.value
  const low = data?.mode === 'quota_limited' && data.quota ? data.quota.limit * 0.1 : 10
  return v <= 0 ? 'err' : v < low ? 'warn' : null
})
const kpiValues = computed(() => ({
  requests: showDailyUsage.value ? sum('requests') : null,
  tokens: showDailyUsage.value ? sum('tokens') : null,
  cost: showDailyUsage.value ? sum('cost') : null,
  left: remaining.value
}))
/** Today's and all time's figure for a cell: the band's kinds over the gateway's today / total parts. */
function fig(part: any, id: InsightMetric) {
  if (!part) return '—'
  if (id === 'requests') return full(part.requests, 'requests')
  if (id === 'tokens') return compact(part.total_tokens, 'tokens')
  return usd(part.actual_cost)
}
const avgDur = computed(() => (known(usage.value?.average_duration_ms) && usage.value.average_duration_ms > 0 ? duration(usage.value.average_duration_ms) : '—'))

const trendData = computed<AreaChartData>(() => {
  const v = view.value
  const kind = m.value.kind
  return {
    values: series(metric.value),
    slots: v.times.length,
    times: v.times,
    bucketMs: v.bucketMs,
    labels: labels.value.full,
    tickLabels: labels.value.ticks,
    unit: 'day',
    maxTicks: isPhone.value ? 5 : 10,
    color: m.value.color,
    partial: v.partial,
    limit: v.limit,
    pin: v.pin,
    fmtY: axisFormat(kind),
    fmtChip: (x: number) => compact(x, kind),
    ariaLabel: t('keyUsage.dailyDetail')
  }
})
const readIdx = ref(-1)
const readRow = computed(() => (readIdx.value >= 0 ? (view.value.live[readIdx.value] ?? null) : null))

/* ---------------- limits ---------------- */
interface LimitRow {
  title: string
  pct: number
  amount: string
  resetAt?: string | null
}
const limits = computed<LimitRow[]>(() => {
  const data = resultData.value
  if (!data) return []
  const items: LimitRow[] = []
  const pctOf = (used: number, limit: number) => (limit > 0 ? Math.min(Math.round((used / limit) * 100), 100) : 0)
  if (data.mode === 'quota_limited') {
    if (data.quota) items.push({ title: t('keyUsage.totalQuota'), pct: pctOf(data.quota.used, data.quota.limit), amount: `${usd(data.quota.used)} / ${usd(data.quota.limit)}` })
    const windowLabels: Record<string, string> = { '5h': t('keyUsage.limit5h'), '1d': t('keyUsage.limitDaily'), '7d': t('keyUsage.limit7d') }
    for (const rl of data.rate_limits ?? []) {
      items.push({ title: windowLabels[rl.window] || rl.window, pct: pctOf(rl.used, rl.limit), amount: `${usd(rl.used)} / ${usd(rl.limit)}`, resetAt: rl.reset_at })
    }
  } else {
    const sub = data.subscription
    if (sub) {
      for (const l of [
        { label: t('keyUsage.limitDaily'), usage: sub.daily_usage_usd, limit: sub.daily_limit_usd },
        { label: t('keyUsage.limitWeekly'), usage: sub.weekly_usage_usd, limit: sub.weekly_limit_usd },
        { label: t('keyUsage.limitMonthly'), usage: sub.monthly_usage_usd, limit: sub.monthly_limit_usd }
      ]) {
        if (l.limit != null && l.limit > 0) items.push({ title: l.label, pct: pctOf(l.usage, l.limit), amount: `${usd(l.usage)} / ${usd(l.limit)}` })
      }
    }
  }
  return items
})

/* ---------------- details ---------------- */
interface DetailRow {
  label: string
  value: string
}
const detailRows = computed<DetailRow[]>(() => {
  const data = resultData.value
  if (!data) return []
  const rows: DetailRow[] = []
  // The remaining amount, RPM/TPM and the average duration are the KPI band's (its fourth cell).
  if (data.mode === 'quota_limited') {
    if (data.expires_at) {
      const daysLeft = data.days_until_expiry
      let s = formatDate(data.expires_at)
      if (daysLeft != null) s += daysLeft > 0 ? ` ${t('keyUsage.daysLeft', { days: daysLeft })}` : daysLeft === 0 ? ` ${t('keyUsage.todayExpires')}` : ''
      rows.push({ label: t('keyUsage.expiresAt'), value: s })
    }
  } else {
    // With subscriptions off the row can only say "wallet balance": its label drops the "subscription" wording.
    rows.push({ label: subscriptionFeatureEnabled.value ? t('keyUsage.subscriptionType') : t('keyUsage.billingType'), value: data.planName || t('keyUsage.walletBalance') })
    if (data.subscription?.expires_at) rows.push({ label: t('keyUsage.subscriptionExpires'), value: formatDate(data.subscription.expires_at) })
  }
  return rows
})
const statCols = computed(() => [
  { key: 'requests', label: t('keyUsage.requests') },
  { key: 'input_tokens', label: t('keyUsage.inputTokens') },
  { key: 'output_tokens', label: t('keyUsage.outputTokens') },
  { key: 'cache_creation_tokens', label: t('keyUsage.cacheCreationTokens') },
  { key: 'cache_read_tokens', label: t('keyUsage.cacheReadTokens') },
  { key: 'total_tokens', label: t('keyUsage.totalTokens') },
  { key: 'actual_cost', label: t('keyUsage.cost'), money: true }
])
const statRows = computed(() => [
  { key: 'today', label: t('keyUsage.dateRangeToday'), src: usage.value?.today ?? null },
  { key: 'total', label: t('userInsight.keyUsage.allTime'), src: usage.value?.total ?? null }
])

/* ---------------- lists ---------------- */
const listTab = ref<'daily' | 'models'>('daily')
const listTabs = computed(() => [
  { value: 'daily', label: t('keyUsage.dailyDetail') },
  { value: 'models', label: t('keyUsage.modelStats') }
])
const modelStats = computed<any[]>(() => resultData.value?.model_stats || [])

/* ---------------- formats ---------------- */
function usd(value: number | null | undefined): string {
  if (value == null || value < 0) return '—'
  return '$' + Number(value).toFixed(2)
}
function fmtNum(val: number | null | undefined): string {
  if (val == null) return '—'
  return val.toLocaleString()
}
function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const loc = locale.value === 'zh' ? 'zh-CN' : 'en-US'
  return new Date(iso).toLocaleDateString(loc, { year: 'numeric', month: 'long', day: 'numeric' })
}
function formatResetTime(resetAt: string | null | undefined): string {
  if (!resetAt) return ''
  const diff = new Date(resetAt).getTime() - now.value.getTime()
  if (diff <= 0) return t('keyUsage.resetNow')
  const days = Math.floor(diff / 86400000)
  const hours = Math.floor((diff % 86400000) / 3600000)
  const mins = Math.floor((diff % 3600000) / 60000)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${mins}m`
  return `${mins}m`
}

onMounted(() => {
  if (!appStore.publicSettingsLoaded) appStore.fetchPublicSettings()
  resetTimer = setInterval(() => (now.value = new Date()), 60000)
  mq = window.matchMedia?.('(max-width: 820px)') ?? null
  onMq()
  mq?.addEventListener?.('change', onMq)
})
onUnmounted(() => {
  if (resetTimer) clearInterval(resetTimer)
  mq?.removeEventListener?.('change', onMq)
})
</script>
