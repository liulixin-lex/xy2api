<template>
  <section class="ops-cell ops-thr" :aria-label="t('admin.ops.board.throughput')" data-od-id="ops-throughput">
    <header class="cell-head">
      <UiSegmented v-model="metric" :options="metricOptions" size="sm" :aria-label="t('admin.ops.board.throughput')" />
      <div class="cell-head__read ops-read">
        <template v-if="cur">
          <span class="ops-read__t num">{{ labels[readAt] }}</span>
          <span class="ops-read__v num" :style="{ color: metric === 'qps' ? 'var(--m-request-ink)' : 'var(--m-token-ink)' }">
            {{ metric === 'qps' ? fmtRate(cur.p.qps) : fmtCompact(cur.p.tps) }}<small>{{ metric === 'qps' ? ' QPS' : ' TPS' }}</small>
          </span>
          <span>{{ t('admin.ops.board.requests') }} <b class="num">{{ fmtInt(cur.p.request_count) }}</b></span>
          <span>{{ t('admin.ops.board.tokens') }} <b class="num">{{ fmtCompact(cur.p.token_consumed) }}</b></span>
          <span v-for="m in tags" :key="`${m.kind}-${m.id}`" class="ops-read__alert" :data-tone="m.tone"><i></i>{{ m.label }}</span>
        </template>
      </div>
      <span class="cell-head__spacer"></span>
      <button type="button" class="icon-btn" :aria-label="t('admin.ops.requestDetails.title')" :title="t('admin.ops.requestDetails.title')" data-od-id="ops-throughput-details" @click="emit('openDetails')">
        <Icon name="document" size="sm" />
      </button>
      <button type="button" class="icon-btn" :aria-label="t('admin.ops.charts.downloadChartHint')" :title="t('admin.ops.charts.downloadChartHint')" :disabled="!rows.length" data-od-id="ops-throughput-download" @click="download">
        <Icon name="download" size="sm" />
      </button>
    </header>
    <div ref="chartHost" class="ops-chart">
      <AreaChart
        :data="chartData"
        :mode="chartMode"
        :height="height"
        :pad="PAD"
        group="ops"
        id="thr"
        :aria-label="metric.toUpperCase()"
        @read="(i: number) => (readIdx = i)"
        @marker="(m) => emit('marker', m)"
      />
    </div>
    <div v-if="breakdown.length || pending" class="ops-thr__split" :class="{ 'is-pending': !breakdown.length }">
      <button
        v-for="b in breakdown"
        :key="b.key"
        type="button"
        class="ops-thr__part"
        :data-od-id="`ops-throughput-part-${b.key}`"
        @click="b.pick()"
      >
        <i v-if="b.pf" class="ops-thr__dot" :data-pf="b.pf" aria-hidden="true"></i><span>{{ b.name }}</span><b class="num">{{ fmtInt(b.count) }}</b>
      </button>
    </div>
    <div v-if="miss" class="ops-miss"><div class="empty"><p class="empty__t">{{ miss }}</p></div></div>
  </section>
</template>

<script setup lang="ts">
/*
 * Throughput (prototype pages/ops.js §thr): QPS / TPS over the window, the read-out row in the head (time, rate,
 * requests, tokens, the alerts fired or recovered in that bucket), alert marks on the time axis. Under the chart the
 * window's split by platform, or by group once a platform is chosen; each part sets that filter. The head keeps the
 * old card's request details and chart download.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import Icon from '@/components/icons/Icon.vue'
import { AreaChart, type AreaChartData, type ChartMarker, type MorphMode, type TimeUnit } from '@/components/viz'
import type { OpsThroughputGroupBreakdownItem, OpsThroughputPlatformBreakdownItem } from '@/api/admin/ops'
import { fmtCompact, fmtInt, fmtRate, type OpsBucketRow } from '../utils/opsBoard'
import { downloadSvgPng } from '../utils/svgExport'
import { useAppStore } from '@/stores/app'
import { platformName } from '../utils/opsNames'

const props = defineProps<{
  rows: OpsBucketRow[]
  times: number[]
  bucketMs: number
  labels: string[]
  unit: TimeUnit
  maxTicks: number
  markers: ChartMarker[]
  mode: MorphMode
  height: number
  byPlatform: OpsThroughputPlatformBreakdownItem[]
  topGroups: OpsThroughputGroupBreakdownItem[]
  /** Text over the cell when the window has no samples */
  miss?: string | null
  /** Round 11: the board's first data has not come yet (the split line keeps its place, so the row does not grow) */
  pending?: boolean
}>()

