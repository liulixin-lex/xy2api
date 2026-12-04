<script setup lang="ts">
/*
 * OpenAI token stats (the old card, on the gateway paper): per model — requests, average tokens per second, average
 * first token, output tokens, average duration, requests with a first token — for its own range (30 min to 30 days),
 * as the top N or paged. Shown only when the display setting has it on.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import Icon from '@/components/icons/Icon.vue'
import { HBar } from '@/components/viz'
import { opsAPI, type OpsOpenAITokenStatsResponse, type OpsOpenAITokenStatsTimeRange } from '@/api/admin/ops'
import { formatNumber } from '@/utils/format'
import { useOpsTableFit } from '../utils/opsTableFit'

interface Props {
  platformFilter?: string
  groupIdFilter?: number | null
  refreshToken: number
}

type ViewMode = 'topn' | 'pagination'

const props = withDefaults(defineProps<Props>(), {
  platformFilter: '',
  groupIdFilter: null
})

const { t } = useI18n()


const loading = ref(false)
const errorMessage = ref('')
const response = ref<OpsOpenAITokenStatsResponse | null>(null)

const timeRange = ref<OpsOpenAITokenStatsTimeRange>('30d')
const viewMode = ref<ViewMode>('topn')
const topN = ref<number>(20)
const page = ref<number>(1)
const pageSize = ref<number>(20)

const items = computed(() => response.value?.items ?? [])
const tableBox = ref<HTMLElement | null>(null)
useOpsTableFit(tableBox, [items])
const tokenColumns = computed(() => [
  { key: 'model', label: t('admin.ops.openaiTokenStats.table.model') },
  { key: 'req', label: t('admin.ops.openaiTokenStats.table.requestCount') },
  { key: 'tps', label: t('admin.ops.openaiTokenStats.table.avgTokensPerSec') },
  { key: 'ftl', label: t('admin.ops.openaiTokenStats.table.avgFirstTokenMs') },
  { key: 'out', label: t('admin.ops.openaiTokenStats.table.totalOutputTokens') },
  { key: 'dur', label: t('admin.ops.openaiTokenStats.table.avgDurationMs') },
  { key: 'ftn', label: t('admin.ops.openaiTokenStats.table.requestsWithFirstToken') }
])
const total = computed(() => response.value?.total ?? 0)
const totalPages = computed(() => {
  if (viewMode.value !== 'pagination') return 1
  const size = pageSize.value > 0 ? pageSize.value : 20
  return Math.max(1, Math.ceil(total.value / size))
})

const timeRangeOptions = computed(() => [
  { value: '30m' as OpsOpenAITokenStatsTimeRange, label: '30m' },
  { value: '1h' as OpsOpenAITokenStatsTimeRange, label: '1h' },
  { value: '1d' as OpsOpenAITokenStatsTimeRange, label: '1d' },
  { value: '15d' as OpsOpenAITokenStatsTimeRange, label: '15d' },
  { value: '30d' as OpsOpenAITokenStatsTimeRange, label: '30d' }
])

const viewModeOptions = computed(() => [
  { value: 'topn' as ViewMode, label: t('admin.ops.openaiTokenStats.viewModeTopN') },
  { value: 'pagination' as ViewMode, label: t('admin.ops.openaiTokenStats.viewModePagination') }
])

const topNOptions = computed(() => [10, 20, 50, 100].map((n) => ({ value: n, label: String(n) })))
const pageSizeOptions = computed(() => [10, 20, 50, 100].map((n) => ({ value: n, label: String(n) })))
const maxRequests = computed(() => Math.max(1, ...items.value.map((r) => r.request_count ?? 0)))

function formatRate(v?: number | null): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '-'
  return v.toFixed(2)
}

function formatInt(v?: number | null): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '-'
  return formatNumber(Math.round(v))
}

function buildParams() {
  const params: Record<string, any> = {
    time_range: timeRange.value,
    platform: props.platformFilter || undefined,
    group_id: typeof props.groupIdFilter === 'number' && props.groupIdFilter > 0 ? props.groupIdFilter : undefined
  }

  if (viewMode.value === 'topn') {
    params.top_n = topN.value
  } else {
    params.page = page.value
    params.page_size = pageSize.value
  }
  return params
}

async function loadData() {
  loading.value = true
  errorMessage.value = ''
  try {
    response.value = await opsAPI.getOpenAITokenStats(buildParams())
    // 防御：若 total 变化导致当前页超出最大页，则回退到末页并重新拉取一次。
    if (viewMode.value === 'pagination' && page.value > totalPages.value) {
      page.value = totalPages.value
      response.value = await opsAPI.getOpenAITokenStats(buildParams())
    }
  } catch (err: any) {
    console.error('[OpsOpenAITokenStatsCard] Failed to load data', err)
    response.value = null
    errorMessage.value = err?.message || t('admin.ops.openaiTokenStats.failedToLoad')
  } finally {
    loading.value = false
  }
}

watch(
  () => ({
    timeRange: timeRange.value,
    viewMode: viewMode.value,
    topN: topN.value,
    page: page.value,
    pageSize: pageSize.value,
    platform: props.platformFilter,
    groupId: props.groupIdFilter,
    refreshToken: props.refreshToken
  }),
  (next, prev) => {
    // 避免“筛选变化 -> 重置页码 -> 触发两次请求”：
    // 先只重置页码，等待下一次 watch（仅 page 变化）再发起请求。
    const filtersChanged = !prev ||
      next.timeRange !== prev.timeRange ||
      next.viewMode !== prev.viewMode ||
      next.pageSize !== prev.pageSize ||
      next.platform !== prev.platform ||
      next.groupId !== prev.groupId

    if (next.viewMode === 'pagination' && filtersChanged && next.page !== 1) {
      page.value = 1
      return
    }

    void loadData()
  },
  { immediate: true }
)

function onPrevPage() {
  if (viewMode.value !== 'pagination') return
  if (page.value > 1) page.value -= 1
}

function onNextPage() {
  if (viewMode.value !== 'pagination') return
  if (page.value < totalPages.value) page.value += 1
}
</script>

<template>
  <section class="ops-tok" :aria-label="t('admin.ops.openaiTokenStats.title')" data-od-id="ops-openai-token-stats">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('admin.ops.openaiTokenStats.title') }}</h2>
      <div class="cell-head__read ops-read">
        <span v-if="response">{{ t('admin.ops.openaiTokenStats.totalModels', { total }) }}</span>
      </div>
      <span class="cell-head__spacer"></span>
      <UiSegmented v-model="timeRange" :options="timeRangeOptions" size="sm" :aria-label="t('admin.ops.board.range')" data-od-id="ops-token-range" />
      <UiSegmented v-model="viewMode" :options="viewModeOptions" size="sm" :aria-label="t('admin.ops.openaiTokenStats.title')" data-od-id="ops-token-view" />
      <UiSegmented v-if="viewMode === 'topn'" v-model="topN" :options="topNOptions" size="sm" aria-label="Top N" data-od-id="ops-token-topn" />
      <UiSegmented v-else v-model="pageSize" :options="pageSizeOptions" size="sm" :aria-label="t('admin.ops.board.pageSize')" data-od-id="ops-token-size" />
    </header>

    <p v-if="errorMessage" class="ops-empty ops-empty--err">{{ errorMessage }}</p>
    <p v-if="loading && !items.length" class="ops-empty">{{ t('admin.ops.loadingText') }}</p>
    <p v-else-if="!items.length" class="ops-empty">{{ t('admin.ops.openaiTokenStats.empty') }}</p>
    <!-- Round 18: every column as wide as its content, the room left after the gaps at the row's end (G2); on a phone
         each figure keeps its name (data-label) instead of six unnamed numbers. -->
    <div v-else ref="tableBox" class="ops-tbl-wrap">
      <table class="ops-tbl ops-tbl--fit ops-tok__tbl" :class="{ 'is-loading': loading }">
        <thead>
          <tr>
            <th v-for="c in tokenColumns" :key="c.key" scope="col" :data-col="c.key" :class="{ 'is-num': c.key !== 'model' }">{{ c.label }}</th>
            <th class="ops-fill" aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in items" :key="row.model">
            <td data-col="model" class="ops-tok__model">{{ row.model }}</td>
            <td data-col="req" class="num is-num" :data-label="tokenColumns[1].label">
              {{ formatInt(row.request_count) }}
              <HBar :value="((row.request_count ?? 0) / maxRequests) * 100" metric="request" />
            </td>
            <td data-col="tps" class="num is-num" :data-label="tokenColumns[2].label">{{ formatRate(row.avg_tokens_per_sec) }}</td>
            <td data-col="ftl" class="num is-num" :data-label="tokenColumns[3].label">{{ formatRate(row.avg_first_token_ms) }}</td>
            <td data-col="out" class="num is-num" :data-label="tokenColumns[4].label">{{ formatInt(row.total_output_tokens) }}</td>
            <td data-col="dur" class="num is-num" :data-label="tokenColumns[5].label">{{ formatInt(row.avg_duration_ms) }}</td>
            <td data-col="ftn" class="num is-num" :data-label="tokenColumns[6].label">{{ formatInt(row.requests_with_first_token) }}</td>
            <td class="ops-fill" aria-hidden="true"></td>
          </tr>
        </tbody>
      </table>
    </div>
    <nav v-if="viewMode === 'pagination' && items.length" class="pager" :aria-label="t('admin.ops.board.pager')">
      <span class="pager__sum">{{ t('admin.ops.openaiTokenStats.pageInfo', { page, total: totalPages }) }}</span>
      <span class="pager__sp"></span>
      <span class="pager__nav">
        <button type="button" class="pg pg--icon" :disabled="loading || page <= 1" :aria-label="t('admin.ops.openaiTokenStats.prevPage')" @click="onPrevPage"><Icon name="chevronLeft" size="sm" /></button>
        <button type="button" class="pg pg--icon" :disabled="loading || page >= totalPages" :aria-label="t('admin.ops.openaiTokenStats.nextPage')" @click="onNextPage"><Icon name="chevronRight" size="sm" /></button>
      </span>
    </nav>
  </section>
</template>
