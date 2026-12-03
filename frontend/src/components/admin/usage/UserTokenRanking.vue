<template>
  <!-- The usage page's "user ranking" tab in the list's look (redesign): ink figures, the rank as two digits, the sorted
       column in the first ink with its arrow; a row (click or Enter) opens that user's usage. The page's filters and
       dates apply; the parent paper carries the frame. -->
  <div class="utr">
    <div class="utr__bar">
      <span v-if="!loading && items.length > 0" class="utr__count num">{{ t('admin.usage.tokenRanking.userCount', { count: items.length }) }}</span>
      <div class="w-28">
        <Select v-model="limit" :options="limitOptions" @change="load" />
      </div>
    </div>

    <div class="overflow-x-auto">
      <table class="utr__table">
        <thead>
          <tr>
            <th class="utr__rk">#</th>
            <th>{{ t('admin.usage.tokenRanking.columns.user') }}</th>
            <th
              v-for="col in sortableColumns"
              :key="col.key"
              class="is-num is-sort"
              :class="{ 'is-on': sortBy === col.key }"
              :aria-sort="sortBy === col.key ? 'descending' : undefined"
              @click="setSort(col.key)"
            >
              {{ t(col.label) }}<span v-if="sortBy === col.key" aria-hidden="true"> ↓</span>
            </th>
            <th class="utr__go" aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading">
            <td :colspan="sortableColumns.length + 3" class="utr__state">
              <LoadingSpinner />
            </td>
          </tr>
          <tr v-else-if="items.length === 0">
            <td :colspan="sortableColumns.length + 3" class="utr__state">
              {{ t('admin.dashboard.noDataAvailable') }}
            </td>
          </tr>
          <tr
            v-for="(item, index) in items"
            v-else
            :key="item.user_id"
            class="utr__row"
            tabindex="0"
            @click="$emit('select-user', item.user_id, item.email)"
            @keydown.enter="$emit('select-user', item.user_id, item.email)"
          >
            <td class="utr__rk num" :data-rank="index < 3 ? index + 1 : undefined">{{ String(index + 1).padStart(2, '0') }}</td>
            <td class="utr__user">
              <span class="utr__name">{{ nameHead(item) }}<wbr />{{ nameAt(item) }}</span>
              <span class="utr__id num">#{{ item.user_id }}</span>
            </td>
            <td class="is-num num">{{ item.requests.toLocaleString() }}</td>
            <td class="is-num num">{{ fmtTokens(item.input_tokens) }}</td>
            <td class="is-num num">{{ fmtTokens(item.output_tokens) }}</td>
            <td class="is-num num">{{ fmtTokens(item.cache_tokens) }}</td>
            <td class="is-num num is-strong">{{ fmtTokens(item.total_tokens) }}</td>
            <td class="is-num num is-strong">{{ fmtCost(item.actual_cost) }}</td>
            <td class="utr__go"><Icon name="chevronRight" size="xs" /></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getUserBreakdown, type UserBreakdownParams } from '@/api/admin/dashboard'
import { rollingWindow } from '@/components/admin/insight/insightTime'
import { formatCompactNumber, formatUsdTotal } from '@/utils/format'
import type { UserBreakdownItem } from '@/types'
import Select from '@/components/common/Select.vue'
import LoadingSpinner from '@/components/common/LoadingSpinner.vue'
import Icon from '@/components/icons/Icon.vue'

const props = defineProps<{
  startDate: string
  endDate: string
  /** The page's "last 24 hours" (round 17): the rolling window up to now, read at each load, instead of the dates */
  rolling?: boolean
  filters: Record<string, unknown>
  model?: string
}>()

defineEmits<{ (e: 'select-user', userId: number, email: string): void }>()

const { t } = useI18n()

type SortKey = NonNullable<UserBreakdownParams['sort_by']>
const sortableColumns: { key: SortKey; label: string }[] = [
  { key: 'requests', label: 'admin.usage.tokenRanking.columns.requests' },
  { key: 'input_tokens', label: 'admin.usage.tokenRanking.columns.inputTokens' },
  { key: 'output_tokens', label: 'admin.usage.tokenRanking.columns.outputTokens' },
  { key: 'cache_tokens', label: 'admin.usage.tokenRanking.columns.cacheTokens' },
  { key: 'total_tokens', label: 'admin.usage.tokenRanking.columns.totalTokens' },
  { key: 'actual_cost', label: 'admin.usage.tokenRanking.columns.cost' },
]

