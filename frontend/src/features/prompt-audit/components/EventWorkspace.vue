<template>
  <TablePageLayout class="ld-layout pa-events" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value" data-test="event-workspace">
    <!-- A phone (mobile list plan): the search, every filter in the bottom sheet, the chosen ones as tags. -->
    <template v-if="phone" #filters>
      <TableToolbar compact filter-sheet :filter-count="chips.length" @clear-filters="resetFilters">
        <template #search>
          <label class="table-toolbar__search-box">
            <span class="sr-only">{{ t('admin.promptAudit.events.keyword') }}</span>
            <Icon name="search" size="sm" class="table-toolbar__search-icon" />
            <input :value="local.keyword" type="search" :placeholder="t('admin.promptDesk.searchPlaceholder')" class="table-toolbar__input" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
          </label>
        </template>
        <template #sheet>
          <div class="pa-sheet__f">
            <span class="pa-sheet__k">{{ t('admin.promptAudit.events.decision') }}</span>
            <Select :model-value="local.decision" :options="decisionOptions" :aria-label="t('admin.promptAudit.events.decision')" @update:model-value="setFilter('decision', $event)" />
          </div>
          <div class="pa-sheet__f">
            <span class="pa-sheet__k">{{ t('admin.promptAudit.events.risk') }}</span>
            <Select :model-value="local.risk_level" :options="riskOptions" :aria-label="t('admin.promptAudit.events.risk')" @update:model-value="setFilter('risk_level', $event)" />
          </div>
          <label v-for="f in textFilters" :key="f.key" class="pa-sheet__f" :data-filter="f.key">
            <span class="pa-sheet__k">{{ f.label }}</span>
            <input :value="local[f.key]" type="text" class="input" :class="{ 'input-error': idIssue(f.key) }" :inputmode="f.numeric ? 'numeric' : undefined" :aria-invalid="idIssue(f.key) ? 'true' : undefined" :aria-describedby="idIssue(f.key) ? `pa-id-err-${f.key}` : undefined" @change="setText(f.key, $event)" @keydown.enter="setText(f.key, $event)" />
            <span v-if="idIssue(f.key)" :id="`pa-id-err-${f.key}`" class="input-error-text pa-id-err" role="alert" data-test="id-filter-error">{{ t('admin.promptAudit.events.idInvalid', { field: f.label }) }}</span>
          </label>
          <label class="pa-sheet__f">
            <span class="pa-sheet__k">{{ t('admin.promptAudit.events.startAt') }}</span>
            <input :value="local.start_at" type="datetime-local" class="input input--num" @change="setText('start_at', $event)" />
          </label>
          <label class="pa-sheet__f">
            <span class="pa-sheet__k">{{ t('admin.promptAudit.events.endAt') }}</span>
            <input :value="local.end_at" type="datetime-local" class="input input--num" @change="setText('end_at', $event)" />
          </label>
        </template>
        <template #tags>
          <UiChip v-for="chip in chips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeChip(chip.key)" />
        </template>
        <template #info>
          <span>{{ t('common.table.count', { n: total.toLocaleString() }) }}</span>
        </template>
        <template #actions>
          <ListColumnSettings :columns="toggleColumns" :is-visible="visibility.isVisible" :at-default="visibility.atDefault.value" test-id="event-columns" @toggle="visibility.toggle" @reset="visibility.reset" />
          <button v-if="canDelete" type="button" class="table-toolbar__icon-btn table-toolbar__icon" :aria-label="t('admin.listDesk.moreActions')" aria-haspopup="menu" :aria-expanded="moreOpen ? 'true' : 'false'" data-test="events-more" @click="openMore">
            <Icon name="more" size="sm" />
          </button>
        </template>
      </TableToolbar>
    </template>

    <template #table>
      <!-- From 768px the paper's first block: the keyword search, the decision and the risk; "Filters" for the entry,
           the ids, the hash and the window; "more" holds the delete by filter. -->
      <ListToolRow
        v-if="!phone"
        :search="local.keyword"
        :placeholder="t('admin.promptDesk.searchPlaceholder')"
        :label="t('admin.promptAudit.events.keyword')"
        :range="pageRange"
        :more-count="moreCount"
        @update:search="onSearchInput"
        @clear="clearMore"
      >
        <UiSegmented size="sm" :model-value="local.decision" :options="decisionSegments" :aria-label="t('admin.promptAudit.events.decision')" data-test="events-decision" @update:model-value="setFilter('decision', $event)" />
        <Select size="sm" class="pa-risk" :model-value="local.risk_level" :options="riskOptions" :aria-label="t('admin.promptAudit.events.risk')" data-test="events-risk" @update:model-value="setFilter('risk_level', $event)" />
        <template #more>
          <label v-for="f in textFilters" :key="f.key" class="ld-filter__row" :data-filter="f.key">
            <span class="ld-filter__k">{{ f.label }}</span>
            <input :value="local[f.key]" type="text" class="input ld-filter__in" :class="{ 'input-error': idIssue(f.key) }" :inputmode="f.numeric ? 'numeric' : undefined" :aria-label="f.label" :aria-invalid="idIssue(f.key) ? 'true' : undefined" :aria-describedby="idIssue(f.key) ? `pa-id-err-${f.key}` : undefined" @change="setText(f.key, $event)" @keydown.enter="setText(f.key, $event)" />
            <span v-if="idIssue(f.key)" :id="`pa-id-err-${f.key}`" class="input-error-text pa-id-err" role="alert" data-test="id-filter-error">{{ t('admin.promptAudit.events.idInvalid', { field: f.label }) }}</span>
          </label>
          <label class="ld-filter__row" data-filter="start_at">
            <span class="ld-filter__k">{{ t('admin.promptAudit.events.startAt') }}</span>
            <input :value="local.start_at" type="datetime-local" class="input input--num ld-filter__in" :aria-label="t('admin.promptAudit.events.startAt')" @change="setText('start_at', $event)" />
          </label>
          <label class="ld-filter__row" data-filter="end_at">
            <span class="ld-filter__k">{{ t('admin.promptAudit.events.endAt') }}</span>
            <input :value="local.end_at" type="datetime-local" class="input input--num ld-filter__in" :aria-label="t('admin.promptAudit.events.endAt')" @change="setText('end_at', $event)" />
          </label>
        </template>
        <template #tools>
          <ListColumnSettings :columns="toggleColumns" :is-visible="visibility.isVisible" :at-default="visibility.atDefault.value" test-id="event-columns" @toggle="visibility.toggle" @reset="visibility.reset" />
          <button v-if="canDelete" type="button" class="ld-tool-icon" :aria-label="t('admin.listDesk.moreActions')" aria-haspopup="menu" :aria-expanded="moreOpen ? 'true' : 'false'" v-tip="t('admin.listDesk.moreActions')" data-test="events-more" @click="openMore">
            <Icon name="more" size="sm" />
          </button>
        </template>
      </ListToolRow>

      <p v-if="error" role="alert" class="pa-events__err"><StatusDot tone="error" />{{ error }}</p>

      <div ref="tableAreaRef" class="ld-table pa-events__table relative flex min-h-0 flex-1 flex-col">
        <DataTable
          :head-class="paper.headClass.value"
          ref="tableRef"
          :scroll-label="t('admin.promptAudit.events.title')"
          :columns="columns"
          :data="events"
          :loading="loading"
          row-key="id"
          :row-class="rowClass"
          :selectable="canDelete"
          :selected-keys="selectedIds"
          :selection-label="selectionLabel"
          clickable-rows
          :sticky-actions-column="!phone"
          @update:selected-keys="emit('selection', $event as number[])"
          @row-click="(row: PromptAuditEvent) => emit('view', row.id)"
        >
          <template #cell-created_at="{ value }">
            <div class="ld-c">
              <span class="ld-c__p ld-num">{{ timeOf(value) }}</span>
              <span class="ld-c__s ld-num">{{ dayOf(value) }}</span>
            </div>
          </template>

          <template #cell-user_email="{ row }">
            <CopyValue v-if="row.snapshot.user_email" end kind="email" :value="row.snapshot.user_email" :label="t('admin.promptAudit.events.email')" :data-test="`event-${row.id}`" />
            <CellEmpty v-else />
          </template>
          <template #cell-username="{ row }">
            <CopyValue v-if="row.snapshot.username" end :value="row.snapshot.username" :label="t('admin.promptAudit.events.user')" />
            <CellEmpty v-else />
          </template>
          <template #cell-api_key_name="{ row }">
            <CopyValue v-if="row.snapshot.api_key_name" end class="pa-events__key" :value="row.snapshot.api_key_name" :label="t('admin.promptAudit.events.apiKey')" :data-test="`event-key-${row.id}`" />
            <CellEmpty v-else />
          </template>
          <template #cell-group_name="{ row }"><BreakText :text="row.snapshot.group_name || '—'" kind="name" /></template>
          <template #cell-group_id="{ row }">{{ row.snapshot.group_id != null ? '#' + row.snapshot.group_id : '—' }}</template>
          <template #cell-endpoint="{ row }"><BreakText class="pa-code" :text="row.snapshot.endpoint || '—'" kind="path" /></template>
          <template #cell-model="{ row }"><BreakText :text="row.snapshot.model || '—'" kind="slug" /></template>
          <template #cell-protocol="{ row }">{{ row.snapshot.protocol || '—' }}</template>
          <template #cell-stage="{ row }">{{ row.snapshot.stage || 'http' }}</template>
          <template #cell-decision="{ row }">
            <span class="ld-state" :class="{ 'is-quiet': row.decision === 'pass' }"><StatusDot :tone="decisionTone(row.decision)" />{{ decisionLabel(t, row.decision) }}</span>
          </template>
          <template #cell-risk_level="{ row }">{{ riskLabel(t, row.risk_level) }}</template>
          <template #cell-categories="{ row }">
            <TruncatedTextPopover class="pa-events__summary line-clamp-2" :text="categoriesText(t, row.categories) || '—'" enabled />
          </template>
          <template #cell-preview="{ row }">
            <TruncatedTextPopover class="pa-events__summary line-clamp-2" :text="row.snapshot.redacted_preview || '—'" enabled />
          </template>

          <template #header-actions>
            <span class="sr-only">{{ t('admin.promptAudit.common.actions') }}</span>
          </template>
          <template #cell-actions="{ row }">
            <div class="ld-ops">
              <!-- The row opens the drawer; the super admin's row end deletes it (asks first), an operator's opens it. -->
              <button v-if="canDelete" type="button" class="ld-op cd-op--text cd-op--stack cd-op--danger pa-events__del" :aria-label="t('common.delete')" data-test="event-delete" @click.stop="emit('delete', row.id)">
                <Icon name="trash" size="sm" /><span class="cd-op__w">{{ t('common.delete') }}</span>
              </button>
              <button v-else type="button" class="ld-op cd-op--text cd-op--stack" :aria-label="t('admin.auditDesk.open')" data-test="event-open" @click.stop="emit('view', row.id)">
                <Icon name="chevronRight" size="sm" /><span class="cd-op__w">{{ t('admin.auditDesk.open') }}</span>
              </button>
            </div>
          </template>

          <template #empty>
            <div class="flex flex-col items-center">
              <Icon name="inbox" size="xl" class="mb-4 text-fg-muted" />
              <p class="text-lg font-medium text-fg-primary">{{ t('admin.promptAudit.events.empty') }}</p>
            </div>
          </template>
        </DataTable>
      </div>
      <!-- The page scrolls (from 1024px, the table fitting its paper): the pager is the paper's foot. -->
      <Pagination v-if="paper.pageScroll.value && total > 0" class="ld-pager" :total="total" :page="page" :page-size="pageSize" @update:page="onPage" @update:page-size="onPageSize" />
    </template>

    <template v-if="!paper.pageScroll.value && total > 0" #pagination>
      <Pagination :total="total" :page="page" :page-size="pageSize" @update:page="onPage" @update:page-size="onPageSize" />
    </template>
  </TablePageLayout>

  <UiMenu v-model:open="moreOpen" :anchor="moreAnchor" :items="moreItems" :aria-label="t('admin.listDesk.moreActions')" @select="onMore" />
