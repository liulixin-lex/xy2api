<template>
  <!-- The usage page's "user ranking" tab in the list's look (redesign): ink figures, the rank as two digits, the sorted
       column in the first ink with its arrow; a row (click or Enter) opens that user's usage. The page's filters and
       dates apply; the parent paper carries the frame. -->
  <div class="utr">
    <div class="utr__bar">
      <!-- Round 19 fix pass (A7): a failed refresh keeps the rows and says so in one quiet line here (no row, no jump). -->
      <span v-if="!spinner && failed && items.length > 0" class="utr__stale" data-testid="utr-stale">{{ t('admin.insight.staleNote') }}</span>
      <span v-if="!spinner && items.length > 0" class="utr__count num">{{ t('admin.usage.tokenRanking.userCount', { count: items.length }) }}</span>
      <div class="w-28">
        <Select v-model="limit" :options="limitOptions" @change="load" />
      </div>
    </div>

    <div ref="scrollRef" class="overflow-x-auto">
      <!-- Round 18 (G2): every column as wide as its content; the spare width first an even extra gap between columns
           (at most 40px each, --utr-gap), the rest a blank cell before the chevron, which stays at the right edge. -->
      <table ref="tableRef" class="utr__table" :style="{ '--utr-gap': `${gap}px` }">
        <thead>
          <tr>
            <th class="utr__rk is-num">{{ t('admin.usage.cols.rank') }}</th>
            <th>{{ t('admin.usage.cols.email') }}</th>
            <th>{{ t('admin.usage.cols.userId') }}</th>
            <!-- The arrow's slot is in every sortable header, before the label (the label's right edge is the figures'
                 edge); only its opacity says which one sorts, so nothing moves when the sort changes (G7). -->
            <th
              v-for="col in sortableColumns"
              :key="col.key"
              class="is-num is-sort"
              :class="{ 'is-on': sortBy === col.key }"
              :aria-sort="sortBy === col.key ? 'descending' : undefined"
              :data-testid="`ranking-sort-${col.key}`"
              @click="setSort(col.key)"
            >
              <span class="utr__arrow" aria-hidden="true">↓</span>{{ t(col.label) }}
            </th>
            <th class="utr__fill" aria-hidden="true"></th>
            <th class="utr__go" aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="spinner">
            <td :colspan="sortableColumns.length + 5" class="utr__state utr__fill">
              <LoadingSpinner />
            </td>
          </tr>
          <tr v-else-if="items.length === 0">
            <td :colspan="sortableColumns.length + 5" class="utr__state utr__fill">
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
            <td class="utr__rk is-num num" :data-rank="index < 3 ? index + 1 : undefined">{{ String(index + 1).padStart(2, '0') }}</td>
            <!-- Round 18 (G1): the e-mail and the id a column each; without an e-mail the id shows once, in its column. -->
            <td class="utr__user" data-testid="ranking-email">
              <BreakText v-if="item.email" :text="item.email" kind="email" class="utr__name" />
              <span v-else class="utr__none">—</span>
            </td>
            <td class="utr__id num" data-testid="ranking-user-id">{{ item.user_id }}</td>
            <td class="is-num num">{{ item.requests.toLocaleString() }}</td>
            <td class="is-num num">{{ fmtTokens(item.input_tokens) }}</td>
            <td class="is-num num">{{ fmtTokens(item.output_tokens) }}</td>
            <td class="is-num num">{{ fmtTokens(item.cache_tokens) }}</td>
            <td class="is-num num is-strong">{{ fmtTokens(item.total_tokens) }}</td>
            <td class="is-num num is-strong">{{ fmtCost(item.actual_cost) }}</td>
            <td class="utr__fill" aria-hidden="true"></td>
            <td class="utr__go"><Icon name="chevronRight" size="xs" /></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getUserBreakdown, type UserBreakdownParams } from '@/api/admin/dashboard'
import { sameValue } from '@/composables/useLiveTable'
import { resourceKey, useRequestSlot } from '@/composables/useRefreshScheduler'
import { rollingWindow } from '@/components/admin/insight/insightTime'
import { formatCompactNumber, formatUsdTotal } from '@/utils/format'
import type { UserBreakdownItem } from '@/types'
import Select from '@/components/common/Select.vue'
import LoadingSpinner from '@/components/common/LoadingSpinner.vue'
import Icon from '@/components/icons/Icon.vue'
import BreakText from '@/components/common/BreakText.vue'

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
/*
 * Round 19 (R8, R10): the query the rows on screen were read for. A refresh of it (the page's manual refresh) keeps them
 * on screen with no spinner, keeps them when it fails, and an equal answer keeps the very list; a new query (filters,
 * dates, sort, size) shows the spinner and, when it fails, no rows. Each read replaces the last on the wire too, and
 * leaving the tab or the page aborts it.
 */
