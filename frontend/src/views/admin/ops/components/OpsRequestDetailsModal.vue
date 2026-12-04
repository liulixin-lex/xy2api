<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Pagination from '@/components/common/Pagination.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import BreakText from '@/components/common/BreakText.vue'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import { vTip } from '@/utils/tip'
import '@/components/desk/list/listDesk.css'
import { normalizeTablePageSize } from '@/utils/tablePreferences'
import { useClipboard } from '@/composables/useClipboard'
import { useAppStore } from '@/stores'
import { opsAPI, type OpsRequestDetailsParams, type OpsRequestDetail } from '@/api/admin/ops'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import { parseTimeRangeMinutes, formatDateTime } from '../utils/opsFormatters'
import { useOpsTableFit } from '../utils/opsTableFit'

export interface OpsRequestDetailsPreset {
  title: string
  kind?: OpsRequestDetailsParams['kind']
  /** The sorts the modal has a column for; the API also takes ttft_desc, which nothing here opens. */
  sort?: Exclude<OpsRequestDetailsParams['sort'], 'ttft_desc'>
  min_duration_ms?: number
  max_duration_ms?: number
}

interface Props {
  modelValue: boolean
  timeRange: string
  /** The dashboard's own window when timeRange is custom (7 or 30 days, a past period): the details query the same. */
  customStartTime?: string | null
  customEndTime?: string | null
  preset: OpsRequestDetailsPreset
  platform?: string
  groupId?: number | null
  resumeState?: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'openErrorDetail', errorId: number): void
}>()

const { t } = useI18n()
const appStore = useAppStore()
const { copiedKey, copyToClipboard } = useClipboard()


const loading = ref(false)
const items = ref<OpsRequestDetail[]>([])
const tableBox = ref<HTMLElement | null>(null)
useOpsTableFit(tableBox, [items], { table: 'table.ord__table', fill: 'th.ord__fill', skip: '.ord__act' })
const total = ref(0)
const page = ref(1)
/** The request list API serves at most 100 a page: the pager offers no more, and the paging goes by the size served (review 11, G3 #1). */
const PAGE_SIZE_MAX = API_PAGE_CAPS.opsRequestDetails
/** 10 a page, or the nearest size the site offers (the page-size select only lists those) */
const pageSize = ref(normalizeTablePageSize(10))
/** The table's sizes plus the list's own (10), so the size select always names the current one. */

const close = () => emit('update:modelValue', false)

// The latency column follows the sort: the user's wait (end-to-end first output) when sorted by it, else the duration.
const showE2E = computed(() => props.preset.sort === 'e2e_first_output_desc')
const latencyLabel = computed(() => t(showE2E.value ? 'admin.ops.e2eFirstOutput.detailsTitle' : 'admin.ops.requestDetails.table.duration'))

function formatLatency(row: OpsRequestDetail): string {
  const value = showE2E.value ? row.end_to_end_first_output_ms : row.duration_ms
  if (typeof value === 'number') return `${value} ms`
  return showE2E.value ? t('admin.ops.e2eFirstOutput.unknown') : '-'
}

const customRange = computed(() =>
  props.timeRange === 'custom' && props.customStartTime && props.customEndTime
    ? { start: props.customStartTime, end: props.customEndTime }
    : null
)

const rangeLabel = computed(() => {
  if (customRange.value) return `${formatDateTime(customRange.value.start)} – ${formatDateTime(customRange.value.end)}`
  const minutes = parseTimeRangeMinutes(props.timeRange)
  if (minutes >= 60) return t('admin.ops.requestDetails.rangeHours', { n: Math.round(minutes / 60) })
  return t('admin.ops.requestDetails.rangeMinutes', { n: minutes })
})

function buildTimeParams(): Pick<OpsRequestDetailsParams, 'start_time' | 'end_time'> {
  if (customRange.value) return { start_time: customRange.value.start, end_time: customRange.value.end }
  const minutes = parseTimeRangeMinutes(props.timeRange)
  const endTime = new Date()
  const startTime = new Date(endTime.getTime() - minutes * 60 * 1000)
  return {
    start_time: startTime.toISOString(),
    end_time: endTime.toISOString()
  }
}

// Each query has a generation: an answer, a failure or the end of loading counts only for the latest query, and closing
// the modal ends the generation, so a late answer for an earlier window never replaces the current one.
let fetchSeq = 0
let cutOff = false

