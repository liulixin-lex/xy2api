<template>
  <div class="acct-tools" data-test="accounts-tool-row">
    <label class="acct-search">
      <span class="sr-only">{{ t('admin.accounts.table.searchPlaceholder') }}</span>
      <Icon name="search" size="sm" class="acct-search__i" />
      <input
        ref="searchRef"
        class="acct-search__in"
        type="search"
        autocomplete="off"
        :value="search"
        :placeholder="t('admin.accounts.table.searchPlaceholder')"
        data-test="accounts-search"
        @input="emit('update:search', ($event.target as HTMLInputElement).value)"
        @keydown.esc="onSearchEscape"
      />
    </label>
    <UiSegmented
      class="acct-plat seg--tone seg--pf"
      size="sm"
      :model-value="filters.platform ?? ''"
      :options="platformOptions"
      :aria-label="t('admin.accountsDesk.tools.platforms')"
      data-test="platform-seg"
      @update:model-value="setFilter('platform', String($event))"
    />
    <Select
      size="sm"
      grow
      class="acct-group"
      :model-value="filters.group ?? ''"
      :options="groupOptions"
      :aria-label="t('admin.accounts.table.filterLabels.group')"
      data-filter="group"
      @update:model-value="setFilter('group', String($event ?? ''))"
    >
      <template #selected="{ option }">{{ option && option.value !== '' ? option.label : t('admin.accountsDesk.tools.allGroups') }}</template>
    </Select>
    <button
      ref="moreRef"
      type="button"
      class="acct-tool-btn"
      :class="{ 'is-on': moreCount > 0 }"
      :aria-expanded="moreOpen ? 'true' : 'false'"
      aria-haspopup="dialog"
      data-test="more-filters"
      @click="moreOpen = !moreOpen"
    >
      <Icon name="filter" size="sm" />
      <span>{{ t('admin.accounts.table.moreFilters') }}</span>
      <span v-if="moreCount" class="acct-tool-btn__n num" data-test="more-filters-count">{{ moreCount }}</span>
    </button>
    <span class="acct-tools__sp"></span>
    <TableSortHint v-if="sortHint" :label="sortHint.label" :order="sortHint.order" />
    <span class="acct-tools__range num" :class="{ 'is-empty': range.total <= 0 }" :aria-hidden="range.total <= 0 ? 'true' : undefined" data-test="accounts-range">{{ rangeText }}</span>
    <slot name="tools" />

    <UiPopover
      :open="moreOpen"
      :anchor="moreRef"
      placement="bottom-start"
      :aria-label="t('admin.accounts.table.moreFilters')"
      padded
      :min-width="300"
      panel-class="acct-filter-pop"
      @update:open="moreOpen = $event"
    >
      <div class="acct-filter" data-test="more-filters-menu">
        <div v-for="key in panelKeys" :key="key" class="acct-filter__row">
          <span class="acct-filter__k">{{ label(key) }}</span>
          <Select
            size="sm"
            class="acct-filter__sel"
            :model-value="filters[FIELD[key]] ?? ''"
            :options="selectOptions(key)"
            :aria-label="label(key)"
            :data-filter="key"
            @update:model-value="setFilter(key, String($event ?? ''))"
          />
        </div>
        <button v-if="activeCount" type="button" class="acct-filter__clear" @click="clearAll">{{ t('admin.accounts.table.clearFilters') }}</button>
      </div>
    </UiPopover>
  </div>
</template>

