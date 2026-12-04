<template>
  <!-- Round 18 (owner decision 1): a column header with its filter. The label (a sort button when the column sorts:
       the page owns that sort, so the funnel is a sibling of the sort button, never inside it), then a funnel that opens
       a picker under the header cell. The funnel is the same box in both states: only its colour and fill change (G7). -->
  <span class="uhf" :class="{ 'uhf--end': align === 'right' }" :data-testid="`usage-head-${columnKey}`">
    <button
      v-if="sortable"
      type="button"
      class="uhf__sort"
      :class="{ 'is-sorted': sorted }"
      :data-test="`sort-${columnKey}`"
      @click.stop="emit('sort', columnKey, sorted && sortOrder === 'asc' ? 'desc' : sorted ? 'asc' : 'asc')"
    >
      <span>{{ label }}</span>
      <span class="sort-indicator uhf__arrows" aria-hidden="true">
        <svg class="h-2.5 w-2.5" :class="arrowClass('asc')" fill="currentColor" viewBox="0 0 10 10"><path d="M5 2L1.5 6.5h7L5 2z" /></svg>
        <svg class="-mt-0.5 h-2.5 w-2.5" :class="arrowClass('desc')" fill="currentColor" viewBox="0 0 10 10"><path d="M5 8L1.5 3.5h7L5 8z" /></svg>
      </span>
    </button>
    <span v-else class="uhf__label">{{ label }}</span>
    <button
      v-if="filter"
      ref="funnelRef"
      type="button"
      class="uhf__funnel"
      :class="{ 'is-on': filter.active, 'is-open': open }"
      :aria-label="funnelLabel"
      :title="funnelLabel"
      aria-haspopup="dialog"
      :aria-expanded="open ? 'true' : 'false'"
      :data-testid="`usage-head-filter-${columnKey}`"
      @click.stop="toggle"
    >
      <svg class="uhf__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 5.25h16.5l-6.25 7.5v5.25l-4 1.75v-7L3.75 5.25z" />
      </svg>
    </button>
    <UiPopover
      v-if="filter"
      :open="open"
      :anchor="anchorEl"
      placement="bottom-start"
      panel-class="uhf-pop"
      :aria-label="t('admin.usage.headFilter.title', { label })"
      @update:open="(v: boolean) => (v ? (open = true) : close(false))"
    >
      <!-- Esc and Tab are the picker's (any stop); the option keys belong to the text box only, so Enter or Space on
           "clear" is that button's own activation (R18 fix). -->
      <div class="uhf-pick" :data-testid="`usage-head-picker-${columnKey}`" @keydown="onKeydown">
        <label class="uhf-pick__search">
          <svg class="uhf-pick__glass" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" /><path stroke-linecap="round" d="M20 20l-4.2-4.2" />
          </svg>
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            class="uhf-pick__input"
            :placeholder="filter.placeholder || t('admin.usage.headFilter.search')"
            :aria-label="t('admin.usage.headFilter.title', { label })"
            :aria-controls="listId"
            :aria-activedescendant="shown.length ? `${listId}-${cursor}` : undefined"
            autocomplete="off"
            spellcheck="false"
            data-testid="usage-head-picker-input"
            @input="onInput"
            @keydown="onOptionKeys"
          />
        </label>
        <!-- The list keeps the height it opened with (a search list a fixed one), so the picker never grows as results
             come; when the popover is capped to the viewport's room (UiPopover) only this list gives up height — the
             search box and the footer with "clear" stay in view (G6). -->
        <ul
          :id="listId"
          ref="listRef"
          class="uhf-pick__list"
          :class="{ 'uhf-pick__list--search': !!filter.search }"
          :style="lockedHeight ? { height: `${lockedHeight}px` } : undefined"
          role="listbox"
          :aria-label="label"
        >
          <li v-if="searching && !shown.length" class="uhf-pick__note" role="presentation">{{ t('admin.usage.headFilter.searching') }}</li>
          <li v-else-if="!shown.length" class="uhf-pick__note" role="presentation" data-testid="usage-head-picker-empty">
            {{ filter.search && !query.trim() ? t('admin.usage.headFilter.typeToSearch') : t('admin.usage.headFilter.noMatch') }}
          </li>
          <li
            v-for="(option, i) in shown"
            :id="`${listId}-${i}`"
            :key="String(option.value)"
            role="option"
            class="uhf-pick__opt"
            :class="{ 'is-cursor': i === cursor, 'is-current': isCurrent(option) }"
            :aria-selected="isCurrent(option) ? 'true' : 'false'"
            data-testid="usage-head-picker-option"
            @mousemove="cursor = i"
            @click="pick(option)"
          >
            <span class="uhf-pick__name">{{ option.label }}<span v-if="option.mark" class="uhf-pick__mark">{{ option.mark }}</span></span>
            <span v-if="option.hint" class="uhf-pick__hint num">{{ option.hint }}</span>
          </li>
        </ul>
        <div class="uhf-pick__foot">
          <span class="uhf-pick__keys" aria-hidden="true"><kbd>Enter</kbd> {{ t('admin.usage.headFilter.enter') }} <kbd>Esc</kbd> {{ t('admin.usage.headFilter.esc') }}</span>
          <button
            type="button"
            class="uhf-pick__clear"
            :disabled="!filter.active"
            data-testid="usage-head-picker-clear"
            @click="clear"
          >{{ t('admin.usage.headFilter.clear') }}</button>
        </div>
      </div>
    </UiPopover>
  </span>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiPopover from '@/components/ui/UiPopover.vue'