</template>

<script setup lang="ts">
/**
 * The prompt audit's events (batch 3 page guide §1, the list page after the audit log): one paper holding the tool
 * row, the table and the pager; from 1024px the page scrolls and the header sticks under the bar. Every filter of the
 * old form is kept and applies at once: the keyword (the search), the decision and the risk in the row, the entry,
 * the group, user and key ids, the request id, the prompt hash and the window in "Filters". A row opens the event in
 * the drawer; the checked rows go to the bar's bulk bar (the page's); "more" holds the delete by filter.
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import DataTable from '@/components/common/DataTable.vue'
import type { Column } from '@/components/common/types'
import Pagination from '@/components/common/Pagination.vue'
import Select from '@/components/common/Select.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import TruncatedTextPopover from '@/components/common/TruncatedTextPopover.vue'
import Icon from '@/components/icons/Icon.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { MenuItem } from '@/components/ui/types'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/admin/commerceDesk/commerceDesk.css'
import BreakText from '@/components/common/BreakText.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import { useTableViewport } from '@/composables/useTableViewport'
import { formatListDateTime } from '@/utils/format'
import { vTip } from '@/utils/tip'
import CopyValue from './CopyValue.vue'
import type { PromptAuditEvent, PromptEventFilters } from '../types'
import { ID_FILTERS, cloneData, emptyEventFilters, invalidIdFilters, isValidIdFilter } from '../viewModel'
import {
  MORE_TEXT_FILTERS,
  NUMERIC_FILTERS,
  categoriesText,
  decisionLabel,
  decisionTone,
  eventFilterChips,
  moreFilterCount,
  riskLabel,
  withoutChip,
  type EventFilterChip,
  type MoreTextFilter,
} from '../eventFilters'

const props = withDefaults(defineProps<{
  events: PromptAuditEvent[]; total: number; page: number; pageSize: number
  filters: PromptEventFilters; selectedIds: number[]; loading: boolean; error: string
  /** Deleting events is super-admin only. */
  canDelete?: boolean
  /** The event the drawer shows: its row stays marked */
  activeId?: number | null
}>(), { canDelete: true, activeId: null })
const emit = defineEmits<{
  (event: 'filters-change', value: PromptEventFilters): void
  (event: 'search', value: PromptEventFilters): void
  (event: 'selection', value: number[]): void
  (event: 'page', value: number): void
  (event: 'page-size', value: number): void
  (event: 'view', id: number): void
  (event: 'delete', id: number): void
  (event: 'preview-delete'): void
}>()
const { t } = useI18n()
const { phone, desktop } = useTableViewport()

