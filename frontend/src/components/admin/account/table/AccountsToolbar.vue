<template>
  <div class="tb-root" data-test="accounts-toolbar">
    <TableToolbar class="tb" compact filter-sheet :filter-count="tags.length" @clear-filters="clearAll">
      <template #search>
        <label class="table-toolbar__search-box">
          <span class="sr-only">{{ t('admin.accounts.table.searchPlaceholder') }}</span>
          <Icon name="search" size="sm" class="table-toolbar__search-icon" />
          <input
            ref="searchRef"
            class="table-toolbar__input"
            type="search"
            autocomplete="off"
            :value="search"
            :placeholder="t('admin.accounts.table.searchPlaceholder')"
            data-test="accounts-search"
            @input="emit('update:search', ($event.target as HTMLInputElement).value)"
          />
        </label>
      </template>
      <template #sheet>
        <div v-for="key in panelKeys" :key="key" class="tb-sheet__field">
          <span :id="`tb-sheet-${key}`" class="tb-sheet__k">{{ label(key) }}</span>
          <Select
            class="tb-sel--full"
            :model-value="filters[FIELD[key]] ?? ''"
            :options="selectOptions(key)"
            :aria-label="label(key)"
            :data-filter="key"
            @update:model-value="setFilter(key, String($event ?? ''))"
          />
        </div>
      </template>
      <template #tags>
        <span v-for="tag in tags" :key="tag.key" class="tb-tag" :data-key="tag.key">
          <span class="tb-tag__k">{{ label(tag.key) }}：</span>
          <StatusDot v-if="tag.key === 'quality'" :tone="QUALITY_TONES[tag.value] ?? 'ok'" class="tb-tag__dot" />
          <span class="tb-tag__v">{{ tag.text }}</span>
          <button type="button" class="tb-tag__x" :aria-label="t('admin.accounts.table.removeFilter', { label: label(tag.key) })" @click="setFilter(tag.key, '')">
            <Icon name="x" size="xs" />
          </button>
        </span>
      </template>
      <template #info>
        <span data-test="accounts-count">{{ t('common.table.count', { n: (total ?? 0).toLocaleString() }) }}</span>
        <template v-if="sortHint">
          <span class="table-toolbar__sep" aria-hidden="true">·</span>
          <TableSortHint :label="sortHint.label" :order="sortHint.order" />
        </template>
      </template>
      <template #actions>
        <button
          type="button"
          class="table-toolbar__icon-btn table-toolbar__icon"
          aria-haspopup="dialog"
          :aria-label="t('common.table.columnsTitle')"
          data-test="accounts-columns"
          @click="emit('columns')"
        >
          <Icon name="grid" size="sm" />
        </button>
        <slot name="more-actions" />
      </template>
    </TableToolbar>
  </div>
</template>

<script setup lang="ts">
/**
 * The accounts toolbar on a phone (below 768px, mobile list plan): TableToolbar's phone toolbar (filterSheet) with the
 * search and "Filters n"; the chosen filters as removable tags; the count (and the sort while its column is hidden),
 * "Columns" and the page's tools on the info row. Every filter is in the bottom sheet, applied at once. The live
 * switch, refresh and "Add" are in the floating bar at every width; from 768px the page uses AccountsToolRow.
 */
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import Select from '@/components/common/Select.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import StatusDot, { type StatusDotTone } from '@/components/common/StatusDot.vue'
import TableSortHint from '@/components/common/TableSortHint.vue'
import { useAuthStore } from '@/stores/auth'
import { useGroupCategoriesStore } from '@/stores/groupCategories'
import type { AdminGroup } from '@/types'
import { DIRECT_FILTERS, FIELD, MORE_FILTERS, useAccountFilterOptions, type ToolbarFilterKey, type ToolbarFilters } from './accountFilterOptions'

export type { ToolbarFilterKey, ToolbarFilters } from './accountFilterOptions'

const props = defineProps<{
  filters: ToolbarFilters
  search: string
  groups: AdminGroup[]
  /** All results under the filters (the info row). */
  total?: number
  /** The sort, while its column is hidden (no header shows it). */
  sortHint?: { label: string; order: 'asc' | 'desc' } | null
}>()
const emit = defineEmits<{
  'update:search': [value: string]
  /** One filter changed (the page scrolls up and reloads). */
  change: [filters: ToolbarFilters]
  /** The "Columns" button. */
  columns: []
}>()

const { t } = useI18n()
const authStore = useAuthStore()
const categories = useGroupCategoriesStore()
const { label, selectOptions, panelKeys, tags } = useAccountFilterOptions(() => props.groups, () => props.filters)
const QUALITY_TONES: Record<string, StatusDotTone> = { normal: 'ok', rear: 'back', trial: 'info', unknown: 'observe', exempt: 'exempt' }

const setFilter = (key: ToolbarFilterKey, value: string) => {
  emit('change', { ...props.filters, [FIELD[key]]: value })
}
const clearAll = () => {
  const next: ToolbarFilters = { ...props.filters }
  for (const key of [...DIRECT_FILTERS, ...MORE_FILTERS]) next[FIELD[key]] = ''
  emit('change', next)
}

const searchRef = ref<HTMLInputElement | null>(null)
onMounted(() => {
  if (!authStore.isSimpleMode) void categories.reload()
})

defineExpose({ focusSearch: () => searchRef.value?.focus() })
</script>

<style scoped>
.tb-root {
  position: relative;
  min-width: 0;
  padding: 12px var(--cell-pad-x, 16px);
}
.tb-sel--full {
  width: 100%;
}
/* The sheet: one field per line, its name above the full-width select. */
.tb-sheet__field {
  display: grid;
  gap: 6px;
}
.tb-sheet__k {
  color: var(--ink-2);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
}
.tb-tag {
  display: inline-flex;
  height: 26px;
  flex: none;
  align-items: center;
  gap: 2px;
  padding: 0 2px 0 9px;
  border-radius: var(--chip-radius, var(--r-ctl));
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--accent) 45%, var(--line-strong));
  background: var(--accent-soft);
  font-size: var(--fs-small);
  white-space: nowrap;
}
.tb-tag__k {
  color: var(--ink-3);
}
.tb-tag__v {
  color: var(--ink-1);
}
.tb-tag__dot {
  margin: 0 4px 0 2px;
}
.tb-tag__x {
  position: relative;
  display: inline-grid;
  width: 22px;
  height: 22px;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 1px;
  background: transparent;
  color: var(--ink-3);
}
.tb-tag__x:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
@media (hover: hover) {
  .tb-tag__x:hover {
    background: var(--surface-hover);
    color: var(--ink-1);
  }
}
/* Touch (7n-3): a tag's remove button reaches 44 x 44 with an invisible area. */
@media (pointer: coarse) {
  .tb-tag__x::after {
    position: absolute;
    inset: -11px -6px -11px -14px;
    content: '';
  }
}
</style>