import { usePhoneShell } from '@/components/layout/phoneShell'
import { HOVER_PICK_QUERY, type HeadFilterOption, type HeadFilterSpec } from './headFilter'

const props = withDefaults(
  defineProps<{
    columnKey: string
    label: string
    align?: 'left' | 'right' | 'center'
    filter?: HeadFilterSpec | null
    sortable?: boolean
    /** The page's sort (it owns the column's sort while the header holds a filter). */
    sortKey?: string | null
    sortOrder?: 'asc' | 'desc'
  }>(),
  { align: 'left', filter: null, sortable: false, sortKey: null, sortOrder: 'desc' }
)
const emit = defineEmits<{
  sort: [key: string, order: 'asc' | 'desc']
  pick: [option: HeadFilterOption]
  clear: []
}>()
const { t } = useI18n()

const sorted = computed(() => props.sortable && props.sortKey === props.columnKey)
/** The arrows as the table's own sortable headers draw them (DataTable getSortIndicatorClass). */
const arrowClass = (order: 'asc' | 'desc') =>
  sorted.value && props.sortOrder === order ? 'text-primary-600 dark:text-primary-400' : 'text-fg-muted opacity-50 transition-colors'

const funnelLabel = computed(() =>
  props.filter?.active && props.filter.activeText
    ? t('admin.usage.headFilter.activeName', { label: props.label, value: props.filter.activeText })
    : t('admin.usage.headFilter.title', { label: props.label })
)

let uid = 0
const listId = `uhf-list-${props.columnKey}-${++uid}-${Math.random().toString(36).slice(2, 7)}`
const funnelRef = ref<HTMLButtonElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const listRef = ref<HTMLElement | null>(null)
/** The fixed-option list's height when it opened: narrowing it by typing leaves the picker's size (and place) as it was. */
const lockedHeight = ref<number | null>(null)
/** The dropdown aligns with the whole column. A sheet only needs the invoking button, for focus return. */
const sheet = usePhoneShell()
const anchorEl = computed(() => (sheet.value ? funnelRef.value : funnelRef.value?.closest('th') ?? funnelRef.value))
const open = ref(false)
const query = ref('')
const cursor = ref(0)
const found = ref<HeadFilterOption[]>([])
const searching = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchSeq = 0
/** The text the search's current answer (`found`) belongs to: Enter or a click only take an answer to what is typed now. */
const foundFor = ref<string | null>(null)

/** What the list shows: the fixed options narrowed by the text, or the search's answer. */
const shown = computed<HeadFilterOption[]>(() => {
  const spec = props.filter
  if (!spec) return []
  if (spec.search) return foundFor.value === query.value.trim() ? found.value : []
  const q = query.value.trim().toLowerCase()
  const options = spec.options ?? []
  return q ? options.filter((o) => o.label.toLowerCase().includes(q) || (o.hint ?? '').toLowerCase().includes(q)) : options
})
watch(shown, () => {
  if (cursor.value >= shown.value.length) cursor.value = 0
})
const isCurrent = (option: HeadFilterOption) => props.filter?.active === true && props.filter.value === option.value

function runSearch() {
  const spec = props.filter
  if (!spec?.search) return
  const seq = ++searchSeq
  const text = query.value.trim()
  searching.value = true
  spec.search(text).then(
    (options) => {
      if (seq !== searchSeq) return
      found.value = options
      foundFor.value = text
      cursor.value = 0
      searching.value = false
    },
    () => {
      if (seq !== searchSeq) return
      found.value = []
      foundFor.value = text
      searching.value = false
    }
  )
}
function onInput() {
  cursor.value = 0
  if (!props.filter?.search) return
  // The text changed: the earlier answer, and any search still under way, belong to the old text — drop them now
  // (not when the debounced search starts), so Enter during the wait or an in-flight answer can't pick a stale result.
  clearTimeout(searchTimer)
  searchSeq++
  found.value = []
  foundFor.value = null
  searching.value = true
  searchTimer = setTimeout(runSearch, 250)
}