<script setup lang="ts">
/**
 * The accounts tool row (prototype accounts §工具行), the paper's second block from 768px: the name search, the
 * platform as segments, the group, "Filters" for the rest (a popover: every filter but the status, which the strip
 * above owns), then the sort while its column is hidden, the page's range ("1–20 / 128") and the page's tools (slot).
 * The chosen filters show as chips in the floating bar, not here.
 *
 * The segments hold "All" and the platforms the site's groups use (the catalog has more than a row fits); the current
 * platform is added when it is another, and every platform stays in the popover's platform list.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import Select from '@/components/common/Select.vue'
import TableSortHint from '@/components/common/TableSortHint.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { CONCRETE_PLATFORM_OPTIONS } from '@/constants/platforms'
import { useAuthStore } from '@/stores/auth'
import { useGroupCategoriesStore } from '@/stores/groupCategories'
import type { AdminGroup } from '@/types'
import { useAccountFilterOptions, FIELD, type ToolbarFilterKey } from './accountFilterOptions'
import type { ToolbarFilters } from './accountFilterOptions'

const props = defineProps<{
  filters: ToolbarFilters
  search: string
  groups: AdminGroup[]
  /** The page's first and last row and the list's total */
  range: { from: number; to: number; total: number }
  sortHint?: { label: string; order: 'asc' | 'desc' } | null
}>()
const emit = defineEmits<{
  'update:search': [value: string]
  change: [filters: ToolbarFilters]
}>()

const { t } = useI18n()
const { label, selectOptions, panelKeys: allPanelKeys } = useAccountFilterOptions(() => props.groups, () => props.filters)

/** The popover's filters: the platform's full list and the ones the row does not show; the status is the strip's. */
const panelKeys = computed(() => allPanelKeys.value.filter((key) => key !== 'status' && key !== 'group'))
const MORE_KEYS: ToolbarFilterKey[] = ['quality', 'type', 'privacy', 'iq', 'category']
const moreCount = computed(() => MORE_KEYS.filter((key) => !!props.filters[FIELD[key]]).length)
const activeCount = computed(() => (Object.keys(FIELD) as ToolbarFilterKey[]).filter((key) => key !== 'status' && !!props.filters[FIELD[key]]).length)

/** At most this many platforms as segments besides "All". */
const MAX_SEGMENT_PLATFORMS = 6
const platformOptions = computed(() => {
  const used = new Set(props.groups.map((group) => group.platform))
  if (props.filters.platform) used.add(props.filters.platform)
  const shown = CONCRETE_PLATFORM_OPTIONS.filter((option) => used.has(option.value))
    .slice(0, MAX_SEGMENT_PLATFORMS)
  if (props.filters.platform && !shown.some((option) => option.value === props.filters.platform)) {
    const current = CONCRETE_PLATFORM_OPTIONS.find((option) => option.value === props.filters.platform)
    if (current) shown.push(current)
  }
  return [{ value: '', label: t('admin.accountsDesk.tools.allPlatforms') }, ...shown.map((option) => ({ value: String(option.value), label: option.label }))]
})
const groupOptions = computed(() => [{ value: '', label: t('admin.accountsDesk.tools.allGroups') }, ...selectOptions('group').slice(1)])

const rangeText = computed(() => {
  const { from, to, total } = props.range
  return total > 0
    ? t('admin.accountsDesk.tools.range', { from: from.toLocaleString('en-US'), to: to.toLocaleString('en-US'), total: total.toLocaleString('en-US') })
    : '0 / 0'
})

const setFilter = (key: ToolbarFilterKey, value: string) => emit('change', { ...props.filters, [FIELD[key]]: value })
const clearAll = () => {
  const next: ToolbarFilters = { ...props.filters }
  for (const key of Object.keys(FIELD) as ToolbarFilterKey[]) if (key !== 'status') next[FIELD[key]] = ''
  emit('change', next)
}

const moreRef = ref<HTMLElement | null>(null)
const moreOpen = ref(false)
const searchRef = ref<HTMLInputElement | null>(null)
/** Esc in the search box clears it first. */
const onSearchEscape = (event: KeyboardEvent) => {
  if (!props.search) return
  event.preventDefault()
  event.stopPropagation()
  emit('update:search', '')
}
// The group categories feed the "Group category" filter of the popover (as the phone toolbar does on a phone).
const authStore = useAuthStore()
const categories = useGroupCategoriesStore()
onMounted(() => {
  if (!authStore.isSimpleMode) void categories.reload()
})

