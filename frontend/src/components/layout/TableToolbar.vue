<template>
  <!-- filterSheet below 768px (`sheetBelow` 'tablet') or 1024px ('desktop'): the phone toolbar (mobile list plan,
       item 15). Without #search and #create it has no first row: "Filters" leads the info row's actions. -->
  <div v-if="phoneSheet" ref="phoneRef" class="table-toolbar table-toolbar--compact table-toolbar--phone" data-test="table-toolbar-phone">
    <div v-if="$slots.search || $slots.create" class="table-toolbar__row" data-test="toolbar-first-row">
      <div v-if="$slots.search" class="table-toolbar__search"><slot name="search" /></div>
      <button v-if="$slots.sheet" v-bind="sheetButton" @click="sheetOpen = true">
        <Icon name="filter" size="sm" />
        <span aria-hidden="true">{{ t('common.table.filters') }}</span>
        <span v-if="filterCount" class="table-toolbar__count" aria-hidden="true" data-test="toolbar-filter-count">{{ filterCount }}</span>
      </button>
      <slot name="create" />
    </div>
    <div v-if="filled($slots.tags)" class="table-toolbar__tags" data-test="toolbar-tags"><slot name="tags" /></div>
    <div class="table-toolbar__info-row">
      <div class="table-toolbar__info">
        <slot name="info" />
        <span v-if="filled($slots.info) && $slots.status" class="table-toolbar__sep" aria-hidden="true">·</span>
        <slot name="status" />
      </div>
      <div class="table-toolbar__actions">
        <button v-if="!($slots.search || $slots.create) && $slots.sheet" v-bind="sheetButton" @click="sheetOpen = true">
          <Icon name="filter" size="sm" />
          <span aria-hidden="true">{{ t('common.table.filters') }}</span>
          <span v-if="filterCount" class="table-toolbar__count" aria-hidden="true" data-test="toolbar-filter-count">{{ filterCount }}</span>
        </button>
        <slot name="actions" />
      </div>
    </div>
    <BottomSheet :show="sheetOpen" :title="t('common.table.filters')" test-id="filter-sheet" @close="sheetOpen = false">
      <slot name="sheet" />
      <template #footer>
        <button v-if="filterCount" type="button" class="btn btn-secondary" data-test="filter-sheet-clear" @click="emit('clear-filters')">
          {{ t('common.table.clearFilters') }}
        </button>
        <button type="button" class="btn btn-primary" data-test="filter-sheet-done" @click="sheetOpen = false">{{ t('common.table.done') }}</button>
      </template>
    </BottomSheet>
  </div>
  <div v-else ref="rowRef" class="table-toolbar" :class="{ 'table-toolbar--compact': compact, 'table-toolbar--sheet': filterSheet }">
    <div class="table-toolbar__main">
      <div v-if="$slots.search" class="table-toolbar__search"><slot name="search" /></div>
      <div
        v-if="filled($slots.filters)"
        ref="filtersRef"
        class="table-toolbar__filters"
        :class="{ 'is-fade-start': fade.start, 'is-fade-end': fade.end }"
        data-test="toolbar-filters"
        @scroll.passive="updateFade"
      ><slot name="filters" /></div>
    </div>
    <div class="table-toolbar__actions">
      <div v-if="$slots.status" class="table-toolbar__status"><slot name="status" /></div>
      <slot name="actions" />
      <slot name="create" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { Comment, Fragment, Text, computed, nextTick, onBeforeUnmount, reactive, ref, watch, type Slot, type VNode } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import BottomSheet from '@/components/common/BottomSheet.vue'
import { useTableViewport } from '@/composables/useTableViewport'
import { focusOrigin } from '@/utils/overlayStack'