const local = reactive<PromptEventFilters>(cloneData(props.filters))
watch(() => props.filters, (value) => Object.assign(local, cloneData(value)), { deep: true })

/* ---- the filters: each applies at once ---- */
/** An id that is not a positive whole number stays in its field, marked; nothing applies until it is fixed. */
const idIssue = (key: string) => NUMERIC_FILTERS.has(key) && !isValidIdFilter(local[key as MoreTextFilter])
function apply() {
  clearTimeout(searchTimer)
  if (invalidIdFilters(local).length) return
  const value = cloneData(local)
  emit('filters-change', value)
  emit('search', value)
  backToList()
}
function setFilter(key: 'decision' | 'risk_level', value: unknown) {
  const next = String(value ?? '')
  if (local[key] === next) return
  local[key] = next
  apply()
}
function setText(key: MoreTextFilter | 'start_at' | 'end_at', event: Event) {
  const next = (event.target as HTMLInputElement).value.trim()
  if (local[key] === next) return
  local[key] = next
  apply()
}
let searchTimer: ReturnType<typeof setTimeout> | undefined
function onSearchInput(value: string) {
  local.keyword = value
  clearTimeout(searchTimer)
  searchTimer = setTimeout(apply, 300)
}
onBeforeUnmount(() => clearTimeout(searchTimer))
function clearMore() {
  for (const key of MORE_TEXT_FILTERS) local[key] = ''
  local.start_at = ''
  local.end_at = ''
  apply()
}
function resetFilters() {
  Object.assign(local, emptyEventFilters())
  apply()
}
function removeChip(key: EventFilterChip['key']) {
  Object.assign(local, withoutChip(local, key))
  apply()
}