const limitOptions = [
  { value: 20, label: 'Top 20' },
  { value: 50, label: 'Top 50' },
  { value: 100, label: 'Top 100' },
  { value: 200, label: 'Top 200' },
]

const items = ref<UserBreakdownItem[]>([])
const loading = ref(false)
const sortBy = ref<SortKey>('total_tokens')
const limit = ref(50)
let reqSeq = 0

const fmtTokens = (v: number) => formatCompactNumber(v)
const fmtCost = (v: number) => formatUsdTotal(v)
/** The name breaks before its "@" first ("name" over "@domain"), never mid-word. */
const nameOf = (item: UserBreakdownItem) => item.email || `User #${item.user_id}`
const nameHead = (item: UserBreakdownItem) => (nameOf(item).indexOf('@') > 0 ? nameOf(item).slice(0, nameOf(item).indexOf('@')) : nameOf(item))
const nameAt = (item: UserBreakdownItem) => (nameOf(item).indexOf('@') > 0 ? nameOf(item).slice(nameOf(item).indexOf('@')) : '')

const setSort = (key: SortKey) => {
  if (sortBy.value === key) return
  sortBy.value = key
  load()
}

const load = async () => {
  const seq = ++reqSeq
  loading.value = true
  try {
    const params: UserBreakdownParams = {
      ...props.filters,
      ...(props.rolling ? rollingWindow(Date.now()) : { start_date: props.startDate, end_date: props.endDate }),
      sort_by: sortBy.value,
      limit: limit.value,
    }
    if (props.model) params.model = props.model
    const res = await getUserBreakdown(params)
    if (seq !== reqSeq) return
    items.value = res.users || []
  } catch {
    if (seq !== reqSeq) return
    items.value = []
  } finally {
    if (seq === reqSeq) loading.value = false
  }
}

// Reload when the shared filters / date range / model change.
watch(
  () => [props.startDate, props.endDate, props.rolling, props.model, JSON.stringify(props.filters)],
  () => load(),
  { immediate: true }
)

defineExpose({ reload: load })
</script>

<style scoped>
/* Colours only from the theme tokens (ink, lines, row hover); figures in ink, the first three ranks in the site's faint
   medal colours (no medal blocks or metric colours). */
.utr__bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 10px var(--cell-pad-x, 16px);
}
.utr__count {
  font-size: var(--fs-micro);
  color: var(--ink-3);
}
.utr__table {
  width: 100%;
  min-width: max-content;
  border-collapse: collapse;
  font-size: var(--fs-small);
}
.utr__table th {
  padding: 10px 12px;
  border-bottom: 1px solid var(--line-strong);
  color: var(--ink-3);
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  text-align: left;
  white-space: nowrap;
}
.utr__table th.is-sort {
  cursor: pointer;
  user-select: none;
}
.utr__table th.is-sort:hover,
.utr__table th.is-on {
  color: var(--ink-1);
}
.utr__table td {
  padding: 11px 12px;
  border-top: 1px solid var(--line);
  white-space: nowrap;
}
/* The first three ranks take the site's medal colours (styles/status.css, data-rank): the inks here are for the rest. */
.utr__table td:not([data-rank]) {
  color: var(--ink-2);
}
.utr__table tbody tr:first-child td {
  border-top: 0;
}
.utr__table .is-num {
  text-align: right;
}
.utr__table td.is-strong {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.utr__table .utr__rk {
  width: 56px;
  padding-left: var(--cell-pad-x, 16px);
}
.utr__table .utr__rk:not([data-rank]) {
  color: var(--ink-3);
}
.utr__table .utr__user {
  min-width: 180px;
  max-width: 300px;
  white-space: normal;
}
.utr__name {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
  overflow-wrap: anywhere;
}
.utr__id {
  margin-left: 6px;
  color: var(--ink-3);
}
.utr__table .utr__go {
  width: 32px;
  padding-left: 0;
  color: var(--ink-4);
}
.utr__row {
  cursor: pointer;
}
/* Touch: a row is a 44px target at least. */
@media (pointer: coarse) {
  .utr__table td {
    padding-block: 13px;
  }
}
.utr__row:hover td {
  background: var(--color-bg-row-hover);
}
.utr__row:hover .utr__go {
  color: var(--ink-2);
}
.utr__row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.utr__table .utr__state {
  padding: 48px 0;
  color: var(--ink-3);
  text-align: center;
}
</style>