defineExpose({ focusSearch: () => searchRef.value?.focus() })
</script>

<style scoped>
.acct-tools {
  --cell-pad-x: 20px;
  display: flex;
  min-height: 48px;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
  padding: 8px var(--cell-pad-x);
  border-bottom: 1px solid var(--line);
}
.acct-search {
  position: relative;
  display: inline-flex;
  width: 240px;
  height: 32px;
  flex: none;
  align-items: center;
  border-radius: var(--r-ctl);
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  transition: box-shadow var(--motion-fast) var(--ease-out);
}
.acct-search:focus-within {
  box-shadow: inset 0 0 0 1px var(--accent), 0 0 0 3px var(--accent-soft);
}
.acct-search__i {
  position: absolute;
  left: 10px;
  width: 15px;
  height: 15px;
  color: var(--ink-3);
  pointer-events: none;
}
.acct-search__in {
  width: 100%;
  height: 100%;
  padding: 0 10px 0 32px;
  border: 0;
  background: transparent;
  color: var(--ink-1);
  font-size: var(--fs-small);
  outline: none;
}
.acct-search__in::placeholder {
  color: var(--ink-3);
}
.acct-plat {
  flex: none;
}
.acct-group {
  /* As wide as the chosen group's name, from 132px up to what the row has to spare (measured: about 108px at 1440,
     34px at 1366, where the row is one line); past that the name wraps in the trigger, the row keeps its lines. */
  --select-min: 132px;
  --select-max: 220px;
  flex: none;
}
@media (min-width: 1366px) and (max-width: 1439px) {
  .acct-group {
    --select-max: 160px;
  }
}
.acct-tool-btn {
  position: relative;
  display: inline-flex;
  height: 32px;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--line-strong);
  color: var(--ink-2);
  font-size: var(--fs-small);
  cursor: pointer;
  transition: background-color var(--motion-fast) var(--ease-out);
}
.acct-tool-btn::after {
  content: '';
  position: absolute;
  inset: -6px 0;
}
.acct-tool-btn:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.acct-tool-btn:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.acct-tool-btn.is-on {
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--accent) 45%, var(--line-strong));
  background: var(--accent-soft);
  color: var(--ink-1);
}
.acct-tool-btn__n {
  min-width: 16px;
  padding: 0 4px;
  border-radius: var(--r-round);
  background: var(--accent);
  color: var(--on-accent);
  font-size: var(--fs-micro);
  line-height: 16px;
  text-align: center;
}
.acct-tools__sp {
  flex: 1;
}
.acct-tools__range {
  color: var(--ink-2);
  font-size: var(--fs-small);
  white-space: nowrap;
}
/* Round 11 D1, as the list desk's tool row (D2): over an empty list the count stays unseen (the table's one line says
   so) and keeps its room, so the row does not reflow when the first page lands; from 1024px the pager writes the range
   in full ("第 1–100 条，共 111 条"), so the row does not repeat it as "1–100 / 111" above the table. A narrower screen,
   whose pager says only "第 1/2 页", keeps it. */
.acct-tools__range.is-empty {
  visibility: hidden;
}
@media (min-width: 1024px) {
  .accounts-layout:has(.pager-bar) .acct-tools__range {
    display: none;
  }
}

/* The filter popover: one row per filter, its name and its list. */
.acct-filter {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.acct-filter__row {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr);
  align-items: center;
  column-gap: 12px;
}
.acct-filter__k {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.acct-filter__sel {
  width: 100%;
}
.acct-filter__clear {
  align-self: flex-start;
  margin-top: 4px;
  padding: 4px 0;
  border: 0;
  background: none;
  color: var(--accent-ink);
  font-size: var(--fs-small);
  cursor: pointer;
}
.acct-filter__clear:hover {
  text-decoration: underline;
}
.acct-filter__clear:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
@media (max-width: 1365px) {
  .acct-search {
    width: 200px;
  }
}
</style>
