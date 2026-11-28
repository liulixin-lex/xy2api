<script setup lang="ts">
/**
 * Dev-only demo of the viz components (/__viz). Not registered or bundled in production. Lays the components out where
 * the round-8 prototype has them at 1440 (dashboard paper, then ops paper) so screenshots compare position for
 * position. URL: ?theme=dark · ?static=1 (no animation) · ?metric=request|cost · ?range=week · ?state=empty|single.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import './demo-tokens.css'
import AreaChart from '../AreaChart.vue'
import FocusLines from '../FocusLines.vue'
import Spark from '../Spark.vue'
import FlowRibbons from '../FlowRibbons.vue'
import Histogram from '../Histogram.vue'
import ArcDial from '../ArcDial.vue'
import HBar from '../HBar.vue'
import RankBars from '../RankBars.vue'
import type { AreaChartData, ChartMarker, FocusLinesData, MorphMode, ReadHow, Tone } from '../types'
import { HOUR, MINUTE, health, latency, models, opsHour, statusCodes, today, top12, week } from './demoData'
import { formatCompactMoney, formatCompactRequests, formatCompactTokens } from '@/utils/compactNumber'

type MetricId = 'token' | 'request' | 'cost'
type RangeId = 'today' | 'week'
type StateId = 'normal' | 'empty' | 'single'

const route = useRoute()
const router = useRouter()
const q = (k: string) => (typeof route.query[k] === 'string' ? (route.query[k] as string) : null)

const theme = ref<'light' | 'dark'>(q('theme') === 'dark' ? 'dark' : 'light')
const metric = ref<MetricId>((['token', 'request', 'cost'] as const).find((m) => m === q('metric')) ?? 'token')
const range = ref<RangeId>(q('range') === 'week' ? 'week' : 'today')
const state = ref<StateId>((['empty', 'single'] as const).find((s) => s === q('state')) ?? 'normal')
const reduced = ref(false)
const mode = ref<MorphMode>('grow')

const METRICS: Record<MetricId, { label: string; color: string; fmt: (v: number | null) => string }> = {
  token: { label: 'Token', color: 'var(--m-token)', fmt: formatCompactTokens },
  request: { label: '请求', color: 'var(--m-request)', fmt: formatCompactRequests },
  cost: { label: '实收', color: 'var(--m-cost)', fmt: formatCompactMoney }
}
const m = computed(() => METRICS[metric.value])
const axisFmt = (id: MetricId) => (v: number) =>
  id === 'cost' ? (v >= 1000 ? `$${formatCompactTokens(v)}` : `$${v >= 10 ? Math.round(v) : v.toFixed(1)}`) : formatCompactTokens(v)

/* ---------- html attributes (theme, static, motion) — restored on leave ---------- */
const root = document.documentElement
const saved = { theme: root.getAttribute('data-theme'), motion: root.getAttribute('data-motion'), static: root.hasAttribute('data-static') }
watch(theme, (t) => root.setAttribute('data-theme', t), { immediate: true })
watch(reduced, (r) => (r ? root.setAttribute('data-motion', 'reduced') : saved.motion ? root.setAttribute('data-motion', saved.motion) : root.removeAttribute('data-motion')))
if (q('static') === '1') root.setAttribute('data-static', '')
onBeforeUnmount(() => {
  if (saved.theme) root.setAttribute('data-theme', saved.theme)
  else root.removeAttribute('data-theme')
  if (saved.motion) root.setAttribute('data-motion', saved.motion)
  else root.removeAttribute('data-motion')
  if (!saved.static) root.removeAttribute('data-static')
})
watch([theme, metric, range, state], () =>
  router.replace({ query: { ...route.query, theme: theme.value, metric: metric.value, range: range.value, state: state.value } })
)
/* A user-driven change morphs the curves (polling would pass 'none'). */
function setMetric(v: MetricId) {
  mode.value = 'morph'
  metric.value = v
}
function setRange(v: RangeId) {
  mode.value = 'morph'
  range.value = v
}
function setState(v: StateId) {
  mode.value = 'morph'
  state.value = v
}
const METRIC_IDS: MetricId[] = ['request', 'token', 'cost']
onMounted(() => requestAnimationFrame(() => (mode.value = 'morph')))