const fetchData = async () => {
  if (!props.modelValue) return
  const seq = ++fetchSeq
  loading.value = true
  try {
    const params: OpsRequestDetailsParams = {
      ...buildTimeParams(),
      page: page.value,
      page_size: Math.min(pageSize.value, PAGE_SIZE_MAX),
      kind: props.preset.kind ?? 'all',
      sort: props.preset.sort ?? 'created_at_desc'
    }

    const platform = (props.platform || '').trim()
    if (platform) params.platform = platform
    if (typeof props.groupId === 'number' && props.groupId > 0) params.group_id = props.groupId

    if (typeof props.preset.min_duration_ms === 'number') params.min_duration_ms = props.preset.min_duration_ms
    if (typeof props.preset.max_duration_ms === 'number') params.max_duration_ms = props.preset.max_duration_ms

    const res = await opsAPI.listRequestDetails(params)
    if (seq !== fetchSeq) return
    items.value = res.items || []
    total.value = res.total || 0
    if (res.page_size > 0) pageSize.value = res.page_size
  } catch (e: any) {
    if (seq !== fetchSeq) return
    console.error('[OpsRequestDetailsModal] Failed to fetch request details', e)
    appStore.showError(e?.message || t('admin.ops.requestDetails.failedToLoad'))
    items.value = []
    total.value = 0
  } finally {
    if (seq === fetchSeq) loading.value = false
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) {
      // A query still running when the modal closes is dropped; coming back to the same list asks it again.
      cutOff = loading.value
      fetchSeq++
      loading.value = false
      return
    }
    if (props.resumeState) {
      if (cutOff) fetchData()
      cutOff = false
      return
    }
    cutOff = false
    page.value = 1
    pageSize.value = normalizeTablePageSize(10)
    fetchData()
  }
)

watch(
  () => [
    props.timeRange,
    props.customStartTime,
    props.customEndTime,
    props.platform,
    props.groupId,
    props.preset.kind,
    props.preset.sort,
    props.preset.min_duration_ms,
    props.preset.max_duration_ms
  ],
  () => {
    if (!props.modelValue) return
    page.value = 1
    fetchData()
  }
)

function handlePageChange(next: number) {
  page.value = next
  fetchData()
}

function handlePageSizeChange(next: number) {
  pageSize.value = next
  page.value = 1
  fetchData()
}

function handleCopyRequestId(requestId: string) {
  void copyToClipboard(requestId)
}

function openErrorDetail(errorId: number | null | undefined) {
  if (!errorId) return
  emit('openErrorDetail', errorId)
}

/** The platform as the old table wrote it (upper case), "unknown" when the record has none. */
const platformLabel = (platform?: string | null) => (platform || 'unknown').toUpperCase()
</script>

<template>
  <BaseDialog :show="modelValue" :title="props.preset.title || t('admin.ops.requestDetails.title')" width="full" @close="close">
    <!-- Batch 3: a paper list inside the dialog — the window and refresh on one line, then the table (two-line
         cells, the result as a dot and a word, numbers right-aligned, request ids whole and copyable), then the pager. -->
    <div class="ord" data-test="ops-request-details">
      <div class="ord__head">
        <span class="ord__range">{{ t('admin.ops.requestDetails.rangeLabel', { range: rangeLabel }) }}</span>
        <span class="ord__sp"></span>
        <span v-if="!loading" class="ord__count ld-num">{{ total.toLocaleString() }}</span>
        <UiButton variant="ghost" icon="refresh" icon-only :loading="loading" :label="t('common.refresh')" @click="fetchData" />
      </div>

      <div v-if="loading" class="ord__state">{{ t('common.loading') }}</div>
      <div v-else-if="items.length === 0" class="ord__state">
        <p class="ord__empty">{{ t('admin.ops.requestDetails.empty') }}</p>
        <p class="ord__hint">{{ t('admin.ops.requestDetails.emptyHint') }}</p>
      </div>
      <template v-else>
        <!-- Round 18: one field a column — the result and its HTTP code, the model and its platform apart (G1); every
             column as wide as its content (no 160px floor under a short model), the room left after the gaps before the
             action at the row's end (G2). -->
        <div ref="tableBox" class="ord__scroll" tabindex="0" :aria-label="props.preset.title || t('admin.ops.requestDetails.title')">
          <table class="ord__table">
            <thead>
              <tr>
                <th>{{ t('admin.ops.requestDetails.table.time') }}</th>
                <th>{{ t('admin.ops.requestDetails.table.kind') }}</th>
                <th class="is-num">{{ t('admin.ops.requestDetails.table.statusCode') }}</th>
                <th>{{ t('admin.ops.requestDetails.table.model') }}</th>
                <th>{{ t('admin.ops.board.filter.platform') }}</th>
                <th class="is-num">{{ latencyLabel }}</th>
                <th>{{ t('admin.ops.requestDetails.table.requestId') }}</th>
                <th class="ord__fill" aria-hidden="true"></th>
                <th class="ord__act"><span class="sr-only">{{ t('admin.ops.requestDetails.table.actions') }}</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, idx) in items" :key="idx">
                <td class="ld-num ord__time">{{ formatDateTime(row.created_at) }}</td>
                <td><span class="ld-state" :class="{ 'is-quiet': row.kind !== 'error' }"><StatusDot :tone="row.kind === 'error' ? 'error' : 'ok'" />{{ row.kind === 'error' ? t('admin.ops.requestDetails.kind.error') : t('admin.ops.requestDetails.kind.success') }}</span></td>
                <td class="is-num ld-num" :class="{ 'ld-muted': row.status_code == null }">{{ row.status_code ?? '—' }}</td>
                <td><span class="ord__wrap"><BreakText :text="row.model || '—'" kind="slug" /></span></td>
                <td class="ord__pf">{{ platformLabel(row.platform) }}</td>
                <td class="is-num ld-num">{{ formatLatency(row) }}</td>
                <td>
                  <div v-if="row.request_id" class="ord__rid">
                    <span class="ord__code">{{ row.request_id }}</span>
                    <button type="button" class="ld-op" :aria-label="copiedKey === row.request_id ? t('common.copied') : t('admin.ops.requestDetails.copy')" v-tip="copiedKey === row.request_id ? t('common.copied') : t('admin.ops.requestDetails.copy')" @click="handleCopyRequestId(row.request_id)">
                      <Icon :name="copiedKey === row.request_id ? 'check' : 'copy'" size="sm" />
                    </button>
                  </div>
                  <span v-else class="ld-muted">—</span>
                </td>
                <td class="ord__fill" aria-hidden="true"></td>
                <td class="ord__act">
                  <button v-if="row.kind === 'error' && row.error_id" type="button" class="btn btn--ghost btn--sm ord__err" @click="openErrorDetail(row.error_id)">
                    {{ t('admin.ops.requestDetails.viewError') }}<Icon name="chevronRight" size="xs" />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <Pagination :total="total" :page="page" :page-size="pageSize" :max-page-size="PAGE_SIZE_MAX" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </div>
  </BaseDialog>
