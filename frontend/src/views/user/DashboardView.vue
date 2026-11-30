<template>
  <AppLayout>
    <PageBar
      :title="t('dashboard.title')"
      :stamp="stamp"
      :auto-refresh="auto"
      :refresh-interval="REFRESH_MS"
      :refreshing="d.loading.range || d.loading.stats"
      @update:auto-refresh="auto = $event"
      @refresh="manualRefresh"
    >
      <template #scope>
        <InsightRange :model-value="d.S.range" :custom="d.S.custom" :max="today" @update:model-value="setRange" @apply-custom="applyCustom" />
      </template>
      <template v-if="d.S.range === 'custom' && d.S.custom" #filters>
        <UiChip :label="t('admin.insight.range.custom')" :value="customText" tone="accent" @remove="setRange('d7')" />
      </template>
      <template #actions>
        <UiButton variant="secondary" icon="gift" class="btn--foldable" :label="t('userInsight.dash.redeem')" data-testid="ud-redeem" @click="router.push('/redeem')" />
        <UiButton variant="primary" icon="plus" class="btn--foldable" :label="t('dashboard.createApiKey')" data-testid="ud-create-key" @click="router.push({ path: '/keys', query: { create: '1' } })" />
        <template v-if="canUseBatchImage">
          <UiButton
            ref="moreBtn"
            variant="ghost"
            icon="more"
            icon-only
            :label="t('admin.insight.dash.actions.more')"
            data-testid="ud-more"
            aria-haspopup="menu"
            @click="moreOpen = !moreOpen"
          />
          <UiMenu v-model:open="moreOpen" :anchor="moreAnchor" :items="moreItems" @select="onMore" />
        </template>
      </template>
    </PageBar>

    <UiPaper class="dash ud" :class="{ 'is-first': d.loading.first }" :metric="m.token" data-rank-scope :style="{ '--rank-base': m.color }" data-testid="ud-paper">
      <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
      <KpiBand
        class="dash-kpis"
        :class="{ 'is-skeleton': d.loading.first }"
        :cells="cells"
        :model-value="d.S.metric"
        :values="kpiValues"
        :roll="rolling"
        :aria-label="t('admin.insight.kpi.metrics')"
        columns="repeat(3, minmax(0, 1fr)) minmax(0, 1.5fr)"
        @update:model-value="setMetric($event as InsightMetric)"
        @touchstart.passive="onBandTouchStart"
        @touchend="onBandTouchEnd"
      >
        <template v-for="id in METRIC_ORDER" :key="`at-${id}`" #[`at-${id}`]>
          <span v-if="hover >= 0" class="num">{{ labels.full[hover] }}{{ hoverRow ? '' : ` · ${t('admin.insight.read.noData')}` }}</span>
        </template>
        <template v-for="id in METRIC_ORDER" :key="`sub-${id}`" #[`sub-${id}`]>
          <span v-for="p in subParts[id]" :key="p.k" :class="{ 'is-static': p.dim }">{{ p.k }} <b>{{ p.v }}</b><span v-if="p.q" class="kpi__q">{{ p.q }}</span></span>
        </template>
        <template v-for="id in METRIC_ORDER" :key="`spark-${id}`" #[`spark-${id}`]>
          <Spark :data="sparkData(id)" :cursor="sparkCursor" :mode="sparkMode" />
        </template>
        <template #sub-acct>
          <span v-if="!simple">{{ t('dashboard.apiKeys') }} <b>{{ full(st?.total_api_keys, 'requests') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.keysActive') }} <b>{{ full(st?.active_api_keys, 'requests') }}</b></span>
        </template>
      </KpiBand>
      <div class="dash-kpisub num" data-testid="ud-kpisub">
        <span v-for="p in subParts[d.S.metric]" :key="p.k" :class="{ 'is-static': p.dim }">{{ p.k }} <b>{{ p.v }}</b><span v-if="p.q" class="kpi__q">{{ p.q }}</span></span>
      </div>

      <div class="dash-row dash-row--mid">
        <section class="dash-cell dash-trend" :aria-label="t('admin.insight.dash.trend')">
          <header class="cell-head dash-trend__head">
            <div class="cell-head__read dash-read" :class="{ 'is-pinned': readHow !== 'pointer' }" data-testid="ud-read">
              <template v-if="readIdx >= 0">
                <span class="dash-read__t num">{{ labels.full[readIdx] }}</span>
                <span v-if="readRunning" class="dash-read__tag">{{ t('admin.insight.read.running', { time: nowText }) }}</span>
                <span v-if="!readRow" class="dash-read__none">{{ t('admin.insight.read.noData') }}</span>
                <template v-else>
                  <span class="dash-read__v num" :style="{ color: m.ink }">{{ full(readRow[m.field], m.kind) }}</span>
                  <span v-if="readCompare">{{ readRunning ? t('admin.insight.read.yesterdayWhole') : t('admin.insight.read.yesterday') }} <b class="num">{{ compact(readCompare[m.field], m.kind) }}</b></span>
                  <InsightTokenParts v-if="m.id === 'tokens'" :row="readRow" :selected="part" @select="setPart" />
                  <span v-else-if="m.id === 'cost'">{{ t('admin.insight.read.standard') }} <b class="num">{{ full(readRow.cost, 'money') }}</b></span>
                  <span v-else>{{ t('admin.insight.read.perMinute') }} <b class="num">{{ full(readRow.requests / readMinutes, 'requests') }}</b></span>
                </template>
              </template>
            </div>
            <span class="cell-head__spacer"></span>
            <span v-if="compareSeries" class="dash-trend__note"><span class="dash-legend"><i class="dash-legend__ghost"></i>{{ t('admin.insight.read.compareLegend') }}</span></span>
            <UiSegmented
              :model-value="d.gran.value"
              :options="granOptions"
              size="sm"
              class="dash-gran"
              :aria-label="t('admin.insight.gran.label')"
              @update:model-value="setGran($event as Gran)"
            />
          </header>
          <AreaChart
            class="dash-trend__chart"
            :data="trendData"
            :mode="chartMode"
            :height="isPhone ? 220 : 304"
            :pad="isPhone ? { l: 8, r: 56, t: 18, b: 28 } : { l: 20, r: 62, t: 22, b: 30 }"
            group="udash"
            @read="onRead"
            @cursor="onCursor"
          />
        </section>

        <section ref="modelsCell" class="dash-cell dash-models" :aria-label="t('admin.insight.dash.models.label')">
          <header class="cell-head">
            <h2 class="cell-head__title">{{ t('admin.insight.dash.models.label') }}</h2>
            <span class="cell-head__spacer"></span>
            <!-- Round 11 D2: the range is said once, in the bar; a block names its days only when they differ from it (the
                 last 24 hours: the whole dates its endpoint reads) -->
            <span v-if="dayText" class="dash-days num" data-testid="ud-models-days">{{ dayText }}</span>
          </header>
          <FlowList
            v-if="modelRows.length"
            :rows="modelRows"
            :row-h="46"
            :row-top="6"
            :width-el="modelsCell"
            :ribbon-width="(w: number) => (w > 480 ? 132 : w > 400 ? 112 : 92)"
            :swap-key="`${d.S.metric}|${d.span.value.start}|${d.span.value.end}`"
            :aria-label="t('admin.insight.dash.models.label')"
            data-testid="ud-models"
            @pick="openModel"
            @more="openModelMore"
          />
          <div v-else-if="!d.loading.first && !d.loading.range" class="empty"><p class="empty__t">{{ t('admin.insight.dash.models.empty') }}</p></div>
          <!-- First load: the flow's rows held open (the most it shows), so what is under the cell stays put when they arrive -->
          <div v-else-if="d.loading.first" class="ud-models-hold" aria-hidden="true" data-testid="ud-models-hold"></div>
          <UiMenu v-model:open="restOpen" :anchor="restAnchor" :items="restItems" @select="(item: MenuItem) => goUsage({ model: item.key })" />
        </section>
      </div>

      <div class="dash-row dash-row--top" :class="{ 'ud-row--solo': !plats.length }">
        <UserRecentList :rows="d.recent.value" :range-text="dayText" @all="goUsage()" />
        <UserPlatformPanel v-if="plats.length" :cards="plats" />
      </div>

      <footer class="dash-ctx" data-testid="ud-ctx">
        <span class="dash-ctx__grp">
          <span class="dash-ctx__k">{{ t('admin.insight.dash.ctx.avgDur') }}</span><b class="num">{{ avgDur }}</b>
        </span>
        <span class="dash-ctx__sp"></span>
        <span class="dash-ctx__line"></span>
        <span v-for="g in ctxGroups" :key="g.id" class="dash-ctx__grp" :data-ctx="g.id">
          <span class="dash-ctx__k">{{ g.label }}</span>
          <span>{{ t('admin.insight.dash.ctx.requests') }} <b class="num is-req">{{ full(g.requests, 'requests') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.tokens') }} <b v-tip="g.tokenTip" class="num ud-tip is-tok" tabindex="0">{{ compact(g.tokens, 'tokens') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.actual') }} <b class="num is-paid">{{ money4(g.actual) }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.standard') }} <b class="num">{{ money4(g.standard) }}</b></span>
        </span>
      </footer>
    </UiPaper>
  </AppLayout>
</template>

<script setup lang="ts">
/*
 * The user dashboard (batch 4, after the admin dashboard 2A): one paper. The KPI band (requests, Token, cost for the
 * range, and the balance with the keys) runs into the trend; on its right the requested models as a flow list (a row
 * opens the usage page on that model); under them the newest records and the platforms with their limits; the
 * context row holds today's and all-time figures. Quick actions are in the bar: create a key, redeem, and (behind its
 * permission) batch images.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import UiPaper from '@/components/ui/UiPaper.vue'
import KpiBand from '@/components/ui/KpiBand.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { AreaChart, Spark, FlowList, type AreaChartData, type FlowRow, type MorphMode, type ReadHow } from '@/components/viz'
import type { KpiCellDef, MenuItem } from '@/components/ui/types'
import InsightRange from '@/components/admin/insight/InsightRange.vue'
import InsightTokenParts from '@/components/admin/insight/InsightTokenParts.vue'
import { partChart, partValue, type TokenPart } from '@/components/admin/insight/tokenParts'
import { usePhone } from '@/components/admin/insight/usePhone'
import { elapsedMinutes, hhmm, localDate, shortDay, slotLabels, type DateSpan, type Gran, type RangeId } from '@/components/admin/insight/insightTime'
import { METRICS, METRIC_ORDER, axisFormat, compact, duration, full, known, rankColor, rankSlot, share, sumOf, type InsightMetric } from '@/components/admin/insight/insightFormat'
import UserRecentList from '@/components/user/dashboard/UserRecentList.vue'
import UserPlatformPanel from '@/components/user/dashboard/UserPlatformPanel.vue'
import { useUserDashboard } from '@/components/user/dashboard/useUserDashboard'
import { platformCards } from '@/components/user/dashboard/platformCards'
import { STAMP_PENDING } from '@/components/user/pagePending'
import { useBatchImageAccess } from '@/composables/useBatchImageAccess'
import { isMotionReduced } from '@/composables/useAppearance'
import { useAuthStore } from '@/stores/auth'
import { useAppStore } from '@/stores/app'
import { vTip, type TipCard } from '@/utils/tip'
import type { ModelStat } from '@/types'
import '@/components/admin/dashboard/dashboard.css'
import '@/components/user/dashboard/userDashboard.css'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const appStore = useAppStore()
const { canUseBatchImage, refreshBatchImageAccess } = useBatchImageAccess()

const REFRESH_MS = 30_000
const RANGES: RangeId[] = ['today', 'h24', 'd7', 'd30', 'custom']
function stateFromQuery() {
  const q = (k: string) => (typeof route.query[k] === 'string' ? (route.query[k] as string) : null)
  const qRange = q('range') as RangeId | null
  const qFrom = q('from')
  const qTo = q('to')
  const range: RangeId = qRange && RANGES.includes(qRange) && (qRange !== 'custom' || (qFrom && qTo)) ? qRange : 'd7'
  return {
    range,
    custom: range === 'custom' && qFrom && qTo ? { start: qFrom, end: qTo } : null,
    metric: (['requests', 'tokens', 'cost'] as const).find((x) => x === q('metric')) ?? 'tokens'
  }
}

const d = useUserDashboard(stateFromQuery())
const m = computed(() => METRICS[d.S.metric])
const st = computed(() => d.stats.value)
const simple = computed(() => authStore.isSimpleMode)
/** The platforms with usage or limits; none in simple mode (then the newest records take the row). */
const plats = computed(() => (simple.value ? [] : platformCards(st.value, d.quotas.value)))
const today = computed(() => localDate(new Date(d.now.value)))
const nowText = computed(() => hhmm(new Date(d.now.value).toISOString()) ?? '')
const labels = computed(() => slotLabels(d.view.value, locale.value))
const isPhone = usePhone()

/* ---------------- URL state ---------------- */
function writeQuery() {
  const query: Record<string, string> = {}
  if (d.S.range !== 'd7') query.range = d.S.range
  if (d.S.range === 'custom' && d.S.custom) {
    query.from = d.S.custom.start
    query.to = d.S.custom.end
  }
  if (d.S.metric !== 'tokens') query.metric = d.S.metric
  void router.replace({ query })
}

/* ---------------- animation modes ---------------- */
const chartMode = ref<MorphMode>('grow')
const sparkMode = ref<MorphMode>('grow')
const rolling = ref(false)
function userChange() {
  chartMode.value = 'morph'
  sparkMode.value = 'morph'
  rolling.value = false
}

/* ---------------- controls ---------------- */
function reloadRange() {
  void d.loadRange().then(() => {
    if (d.failed.range) appStore.showError(t('admin.insight.loadFailed'))
  })
}
function setRange(r: RangeId) {
  if (r === d.S.range && r !== 'custom') return
  userChange()
  d.S.range = r
  d.S.gran = null
  if (r !== 'custom') d.S.custom = null
  writeQuery()
  reloadRange()
}
function applyCustom(span: DateSpan) {
  userChange()
  d.S.custom = span
  d.S.range = 'custom'
  d.S.gran = null
  writeQuery()
  reloadRange()
}
function setGran(g: Gran) {
  if (g === d.gran.value || d.S.range === 'h24') return
  userChange()
  d.S.gran = g
  reloadRange()
}
function setMetric(id: InsightMetric) {
  if (id === d.S.metric) return
  userChange()
  sparkMode.value = 'none'
  d.S.metric = id
  writeQuery()
}
const customText = computed(() => {
  const c = d.S.custom
  if (!c) return ''
  return c.start === c.end ? shortDay(c.start) : `${shortDay(c.start)} – ${shortDay(c.end)}`
})
/*
 * The models, the newest records and "view all" read whole dates (their endpoints take no hours): on the last 24 hours
 * that is yesterday and today, written beside them; the chart and the KPIs are the 24 whole hours (as the admin
 * dashboard, 2F).
 */
const dayText = computed(() => (d.S.range === 'h24' ? `${shortDay(d.span.value.start)} – ${shortDay(d.span.value.end)}` : ''))
const granOptions = computed(() => [
  { value: 'hour' as Gran, label: t('admin.insight.gran.hour') },
  { value: 'day' as Gran, label: t('admin.insight.gran.day'), disabled: d.S.range === 'h24' }
])

/* ---------------- bar ---------------- */
// Before the first answer the stamp already holds its place ("--:--"): the bar is laid out once, with the stamp in it,
// instead of re-flowing (on a narrow screen into more rows) and pushing the page down when the time arrives.
const stamp = computed(() => ({ time: d.generatedAt.value ? (hhmm(d.generatedAt.value) ?? '') : STAMP_PENDING, tip: t('admin.insight.stampTip') }))
const auto = ref(false)
let timer: ReturnType<typeof setInterval> | undefined
let dueWhileHidden = false
function tick() {
  if (document.visibilityState === 'hidden') {
    dueWhileHidden = true
    return
  }
  chartMode.value = 'none'
  sparkMode.value = 'none'
  rolling.value = !isMotionReduced()
  void authStore.refreshUser().catch(() => undefined)
  void d.loadTick()
}
function onVisible() {
  if (document.visibilityState === 'visible' && dueWhileHidden && auto.value) {
    dueWhileHidden = false
    tick()
  }
}
watch(auto, (on) => {
  clearInterval(timer)
  if (on) timer = setInterval(tick, REFRESH_MS)
})
function loadEverything() {
  void authStore.refreshUser().catch(() => undefined)
  return d.loadAll().then(() => {
    if (d.failed.range || d.failed.stats) appStore.showError(t('admin.insight.loadFailed'))
  })
}
function manualRefresh() {
  userChange()
  void loadEverything()
}

const moreBtn = ref<InstanceType<typeof UiButton> | null>(null)
const moreAnchor = computed(() => (moreBtn.value?.$el as HTMLElement | undefined) ?? null)
const moreOpen = ref(false)
const moreItems = computed<MenuItem[]>(() => [{ key: 'batch', label: t('dashboard.batchImageAgent'), icon: 'sparkles' as const }])
function onMore(item: MenuItem) {
  if (item.key === 'batch') void router.push('/batch-image')
}

/* ---------------- KPI band ---------------- */
const cells = computed<KpiCellDef[]>(() => [
  { id: 'requests', label: t('admin.insight.metric.requests'), metric: 'request', numberKind: 'requests' },
  { id: 'tokens', label: t('admin.insight.metric.tokens'), metric: 'token', numberKind: 'tokens' },
  { id: 'cost', label: t('admin.insight.metric.actual'), metric: 'cost', numberKind: 'money' },
  simple.value
    ? { id: 'acct', label: t('dashboard.apiKeys'), role: 'static', key: false, numberKind: 'int' }
    : { id: 'acct', label: t('dashboard.balance'), role: 'static', key: false, numberKind: 'money' }
])

const hover = ref(-1)
let hoverT: ReturnType<typeof setTimeout> | undefined
function onCursor(i: number | null) {
  clearTimeout(hoverT)
  if (i == null) {
    hover.value = -1
    return
  }
  hoverT = setTimeout(() => (hover.value = i), 60)
}
const hoverRow = computed(() => (hover.value >= 0 ? (d.view.value.live[hover.value] ?? null) : null))
const kpiValues = computed<Record<string, number | null>>(() => {
  const s = d.sums.value
  const i = hover.value
  const row = hoverRow.value
  const pick = (f: 'requests' | 'total_tokens' | 'actual_cost') => (i >= 0 ? (row ? (row[f] ?? null) : null) : s[f])
  return {
    requests: pick('requests'),
    tokens: pick('total_tokens'),
    cost: pick('actual_cost'),
    acct: simple.value ? (st.value?.total_api_keys ?? null) : (authStore.user?.balance ?? null)
  }
})

const avgDur = computed(() => {
  const s = st.value
  if (!s) return '—'
  return s.total_requests > 0 && known(s.average_duration_ms) ? duration(s.average_duration_ms) : t('admin.insight.read.noSample')
})
const cacheReadShare = computed(() => {
  const src = hover.value >= 0 ? hoverRow.value : d.sums.value
  if (!src) return '—'
  const den = (src.input_tokens ?? 0) + (src.cache_read_tokens ?? 0) + (src.cache_creation_tokens ?? 0)
  return share(src.cache_read_tokens, den)
})
const subParts = computed<Record<InsightMetric, Array<{ k: string; v: string; q?: string; dim?: boolean }>>>(() => {
  const reading = hover.value >= 0
  return {
    requests: [
      { k: t('admin.insight.kpi.rpm'), v: full(st.value?.rpm, 'requests'), q: t('admin.insight.kpi.last5') },
      { k: t('admin.insight.kpi.avgDur'), v: avgDur.value }
    ],
    tokens: [
      { k: t('admin.insight.kpi.cacheRead'), v: cacheReadShare.value },
      { k: t('admin.insight.kpi.tpm'), v: compact(st.value?.tpm, 'tokens'), q: t('admin.insight.kpi.last5') }
    ],
    cost: [{ k: t('admin.insight.kpi.standard'), v: compact(reading ? (hoverRow.value?.cost ?? null) : d.sums.value.cost, 'money') }]
  }
})

let bandTouch: { x: number; y: number } | null = null
function onBandTouchStart(e: TouchEvent) {
  const p = e.touches[0]
  bandTouch = p && e.touches.length === 1 ? { x: p.clientX, y: p.clientY } : null
}
function onBandTouchEnd(e: TouchEvent) {
  const p = e.changedTouches[0]
  const s = bandTouch
  bandTouch = null
  if (!s || !p || !isPhone.value) return
  const dx = p.clientX - s.x
  if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(p.clientY - s.y) * 1.5) return
  const next = METRIC_ORDER[METRIC_ORDER.indexOf(d.S.metric) + (dx < 0 ? 1 : -1)]
  if (next) setMetric(next)
}

function sparkData(id: InsightMetric) {
  const v = d.view.value
  return { values: d.loading.first ? [] : d.series(id), slots: v.times.length, partial: v.partial, color: METRICS[id].color }
}
const sparkCursor = computed(() => (hover.value >= 0 ? hover.value : d.view.value.pin))

/* ---------------- main chart ---------------- */
const compareSeries = computed(() => {
  const rows = d.compareRows.value
  if (!rows) return null
  const f = m.value.field
  return rows.map((r) => (r ? (r[f] ?? null) : null))
})
const part = ref<TokenPart | null>(null)
function setPart(p: TokenPart | null) {
  userChange()
  part.value = p
}
watch(() => d.S.metric, (id) => id !== 'tokens' && (part.value = null))
const trendData = computed<AreaChartData>(() => {
  const v = d.view.value
  const kind = m.value.kind
  const pv = m.value.id === 'tokens' && part.value ? partChart(v.live, part.value) : null
  const base = {
    slots: v.times.length,
    times: v.times,
    bucketMs: v.bucketMs,
    labels: labels.value.full,
    tickLabels: labels.value.ticks,
    unit: v.gran,
    maxTicks: isPhone.value ? 5 : v.gran === 'day' ? 10 : 12,
    partial: v.partial,
    limit: v.limit,
    pin: v.pin
  }
  if (pv) {
    const rows = d.compareRows.value
    return {
      ...base,
      values: d.loading.first ? [] : pv.values,
      overlays: pv.overlays,
      color: pv.color,
      compare: rows ? rows.map((r) => partValue(r, part.value!)) : null,
      fmtY: pv.fmtY,
      fmtChip: pv.fmtChip,
      ariaLabel: `${t('admin.insight.dash.trend')} · ${t('admin.insight.read.parts')}`
    }
  }
  return {
    ...base,
    values: d.loading.first ? [] : d.series(d.S.metric),
    color: m.value.color,
    compare: compareSeries.value,
    fmtY: axisFormat(kind),
    fmtChip: (x: number) => compact(x, kind),
    ariaLabel: t('admin.insight.dash.trend')
  }
})
const readIdx = ref(-1)
const readHow = ref<ReadHow>('pin')
function onRead(i: number, how: ReadHow) {
  readIdx.value = i
  readHow.value = how
}
const readRow = computed(() => (readIdx.value >= 0 ? (d.view.value.live[readIdx.value] ?? null) : null))
const readRunning = computed(() => readIdx.value === d.view.value.limit && d.view.value.partial)
const readCompare = computed(() => (readIdx.value >= 0 ? (d.compareRows.value?.[readIdx.value] ?? null) : null))
const readMinutes = computed(() => elapsedMinutes(d.view.value, readIdx.value, d.now.value))

/* ---------------- models ---------------- */
const modelsCell = ref<HTMLElement | null>(null)
const MODEL_TOP = 5
const modelList = computed<ModelStat[]>(() => {
  const f = m.value.field
  return (d.models.value ?? []).slice().sort((a, b) => (b[f] ?? 0) - (a[f] ?? 0) || a.model.localeCompare(b.model))
})
const modelRows = computed<FlowRow[]>(() => {
  const f = m.value.field
  const kind = m.value.kind
  const list = modelList.value
  const total = sumOf(list, (x) => x[f]) ?? 0
  for (const x of list.slice().sort((a, b) => b.total_tokens - a.total_tokens)) rankSlot('udash.models', x.model)
  const top = list.length > MODEL_TOP + 1 ? list.slice(0, MODEL_TOP) : list
  const rest = list.length > MODEL_TOP + 1 ? list.slice(MODEL_TOP) : []
  const meta = (x: ModelStat) =>
    m.value.id === 'tokens'
      ? t('admin.insight.usage.dist.metaTokens', { req: compact(x.requests, 'requests'), cost: compact(x.actual_cost, 'money') })
      : m.value.id === 'cost'
        ? t('admin.insight.usage.dist.metaCost', { tok: compact(x.total_tokens, 'tokens'), cost: compact(x.cost, 'money') })
        : t('admin.insight.usage.dist.metaRequests', { tok: compact(x.total_tokens, 'tokens'), cost: compact(x.actual_cost, 'money') })
  const rows: FlowRow[] = top.map((x) => ({
    id: x.model,
    name: x.model,
    value: compact(x[f], kind),
    meta: meta(x),
    share: total > 0 ? (x[f] ?? 0) / total : 0,
    pct: share(x[f], total),
    color: rankColor(rankSlot('udash.models', x.model)),
    act: 'open',
    actLabel: t('userInsight.dash.openModel', { name: x.model })
  }))
  if (rest.length) {
    const rv = sumOf(rest, (x) => x[f]) ?? 0
    const names = rest.map((x) => x.model)
    rows.push({
      id: '__other',
      name: t('admin.insight.dash.models.other', { n: rest.length }),
      value: compact(rv, kind),
      meta: t('admin.insight.dash.models.etc', { names: names.slice(0, 2).join('、') }),
      metaAlts: [t('admin.insight.dash.models.etc', { names: names.slice(0, 2).join('、') }), t('admin.insight.dash.models.etc', { names: names[0] })],
      share: total > 0 ? rv / total : 0,
      pct: share(rv, total),
      color: 'var(--rank-other)',
      act: 'more'
    })
  }
  return rows
})
function openModel(row: FlowRow) {
  goUsage({ model: String(row.id) })
}
const restOpen = ref(false)
const restAnchor = ref<HTMLElement | null>(null)
const restItems = computed<MenuItem[]>(() =>
  modelList.value.slice(MODEL_TOP).map((x) => ({ key: x.model, label: x.model, meta: compact(x[m.value.field], m.value.kind) }))
)
function openModelMore(_row: FlowRow, el: HTMLElement) {
  restAnchor.value = el
  restOpen.value = true
}
/** The usage page on the dashboard's dates (and a model). */
function goUsage(extra: Record<string, string> = {}) {
  void router.push({ path: '/usage', query: { start_date: d.span.value.start, end_date: d.span.value.end, ...extra } })
}

/* ---------------- context row ---------------- */
const money4 = (n: number | null | undefined) => (known(n) ? `$${n.toFixed(4)}` : '—')
const tokenTip = (input?: number, output?: number, cw?: number, cr?: number): TipCard => ({
  rows: [
    [t('admin.insight.read.input'), compact(input, 'tokens')],
    [t('admin.insight.read.output'), compact(output, 'tokens')],
    [t('admin.insight.read.cacheWrite'), compact(cw, 'tokens')],
    [t('admin.insight.read.cacheRead'), compact(cr, 'tokens')]
  ]
})
const ctxGroups = computed(() => {
  const s = st.value
  return [
    {
      id: 'today',
      label: t('admin.insight.dash.ctx.today'),
      requests: s?.today_requests,
      tokens: s?.today_tokens,
      actual: s?.today_actual_cost,
      standard: s?.today_cost,
      tokenTip: tokenTip(s?.today_input_tokens, s?.today_output_tokens, s?.today_cache_creation_tokens, s?.today_cache_read_tokens)
    },
    {
      id: 'total',
      label: t('admin.insight.dash.ctx.total'),
      requests: s?.total_requests,
      tokens: s?.total_tokens,
      actual: s?.total_actual_cost,
      standard: s?.total_cost,
      tokenTip: tokenTip(s?.total_input_tokens, s?.total_output_tokens, s?.total_cache_creation_tokens, s?.total_cache_read_tokens)
    }
  ]
})

/* ---------------- lifecycle ---------------- */
onMounted(() => {
  document.addEventListener('visibilitychange', onVisible)
  void refreshBatchImageAccess()
  void loadEverything().then(() => {
    requestAnimationFrame(() => {
      chartMode.value = 'morph'
      sparkMode.value = 'morph'
    })
  })
})
onBeforeUnmount(() => {
  clearInterval(timer)
  clearTimeout(hoverT)
  document.removeEventListener('visibilitychange', onVisible)
})
</script>
