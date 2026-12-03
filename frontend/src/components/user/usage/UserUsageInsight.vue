<template>
  <UiPaper class="ux uu" :metric="m.token" data-rank-scope :style="{ '--rank-base': m.color }" :data-dur-sev="durSev" data-testid="uu-insight">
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
      <!-- A cell names its moment only while the chart is read; at rest the range is the bar's, said once there (round 11
           D2: "Today" in every cell repeated it) -->
      <template v-for="id in METRIC_ORDER" :key="`at-${id}`" #[`at-${id}`]>
        <span v-if="hover >= 0" class="num">{{ labels.full[hover] }}{{ hoverRow ? '' : ` · ${t('admin.insight.read.noData')}` }}</span>
      </template>
      <template v-for="id in METRIC_ORDER" :key="`sub-${id}`" #[`sub-${id}`]>
        <span v-for="p in subParts[id]" :key="p.k" :class="{ 'is-static': p.dim }">{{ p.k }} <b>{{ p.v }}</b><span v-if="p.q" class="kpi__q">{{ p.q }}</span></span>
      </template>
      <template v-for="id in METRIC_ORDER" :key="`spark-${id}`" #[`spark-${id}`]>
        <Spark :data="sparkData(id)" :cursor="view.pin" :mode="sparkMode" />
      </template>
      <template #sub-dur>
        <span v-if="statsFailed" class="ux-none" data-testid="uu-stats-failed">
          {{ t('admin.insight.loadFailed') }}
          <button type="button" class="uq-retry" data-testid="uu-stats-retry" @click="emit('retry-stats')">{{ t('admin.insight.retry') }}</button>
        </span>
        <span v-else>{{ t('admin.insight.usage.kpi.allRequests') }} <b>{{ full(stats?.total_requests, 'requests') }}</b></span>
      </template>
      <!-- Round 17 (owner: the usage pages get an RPM / TPM cell): the user's own last five minutes, stacked as the admin
           page's cell (UsageInsightPaper); the range, the filters and the chart's cursor leave them as they are. -->
      <template #cell-rate>
        <div v-for="r in rateRows" :key="r.id" class="ux-stat" :data-stat="r.id">
          <span class="ux-stat__k">
            <span class="kpi__name">{{ r.label }}</span>
            <span class="ux-stat__sub num"><span class="uu-rate__w">{{ t('admin.insight.kpi.last5') }}</span></span>
          </span>
          <span class="ux-stat__v t-num2 num" :data-testid="`uu-${r.id}`">
            <template v-if="r.parts"><span class="n">{{ r.parts.num }}</span><span v-if="r.parts.post" class="u post">{{ r.parts.post }}</span></template>
            <span v-else-if="ratesPhase === 'loading'" class="ux-none">{{ t('admin.insight.usage.kpi.loading') }}</span>
            <span v-else class="ux-none">{{ t('admin.insight.usage.kpi.unknown') }}</span>
          </span>
        </div>
      </template>
    </KpiBand>
    <div class="ux-kpisub num">
      <span v-for="p in subParts[metric]" :key="p.k">{{ p.k }} <b>{{ p.v }}</b></span>
    </div>

    <div class="ux-row">
      <section class="ux-cell ux-trend" :aria-label="t('admin.insight.usage.trend.label')">
        <header class="cell-head ux-trend__head">
          <div class="cell-head__read ux-read" :class="{ 'is-pinned': readHow !== 'pointer' }" data-testid="uu-read">
            <template v-if="readIdx >= 0">
              <span class="ux-read__t num">{{ labels.full[readIdx] }}</span>
              <span v-if="readRunning" class="ux-read__tag">{{ t('admin.insight.read.running', { time: nowText }) }}</span>
              <span v-if="!readRow" class="ux-read__none">{{ t('admin.insight.read.noData') }}</span>
              <template v-else>
                <span v-if="m.id === 'cost'">{{ t('admin.insight.read.actual') }}</span>
                <span class="ux-read__v num" :style="{ color: m.ink }">{{ full(readRow[m.field], m.kind) }}</span>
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
            <span v-if="trendFailed" class="ux-caveat" data-testid="uu-trend-failed">{{ t('admin.insight.loadFailed') }}</span>
            <span v-if="compareSeries" class="ux-legend"><i class="ux-legend__ghost"></i>{{ t('admin.insight.read.compareLegend') }}</span>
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
          group="uusage"
          @read="onRead"
          @cursor="onCursor"
        />
      </section>

      <section ref="distCell" class="ux-cell ux-dist" :aria-label="t('admin.insight.usage.dist.label')">
        <header class="cell-head">
          <UiSegmented
            :model-value="dist"
            :options="distOptions"
            size="sm"
            :aria-label="t('admin.insight.usage.dist.label')"
            data-testid="uu-dist"
            @update:model-value="dist = $event as Dist"
          />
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
          :swap-key="`${metric}|${dist}|${span.start}|${span.end}`"
          :aria-label="t('admin.insight.usage.dist.label')"
          @pick="pick"
          @more="openMore"
        />
        <div v-else-if="dist === 'group' && groupsFailed" class="empty" data-testid="uu-dist-failed"><p class="empty__t">{{ t('admin.insight.loadFailed') }}</p></div>
        <div v-else-if="!(dist === 'model' && modelsLoading)" class="empty"><p class="empty__t">{{ t('admin.insight.usage.dist.empty') }}</p></div>
        <!-- The models still loading: the flow's room held open, so the records under it stay put when they arrive -->
        <div v-else class="uu-dist-hold" aria-hidden="true" data-testid="uu-dist-hold"></div>
        <UiMenu v-model:open="moreOpen" :anchor="moreAnchor" :items="moreItems" placement="bottom-end" @select="pickMore" />
      </section>
    </div>
  </UiPaper>
