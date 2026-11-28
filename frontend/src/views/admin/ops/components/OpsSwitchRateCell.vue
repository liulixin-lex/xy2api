<template>
  <section class="ops-cell ops-swc" :aria-label="t('admin.ops.board.switchRate')" data-od-id="ops-switch-rate">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('admin.ops.board.switchRate') }}</h2>
      <div class="cell-head__read ops-read">
        <span v-if="out" class="ops-read__none">{{ t('admin.ops.board.switchOut') }}</span>
        <template v-else-if="cur">
          <span class="ops-read__t num">{{ labels[readAt] }}</span>
          <span v-if="rates[readAt] == null" class="ops-read__none">{{ t('admin.ops.board.noRequests') }}</span>
          <span v-else class="ops-read__v num">{{ (rates[readAt] as number).toFixed(2) }}<small> {{ t('admin.ops.board.times') }}</small></span>
          <span>{{ t('admin.ops.board.switches', { n: fmtInt(cur.switch_count ?? 0) }) }} · {{ t('admin.ops.board.requests') }} <b class="num">{{ fmtInt(cur.request_count) }}</b></span>
        </template>
      </div>
      <span class="cell-head__spacer"></span>
      <span class="scope-tag">{{ scoped ? t('admin.ops.board.last5hScoped') : t('admin.ops.board.last5h') }}</span>
    </header>
    <div class="ops-chart">
      <AreaChart
        :data="chartData"
        :mode="mode"
        :height="height"
        :pad="PAD"
        group="ops"
        id="sw"
        :aria-label="t('admin.ops.board.switchRate')"
        @read="onRead"
        @out="out = true"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
/*
 * Switches per hundred requests over a fixed last 5 hours (100 × switch_count / request_count; a bucket without
 * requests breaks the line; one request may switch more than once). It shares the 'ops' cursor by time: a time outside
 * its 5 hours hides its rule and says so in the read-out instead of jumping back.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AreaChart, type AreaChartData, type MorphMode } from '@/components/viz'
import type { OpsThroughputTrendResponse } from '@/api/admin/ops'
import { bucketMs, fmtInt, hhmm, switchRate } from '../utils/opsBoard'

const props = defineProps<{
  trend: OpsThroughputTrendResponse | null
  /** A platform or group is chosen (the 5 hours follow it) */
  scoped: boolean
  mode: MorphMode
  height: number
}>()

const { t } = useI18n()
const PAD = { l: 20, r: 62, t: 16, b: 28 }
const points = computed(() => props.trend?.points ?? [])
const times = computed(() => points.value.map((p) => Date.parse(p.bucket_start)))
const labels = computed(() => times.value.map((x) => hhmm(x)))
const rates = computed(() => switchRate(points.value))
const bms = computed(() => bucketMs(props.trend?.bucket))

const readIdx = ref(-1)
const out = ref(false)
function onRead(i: number) {
  out.value = false
  readIdx.value = i
}
const readAt = computed(() => (readIdx.value >= 0 && readIdx.value < points.value.length ? readIdx.value : points.value.length - 1))
const cur = computed(() => points.value[readAt.value] ?? null)

const chartData = computed<AreaChartData>(() => {
  const n = points.value.length
  return {
    values: rates.value,
    times: times.value,
    bucketMs: bms.value,
    labels: labels.value,
    tickLabels: labels.value,
    unit: 'hour',
    maxTicks: 6,
    slots: Math.max(n, 2),
    limit: Math.max(n - 1, 0),
    pin: Math.max(n - 1, 0),
    color: 'var(--ink-2)',
    fmtY: (v) => String(+v.toFixed(v < 1 ? 2 : 1)),
    fmtChip: (v) => v.toFixed(2),
    ariaLabel: t('admin.ops.board.switchRate')
  }
})
</script>