/* ---------- main chart ---------- */
const trend = computed<AreaChartData>(() => {
  const id = metric.value
  if (range.value === 'week') {
    const values = state.value === 'empty' ? week[id].map(() => null) : state.value === 'single' ? [week[id][6]] : week[id]
    return {
      values,
      times: week.dates.map((_, i) => today.t0 - (6 - i) * 24 * HOUR),
      bucketMs: 24 * HOUR,
      labels: week.dates.map((d) => `${Number(d.slice(5, 7))}月${Number(d.slice(8))}日`),
      tickLabels: week.dates.map((d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`),
      slots: 7,
      unit: 'day',
      maxTicks: 10,
      color: m.value.color,
      partial: true,
      fmtY: axisFmt(id),
      fmtChip: (v) => METRICS[id].fmt(v),
      ariaLabel: `${METRICS[id].label}趋势`
    }
  }
  const src = today[id]
  const values = state.value === 'empty' ? src.map(() => null) : state.value === 'single' ? [src[0]] : src
  return {
    values,
    compare: id === 'token' && state.value === 'normal' ? today.tokenYesterday : null,
    times: today.labels.map((_, i) => today.t0 + i * HOUR),
    bucketMs: HOUR,
    labels: today.labels,
    slots: today.slots,
    unit: 'hour',
    maxTicks: 12,
    color: m.value.color,
    partial: state.value === 'normal',
    limit: state.value === 'normal' ? today.limit : values.length - 1,
    pin: state.value === 'normal' ? today.pin : values.length - 1,
    fmtY: axisFmt(id),
    fmtChip: (v) => METRICS[id].fmt(v),
    ariaLabel: `${METRICS[id].label}趋势`
  }
})
const trendRead = ref<{ at: string; v: string; cmp: string | null } | null>(null)
function readTrend(i: number) {
  const d = trend.value
  const v = d.values[i]
  const c = d.compare?.[i]
  trendRead.value = { at: d.labels?.[i] ?? '', v: v == null ? '无数据' : (v as number).toLocaleString('en-US'), cmp: c == null ? null : METRICS[metric.value].fmt(c) }
}
const hover = ref<number | null>(null)

/* ---------- KPI sparks ---------- */
const sparkFor = (id: MetricId) => ({
  values: range.value === 'week' ? week[id] : today[id],
  color: METRICS[id].color,
  partial: true,
  slots: range.value === 'week' ? 7 : today.slots,
  cursor: hover.value ?? (range.value === 'week' ? 6 : today.pin)
})

/* ---------- Top 12 ---------- */
const focus = ref<number>(top12.focus)
const preview = ref<number | null>(null)
const t12 = computed<FocusLinesData>(() => ({
  series: top12.series,
  focus: focus.value,
  color: 'var(--m-token)',
  times: today.labels.map((_, i) => today.t0 + i * HOUR),
  bucketMs: HOUR,
  labels: today.labels,
  slots: today.slots,
  unit: 'hour',
  maxTicks: 12,
  partial: true,
  limit: today.limit,
  pin: today.pin,
  endText: () => {
    const u = top12.list.find((x) => x.id === focus.value)
    return u ? `${u.v} · ${u.s}` : ''
  },
  ariaLabel: 'Token 前 12 位用户'
}))
const t12Max = Math.max(...top12.series.flatMap((s) => s.values.map((v) => v ?? 0)))
const t12Read = ref('')
function readTop(i: number) {
  const s = top12.series.find((x) => x.id === focus.value)
  const v = s?.values[i]
  t12Read.value = `${today.labels[i]} · ${s?.name ?? ''} ${v == null ? '—' : v.toLocaleString('en-US')}`
}
const t12Cursor = ref<number | null>(null)

/* ---------- model flow ---------- */
const flowHl = ref<string | null>(null)
const ribbonItems = computed(() => models.map((x) => ({ id: x.id, share: x.share, color: x.color })))

/* ---------- ops ---------- */
const opsTimes = opsHour.labels.map((_, i) => opsHour.t0 + i * MINUTE)
const opsMarkers: ChartMarker[] = opsHour.markers.map((mk) => ({ ...mk, tone: mk.tone as Tone }))
const errData = computed<AreaChartData>(() => ({
  values: opsHour.err,
  times: opsTimes,
  bucketMs: MINUTE,
  labels: opsHour.labels,
  unit: 'minute',
  maxTicks: 8,
  slots: 60,
  color: 'var(--ink-2)',
  threshold: { value: 3, tone: 'err', label: '上限 3%' },
  markers: opsMarkers,
  fmtY: (v) => `${Math.round(v)}%`,
  fmtChip: (v) => `${v.toFixed(2)}%`,
  ariaLabel: '错误率'
}))
const qpsData = computed<AreaChartData>(() => ({
  values: opsHour.qps,
  times: opsTimes,
  bucketMs: MINUTE,
  labels: opsHour.labels,
  unit: 'minute',
  maxTicks: 8,
  slots: 60,
  color: 'var(--m-request)',
  markers: opsMarkers,
  fmtY: (v) => v.toFixed(0),
  fmtChip: (v) => v.toFixed(1),
  ariaLabel: 'QPS'
}))
const errRead = ref('')
const qpsRead = ref('')
const histHover = ref<number | null>(null)
const markerHit = ref('')
const rankActive = ref<string | number | null>(null)
const snapshot = [
  { k: 'CPU', v: 46 },
  { k: '内存', v: 71 },
  { k: 'DB 连接', v: 92 },
  { k: '超额', v: 112 },
  { k: '队列', v: null }
]
</script>

<template>
  <div class="viz-demo">
    <aside class="vd-rail" aria-label="演示开关">
      <h1 class="vd-title">Viz 组件</h1>
      <p class="vd-note">仅开发模式 · 临时令牌</p>
      <fieldset>
        <legend>主题</legend>
        <button v-for="t in ['light', 'dark'] as const" :key="t" type="button" :aria-pressed="theme === t" @click="theme = t">{{ t === 'light' ? '浅色' : '深色' }}</button>
      </fieldset>
      <fieldset>
        <legend>指标</legend>
        <button v-for="id in METRIC_IDS" :key="id" type="button" :aria-pressed="metric === id" @click="setMetric(id)">{{ METRICS[id].label }}</button>
      </fieldset>
      <fieldset>
        <legend>范围</legend>
        <button type="button" :aria-pressed="range === 'today'" @click="setRange('today')">今天</button>
        <button type="button" :aria-pressed="range === 'week'" @click="setRange('week')">7 天</button>
      </fieldset>
      <fieldset>
        <legend>数据</legend>
        <button type="button" :aria-pressed="state === 'normal'" @click="setState('normal')">正常</button>
        <button type="button" :aria-pressed="state === 'empty'" @click="setState('empty')">无样本</button>
        <button type="button" :aria-pressed="state === 'single'" @click="setState('single')">单点</button>
      </fieldset>
      <fieldset>
        <legend>动效</legend>
        <button type="button" :aria-pressed="!reduced" @click="reduced = false">跟随系统</button>
        <button type="button" :aria-pressed="reduced" @click="reduced = true">减少</button>
      </fieldset>
    </aside>

    <main class="vd-main">
      <section class="vd-paper" data-metric :style="{ '--metric': m.color }">
        <div class="vd-kpis" data-cmp="kpis">
          <div v-for="id in METRIC_IDS" :key="id" class="vd-kpi" :class="{ 'is-on': metric === id }" :style="{ '--c': METRICS[id].color }">
            <span class="vd-kpi__lab"><i />{{ METRICS[id].label }}</span>
            <Spark class="vd-kpi__spark" :data="sparkFor(id)" :pad="0" :mode="mode" />
          </div>
          <div class="vd-kpi vd-kpi--static" />
        </div>
        <div class="vd-grid">
          <div class="vd-cell">
            <header class="vd-head">
              <span v-if="trendRead" class="vd-read">
                <span>{{ trendRead.at }}</span><b :style="{ color: `var(--m-${metric}-ink)` }">{{ trendRead.v }}</b>
                <span v-if="trendRead.cmp">昨日 <b>{{ trendRead.cmp }}</b></span>
              </span>
            </header>
            <AreaChart
              class="vd-trend"
              data-cmp="trend"
              :data="trend"
              :mode="mode"
              :height="304"
              :pad="{ l: 20, r: 62, t: 22, b: 30 }"
              group="dash"
              @read="(i: number, _how: ReadHow) => readTrend(i)"
              @cursor="(i: number | null) => (hover = i)"
            />
          </div>
          <div class="vd-cell vd-side">
            <header class="vd-head" />
            <div class="vd-flow" data-cmp="flow" data-rank-scope :style="{ '--rank-base': m.color }">
              <FlowRibbons class="vd-ribbons" :items="ribbonItems" :width="92" :row-h="46" :row-top="6" :dim="flowHl" />
              <div class="vd-rows" :class="{ 'is-previewing': flowHl != null }">
                <div
                  v-for="r in models"
                  :key="r.id"
                  class="vd-mrow"
                  :class="{ 'is-hl': flowHl === r.id }"
                  tabindex="0"
                  @pointerenter="flowHl = r.id"
                  @pointerleave="flowHl = null"
                  @focus="flowHl = r.id"
                  @blur="flowHl = null"
                >
                  <span class="vd-mrow__nm"><i :style="{ background: r.color }" />{{ r.name }}</span>
                  <span class="vd-mrow__v">{{ r.v }}</span>
                  <span class="vd-mrow__mt">{{ r.meta }}</span>
                  <span class="vd-mrow__pc">{{ r.pc }}</span>
                </div>
              </div>
            </div>
          </div>
          <div class="vd-cell vd-cell--top">
            <header class="vd-head"><span class="vd-title2">Token 前 12 位用户</span><span class="vd-read">{{ t12Read }}</span></header>
            <FocusLines
              data-cmp="t12"
              :data="t12"
              :mode="mode"
              :preview="preview"
              :height="452"
              :pad="{ l: 20, r: 128, t: 24, b: 30 }"
              group="dash"
              @read="(i: number) => readTop(i)"
              @cursor="(i: number | null) => (t12Cursor = i)"
              @label="(id: string | number) => (markerHit = `打开 ${id}`)"
            />
          </div>
          <div class="vd-cell vd-side vd-cell--top" data-cmp="ulist">
            <header class="vd-head"><span class="vd-read">全站 <b>{{ top12.total }}</b></span></header>
            <button
              v-for="(u, k) in top12.list"
              :key="u.id"
              type="button"
              class="vd-urow"
              :aria-pressed="focus === u.id"
              @pointerenter="preview = u.id"
              @pointerleave="preview = null"
              @click="focus = u.id"
            >
              <span class="vd-urow__rk">{{ String(k + 1).padStart(2, '0') }}</span>
              <span class="vd-urow__nm">{{ u.name }}</span>
              <Spark
                variant="row"
                :data="{ values: top12.series.find((s) => s.id === u.id)?.values ?? [], slots: 24, cursor: t12Cursor ?? today.pin, color: 'var(--m-token)' }"
                :max="t12Max"
                :active="focus === u.id"
              />
              <span class="vd-urow__v">{{ u.v }}</span>
              <span class="vd-urow__s">{{ u.s }}</span>
            </button>
          </div>
        </div>
      </section>

      <section class="vd-paper vd-ops">
        <div class="vd-grid">
          <div class="vd-cell">
            <header class="vd-head"><span class="vd-title2">QPS</span><span class="vd-read">{{ qpsRead }}</span></header>
            <AreaChart
              data-cmp="qps"
              :data="qpsData"
              :mode="mode"
              :height="236"
              :pad="{ l: 20, r: 62, t: 16, b: 28 }"
              group="ops"
              @read="(i: number) => (qpsRead = `${opsHour.labels[i]} · ${opsHour.qps[i] ?? '—'}`)"
              @marker="(mk) => (markerHit = String(mk.label))"
            />
          </div>
          <div class="vd-cell vd-side vd-health">
            <ArcDial data-cmp="gauge" :value="health.value" :tone="health.tone" :size="116" aria-label="健康分 77">
              <span class="vd-hnum">{{ health.value }}</span>
            </ArcDial>
            <div class="vd-snap">
              <template v-for="s in snapshot" :key="s.k">
                <span>{{ s.k }}</span>
                <HBar :value="s.v" :warn-at="70" :err-at="90" :aria-label="`${s.k} ${s.v ?? '—'}%`" />
                <span class="vd-num">{{ s.v == null ? '—' : `${s.v}%` }}</span>
              </template>
            </div>
          </div>
          <div class="vd-cell vd-cell--top demo-ink-area">
            <header class="vd-head"><span class="vd-title2">错误率</span><span class="vd-read">{{ errRead }}</span><span class="vd-read">{{ markerHit }}</span></header>
            <AreaChart
              data-cmp="errc"
              :data="errData"
              :mode="mode"
              :height="234"
              :pad="{ l: 20, r: 62, t: 16, b: 28 }"
              group="ops"
              @read="(i: number) => (errRead = `${opsHour.labels[i]} · ${opsHour.err[i] == null ? '无样本' : `${opsHour.err[i]}%`}`)"
              @marker="(mk) => (markerHit = String(mk.label))"
            />
          </div>
          <div class="vd-cell vd-side vd-cell--top">
            <header class="vd-head"><span class="vd-title2">延迟</span></header>
            <Histogram
              data-cmp="hist"
              :data="{ ...latency, color: 'var(--m-request)', focus: histHover ?? latency.focus }"
              :height="220"
              aria-label="延迟分布"
              @cursor="(i: number | null) => (histHover = i)"
            />
            <header class="vd-head"><span class="vd-title2">状态码</span></header>
            <RankBars data-cmp="rank" compact :items="statusCodes" :active="rankActive" aria-label="状态码" @pick="(id: string | number) => (rankActive = rankActive === id ? null : id)" />
          </div>
        </div>
      </section>
    </main>
  </div>
</template>

<style>
.viz-demo {
  min-height: 100vh;
  background: var(--surface-recessed);
  color: var(--ink-1);
  font-family: var(--font-ui);
  font-size: var(--fs-ui);
}
.vd-rail {
  position: fixed;
  inset: 0 auto 0 0;
  width: 248px;
  padding: 20px;
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow: auto;
}
.vd-title {
  font: 600 15px/1.3 var(--font-ui);
}
.vd-note {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.vd-rail fieldset {
  border: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.vd-rail legend {
  width: 100%;
  margin-bottom: 6px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.vd-rail button {
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid var(--line-strong);
  border-radius: 999px;
  background: var(--surface-base);
  color: var(--ink-2);
  font: inherit;
  cursor: pointer;
}
.vd-rail button:hover {
  background: color-mix(in oklab, var(--surface-base) 88%, var(--ink-1));
}
.vd-rail button[aria-pressed='true'] {
  background: var(--ink-1);
  color: var(--ink-inverse);
  border-color: var(--ink-1);
}
.vd-rail button:focus-visible,
.vd-mrow:focus-visible,
.vd-urow:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
.vd-main {
  margin: 0 28px 0 261px;
  padding: 83px 0 40px;
  display: flex;
  flex-direction: column;
  gap: 24px;
}
.vd-paper {
  background: var(--surface-base);
  border: 1px solid var(--line-strong);
}
.vd-kpis {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(0, 1.5fr);
  border-bottom: 1px solid var(--line);
}
.vd-kpi {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 196px;
  padding: 16px var(--cell-pad-x) 0;
  border-right: 1px solid var(--line);
  background: var(--surface-raised);
}
.vd-kpi.is-on {
  background: var(--surface-base);
}
.vd-kpi.is-on::after {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 2px;
  background: var(--c);
}
.vd-kpi:last-child {
  border-right: 0;
}
.vd-kpi__lab {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.vd-kpi__lab i {
  width: 10px;
  height: 2px;
  background: var(--c);
}
.vd-kpi__spark {
  margin: auto calc(-1 * var(--cell-pad-x)) 0;
  width: calc(100% + 2 * var(--cell-pad-x)) !important;
  padding-top: 10px;
  box-sizing: content-box;
}
.vd-kpi:not(.is-on) .vd-kpi__spark {
  opacity: 0.6;
}
.vd-kpi:not(.is-on) .vd-kpi__spark .xy-area {
  opacity: 0;
}
.vd-grid {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
}
.vd-cell {
  min-width: 0;
}
.vd-side {
  border-left: 1px solid var(--line);
}
.vd-cell--top {
  border-top: 1px solid var(--line);
}
.vd-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  min-height: 50px;
  padding: 12px var(--cell-pad-x) 0;
  font-size: var(--fs-small);
  color: var(--ink-3);
}
.vd-title2 {
  color: var(--ink-1);
  font-weight: 500;
  font-size: var(--fs-ui);
}
.vd-read {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-family: var(--font-mono);
  font-feature-settings: 'tnum' 1;
}
.vd-read b {
  color: var(--ink-1);
  font-weight: 500;
}
.vd-flow {
  position: relative;
  height: 282px;
  margin: 2px 0 10px;
}
.vd-ribbons {
  position: absolute;
  left: var(--cell-pad-x);
  top: 0;
}
.vd-rows {
  position: absolute;
  left: calc(var(--cell-pad-x) + 92px);
  right: 0;
  top: 6px;
}
.vd-mrow {
  box-sizing: border-box;
  height: 46px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-content: center;
  column-gap: 12px;
  row-gap: 2px;
  padding: 0 var(--cell-pad-x) 0 12px;
  border-top: 1px solid var(--line);
  transition: opacity var(--motion-fast) var(--ease-out);
}
.vd-mrow:first-child {
  border-top-color: transparent;
}
.vd-rows.is-previewing .vd-mrow:not(.is-hl) {
  opacity: 0.38;
}
.vd-mrow__nm {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.vd-mrow__nm i {
  width: 7px;
  height: 7px;
  flex: none;
}
.vd-mrow__v,
.vd-mrow__pc,
.vd-mrow__mt,
.vd-num,
.vd-urow__v,
.vd-urow__s,
.vd-urow__rk {
  font-family: var(--font-mono);
  font-feature-settings: 'tnum' 1;
  text-align: right;
}
.vd-mrow__mt {
  padding-left: 15px;
  text-align: left;
  font-size: var(--fs-micro);
  color: var(--ink-3);
}
.vd-mrow__pc {
  font-size: var(--fs-micro);
  color: var(--ink-3);
}
.vd-urow {
  all: unset;
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr) 84px 52px 40px;
  align-items: center;
  column-gap: 10px;
  padding: 0 var(--cell-pad-x);
  border-top: 1px solid var(--line);
  cursor: pointer;
}
.vd-urow:hover {
  background: var(--surface-hover);
}
.vd-urow[aria-pressed='true'] {
  background: var(--accent-soft);
}
.vd-urow__rk {
  font-size: 10.5px;
  color: var(--ink-3);
  text-align: left;
}
.vd-urow__s {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.vd-health {
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 16px var(--cell-pad-x);
}
.vd-hnum {
  margin-top: -8px;
  font: 540 42px/1 var(--font-num);
  letter-spacing: -0.045em;
  font-feature-settings: 'tnum' 1;
}
.vd-snap {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: auto minmax(40px, 1fr) auto;
  align-items: center;
  gap: 8px 12px;
  font-size: var(--fs-small);
  color: var(--ink-2);
}
</style>