</template>

<script setup lang="ts">
/*
 * The user usage page's first paper (batch 4, after the admin page's UsageInsightPaper): the KPI band from usage/stats
 * (requests, Token, charge; the average duration as a static reading) running into the trend; on its right the
 * distribution (models / groups / endpoints) as a flow list. A model or a group (id > 0) filters the table; an
 * endpoint is a reading only. The user's own data has no account cost, no results and no per-user contribution.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiPaper from '@/components/ui/UiPaper.vue'
import KpiBand from '@/components/ui/KpiBand.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import { AreaChart, FlowList, Spark, type AreaChartData, type FlowRow, type MorphMode, type ReadHow } from '@/components/viz'
import type { KpiCellDef, MenuItem } from '@/components/ui/types'
import type { HeroParts } from '@/components/ui/heroNumber'
import type { EndpointStat, GroupStat, ModelStat, TrendDataPoint, UsageStatsResponse } from '@/types'
import { buildSlots, elapsedMinutes, hhmm, slotLabels, type DateSpan, type Gran, type RangeId } from '@/components/admin/insight/insightTime'
import InsightTokenParts from '@/components/admin/insight/InsightTokenParts.vue'
import { durationSeverity } from '@/utils/latencyHealth'
import { partChart, partValue, type TokenPart } from '@/components/admin/insight/tokenParts'
import { METRICS, METRIC_ORDER, axisFormat, compact, compactHero, durationParts, full, known, rankColor, rankSlot, share, sumOf, type InsightMetric } from '@/components/admin/insight/insightFormat'

type Dist = 'model' | 'group' | 'endpoint'
interface DistItem { id: string; name: string; requests: number; total_tokens: number; actual_cost: number; cost: number; act: FlowRow['act']; kind: Dist; groupId?: number }

const props = defineProps<{
  stats: UsageStatsResponse | null
  /** The stats of the current filters could not be read (the figures are cleared; the band offers a retry) */
  statsFailed?: boolean
  trend: TrendDataPoint[]
  yesterday: TrendDataPoint[] | null
  range: RangeId
  span: DateSpan
  gran: Gran
  now: number
  rangeText: string
  models: ModelStat[]
  modelsLoading: boolean
  groups: GroupStat[]
  endpoints: EndpointStat[]
  filters: { model?: string | null; group_id?: number | null }
  metric: InsightMetric
  /** How the next data arrives: 'grow' on entry, 'morph' after a user change, 'none' on polling */
  mode: MorphMode
  roll?: boolean
  /** Round 17: the user's own RPM / TPM over the last five minutes (GET /usage/rates), and where their read stands */
  rates?: { rpm: number | null; tpm: number | null } | null
  ratesPhase?: 'loading' | 'loaded' | 'failed'
  /** The trend's read failed; the groups' read failed (round 17 review: each panel says so on its own) */
  trendFailed?: boolean
  groupsFailed?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:metric', v: InsightMetric): void
  (e: 'update:gran', v: Gran): void
  (e: 'filter', f: { model?: string; group_id?: number }): void
  (e: 'retry-stats'): void
}>()