/**
 * The toolbar of a table page, in TablePageLayout's #filters slot (spec 8.6, prototype):
 * - from 1024px one row: the search and the filters on the left, then the live indicator (#status) and the actions on
 *   the right. When the actions do not fit beside the search and all the filters, the whole action area moves to a
 *   row of its own, on the right, its buttons wrapping inside it: it never covers the search or leaves the screen, and
 *   the filters stay beside the search as long as they fit there, wrapping only as a group (7o-2, 7r-5);
 * - below 1024px the search has a row of its own, the filters keep to one row that scrolls sideways out to the
 *   screen's edges (select menus open in the body, so the scroll does not clip them), and the last row holds the live
 *   indicator on the left and the actions on the right, the primary one included. No row is wider than the page (7n-1).
 *
 * A secondary action puts its text in `<span class="table-toolbar__label">`: below 1024px the text goes and the button
 * is a 40px square with its icon alone, so the button needs an aria-label and a tip (7o-3). A button that is an icon
 * at every width (refresh) carries `table-toolbar__icon` and is the same square there. This is the only place the
 * square's size is set, for every page. The primary action ("create", "add") uses neither class and keeps its text.
 *
 * `compact` (spec 12.9), for the dense pages (accounts, groups, users): from 1024px the controls are 32px high in
 * 13px type and 8px apart, the search box 220px, giving way down to 128px before the actions take a row of their own
 * (12.12-10), and a filter with `table-toolbar__filter` 112px. Their looks are set here once for those pages:
 * - `table-toolbar__search-box` holding `table-toolbar__search-icon` and `table-toolbar__input` (a field without the
 *   icon adds `table-toolbar__input--plain`);
 * - `table-toolbar__btn`, outlined with `--secondary`, the brand gradient with `--primary` (12.1-5, the one filled
 *   button of the row);
 * - `table-toolbar__icon-btn`, a 32px outlined square for a tool (refresh, column settings), named by its tip;
 * - `table-toolbar__divider`, the 1px rule between the view tools and the page's actions.
 * A secondary action whose text sits in `table-toolbar__label table-toolbar__label--wide` shows it only while the
 * toolbar is at least 1184px wide, the widest compact row with every text (the groups page with its four filters);
 * narrower it is its icon in a 32px square and a filter narrows to 104px (12.9-4). The accounts toolbar keeps its own
 * widths (its own search box rule; its selects are not `table-toolbar__filter`). Below 1024px the narrow layout above
 * applies, the controls 40px high.
 *
 * `filterSheet` (mobile list plan, the accounts, groups, users and usage pages): from 768px the row layout above (the
 * compact sizes from 768, wrapping where it does not fit) instead of the narrow one. Below 768px the phone toolbar:
 * the search, "Filters n" and #create on the first row; #tags (the chosen filters as removable tags) on the next; an
 * info row with #info ("N items"), #status and #actions (refresh, columns, the page's own "⋯"). "Filters" opens a
 * bottom sheet holding #sheet, the page's fields, which apply at once; its footer clears them (`clear-filters`) and
 * closes it. #create also sits at the end of the actions from 768px.
 * - `sheetBelow="desktop"` keeps the phone toolbar up to 1024px (a page whose filters are a long form, as usage
 *   records), so 768-1023px has no row layout; the row layout then starts at 1024px. Default 'tablet' (768px).
 * - Without #search and #create the phone toolbar has no first row: "Filters n" leads the info row's actions, 40px
 *   high like them, with the same count and name.
 * - Crossing the width where the toolbar changes form keeps the focus: from the sheet (which closes) to the inline
 *   field with the same `data-filter="<key>"` as the focused one (the page marks a field and its inline twin alike),
 *   else the first inline filter, else the search; from the row to "Filters". Focus in a list opened from a field
 *   (a Select's, teleported out of the sheet) counts as on that field (overlayStack's focusOrigin).
 */
const props = defineProps<{
  compact?: boolean
  filterSheet?: boolean
  /** The number of chosen filters, on the phone's "Filters" button. */
  filterCount?: number
  /** With `filterSheet`: below which width the phone toolbar is used, 768px ('tablet', default) or 1024px ('desktop'). */
  sheetBelow?: 'tablet' | 'desktop'
}>()
const emit = defineEmits<{ 'clear-filters': [] }>()
const { t } = useI18n()
const { phone, desktop } = useTableViewport()
const phoneSheet = computed(() => !!props.filterSheet && (props.sheetBelow === 'desktop' ? !desktop.value : phone.value))
const sheetOpen = ref(false)
/** The phone's "Filters" button, on the first row beside the search and #create, or leading the info row's actions. */
const sheetButton = computed(() => ({
  type: 'button' as const,
  class: 'table-toolbar__btn table-toolbar__btn--secondary table-toolbar__sheet-btn',
  'aria-haspopup': 'dialog' as const,
  'aria-expanded': sheetOpen.value ? ('true' as const) : ('false' as const),
  'aria-label': props.filterCount ? t('common.table.filtersActive', { n: props.filterCount }) : t('common.table.filters'),
  'data-test': 'toolbar-filter-button'
}))
const phoneRef = ref<HTMLElement | null>(null)
const rowRef = ref<HTMLElement | null>(null)

