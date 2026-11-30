<template>
  <div class="ld-tools" data-test="list-tool-row">
    <slot name="search">
      <label class="ld-search" :style="{ '--ld-search-w': `${searchWidth}px` }">
        <span class="sr-only">{{ label || placeholder }}</span>
        <Icon name="search" size="sm" class="ld-search__i" />
        <input
          ref="searchRef"
          class="ld-search__in"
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
      class="ld-tool-btn"
      :class="{ 'is-on': moreCount > 0 }"
      :aria-expanded="moreOpen ? 'true' : 'false'"
      aria-haspopup="dialog"
      data-test="more-filters"
      @click="moreOpen = !moreOpen"
    >
      <Icon name="filter" size="sm" />
      <span>{{ t('admin.listDesk.moreFilters') }}</span>
      <span v-if="moreCount" class="ld-tool-btn__n num" data-test="more-filters-count">{{ moreCount }}</span>
    </button>
    <span class="ld-tools__sp"></span>
    <TableSortHint v-if="sortHint" :label="sortHint.label" :order="sortHint.order" />
    <span class="ld-tools__range num" :class="{ 'is-empty': rangeEmpty }" :aria-hidden="rangeEmpty ? 'true' : undefined" data-test="list-range">{{ rangeText }}</span>
    <slot name="tools" />

    <UiPopover
      v-if="$slots.more"
      :open="moreOpen"
      :anchor="moreRef"
      placement="bottom-start"
      :aria-label="t('admin.listDesk.moreFilters')"
      padded
      :min-width="320"
      @update:open="moreOpen = $event"
    >
      <div class="ld-filter" data-test="more-filters-panel">
        <slot name="more" />
        <button v-if="moreCount" type="button" class="ld-filter__clear" data-test="clear-filters" @click="emit('clear')">{{ t('admin.listDesk.clearFilters') }}</button>
      </div>
    </UiPopover>
  </div>
</template>

<script setup lang="ts">
/**
 * A list page's tool row (batch 3 page guide §1, after the accounts page's AccountsToolRow): the paper's first block
 * from 768px. The search ("/" focuses it, Esc clears it; a page with a search field of its own puts it in the `search`
 * slot), the page's quick filters (default slot), "Filters" for the
 * rest (a popover: the `more` slot, one row per filter, with "Clear filters" while any is set), then the sort while its
 * column is hidden, the page's range ("1–20 / 128", or "1–20" for a list counting by cursor) and the page's tools
 * (`tools` slot). The chosen filters show as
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
    /** The page's first and last row and the list's total (null for a list that counts by cursor: "1–20" alone) */
    range: { from: number; to: number; total: number | null }
    sortHint?: { label: string; order: 'asc' | 'desc' } | null
    /** How many of the popover's filters are set */
    moreCount?: number
  }>(),
  { label: undefined, sortHint: null, moreCount: 0 }
)

/*
 * Round 10: the search box is as wide as its placeholder needs, between 240 and 360px: the 13px text (a CJK character
 * 1em, any other about .55em), the icon's 32px, 10px of padding and a little air. A page no longer widens it by hand.
 */
const searchWidth = computed(() => {
  let em = 0
  for (const ch of props.placeholder ?? '') em += /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/.test(ch) ? 1 : 0.55
  return Math.min(360, Math.max(240, Math.ceil(em * 13 + 32 + 10 + 8)))
})
const emit = defineEmits<{
  'update:search': [value: string]
  clear: []
}>()
const { t } = useI18n()

const rangeText = computed(() => {
  const { from, to, total } = props.range
  const n = (value: number) => value.toLocaleString('en-US')
  if (total === null) return to > 0 ? `${n(from)}–${n(to)}` : '0'
  return total > 0 ? t('admin.listDesk.range', { from: n(from), to: n(to), total: n(total) }) : '0 / 0'
})
/** Over an empty list the count stays unseen (round 11 D2: the table's one line says so); it keeps its room, so the row
    does not reflow when the first page lands. */
const rangeEmpty = computed(() => (props.range.total === null ? props.range.to <= 0 : props.range.total <= 0))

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
.ld-tools {
  --cell-pad-x: 20px;
  display: flex;
  min-height: 52px;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
  padding: 10px var(--cell-pad-x);
  border-bottom: 1px solid var(--line);
}
.ld-search {
  position: relative;
  display: inline-flex;
  width: var(--ld-search-w, 240px);
  height: 32px;
  flex: none;
  align-items: center;
  border-radius: var(--r-ctl);
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1px var(--line-strong);
}
.ld-search:focus-within {
  box-shadow: inset 0 0 0 1px var(--accent), 0 0 0 3px var(--accent-soft);
}
.ld-search__i {
  position: absolute;
  left: 10px;
  width: 15px;
  height: 15px;
  color: var(--ink-3);
  pointer-events: none;
}
.ld-search__in {
  width: 100%;
  height: 100%;
  padding: 0 10px 0 32px;
  border: 0;
  background: transparent;
  color: var(--ink-1);
  font-size: var(--fs-small);
  outline: none;
}
.ld-search__in::placeholder {
  color: var(--ink-3);
}
.ld-tool-btn {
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
}
.ld-tool-btn::after {
  content: '';
  position: absolute;
  inset: -6px 0;
}
.ld-tool-btn:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.ld-tool-btn:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.ld-tool-btn.is-on {
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--accent) 45%, var(--line-strong));
  background: var(--accent-soft);
  color: var(--ink-1);
}
.ld-tool-btn__n {
  min-width: 16px;
  padding: 0 4px;
  border-radius: var(--r-round);
  background: var(--accent);
  color: var(--on-accent);
  font-size: var(--fs-micro);
  line-height: 16px;
  text-align: center;
}
.ld-tools__sp {
  flex: 1;
}
.ld-tools__range {
  color: var(--ink-2);
  font-size: var(--fs-small);
  white-space: nowrap;
}
.ld-tools__range.is-empty {
  visibility: hidden;
}
/* The filter popover: one row per filter, its name and its control (the page's rows use .ld-filter__row). */
.ld-filter {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ld-filter :slotted(.ld-filter__row) {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: center;
  column-gap: 12px;
}
.ld-filter :slotted(.ld-filter__k) {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.ld-filter :slotted(.ld-filter__in) {
  width: 100%;
  min-height: 32px;
  font-size: var(--fs-small);
}
.ld-filter__clear {
  align-self: flex-start;
  margin-top: 4px;
  padding: 4px 0;
  border: 0;
  background: none;
  color: var(--accent-ink);
  font-size: var(--fs-small);
  cursor: pointer;
}
.ld-filter__clear:hover {
  text-decoration: underline;
}
.ld-filter__clear:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
</style>