const decisionOptions = computed(() => [
  { value: '', label: t('common.all') },
  ...(['pass', 'flag', 'critical'] as const).map((value) => ({ value, label: t(`admin.promptAudit.decisions.${value}`) })),
])
const decisionSegments = decisionOptions
const riskOptions = computed(() => [
  { value: '', label: t('admin.promptDesk.allRisks') },
  ...(['low', 'medium', 'high', 'critical'] as const).map((value) => ({ value, label: t(`admin.promptAudit.riskLevels.${value}`) })),
])
const textFilters = computed(() => MORE_TEXT_FILTERS.map((key) => ({
  key,
  numeric: NUMERIC_FILTERS.has(key),
  label: {
    endpoint: t('admin.promptAudit.events.endpoint'),
    group_id: t('admin.promptAudit.events.groupId'),
    user_id: t('admin.promptAudit.events.userId'),
    api_key_id: t('admin.promptAudit.events.apiKeyId'),
    request_id: t('admin.promptAudit.events.requestId'),
    prompt_hash: t('admin.promptAudit.events.promptHash'),
  }[key],
})))
/** The chosen filters as tags: an id still marked invalid is not a filter yet. */
const chips = computed(() => {
  const chosen = cloneData(local)
  for (const key of ID_FILTERS) if (!isValidIdFilter(chosen[key])) chosen[key] = ''
  return eventFilterChips(chosen, t)
})
const moreCount = computed(() => moreFilterCount(local))

