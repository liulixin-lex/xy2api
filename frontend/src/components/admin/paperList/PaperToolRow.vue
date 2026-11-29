<template>
  <div class="pl-tools" data-test="list-tool-row">
    <slot name="search">
    <label class="pl-search">
      <span class="sr-only">{{ label || placeholder }}</span>
      <Icon name="search" size="sm" class="pl-search__i" />
      <input
        ref="searchRef"
        class="pl-search__in"
        type="search"
        autocomplete="off"
        :value="search"
        :placeholder="placeholder"
        data-test="list-search"
        @input="emit('update:search', ($event.target as HTMLInputElement).value)"
        @keydown.esc="onSearchEscape"
      />
    </label>
    </slot>
    <slot />
    <button
      v-if="$slots.more"
      ref="moreRef"
      type="button"
      class="pl-tool-btn"
      :class="{ 'is-on': moreCount > 0 }"
      :aria-expanded="moreOpen ? 'true' : 'false'"
      aria-haspopup="dialog"
      data-test="more-filters"
      @click="moreOpen = !moreOpen"
    >
      <Icon name="filter" size="sm" />
      <span>{{ t('admin.paperList.moreFilters') }}</span>
      <span v-if="moreCount" class="pl-tool-btn__n num" data-test="more-filters-count">{{ moreCount }}</span>
    </button>
    <span class="pl-tools__sp"></span>
    <TableSortHint v-if="sortHint" :label="sortHint.label" :order="sortHint.order" />
    <span class="pl-tools__range num" data-test="list-range">{{ rangeText }}</span>
    <slot name="tools" />

    <UiPopover
      v-if="$slots.more"
      :open="moreOpen"
      :anchor="moreRef"
      placement="bottom-start"
      :aria-label="t('admin.paperList.moreFilters')"
      padded
      :min-width="320"
      @update:open="moreOpen = $event"
    >
      <div class="pl-filter" data-test="more-filters-panel">
        <slot name="more" />
        <button v-if="moreCount" type="button" class="pl-filter__clear" data-test="clear-filters" @click="emit('clear')">{{ t('admin.paperList.clearFilters') }}</button>
      </div>
    </UiPopover>
  </div>
</template>

<script setup lang="ts">
/**
 * A list page's tool row (batch 3 page guide §1, after the accounts page's AccountsToolRow; 3C's pages): the paper's first block
 * from 768px. The search ("/" focuses it, Esc clears it), the page's quick filters (default slot; a page with its own search field fills the `search` slot), "Filters" for the
 * rest (a popover: the `more` slot, one row per filter, with "Clear filters" while any is set), then the sort while its
 * column is hidden, the page's range ("1–20 / 128") and the page's tools (`tools` slot). The chosen filters show as
 * chips in the floating bar, not here.
 */
import { computed, ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import TableSortHint from '@/components/common/TableSortHint.vue'
import UiPopover from '@/components/ui/UiPopover.vue'

const props = withDefaults(
  defineProps<{
    search: string
    placeholder: string
    /** The field's name when it says more than the hint */
    label?: string
    /** The page's first and last row and the list's total */
    range: { from: number; to: number; total: number }
    sortHint?: { label: string; order: 'asc' | 'desc' } | null
    /** How many of the popover's filters are set */
    moreCount?: number
  }>(),
  { label: undefined, sortHint: null, moreCount: 0 }
)
const emit = defineEmits<{
  'update:search': [value: string]
  clear: []
}>()
const { t } = useI18n()

const rangeText = computed(() => {
  const { from, to, total } = props.range
  const n = (value: number) => value.toLocaleString('en-US')
  return total > 0 ? t('admin.paperList.range', { from: n(from), to: n(to), total: n(total) }) : '0 / 0'
})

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
/** "/" anywhere outside a field focuses the search. */
useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return
  if (!searchRef.value?.offsetParent) return
  event.preventDefault()
  searchRef.value.focus()
})

defineExpose({ focusSearch: () => searchRef.value?.focus(), closeMore: () => (moreOpen.value = false) })
</script>

<style scoped>
.pl-tools {
  --cell-pad-x: 20px;
  display: flex;
  min-height: 52px;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
  padding: 10px var(--cell-pad-x);
  border-bottom: 1px solid var(--line);
}
.pl-search {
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
.pl-search:focus-within {
  box-shadow: inset 0 0 0 1px var(--accent), 0 0 0 3px var(--accent-soft);
}
.pl-search__i {
  position: absolute;
  left: 10px;
  width: 15px;
  height: 15px;
  color: var(--ink-3);
  pointer-events: none;
}
.pl-search__in {
  width: 100%;
  height: 100%;
  padding: 0 10px 0 32px;
  border: 0;
  background: transparent;
  color: var(--ink-1);
  font-size: var(--fs-small);
  outline: none;
}
.pl-search__in::placeholder {
  color: var(--ink-3);
}
.pl-tool-btn {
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
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--motion-fast) var(--ease-out);
}
.pl-tool-btn::after {
  content: '';
  position: absolute;
  inset: -6px 0;
}
.pl-tool-btn:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.pl-tool-btn:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.pl-tool-btn.is-on {
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--accent) 45%, var(--line-strong));
  background: var(--accent-soft);
  color: var(--ink-1);
}
.pl-tool-btn__n {
  min-width: 16px;
  padding: 0 4px;
  border-radius: var(--r-round);
  background: var(--accent);
  color: var(--on-accent);
  font-size: var(--fs-micro);
  line-height: 16px;
  text-align: center;
}
.pl-tools__sp {
  flex: 1;
}
.pl-tools__range {
  color: var(--ink-2);
  font-size: var(--fs-small);
  white-space: nowrap;
}
/* The filter popover: one row per filter, its name and its control (the page's rows use .pl-filter__row). */
.pl-filter {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pl-filter :slotted(.pl-filter__row) {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: center;
  column-gap: 12px;
}
.pl-filter :slotted(.pl-filter__k) {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.pl-filter :slotted(.pl-filter__in) {
  width: 100%;
  min-height: 32px;
  font-size: var(--fs-small);
}
.pl-filter__clear {
  align-self: flex-start;
  margin-top: 4px;
  padding: 4px 0;
  border: 0;
  background: none;
  color: var(--accent-ink);
  font-size: var(--fs-small);
  cursor: pointer;
}
.pl-filter__clear:hover {
  text-decoration: underline;
}
.pl-filter__clear:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
</style>