const i18n = useI18n()
const { t } = i18n
const locale = computed(() => i18n.locale?.value ?? 'zh-CN')
const m = computed(() => METRICS[props.metric])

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
  { id: 'cost', label: t('admin.insight.metric.actual'), metric: 'cost', numberKind: 'money' },
  { id: 'dur', label: t('admin.insight.usage.kpi.avgDur'), role: 'static', key: false, format: durationHero },
  // Round 17: 请求 · Token · 实扣 · 平均耗时 · RPM / TPM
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
/** The average duration as a hero figure: 10.8 s, 842 ms; no requests reads "—". */
function durationHero(v: number | null | undefined): HeroParts {
  if (!known(v)) return { pre: '', num: '—', post: '', empty: true }
  const p = durationParts(v)
  return { pre: '', num: p.num, post: p.unit }
}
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
onBeforeUnmount(() => clearTimeout(hoverT))
const hoverRow = computed(() => (hover.value >= 0 ? (view.value.live[hover.value] ?? null) : null))
const kpiValues = computed(() => {
  if (hover.value >= 0) {
    const r = hoverRow.value
    return { requests: r?.requests ?? null, tokens: r?.total_tokens ?? null, cost: r?.actual_cost ?? null, dur: hasRequests.value ? (props.stats?.average_duration_ms ?? null) : null }
  }
  return {
    requests: props.stats?.total_requests ?? null,
    tokens: props.stats?.total_tokens ?? null,
    cost: props.stats?.total_actual_cost ?? null,
    dur: hasRequests.value ? (props.stats?.average_duration_ms ?? null) : null
  }
})
const hasRequests = computed(() => known(props.stats?.total_requests) && (props.stats?.total_requests ?? 0) > 0)
/** The average duration's speed tier: its figure takes the list's latency ink (userUsage.css). */
const durSev = computed(() => {
  const v = props.stats?.average_duration_ms
  return hasRequests.value && known(v) ? durationSeverity(v) : undefined
})

/** Per request: the range's (or the read bucket's) Token and charge over its requests. */
function perRequest(v: number | null | undefined, n: number | null | undefined) {
  return known(v) && known(n) && n > 0 ? v / n : null
}
const subParts = computed<Record<InsightMetric, Array<{ k: string; v: string; q?: string; dim?: boolean }>>>(() => {
  const st = props.stats
  const row = hover.value >= 0 ? hoverRow.value : null
  const reading = hover.value >= 0
  const req = reading ? (row?.requests ?? null) : (st?.total_requests ?? null)
  const tok = reading ? (row?.total_tokens ?? null) : (st?.total_tokens ?? null)
  const cost = reading ? (row?.actual_cost ?? null) : (st?.total_actual_cost ?? null)
  const cacheRead = reading ? (row?.cache_read_tokens ?? null) : (st?.total_cache_read_tokens ?? null)
  const den = reading
    ? (row ? (row.input_tokens ?? 0) + (row.cache_read_tokens ?? 0) + (row.cache_creation_tokens ?? 0) : null)
    : st ? (st.total_input_tokens ?? 0) + (st.total_cache_read_tokens ?? 0) + (st.total_cache_creation_tokens ?? 0) : null
  return {
    requests: [
      { k: t('userInsight.usage.tokPerReq'), v: compact(perRequest(tok, req), 'tokens') },
      { k: t('userInsight.usage.costPerReq'), v: compact(perRequest(cost, req), 'money') }
    ],
    tokens: [
      { k: t('admin.insight.usage.kpi.cacheRead'), v: share(cacheRead, den) },
      { k: t('admin.insight.usage.kpi.output'), v: compact(reading ? (row?.output_tokens ?? null) : st?.total_output_tokens, 'tokens') }
    ],
    cost: [{ k: t('admin.insight.usage.kpi.standard'), v: compact(reading ? (row?.cost ?? null) : st?.total_cost, 'money') }]
  }
})