/* ---- the table ---- */
const allColumns = computed<Column[]>(() => [
  { key: 'created_at', label: t('admin.promptAudit.events.time') },
  { key: 'user_email', label: t('admin.promptAudit.events.email'), wrap: 200 },
  { key: 'username', label: t('admin.promptAudit.events.user'), wrap: 170 },
  { key: 'api_key_name', label: t('admin.promptAudit.events.apiKey'), wrap: 216 },
  { key: 'group_name', label: t('admin.promptAudit.events.group'), wrap: 150 },
  { key: 'group_id', label: t('admin.promptAudit.events.groupId') },
  { key: 'endpoint', label: t('admin.promptAudit.events.endpoint'), wrap: 170 },
  { key: 'model', label: t('admin.promptAudit.events.model'), wrap: 104 },
  { key: 'protocol', label: t('admin.promptAudit.events.technical.protocol') },
  { key: 'stage', label: t('admin.promptAudit.events.stage') },
  { key: 'decision', label: t('admin.promptAudit.events.decision') },
  { key: 'risk_level', label: t('admin.promptAudit.events.risk') },
  { key: 'categories', label: t('admin.promptAudit.events.categories'), wrap: 140 },
  { key: 'preview', label: t('admin.promptAudit.events.preview'), wrap: 200 },
  { key: 'actions', label: t('admin.promptAudit.common.actions') },
])
const pinned = new Set(['created_at', 'actions'])
const toggleColumns = computed(() => allColumns.value.filter(column => !pinned.has(column.key)))
const defaultHidden = ['username', 'group_name', 'group_id', 'protocol', 'stage', 'categories']
const visibility = useColumnVisibility({
  keys: computed(() => toggleColumns.value.map(column => column.key)),
  wide: { storageKey: 'prompt-events-hidden-columns', defaultHidden },
  narrow: { storageKey: 'prompt-events-hidden-columns-narrow', defaultHidden },
})
const columns = computed(() => allColumns.value.filter(column => pinned.has(column.key) || visibility.isVisible(column.key)))
/** The list writes this year's time without its year (formatListDateTime): the time on the first line, the day under it. */
const timeOf = (value: string) => formatListDateTime(value).split(' ').pop() ?? ''
const dayOf = (value: string) => formatListDateTime(value).split(' ').slice(0, -1).join(' ')
const selectionLabel = (row: PromptAuditEvent) => t('admin.promptAudit.events.selectEvent', { id: row.id })
const rowClass = (row: PromptAuditEvent) => (props.activeId === row.id ? 'is-active' : '')

const pageRange = computed(() => ({
  from: props.total ? (props.page - 1) * props.pageSize + 1 : 0,
  to: Math.min(props.page * props.pageSize, props.total),
  total: props.total,
}))

const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => tableRef.value?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(columns.value) })
const backToList = () => paper.scrollToList(() => tableRef.value?.scrollToTop?.())
function onPage(value: number) {
  backToList()
  emit('page', value)
}
function onPageSize(value: number) {
  backToList()
  emit('page-size', value)
}

/* ---- "more": the delete by filter ---- */
const moreOpen = ref(false)
const moreAnchor = ref<HTMLElement | null>(null)
const moreItems = computed<MenuItem[]>(() => [{ key: 'filter-delete', label: t('admin.promptAudit.events.deleteByFilter'), icon: 'trash', danger: true }])
function openMore(event: MouseEvent) {
  moreAnchor.value = event.currentTarget as HTMLElement
  moreOpen.value = !moreOpen.value
}
function onMore(item: MenuItem) {
  if (item.key === 'filter-delete') emit('preview-delete')
}
</script>

<style scoped>
.pa-code {
  font-family: var(--tp-code, var(--font-mono));
}
.pa-events__key { font-size: var(--fs-micro); }
@media (min-width: 768px) {
  .pa-events__table :deep(table) { --dt-pad-x: 7px; }
}
.pa-events__summary {
  display: block;
  color: var(--ink-2);
  font-size: var(--fs-small);
  line-height: 18px;
  white-space: normal;
}
.pa-events__del:hover:not(:disabled) {
  color: var(--err-ink);
}
.pa-events__err {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px 20px;
  border-bottom: 1px solid var(--line);
  color: var(--err-ink);
  font-size: var(--fs-small);
}
.pa-risk {
  width: 128px;
}
.pa-sheet__f {
  display: grid;
  gap: 6px;
}
.pa-sheet__f > .pa-id-err {
  margin-top: 0;
}
/* In the filter popover's name | control grid, the id's error sits under its control. */
.ld-filter__row > .pa-id-err {
  grid-column: 2;
  margin-top: 0;
}
.pa-sheet__k {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
</style>