</template>

<style scoped>
.ord {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 10px;
}
.ord__head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ord__range {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.ord__sp {
  flex: 1;
}
.ord__count {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.ord__state {
  padding: 48px 16px;
  color: var(--ink-3);
  font-size: var(--fs-small);
  text-align: center;
}
.ord__empty {
  margin: 0;
  color: var(--ink-2);
}
.ord__hint {
  margin: 4px 0 0;
}
.ord__scroll {
  min-height: 0;
  overflow: auto;
  border-top: 1px solid var(--line);
}
.ord__scroll:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.ord__table {
  width: 100%;
  min-width: max-content;
  border-collapse: collapse;
}
.ord__table th {
  position: sticky;
  top: 0;
  z-index: 1;
  height: 36px;
  padding: 0 12px;
  border-bottom: 1px solid var(--line);
  background: var(--surface-elevated);
  color: var(--ink-3);
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  text-align: left;
  white-space: nowrap;
}
.ord__table td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--line);
  color: var(--ink-1);
  font-size: var(--fs-small);
  vertical-align: middle;
}
.ord__table .is-num {
  text-align: right;
}
.ord__table th:first-child,
.ord__table td:first-child {
  padding-left: 4px;
}
/* Round 18 (G2, utils/opsTableFit.ts): from 768px every data column is as wide as its content (its header 1px in the
   table's sizing, its cells one line unless they hold a wrapping block), the gaps between them take up to 40px more
   (--ops-gap-half a side), and the blank before the action takes the rest. */
.ord__table th,
.ord__table td {
  transition-property: none;
}
.ord__table .ord__fill {
  padding: 0;
}
@media (min-width: 768px) {
  .ord__table th:not(.ord__fill) {
    width: 1px;
  }
  .ord__table td {
    white-space: nowrap;
  }
  .ord__table :is(th, td):not(:first-child):not(.ord__fill):not(.ord__act) {
    padding-left: calc(12px + var(--ops-gap-half, 0px));
  }
  .ord__table :is(th, td):not(.ord__fill):not(.ord__act):not(:has(+ .ord__fill)) {
    padding-right: calc(12px + var(--ops-gap-half, 0px));
  }
}
.ord__wrap {
  display: block;
  width: max-content;
  max-width: 200px;
  white-space: normal;
}
.ord__pf {
  color: var(--ink-2);
}
.ord__time {
  color: var(--ink-2);
  white-space: nowrap;
}
.ord__rid {
  display: flex;
  align-items: center;
  gap: 4px;
}
.ord__code {
  font-family: var(--tp-code, var(--font-mono));
  font-size: var(--fs-micro);
}
.ord__act {
  text-align: right;
  white-space: nowrap;
}
.ord__err {
  color: var(--err-ink);
}
</style>