const shownFor = ref('')
const spinner = ref(false)
/** The last read of the rows on screen failed: they are the last good answer (A7). */
const failed = ref(false)
const slot = useRequestSlot<Awaited<ReturnType<typeof getUserBreakdown>>>()
const sortBy = ref<SortKey>('total_tokens')
const limit = ref(50)
let reqSeq = 0

const fmtTokens = (v: number) => formatCompactNumber(v)
const fmtCost = (v: number) => formatUsdTotal(v)
/*
 * G2: the spare width as an even gap between the data columns (≤ 40px each), measured from the columns' own widths
 * (less the gap they carry now), again when the box or the rows change.
 */
const scrollRef = ref<HTMLElement | null>(null)
const tableRef = ref<HTMLTableElement | null>(null)
const gap = ref(0)
const GAP_MAX = 40
function fit() {
  const box = scrollRef.value
  const row = tableRef.value?.tHead?.rows[0]
  if (!box || !row) return
  const cells = [...row.cells].filter((c) => !c.classList.contains('utr__fill') && !c.classList.contains('utr__go'))
  const natural = cells.reduce((sum, c) => sum + c.getBoundingClientRect().width, 0) - cells.length * gap.value
  const go = row.cells[row.cells.length - 1]?.getBoundingClientRect().width ?? 0
  const spare = box.clientWidth - natural - go
  gap.value = items.value.length ? Math.max(0, Math.min(GAP_MAX, Math.floor(spare / cells.length))) : 0
}
let observer: ResizeObserver | null = null
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !scrollRef.value) return
  observer = new ResizeObserver(() => fit())
  observer.observe(scrollRef.value)
})
onBeforeUnmount(() => observer?.disconnect())
watch(items, () => void nextTick(fit), { flush: 'post' })

const setSort = (key: SortKey) => {
  if (sortBy.value === key) return
  sortBy.value = key
  load()
}

const load = async () => {
  const seq = ++reqSeq
  // The query, not the rolling window's exact times (they move with every read).
  const key = resourceKey('dashboard/user-breakdown', {
    ...props.filters, rolling: !!props.rolling, start_date: props.startDate, end_date: props.endDate,
    model: props.model, sort_by: sortBy.value, limit: limit.value
  })
  spinner.value = shownFor.value !== key
  try {
    const params: UserBreakdownParams = {
      ...props.filters,
      ...(props.rolling ? rollingWindow(Date.now()) : { start_date: props.startDate, end_date: props.endDate }),
      sort_by: sortBy.value,
      limit: limit.value,
    }
    if (props.model) params.model = props.model
    // Round 19 fix pass (A5): keyed by the query, so asking again what is on the wire joins it; a new query replaces it.
    const answer = await slot.run(key, (signal) => getUserBreakdown(params, { signal }))
    if (!answer || seq !== reqSeq) return
    const next = answer.value.users || []
    if (!sameValue(items.value, next)) items.value = next
    shownFor.value = key
    failed.value = false
  } catch {
    if (seq !== reqSeq) return
    if (shownFor.value !== key) {
      items.value = []
      shownFor.value = ''
    }
    failed.value = true
  } finally {
    if (seq === reqSeq) spinner.value = false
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
/* One muted note before the count and the size picker, written whole (the project cuts no text with an ellipsis,
   review 4 #23): short of room it wraps to a second, balanced line, still lower than the bar's controls. */
.utr__stale {
  flex: 1 1 0;
  min-width: 8em;
  text-align: right;
  text-wrap: balance;
  line-height: 1.2;
  font-size: var(--fs-micro);
  color: var(--ink-3);
}
.utr__table {
  width: 100%;
  min-width: max-content;
  --utr-pad: calc(12px + var(--utr-gap, 0px) / 2);
  border-collapse: collapse;
  font-size: var(--fs-small);
}
.utr__table th {
  padding: 10px var(--utr-pad);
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
  padding: 11px var(--utr-pad);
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
  padding-left: var(--cell-pad-x, 16px);
}
/* Every column shrinks to its content (width: 1px under nowrap); the blank before the chevron takes what the gaps
   leave (G2), so the chevron stays at the right edge. */
.utr__table :is(th, td):not(.utr__fill) {
  width: 1px;
}
.utr__table .utr__fill {
  padding: 0;
}
.utr__arrow {
  display: inline-block;
  width: 14px;
  margin-right: 2px;
  text-align: center;
  opacity: 0;
}
.utr__table th.is-on .utr__arrow {
  opacity: 1;
}
.utr__table .utr__rk:not([data-rank]) {
  color: var(--ink-3);
}
/* The e-mail inside 180px, breaking before its "@" first, then at a "." (BreakText). */
.utr__table .utr__user {
  white-space: normal;
}
.utr__none {
  color: var(--ink-4);
}
.utr__name {
  display: inline-block;
  width: max-content;
  max-width: 180px;
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.utr__table .utr__id {
  color: var(--ink-3);
}
.utr__table .utr__go {
  width: 32px;
  padding-left: 0;
  padding-right: 12px;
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