function toggle(event: MouseEvent) {
  if (open.value) close(true)
  else openPicker(event.detail === 0 || window.matchMedia(HOVER_PICK_QUERY).matches)
}
async function openPicker(focusSearch = true) {
  query.value = ''
  cursor.value = 0
  found.value = []
  foundFor.value = null
  lockedHeight.value = null
  open.value = true
  if (props.filter?.search) runSearch()
  await nextTick()
  // After the popover has laid itself out (it renders on the next tick): the text box takes the keys, and a fixed list
  // keeps the height it was placed with.
  requestAnimationFrame(() => {
    if (!props.filter?.search && listRef.value) lockedHeight.value = listRef.value.offsetHeight
    // Round 19: tapping the funnel lets the user choose a row without raising the software keyboard.
    if (focusSearch) inputRef.value?.focus({ preventScroll: true })
  })
}
/** Closes; `refocus` gives the keyboard back to the funnel (Esc, Tab out, a pick), not after a press elsewhere. */
function close(refocus: boolean) {
  if (!open.value) return
  open.value = false
  clearTimeout(searchTimer)
  searchSeq++
  searching.value = false
  if (refocus) void nextTick(() => funnelRef.value?.focus({ preventScroll: true }))
}
function pick(option: HeadFilterOption) {
  // Only an option the list shows for the text typed now (a stale answer is never shown, so never picked).
  if (!shown.value.includes(option)) return
  emit('pick', option)
  close(true)
}
function clear() {
  if (!props.filter?.active) return
  emit('clear')
  close(true)
}

/** Keeps the keyboard's option inside the list's view (the list scrolls; nothing else moves). */
function revealCursor() {
  void nextTick(() => {
    const list = listRef.value
    const el = list?.querySelector<HTMLElement>(`#${CSS.escape(`${listId}-${cursor.value}`)}`)
    if (!list || !el) return
    const lr = list.getBoundingClientRect()
    const or = el.getBoundingClientRect()
    if (or.top < lr.top) list.scrollTop -= lr.top - or.top
    else if (or.bottom > lr.bottom) list.scrollTop += or.bottom - lr.bottom
  })
}
/** The option keys, on the text box only (the list is driven from it through aria-activedescendant). */
function onOptionKeys(e: KeyboardEvent) {
  if (e.isComposing) return
  const n = shown.value.length
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    if (n) {
      cursor.value = (cursor.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
      revealCursor()
    }
    return
  }
  if (e.key === 'Enter') {
    e.preventDefault()
    const option = shown.value[cursor.value] ?? shown.value[0]
    if (option) pick(option)
  }
}
function onKeydown(e: KeyboardEvent) {
  if (e.isComposing) return
  if (e.key === 'Escape') {
    // Handled here (the popover's own Escape would send focus to the header cell, which takes none)
    e.preventDefault()
    close(true)
    return
  }
  if (e.key === 'Tab' && !sheet.value) {
    // The picker has two stops (the text box, "clear"): leaving them closes it and goes back to the funnel.
    const clearBtn = (e.currentTarget as HTMLElement).querySelector<HTMLButtonElement>('.uhf-pick__clear')
    const last = clearBtn && !clearBtn.disabled ? clearBtn : inputRef.value
    const leaving = e.shiftKey ? document.activeElement === inputRef.value : document.activeElement === last
    if (!leaving) return
    e.preventDefault()
    close(true)
  }
}

onBeforeUnmount(() => clearTimeout(searchTimer))
defineExpose({ open: openPicker, close })
</script>

<style>
/* The header's label and funnel: one row, the funnel after the label (before it in a right-aligned column, so the
   label's right edge stays the figures' edge). */
.uhf { display: inline-flex; align-items: center; gap: 2px; min-width: 0; }
.uhf--end { flex-direction: row-reverse; }
.uhf__label { white-space: nowrap; }
.uhf__sort {
  all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 4px; cursor: pointer;
  white-space: nowrap; border-radius: var(--r-ctl);
}
.uhf__sort:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
.uhf__arrows { display: inline-flex; width: 16px; height: 20px; flex-direction: column; align-items: center; justify-content: center; }
.uhf__funnel {
  all: unset; box-sizing: border-box; position: relative; display: inline-flex; flex: none; align-items: center;
  justify-content: center; width: 20px; height: 20px; border-radius: var(--r-ctl); color: var(--ink-4); cursor: pointer;
}
/* A 32px target over the 20px mark (the header row is the header token's height). */
.uhf__funnel::before { content: ""; position: absolute; inset: -6px; }
.uhf__funnel:hover, .uhf__funnel.is-open { color: var(--ink-2); background: var(--surface-hover); }
.uhf__funnel.is-on { color: var(--accent-ink); background: var(--accent-soft); }
.uhf__funnel:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
.uhf__icon { width: 13px; height: 13px; }
.uhf__funnel.is-on .uhf__icon { fill: currentColor; }