/**
 * The filter row below 1024px scrolls sideways (mobile list plan, item 15): an edge with more filters past it fades
 * out, so the row reads as one that goes on. Measured on scroll and whenever the row or its filters change size.
 */
const filtersRef = ref<HTMLElement | null>(null)
const fade = reactive({ start: false, end: false })
const updateFade = () => {
  const row = filtersRef.value
  fade.start = !!row && row.scrollLeft > 1
  fade.end = !!row && row.scrollLeft + row.clientWidth < row.scrollWidth - 1
}
let fadeObserver: ResizeObserver | null = null
let fadeMutations: MutationObserver | null = null
/** Watches the row and each filter in it now: a filter added or removed later is watched (or let go) too. */
const observeFilters = () => {
  const row = filtersRef.value
  fadeObserver?.disconnect()
  if (row && fadeObserver) {
    fadeObserver.observe(row)
    Array.from(row.children).forEach((child) => fadeObserver!.observe(child))
  }
  updateFade()
}
watch(filtersRef, (row) => {
  fadeObserver?.disconnect()
  fadeMutations?.disconnect()
  fadeObserver = null
  fadeMutations = null
  updateFade()
  if (!row) return
  if (typeof ResizeObserver !== 'undefined') fadeObserver = new ResizeObserver(updateFade)
  if (typeof MutationObserver !== 'undefined') {
    fadeMutations = new MutationObserver(observeFilters)
    fadeMutations.observe(row, { childList: true, subtree: true })
  }
  observeFilters()
}, { flush: 'post' })
onBeforeUnmount(() => {
  fadeObserver?.disconnect()
  fadeMutations?.disconnect()
})
const FOCUSABLE = 'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
const firstFocusable = (el: Element | null | undefined) => (el ? ((el.matches(FOCUSABLE) ? el : el.querySelector(FOCUSABLE)) as HTMLElement | null) : null)
/** The row's field for a sheet field: the same `data-filter`, else the first inline filter, else the search. */
function inlineTwin(key: string | undefined) {
  const row = rowRef.value
  if (!row) return null
  const same = key ? row.querySelector(`[data-filter=${JSON.stringify(key)}]`) : null
  return firstFocusable(same) ?? firstFocusable(row.querySelector('.table-toolbar__filters')) ?? firstFocusable(row.querySelector('.table-toolbar__search'))
}
// The sheet belongs to the phone toolbar: leaving it (crossing 768px, or 1024px with 'desktop') closes it. The switch
// removes the focused field, so focus moves to its counterpart instead of falling to the page (Astra review, 5).
watch(phoneSheet, async (on) => {
  // What goes: the row, or the sheet (its fields, header and footer: the dialog around them) and the phone toolbar.
  // The sheet comes first, so a Select open in it answers before "Filters" (expanded too while the sheet is open).
  const sheet = document.querySelector('[data-test="filter-sheet"]')?.closest('[role="dialog"]')
  const origin = focusOrigin(on ? [rowRef.value] : [sheet, phoneRef.value])
  const key = origin?.closest<HTMLElement>('[data-filter]')?.dataset.filter
  if (!on) sheetOpen.value = false
  if (!origin) return
  await nextTick()
  const target = on ? phoneRef.value?.querySelector<HTMLElement>('[data-test="toolbar-filter-button"]') : inlineTwin(key)
  target?.focus()
}, { flush: 'pre' })
defineExpose({ openSheet: () => { sheetOpen.value = true }, closeSheet: () => { sheetOpen.value = false } })

/**
 * Whether a slot renders anything: a filters slot whose filters are all switched off (the users page) renders only
 * comments, and then takes no row and no gap (7s-3).
 */
const rendersSomething = (nodes: VNode[]): boolean => nodes.some((node) => {
  if (node.type === Comment) return false
  if (node.type === Text) return !!String(node.children).trim()
  if (node.type === Fragment) return Array.isArray(node.children) && rendersSomething(node.children as VNode[])
  return true
})
const filled = (slot: Slot | undefined) => !!slot && rendersSomething(slot())
</script>

<style scoped>
@reference "../../style.css";

