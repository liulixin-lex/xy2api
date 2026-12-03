<template>
  <AppLayout>
    <PageBar
      :title="t('nav.dashboard')"
      :stamp="stamp"
      :auto-refresh="auto"
      :refresh-interval="REFRESH_MS"
      :refreshing="d.loading.snapshot"
      @update:auto-refresh="auto = $event"
      @refresh="manualRefresh"
    >
      <template #scope>
        <InsightRange :model-value="d.S.range" :custom="d.S.custom" :max="today" @update:model-value="setRange" @apply-custom="applyCustom" />
      </template>
      <template v-if="d.S.range === 'custom' && d.S.custom" #filters>
        <UiChip :label="t('admin.insight.range.custom')" :value="customText" tone="accent" @remove="setRange('today')" />
      </template>
      <template #actions>
        <UiButton variant="secondary" icon="grid" :label="t('admin.insight.dash.actions.pricing')" data-testid="dash-pricing" @click="router.push('/admin/groups')" />
        <template v-if="canUseBatchImage">
          <UiButton
            ref="moreBtn"
            variant="ghost"
            icon="more"
            icon-only
            :label="t('admin.insight.dash.actions.more')"
            data-testid="dash-more"
            aria-haspopup="menu"
            @click="moreOpen = !moreOpen"
          />
          <UiMenu v-model:open="moreOpen" :anchor="moreAnchor" :items="moreItems" @select="onMore" />
        </template>
      </template>
    </PageBar>

    <UiPaper class="dash" :metric="m.token" data-rank-scope :style="{ '--rank-base': m.color }" data-testid="dash-paper">
      <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
      <KpiBand
        class="dash-kpis"
        :class="{ 'is-skeleton': d.loading.first }"
        :cells="cells"
        :model-value="d.S.metric"
        :values="kpiValues"
        :roll="rolling"
        :aria-label="t('admin.insight.kpi.metrics')"
        columns="repeat(5, minmax(0, 1fr)) minmax(0, 1.3fr)"
        @update:model-value="setMetric($event as InsightMetric)"
        @touchstart.passive="onBandTouchStart"
        @touchend="onBandTouchEnd"
      >
        <template v-for="id in METRIC_ORDER" :key="`at-${id}`" #[`at-${id}`]>
          <span v-if="hover >= 0" class="num">{{ labels.full[hover] }}{{ hoverRow ? '' : ` · ${t('admin.insight.read.noData')}` }}</span>
        </template>
        <template v-for="id in METRIC_ORDER" :key="`sub-${id}`" #[`sub-${id}`]>
          <span v-for="p in subParts[id]" :key="p.k" :class="{ 'is-static': p.dim }">{{ p.k }} <b :data-c="p.c">{{ p.v }}</b><span v-if="p.q" class="kpi__q">{{ p.q }}</span></span>
        </template>
        <template v-for="id in METRIC_ORDER" :key="`spark-${id}`" #[`spark-${id}`]>
          <Spark :data="sparkData(id)" :cursor="sparkCursor" :mode="sparkMode" />
        </template>
        <!-- Round 17 (owner: dashboard 「A」): RPM and TPM are cells of their own, readings of the last five minutes across
             the site, not tabs: the chart's cursor and the range leave them as they are. -->
        <template v-for="id in RATE_CELLS" :key="`sub-${id}`" #[`sub-${id}`]>
          <span data-testid="dash-rate-sub"><span class="dash-rate__w">{{ t('admin.insight.kpi.last5') }}</span> · <span class="dash-rate__w">{{ t('admin.insight.kpi.siteWide') }}</span></span>
        </template>
        <template #after-acct>
          <span class="u post kpi__of num">/ {{ full(d.stats.value?.total_accounts, 'requests') }}</span>
        </template>
        <template #body-acct>
          <div class="kpi__acct"><AccountCounts :items="acctItems" /></div>
        </template>
      </KpiBand>
      <div class="dash-kpisub num" data-testid="dash-kpisub">
        <span v-for="p in subParts[d.S.metric]" :key="p.k" :class="{ 'is-static': p.dim }">{{ p.k }} <b :data-c="p.c">{{ p.v }}</b><span v-if="p.q" class="kpi__q">{{ p.q }}</span></span>
      </div>

      <div class="dash-row dash-row--mid">
        <section class="dash-cell dash-trend" :aria-label="t('admin.insight.dash.trend')">
          <header class="cell-head dash-trend__head">
            <div class="cell-head__read dash-read" :class="{ 'is-pinned': readHow !== 'pointer' }" data-testid="dash-read">
              <template v-if="readIdx >= 0">
                <span class="dash-read__t num">{{ labels.full[readIdx] }}</span>
                <span v-if="readRunning" class="dash-read__tag">{{ t('admin.insight.read.running', { time: nowText }) }}</span>
                <span v-if="!readRow" class="dash-read__none">{{ t('admin.insight.read.noData') }}</span>
                <template v-else>
                  <span class="dash-read__v num" :style="{ color: m.ink }">{{ full(readRow[m.field], m.kind) }}</span>
                  <span v-if="readCompare">{{ readRunning ? t('admin.insight.read.yesterdayWhole') : t('admin.insight.read.yesterday') }} <b class="num">{{ compact(readCompare[m.field], m.kind) }}</b></span>
                  <InsightTokenParts v-if="m.id === 'tokens'" :row="readRow" :selected="part" @select="setPart" />
                  <span v-else-if="m.id === 'cost'">{{ t('admin.insight.read.standard') }} <b class="num">{{ full(readRow.cost, 'money') }}</b></span>
                  <span v-else>
                    {{ t('admin.insight.read.perMinute') }} <b class="num">{{ full(readRow.requests / readMinutes, 'requests') }}</b>
                    <span v-if="readRunning" class="kpi__q">{{ t('admin.insight.read.byElapsed', { n: readMinutes }) }}</span>
                  </span>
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
            group="dash"
            @read="onRead"
            @cursor="onCursor"
          />
        </section>

        <section class="dash-cell dash-models" :aria-label="t('admin.insight.dash.models.label')" ref="modelsCell">
          <header class="cell-head">
            <UiSegmented
              :model-value="d.S.source"
              :options="sourceOptions"
              size="sm"
              :aria-label="t('admin.insight.dash.models.source')"
              @update:model-value="setSource($event as ModelSource)"
            />
            <template v-if="dayText">
              <span class="cell-head__spacer"></span>
              <span class="dash-days num" data-testid="dash-models-days">{{ dayText }}</span>
            </template>
          </header>
          <FlowList
            v-if="modelRows.length"
            :rows="modelRows"
            :row-h="46"
            :row-top="6"
            :width-el="modelsCell"
            :ribbon-width="(w: number) => (w > 480 ? 132 : w > 400 ? 112 : 92)"
            :open="openModelId"
            :swap-key="`${d.S.metric}|${d.S.source}|${d.span.value.start}|${d.span.value.end}`"
            :aria-label="t('admin.insight.dash.models.label')"
            @pick="openModel"
            @more="openModelMore"
          />
          <div v-else-if="!d.loading.first && !d.loading.models" class="empty"><p class="empty__t">{{ t('admin.insight.dash.models.empty') }}</p></div>
          <!-- Round 11: while the first models load, their usual height (the top five and "the rest") is kept, so on a
               narrow main column, where this cell stands above the users row, that row does not drop when they come. -->
          <div v-else class="dash-models__wait" aria-hidden="true" data-testid="dash-models-wait"></div>
          <UiMenu v-model:open="restOpen" :anchor="restAnchor" :items="restItems" @select="onRestPick" />
        </section>
      </div>

      <div class="dash-row dash-row--top">
        <section class="dash-cell dash-t12" :aria-label="t('admin.insight.dash.t12.label')">
          <header class="cell-head">
            <h2 class="cell-head__title dash-t12__title">{{ t12Title }}</h2>
            <div class="cell-head__read dash-t12__read" data-testid="dash-t12-read">
              <template v-if="t12Idx >= 0 && focusUser">
                <span class="num">{{ labels.full[t12Idx] }}</span>
                <span>{{ focusUser.name }} <b class="num" :style="{ color: m.ink }">{{ full(focusSeries?.values[t12Idx] ?? null, m.kind) }}</b></span>
                <span v-if="d.top.value.mode === 'lines' && focusSeries?.values[t12Idx] != null">{{ t('admin.insight.dash.t12.ofTop') }} <b class="num">{{ ofTopShare }}</b></span>
              </template>
            </div>
          </header>
          <FocusLines
            v-if="d.top.value.mode !== 'none' || d.loading.top"
            class="dash-t12__chart"
            :data="t12Data"
            :mode="chartMode"
            :preview="previewUser"
            :height="isPhone ? 260 : 452"
            :pad="isPhone ? { l: 8, r: 96, t: 20, b: 28 } : { l: 20, r: 128, t: 24, b: 30 }"
            group="dash"
            @read="(i: number) => (t12Idx = i)"
            @cursor="(i: number | null) => (t12Cursor = i)"
            @label="(id: string | number) => openUser(Number(id))"
          />
          <div v-else class="empty"><p class="empty__t">{{ t('admin.insight.dash.t12.empty') }}</p></div>
        </section>
        <section class="dash-cell dash-ulist" :aria-label="t('admin.insight.dash.t12.list')">
          <header class="cell-head dash-ulist__head">
            <button type="button" class="dash-ulist__rank" data-testid="dash-ranking" @click="openRanking($event)">
              {{ t('admin.insight.dash.t12.ranking') }}<Icon name="chevronRight" size="xs" />
            </button>
            <span class="cell-head__spacer"></span>
            <span v-if="dayText" class="dash-days num" data-testid="dash-ulist-days">{{ dayText }}</span>
            <span v-if="d.siteTotal.value != null" class="dash-ulist__h num"><span>{{ t('admin.insight.dash.t12.site') }}</span><b>{{ compact(d.siteTotal.value, m.kind) }}</b></span>
          </header>
          <div class="dash-ulist__rows" :class="{ 'is-list': d.top.value.mode === 'list' }" role="group" @pointerleave="previewUser = null">
            <button
              v-for="(u, k) in d.top.value.users"
              :key="u.id"
              type="button"
              class="urow"
              :class="{ 'is-open': openUserId === u.id, 'is-hl': previewUser === u.id }"
              :aria-pressed="u.id === focusId"
              :data-uid="u.id"
              @pointerenter="(e: PointerEvent) => e.pointerType === 'mouse' && d.top.value.mode === 'lines' && (previewUser = u.id)"
              @click="pickUser(u.id, $event)"
            >
              <span class="urow__rk num" :data-rank="k < 3 ? k + 1 : undefined">{{ String(k + 1).padStart(2, '0') }}</span>
              <span class="urow__nm">{{ nameHead(u.name) }}<wbr /><span v-if="nameAt(u.name)" class="urow__at">{{ nameAt(u.name) }}</span></span>
              <Spark v-if="u.values" variant="row" :data="{ values: u.values, slots: d.view.value.times.length, color: m.color }" :cursor="t12Cursor ?? d.view.value.pin" :max="t12Max" :active="u.id === focusId" />
              <span v-else class="urow__bar"><i :style="{ width: `${((u.value ?? 0) / listMax) * 100}%` }"></i></span>
              <span class="urow__v num">{{ compact(u.value, m.kind) }}</span>
              <span class="urow__s num">{{ share(u.value, d.siteTotal.value) }}</span>
              <span class="urow__go" aria-hidden="true"><Icon name="chevronRight" size="xs" /></span>
            </button>
          </div>
        </section>
      </div>

      <footer class="dash-ctx" data-testid="dash-ctx">
        <span class="dash-ctx__grp">
          <span class="dash-ctx__k">{{ t('admin.insight.dash.ctx.users') }}</span><b class="num">{{ full(st?.total_users, 'requests') }}</b>
          <span>{{ t('admin.insight.dash.ctx.todayNew') }} <b class="num">{{ full(st?.today_new_users, 'requests') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.todayActive') }} <b class="num">{{ full(st?.active_users, 'requests') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.hourActive') }} <b class="num">{{ full(st?.hourly_active_users, 'requests') }}</b></span>
        </span>
        <span class="dash-ctx__grp">
          <span class="dash-ctx__k">{{ t('admin.insight.dash.ctx.keys') }}</span><b class="num">{{ full(st?.total_api_keys, 'requests') }}</b>
          <span>{{ t('admin.insight.dash.ctx.keysActive') }} <b class="num">{{ full(st?.active_api_keys, 'requests') }}</b></span>
        </span>
        <span class="dash-ctx__grp">
          <span class="dash-ctx__k">{{ t('admin.insight.dash.ctx.avgDur') }}</span><b class="num">{{ avgDur }}</b><span class="kpi__q">{{ t('admin.insight.dash.ctx.siteWide') }}</span>
        </span>
        <span class="dash-ctx__sp"></span>
        <span class="dash-ctx__grp dash-ctx__stamp" :class="{ 'is-stale': staleWater }">
          <i v-if="staleWater" class="dash-ctx__warn"></i>
          <span v-if="waterTime">{{ t('admin.insight.dash.ctx.dataAt') }} <b class="num">{{ waterTime }}</b></span>
          <span v-else>{{ t('admin.insight.dash.ctx.waterUnknown') }}</span>
          <span v-if="st?.stats_stale">{{ t('admin.insight.dash.ctx.stale') }}</span>
        </span>
        <span class="dash-ctx__line"></span>
        <span class="dash-ctx__grp">
          <span class="dash-ctx__k">{{ t('admin.insight.dash.ctx.today') }}</span>
          <span>{{ t('admin.insight.dash.ctx.requests') }} <b class="num">{{ full(st?.today_requests, 'requests') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.tokens') }} <b class="num">{{ compact(st?.today_tokens, 'tokens') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.actual') }} <b class="num">{{ full(st?.today_actual_cost, 'money') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.accountCost') }} <b class="num">{{ full(st?.today_account_cost, 'money') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.standard') }} <b class="num">{{ full(st?.today_cost, 'money') }}</b></span>
        </span>
        <span class="dash-ctx__grp">
          <span class="dash-ctx__k">{{ t('admin.insight.dash.ctx.total') }}</span>
          <span>{{ t('admin.insight.dash.ctx.requests') }} <b class="num">{{ full(st?.total_requests, 'requests') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.tokens') }} <b class="num">{{ compact(st?.total_tokens, 'tokens') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.actual') }} <b class="num">{{ full(st?.total_actual_cost, 'money') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.accountCost') }} <b class="num">{{ full(st?.total_account_cost, 'money') }}</b></span>
          <span>{{ t('admin.insight.dash.ctx.standard') }} <b class="num">{{ full(st?.total_cost, 'money') }}</b></span>
        </span>
      </footer>
    </UiPaper>

    <DashboardDrawers
      ref="drawers"
      :d="d"
      :range-text="dayText || rangeText"
      @open-model="(id) => (openModelId = id)"
      @open-user="(id) => (openUserId = id)"
      @go-usage="goToUserUsage"
    />
  </AppLayout>
</template>

<script setup lang="ts">
/*
 * Admin dashboard (round-8 prototype pages/dashboard.js; wiring table §一). One paper: the KPI band (requests, Token,
 * revenue tabs and the accounts cell) runs into the main chart; the model flow list on its right; the Top 12 lines and
 * their list; the context row. The selected metric drives the chart, the model list, the Top 12 and the backdrop's
 * light; the chart's cursor drives the KPI figures (60ms after it arrives) and the Top 12's rule.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import UiPaper from '@/components/ui/UiPaper.vue'
import KpiBand from '@/components/ui/KpiBand.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import Icon from '@/components/icons/Icon.vue'
import { AreaChart, FocusLines, Spark, FlowList, type AreaChartData, type FocusLinesData, type FlowRow, type MorphMode, type ReadHow } from '@/components/viz'
import type { KpiCellDef, MenuItem } from '@/components/ui/types'
import InsightRange from '@/components/admin/insight/InsightRange.vue'
import InsightTokenParts from '@/components/admin/insight/InsightTokenParts.vue'
import { partChart, partValue, type TokenPart } from '@/components/admin/insight/tokenParts'
import { usePhone } from '@/components/admin/insight/usePhone'
import AccountCounts, { type CountItem } from '@/components/admin/dashboard/AccountCounts.vue'
import DashboardDrawers from '@/components/admin/dashboard/DashboardDrawers.vue'
import { useDashboard, type ModelSource } from '@/components/admin/dashboard/useDashboard'
import { elapsedMinutes, hhmm, layByKey, localDate, shortDay, slotLabels, type Gran, type RangeId, type DateSpan } from '@/components/admin/insight/insightTime'
import { METRICS, METRIC_ORDER, axisFormat, compact, compactHero, duration, full, known, rankColor, rankSlot, share, sumOf, type InsightMetric } from '@/components/admin/insight/insightFormat'
import { useBatchImageAccess } from '@/composables/useBatchImageAccess'
import { useAppStore } from '@/stores/app'
import { isMotionReduced } from '@/composables/useAppearance'
import type { ModelStat } from '@/types'
import '@/components/admin/dashboard/dashboard.css'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const { canUseBatchImage, refreshBatchImageAccess } = useBatchImageAccess()

const REFRESH_MS = 30_000
const RANGES: RangeId[] = ['today', 'h24', 'd7', 'd30', 'custom']
/** The page state the address asks for, normalised (an unknown value falls back as on entry). */
function stateFromQuery() {
  const q = (k: string) => (typeof route.query[k] === 'string' ? (route.query[k] as string) : null)
  const qRange = q('range') as RangeId | null
  const qFrom = q('from')
  const qTo = q('to')
  const range: RangeId = qRange && RANGES.includes(qRange) && (qRange !== 'custom' || (qFrom && qTo)) ? qRange : 'today'
  return {
    range,
    custom: range === 'custom' && qFrom && qTo ? { start: qFrom, end: qTo } : null,
    metric: (['requests', 'tokens', 'cost'] as const).find((x) => x === q('metric')) ?? 'tokens',
    source: (['requested', 'upstream', 'mapping'] as const).find((x) => x === q('source')) ?? 'requested'
  }
}

const d = useDashboard(stateFromQuery())

const m = computed(() => METRICS[d.S.metric])
const st = computed(() => d.stats.value)
const today = computed(() => localDate(new Date(d.now.value)))
const nowText = computed(() => hhmm(new Date(d.now.value).toISOString()) ?? '')
const labels = computed(() => slotLabels(d.view.value, locale.value))

/* ---------------- phone ---------------- */
const isPhone = usePhone()

/* ---------------- URL state ---------------- */
function writeQuery() {
  const query: Record<string, string> = {}
  if (d.S.range !== 'today') query.range = d.S.range
  if (d.S.range === 'custom' && d.S.custom) {
    query.from = d.S.custom.start
    query.to = d.S.custom.end
  }
  if (d.S.metric !== 'tokens') query.metric = d.S.metric
  if (d.S.source !== 'requested') query.source = d.S.source
  void router.replace({ query })
}
/*
 * The same page can be reached again with another address (a link or router.push to /admin/dashboard?…): the view
 * is reused, so the state follows the address. The page's own writes come back here equal and change nothing.
 */
const ownPath = route.path
watch(
  () => [route.path, route.query.range, route.query.from, route.query.to, route.query.metric, route.query.source],
  () => {
    if (route.path !== ownPath) return
    const next = stateFromQuery()
    const c = d.S.custom
    const rangeMoved = next.range !== d.S.range || next.custom?.start !== c?.start || next.custom?.end !== c?.end
    if (next.metric !== d.S.metric) setMetric(next.metric, false)
    if (next.source !== d.S.source) d.S.source = next.source
    if (rangeMoved) {
      userChange()
      d.S.range = next.range
      d.S.custom = next.custom
      d.S.gran = null
      reloadRange()
    }
  }
)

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
/** Reloads the range's data and says so when the new range could not be read (its old figures are gone). */
function reloadRange() {
  void d.loadRange().then(() => {
    if (d.failed.snapshot) appStore.showError(t('admin.dashboard.failedToLoad'))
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
function setMetric(id: InsightMetric, write = true) {
  if (id === d.S.metric) return
  userChange()
  sparkMode.value = 'none'
  d.S.metric = id
  d.S.focus = null
  if (write) writeQuery()
}
function setSource(src: ModelSource) {
  d.S.source = src
  writeQuery()
}
const customText = computed(() => {
  const c = d.S.custom
  if (!c) return ''
  return c.start === c.end ? shortDay(c.start) : `${shortDay(c.start)} – ${shortDay(c.end)}`
})
const rangeText = computed(() => {
  if (d.S.range === 'custom') return customText.value
  return t(`admin.insight.range.${d.S.range}`)
})
// The last 24 hours read by hour only: by day they would be two calendar days.
const granOptions = computed(() => [
  { value: 'hour' as Gran, label: t('admin.insight.gran.hour') },
  { value: 'day' as Gran, label: t('admin.insight.gran.day'), disabled: d.S.range === 'h24' }
])
/*
 * The model list, the Top 12 and its ranking, the account cost and the drawers read whole dates (their endpoints take
 * no hours): on the last 24 hours that is yesterday and today, written beside them; the chart and KPIs are the 24 hours.
 */
const dayText = computed(() => (d.S.range === 'h24' ? `${shortDay(d.span.value.start)} – ${shortDay(d.span.value.end)}` : ''))
const sourceOptions = computed(() => [
  { value: 'requested' as ModelSource, label: t('admin.insight.dash.models.requested') },
  { value: 'upstream' as ModelSource, label: t('admin.insight.dash.models.upstream') },
  { value: 'mapping' as ModelSource, label: t('admin.insight.dash.models.mapping') }
])

/* ---------------- bar ---------------- */
const stamp = computed(() =>
  d.generatedAt.value ? { time: hhmm(d.generatedAt.value) ?? stampTime(new Date()), tip: t('admin.insight.stampTip') } : null
)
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
  void d.loadTick().catch(() => undefined)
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
function manualRefresh() {
  userChange()
  void d.loadAll().then(() => {
    if (d.failed.snapshot) appStore.showError(t('admin.dashboard.failedToLoad'))
  })
}

const moreBtn = ref<InstanceType<typeof UiButton> | null>(null)
const moreAnchor = computed(() => (moreBtn.value?.$el as HTMLElement | undefined) ?? null)
const moreOpen = ref(false)
/** Batch images (behind its permission) */
const moreItems = computed<MenuItem[]>(() =>
  canUseBatchImage.value ? [{ key: 'batch', label: t('admin.insight.dash.actions.batchImage'), icon: 'sparkles' as const }] : []
)
function onMore(item: MenuItem) {
  if (item.key === 'batch') void router.push('/batch-image')
}

/* ---------------- KPI band ---------------- */
/*
 * Round 17 (owner: dashboard 「A」): 请求 · Token · 实收 · RPM · TPM · 正常账号. RPM and TPM are readings (role "read":
 * keyed by their metric's tile, never selected, the figure in the plain ink), the site's last five minutes from the
 * stats; TPM in the short form (5.83M). Their lines left the requests and Token cells.
 */
const RATE_CELLS = ['rpm', 'tpm'] as const
const cells = computed<KpiCellDef[]>(() => [
  { id: 'requests', label: t('admin.insight.metric.requests'), metric: 'request', numberKind: 'requests' },
  { id: 'tokens', label: t('admin.insight.metric.tokens'), metric: 'token', numberKind: 'tokens' },
  { id: 'cost', label: t('admin.insight.metric.cost'), metric: 'cost', numberKind: 'money' },
  { id: 'rpm', label: t('admin.insight.kpi.rpm'), role: 'read', metric: 'request', numberKind: 'requests' },
  { id: 'tpm', label: t('admin.insight.kpi.tpm'), role: 'read', metric: 'token', format: (v) => compactHero(v, 'tokens') },
  { id: 'acct', label: t('admin.insight.dash.acct.label'), role: 'static', key: false, numberKind: 'int' }
])

/** The cursor's bucket: −1 at rest. Arriving takes effect after 60ms, leaving at once. */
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
    rpm: st.value?.rpm ?? null,
    tpm: st.value?.tpm ?? null,
    acct: st.value?.normal_accounts ?? null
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

/** The KPI cells' small lines: one source for the cells and the phone's row under the band. */
/** c: the figure's meaning colour (round 10 token contract): request sky, token green, cache violet, account charge
 *  orange; plain figures keep the band's ink. */
type SubPart = { k: string; v: string; q?: string; dim?: boolean; c?: 'request' | 'token' | 'cache' | 'account' }
const subParts = computed<Record<InsightMetric, SubPart[]>>(() => {
  const reading = hover.value >= 0
  return {
    // Round 17: RPM and TPM are cells of their own now (RATE_CELLS); the average duration stays here
    requests: [{ k: t('admin.insight.kpi.avgDur'), v: avgDur.value, q: t('admin.insight.kpi.siteWide') }],
    tokens: [{ k: t('admin.insight.kpi.cacheRead'), v: cacheReadShare.value, c: 'cache' }],
    cost: [
      { k: t('admin.insight.kpi.standard'), v: compact(reading ? (hoverRow.value?.cost ?? null) : d.sums.value.cost, 'money') },
      { k: t('admin.insight.kpi.accountCost'), v: compact(d.accountCost.value, 'money'), q: reading ? t('admin.insight.kpi.rangeOnly') : dayText.value || undefined, dim: reading, c: 'account' }
    ]
  }
})

/** Phone: a sideways swipe on the band moves to the next or previous metric. */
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
  const i = METRIC_ORDER.indexOf(d.S.metric)
  const next = METRIC_ORDER[i + (dx < 0 ? 1 : -1)]
  if (next) setMetric(next)
}

const acctItems = computed<CountItem[]>(() => {
  const s = st.value
  return [
    { id: 'error', label: t('admin.insight.dash.acct.error'), value: s?.error_accounts, of: s?.total_accounts, tone: 'err' },
    { id: 'ratelimit', label: t('admin.insight.dash.acct.ratelimit'), value: s?.ratelimit_accounts, of: s?.total_accounts, tone: 'warn' },
    { id: 'overload', label: t('admin.insight.dash.acct.overload'), value: s?.overload_accounts, of: s?.total_accounts, tone: 'warn' }
  ]
})

function sparkData(id: InsightMetric) {
  const v = d.view.value
  return { values: d.loading.first ? [] : d.series(id), slots: v.times.length, partial: v.partial, color: METRICS[id].color }
}
/** The KPI sparks' dot: the main chart's cursor, else the pinned bucket */
const sparkCursor = computed(() => (hover.value >= 0 ? hover.value : d.view.value.pin))

/* ---------------- main chart ---------------- */
const compareSeries = computed(() => {
  const rows = d.compareRows.value
  if (!rows) return null
  const f = m.value.field
  return rows.map((r) => (r ? (r[f] ?? null) : null))
})
/** Under the Token metric, the part drawn instead of the total (the read-out row's toggles); null is the total. */
const part = ref<TokenPart | null>(null)
function setPart(p: TokenPart | null) {
  userChange()
  part.value = p
}
watch(() => d.S.metric, (id) => id !== 'tokens' && (part.value = null))
const partView = computed(() => (m.value.id === 'tokens' && part.value ? partChart(d.view.value.live, part.value) : null))
const trendData = computed<AreaChartData>(() => {
  const v = d.view.value
  const kind = m.value.kind
  const pv = partView.value
  if (pv) {
    const rows = d.compareRows.value
    return {
      values: d.loading.first ? [] : pv.values,
      overlays: pv.overlays,
      slots: v.times.length,
      times: v.times,
      bucketMs: v.bucketMs,
      labels: labels.value.full,
      tickLabels: labels.value.ticks,
      unit: v.gran,
      maxTicks: isPhone.value ? 5 : v.gran === 'day' ? 10 : 12,
      color: pv.color,
      partial: v.partial,
      limit: v.limit,
      pin: v.pin,
      compare: rows ? rows.map((r) => partValue(r, part.value!)) : null,
      fmtY: pv.fmtY,
      fmtChip: pv.fmtChip,
      ariaLabel: `${t('admin.insight.dash.trend')} · ${t('admin.insight.read.parts')}`
    }
  }
  return {
    values: d.loading.first ? [] : d.series(d.S.metric),
    slots: v.times.length,
    times: v.times,
    bucketMs: v.bucketMs,
    labels: labels.value.full,
    tickLabels: labels.value.ticks,
    unit: v.gran,
    maxTicks: isPhone.value ? 5 : v.gran === 'day' ? 10 : 12,
    color: m.value.color,
    partial: v.partial,
    limit: v.limit,
    pin: v.pin,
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
  return (d.models[d.S.source] ?? []).slice().sort((a, b) => (b[f] ?? 0) - (a[f] ?? 0) || a.model.localeCompare(b.model))
})
const modelTotal = computed(() => sumOf(modelList.value, (x) => x[m.value.field]))
const modelRows = computed<FlowRow[]>(() => {
  const f = m.value.field
  const kind = m.value.kind
  const list = modelList.value
  const total = modelTotal.value ?? 0
  // Colour slots are fixed per source in the order first seen by Token (prototype R1-5).
  for (const x of list.slice().sort((a, b) => b.total_tokens - a.total_tokens)) rankSlot(`dash.${d.S.source}`, x.model)
  const top = list.length > MODEL_TOP + 1 ? list.slice(0, MODEL_TOP) : list
  const rest = list.length > MODEL_TOP + 1 ? list.slice(MODEL_TOP) : []
  const meta = (x: ModelStat) =>
    m.value.id === 'tokens'
      ? t('admin.insight.dash.models.metaTokens', { req: compact(x.requests, 'requests'), cost: compact(x.actual_cost, 'money') })
      : m.value.id === 'cost'
        ? t('admin.insight.dash.models.metaCost', { tok: compact(x.total_tokens, 'tokens'), cost: compact(x.account_cost, 'money') })
        : t('admin.insight.dash.models.metaRequests', { tok: compact(x.total_tokens, 'tokens'), cost: compact(x.actual_cost, 'money') })
  const rows: FlowRow[] = top.map((x) => ({
    id: x.model,
    name: x.model,
    value: compact(x[f], kind),
    meta: meta(x),
    share: total > 0 ? (x[f] ?? 0) / total : 0,
    pct: share(x[f], total),
    color: rankColor(rankSlot(`dash.${d.S.source}`, x.model)),
    act: 'open',
    actLabel: t('admin.insight.dash.models.open', { name: x.model })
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
const openModelId = ref<string | null>(null)
const drawers = ref<InstanceType<typeof DashboardDrawers> | null>(null)
function openModel(row: FlowRow) {
  drawers.value?.openModel(String(row.id), d.S.source)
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
function onRestPick(item: MenuItem) {
  drawers.value?.openModel(item.key, d.S.source)
}

/* ---------------- Top 12 ---------------- */
const focusId = computed(() => {
  const users = d.top.value.users
  if (d.S.focus != null && users.some((u) => u.id === d.S.focus)) return d.S.focus
  return users[0]?.id ?? null
})
watch(focusId, (id) => {
  if (d.top.value.mode === 'list' && d.S.focus !== id && id != null) d.S.focus = id
})
const focusUser = computed(() => d.top.value.users.find((u) => u.id === focusId.value) ?? null)
const previewUser = ref<number | null>(null)
const t12Idx = ref(-1)
const t12Cursor = ref<number | null>(null)
const t12Series = computed(() => {
  const T = d.top.value
  const v = d.view.value
  if (T.mode === 'lines') return T.users.map((u) => ({ id: u.id, name: u.name, values: u.values ?? [] }))
  if (T.mode === 'list' && focusUser.value && d.focusTrend.value) {
    const rows = layByKey(v.times, v.gran, d.focusTrend.value, (p) => p.date).map((p) => p?.requests ?? null)
    return [{ id: focusUser.value.id, name: focusUser.value.name, values: rows.slice(0, v.limit + 1) }]
  }
  return []
})
const focusSeries = computed(() => t12Series.value.find((s) => s.id === focusId.value) ?? null)
const t12Title = computed(() => {
  const name = d.S.metric === 'cost' ? t('admin.insight.metric.actual') : t(`admin.insight.metric.${d.S.metric}`)
  const n = d.top.value.users.length
  return n ? t('admin.insight.dash.t12.title', { metric: name, n }) : t('admin.insight.dash.t12.titleEmpty', { metric: name })
})
const t12Data = computed<FocusLinesData>(() => {
  const v = d.view.value
  const u = focusUser.value
  const kind = m.value.kind
  return {
    series: t12Series.value,
    focus: focusId.value,
    color: m.value.color,
    times: v.times,
    bucketMs: v.bucketMs,
    labels: labels.value.full,
    tickLabels: labels.value.ticks,
    slots: v.times.length,
    unit: v.gran,
    maxTicks: isPhone.value ? 5 : v.gran === 'day' ? 10 : 12,
    partial: v.partial,
    limit: v.limit,
    pin: v.pin,
    fmtY: axisFormat(kind),
    endText: () => (u ? `${compact(u.value, kind)}${d.siteTotal.value != null ? ` · ${share(u.value, d.siteTotal.value)}` : ''}` : ''),
    ariaLabel: t12Title.value
  }
})
const t12Max = computed(() => Math.max(0, ...d.top.value.users.flatMap((u) => (u.values ?? []).map((x) => x ?? 0))))
const listMax = computed(() => Math.max(1, ...d.top.value.users.map((u) => u.value ?? 0)))
const ofTopShare = computed(() => {
  const i = t12Idx.value
  const all = sumOf(d.top.value.users, (u) => u.values?.[i] ?? null)
  return share(focusSeries.value?.values[i] ?? null, all)
})
/** An email as a name: the part before "@" and the "@domain" (kept whole), so a narrow column wraps between them. */
const nameHead = (name: string) => (name.includes('@') ? name.slice(0, name.indexOf('@')) : name)
const nameAt = (name: string) => (name.includes('@') ? name.slice(name.indexOf('@')) : '')
const openUserId = ref<number | null>(null)
function pickUser(id: number, e: MouseEvent) {
  if (focusId.value === id) openUser(id, e.currentTarget as HTMLElement)
  else d.S.focus = id
}
function openUser(id: number, from?: HTMLElement) {
  drawers.value?.openUser(id, from)
}
function openRanking(e: MouseEvent) {
  drawers.value?.openRanking(e.currentTarget as HTMLElement)
}
function goToUserUsage(userId: number) {
  void router.push({ path: '/admin/usage', query: { user_id: String(userId), start_date: d.span.value.start, end_date: d.span.value.end } })
}

/* ---------------- context row ---------------- */
const waterTime = computed(() => hhmm(st.value?.stats_updated_at))
const staleWater = computed(() => !!st.value && (!!st.value.stats_stale || !waterTime.value))

/* ---------------- lifecycle ---------------- */
onMounted(() => {
  document.addEventListener('visibilitychange', onVisible)
  void refreshBatchImageAccess()
  void d.loadAll().then(() => {
    if (d.failed.snapshot) appStore.showError(t('admin.dashboard.failedToLoad'))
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