/* The picker (a popover under the header cell): search, the choices, then the keys and "clear". */
/* A column: when UiPopover caps the panel to the viewport's room, only the list shrinks (and scrolls). */
.uhf-pop.pop { padding: 0; width: 300px; text-transform: none; letter-spacing: normal; display: flex; flex-direction: column; }
.uhf-pick { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; font-size: var(--fs-small); color: var(--ink-1); }
.uhf-pick__search { flex: none; display: flex; align-items: center; gap: 8px; margin: 8px; padding: 0 10px; height: 34px; border: 1px solid var(--line-strong); border-radius: var(--r-ctl); background: var(--surface-base); }
.uhf-pick__search:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
.uhf-pick__glass { width: 14px; height: 14px; flex: none; color: var(--ink-3); }
.uhf-pick__input { all: unset; flex: 1; min-width: 0; font-size: var(--fs-small); color: var(--ink-1); }
.uhf-pick__input::placeholder { color: var(--ink-placeholder); }
.uhf-pick__list { flex: 0 1 auto; min-height: 0; box-sizing: border-box; max-height: min(280px, 50vh); overflow-y: auto; overscroll-behavior: contain; padding: 0 6px 6px; margin: 0; list-style: none; }
.uhf-pick__list--search { height: min(280px, 50vh); }
.uhf-pick__opt {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; padding: 4px 8px;
  border-radius: var(--r-nest, 6px); cursor: pointer;
}
.uhf-pick__opt.is-cursor { background: var(--surface-hover); }
/* The value set now: the accent ink and a dot in a slot every row keeps (nothing moves when it changes, G7). */
.uhf-pick__opt { padding-right: 20px; position: relative; }
.uhf-pick__opt.is-current { color: var(--accent-ink); }
.uhf-pick__opt.is-current::after { content: ""; position: absolute; right: 8px; top: 50%; width: 6px; height: 6px; margin-top: -3px; border-radius: 999px; background: var(--accent); }
.uhf-pick__name { min-width: 0; overflow-wrap: anywhere; }
.uhf-pick__mark { margin-left: 6px; font-size: var(--fs-micro); color: var(--err-ink); }
.uhf-pick__hint { flex: none; font-size: var(--fs-micro); color: var(--ink-3); }
.uhf-pick__note { padding: 10px 8px; color: var(--ink-3); }
.uhf-pick__foot { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 8px 6px 12px; border-top: 1px solid var(--line); font-size: var(--fs-micro); color: var(--ink-3); }
.uhf-pick__keys kbd { display: inline-block; padding: 0 4px; margin-left: 2px; border: 1px solid var(--line-strong); border-radius: 4px; font: inherit; line-height: 16px; color: var(--ink-2); }
.uhf-pick__keys kbd + kbd, .uhf-pick__keys kbd:not(:first-child) { margin-left: 8px; }
.uhf-pick__clear { all: unset; cursor: pointer; padding: 4px 6px; border-radius: var(--r-ctl); color: var(--accent-ink); }
.uhf-pick__clear:hover { background: var(--surface-hover); }
.uhf-pick__clear:disabled { cursor: default; color: var(--ink-4); background: none; }
.uhf-pick__clear:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }

/* Round 19: expand the hit area without contributing to column or header sizing. */
@media (width < 1024px) {
  /* Use the last 4px of cell padding for the funnel on compact headers such as request type. */
  .uhf { margin-inline-end: -4px; }
  .uhf--end { margin-inline: -4px 0; }
}
@media (pointer: coarse), (hover: none) {
  .uhf__funnel::before { inset: -10px; }
}
@media (max-width: 820px), (pointer: coarse), (hover: none) {
  .uhf-pick__keys { display: none; }
  .uhf-pick__opt, .uhf-pick__clear { min-height: 44px; box-sizing: border-box; }
  .uhf-pick__search { height: 44px; }
  .uhf-pick__foot { justify-content: flex-end; padding-block: 0; }
}
@media (max-width: 820px) {
  /* UiPopover supplies the sheet insets and grab. Only the anchored picker has a 300px width. */
  .uhf-pop.pop { width: auto; padding: 0 10px 8px; }
}
@media (min-width: 601px) and (max-width: 820px) {
  /* The tablet shell centres its sheets between two zero insets. Keep the phone's normal gutters here too. */
  .uhf-pop.pop { width: calc(100% - 16px - var(--m-safe-l) - var(--m-safe-r)); }
}
</style>