.table-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 12px;
  min-width: 0;
}
/* Its basis is its content, the search and every filter in a row: the actions share that row when they fit beside it,
   else they take the next one, and the main part grows into the room left. A smaller basis kept the actions on the
   first row and squeezed the filters under the search, one above the other (7r-5). */
.table-toolbar__main {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.table-toolbar__search {
  flex: none;
  width: 16rem;
}
.table-toolbar__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.table-toolbar__filters > :deep(*) {
  flex: none;
}
.table-toolbar__actions {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}
/* ---- compact (12.9): placed before the narrow rules, which win over it below 1024px ---- */
.table-toolbar--compact {
  container-type: inline-size;
}
@media (min-width: 1024px) {
  .table-toolbar--compact,
  .table-toolbar--compact .table-toolbar__main,
  .table-toolbar--compact .table-toolbar__filters {
    gap: 8px;
  }
  /* The search box gives way first (12.12-10): the row's own width, which decides whether the actions share it, counts
     it at 128px (its width and basis); on the row it grows into the room left, up to 220px. */
  .table-toolbar--compact .table-toolbar__search {
    flex: 1 1 128px;
    width: 128px;
    max-width: 220px;
  }
}
.table-toolbar--compact :deep(.table-toolbar__search-box) {
  position: relative;
  display: block;
}
.table-toolbar--compact :deep(.table-toolbar__filter) {
  width: 112px;
}
.table-toolbar--compact :deep(.table-toolbar__search-icon) {
  position: absolute;
  top: 50%;
  left: 10px;
  width: 14px;
  height: 14px;
  margin-top: -7px;
  color: var(--color-text-muted);
  pointer-events: none;
}
.table-toolbar--compact :deep(.table-toolbar__input) {
  width: 100%;
  height: var(--control-height);
  padding: 0 10px 0 30px;
  border: 1px solid var(--color-line-control);
  border-radius: var(--r-ctl);
  background: var(--color-bg-control);
  color: var(--color-text-primary);
  font-size: var(--font-size-body);
}
.table-toolbar--compact :deep(.table-toolbar__input--plain) {
  padding-left: 10px;
}
.table-toolbar--compact :deep(.table-toolbar__input::placeholder) {
  color: var(--color-text-muted);
}
.table-toolbar--compact :deep(.table-toolbar__input:focus-visible) {
  outline: 2px solid var(--focus-ring);
  outline-offset: -1px;
  border-color: transparent;
}
.table-toolbar--compact :deep(.table-toolbar__btn) {
  display: inline-flex;
  height: var(--control-height);
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: var(--r-ctl);
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
  transition: background-color var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
}
.table-toolbar--compact :deep(.table-toolbar__btn--secondary) {
  border-color: var(--color-line-control);
  background: var(--color-bg-control);
  color: var(--color-text-primary);
}
/* The brand orange with a soft shadow of its own colour (12.1-5; round 10: one colour, the words in --on-brand at
   5.8:1, where white on the orange was 3.1:1). */
.table-toolbar--compact :deep(.table-toolbar__btn--primary) {
  background: var(--btn-primary-bg);
  box-shadow: 0 2px 8px -2px color-mix(in oklab, var(--btn-primary-bg) 45%, transparent);
  color: var(--btn-primary-ink);
}
.table-toolbar--compact :deep(.table-toolbar__icon-btn) {
  display: inline-grid;
  width: var(--control-height);
  height: var(--control-height);
  flex: none;
  place-items: center;
  padding: 0;
  border: 1px solid var(--color-line-control);
  border-radius: var(--r-ctl);
  background: var(--color-bg-control);
  color: var(--color-text-secondary);
}
@media (hover: hover) {
  .table-toolbar--compact :deep(.table-toolbar__btn--secondary:not(:disabled):hover) {
    background: var(--color-bg-control-hover);
  }
  .table-toolbar--compact :deep(.table-toolbar__btn--primary:not(:disabled):hover) {
    background: color-mix(in oklab, var(--btn-primary-bg) 88%, var(--ink-1));
    box-shadow: 0 4px 12px -2px color-mix(in oklab, var(--btn-primary-bg) 50%, transparent);
  }
  .table-toolbar--compact :deep(.table-toolbar__icon-btn:not(:disabled):hover) {
    background: var(--color-bg-control-hover);
    color: var(--color-text-primary);
  }
}
.table-toolbar--compact :deep(.table-toolbar__btn:disabled),
.table-toolbar--compact :deep(.table-toolbar__icon-btn:disabled) {
  cursor: not-allowed;
  opacity: 0.5;
}
.table-toolbar--compact :deep(.table-toolbar__btn:focus-visible),
.table-toolbar--compact :deep(.table-toolbar__icon-btn:focus-visible) {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.table-toolbar--compact :deep(.table-toolbar__divider) {
  width: 1px;
  height: 16px;
  flex: none;
  background: var(--color-line-strong);
}
/* From 1024px, under the widest row with every text (1184px, see above) the secondary actions keep their icons and
   the filters narrow (12.9-4); below 1024px the narrow layout makes them 40px squares. */
@media (min-width: 1024px) {
  @container (max-width: 1183px) {
    .table-toolbar--compact :deep(.table-toolbar__filter) {
      width: 104px;
    }
    .table-toolbar--compact :deep(.table-toolbar__label--wide) {
      display: none;
    }
    .table-toolbar--compact :deep(.table-toolbar__btn:has(> .table-toolbar__label--wide)) {
      width: var(--control-height);
      padding: 0;
    }
  }
}
@media (max-width: 1023px) {
  /* One column that never wraps: a wrapping column takes the width of its widest row (the filters), which then widens
     the whole page (7n-1). */
  .table-toolbar:where(:not(.table-toolbar--sheet)),
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__main {
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: stretch;
    gap: 8px;
  }
  /* Its basis and growth are for the wide row; in the column they would be about a height (an empty band under the
     filters, 7q-2): here it is as tall as its rows. */
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__main {
    flex: none;
  }
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__search {
    width: 100%;
  }
  /* The filter row scrolls out to the screen's edges (prototype): it reaches across the page padding of AppLayout's
     main, where every page puts its toolbar, full width below 1024px (16px, 24px from 768px). */
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__filters {
    flex-wrap: nowrap;
    gap: 8px;
    margin-inline: -16px;
    padding-inline: 16px;
    overflow-x: auto;
    scroll-padding-inline: 16px;
    scrollbar-width: none;
  }
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__filters::-webkit-scrollbar {
    display: none;
  }
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__status {
    margin-right: auto;
  }
  .table-toolbar:where(:not(.table-toolbar--sheet)) :deep(.table-toolbar__label) {
    display: none;
  }
  /* Round 10 (T7, smoothness): the label's button by its tag, and :has() only in the subject. A :has() followed by a
     combinator (the old `:has(> .table-toolbar__label) > * { margin: 0 }`) makes Chromium restyle the whole subtree of
     any ancestor on every DOM change below it: each batch of rows the accounts table windows in restyled its whole
     paper (2,000+ elements). The buttons space their icon and text with the flex gap, so their children carry no
     margin to reset. */
  .table-toolbar:where(:not(.table-toolbar--sheet)) :deep(button:has(> .table-toolbar__label)),
  .table-toolbar:where(:not(.table-toolbar--sheet)) :deep(.table-toolbar__icon) {
    width: 40px;
    height: 40px;
    flex: none;
    justify-content: center;
    padding: 0;
  }
}
@media (min-width: 768px) and (max-width: 1023px) {
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__filters {
    margin-inline: -24px;
    padding-inline: 24px;
    scroll-padding-inline: 24px;
  }
}
/* The sideways filter row fades out at an edge with more filters past it (24px, the screen's edge). */
@media (max-width: 1023px) {
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__filters.is-fade-start {
    -webkit-mask-image: linear-gradient(to right, transparent, #000 24px);
    mask-image: linear-gradient(to right, transparent, #000 24px);
  }
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__filters.is-fade-end {
    -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 24px), transparent);
    mask-image: linear-gradient(to right, #000 calc(100% - 24px), transparent);
  }
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__filters.is-fade-start.is-fade-end {
    -webkit-mask-image: linear-gradient(to right, transparent, #000 24px, #000 calc(100% - 24px), transparent);
    mask-image: linear-gradient(to right, transparent, #000 24px, #000 calc(100% - 24px), transparent);
  }
}
/* Compact below 1024px: the narrow layout's 40px controls; the divider goes (the row has no room for it). */
@media (max-width: 1023px) {
  .table-toolbar--compact:where(:not(.table-toolbar--sheet)) :deep(.table-toolbar__input) {
    height: 40px;
    font-size: 15px;
  }
  .table-toolbar--compact:where(:not(.table-toolbar--sheet)) :deep(.table-toolbar__btn) {
    height: 40px;
  }
  .table-toolbar--compact:where(:not(.table-toolbar--sheet)) :deep(.table-toolbar__icon-btn) {
    width: 40px;
    height: 40px;
  }
  .table-toolbar--compact:where(:not(.table-toolbar--sheet)) :deep(.table-toolbar__divider) {
    display: none;
  }
}
/* A mouse cannot swipe: it gets a thin scrollbar to reach the filters off screen; touch keeps it hidden (7j-6). */
@media (max-width: 1023px) and (pointer: fine) {
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__filters {
    scrollbar-color: var(--color-line-control) transparent;
    scrollbar-width: thin;
  }
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__filters::-webkit-scrollbar {
    display: block;
    height: 6px;
  }
  :where(.table-toolbar:not(.table-toolbar--sheet)) .table-toolbar__filters::-webkit-scrollbar-thumb {
    border-radius: 3px;
    background: var(--color-line-control);
  }
}
/* filterSheet from 768px: the row layout, in the compact sizes from 768 instead of 1024 (mobile list plan). */
@media (min-width: 768px) and (max-width: 1023px) {
  .table-toolbar--sheet.table-toolbar--compact,
  .table-toolbar--sheet.table-toolbar--compact .table-toolbar__main,
  .table-toolbar--sheet.table-toolbar--compact .table-toolbar__filters {
    gap: 8px;
  }
  .table-toolbar--sheet.table-toolbar--compact .table-toolbar__search {
    flex: 1 1 128px;
    width: 128px;
    max-width: 220px;
  }
}
@media (min-width: 768px) and (max-width: 1023px) {
  @container (max-width: 1183px) {
    .table-toolbar--compact.table-toolbar--sheet :deep(.table-toolbar__filter) {
      width: 104px;
    }
    .table-toolbar--compact.table-toolbar--sheet :deep(.table-toolbar__label--wide) {
      display: none;
    }
    .table-toolbar--compact.table-toolbar--sheet :deep(.table-toolbar__btn:has(> .table-toolbar__label--wide)) {
      width: var(--control-height);
      padding: 0;
    }
  }
}
/* The phone toolbar: three rows, 8px apart. The search takes the first row's room, "Filters" and the primary action
   their own width. The info row is 12px text in the secondary colour, its tools on the right. */
.table-toolbar--phone .table-toolbar__row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.table-toolbar--phone .table-toolbar__row > .table-toolbar__search {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
}
.table-toolbar--phone .table-toolbar__row > :deep(*:not(.table-toolbar__search)) {
  flex: none;
}
.table-toolbar--phone .table-toolbar__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}
.table-toolbar--phone .table-toolbar__info-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.table-toolbar--phone .table-toolbar__info {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
  line-height: var(--line-height-small);
  font-variant-numeric: tabular-nums;
}
.table-toolbar--phone .table-toolbar__sep {
  color: var(--color-text-muted);
}
/* When the info and the actions ("Filters" among them) do not fit one line, the actions take the next one, on the
   right, and wrap within it if they must: nothing overlaps, every target keeps its 8px. */
.table-toolbar--phone .table-toolbar__actions {
  flex: 0 1 auto;
  flex-wrap: wrap;
  margin-left: auto;
}
.table-toolbar__sheet-btn {
  gap: 6px;
}
.table-toolbar__count {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--radius-full);
  background: var(--brand);
  color: var(--on-brand);
  font-size: var(--font-size-small);
  font-variant-numeric: tabular-nums;
  line-height: 18px;
  text-align: center;
}
/* Touch: text fields 40px high at 16px, so they are easy to hit and the browser does not zoom in on focus (mobile list
   plan), and 40px buttons. Only a touch primary pointer: a mouse-first computer with a touch screen stays as with a mouse. */
@media (pointer: coarse) {
  .table-toolbar--compact :deep(.table-toolbar__input) {
    height: 40px;
    font-size: 16px;
  }
  /* min-width too: a secondary action whose wide label is hidden is a 32px square there. */
  .table-toolbar--compact :deep(.table-toolbar__btn) {
    min-width: 40px;
    min-height: 40px;
  }
  .table-toolbar--compact :deep(.table-toolbar__icon-btn) {
    min-width: 40px;
    min-height: 40px;
  }
}
</style>
