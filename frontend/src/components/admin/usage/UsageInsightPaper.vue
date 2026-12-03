<template>
  <UiPaper class="ux" :metric="m.token" data-rank-scope :style="{ '--rank-base': m.color }" data-testid="usage-insight">
    <span class="mk tl"></span><span class="mk tr"></span><span class="mk bl"></span><span class="mk br"></span>
    <KpiBand
      class="ux-kpis"
      :cells="cells"
      :model-value="metric"
      :values="kpiValues"
      :roll="roll"
      :aria-label="t('admin.insight.kpi.metrics')"
      columns="repeat(3, minmax(0, 1fr)) repeat(2, minmax(0, 1.2fr))"
      @update:model-value="emit('update:metric', $event as InsightMetric)"
      @touchstart.passive="onBandTouchStart"
      @touchend="onBandTouchEnd"
    >
      <template v-for="id in METRIC_ORDER" :key="`at-${id}`" #[`at-${id}`]>
        <!-- Round 10: at rest no range word in every cell (the bar's range control already says it), as the dashboard -->
        <span v-if="hover >= 0" class="num">{{ labels.full[hover] }}{{ hoverRow ? '' : ` · ${t('admin.insight.read.noData')}` }}</span>
      </template>
      <template v-for="id in METRIC_ORDER" :key="`sub-${id}`" #[`sub-${id}`]>
        <SubLine :id="id" />
      </template>
      <template v-for="id in METRIC_ORDER" :key="`spark-${id}`" #[`spark-${id}`]>
        <Spark :data="sparkData(id)" :cursor="view.pin" :mode="sparkMode" />
      </template>
      <template #cell-stat>
        <div class="ux-stat" data-stat="dur">
          <span class="ux-stat__k">
            <span class="kpi__name">{{ t('admin.insight.usage.kpi.avgDur') }}</span>
            <span class="ux-stat__sub num"><span>{{ t('admin.insight.usage.kpi.allRequests') }} <b>{{ full(stats?.total_requests, 'requests') }}</b></span></span>
          </span>
          <span class="ux-stat__v t-num2 num" data-testid="usage-avg-dur">
            <template v-if="hasRequests"><span class="n" :class="avgDurInk">{{ durationParts(stats?.average_duration_ms).num }}</span><span class="u post">{{ durationParts(stats?.average_duration_ms).unit }}</span></template>
            <span v-else-if="!stats && statsPhase === 'loading'" class="ux-none">{{ t('admin.insight.usage.kpi.loading') }}</span>
            <span v-else class="ux-none">{{ t('admin.insight.read.noSample') }}</span>
          </span>
        </div>
        <div class="ux-stat" data-stat="p50">
          <span class="ux-stat__k">
            <span class="kpi__name">{{ t('admin.insight.usage.kpi.p50') }}</span>
            <span class="ux-stat__sub num">
              <span>{{ t('admin.insight.usage.kpi.e2e') }}</span>
              <span>{{ t('admin.insight.usage.kpi.samples') }} <b>{{ statsPhase === 'loaded' ? full(stats?.e2e_first_output_samples, 'requests') : '—' }}</b></span>
            </span>
          </span>
          <span class="ux-stat__v t-num2 num" data-testid="usage-p50">
            <span v-if="statsPhase === 'loading'" class="ux-none">{{ t('admin.insight.usage.kpi.loading') }}</span>
            <span v-else-if="statsPhase !== 'loaded'" class="ux-none">{{ t('admin.insight.usage.kpi.unknown') }}</span>
            <template v-else-if="hasP50"><span class="n" :class="p50Ink">{{ durationParts(stats?.e2e_first_output_p50_ms).num }}</span><span class="u post">{{ durationParts(stats?.e2e_first_output_p50_ms).unit }}</span></template>
            <span v-else class="ux-none">{{ t('admin.insight.read.noSample') }}</span>
          </span>
        </div>
      </template>
      <!-- Round 17 (owner: usage pages get an RPM / TPM cell): the site's last five minutes, stacked like the speed
           readings beside it; the range, the filters and the chart's cursor leave them as they are. -->
      <template #cell-rate>
        <div v-for="r in rateRows" :key="r.id" class="ux-stat" :data-stat="r.id">
          <span class="ux-stat__k">
            <span class="kpi__name">{{ r.label }}</span>
            <!-- each phrase whole: a narrow cell (1280) breaks after the "·", never inside "全站" -->
            <span class="ux-stat__sub num"><span><span class="ux-rate__w">{{ t('admin.insight.kpi.last5') }}</span> · <span class="ux-rate__w">{{ t('admin.insight.kpi.siteWide') }}</span></span></span>
          </span>
          <span class="ux-stat__v t-num2 num" :data-testid="`usage-${r.id}`">
            <template v-if="r.parts"><span class="n">{{ r.parts.num }}</span><span v-if="r.parts.post" class="u post">{{ r.parts.post }}</span></template>
            <span v-else-if="ratesPhase === 'loading'" class="ux-none">{{ t('admin.insight.usage.kpi.loading') }}</span>
            <span v-else class="ux-none">{{ t('admin.insight.usage.kpi.unknown') }}</span>
          </span>
        </div>
      </template>
    </KpiBand>
    <div class="ux-kpisub num"><SubLine :id="metric" /></div>

    <div class="ux-row">
      <section class="ux-cell ux-trend" :class="{ 'is-trend-off': trendOff.length }" :aria-label="t('admin.insight.usage.trend.label')">
        <header class="cell-head ux-trend__head">
          <div class="cell-head__read ux-read" :class="{ 'is-pinned': readHow !== 'pointer' }" data-testid="usage-read">
            <template v-if="readIdx >= 0">
              <span class="ux-read__t num">{{ labels.full[readIdx] }}</span>
              <span v-if="readRunning" class="ux-read__tag">{{ t('admin.insight.read.running', { time: nowText }) }}</span>
              <span v-if="!readRow" class="ux-read__none">{{ t('admin.insight.read.noData') }}</span>
              <template v-else>
                <span v-if="m.id === 'cost'">{{ t('admin.insight.read.actual') }}</span>
                <span class="ux-read__v num" :style="{ color: trendOff.length ? 'var(--ink-2)' : m.ink }">{{ full(readRow[m.field], m.kind) }}</span>
                <span v-if="readCompare">{{ readRunning ? t('admin.insight.read.yesterdayWhole') : t('admin.insight.read.yesterday') }} <b class="num">{{ compact(readCompare[m.field], m.kind) }}</b></span>
                <InsightTokenParts v-if="m.id === 'tokens'" :row="readRow" :selected="part" @select="(p: TokenPart | null) => (part = p)" />
                <span v-else-if="m.id === 'cost'">{{ t('admin.insight.read.standard') }} <b class="num">{{ full(readRow.cost, 'money') }}</b></span>
                <span v-else>{{ t('admin.insight.read.perMinute') }} <b class="num">{{ full(readRow.requests / readMinutes, 'requests') }}</b></span>
              </template>
            </template>
          </div>
          <span class="cell-head__spacer"></span>
          <span class="ux-trend__note">
            <!-- Round 17 review: the trend's own read failed (the distribution beside it is read on its own) -->
            <span v-if="trendFailed" class="ux-caveat" data-testid="usage-trend-failed">{{ t('admin.insight.loadFailed') }}</span>
            <span v-if="compareSeries && !trendOff.length" class="ux-legend"><i class="ux-legend__ghost"></i>{{ t('admin.insight.read.compareLegend') }}</span>
            <span v-if="trendOff.length" class="ux-caveat" data-testid="usage-trend-caveat">{{ t('admin.insight.usage.trend.notIncluded', { what: trendOff.join('、') }) }}</span>
            <span v-else-if="filters.model" class="scope-tag">{{ t('admin.insight.usage.trend.byRawModel') }}</span>
            <span class="scope-tag">{{ t('admin.insight.usage.trend.usageLog') }}</span>
          </span>
          <UiSegmented
            :model-value="gran"
            :options="granOptions"
            size="sm"
            class="ux-gran"
            :aria-label="t('admin.insight.gran.label')"
            @update:model-value="emit('update:gran', $event as Gran)"
          />
        </header>
        <AreaChart
          class="ux-trend__chart"
          :data="trendData"
          :mode="chartMode"
          :height="isPhone ? 220 : 288"
          :pad="isPhone ? { l: 8, r: 56, t: 18, b: 28 } : { l: 20, r: 62, t: 20, b: 30 }"
          group="usage"
          @read="onRead"
          @cursor="onCursor"
        />
      </section>

      <section ref="distCell" class="ux-cell ux-dist" :aria-label="t('admin.insight.usage.dist.label')">
        <header class="cell-head">
          <div class="ux-dist__tabs">
            <UiSegmented
              :model-value="dist"
              :options="distOptions"
              size="sm"
              :aria-label="t('admin.insight.usage.dist.label')"
              @update:model-value="setDist($event as Dist)"
            />
            <button
              v-if="dist !== 'group'"
              ref="srcBtn"
              type="button"
              class="ux-src"
              aria-haspopup="menu"
              :aria-label="t('admin.insight.usage.dist.source')"
              data-testid="usage-dist-source"
              @click="srcOpen = !srcOpen"
            >{{ sourceLabel }}<Icon name="chevronDown" size="xs" /></button>
            <UiMenu v-model:open="srcOpen" :anchor="srcBtn" :items="sourceItems" placement="bottom-start" @select="pickSource" />
          </div>
          <span class="cell-head__spacer"></span>
          <span v-if="distScopeAll" class="scope-tag">{{ t('admin.insight.usage.dist.all') }}</span>
        </header>
        <FlowList
          v-if="distRows.length"
          :rows="distRows"
          :row-h="46"
          :row-top="4"
          icons
          :width-el="distCell"
          :ribbon-width="(w: number) => (w > 480 ? 120 : w > 400 ? 104 : 88)"
          :focus="focusId"
          :swap-key="`${metric}|${dist}|${modelSource}|${endpointSource}|${span.start}|${span.end}`"
          :aria-label="t('admin.insight.usage.dist.label')"
          @pick="pick"
          @more="openMore"
          @aux="(row: FlowRow, el: HTMLElement) => contribOf(row, el)"
        />
        <div v-else-if="dist === 'group' && groupsFailed" class="empty" data-testid="usage-dist-failed"><p class="empty__t">{{ t('admin.insight.loadFailed') }}</p></div>
        <div v-else-if="!distLoading" class="empty"><p class="empty__t">{{ t('admin.insight.usage.dist.empty') }}</p></div>
        <UiMenu v-model:open="moreOpen" :anchor="moreAnchor" :items="moreItems" placement="bottom-end" @select="pickMore" />
      </section>
    </div>

    <UiDrawer
      :open="contrib !== null"
      :title="contrib?.name ?? ''"
      :sub="contribSub"
      :width="600"
      @update:open="(v: boolean) => !v && closeContrib()"
    >
      <template v-if="contribRow" #header>
        <dl class="dkv" :style="{ '--dkv-cols': contribRow.account_cost != null ? 5 : 4 }">
          <div><dt>{{ t('admin.insight.dash.drawer.requests') }}</dt><dd class="num">{{ full(contribRow.requests, 'requests') }}</dd></div>
          <div><dt>{{ t('admin.insight.dash.drawer.tokens') }}</dt><dd class="num">{{ compact(contribRow.total_tokens, 'tokens') }}</dd></div>
          <div><dt>{{ t('admin.insight.dash.drawer.actual') }}</dt><dd class="num">{{ full(contribRow.actual_cost, 'money') }}</dd></div>
          <div><dt>{{ t('admin.insight.dash.drawer.standard') }}</dt><dd class="num">{{ full(contribRow.cost, 'money') }}</dd></div>
          <div v-if="contribRow.account_cost != null" data-testid="contrib-account-cost"><dt>{{ t('admin.insight.usage.kpi.accountCost') }}</dt><dd class="num">{{ full(contribRow.account_cost, 'money') }}</dd></div>
        </dl>
      </template>
      <div class="dsec">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.insight.usage.contrib.topBy', { metric: metricWord, n: contribUsers?.length ?? 0 }) }}</span>
          <span v-if="contribUnaligned.length" class="dsec__read" data-testid="contrib-scope">{{ t('admin.insight.usage.contrib.notIncluded', { what: contribUnaligned.join('、') }) }}</span>
          <span v-else class="dsec__read">{{ t('admin.insight.usage.contrib.shareOf') }} <b class="num">{{ contribShare }}</b></span>
        </div>
        <p v-if="contribBusy" class="d-empty" role="status">{{ t('admin.insight.usage.kpi.loading') }}</p>
        <p v-else-if="contribFailed" class="d-empty">{{ t('admin.insight.loadFailed') }}</p>
        <p v-else-if="!contribUsers?.length" class="d-empty">{{ t('admin.insight.usage.contrib.none') }}</p>
        <div v-else class="d-rank" :style="{ '--c': m.color }">
          <div v-for="(u, i) in contribUsers" :key="u.user_id" class="d-rank__row">
            <span class="num d-rank__rk" :data-rank="i < 3 ? i + 1 : undefined">{{ String(i + 1).padStart(2, '0') }}</span>
            <span class="d-rank__nm">{{ u.email || `#${u.user_id}` }}</span>
            <span class="num d-rank__v">{{ compact(u[m.field], m.kind) }}</span>
            <span class="num d-rank__s">{{ contribUnaligned.length ? '' : share(u[m.field], contribRow?.[m.field]) }}</span>
            <span class="d-rank__bar"><i :style="{ width: barW(u[m.field], contribUnaligned.length ? contribTop : contribRow?.[m.field]) }"></i></span>
            <span class="num d-rank__meta">{{ t('admin.insight.dash.drawer.requests') }} {{ full(u.requests, 'requests') }} · {{ t('admin.insight.dash.drawer.tokens') }} {{ compact(u.total_tokens, 'tokens') }} · {{ t('admin.insight.dash.drawer.actual') }} {{ full(u.actual_cost, 'money') }} · {{ t('admin.insight.usage.kpi.accountCost') }} {{ full(u.account_cost, 'money') }}</span>
          </div>
        </div>
      </div>
    </UiDrawer>
  </UiPaper>
</template>

<script setup lang="ts">
/*
 * The usage page's first paper (round-8 prototype pages/usage.js, wiring table §四): the KPI band from usage/stats
 * (requests with success / rescued / failed, Token, cost; average duration and the end-to-end first-output P50 as
 * static readings) running into the usage-log trend; on its right the distribution (models ▾ / groups / endpoints ▾)
 * as a flow list. A requested model or a group (id > 0) filters the table; an upstream model, a mapping or an endpoint
 * opens the users behind it in a drawer. When the filters hold a condition the trend cannot follow (result, request
 * ID, billing mode) the sparks fold away and the chart says what it leaves out.
 */
import { computed, defineComponent, h, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiPaper from '@/components/ui/UiPaper.vue'
import KpiBand from '@/components/ui/KpiBand.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import Icon from '@/components/icons/Icon.vue'
import { AreaChart, FlowList, Spark, type AreaChartData, type FlowRow, type MorphMode, type ReadHow } from '@/components/viz'
import type { KpiCellDef, MenuItem } from '@/components/ui/types'
import { getUserBreakdown } from '@/api/admin/dashboard'
import { contribQuery, type Unaligned } from './usageContrib'
// The contribution drawer's ranked rows (.d-rank) are styled with the dashboard's drawers; a direct visit here needs them too.
import '@/components/admin/dashboard/dashboard.css'
import type { AdminUsageStatsResponse, AdminUsageQueryParams } from '@/api/admin/usage'
import type { EndpointStat, GroupStat, ModelStat, TrendDataPoint, UserBreakdownItem } from '@/types'
import { buildSlots, elapsedMinutes, hhmm, rangeParams, slotLabels, type DateSpan, type Gran, type RangeId, type TimeWindow } from '@/components/admin/insight/insightTime'
import InsightTokenParts from '@/components/admin/insight/InsightTokenParts.vue'
import { LATENCY_TEXT_CLASSES, durationSeverity, firstTokenSeverity } from '@/utils/latencyHealth'
import { partChart, partValue, type TokenPart } from '@/components/admin/insight/tokenParts'
import { METRICS, METRIC_ORDER, axisFormat, compact, compactHero, durationParts, full, known, rankColor, rankSlot, share, sumOf, type InsightMetric } from '@/components/admin/insight/insightFormat'

type Dist = 'model' | 'group' | 'endpoint'
type ModelSource = 'requested' | 'upstream' | 'mapping'
type EndpointSource = 'inbound' | 'upstream' | 'path'
interface DistItem { id: string; name: string; requests: number; total_tokens: number; actual_cost: number; cost: number; account_cost?: number; act: FlowRow['act']; kind: 'model' | 'group' | 'endpoint'; source?: string; groupId?: number }

const props = defineProps<{
  stats: AdminUsageStatsResponse | null
  statsPhase: 'loading' | 'loaded' | 'failed' | 'blocked'
  trend: TrendDataPoint[]
  yesterday: TrendDataPoint[] | null
  range: RangeId
  span: DateSpan
  gran: Gran
  now: number
  rangeText: string
  models: Record<ModelSource, ModelStat[]>
  modelsLoading: boolean
  groups: GroupStat[]
  endpoints: Record<EndpointSource, EndpointStat[]>
  filters: AdminUsageQueryParams
  metric: InsightMetric
  modelSource: ModelSource
  endpointSource: EndpointSource
  /** How the next data arrives: 'grow' on entry, 'morph' after a user change, 'none' on polling */
  mode: MorphMode
  /** Roll the main figures (an automatic refresh) */
  roll?: boolean
  /** Round 17: the site's RPM / TPM over the last five minutes (GET /admin/usage/rates), and where their read stands */
  rates?: { rpm: number | null; tpm: number | null } | null
  ratesPhase?: 'loading' | 'loaded' | 'failed'
  /** The trend's read failed; the groups' read failed (round 17 review: each panel says so on its own) */
  trendFailed?: boolean
  groupsFailed?: boolean
  /**
   * The rolling window each distribution was read over (the last 24 hours; null for a read by dates). A row's drawer
   * reads its users over the same window, so they add up to the row's figure; a window computed when the drawer opens
   * would be later than the distribution's and could pass 100%.
   */
  windows?: { model?: Partial<Record<ModelSource, TimeWindow | null>>; group?: TimeWindow | null; endpoint?: TimeWindow | null }
}>()

const emit = defineEmits<{
  (e: 'update:metric', v: InsightMetric): void
  (e: 'update:gran', v: Gran): void
  (e: 'update:modelSource', v: ModelSource): void
  (e: 'update:endpointSource', v: EndpointSource): void
  (e: 'filter', f: { model?: string; group_id?: number }): void
}>()

const i18n = useI18n()
const { t } = i18n
/** The UI language for dates (Intl); tests may give no locale. */
const locale = computed(() => i18n.locale?.value ?? 'zh-CN')
const m = computed(() => METRICS[props.metric])
const metricWord = computed(() => (props.metric === 'cost' ? t('admin.insight.metric.actual') : t(`admin.insight.metric.${props.metric}`)))

/* ---------------- phone ---------------- */
const isPhone = ref(false)
let mq: MediaQueryList | null = null
const onMq = () => (isPhone.value = !!mq?.matches)
onMounted(() => {
  mq = window.matchMedia('(max-width: 820px)')
  onMq()
  mq.addEventListener?.('change', onMq)
})
onBeforeUnmount(() => mq?.removeEventListener?.('change', onMq))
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
  const next = METRIC_ORDER[METRIC_ORDER.indexOf(props.metric) + (dx < 0 ? 1 : -1)]
  if (next) emit('update:metric', next)
}

/* ---------------- KPI band ---------------- */
const cells = computed<KpiCellDef[]>(() => [
  { id: 'requests', label: t('admin.insight.metric.requests'), metric: 'request', numberKind: 'requests' },
  { id: 'tokens', label: t('admin.insight.metric.tokens'), metric: 'token', numberKind: 'tokens' },
  { id: 'cost', label: t('admin.insight.metric.spend'), metric: 'cost', numberKind: 'money' },
  { id: 'stat', label: t('admin.insight.usage.kpi.avgDur'), role: 'static', key: false },
  // Round 17: 请求 · Token · 费用 · 平均耗时 / 首输出 P50 · RPM / TPM
  { id: 'rate', label: `${t('admin.insight.kpi.rpm')} / ${t('admin.insight.kpi.tpm')}`, role: 'static', key: false }
])
/** The RPM / TPM cell's two rows: RPM in full (412), TPM short (5.83M); none while unknown. */
const rateRows = computed(() => {
  const r = props.rates
  return [
    { id: 'rpm', label: t('admin.insight.kpi.rpm'), parts: r && known(r.rpm) ? { num: full(r.rpm, 'requests'), post: '' } : null },
    { id: 'tpm', label: t('admin.insight.kpi.tpm'), parts: r && known(r.tpm) ? compactHero(r.tpm, 'tokens') : null }
  ]
})
/*
 * The chart's cursor (a pointer, or a finger held on the chart on a phone) reads its bucket into the three KPIs, as
 * on the dashboard: arriving takes effect after 60ms, leaving at once restores the range's figures. When the trend
 * cannot follow the filters (it counts usage logs only), the KPIs stay the range's and the chart keeps its caveat.
 */
const hover = ref(-1)
let hoverT: ReturnType<typeof setTimeout> | undefined
function onCursor(i: number | null) {
  clearTimeout(hoverT)
  if (i == null || trendOff.value.length) {
    hover.value = -1
    return
  }
  hoverT = setTimeout(() => (hover.value = i), 60)
}
onBeforeUnmount(() => clearTimeout(hoverT))
const hoverRow = computed(() => (hover.value >= 0 ? (view.value.live[hover.value] ?? null) : null))
const kpiValues = computed(() => {
  if (hover.value >= 0) {
    const r = hoverRow.value
    return { requests: r?.requests ?? null, tokens: r?.total_tokens ?? null, cost: r?.actual_cost ?? null }
  }
  return {
    requests: props.stats?.total_requests ?? null,
    tokens: props.stats?.total_tokens ?? null,
    cost: props.stats?.total_actual_cost ?? null
  }
})
const hasRequests = computed(() => known(props.stats?.total_requests) && (props.stats?.total_requests ?? 0) > 0)
/** The two speed readings in the list's latency inks: fast green, then amber, orange, red (utils/latencyHealth). */
const avgDurInk = computed(() => {
  const v = props.stats?.average_duration_ms
  return known(v) ? LATENCY_TEXT_CLASSES[durationSeverity(v)] : undefined
})
const p50Ink = computed(() => {
  const v = props.stats?.e2e_first_output_p50_ms
  return known(v) ? LATENCY_TEXT_CLASSES[firstTokenSeverity(v)] : undefined
})
const hasP50 = computed(() => known(props.stats?.e2e_first_output_samples) && (props.stats?.e2e_first_output_samples ?? 0) > 0 && known(props.stats?.e2e_first_output_p50_ms))

/**
 * The cells' small lines: results (1–3 only; they need not add up to all requests), cache read and output, cost.
 * While the chart's cursor reads a bucket, what the bucket has follows it; what only the range has (results, account
 * cost) stays and says so.
 */
const SubLine = defineComponent({
  props: { id: { type: String, required: true } },
  setup(p) {
    return () => {
      const st = props.stats
      const row = hover.value >= 0 ? hoverRow.value : null
      const reading = hover.value >= 0
      const b = (v: string) => h('b', v)
      const rangeOnly = () => h('span', { class: 'kpi__q' }, t('admin.insight.kpi.rangeOnly'))
      if (p.id === 'requests')
        return h('span', { class: ['ux-results', { 'is-static': reading }] }, [
          ...[
            ['ok', 'success', st?.success] as const,
            ['warn', 'rescued', st?.rescued] as const,
            ['err', 'failed', st?.failed] as const
          ].map(([tone, k, v]) => h('span', { class: 'ux-res', 'data-tone': tone }, [h('i', { class: 'status__dot' }), t(`admin.insight.usage.kpi.${k}`), b(compact(v, 'requests'))])),
          ...(reading ? [rangeOnly()] : [])
        ])
      if (p.id === 'tokens') {
        const ratio = reading ? partValue(row, 'hit_rate') : st?.cache_ratio != null ? st.cache_ratio * 100 : null
        return [
          h('span', [t('admin.insight.usage.kpi.cacheRead'), ' ', h('b', { 'data-c': 'cache' }, ratio != null ? `${ratio.toFixed(1)}%` : '—')]),
          h('span', [t('admin.insight.usage.kpi.output'), ' ', h('b', { 'data-c': 'token' }, compact(reading ? (row?.output_tokens ?? null) : st?.total_output_tokens, 'tokens'))])
        ]
      }
      return [
        h('span', [t('admin.insight.usage.kpi.standard'), ' ', b(compact(reading ? (row?.cost ?? null) : st?.total_cost, 'money'))]),
        // The account's billing in the list's "A $…" orange (original stats cards and table): the account-charge token,
        // 4.5:1 on the paper in both themes (review 9 #7)
        h('span', { class: { 'is-static': reading } }, [t('admin.insight.usage.kpi.accountCost'), ' ', h('b', [h('span', { class: 'amt-account', 'data-testid': 'usage-kpi-account-cost' }, compact(st?.total_account_cost, 'money'))]), ...(reading ? [rangeOnly()] : [])])
      ]
    }
  }
})
/* ---------------- trend ---------------- */
const view = computed(() => buildSlots(props.trend, { range: props.range, span: props.span, gran: props.gran, now: props.now }))
const labels = computed(() => slotLabels(view.value, locale.value))
const nowText = computed(() => hhmm(new Date(props.now).toISOString()) ?? '')
/** Conditions the usage-log trend cannot follow (it counts usage logs only). */
const trendOff = computed(() => {
  const f = props.filters
  const out: string[] = []
  if (f.result != null) out.push(t('admin.insight.usage.trend.result'))
  if (f.request_id) out.push(t('admin.insight.usage.trend.requestId'))
  if (f.billing_mode) out.push(t('admin.insight.usage.trend.billingMode'))
  return out
})
const series = (id: InsightMetric) => {
  const f = METRICS[id].field
  return view.value.live.map((r) => (r ? (r[f] ?? null) : null))
}
const sparkMode = computed<MorphMode>(() => (props.mode === 'grow' ? 'grow' : props.mode))
const chartMode = computed<MorphMode>(() => props.mode)
function sparkData(id: InsightMetric) {
  const v = view.value
  return { values: trendOff.value.length ? [] : series(id), slots: v.times.length, partial: v.partial, color: METRICS[id].color }
}
/** Yesterday at the same hour (today, no filters). */
const compareRows = computed(() => {
  if (props.range !== 'today' || !props.yesterday || props.gran !== 'hour') return null
  const byHour = new Map<number, TrendDataPoint>()
  for (const p of props.yesterday) {
    const hh = Number(p.date.slice(11, 13))
    if (Number.isFinite(hh)) byHour.set(hh, p)
  }
  return view.value.times.map((tm) => byHour.get(new Date(tm).getHours()) ?? null)
})
const compareSeries = computed(() => compareRows.value?.map((r) => (r ? (r[m.value.field] ?? null) : null)) ?? null)
/** Under the Token metric, the part drawn instead of the total (the read-out row's toggles); null is the total. */
const part = ref<TokenPart | null>(null)
watch(() => props.metric, (id) => id !== 'tokens' && (part.value = null))
const trendData = computed<AreaChartData>(() => {
  const v = view.value
  const kind = m.value.kind
  const off = trendOff.value.length > 0
  const pv = m.value.id === 'tokens' && part.value ? partChart(v.live, part.value) : null
  if (pv) {
    const rows = compareRows.value
    return {
      values: pv.values,
      overlays: pv.overlays,
      slots: v.times.length,
      times: v.times,
      bucketMs: v.bucketMs,
      labels: labels.value.full,
      tickLabels: labels.value.ticks,
      unit: v.gran,
      maxTicks: isPhone.value ? 5 : v.gran === 'day' ? 10 : 12,
      color: off ? 'var(--ink-3)' : pv.color,
      partial: v.partial,
      limit: v.limit,
      pin: v.pin,
      compare: off || !rows ? null : rows.map((r) => partValue(r, part.value!)),
      fmtY: pv.fmtY,
      fmtChip: pv.fmtChip,
      ariaLabel: `${t('admin.insight.usage.trend.label')} · ${t('admin.insight.read.parts')}`
    }
  }
  return {
    values: series(props.metric),
    slots: v.times.length,
    times: v.times,
    bucketMs: v.bucketMs,
    labels: labels.value.full,
    tickLabels: labels.value.ticks,
    unit: v.gran,
    maxTicks: isPhone.value ? 5 : v.gran === 'day' ? 10 : 12,
    color: off ? 'var(--ink-3)' : m.value.color,
    partial: v.partial,
    limit: v.limit,
    pin: v.pin,
    compare: off ? null : compareSeries.value,
    fmtY: axisFormat(kind),
    fmtChip: (x: number) => compact(x, kind),
    ariaLabel: t('admin.insight.usage.trend.label')
  }
})
const readIdx = ref(-1)
const readHow = ref<ReadHow>('pin')
function onRead(i: number, how: ReadHow) {
  readIdx.value = i
  readHow.value = how
}
const readRow = computed(() => (readIdx.value >= 0 ? (view.value.live[readIdx.value] ?? null) : null))
const readRunning = computed(() => readIdx.value === view.value.limit && view.value.partial)
const readCompare = computed(() => (readIdx.value >= 0 && !trendOff.value.length ? (compareRows.value?.[readIdx.value] ?? null) : null))
const readMinutes = computed(() => elapsedMinutes(view.value, readIdx.value, props.now))
// The last 24 hours read by the hour only: by day they would be two calendar days (as on the dashboard).
const granOptions = computed(() => [
  { value: 'hour' as Gran, label: t('admin.insight.gran.hour') },
  { value: 'day' as Gran, label: t('admin.insight.gran.day'), disabled: props.range === 'h24' }
])

/* ---------------- distribution ---------------- */
const distCell = ref<HTMLElement | null>(null)
const dist = ref<Dist>('model')
const distOptions = computed(() => [
  { value: 'model' as Dist, label: t('admin.insight.usage.dist.model') },
  { value: 'group' as Dist, label: t('admin.insight.usage.dist.group') },
  { value: 'endpoint' as Dist, label: t('admin.insight.usage.dist.endpoint') }
])
function setDist(d: Dist) {
  dist.value = d
}
const srcBtn = ref<HTMLElement | null>(null)
const srcOpen = ref(false)
const MODEL_SRC: ModelSource[] = ['requested', 'upstream', 'mapping']
const ENDPOINT_SRC: EndpointSource[] = ['inbound', 'upstream', 'path']
const srcKey = (s: string) => (dist.value === 'endpoint' ? ({ inbound: 'inbound', upstream: 'upstreamEndpoint', path: 'path' } as Record<string, string>)[s] : s)
const sourceLabel = computed(() => t(`admin.insight.usage.dist.${srcKey(dist.value === 'model' ? props.modelSource : props.endpointSource)}`))
const sourceItems = computed<MenuItem[]>(() =>
  (dist.value === 'model' ? MODEL_SRC : ENDPOINT_SRC).map((s) => ({
    key: s,
    label: t(`admin.insight.usage.dist.${srcKey(s)}`),
    checked: s === (dist.value === 'model' ? props.modelSource : props.endpointSource)
  }))
)
function pickSource(item: MenuItem) {
  if (dist.value === 'model') emit('update:modelSource', item.key as ModelSource)
  else emit('update:endpointSource', item.key as EndpointSource)
}
const distLoading = computed(() => dist.value === 'model' && props.modelsLoading)

const distItems = computed<DistItem[]>(() => {
  if (dist.value === 'model') {
    const src = props.modelSource
    return (props.models[src] ?? []).map((x) => ({
      id: x.model, name: x.model, requests: x.requests, total_tokens: x.total_tokens, actual_cost: x.actual_cost, cost: x.cost, account_cost: x.account_cost,
      act: src === 'requested' ? 'filter' : 'drawer', kind: 'model', source: src
    }))
  }
  if (dist.value === 'group')
    return props.groups.map((g) => ({
      id: String(g.group_id), name: g.group_id > 0 ? g.group_name || `#${g.group_id}` : t('admin.insight.usage.dist.ungrouped'),
      requests: g.requests, total_tokens: g.total_tokens, actual_cost: g.actual_cost, cost: g.cost, account_cost: g.account_cost,
      act: g.group_id > 0 ? 'filter' : 'none', kind: 'group', groupId: g.group_id
    }))
  return (props.endpoints[props.endpointSource] ?? []).map((x) => ({
    id: x.endpoint, name: x.endpoint || 'unknown', requests: x.requests, total_tokens: x.total_tokens, actual_cost: x.actual_cost, cost: x.cost,
    act: !x.endpoint || /^unknown/.test(x.endpoint) ? 'none' : 'drawer', kind: 'endpoint', source: props.endpointSource
  }))
})
const TOP = 5
const distSorted = computed(() => {
  const f = m.value.field
  return distItems.value.slice().sort((a, b) => (b[f] ?? 0) - (a[f] ?? 0) || a.name.localeCompare(b.name))
})
const distSpace = computed(() => (dist.value === 'model' ? `usage.model.${props.modelSource}` : dist.value === 'group' ? 'usage.group' : `usage.endpoint.${props.endpointSource}`))
/* Round 11 (A0 P2-02): the flow list re-measures every row (forced layouts of the whole page) whenever it is handed a
   new array, and this computed re-runs on unrelated updates (a sort or a page of the table below). An answer with
   the same rows hands back the same array, so the list stays as it is and the click paints at once. */
let lastDistKey = ''
let lastDist: FlowRow[] = []
const distRows = computed<FlowRow[]>(() => {
  const rows = buildDistRows()
  const key = JSON.stringify(rows)
  if (key === lastDistKey) return lastDist
  lastDistKey = key
  lastDist = rows
  return rows
})
function buildDistRows(): FlowRow[] {
  const f = m.value.field
  const kind = m.value.kind
  const list = distSorted.value
  const total = sumOf(list, (x) => x[f]) ?? 0
  for (const x of distItems.value.slice().sort((a, b) => (dist.value === 'endpoint' ? b.requests - a.requests : b.total_tokens - a.total_tokens))) rankSlot(distSpace.value, x.id)
  const top = list.length > TOP + 1 ? list.slice(0, TOP) : list
  const rest = list.length > TOP + 1 ? list.slice(TOP) : []
  const meta = (x: DistItem) =>
    m.value.id === 'tokens'
      ? t('admin.insight.usage.dist.metaTokens', { req: compact(x.requests, 'requests'), cost: compact(x.actual_cost, 'money') })
      : m.value.id === 'cost'
        ? x.account_cost != null
          ? t('admin.insight.usage.dist.metaCostAcct', { tok: compact(x.total_tokens, 'tokens'), cost: compact(x.cost, 'money'), acct: compact(x.account_cost, 'money') })
          : t('admin.insight.usage.dist.metaCost', { tok: compact(x.total_tokens, 'tokens'), cost: compact(x.cost, 'money') })
        : t('admin.insight.usage.dist.metaRequests', { tok: compact(x.total_tokens, 'tokens'), cost: compact(x.actual_cost, 'money') })
  const rows: FlowRow[] = top.map((x) => ({
    id: x.id,
    name: x.name,
    value: compact(x[f], kind),
    meta: meta(x),
    share: total > 0 ? (x[f] ?? 0) / total : 0,
    pct: share(x[f], total),
    color: x.act === 'none' ? 'var(--rank-other)' : rankColor(rankSlot(distSpace.value, x.id)),
    act: x.act,
    actLabel: x.act === 'filter' ? t('admin.insight.usage.dist.filterBy', { name: x.name }) : t('admin.insight.usage.dist.openContrib', { name: x.name }),
    // A row that filters the table also opens the users behind it, from its own button.
    aux: x.act === 'filter' ? { label: t('admin.insight.usage.dist.openContrib', { name: x.name }) } : undefined
  }))
  if (rest.length) {
    const rv = sumOf(rest, (x) => x[f]) ?? 0
    const names = rest.map((x) => x.name)
    rows.push({
      id: '__more',
      name: t('admin.insight.usage.dist.other', { n: rest.length }),
      value: compact(rv, kind),
      meta: t('admin.insight.usage.dist.etc', { names: names.slice(0, 2).join('、') }),
      metaAlts: [t('admin.insight.usage.dist.etc', { names: names.slice(0, 2).join('、') }), t('admin.insight.usage.dist.etc', { names: names[0] })],
      share: total > 0 ? rv / total : 0,
      pct: share(rv, total),
      color: 'var(--rank-other)',
      act: 'more'
    })
  }
  return rows
}
/** The row the table is filtered on, or whose drawer is open. */
const focusId = computed<string | null>(() => {
  if (contrib.value && contrib.value.dist === dist.value) return contrib.value.id
  const f = props.filters
  if (dist.value === 'model' && props.modelSource === 'requested' && f.model) return String(f.model)
  if (dist.value === 'group' && f.group_id) return String(f.group_id)
  return null
})
/** Model and group lists ignore some filters (result, request ID, billing mode…): say they show everything. */
const distScopeAll = computed(() => dist.value !== 'endpoint' && trendOff.value.length > 0)

function pickItem(x: DistItem, el?: HTMLElement) {
  if (x.act === 'filter') {
    if (x.kind === 'model') emit('filter', { model: props.filters.model === x.id ? undefined : x.id })
    else emit('filter', { group_id: props.filters.group_id === x.groupId ? undefined : x.groupId })
  } else if (x.act === 'drawer') openContrib(x, el)
}
function pick(row: FlowRow, el: HTMLElement) {
  const x = distItems.value.find((i) => i.id === row.id)
  if (x) pickItem(x, el)
}
const moreOpen = ref(false)
const moreAnchor = ref<HTMLElement | null>(null)
const CONTRIB_KEY = 'contrib:'
/** The rest: each row as in the list; then, for the rows that filter, their users behind a rule. */
const moreItems = computed<MenuItem[]>(() => {
  const rest = distSorted.value.slice(TOP)
  const rows: MenuItem[] = rest.map((x) => ({
    key: x.id,
    label: x.name,
    meta: compact(x[m.value.field], m.value.kind),
    checked: x.act === 'filter' ? x.id === focusId.value : undefined,
    disabled: x.act === 'none'
  }))
  const contribs: MenuItem[] = rest
    .filter((x) => x.act === 'filter')
    .map((x, k) => ({ key: `${CONTRIB_KEY}${x.id}`, label: x.name, icon: 'users', meta: t('admin.insight.usage.dist.contrib'), separator: k === 0 }))
  return [...rows, ...contribs]
})
function openMore(_row: FlowRow, el: HTMLElement) {
  moreAnchor.value = el
  moreOpen.value = true
}
function pickMore(item: MenuItem) {
  if (item.key.startsWith(CONTRIB_KEY)) {
    const x = distItems.value.find((i) => i.id === item.key.slice(CONTRIB_KEY.length))
    if (x) openContrib(x)
    return
  }
  const x = distItems.value.find((i) => i.id === item.key)
  if (x) pickItem(x)
}
function contribOf(row: FlowRow, el: HTMLElement) {
  const x = distItems.value.find((i) => i.id === row.id)
  if (x) openContrib(x, el)
}

/* ---------------- contribution drawer ---------------- */
const contrib = ref<{ id: string; name: string; dist: Dist; kind: 'model' | 'group' | 'endpoint'; source: string; groupId?: number } | null>(null)
const contribUsers = shallowRef<UserBreakdownItem[] | null>(null)
const contribBusy = ref(false)
const contribFailed = ref(false)
let cseq = 0
/** The window (start/end) the breakdown on show was asked over, or null for dates or the rolling window read then. */
let contribAskedWindow: string | null = null
const windowKey = (w: TimeWindow | null) => (w ? `${w.start_time}/${w.end_time}` : null)
const contribRow = computed<{ requests: number; total_tokens: number; actual_cost: number; cost: number; account_cost?: number } | null>(() => {
  const c = contrib.value
  if (!c) return null
  if (c.kind === 'model') return (props.models[c.source as ModelSource] ?? []).find((x) => x.model === c.id) ?? null
  if (c.kind === 'group') return props.groups.find((g) => g.group_id === c.groupId) ?? null
  return (props.endpoints[c.source as EndpointSource] ?? []).find((x) => x.endpoint === c.id) ?? null
})
const UNALIGNED_LABEL: Record<Unaligned, string> = {
  model: 'admin.insight.usage.contrib.modelFilter',
  result: 'admin.insight.usage.trend.result',
  requestId: 'admin.insight.usage.trend.requestId',
  billingMode: 'admin.insight.usage.trend.billingMode',
  mismatch: 'admin.insight.usage.contrib.mismatch'
}
const contribAsk = computed(() => {
  const c = contrib.value
  return c ? contribQuery({ kind: c.kind, id: c.id, source: c.source, groupId: c.groupId }, props.filters) : null
})
/** Filters the contribution cannot carry: then no share, the figures alone, and what is left out. */
const contribUnaligned = computed(() => (contribAsk.value?.unaligned ?? []).map((k) => t(UNALIGNED_LABEL[k])))
const contribTop = computed(() => Math.max(0, ...(contribUsers.value ?? []).map((u) => u[m.value.field] ?? 0)))
const contribSub = computed(() => {
  const c = contrib.value
  if (!c) return undefined
  const kind = c.kind === 'group' ? t('admin.insight.usage.dist.group') : t(`admin.insight.usage.dist.${c.kind === 'model' ? c.source : srcKeyOf(c.source)}`)
  return t('admin.insight.usage.contrib.sub', { kind, range: props.rangeText })
})
const srcKeyOf = (s: string) => ({ inbound: 'inbound', upstream: 'upstreamEndpoint', path: 'path' } as Record<string, string>)[s] ?? s
const contribShare = computed(() => share(sumOf(contribUsers.value, (u) => u[m.value.field]), contribRow.value?.[m.value.field]))
const barW = (v: number | null | undefined, whole: number | null | undefined) =>
  v != null && whole && whole > 0 ? `${Math.max(0.5, Math.min(100, (v / whole) * 100)).toFixed(2)}%` : '0%'
/** The rolling window the open row's distribution was read over, if it was read over one. */
const contribWindow = computed<TimeWindow | null>(() => {
  const c = contrib.value
  if (!c || props.range !== 'h24') return null
  const w = props.windows
  if (c.kind === 'model') return w?.model?.[c.source as ModelSource] ?? null
  return (c.kind === 'group' ? w?.group : w?.endpoint) ?? null
})
async function loadContrib() {
  const ask = contribAsk.value
  if (!ask) return
  const s = ++cseq
  contribBusy.value = true
  contribFailed.value = false
  contribUsers.value = null
  try {
    // The page's range: the last 24 hours over the window the distribution was read over (round 17 review), else the
    // rolling window read now; any other range as its dates
    const params = { ...ask.params, start_date: props.span.start, end_date: props.span.end, sort_by: m.value.sortBy, limit: 50 }
    const window = contribWindow.value
    contribAskedWindow = windowKey(window)
    const r = await getUserBreakdown(window ? { ...params, start_date: undefined, end_date: undefined, ...window } : rangeParams(props.range, params))
    if (s === cseq) contribUsers.value = r.users ?? []
  } catch {
    if (s === cseq) contribFailed.value = true
  } finally {
    if (s === cseq) contribBusy.value = false
  }
}
function openContrib(x: DistItem, _el?: HTMLElement) {
  contrib.value = { id: x.id, name: x.name, dist: dist.value, kind: x.kind, source: x.source ?? 'requested', groupId: x.groupId }
  void loadContrib()
}
/** Closes the drawer and drops its users; a read still on its way is ignored. */
function closeContrib() {
  cseq++
  contrib.value = null
  contribUsers.value = null
  contribBusy.value = false
  contribFailed.value = false
  contribAskedWindow = null
}
watch(() => props.metric, () => contrib.value && void loadContrib())
watch(() => props.filters, () => contrib.value && void loadContrib(), { deep: true })
watch(() => [props.span.start, props.span.end], () => closeContrib())
// The row's distribution read again over another window (a refresh): its users follow it, whatever came between: a
// failed refresh leaves no window (round 17 review), and the one after it must still reload the users.
watch(() => windowKey(contribWindow.value), (now) => contrib.value && now && now !== contribAskedWindow && void loadContrib())
// The row gone from its distribution (read again without it, or the read failed): the drawer closes rather than keep
// the users behind a row the page no longer lists.
watch(contribRow, (row) => contrib.value && !row && closeContrib())
</script>

<style>
/* Round 17: the RPM / TPM cell, stacked as the speed readings' cell (usage.css [data-kpi="stat"]): two rows split by a
   hairline; on a phone a row of its own under them, RPM | TPM side by side, so the tabs below still run on into the
   chart. Figures in the plain ink: colour stays an accent (owner). */
.ux .kpi-band__cell[data-kpi="rate"] { display: grid; grid-template-rows: 1fr 1fr; padding: 0; }
.ux-rate__w { white-space: nowrap; }
@media (max-width: 820px) {
  .ux .ux-kpis > [data-kpi="rate"] {
    grid-column: 1 / -1; grid-row: 2; padding: 12px var(--cell-pad-x) 14px; border-right: 0;
    display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: auto; column-gap: 24px; align-items: start;
  }
  .ux .ux-kpis > [role="tab"] { grid-row: 3; }
  .ux .ux-kpis > [data-kpi="rate"] .ux-stat {
    display: grid; grid-template-columns: minmax(0, 1fr); grid-template-areas: "name" "val" "sub";
    align-items: start; row-gap: 2px; padding: 0; min-height: 0; border: 0;
  }
  .ux .ux-kpis > [data-kpi="rate"] .ux-stat__k { display: contents; }
  .ux .ux-kpis > [data-kpi="rate"] .ux-stat__k .kpi__name { grid-area: name; }
  .ux .ux-kpis > [data-kpi="rate"] .ux-stat__v { grid-area: val; font-size: 22px; }
  .ux .ux-kpis > [data-kpi="rate"] .ux-stat__sub { grid-area: sub; margin-top: 2px; gap: 0 8px; }
}
</style>