/* ---------------- trend ---------------- */
const view = computed(() => buildSlots(props.trend, { range: props.range, span: props.span, gran: props.gran, now: props.now }))
const labels = computed(() => slotLabels(view.value, locale.value))
const nowText = computed(() => hhmm(new Date(props.now).toISOString()) ?? '')
const series = (id: InsightMetric) => {
  const f = METRICS[id].field
  return view.value.live.map((r) => (r ? (r[f] ?? null) : null))
}
const sparkMode = computed<MorphMode>(() => props.mode)
const chartMode = computed<MorphMode>(() => props.mode)
function sparkData(id: InsightMetric) {
  const v = view.value
  return { values: series(id), slots: v.times.length, partial: v.partial, color: METRICS[id].color }
}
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
const part = ref<TokenPart | null>(null)
watch(() => props.metric, (id) => id !== 'tokens' && (part.value = null))
const trendData = computed<AreaChartData>(() => {
  const v = view.value
  const kind = m.value.kind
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
  const pv = m.value.id === 'tokens' && part.value ? partChart(v.live, part.value) : null
  if (pv) {
    const rows = compareRows.value
    return {
      ...base,
      values: pv.values,
      overlays: pv.overlays,
      color: pv.color,
      compare: rows ? rows.map((r) => partValue(r, part.value!)) : null,
      fmtY: pv.fmtY,
      fmtChip: pv.fmtChip,
      ariaLabel: `${t('admin.insight.usage.trend.label')} · ${t('admin.insight.read.parts')}`
    }
  }
  return {
    ...base,
    values: series(props.metric),
    color: m.value.color,
    compare: compareSeries.value,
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
const readCompare = computed(() => (readIdx.value >= 0 ? (compareRows.value?.[readIdx.value] ?? null) : null))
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
const distItems = computed<DistItem[]>(() => {
  if (dist.value === 'model')
    return props.models.map((x) => ({ id: x.model, name: x.model, requests: x.requests, total_tokens: x.total_tokens, actual_cost: x.actual_cost, cost: x.cost, act: 'filter', kind: 'model' }))
  if (dist.value === 'group')
    return props.groups.map((g) => ({
      id: String(g.group_id),
      name: g.group_id > 0 ? g.group_name || `#${g.group_id}` : t('admin.insight.usage.dist.ungrouped'),
      requests: g.requests,
      total_tokens: g.total_tokens,
      actual_cost: g.actual_cost,
      cost: g.cost,
      act: g.group_id > 0 ? 'filter' : 'none',
      kind: 'group',
      groupId: g.group_id
    }))
  return props.endpoints.map((x) => ({ id: x.endpoint, name: x.endpoint || 'unknown', requests: x.requests, total_tokens: x.total_tokens, actual_cost: x.actual_cost, cost: x.cost, act: 'none', kind: 'endpoint' }))
})
const TOP = 5
const distSorted = computed(() => {
  const f = m.value.field
  return distItems.value.slice().sort((a, b) => (b[f] ?? 0) - (a[f] ?? 0) || a.name.localeCompare(b.name))
})
const distSpace = computed(() => `uusage.${dist.value}`)
const distRows = computed<FlowRow[]>(() => {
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
        ? t('admin.insight.usage.dist.metaCost', { tok: compact(x.total_tokens, 'tokens'), cost: compact(x.cost, 'money') })
        : t('admin.insight.usage.dist.metaRequests', { tok: compact(x.total_tokens, 'tokens'), cost: compact(x.actual_cost, 'money') })
  const rows: FlowRow[] = top.map((x) => ({
    id: x.id,
    name: x.name,
    value: compact(x[f], kind),
    meta: meta(x),
    share: total > 0 ? (x[f] ?? 0) / total : 0,
    pct: share(x[f], total),
    color: x.act === 'none' && x.kind === 'group' ? 'var(--rank-other)' : rankColor(rankSlot(distSpace.value, x.id)),
    act: x.act,
    actLabel: x.act === 'filter' ? t('admin.insight.usage.dist.filterBy', { name: x.name }) : undefined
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
})
/** The row the table is filtered on. */
const focusId = computed<string | null>(() => {
  const f = props.filters
  if (dist.value === 'model' && f.model) return String(f.model)
  if (dist.value === 'group' && f.group_id) return String(f.group_id)
  return null
})
function pickItem(x: DistItem) {
  if (x.act !== 'filter') return
  if (x.kind === 'model') emit('filter', { model: props.filters.model === x.id ? undefined : x.id })
  else emit('filter', { group_id: props.filters.group_id === x.groupId ? undefined : x.groupId })
}
function pick(row: FlowRow) {
  const x = distItems.value.find((i) => i.id === row.id)
  if (x) pickItem(x)
}
const moreOpen = ref(false)
const moreAnchor = ref<HTMLElement | null>(null)
const moreItems = computed<MenuItem[]>(() =>
  distSorted.value.slice(TOP).map((x) => ({
    key: x.id,
    label: x.name,
    meta: compact(x[m.value.field], m.value.kind),
    checked: x.act === 'filter' ? x.id === focusId.value : undefined,
    disabled: x.act === 'none'
  }))
)
function openMore(_row: FlowRow, el: HTMLElement) {
  moreAnchor.value = el
  moreOpen.value = true
}
function pickMore(item: MenuItem) {
  const x = distItems.value.find((i) => i.id === item.key)
  if (x) pickItem(x)
}
</script>