const emit = defineEmits<{
  (e: 'openDetails'): void
  (e: 'marker', m: ChartMarker): void
  (e: 'selectPlatform', platform: string): void
  (e: 'selectGroup', id: number): void
}>()

const { t } = useI18n()
const appStore = useAppStore()
const PAD = { l: 20, r: 62, t: 16, b: 28 }
const metric = ref<'qps' | 'tps'>('qps')
const metricOptions = [
  { value: 'qps' as const, label: 'QPS' },
  { value: 'tps' as const, label: 'TPS' }
]
const metricChanged = ref(false)
watch(metric, () => (metricChanged.value = true))
watch(() => props.rows, () => (metricChanged.value = false))
const chartMode = computed<MorphMode>(() => (metricChanged.value ? 'morph' : props.mode))

const readIdx = ref(-1)
const readAt = computed(() => (readIdx.value >= 0 && readIdx.value < props.rows.length ? readIdx.value : props.rows.length - 1))
const cur = computed(() => props.rows[readAt.value] ?? null)

const tags = computed(() => {
  const t0 = props.times[readAt.value]
  if (t0 == null) return []
  return props.markers
    .filter((m) => m.ts >= t0 && m.ts < t0 + props.bucketMs)
    .map((m) => ({ id: m.id, kind: m.kind as string, tone: m.tone, label: m.label }))
})

const chartData = computed<AreaChartData>(() => {
  const n = props.rows.length
  const qps = metric.value === 'qps'
  return {
    values: props.rows.map((r) => (qps ? r.p.qps : r.p.tps) ?? null),
    times: props.times,
    bucketMs: props.bucketMs,
    labels: props.labels,
    tickLabels: props.labels,
    unit: props.unit,
    maxTicks: props.maxTicks,
    slots: Math.max(n, 2),
    limit: Math.max(n - 1, 0),
    pin: Math.max(n - 1, 0),
    color: qps ? 'var(--m-request)' : 'var(--m-token)',
    markers: props.markers,
    fmtY: qps ? (v) => (v >= 1000 ? fmtCompact(v) : String(+v.toFixed(v < 1 ? 2 : 1))) : (v) => fmtCompact(v),
    fmtChip: (v) => (qps ? fmtRate(v) : fmtCompact(v)),
    ariaLabel: qps ? 'QPS' : 'TPS'
  }
})

const breakdown = computed(() => {
  if (props.topGroups.length) {
    return props.topGroups.map((g) => ({
      key: `g${g.group_id}`,
      name: g.group_name || `#${g.group_id}`,
      pf: '',
      count: g.request_count,
      pick: () => emit('selectGroup', g.group_id)
    }))
  }
  return props.byPlatform.map((p) => ({
    key: `p-${p.platform}`,
    name: platformName(p.platform),
    pf: p.platform,
    count: p.request_count,
    pick: () => emit('selectPlatform', p.platform)
  }))
})

const chartHost = ref<HTMLElement | null>(null)
function download() {
  const svg = chartHost.value?.querySelector('svg')
  if (!svg) return
  downloadSvgPng(svg, `ops-throughput-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`).catch((err: unknown) => {
    console.error('[OpsThroughputCell] Failed to save the chart image', err)
    appStore.showError(t('admin.ops.charts.downloadFailed'))
  })
}
</script>
