<template>
  <div
    ref="tableWrapperRef"
    class="table-wrapper dt-layout-table"
    :class="{
      'is-scrollable': isScrollable,
      'dt-builtin-select': selectable
    }"
    :style="wrapperStyle"
    :tabindex="scrollLabel && isScrollable ? 0 : undefined"
    :role="scrollLabel ? 'region' : undefined"
    :aria-label="scrollLabel || undefined"
    @focusin="revealFocused"
    @scroll.passive="onWrapperScroll"
    :aria-busy="loading ? 'true' : undefined"
  >
    <!-- Reload with rows on screen: a thin bar on the top edge of the table; it takes no layout space. Always there and
         shown or hidden (round 11, G4): inserted before the table, it restyled every row of it (6ms on 100 rows). -->
    <div v-show="refreshing" class="table-progress table-progress--table" aria-hidden="true" data-test="table-progress">
      <div class="table-progress__bar"></div>
    </div>
    <table class="w-full min-w-max">
      <!-- The scrolled state sits on the header, not the wrapper (round 10, T9): a class change on an element restyles its
           whole subtree under the site's `[class*=…] > *` rules, and the wrapper holds every row. -->
      <thead class="table-header bg-surface-header" :class="[{ 'is-scrolled-y': scrolledY }, headClass]">
        <tr v-for="(headerRow, rowIndex) in headerRows" :key="rowIndex">
          <th
            v-if="selectable && rowIndex === 0"
            scope="col"
            :rowspan="headerRows.length"
            :class="['dt-select sticky-header-cell w-11 min-w-11 px-3 py-3 text-center', builtinSelectStickyClass]"
          >
            <label class="dt-check">
              <input
                type="checkbox"
                class="h-4 w-4 rounded border-line-control bg-surface-control text-primary-600 focus:ring-primary-500"
                :checked="allVisibleSelected"
                :indeterminate="someVisibleSelected"
                :disabled="visibleRowKeys.length === 0"
                :aria-label="t('common.selectAll')"
                data-test="select-all"
                @change="toggleAllVisible(($event.target as HTMLInputElement).checked)"
              />
            </label>
          </th>
          <template v-for="cell in headerRow" :key="cell.key">
            <!-- The blank at the row's end (round 18, G2): it takes the room the columns and their gaps leave, right
                 before the frozen actions (or after the last column). No padding, no content, hidden from readers. -->
            <th
              v-if="rowIndex === 0 && cell.kind === 'column' && cell.index === fillerAt"
              :rowspan="headerRows.length"
              class="dt-filler sticky-header-cell"
              aria-hidden="true"
              data-test="dt-filler"
            ></th>
            <th
              v-if="cell.kind === 'group'"
              scope="colgroup"
              :colspan="cell.span"
              :class="['sticky-header-cell pb-1 pt-3 text-center text-xs font-medium uppercase tracking-wider text-fg-secondary', getAdaptivePaddingClass()]"
            >
              <slot :name="`header-group-${cell.group}`" :group="cell.group" />
            </th>
            <th
              v-else
              scope="col"
              :rowspan="cell.rowspan"
              :aria-label="isStickyActions(cell.column) ? cell.column.label : undefined"
              :aria-sort="cell.column.ariaSort ?? (cell.column.sortable ? getColumnAriaSort(cell.column.key) : undefined)"
              :class="[
                'sticky-header-cell text-xs font-medium uppercase tracking-wider text-fg-secondary',
                ALIGN_TEXT[headAlign(cell.column)],
                headerRows.length > 1 && cell.rowspan === 1 ? 'pb-3 pt-1' : 'py-3',
                getAdaptivePaddingClass(),
                { 'cursor-pointer hover:bg-surface-control-hover': cell.column.sortable },
                getStickyColumnClass(cell.column, cell.index),
                columnClasses[cell.index],
                cell.column.class,
                cell.column.headerClass
              ]"
              :style="widthStyle(cell.column)"
              @click="cell.column.sortable && handleSort(cell.column.key)"
            >
              <!-- A sortable header is a button across its whole cell (mobile list plan): a click anywhere on the cell, or
                   Enter / Space on the focused button, sorts; the th keeps scope and aria-sort. Round 18 (G3): the
                   label sits where the column's values do; a right-aligned column has its arrow on the label's left, so
                   the label's right edge is the figures' right edge. -->
              <component
                :is="cell.column.sortable ? 'button' : 'div'"
                :type="cell.column.sortable ? 'button' : undefined"
                :class="['flex items-center gap-1', ALIGN_JUSTIFY[headAlign(cell.column)], { 'dt-sort': cell.column.sortable, 'dt-sort-lead': cell.column.sortable && headAlign(cell.column) === 'right' }]"
                :data-test="cell.column.sortable ? `sort-${cell.column.key}` : undefined"
                @click.stop="cell.column.sortable && handleSort(cell.column.key)"
              >
                <slot
                  :name="`header-${cell.column.key}`"
                  :column="cell.column"
                  :sort-key="sortKey"
                  :sort-order="sortOrder"
                >
                  <span :class="{ 'dt-actions-label': isStickyActions(cell.column) }">{{ cell.column.label }}</span>
                </slot>
                <span
                  v-if="cell.column.sortable"
                  class="sort-indicator inline-flex h-5 w-4 flex-col items-center justify-center"
                  :class="{ 'is-sorted': sortKey === cell.column.key }"
                  aria-hidden="true"
                >
                  <svg
                    class="h-2.5 w-2.5"
                    :class="getSortIndicatorClass(cell.column.key, 'asc')"
                    fill="currentColor"
                    viewBox="0 0 10 10"
                  >
                    <path d="M5 2L1.5 6.5h7L5 2z" />
                  </svg>
                  <svg
                    class="-mt-0.5 h-2.5 w-2.5"
                    :class="getSortIndicatorClass(cell.column.key, 'desc')"
                    fill="currentColor"
                    viewBox="0 0 10 10"
                  >
                    <path d="M5 8L1.5 3.5h7L5 8z" />
                  </svg>
                </span>
              </component>
            </th>
          </template>
          <th
            v-if="rowIndex === 0 && fillerAt === columns.length"
            :rowspan="headerRows.length"
            class="dt-filler sticky-header-cell"
            aria-hidden="true"
            data-test="dt-filler"
          ></th>
        </tr>
      </thead>
      <tbody ref="bodyRef" class="table-body bg-surface" :style="dimmed ? DIMMED_BODY : undefined">
        <!-- Loading skeleton: only while there is nothing to show yet -->
        <tr v-if="showSkeleton" v-for="i in 5" :key="i" class="table-row-border">
          <td v-if="selectable" :class="['dt-select w-11 min-w-11 px-3 py-3', builtinSelectStickyClass]">
            <div class="mx-auto h-4 w-4 animate-pulse rounded bg-surface-pill"></div>
          </td>
          <template v-for="(column, ci) in columns" :key="column.key">
            <td v-if="ci === fillerAt" class="dt-filler" aria-hidden="true"></td>
            <td :class="['whitespace-nowrap py-3', getAdaptivePaddingClass(), columnClasses[ci]]">
              <div class="animate-pulse">
                <div class="h-4 w-3/4 rounded bg-surface-pill"></div>
              </div>
            </td>
          </template>
          <td v-if="fillerAt === columns.length" class="dt-filler" aria-hidden="true"></td>
        </tr>

        <!-- Empty state -->
        <tr v-else-if="!data || data.length === 0" class="table-row-border">
          <td
            :colspan="tableColumnCount"
            :class="['py-12 text-center text-fg-secondary', getAdaptivePaddingClass()]"
          >
            <slot name="empty">
              <div class="flex flex-col items-center">
                <Icon name="inbox" size="xl" class="mb-4 text-fg-muted" />
                <p class="text-lg font-medium text-fg-primary">
                  {{ t('empty.noData') }}
                </p>
              </div>
            </slot>
          </td>
        </tr>

        <!-- Data rows: windowed when large, fully rendered when small (shared row/cell template) -->
        <!-- The window of rows is a component of its own (round 10, T9): a scroll that brings rows in re-renders it alone,
             not the table (whose header and its slots took most of the table's render time on every batch of rows).
             The rows are still this template's (its scope id, refs and slots), handed the window as slot props. -->
        <template v-else>
          <DataTableWindow :source="windowSource" v-slot="{ rows: windowRows, top: padTop, bottom: padBottom }">
            <tr v-if="padTop > 0" aria-hidden="true">
              <td :colspan="tableColumnCount"
                  :style="{ height: padTop + 'px', padding: 0, border: 'none' }">
              </td>
            </tr>
            <!-- Round 19 (R4): a row is its record's, by key, always: records that arrive above it insert rows above
                 it (the browser's scroll anchoring keeps the rows being read where they are), and a row's open layer
                 or focus stays with its record. -->
            <DataTableRow
              v-for="item in windowRows"
              :key="resolveRowKey(item.row, item.index)"
              :ref="item.measure ? measureRowComponent : undefined"
              :data-row-id="resolveRowKey(item.row, item.index)"
              :data-index="shouldVirtualize ? item.index : undefined"
              :row="item.row"
              :place="item.place"
              :columns="columns"
              :cell-classes="cellClasses"
              :wrap-boxes="wrapBoxes"
              :filler-at="fillerAt"
              :select-class="builtinSelectStickyClass"
              :selectable="selectable"
              :selected="selectable && isRowSelected(item.row, item.index)"
              :selection-disabled="!isRowSelectable(item.row)"
              :selection-label="selectable ? getRowSelectionLabel(item.row, item.index) : ''"
              :clickable="clickableRows"
              :cell-slots="$slots"
              :row-class="rowClass"
              @toggle="toggleRowSelection"
              @row-click="onRowClick"
            />
            <tr v-if="padBottom > 0" aria-hidden="true">
              <td :colspan="tableColumnCount"
                  :style="{ height: padBottom + 'px', padding: 0, border: 'none' }">
              </td>
            </tr>
          </DataTableWindow>
        </template>
      </tbody>
    </table>
    <!-- Round 19 (P1): where a wrapped column's new content is measured on one line (probeWidths). Empty between
         measures, hidden, contained: laying out what it holds lays out nothing else. -->
    <div ref="probeRef" class="dt-probe" aria-hidden="true" inert></div>
  </div>
</template>

<script lang="ts">
/*
 * Round 19 (P1, the owner: "刷新和滚动流畅丝滑，毫无卡顿"): whether the reader is scrolling anything on the page, one
 * passive listener for every table. A table never refits its columns while a scroll is under way: the fit waits for
 * scrollend (or, where a browser has no scrollend, for SCROLL_IDLE_MS without a scroll event).
 */
const SCROLL_IDLE_MS = 300
/** A scrollend that never comes (its scroll box went away mid-scroll) holds a fit back this long at most. */
const SCROLL_STALE_MS = 1500
const hasScrollEnd = typeof window !== 'undefined' && 'onscrollend' in window
let lastScrollAt = Number.NEGATIVE_INFINITY
let scrollOpen = false
const idleWaiters = new Set<() => void>()
let idleTimer: ReturnType<typeof setTimeout> | undefined

function userScrolling() {
  return scrollOpen && performance.now() - lastScrollAt < (hasScrollEnd ? SCROLL_STALE_MS : SCROLL_IDLE_MS)
}
function releaseIdle() {
  idleTimer = undefined
  if (userScrolling()) {
    idleTimer = setTimeout(releaseIdle, SCROLL_IDLE_MS)
    return
  }
  scrollOpen = false
  const waiters = [...idleWaiters]
  idleWaiters.clear()
  waiters.forEach((run) => run())
}
/** Runs `run` now when no scroll is under way, else once it ends; returns its cancel. */
function whenScrollIdle(run: () => void): () => void {
  if (!userScrolling()) {
    run()
    return () => {}
  }
  idleWaiters.add(run)
  if (!idleTimer) idleTimer = setTimeout(releaseIdle, SCROLL_IDLE_MS)
  return () => idleWaiters.delete(run)
}
if (typeof window !== 'undefined') {
  window.addEventListener('scroll', () => {
    lastScrollAt = performance.now()
    scrollOpen = true
  }, { capture: true, passive: true })
  if (hasScrollEnd) {
    window.addEventListener('scrollend', () => {
      scrollOpen = false
      if (!idleWaiters.size) return
      clearTimeout(idleTimer)
      releaseIdle()
    }, { capture: true, passive: true })
  }
}

/** Counts for the round-19 smoothness probes (they set window.__dtTrace); nothing at all unless a probe asks. */
function trace(what: string) {
  const counts = (globalThis as { __dtTrace?: Record<string, number> }).__dtTrace
  if (counts) counts[what] = (counts[what] ?? 0) + 1
}
</script>

<script setup lang="ts">
import { computed, inject, ref, shallowReactive, onMounted, onUnmounted, watch, nextTick, normalizeClass, type ComponentPublicInstance } from 'vue'
import { useVirtualizer, observeElementRect as observeElementRectDefault, type Virtualizer } from '@tanstack/vue-virtual'
import { useI18n } from 'vue-i18n'
import type { Column } from './types'
import Icon from '@/components/icons/Icon.vue'
import DataTableRow, { DataTableWindow, type DataTableWindowState } from './DataTableRow'
import { TABLE_REGION_KEY } from '@/components/layout/tableRegion'
import { isNewResult } from '@/utils/resultSwap'
import { motionAllowed } from '@/utils/interactionSpring'

const { t } = useI18n()

const emit = defineEmits<{
  sort: [key: string, order: 'asc' | 'desc']
  rowClick: [row: any]
  'update:selectedKeys': [keys: Array<string | number>]
  selectionChange: [keys: Array<string | number>]
}>()

// 表格容器引用
const tableWrapperRef = ref<HTMLElement | null>(null)
const isScrollable = ref(false)
// Rows scrolled under the sticky header: the header takes the near-solid paper then (the styles), transparent at rest.
const scrolledY = ref(false)
const onWrapperScroll = () => {
  const el = tableWrapperRef.value
  const next = !!el && el.scrollTop > 0
  if (next !== scrolledY.value) scrolledY.value = next
}

// --- 虚拟滚动「整表空白」根治 ---
// 根因:本组件根 .table-wrapper 为 flex:1 / min-h-0,高度由父级 flex 链决定。@tanstack 虚拟化器
// 仅在 observeElementRect 回调里写 scrollRect;一旦该回调读到 0 高度(加载瞬间 flex 未结算,或
// 滚动中动态行高校正触发的 reflow),scrollRect 被钉死为 0 → calculateRange 返回 null → 整表空白。
// 对策(见下方 virtualizer 选项):
//   1) 覆写 observeElementRect,直接丢弃 height<=0 的读数,scrollRect 永不被钉成 0;
//   2) initialRect 给一屏兜底高度,首个有效读数到来前也有行可渲染,绝不空白。
// 兜底高度:表格区域大致 = 视口高度 - 顶栏/外边距/筛选/分页 ≈ 320px
const estimatedViewportHeight = () => {
  if (typeof window === 'undefined') return 600
  return Math.max(window.innerHeight - 320, 400)
}

// 覆写默认 observeElementRect:过滤掉 0 高度读数(根治整表空白的关键)
const observeElementRectNonZero = (
  instance: any,
  cb: (rect: { width: number; height: number }) => void
) => observeElementRectDefault(instance, (rect) => {
  if (rect.height > 0) cb(rect)
})

/**
 * What the frozen parts cover of the scroll area: the left frozen columns, the right one and the sticky header. The
 * wrapper's scroll padding keeps them out of the area a focused cell is scrolled into, so keyboard focus never sits
 * under a frozen column or the header (mobile list plan; Astra review #3).
 */
const freezeInsets = ref({ left: 0, right: 0, top: 0 })
/*
 * The box's own inline style: the frozen insets as its scroll padding, and, while rows are windowed, no scroll anchoring
 * (round 19): the virtualizer itself keeps the rows in view when a row above them is measured again, and the browser's
 * anchoring would move them a second time. Unwindowed, the browser's anchoring keeps the rows being read in place when
 * records arrive above them.
 */
const wrapperStyle = computed(() => ({
  scrollPaddingLeft: `${freezeInsets.value.left}px`,
  scrollPaddingRight: `${freezeInsets.value.right}px`,
  scrollPaddingTop: `${freezeInsets.value.top}px`,
  overflowAnchor: shouldVirtualize.value ? ('none' as const) : undefined
}))
const measureFreeze = (wrapper: HTMLElement) => {
  // Every header row (round 18): a frozen column under a group header has its cell in the second row. Each frozen
  // column has one header cell (its own, or one spanning both rows), so the sum is the frozen width either way.
  const head = wrapper.querySelector<HTMLElement>(':scope > table > thead')
  const width = (el: Element) => el.getBoundingClientRect().width
  // An identity that scrolls with the table (dt-id-scrolls, a phone) is not frozen.
  const frozenLeft = wrapper.classList.contains('dt-id-scrolls') ? '.sticky-col-left-first' : '.sticky-col-left, .sticky-col-left-first, .sticky-col-left-second'
  const left = Array.from(head?.querySelectorAll(`:scope > tr > :is(${frozenLeft})`) ?? []).reduce((sum, th) => sum + width(th), 0)
  const rightCell = head?.querySelector(':scope > tr > .sticky-col-right')
  // A phone's touch strip on the frozen right column's left (below) covers 8px more.
  const strip = rightCell ? getComputedStyle(rightCell, '::before') : null
  const stripWidth = strip && strip.content !== 'none' && strip.position === 'absolute' ? parseFloat(strip.width) || 0 : 0
  const next = {
    left: Math.round(left),
    right: Math.round(rightCell ? width(rightCell) + stripWidth : 0),
    top: Math.round(wrapper.querySelector<HTMLElement>(':scope > table > thead')?.getBoundingClientRect().height ?? 0)
  }
  const now = freezeInsets.value
  if (now.left !== next.left || now.right !== next.right || now.top !== next.top) freezeInsets.value = next
}

/**
 * Keyboard focus on a control in an unfrozen cell: when the browser's own scroll leaves part of it under a frozen
 * column or the header, the wrapper scrolls by the rest, so the ring and the control are whole in view.
 */
const REVEAL_GAP = 4
function revealFocused(event: FocusEvent) {
  const wrapper = tableWrapperRef.value
  const target = event.target
  if (!wrapper || !(target instanceof HTMLElement) || !target.matches(':focus-visible')) return
  const cell = target.closest('td, th')
  if (!cell || cell.classList.contains('sticky-col') || cell.classList.contains('sticky-header-cell')) return
  const box = wrapper.getBoundingClientRect()
  const rect = target.getBoundingClientRect()
  const insets = freezeInsets.value
  const left = box.left + insets.left
  const right = box.left + wrapper.clientWidth - insets.right
  if (rect.left < left) wrapper.scrollLeft -= left - rect.left + REVEAL_GAP
  else if (rect.right > right) wrapper.scrollLeft += Math.min(rect.right - right + REVEAL_GAP, rect.left - left)
  const top = box.top + insets.top
  const bottom = box.top + wrapper.clientHeight
  if (rect.top < top) wrapper.scrollTop -= top - rect.top + REVEAL_GAP
  else if (rect.bottom > bottom) wrapper.scrollTop += rect.bottom - bottom + REVEAL_GAP
}

/*
 * A phone's frozen identity (round 18 fix pass, R-render #5, #11): a wrapped identity may take up to min(60vw, 260px)
 * (the styles); where even that leaves a value on more than two lines, or a piece that cannot break makes the track
 * wider than that, freezing it would make the rows tall or cover the other columns, so the identity scrolls with the
 * table instead (dt-id-scrolls: the column keeps its place in the table,
 * only its frozen offset goes). Read with the scroll check (after layout); the class moves nothing it reads.
 */
const measureIdentity = (wrapper: HTMLElement) => {
  let scrolls = false
  if (!wideLayout() && props.stickyFirstColumn) {
    // Too wide to freeze (re-check #1: one unbreakable 62-character e-mail made a 650px frozen track that covered every
    // other column, even at the end of the scroll): wider than its cap (the styles' min(60vw, 260px)) plus its padding.
    const cap = Math.min((typeof window === 'undefined' ? 0 : window.innerWidth) * 0.6, 260) + 48
    for (const cell of wrapper.querySelectorAll<HTMLElement>(':scope > table > tbody > tr > :is(td.sticky-col-left, td.sticky-col-left-second)')) {
      if (cap > 48 && cell.getBoundingClientRect().width > cap) {
        scrolls = true
        break
      }
    }
    const boxes = scrolls ? [] : wrapper.querySelectorAll<HTMLElement>(':scope > table > tbody > tr > :is(td.sticky-col-left, td.sticky-col-left-second) > .dt-wrap')
    let line = 0
    for (const box of boxes) {
      const texts = box.querySelectorAll<HTMLElement>('.bt')
      for (const el of texts.length ? Array.from(texts) : [box]) {
        if (!line) {
          const style = getComputedStyle(el)
          line = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 14) * 1.4
        }
        if (el.getBoundingClientRect().height > 2 * line + 2) {
          scrolls = true
          break
        }
      }
      if (scrolls) break
    }
  }
  if (scrolls !== wrapper.classList.contains('dt-id-scrolls')) wrapper.classList.toggle('dt-id-scrolls', scrolls)
}

// 检查是否可滚动
/** The visible width last written (--dt-view-w): written again only when it changes (round 19). */
let viewWidth = -1
const checkScrollable = () => {
  const wrapper = tableWrapperRef.value
  if (!wrapper) return
  // The visible width, for the frozen identity column's cap from 1024px (see the styles).
  const width = wrapper.clientWidth
  if (width !== viewWidth) {
    viewWidth = width
    wrapper.style.setProperty('--dt-view-w', `${width}px`)
  }
  // Round 20: the table's own width, not the box's scrollWidth. The frozen columns' edge shades this class switches on
  // stick out past a table that fits (a page that scrolls as a whole does not clip its table's box), and scrollWidth
  // counts them: the class kept itself on after a moment's overflow, shading a table that does not scroll. A table not
  // laid out (no width) falls back to the box's scrollWidth. A box drawn scaled (a dialog's entrance at 0.98: its drawn
  // width differs from its laid-out offsetWidth) reads its layout as before, scrollWidth against clientWidth: the drawn
  // table would read narrower than the box it overflows, and the transform ending reports no resize to correct it.
  if (Math.abs(wrapper.getBoundingClientRect().width - wrapper.offsetWidth) > 1) isScrollable.value = wrapper.scrollWidth > width
  else {
    const tableWidth = wrapper.querySelector<HTMLElement>(':scope > table')?.getBoundingClientRect().width
    isScrollable.value = (tableWidth || wrapper.scrollWidth) - width > 0.5
  }
  measureIdentity(wrapper)
  measureFreeze(wrapper)
}

// 监听尺寸变化
let resizeObserver: ResizeObserver | null = null
let resizeHandler: (() => void) | null = null
let bodyObserver: MutationObserver | null = null
let stopFontWatch: (() => void) | null = null

/**
 * The sticky header's own height (both rows of a grouped header) as --table-head-h on the scroll box, which keeps
 * that much at its top out of reach of focus scrolling and scrollIntoView (scroll-padding-top). Read when the header
 * resizes, never per frame.
 */
const measureHead = () => {
  const wrapper = tableWrapperRef.value
  const head = wrapper?.querySelector<HTMLElement>(':scope > table > thead')
  if (wrapper && head) wrapper.style.setProperty('--table-head-h', `${head.getBoundingClientRect().height}px`)
}

/*
 * Round 18 (G2, the owner's choice 乙): every data column is as wide as its content, header included (from 768px its
 * header cell is 1px wide in the table's sizing, so the column is its widest cell). The room the columns leave goes to
 * the blank before the actions (.dt-filler: the one column without a width, so the browser gives it all of the excess),
 * except what goes first to the gaps between data columns: evenly, at most GAP_MAX each, as extra side padding on the
 * data cells (--dt-gap-half a side; the first and last cells keep their insets). The gap is worked out from what the
 * layout already shows — the room is the blank plus the gaps now applied — so it is the same answer however often it is
 * read: applying it changes only the cells' padding and the blank's width, neither of which is observed, and the table
 * keeps its width, so nothing reports back and a live table's refresh moves nothing. When the content is wider than the
 * box there is no extra gap and no blank: the table scrolls sideways as before. A phone keeps its layout (no gap).
 */
const GAP_MAX = 40
let gapExtra = 0
/** The last fit changed a boost or the gap (round 19): the header cells' resizes that follow are its own echo. */
let fitWrote = false
const wideLayout = () => typeof window === 'undefined' || typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 768px)').matches
const setGap = (wrapper: HTMLElement, next: number) => {
  if (next === gapExtra) return
  gapExtra = next
  fitWrote = true
  wrapper.style.setProperty('--dt-gap-half', `${next / 2}px`)
}
/*
 * Round 18 (the owner: a column is as wide as its content; whitespace "reasonable, not exaggerated"): a column that may
 * wrap (Column.wrap) wraps only when the table has no room for it. Before any extra gap, the room first widens the
 * wrapped columns to their one-line width (--dt-boost-<i> on the wrap box's cap), the smallest need first and only
 * whole (a column a little wider but still wrapped gains nothing); then the gaps, then the blank.
 */
let boostApplied: number[] = []
const setBoosts = (wrapper: HTMLElement, next: number[]) => {
  const count = Math.max(next.length, boostApplied.length)
  for (let i = 0; i < count; i++) {
    const value = next[i] ?? 0
    if (value === (boostApplied[i] ?? 0)) continue
    fitWrote = true
    if (value > 0) wrapper.style.setProperty(`--dt-boost-${i}`, `${value}px`)
    else wrapper.style.removeProperty(`--dt-boost-${i}`)
  }
  boostApplied = next
}

/*
 * Round 19 (P1): a wrapped column's one-line need without touching the live table. Until round 18 it was read by
 * switching the whole table to one line and back (.dt-measure: two or more layouts of every row, about a second per
 * refresh of the usage list at 4× CPU). Now each wrap box's one-line width is read from a copy of it in the probe
 * (.dt-probe: a hidden, contained table inside the box, so the copy keeps the cell's font and the page's cell rules
 * while laying it out lays out nothing else), and only for content the table has not measured yet. Widths are kept by
 * what a box renders (its text and element count — never the row's raw field, which a cell may render from nested
 * values, maps and the locale) and per row, so a column's need is its widest row now on the page: it shrinks when that
 * row leaves, and a refresh whose rows render what was already measured reads nothing at all.
 */
type WrapWidth = { sig: string; width: number }
/** One-line widths by column key, then by rendered content. */
const widthsBySig = new Map<string, Map<string, number>>()
/** Each row's wrap cells (by row key, then column key): what they render and its one-line width. */
const rowWraps = new Map<string, Map<string, WrapWidth>>()
/** Rows whose wrap cells changed since the last measure (the body's MutationObserver), or every row. */
const dirtyRows = new Set<HTMLElement>()
let allRowsDirty = true
const probeRef = ref<HTMLElement | null>(null)
/** A cap on the content kept per column (a long-lived log page sees new content on every refresh). */
const SIG_CACHE_MAX = 2000

const wrapSignature = (box: HTMLElement) => `${box.getElementsByTagName('*').length}\u0001${box.textContent ?? ''}`

const resetWidths = () => {
  widthsBySig.clear()
  rowWraps.clear()
  dirtyRows.clear()
  allRowsDirty = true
}

/**
 * The one-line widths of the given wrap boxes, read from copies laid out together in the probe: one row of cells with
 * the columns' own cell classes, each copy uncapped and on one line (what .dt-measure did to the live boxes). The probe
 * is emptied again before returning.
 */
const probeWidths = (items: Array<{ box: HTMLElement; col: number }>): number[] => {
  const probe = probeRef.value
  if (!probe || !items.length) return items.map(() => 0)
  trace('probes')
  const row = document.createElement('tr')
  const copies = items.map(({ box, col }) => {
    const cell = document.createElement('td')
    cell.className = cellClasses.value[col] ?? ''
    const copy = box.cloneNode(true) as HTMLElement
    copy.style.maxWidth = 'none'
    copy.style.whiteSpace = 'nowrap'
    cell.appendChild(copy)
    row.appendChild(cell)
    return copy
  })
  const table = document.createElement('table')
  table.appendChild(document.createElement('tbody')).appendChild(row)
  probe.appendChild(table)
  const widths = copies.map((copy) => copy.getBoundingClientRect().width)
  probe.replaceChildren()
  return widths
}

/**
 * Brings the rows' wrap widths up to date with what the changed rows now render (every row after a change of columns,
 * fonts or zoom). Below 768px nothing is boosted: the rows wait, all of them, for a wide layout.
 */
const measureWrapped = (wrapper: HTMLElement) => {
  const boxes = wrapBoxes.value
  if (!boxes.some(Boolean) || !wideLayout()) {
    dirtyRows.clear()
    allRowsDirty = true
    return
  }
  const rows = allRowsDirty
    ? Array.from(wrapper.querySelectorAll<HTMLElement>(':scope > table > tbody > tr[data-row-id]'))
    : Array.from(dirtyRows)
  allRowsDirty = false
  dirtyRows.clear()
  const columns = props.columns
  const missing = new Map<string, { box: HTMLElement; col: number; key: string; sig: string; cells: Array<Map<string, WrapWidth>> }>()
  for (const tr of rows) {
    const id = tr.dataset.rowId
    if (id === undefined || !tr.isConnected) continue
    let cells = rowWraps.get(id)
    if (!cells) rowWraps.set(id, (cells = new Map()))
    for (const box of tr.querySelectorAll<HTMLElement>(':scope > td > .dt-wrap[data-wcol]')) {
      const col = Number(box.dataset.wcol)
      const key = columns[col]?.key
      if (key === undefined || !boxes[col]) continue
      const sig = wrapSignature(box)
      if (cells.get(key)?.sig === sig) continue
      const known = widthsBySig.get(key)?.get(sig)
      if (known !== undefined) {
        cells.set(key, { sig, width: known })
        continue
      }
      // One copy per distinct content: the same e-mail on many rows is measured once.
      const at = `${key}\u0000${sig}`
      const wanted = missing.get(at)
      if (wanted) wanted.cells.push(cells)
      else missing.set(at, { box, col, key, sig, cells: [cells] })
    }
  }
  if (!missing.size) return
  const items = [...missing.values()]
  const widths = probeWidths(items)
  items.forEach((item, i) => {
    let known = widthsBySig.get(item.key)
    if (!known) widthsBySig.set(item.key, (known = new Map()))
    if (known.size >= SIG_CACHE_MAX) known.clear()
    known.set(item.sig, widths[i])
    for (const cells of item.cells) cells.set(item.key, { sig: item.sig, width: widths[i] })
  })
}

/** Each wrapped column's need beyond its cap to show its widest row on one line, smallest first. */
const wrapNeeds = (): Array<{ col: number; need: number }> => {
  const needs: Array<{ col: number; need: number }> = []
  wrapBoxes.value.forEach((box, col) => {
    if (!box) return
    const key = props.columns[col].key
    let widest = 0
    for (const cells of rowWraps.values()) {
      const width = cells.get(key)?.width ?? 0
      if (width > widest) widest = width
    }
    const need = Math.ceil(widest - box.cap)
    if (need > 0) needs.push({ col, need })
  })
  return needs.sort((a, b) => a.need - b.need || a.col - b.col)
}

let lastFitWidth = 0
const fitGaps = () => {
  const wrapper = tableWrapperRef.value
  if (!wrapper) return
  trace('fits')
  if (userScrolling()) trace('fitsWhileScrolling')
  const gaps = dataGapCount.value
  const table = wrapper.querySelector<HTMLElement>(':scope > table')
  const filler = wrapper.querySelector<HTMLElement>(':scope > table > thead > tr > th.dt-filler')
  // No rows yet (the skeleton, the empty state): no gap. Worked out from the header alone it would be the cap, and the
  // first rows would arrive into it wider than the box for a frame (a list desk then left its page mode for good).
  // A page that lays its table out itself (table-layout: fixed and widths of its own: the accounts page) keeps it: the
  // blank takes nothing there (in a fixed layout it would share the room with the page's own auto column) and no gap.
  const fixedLayout = !!table && getComputedStyle(table).tableLayout === 'fixed'
  if (fixedLayout !== wrapper.classList.contains('dt-fixed-layout')) wrapper.classList.toggle('dt-fixed-layout', fixedLayout)
  // A lone data column (or one beside the frozen actions) has no gap to share but still gets its one-line room.
  if (!table || !filler || fixedLayout || !hasRows.value || !wideLayout()) {
    setBoosts(wrapper, [])
    return setGap(wrapper, 0)
  }
  const needs = wrapNeeds()
  const tableWidth = table.getBoundingClientRect().width
  const boxWidth = wrapper.clientWidth
  const shrank = boxWidth < lastFitWidth
  lastFitWidth = boxWidth
  if (shrank && tableWidth > boxWidth + 0.5 && boostApplied.some(Boolean)) {
    // Round 19: after a shrink the old caps and gaps can take less space than their nominal widths. Release them
    // before paint, then distribute the actual remaining room from the unboosted layout in the next report.
    setBoosts(wrapper, [])
    setGap(wrapper, 0)
    scheduleFit()
    return
  }
  // What the columns need without any extra gap or one-line room: the table less its blank, the gaps and what the
  // boosts add now (round 19: a boost adds only what its column's content still takes beyond the cap, so a boost left
  // from a longer value that has since gone counts for what the column uses, not for all of it).
  const needOf = new Map(needs.map(({ col, need }) => [col, need]))
  const boosted = boostApplied.reduce((sum, value, col) => sum + Math.min(value || 0, needOf.get(col) ?? 0), 0)
  const need = tableWidth - filler.getBoundingClientRect().width - gaps * gapExtra - boosted
  // The room: the box's width (the table's own while it fits: the box's to the fraction).
  let spare = Math.min(tableWidth, boxWidth) - need
  const nextBoosts: number[] = []
  for (const { col, need: more } of needs) {
    if (more > spare) break
    nextBoosts[col] = more
    spare -= more
  }
  setBoosts(wrapper, nextBoosts)
  if (!(spare > 0) || gaps <= 0) return setGap(wrapper, 0)
  const next = Math.min(GAP_MAX, Math.floor((spare / gaps) * 2) / 2)
  // Half a pixel either way is the same gap: a rounding in the layout does not move every column.
  if (Math.abs(next - gapExtra) <= 0.5 && gaps * gapExtra <= spare + 0.01) return
  setGap(wrapper, next)
}

/*
 * Round 19 (P1): when the table fits. The fit's inputs are the box's width, the layout (wide or a phone, fixed or
 * not), the columns and what the wrapped columns render; a refresh that changes none of them fits nothing, and nothing
 * is read in the frame new rows arrive in before that frame's own layout. Every fit runs in the ResizeObserver's
 * callback for the box, after the browser has laid the frame out: its reads force no layout, and its writes (the
 * boosts and the gap) are laid out once, before the frame is painted, at the box's depth, so every observed element
 * below reports in the same frame. A change noticed elsewhere (new content, the columns, a header cell's own width)
 * observes the box again, which makes the observer report it after the next layout ("kick"). The observer ignores a
 * change of height (rows in or out, a row growing), and a header cell's resize that follows the fit's own writes.
 * While the reader scrolls, a fit waits for the scroll to end; the first fit with rows never waits.
 */
let fitPending = false
let fitHasRows = false
let inObserver = false
let kickFrame = 0
let echoFrame = 0
let cancelIdleFit: (() => void) | null = null
let lastWide: boolean | null = null
let lastRatio = 0

const runFit = (wrapper: HTMLElement) => {
  fitPending = false
  measureWrapped(wrapper)
  fitWrote = false
  fitGaps()
  fitHasRows = hasRows.value
  if (fitWrote && !echoFrame && typeof requestAnimationFrame !== 'undefined') {
    echoFrame = requestAnimationFrame(() => {
      echoFrame = 0
      fitWrote = false
    })
  }
}

const kick = () => {
  const wrapper = tableWrapperRef.value
  if (!wrapper) return
  if (!resizeObserver || inObserver) {
    // No observer (an old browser): the next frame. Inside the observer's own callback a new observation would only
    // report a frame later anyway (and count as skipped): ask in the next frame.
    if (!kickFrame && typeof requestAnimationFrame !== 'undefined') {
      kickFrame = requestAnimationFrame(() => {
        kickFrame = 0
        if (resizeObserver) kick()
        else if (tableWrapperRef.value) {
          runFit(tableWrapperRef.value)
          checkScrollable()
        }
      })
    }
    return
  }
  resizeObserver.unobserve(wrapper)
  resizeObserver.observe(wrapper)
}

/** Something the fit reads may have changed: fit after the next layout, or once the reader stops scrolling. */
const scheduleFit = () => {
  fitPending = true
  if (cancelIdleFit) return
  if ((!fitHasRows && hasRows.value) || !userScrolling()) return kick()
  cancelIdleFit = whenScrollIdle(() => {
    cancelIdleFit = null
    kick()
  })
}

const cancelFit = () => {
  cancelIdleFit?.()
  cancelIdleFit = null
  if (kickFrame) cancelAnimationFrame(kickFrame)
  if (echoFrame) cancelAnimationFrame(echoFrame)
  kickFrame = 0
  echoFrame = 0
}

/** An observed element's width from its entry; NaN when the entry carries no size (a change, to be safe). */
const lastWidths = new WeakMap<Element, number>()
const widthMoved = (entry: ResizeObserverEntry) => {
  const width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect?.width
  if (width === undefined || Number.isNaN(width)) return true
  const before = lastWidths.get(entry.target)
  lastWidths.set(entry.target, width)
  return before === undefined || Math.abs(width - before) > 0.25
}

const onTableResize = (entries: readonly ResizeObserverEntry[]) => {
  const wrapper = tableWrapperRef.value
  if (!wrapper) return
  inObserver = true
  try {
    const head = wrapper.querySelector(':scope > table > thead')
    let atBox = false
    let boxMoved = false
    let cellsMoved = false
    let headMoved = false
    for (const entry of entries) {
      if (entry.target === wrapper) {
        atBox = true
        if (widthMoved(entry)) boxMoved = true
      } else if (entry.target === head) headMoved = true
      else if (widthMoved(entry)) cellsMoved = true
    }
    if (atBox) {
      const wide = wideLayout()
      if (wide !== lastWide) {
        lastWide = wide
        boxMoved = true
      }
      // A zoom renders text at another size: its one-line widths are measured again.
      const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
      if (ratio !== lastRatio) {
        if (lastRatio) resetWidths()
        lastRatio = ratio
        boxMoved = true
      }
    }
    // A header cell that changed width on its own (a wider value in a column that does not wrap) changes the room;
    // the cells' resizes right after the fit's own writes do not.
    if (cellsMoved && !fitWrote) fitPending = true
    let fitted = false
    if (atBox && (boxMoved || fitPending)) {
      if ((!fitHasRows && hasRows.value) || !userScrolling()) {
        runFit(wrapper)
        fitted = true
      } else scheduleFit()
    } else if (fitPending) scheduleFit()
    if (headMoved) measureHead()
    if (boxMoved || cellsMoved || headMoved || fitted) checkScrollable()
  } finally {
    inObserver = false
  }
}

/*
 * What the rows render changed (the body's MutationObserver, only while a column wraps): new rows, and rows whose wrap
 * boxes changed (a value edited in place, a cell's own component updating). Rows that leave take their widths with
 * them (rowIdentityKeys).
 */
const onBodyMutations = (records: MutationRecord[]) => {
  const body = bodyRef.value
  let changed = false
  for (const record of records) {
    const node = record.target
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement
    if (!el) continue
    if (el === body) {
      record.addedNodes.forEach((added) => {
        if (added instanceof HTMLElement && added.dataset.rowId !== undefined) {
          dirtyRows.add(added)
          changed = true
        }
      })
      continue
    }
    const tr = (el.closest('.dt-wrap') ?? (record.type === 'childList' && el.tagName === 'TR' ? el : null))?.closest<HTMLElement>('tr[data-row-id]')
    if (tr && tr.parentElement === body) {
      dirtyRows.add(tr)
      changed = true
    }
  }
  if (changed) scheduleFit()
}
const watchBody = (on: boolean) => {
  bodyObserver?.disconnect()
  bodyObserver = null
  const body = bodyRef.value
  if (!on || !body || typeof MutationObserver === 'undefined') return
  bodyObserver = new MutationObserver(onBodyMutations)
  bodyObserver.observe(body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] })
}

const detachTableTracking = () => {
  resizeObserver?.disconnect()
  resizeObserver = null
  bodyObserver?.disconnect()
  bodyObserver = null
  stopFontWatch?.()
  stopFontWatch = null
  cancelFit()
  if (resizeHandler) {
    window.removeEventListener('resize', resizeHandler)
    resizeHandler = null
  }
}

const attachTableTracking = () => {
  const wrapper = tableWrapperRef.value
  if (!wrapper) return
  watchBody(wrapBoxes.value.some(Boolean))
  // Web fonts arriving (or a font setting) change the text's widths: measure the wrapped content again.
  const fonts = typeof document === 'undefined' ? undefined : document.fonts
  if (fonts && typeof fonts.addEventListener === 'function') {
    const onFonts = () => {
      resetWidths()
      scheduleFit()
    }
    fonts.addEventListener('loadingdone', onFonts)
    stopFontWatch = () => fonts.removeEventListener('loadingdone', onFonts)
  }
  if (typeof ResizeObserver !== 'undefined') {
    // The observer's first report (after the first layout, before the first paint) makes the first fit.
    const head = wrapper.querySelector(':scope > table > thead')
    resizeObserver = new ResizeObserver(onTableResize)
    resizeObserver.observe(wrapper)
    // The table too: a page may narrow its columns after the wrapper's resize (the accounts page recomputes its column
    // widths from the new width), and only the table's own size change tells that it no longer scrolls sideways.
    const table = wrapper.querySelector(':scope > table')
    if (table) resizeObserver.observe(table)
    if (head) resizeObserver.observe(head)
    observeHeaderCells()
  } else {
    // 降级方案：不支持 ResizeObserver 时使用 window resize
    runFit(wrapper)
    checkScrollable()
    measureHead()
    resizeHandler = () => {
      runFit(wrapper)
      checkScrollable()
      measureHead()
    }
    window.addEventListener('resize', resizeHandler)
  }
}

onUnmounted(() => {
  detachTableTracking()
})

interface Props {
  /**
   * The table's name for a screen reader (mobile list plan): the scroll area is a named region, and while it scrolls
   * sideways it takes keyboard focus, so the arrow keys can scroll it.
   */
  scrollLabel?: string
  columns: Column[]
  data: any[]
  loading?: boolean
  stickyFirstColumn?: boolean
  stickyActionsColumn?: boolean
  /**
   * Kept for the pages that still pass them; they change nothing. The table used to open its actions column for a
   * measure on every resize and close it again (two renders of every row, round 11 F1), and nothing read the result.
   */
  expandableActions?: boolean
  actionsCount?: number
  rowKey?: string | ((row: any) => string | number)
  /**
   * Default sort configuration (only applied when there is no persisted sort state)
   */
  defaultSortKey?: string
  defaultSortOrder?: 'asc' | 'desc'
  /**
   * The page's own sort (server-side sorting, mobile list plan): the headers show it and the table keeps no sort of its
   * own, so hiding the sorted column (another width's columns) changes no request, no stored preference and no other
   * header; the column shows its arrow again when it is back. A header click still emits `sort` and stores the choice.
   */
  sort?: { key: string; order: 'asc' | 'desc' } | null
  /**
   * Persist sort state (key + order) to localStorage using this key.
   * If provided, DataTable will load the stored sort state on mount.
   */
  sortStorageKey?: string
  /**
   * Enable server-side sorting mode. When true, clicking sort headers
   * will emit 'sort' events instead of performing client-side sorting.
   */
  serverSideSort?: boolean
  /** Emit 'rowClick' on a row click and show pointer cursor (interactive cells should @click.stop) */
  clickableRows?: boolean
  /** Estimated row height in px for the virtualizer (default 56) */
  estimateRowHeight?: number
  /**
   * Classes for the <thead>: a page's own header states (stuck under the bar). Put there rather than on an ancestor of
   * the rows, whose every class change restyles all of them.
   */
  headClass?: unknown
  /** Number of rows to render beyond the visible area (default 5) */
  overscan?: number
  /**
   * Only virtualize when the row count exceeds this threshold (default 100).
   * Smaller lists render in full, avoiding the scroll-compensation jank caused by
   * estimated-vs-actual row heights when rows have variable height.
   */
  virtualizeThreshold?: number
  /** Enable controlled row selection. Stable row keys are strongly recommended. */
  selectable?: boolean
  /** Restrict row and current-page selection; omitted means every row is selectable. */
  rowSelectable?: (row: any) => boolean
  /** Selected row keys. Keys outside the current data page are preserved. */
  selectedKeys?: Array<string | number>
  /** Accessible label for a row selection checkbox. */
  selectionLabel?: string | ((row: any) => string)
  /**
   * Extra classes for a row (for example dimming a row that is transitioning or no longer matches the filter). A row
   * calls it in its own render, so only rows whose answer changes re-render. Pass a
   * stable function defined once in setup: an inline arrow in the template is a new function on every render of the
   * parent and re-renders every row.
   */
  rowClass?: (row: any, index: number) => unknown
  /**
   * The rows on screen are about to be replaced (a live page's new page, sort or filter on its way): the body dims as a
   * whole, one inline opacity (round 11, F1). Not a class on the rows or an ancestor: either restyled every cell, and a
   * flag read in each row's render re-rendered every row.
   */
  dimmed?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  sort: undefined,
  loading: false,
  stickyFirstColumn: true,
  stickyActionsColumn: true,
  defaultSortOrder: 'asc',
  serverSideSort: false,
  selectable: false,
  selectedKeys: () => []
})

/**
 * Where rows may be windowed: only inside a bounded table region, at every width (TablePageLayout's one decision,
 * useTableRegion); a table outside it, or while the page scrolls, renders every row.
 */
const tableRegion = inject(TABLE_REGION_KEY, null)
const windowedHere = computed(() => tableRegion?.value === true)

const DIMMED_BODY = { opacity: 0.6 }

// A reload keeps the rows it already has (same DOM nodes, same scroll position) and shows a thin progress bar; the
// skeleton is only for a load with nothing on screen yet. The table stays clickable throughout (no inert).
const hasRows = computed(() => (props.data?.length ?? 0) > 0)
const showSkeleton = computed(() => props.loading && !hasRows.value)
const refreshing = computed(() => props.loading && hasRows.value)

// The swap (round 11, S-08 / S-20): when the rows that arrive are a new result (another page, filter or order) the
// body fades in from .5 over 180ms, once, as a block; rows refreshed in place, or one coming in or going, change only
// themselves. Opacity only (the rows are laid out at once, the scroll position and the bars stay put).
const bodyRef = ref<HTMLElement | null>(null)
let shownKeys: string[] = []
const keysOf = (rows: readonly any[] | null | undefined) => (rows ?? []).map((row, i) => String(resolveRowKey(row, i)))
onMounted(() => {
  shownKeys = keysOf(props.data)
})
watch(
  () => props.data,
  (rows) => {
    const keys = keysOf(rows)
    const before = shownKeys
    shownKeys = keys
    const body = bodyRef.value
    if (!body || !isNewResult(before, keys) || !motionAllowed() || typeof body.animate !== 'function') return
    body.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' })
  },
  { flush: 'post' }
)

const sortKey = ref<string>('')
const sortOrder = ref<'asc' | 'desc'>('asc')

type PersistedSortState = {
  key: string
  order: 'asc' | 'desc'
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base'
})

const getSortableKeys = () => {
  const keys = new Set<string>()
  for (const col of props.columns) {
    if (col.sortable) keys.add(col.key)
  }
  return keys
}

const normalizeSortKey = (candidate: string) => {
  if (!candidate) return ''
  const sortableKeys = getSortableKeys()
  return sortableKeys.has(candidate) ? candidate : ''
}

const normalizeSortOrder = (candidate: any): 'asc' | 'desc' => {
  return candidate === 'desc' ? 'desc' : 'asc'
}

const readPersistedSortState = (): PersistedSortState | null => {
  if (!props.sortStorageKey) return null
  try {
    const raw = localStorage.getItem(props.sortStorageKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedSortState>
    const key = normalizeSortKey(typeof parsed.key === 'string' ? parsed.key : '')
    if (!key) return null
    return { key, order: normalizeSortOrder(parsed.order) }
  } catch (e) {
    console.error('[DataTable] Failed to read persisted sort state:', e)
    return null
  }
}

const writePersistedSortState = (state: PersistedSortState) => {
  if (!props.sortStorageKey) return
  try {
    localStorage.setItem(props.sortStorageKey, JSON.stringify(state))
  } catch (e) {
    console.error('[DataTable] Failed to persist sort state:', e)
  }
}

const resolveInitialSortState = (): PersistedSortState | null => {
  const persisted = readPersistedSortState()
  if (persisted) return persisted

  const key = normalizeSortKey(props.defaultSortKey || '')
  if (!key) return null
  return { key, order: normalizeSortOrder(props.defaultSortOrder) }
}

const applySortState = (state: PersistedSortState | null) => {
  if (!state) return
  sortKey.value = state.key
  sortOrder.value = state.order
}

const getSortIndicatorClass = (key: string, order: 'asc' | 'desc') => {
  return sortKey.value === key && sortOrder.value === order
    ? 'text-primary-600 dark:text-primary-400'
    : 'text-fg-muted opacity-50 transition-colors'
}

const getColumnAriaSort = (key: string) => {
  if (sortKey.value !== key) return 'none'
  return sortOrder.value === 'asc' ? 'ascending' : 'descending'
}

/*
 * Round 18 (G3): one alignment per column. `align` says it; without it the column's classes do (text-right /
 * text-center in `class`, then in `headerClass`: until round 18 only `class` moved the header's inner row, so a column
 * that set only headerClass had its label stuck on the left). The header cell, its inner row and the body cells follow it.
 */
type Align = 'left' | 'right' | 'center'
const ALIGN_TEXT: Record<Align, string> = { left: 'text-left', right: 'text-right', center: 'text-center' }
const ALIGN_JUSTIFY: Record<Align, string> = { left: 'justify-start', right: 'justify-end', center: 'justify-center' }
const classAlign = (className: string | undefined): Align | null => {
  if (!className) return null
  if (className.includes('text-center')) return 'center'
  if (className.includes('text-right')) return 'right'
  return null
}
/** A former flex actions column (its name over its buttons at the row's end) without an alignment of its own. */
const legacyActionsAlign = (column: Column): Align | null => (column.flex && column.key === 'actions' && !classAlign(column.class) ? 'right' : null)
const headAlign = (column: Column): Align =>
  column.align ?? classAlign(column.class) ?? classAlign(column.headerClass) ?? legacyActionsAlign(column) ?? 'left'
/** The body cells' alignment class: `align` (or the former flex actions'); a column's `class` carries its own. */
const cellAlignClass = (column: Column) => {
  const align = column.align ?? legacyActionsAlign(column)
  return align ? ALIGN_TEXT[align] : ''
}

const isNullishOrEmpty = (value: any) => value === null || value === undefined || value === ''

const toFiniteNumberOrNull = (value: any): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    const n = Number(trimmed)
    return Number.isFinite(n) ? n : null
  }
  return null
}

const toSortableString = (value: any): string => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString()
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

const compareSortValues = (a: any, b: any): number => {
  const aEmpty = isNullishOrEmpty(a)
  const bEmpty = isNullishOrEmpty(b)
  if (aEmpty && bEmpty) return 0
  if (aEmpty) return 1
  if (bEmpty) return -1

  const aNum = toFiniteNumberOrNull(a)
  const bNum = toFiniteNumberOrNull(b)
  if (aNum !== null && bNum !== null) {
    if (aNum === bNum) return 0
    return aNum < bNum ? -1 : 1
  }

  const aStr = toSortableString(a)
  const bStr = toSortableString(b)
  const res = collator.compare(aStr, bStr)
  if (res === 0) return 0
  return res < 0 ? -1 : 1
}
const resolveStableRowKey = (row: any): string | number | undefined => {
  if (typeof props.rowKey === 'function') {
    const key = props.rowKey(row)
    return key ?? undefined
  }
  if (typeof props.rowKey === 'string' && props.rowKey) {
    const key = row?.[props.rowKey]
    return key ?? undefined
  }
  const key = row?.id
  return key ?? undefined
}

const resolveRowKey = (row: any, index: number) => resolveStableRowKey(row) ?? index

// Header rows: one row, or two when some columns share a group header (the group cell spans them, other columns
// span both rows).
type HeaderCell =
  | { kind: 'column'; key: string; column: Column; index: number; rowspan: number }
  | { kind: 'group'; key: string; group: string; span: number }
const headerRows = computed<HeaderCell[][]>(() => {
  const columns = props.columns
  if (!columns.some((column) => column.group)) {
    return [columns.map((column, index) => ({ kind: 'column' as const, key: column.key, column, index, rowspan: 1 }))]
  }
  const top: HeaderCell[] = []
  const bottom: HeaderCell[] = []
  columns.forEach((column, index) => {
    if (!column.group) {
      top.push({ kind: 'column', key: column.key, column, index, rowspan: 2 })
      return
    }
    bottom.push({ kind: 'column', key: column.key, column, index, rowspan: 1 })
    if (columns[index - 1]?.group === column.group) return
    let span = 1
    while (columns[index + span]?.group === column.group) span++
    top.push({ kind: 'group', key: `group:${column.group}:${index}`, group: column.group, span })
  })
  return [top, bottom]
})
const columnsSignature = computed(() =>
  props.columns.map((column) => `${column.key}:${column.sortable ? '1' : '0'}`).join('|')
)

/**
 * The header's column cells, every row of a grouped header (round 18: the frozen ones were looked for in its first row
 * only, where a grouped frozen column has none): a column that changes width without the table changing size moves
 * the frozen edges, and changes the room left for the gaps (fitGaps). Their content boxes are observed, which the gaps
 * (padding) never change, so applying a gap reports nothing back. Cells no longer in the header are let go.
 */
const observedHeads = new Set<Element>()
const observeHeaderCells = () => {
  const observer = resizeObserver
  const head = tableWrapperRef.value?.querySelector(':scope > table > thead')
  if (!observer || !head) return
  for (const th of observedHeads) {
    if (th.isConnected && head.contains(th)) continue
    observer.unobserve(th)
    observedHeads.delete(th)
  }
  head.querySelectorAll(':scope > tr > th.dt-col, :scope > tr > th.dt-select').forEach((th) => {
    if (observedHeads.has(th)) return
    observedHeads.add(th)
    observer.observe(th)
  })
}

// The table's size tracking (sideways scroll, the frozen edges, the header's height), from its first render.
onMounted(attachTableTracking)

// 数据/列变化时重新检查滚动状态
// The sideways scroll is read in the ResizeObserver's callback only (after layout, no forced reflow): new rows or
// columns resize the table, and newly observed frozen cells report at once. Reading scrollWidth here, right after the
// rows change, made a full-page table lay out twice per filter switch.
// Round 19 (P1): another set of columns is measured again, all its rows; the first rows (or none left) fit again too.
// Rows coming and going otherwise fit only through what they change (onBodyMutations, rowIdentityKeys, a header cell).
watch(
  [() => props.data.length, columnsSignature],
  async ([length, columns], [lengthBefore, columnsBefore]) => {
    await nextTick()
    if (resizeObserver) observeHeaderCells()
    if (columns !== columnsBefore) allRowsDirty = true
    if (columns !== columnsBefore || (length > 0) !== (lengthBefore > 0) || !resizeObserver) scheduleFit()
  },
  { flush: 'post' }
)

const handleSort = (key: string) => {
  scrollToTop()
  let newOrder: 'asc' | 'desc' = 'asc'
  if (sortKey.value === key) {
    newOrder = sortOrder.value === 'asc' ? 'desc' : 'asc'
  }

  // A page that owns the sort only hears the choice: the arrows and aria-sort follow the sort it passes back, and the
  // choice is stored once it does (it may wait, or refuse).
  if (pageOwnsSort.value) {
    requestedSort = { key, order: newOrder }
    emit('sort', key, newOrder)
    return
  }
  // A header click is the user's choice: the one place the sort is stored.
  writePersistedSortState({ key, order: newOrder })
  if (props.serverSideSort) {
    // Server-side sort mode: emit event and update internal state for UI feedback
    sortKey.value = key
    sortOrder.value = newOrder
    emit('sort', key, newOrder)
  } else {
    // Client-side sort mode: just update internal state
    sortKey.value = key
    sortOrder.value = newOrder
  }
}

const sortedData = computed(() => {
  // Server-side sort mode: return data as-is (server handles sorting)
  if (props.serverSideSort || !sortKey.value || !props.data) return props.data

  const key = sortKey.value
  const order = sortOrder.value

  // Stable sort (tie-break with original index) to avoid jitter when values are equal.
  return props.data
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const cmp = compareSortValues(a.row?.[key], b.row?.[key])
      if (cmp !== 0) return order === 'asc' ? cmp : -cmp
      return a.index - b.index
    })
    .map(item => item.row)
})

// The columns, the built-in check box column and the blank (round 18, G2).
const tableColumnCount = computed(() => props.columns.length + (props.selectable ? 1 : 0) + 1)
const selectedKeySet = computed(() => new Set(props.selectedKeys))
const isRowSelectable = (row: any) => props.rowSelectable?.(row) ?? true
const visibleRowKeys = computed(() =>
  (sortedData.value ?? []).flatMap((row, index) => isRowSelectable(row) ? [resolveRowKey(row, index)] : [])
)
const allVisibleSelected = computed(() =>
  visibleRowKeys.value.length > 0
  && visibleRowKeys.value.every((key) => selectedKeySet.value.has(key))
)
const someVisibleSelected = computed(() => {
  if (allVisibleSelected.value) return false
  return visibleRowKeys.value.some((key) => selectedKeySet.value.has(key))
})

const emitSelection = (next: Set<string | number>) => {
  const keys = Array.from(next)
  emit('update:selectedKeys', keys)
  emit('selectionChange', keys)
}

const isRowSelected = (row: any, index: number) =>
  selectedKeySet.value.has(resolveRowKey(row, index))

const getRowSelectionLabel = (row: any, index: number) => {
  if (typeof props.selectionLabel === 'function') return props.selectionLabel(row)
  if (props.selectionLabel) return props.selectionLabel
  return `${t('common.selectOption')} ${resolveRowKey(row, index)}`
}

const toggleRowSelection = (row: any, index: number, checked: boolean) => {
  if (!isRowSelectable(row)) return
  const next = new Set(props.selectedKeys)
  const key = resolveRowKey(row, index)
  if (checked) next.add(key)
  else next.delete(key)
  emitSelection(next)
}

const toggleAllVisible = (checked: boolean) => {
  const next = new Set(props.selectedKeys)
  for (const key of visibleRowKeys.value) {
    if (checked) next.add(key)
    else next.delete(key)
  }
  emitSelection(next)
}

// --- Virtual scrolling ---
// 是否启用虚拟化:仅在有界表格区内且行数超过阈值时开启。小列表全量渲染,彻底绕开虚拟器的
// 估算/测量/滚动补偿链路,消除可变行高导致的滚动抖动。
const shouldVirtualize = computed(() =>
  windowedHere.value && (sortedData.value?.length ?? 0) > (props.virtualizeThreshold ?? 100)
)

// 行高只取 ResizeObserver 给出的 borderBoxSize。默认实现在 ref 回调里同步读 offsetHeight,
// 会在 Vue 打补丁途中强制布局；这里同步路径直接沿用当前已知高度(已测或估算),
// 真实高度由随后的 ResizeObserver 回调补上。
const measureRowFromObserver = (
  element: Element,
  entry: ResizeObserverEntry | undefined,
  instance: Virtualizer<HTMLElement, Element>
) => {
  if (entry) {
    const box = entry.borderBoxSize?.[0]
    return Math.round(box ? box.blockSize : entry.contentRect.height)
  }
  const index = instance.indexFromElement(element)
  return instance.measurementsCache[index]?.size ?? (props.estimateRowHeight ?? 56)
}

const rowVirtualizer = useVirtualizer(computed(() => ({
  count: shouldVirtualize.value ? (sortedData.value?.length ?? 0) : 0,
  // Round 19: off while every row is rendered, so it neither observes the box nor listens to its scroll.
  enabled: shouldVirtualize.value,
  getScrollElement: () => tableWrapperRef.value,
  // 用行主键(与模板 :key 一致)而非默认的 index 作为 itemSizeCache 键,
  // 这样排序/筛选/跨阈值来回都能复用正确的已测行高,而不是残留的按 index 缓存 → 消除高度校正抖动。
  getItemKey: (index: number) => {
    const row = sortedData.value?.[index]
    return row != null ? resolveRowKey(row, index) : index
  },
  estimateSize: () => props.estimateRowHeight ?? 56,
  overscan: props.overscan ?? 5,
  // 兜底高度:首个有效高度读数到来前,先按一屏渲染,避免空白帧
  initialRect: { width: 0, height: estimatedViewportHeight() },
  // 关键:过滤 0 高度读数,杜绝 scrollRect 被钉成 0 → calculateRange 返回 null → 整表空白
  observeElementRect: observeElementRectNonZero,
  // 把测量类 ResizeObserver 回调批到 rAF,避免滚动中同步 reflow 风暴导致的校正抖动/空白
  useAnimationFrameWithResizeObserver: true,
  measureElement: measureRowFromObserver,
})))

const virtualItems = computed(() => rowVirtualizer.value.getVirtualItems())

const virtualPaddingTop = computed(() => {
  const items = virtualItems.value
  return items.length > 0 ? items[0].start : 0
})

const virtualPaddingBottom = computed(() => {
  const items = virtualItems.value
  if (items.length === 0) return 0
  return rowVirtualizer.value.getTotalSize() - items[items.length - 1].end
})

const measureElement = (el: any) => {
  if (el) {
    rowVirtualizer.value.measureElement(el as Element)
  }
}

const measureRowComponent = (instance: any) => {
  measureElement((instance as ComponentPublicInstance | null)?.$el)
}

const onRowClick = (row: any) => emit('rowClick', row)

type RowIdentityToken = string | number | object | symbol

const rowIdentityKeys = computed<RowIdentityToken[]>(() =>
  (sortedData.value ?? []).map((row) => {
    const stableKey = resolveStableRowKey(row)
    if (stableKey !== undefined) return stableKey

    // Object references survive pure reordering but change across page/filter results.
    // Primitive rows have no stable identity, so force conservative invalidation.
    return row !== null && typeof row === 'object' ? row : Symbol('unstable-row')
  })
)

const hasSameRowIdentitySet = (
  current: RowIdentityToken[],
  previous: RowIdentityToken[]
) => {
  if (current.length !== previous.length) return false
  const currentKeys = new Set(current)
  const previousKeys = new Set(previous)
  // Duplicate keys make row-to-cache ownership ambiguous, even when the unique
  // key set looks unchanged (for example [1, 1, 2] -> [1, 2, 2]).
  if (currentKeys.size !== current.length || previousKeys.size !== previous.length) return false
  return [...currentKeys].every(key => previousKeys.has(key))
}

/**
 * What the list is seen through: the nearest ancestor that scrolls it (a dialog or drawer body; one that cannot
 * scroll, such as an overflow-hidden card, does not count) or a fixed overlay, else the document. Its `top` is the
 * first visible line: the ancestor's top, or under the sticky page header for the document (the list's
 * scroll-margin-top: --table-sticky-top, 4rem by default).
 */
const viewOf = (el: HTMLElement) => {
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = getComputedStyle(node)
    const scrolls = /auto|scroll|overlay/.test(style.overflowY) && node.scrollHeight > node.clientHeight
    if (scrolls || style.position === 'fixed') return { parent: node, top: () => node.getBoundingClientRect().top }
  }
  const header = parseFloat(getComputedStyle(el).scrollMarginTop) || 0
  return { parent: null, top: () => header }
}

/**
 * Back to the first row: the desktop table scrolls its own wrapper (and the virtualizer) to the top; when the list's
 * top has scrolled above the first visible line, it is brought back to it. A list that is already in view does not
 * move.
 */
function scrollToTop() {
  const wrapper = tableWrapperRef.value
  if (wrapper) {
    if (shouldVirtualize.value) rowVirtualizer.value.scrollToOffset(0)
    wrapper.scrollTop = 0
  }
  const list = wrapper
  if (!list) return
  const view = viewOf(list)
  const delta = list.getBoundingClientRect().top - view.top()
  if (delta >= 0) return
  if (view.parent) view.parent.scrollTop += delta
  else window.scrollBy(0, delta)
}

/**
 * Whether the first row is in view: the table's own scroll is at the top and the list's top is not above the first
 * visible line (below the sticky page header when the document scrolls). A live log follows new rows only then.
 */
function isAtTop() {
  const wrapper = tableWrapperRef.value
  if (wrapper && wrapper.scrollTop > 0) return false
  const list = wrapper
  if (!list) return true
  return list.getBoundingClientRect().top >= viewOf(list).top() - 1 // a scroll that stopped on a fraction still counts
}

// A new batch that shares no row with the old one is another page, filter or sort: start it from the top. A reload
// after a row action keeps most rows, and a passive update keeps all of them, so neither scrolls. Rows without a
// stable key cannot be compared across reloads and never scroll on their own.
const isStableKey = (key: RowIdentityToken) => typeof key === 'string' || typeof key === 'number'
const sharesNoRow = (current: RowIdentityToken[], previous: RowIdentityToken[]) => {
  if (!current.length || !previous.length || ![...current, ...previous].every(isStableKey)) return false
  const previousKeys = new Set(previous)
  return !current.some((key) => previousKeys.has(key))
}

// Back to the top in the next frame, with that frame's layout: the new rows are being applied right now, and measuring
// the scroll parents here would lay the whole page out once more.
let topFrame = 0
const scrollToTopSoon = () => {
  if (topFrame) return
  topFrame = requestAnimationFrame(() => {
    topFrame = 0
    scrollToTop()
  })
}
onUnmounted(() => {
  if (topFrame) cancelAnimationFrame(topFrame)
})

watch(
  rowIdentityKeys,
  (current, previous) => {
    if (sharesNoRow(current, previous)) scrollToTopSoon()
    // Round 19 (P1): a row that left the page takes its wrap widths with it; it may have been a column's widest.
    if (rowWraps.size) {
      const kept = new Set((sortedData.value ?? []).map((row, index) => String(resolveRowKey(row, index))))
      let dropped = false
      for (const id of rowWraps.keys()) {
        if (kept.has(id)) continue
        rowWraps.delete(id)
        dropped = true
      }
      if (dropped) scheduleFit()
    }
    if (hasSameRowIdentitySet(current, previous)) return

    // The virtualizer owns caches across option updates. A new page/filter result
    // must release detached rows and sizes, while pure reordering keeps them.
    rowVirtualizer.value.measureElement(null)
    rowVirtualizer.value.measure()
  },
  { flush: 'post' }
)

// 统一的渲染行列表:虚拟化开启时只取窗口内的行(需 measure 交给虚拟器测量),
// 关闭时取全部行(无需测量)。模板据此渲染,两种模式共用同一套单元格结构。
/*
 * Round 19 (P1, the owner: "刷新和滚动流畅丝滑，毫无卡顿"): a row's place is handed in a holder kept per record and
 * updated here, not as a number: records arriving above a row move its place without changing any of its props, so a
 * live refresh renders the new rows only (it rendered every row on the page again). An unwindowed row's data-index (its
 * place, for the swipe select) is written after the patch (syncRowPlaces); a windowed row keeps it as an attribute of
 * its own, which the virtualizer reads as the row mounts.
 */
const rowPlaces = new WeakMap<object, { index: number }>()
const placeOf = (row: any, index: number) => {
  if (row === null || typeof row !== 'object') return { index }
  let place = rowPlaces.get(row)
  if (!place) rowPlaces.set(row, (place = shallowReactive({ index })))
  else place.index = index
  return place
}
const renderRows = computed<Array<{ index: number; row: any; measure: boolean; place: { index: number } }>>(() => {
  const data = sortedData.value ?? []
  if (shouldVirtualize.value) {
    return virtualItems.value.map(vr => ({ index: vr.index, row: data[vr.index], measure: true, place: placeOf(data[vr.index], vr.index) }))
  }
  return data.map((row, index) => ({ index, row, measure: false, place: placeOf(row, index) }))
})
const syncRowPlaces = () => {
  if (shouldVirtualize.value) return
  const body = bodyRef.value
  if (!body) return
  const rows = renderRows.value
  let at = 0
  for (const tr of body.children) {
    if (!(tr instanceof HTMLElement) || tr.dataset.rowId === undefined) continue
    const item = rows[at++]
    if (!item) break
    const index = String(item.index)
    if (tr.dataset.index !== index) tr.dataset.index = index
  }
}
watch(renderRows, syncRowPlaces, { flush: 'post' })
onMounted(syncRowPlaces)

/*
 * Round 19 (P1, P2's trace): the rows being read stay where they are on screen when records arrive above them. Where
 * the browser anchors the scroll (overflow-anchor) it keeps them there itself; Safari before 27 has no scroll anchoring,
 * and at a phone's width Chrome's anchoring keeps no row of the table (measured at 412 px: the rows moved down by the
 * new rows' height, as in round 18). So the table holds the first row whose top is in view: its top is read once before
 * the new rows go in, and the page is scrolled by the row's shift once after, in a ResizeObserver report (after the
 * frame's layout, before its paint: no forced layout, nothing painted in between). Where the browser has already kept
 * the row in place, the shift is 0 and nothing is written. At the top of the list new records show there, even when
 * the list starts well down the page.
 */
type HeldRow = { el: HTMLElement; top: number; scroller: HTMLElement | null }
let heldRow: HeldRow | null = null
let holdObserver: ResizeObserver | null = null

/** A full page may lose its tail, but every retained row must be the same prefix of the old order. */
const isPrepend = (current: RowIdentityToken[], previous: RowIdentityToken[]) => {
  if (!previous.length) return false
  const added = current.indexOf(previous[0])
  if (added <= 0 || current.length - added > previous.length) return false
  const old = new Set(previous)
  return current.every((key, i) => i < added ? !old.has(key) : key === previous[i - added])
}

/** Find a row in the scrollport with a halving search, before Vue patches the body. */
const firstRowInView = (body: HTMLElement, top: number, bottom: number) => {
  const rows = body.children
  let lo = 0
  let hi = rows.length - 1
  let found: { el: HTMLElement; top: number } | null = null
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const rowTop = rows[mid].getBoundingClientRect().top
    if (rowTop >= top) {
      found = { el: rows[mid] as HTMLElement, top: rowTop }
      hi = mid - 1
    } else lo = mid + 1
  }
  return found && found.top < bottom && found.el.dataset.rowId !== undefined ? found : null
}
const holdRows = () => {
  const held = heldRow
  heldRow = null
  holdObserver?.disconnect()
  if (!held || !held.el.isConnected || userScrolling()) return
  const shift = held.el.getBoundingClientRect().top - held.top
  if (Math.abs(shift) >= 1) {
    trace('rowsHeld')
    if (held.scroller) held.scroller.scrollTop += shift
    else window.scrollBy(0, shift)
  }
}
watch(rowIdentityKeys, (current, previous) => {
  heldRow = null
  if (shouldVirtualize.value || typeof ResizeObserver === 'undefined' || userScrolling() || !isPrepend(current, previous)) return
  const body = bodyRef.value
  const wrapper = tableWrapperRef.value
  const first = body?.firstElementChild
  if (!first || !wrapper || !body) return
  const view = viewOf(wrapper)
  const scroller = wrapper.scrollTop > 0 ? wrapper : view.parent
  if ((scroller ? scroller.scrollTop : window.scrollY) < 1) return
  const clip = scroller?.getBoundingClientRect()
  const top = Math.max(0, clip ? clip.top : view.top())
  if (first.getBoundingClientRect().bottom > top) return
  const found = firstRowInView(body, top, Math.min(window.innerHeight, clip?.bottom ?? Infinity))
  if (!found) return
  heldRow = { ...found, scroller }
  // A fresh observation reports after this patch's layout even when the page's row count stays fixed.
  holdObserver ??= new ResizeObserver(holdRows)
  holdObserver.disconnect()
  holdObserver.observe(body)
}, { flush: 'pre' })
onUnmounted(() => {
  holdObserver?.disconnect()
  holdObserver = null
  heldRow = null
})

/** Read by the window of rows in its own render, so only it follows the scroll (one stable function for its prop). */
const windowSource = (): DataTableWindowState => ({ rows: renderRows.value, top: virtualPaddingTop.value, bottom: virtualPaddingBottom.value })

const hasSelectColumn = computed(() => {
  return props.columns.length > 0 && props.columns[0].key === 'select'
})

// 生成固定列的 CSS 类
/** The table layout freezes the built-in check box column with the first column (the explicit select column already is). */
const freezesBuiltinSelect = computed(() => props.selectable && props.stickyFirstColumn)
const builtinSelectStickyClass = computed(() => (freezesBuiltinSelect.value ? 'sticky-col sticky-col-left-first' : ''))

/** The frozen right column of the row's actions (a 44px "⋯" square on a phone). */
const isStickyActions = (column: Column) => props.stickyActionsColumn && column.key === 'actions'
const getStickyColumnClass = (column: Column, index: number) => {
  const classes: string[] = []

  if (props.stickyFirstColumn) {
    // 如果第一列是勾选列，固定前两列（勾选+名称）
    if (hasSelectColumn.value || freezesBuiltinSelect.value) {
      if (freezesBuiltinSelect.value) {
        if (index === 0) classes.push('sticky-col sticky-col-left-second')
      } else if (index === 0) {
        classes.push('sticky-col sticky-col-left-first')
      } else if (index === 1) {
        classes.push('sticky-col sticky-col-left-second')
      }
    } else {
      // 否则只固定第一列
      if (index === 0) {
        classes.push('sticky-col sticky-col-left')
      }
    }
  }

  // 操作列固定（最后一列）
  if (isStickyActions(column)) {
    classes.push('sticky-col sticky-col-right')
  }

  return classes.join(' ')
}

/*
 * A cell's side padding (round 14, the owner: "work out the column spacing mathematically, so the tables are comfortable
 * to look at and still show the information"). Until round 13 it went by the column count: 8px a side from ten columns
 * (a 16px gap, 1.2em of 13px text, where two-line cells ran into each other), up to 24px under five (a 48px gap, 3.7em,
 * where the eye loses the row). Now by the room the table has, whatever the count (.dt-px, --dt-pad-x below):
 * - the gap between two columns, 2p, is 1/70 of the content width (≈ 1.4%; with the 8–13 columns of the console's lists
 *   that is 12–19% of a table's width as gaps, the rest for content), bounded to 16–24px (1.2–1.85em of 13px text):
 *   at least clearly wider than anything inside a cell (the 4–8px between a figure and its unit or icon, the 2–4px
 *   between its lines), so a column reads as one block (proximity), and at most well under 3em, so a row reads across;
 *   24px from a 1920px screen, about 17px at 1440 (where the wide lists would otherwise scroll sideways sooner);
 * - the first and last columns take the surrounding content's inset instead (--dt-inset: the paper's 20px), so the
 *   table's text lines up with the tool row and the tabs above it;
 * - rows: 12px above and below, so a one-line row is 20 + 2 × 12 = 44px (the touch-target size) and a two-line row 60px,
 *   on the 4px grid.
 */
const getAdaptivePaddingClass = () => 'dt-px'

/*
 * The columns' widths (round 18, G2; the gaps and the blank: fitGaps). From 768px every column's header cell is 1px wide
 * in the table's sizing (.dt-col), so a column is exactly as wide as its widest cell, and the blank (.dt-filler, the one
 * column without a width) takes the rest; the table stays at least as wide as all its content (`min-w-max`). The data
 * columns are all but the frozen actions and an explicit check box column: their gaps take the extra (.dt-gl on the
 * left of all but the first, .dt-gr on the right of all but the last). The blank sits right before the frozen actions,
 * or after the last column (that column, .dt-end, keeps the row's end inset). `width` gives a column its own width.
 * Column.flex no longer gives anyone the room: a former flex column of text wraps inside DEFAULT_WRAP instead.
 */
const DEFAULT_WRAP = 480
const isDataColumn = (column: Column) => !isStickyActions(column) && column.key !== 'select'
const dataIndexes = computed(() => props.columns.flatMap((column, index) => (isDataColumn(column) ? [index] : [])))
const dataGapCount = computed(() => Math.max(0, dataIndexes.value.length - 1))
/** Where the blank goes: before the frozen actions (when that column is not under a group header), else at the end. */
const fillerAt = computed(() => {
  const index = props.columns.findIndex((column) => isStickyActions(column))
  return index < 0 || props.columns[index].group ? props.columns.length : index
})
const columnClasses = computed(() => {
  const data = new Set(dataIndexes.value)
  const first = dataIndexes.value[0]
  const last = dataIndexes.value[dataIndexes.value.length - 1]
  const trailing = fillerAt.value === props.columns.length
  return props.columns.map((column, index) =>
    normalizeClass([
      'dt-col',
      { 'dt-gl': data.has(index) && index !== first, 'dt-gr': data.has(index) && index !== last },
      { 'dt-end': trailing && index === props.columns.length - 1, 'dt-fixed': !!column.width }
    ])
  )
})
const widthStyle = (column: Column) => (column.width ? { '--dt-w': `${column.width}px` } : undefined)
/**
 * A column whose content may wrap (Column.wrap, G4; a former flex column of text: DEFAULT_WRAP): its cells' content sits
 * in a box as wide as the content up to the cap, never narrower than its longest unbreakable piece, on the side the
 * column is aligned to. One object per column, shared by every row.
 */
const wrapBoxes = computed(() =>
  props.columns.map((column, index) => {
    const cap = column.wrap ?? (column.flex && column.key !== 'actions' ? DEFAULT_WRAP : undefined)
    if (!cap) return null
    const align = column.align ?? classAlign(column.class) ?? 'left'
    // The cap grows by --dt-boost-<i> when the table has room to show the column's content on one line (fitGaps).
    return {
      col: index,
      cap,
      class: normalizeClass(['dt-wrap', { 'dt-wrap--end': align === 'right', 'dt-wrap--mid': align === 'center' }]),
      style: { maxWidth: `calc(${cap}px + var(--dt-boost-${index}, 0px))` }
    }
  })
)

// Round 19 (P1): the body is watched for new content (onBodyMutations) only while a column may wrap. Declared after
// wrapBoxes: the watcher reads it when it is set up.
watch(() => wrapBoxes.value.some(Boolean), (on) => {
  if (resizeObserver || resizeHandler) watchBody(on)
})

// 传给行组件的派生值保持引用稳定，避免滚动时整窗口的行因 props 变化而重渲染
const adaptivePaddingClass = computed(() => getAdaptivePaddingClass())
const stickyColumnClasses = computed(() => props.columns.map((column, index) => getStickyColumnClass(column, index)))
/** A body cell's classes per column, joined here once: a row renders them as they are. */
const cellClasses = computed(() =>
  props.columns.map((column, index) =>
    normalizeClass([
      'whitespace-nowrap py-3 text-sm text-fg-primary',
      adaptivePaddingClass.value,
      stickyColumnClasses.value[index],
      columnClasses.value[index],
      cellAlignClass(column),
      column.class
    ])
  )
)

// Init + keep the sort consistent with the current columns (a sort the table owns)
/** The page owns the sort: the headers follow it, whatever columns are shown. */
const pageOwnsSort = computed(() => props.sort !== undefined)
/** The header click a page that owns the sort has not answered yet: stored when the page's sort becomes it. */
let requestedSort: PersistedSortState | null = null
// Watched by value (key and order): a page that renders again with an equal new object neither changes the headers
// nor drops a click still waiting for its answer (Astra second re-review #2). No `sort` (the table's own) and `null`
// (the page's, with no order) are two values, so a page taking over with no order clears the arrow (third re-review).
watch(
  () => (props.sort === undefined ? '\u0001' : props.sort ? `${props.sort.key}\u0000${props.sort.order}` : ''),
  () => {
    if (!pageOwnsSort.value) return
    const sort = props.sort
    sortKey.value = sort?.key ?? ''
    sortOrder.value = sort?.order ?? 'asc'
    if (requestedSort && sort?.key === requestedSort.key && sort.order === requestedSort.order) writePersistedSortState(requestedSort)
    requestedSort = null
  },
  { immediate: true }
)

onMounted(() => {
  if (!pageOwnsSort.value) applySortState(resolveInitialSortState())
})

watch(
  columnsSignature,
  () => {
    // A column shown or hidden changes nothing in a sort the page owns (only whether its header shows the arrow).
    if (pageOwnsSort.value) return
    // If current sort key is no longer sortable/visible, fall back to default/persisted.
    const normalized = normalizeSortKey(sortKey.value)
    if (!sortKey.value) {
      const initial = resolveInitialSortState()
      applySortState(initial)
      return
    }

    if (!normalized) {
      const fallback = resolveInitialSortState()
      if (fallback) {
        applySortState(fallback)
      } else {
        sortKey.value = ''
        sortOrder.value = 'asc'
      }
    }
  },
  { flush: 'post' }
)

defineExpose({
  scrollToTop,
  isAtTop,
  virtualizer: rowVirtualizer,
  shouldVirtualize,
  sortedData,
  resolveRowKey,
  tableWrapperEl: tableWrapperRef,
})
</script>

<style scoped>
@reference "../../style.css";

/* The header's measured height is read by the scroll box's own scroll-padding only (round 10, T9): not inherited, so a
   change of it restyles the box alone. Inherited, each change restyled every row: the height moves by half a collapsed
   border each time the first row under the header turns from a data row to the virtual scroll's spacer and back. */
@property --table-head-h {
  syntax: '*';
  inherits: false;
}

/* 表格横向滚动。scroll-padding-top 让出吸顶表头（--table-head-h：表头实测高度，分组表头为两行之和，未测到前用
   40px）：聚焦滚动和 scrollIntoView 不把行停在表头下面 */
.table-wrapper {
  scroll-margin-top: var(--table-sticky-top, 4rem);
  scroll-padding-top: var(--table-head-h, var(--header-height, 40px));
  --select-col-width: 52px; /* 勾选列宽度：px-6 (24px*2) + checkbox (16px) */
  position: relative;
  overflow-x: auto;
  overflow-y: auto;
  flex: 1;
  min-height: 0;
  isolation: isolate;
}

/* 表头容器，确保在滚动时覆盖表体内容。颜色全部来自 styles/tokens.css 与 theme/ 的令牌。
   第十一轮 C2（参考图二「白底、浅表头」）：表头格铺一层实心的浅表头色 --color-bg-header（比白色的行略深的中性浅灰），
   静止和表体滚过它时（is-scrolled-y）都是这一色，实色盖住滚过去的行；固定列的表头格同色。行仍是白底，不画斑马纹 */
.table-wrapper {
  --dt-solid: var(--surface-base);
  --dt-line: var(--color-line-row);
  --dt-line-head: var(--color-line-strong);
}
.table-wrapper .table-header {
  position: sticky;
  top: 0;
  z-index: 200;
  background-color: transparent;
}

/* 表体保持在表头下方；本身不铺底，透出纸 */
.table-body {
  position: relative;
  z-index: 0;
}
.table-wrapper .table-body {
  background-color: transparent;
}

/* 行分隔线挂在每一行自身上，table/tbody 祖先上不放 divide-y / space-y：
   Tailwind v3 的这两类工具编译为 `X > :not([hidden]) ~ :not([hidden])`，祖先命中后
   Chromium 会在每次插入/移除行时重算整个 tbody 子树（数千节点），虚拟滚动每帧都触发。
   行线两端渐隐、不碰纸边（原型 fx-space 4a）：合并边框的表格里 border-image 不生效，所以线画成每格顶边 1px 的背景，
   首格、末格从内边距处淡入淡出；行的上边框留着 1px 的位置但不着色，行高不变。首行不画线：表头底边就是分隔线。 */
.table-wrapper :deep(.table-row-border) {
  border-top: 1px solid transparent;
}
.table-wrapper :deep(.table-row-border > td) {
  background-image: linear-gradient(var(--dt-line), var(--dt-line));
  background-position: left top;
  background-size: 100% 1px;
  background-repeat: no-repeat;
}
.table-wrapper :deep(.table-row-border > td:first-child) {
  background-image: linear-gradient(90deg, transparent 0, transparent 12px, var(--dt-line) 40px);
}
.table-wrapper :deep(.table-row-border > td:last-child) {
  background-image: linear-gradient(270deg, transparent 0, transparent 12px, var(--dt-line) 40px);
}
.table-wrapper :deep(.table-row-border > td:only-child) {
  background-image: none;
}
/* 第九轮：行的悬停、勾选和页面给的状态底都画在 <tr> 上，Chromium 把行底裁进每一格的圆角里——首尾两格收 --r-inner，
   一行读成一块柔和的高亮，不是一道顶到纸边的直角色带。行线从首尾两格 12px 处才淡入，圆角碰不到它 */
.table-wrapper :deep(tbody > tr > td:first-child) {
  border-top-left-radius: var(--r-inner);
  border-bottom-left-radius: var(--r-inner);
}
.table-wrapper :deep(tbody > tr > td:last-child) {
  border-top-right-radius: var(--r-inner);
  border-bottom-right-radius: var(--r-inner);
}
/* Round 12 B, batch 3: a frozen first or last cell (sticky, with its own solid fill while the table scrolls sideways) is
   square and rounded by clip-path instead. On Windows a rounded fill is not an opaque rect to the compositor, and the
   frozen column's text lost ClearType (the usage list); the same corners, cut rather than painted round. The clip leaves
   24px on the inner side for the freeze shade (::after, 14px past the cell). */
.table-wrapper.is-scrollable :deep(tbody > tr > td.sticky-col:first-child) {
  border-radius: 0;
  clip-path: inset(0 -24px 0 0 round var(--r-inner) 0 0 var(--r-inner));
}
.table-wrapper.is-scrollable :deep(tbody > tr > td.sticky-col:last-child) {
  border-radius: 0;
  clip-path: inset(0 0 0 -24px round 0 var(--r-inner) var(--r-inner) 0);
}
.table-wrapper :deep(tbody > .table-row-border:first-child > td) {
  background-image: none;
}

/* 所有表头单元格固定在顶部。字：小号、三级墨色、不大写；底边一条较强的线，同样两端渐隐 */
.sticky-header-cell {
  position: sticky;
  top: 0;
  z-index: 210; /* 必须高于所有表体内容 */
  background-color: transparent;
}
.table-wrapper .sticky-header-cell {
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  color: var(--ink-3);
  text-transform: none;
  letter-spacing: var(--tp-track-cjk, 0);
  background-color: var(--color-bg-header);
  background-image: linear-gradient(var(--dt-line-head), var(--dt-line-head));
  background-position: left bottom;
  background-size: 100% 1px;
  background-repeat: no-repeat;
}
.table-wrapper thead tr:last-child > .sticky-header-cell:first-child {
  background-image: linear-gradient(90deg, transparent 0, transparent 12px, var(--dt-line-head) 40px);
}
.table-wrapper thead tr:last-child > .sticky-header-cell:last-child {
  background-image: linear-gradient(270deg, transparent 0, transparent 12px, var(--dt-line-head) 40px);
}
.table-wrapper .table-header.is-scrolled-y .sticky-header-cell {
  background-color: var(--color-bg-header);
}
/* Inside the header the solid fill is the header band: the pages' own stuck-header rules (desk/list/listDesk.css, the
   accounts page) paint var(--dt-solid) on the header cells, and the 9px they fill above the header (each cell's outline)
   stays the paper (--surface-base), as the air it fills is. */
.table-wrapper .sticky-header-cell {
  --dt-solid: var(--color-bg-header);
}

/* Sticky 列基础样式（表体单元格由 DataTableRow 渲染，需 :deep 才能命中） */
.table-wrapper :deep(.sticky-col) {
  position: sticky;
  z-index: 20; /* 表体固定列 */
}

/* 单列固定（无勾选列时） */
.table-wrapper :deep(.sticky-col-left) {
  left: 0;
}

/* 双列固定（有勾选列时）：第一列（勾选） */
.table-wrapper :deep(.sticky-col-left-first) {
  left: 0;
}

/* 双列固定（有勾选列时）：第二列（名称） */
.table-wrapper :deep(.sticky-col-left-second) {
  left: var(--select-col-width);
}

/* 操作列固定 */
.table-wrapper :deep(.sticky-col-right) {
  right: 0;
}

/* 表头 sticky 列 - 需要比普通表头单元格更高的 z-index */
.table-wrapper .sticky-header-cell.sticky-col {
  z-index: 220; /* 高于普通表头单元格和表体固定列 */
}

/* 表体 sticky 列背景：只有确实能横向滚动时才铺实心的纸面色，盖住从它下面滚过的格子；否则透明，和整行一样落在纸上 */
.table-wrapper :deep(tbody .sticky-col) {
  background-color: transparent;
}
.table-wrapper.is-scrollable :deep(tbody .sticky-col) {
  background-color: var(--dt-solid);
}
.table-wrapper.is-scrollable .sticky-header-cell.sticky-col {
  background-color: var(--color-bg-header);
}

/* hover 状态保持 */
.table-wrapper :deep(tbody tr:hover .sticky-col) {
  background-color: var(--color-bg-row-hover);
}

/* A ticked row (the table's own check boxes, or a page's row class "is-selected"): the selected background over the
   whole row, frozen cells included; under the pointer a step deeper, still apart from a hovered row (12.1-3). */
.table-wrapper :deep(tbody tr.is-selected),
.table-wrapper :deep(tbody tr.is-selected .sticky-col) {
  background-color: var(--color-bg-selected);
}
.table-wrapper :deep(tbody tr.is-selected:hover),
.table-wrapper :deep(tbody tr.is-selected:hover .sticky-col) {
  background-color: var(--color-bg-selected-hover);
}

/* Frozen columns while the table can scroll sideways (spec 7b): no rule on their edge (a table keeps its horizontal
   lines only), a soft shade off it over the cells that pass under, header and body in one (round 11 F2: the round-10
   accounts shade, now every table's). The frozen cells are solid then, so nothing shows through them. ::after, as the
   phone's touch strip on the actions column is its ::before. */
.is-scrollable :deep(.sticky-col-left)::after,
.is-scrollable :deep(.sticky-col-left-second)::after,
.is-scrollable :deep(.sticky-col-right)::after {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 14px;
  content: '';
  pointer-events: none;
}
.is-scrollable :deep(.sticky-col-left)::after,
.is-scrollable :deep(.sticky-col-left-second)::after {
  left: 100%;
  background: linear-gradient(90deg, var(--dt-freeze-shade), transparent);
}
.is-scrollable :deep(.sticky-col-right)::after {
  right: 100%;
  background: linear-gradient(270deg, var(--dt-freeze-shade), transparent);
}
/* The scroll area itself takes keyboard focus while it scrolls sideways (scrollLabel): its ring is drawn inside. */
.table-wrapper:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
/* From 1024px a frozen identity (TableIdentityCell, or a page's own .table-identity-box) is up to 40% of the table's
   visible width (--dt-view-w, set with the scroll check), so the columns beside it keep room to scroll; a longer name
   or secondary line wraps onto another line (TableIdentityCell). Below 1024px the pages cap it at 240px. */
@media (min-width: 1024px) {
  .table-wrapper :deep(.sticky-col .table-identity),
  .table-wrapper :deep(.sticky-col .table-identity-box) {
    max-width: calc(var(--dt-view-w, 100vw) * 0.4);
  }
}
/* ---- The gap between columns (round 14; see getAdaptivePaddingClass) ----
   p = clamp(8px, (content width) / 140, 12px), the content width being the viewport less the sidebar and the page's
   gutters (274px). */
.table-wrapper {
  --dt-pad-x: clamp(8px, calc((100vw - 274px) / 140), 12px);
}
.table-wrapper :deep(:where(.dt-px)) {
  padding-left: var(--dt-pad-x);
  padding-right: var(--dt-pad-x);
}
/* Round 18 (G2): the extra gap between data columns, half on each side of it (fitGaps sets --dt-gap-half from 768px).
   A page that sets its own cell padding adds it the same way (desk/list/listDesk.css). The cells take a new gap at once:
   with reduced motion every property eases for 0.01ms (styles/motion.css), and the gap read back in that frame would be
   the old one (a cell's own transition, more specific, still wins). */
.table-wrapper :deep(:where(.dt-gl, .dt-gr, .dt-end, .dt-filler)) {
  transition-property: none;
}
.table-wrapper :deep(:where(.dt-px.dt-gl)) {
  padding-left: calc(var(--dt-pad-x) + var(--dt-gap-half, 0px));
}
.table-wrapper :deep(:where(.dt-px.dt-gr)) {
  padding-right: calc(var(--dt-pad-x) + var(--dt-gap-half, 0px));
}

/* ---- The edges (round 14) ----
   The first and last cells of a row take the surrounding content's inset (--dt-inset, default the paper's --cell-pad-x:
   20px inside paper, 12px elsewhere), so a table's first column lines up with the tool row and tabs above it (until
   round 13 the usage lists started 8px in under a 20px tool row). The built-in check box column and a frozen icon
   column keep their own exact widths. Both this and the gap above sit in :where(), so they weigh no more than
   .table-wrapper itself: any page rule for its cells (the list desk's 20 / 16px edges, the accounts table's measured
   10px, a touch select cell's 0) still wins, as it did over the old utility classes. */
.table-wrapper :deep(:where(:is(th, td):first-child:not(.dt-select):not(.sticky-col-right))) {
  padding-left: var(--dt-inset, var(--cell-pad-x));
}
.table-wrapper :deep(:where(:is(th, td):last-child:not(.dt-select):not(.sticky-col-right))),
.table-wrapper :deep(:where(:is(th, td).dt-end)) {
  padding-right: var(--dt-inset, var(--cell-pad-x));
}

/* ---- The blank before the actions (round 18, G2; see fitGaps and fillerAt) ----
   No padding whatever a page gives its cells (it is exactly the room left), no content; it carries the row's own
   background, hover, selection and line like any cell. On a phone it is 0 wide: the browser gives the excess to the
   columns with content first, as before. */
.table-wrapper :deep(.dt-filler) {
  padding-left: 0 !important;
  padding-right: 0 !important;
}
/* A table the page lays out itself (table-layout: fixed; see fitGaps): the blank is 0 wide, the page's columns as they were. */
.table-wrapper.dt-fixed-layout :deep(.dt-filler) {
  width: 0;
}

/* ---- Every column as wide as its content (round 18, G2; see columnClasses) ---- */
/* From 768px (a phone keeps its frozen identity and "⋯" columns as they are): every column is 1px wide in the table's
   sizing, so it is as wide as its widest cell, and the blank, the only column without a width, takes the rest. The
   headers stay on one line (a label wider than its values would otherwise break between characters), and a cell's own
   wrapping block (two-line cells, capped e-mails and names, the identity cell) is as wide as its content up to its own
   cap: at 1px its column would size to the block's narrowest wrap. A column with a width (Column.width) has it,
   padding included. */
@media (min-width: 768px) {
  th.dt-col {
    width: 1px;
    white-space: nowrap;
  }
  th.dt-col.dt-fixed {
    width: var(--dt-w);
  }
  /* The outermost such block only: an inner one as wide as its whole text would run past its parent's cap. Round 14: a
     page's own identity box (.table-identity-box: the admin error requests' user, the usage lists' key name) too — at
     1px its column sized to the e-mail's narrowest wrap (56–69px), two characters a line, rows up to 460px tall.
     Round 18: a block capped by a max-w-* class too, and it wraps inside its cap (G4: until round 18 it took the cell's
     nowrap and ran past its cap over the next column — the redeem notes, the usage lists' agent and request ids). A
     column with a width of its own (Column.width) is not sized by its content: its cells fill it and wrap in it. */
  .table-wrapper :deep(td.dt-col:not(.dt-fixed) :is(.ld-c, .cd-wrap, .table-identity, .table-identity-box, [class*='max-w-']):not(:is(.ld-c, .cd-wrap, .table-identity, .table-identity-box, [class*='max-w-'], .dt-wrap) *)) {
    width: max-content;
  }
  .table-wrapper :deep(td.dt-col:not(.dt-fixed) [class*='max-w-']:not(.truncate, .whitespace-nowrap, :is(.ld-c, .cd-wrap, .table-identity, .table-identity-box, [class*='max-w-'], .dt-wrap) *)) {
    white-space: normal;
  }
  .table-wrapper :deep(td.dt-col.text-right:not(.dt-fixed) [class*='max-w-']:not(:is(.ld-c, .cd-wrap, .table-identity, .table-identity-box, [class*='max-w-'], .dt-wrap) *)) {
    margin-left: auto;
  }
  /* Anything else a cell holds is at least as wide as its whole line: at 1px a column would size to its content's
     narrowest wrap (a block of white-space: normal text, a capsule allowed to wrap), which the table's old sizing never
     did (it gave every column its widest content). Light (one class and the scope), so a page's own rule still wins. A
     column whose content may wrap says so (Column.wrap); a column with a width of its own (Column.width) wraps in it. */
  .table-wrapper :deep(:where(td.dt-col:not(.dt-fixed) > :not(.ld-c, .cd-wrap, .table-identity, .table-identity-box, [class*='max-w-'], .dt-wrap))) {
    min-width: max-content;
  }
  /* Chromium breaks a line at a <wbr> even under white-space: nowrap (measured): in a one-line column it would wrap
     there and its column shrink to the longest piece. A column that may wrap (its .dt-wrap box, or a width of its own)
     keeps them, and so does a capped block that wraps inside its cap (an e-mail before its "@"). */
  .table-wrapper :deep(td.dt-col:not(.dt-fixed) wbr:not(:is(.dt-wrap, .ld-c, .cd-wrap, .table-identity, .table-identity-box, [class*='max-w-']) *)) {
    display: none;
  }
}
/* Round 19 (P1): the one-line probe (probeWidths). Copies of wrap boxes are laid out here, in a table of their own:
   hidden, at the box's corner with no size (nothing in it reaches the scroll area), and contained, so laying them out
   lays out nothing else — the live table is never switched to one line any more. Empty between measures. */
.dt-probe {
  position: absolute;
  top: 0;
  left: 0;
  width: 0;
  height: 0;
  overflow: hidden;
  visibility: hidden;
  pointer-events: none;
  contain: strict;
}
/* A column that may wrap (Column.wrap, G4), at every width: its content in a box as wide as the content up to the cap
   (the inline max-width), never narrower than its longest unbreakable piece (so nothing spills over the next column),
   the text inside wrapping at the points it allows (BreakText). Right- or centre-aligned columns keep the box on their
   side. Round 18 fix pass (R-render #2): a phone keeps the box too — without it a capped column ran on one line (the
   prompt audit's preview: 3,198px at 412px); the full text stays in the row's detail. */
.table-wrapper :deep(.dt-wrap) {
  width: max-content;
  min-width: min-content;
  white-space: normal;
}
.table-wrapper :deep(.dt-wrap--end) {
  margin-left: auto;
}
.table-wrapper :deep(.dt-wrap--mid) {
  margin-inline: auto;
}
/* A right-aligned sortable column (G3): its arrow on the label's left, so the label ends where the figures do. */
.dt-sort-lead > .sort-indicator {
  order: -1;
}
/* The header cell follows its column's alignment over the table page's own left-aligned headers (TablePageLayout). */
.table-wrapper th.text-right {
  text-align: right;
}
.table-wrapper th.text-center {
  text-align: center;
}
/* ---- The table layout (mobile list plan) ---- */
/* The built-in check box column is exactly 44px, its border box whatever padding the page gives cells (TablePageLayout
   has 20px): the first column freezes right after it, at --select-col-width, the two meeting without overlap. The
   check box sits in a label as big as the cell. */
.table-wrapper.dt-builtin-select {
  --select-col-width: 44px;
}
.table-wrapper.dt-builtin-select :deep(.dt-select) {
  box-sizing: border-box;
  width: 44px;
  min-width: 44px;
  max-width: 44px;
  padding: 0;
}
.table-wrapper.dt-builtin-select :deep(.dt-check) {
  display: flex;
  box-sizing: border-box;
  width: 44px;
  min-height: 40px;
  align-items: center;
  justify-content: flex-start;
  /* Round 14 (visual alignment): the box starts at the surrounding content's inset when that is wider than centring it
     (the paper's 20px: the box lines up with the tool row's first control above), centred (14px) otherwise. The whole
     44px cell stays the click target. */
  padding-left: max(14px, var(--dt-inset, var(--cell-pad-x)));
  cursor: pointer;
}
/* A sortable header is one button across its cell: the button keeps the header's look, its ::after takes the whole
   cell (the th is sticky, so positioned), and keyboard focus rings the cell. */
.dt-sort {
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-align: inherit;
  text-transform: inherit;
  cursor: pointer;
}
.dt-sort::after {
  position: absolute;
  inset: 0;
  content: '';
}
/* The header's label (whatever the header slot puts there) and its arrow sit above that ::after, so a tip on a label
   still gets its hover; a click on them bubbles to the button and sorts. */
.dt-sort > :deep(*) {
  position: relative;
  z-index: 1;
}
.dt-sort:focus {
  outline: none;
}
.dt-sort:focus-visible::after {
  border-radius: var(--r-ctl);
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
/* Phones: the cells sit 12px from their edges whatever the column count; the frozen identity column (the first one,
   after any check box) is at least clamp(120px, 36vw, 160px) wide and wraps a word too long for it (no "…"); the frozen
   actions column is a 44px square for the row's "⋯", and grows to hold a row that keeps more than one button (round
   10: a 44px cap pushed the second button out of the cell).
   Round 18 fix pass (R-render #5, #11): the frozen identity is never clipped. Its column is at least as wide as its
   longest unbreakable piece (no max-width, no clip), and a wrapped identity (Column.wrap: an e-mail, an order number,
   a key name) may take up to min(60vw, 260px), room for two natural segments (an e-mail's name over its domain) rather
   than four lines in the 148px track. Where freezing would still force more than two lines, the column scrolls with
   the table (dt-id-scrolls, measureIdentity). */
@media (max-width: 767px) {
  .dt-layout-table {
    --table-identity-width: clamp(120px, 36vw, 160px);
  }
  .dt-layout-table :deep(th),
  .dt-layout-table :deep(td) {
    padding-inline: 12px;
  }
  .dt-layout-table :deep(.sticky-col-left),
  .dt-layout-table :deep(.sticky-col-left-second) {
    width: var(--table-identity-width);
    min-width: var(--table-identity-width);
    overflow-wrap: anywhere;
    /* Round 18 (G4): a plain long identity wraps inside the column instead of running past it. */
    white-space: normal;
  }
  .dt-layout-table :deep(:is(.sticky-col-left, .sticky-col-left-second) > .dt-wrap) {
    max-width: min(60vw, 260px) !important;
  }
  /* Freezing would force a third line: the identity scrolls with the table (measureIdentity). */
  .dt-layout-table.dt-id-scrolls :deep(:is(td, th):is(.sticky-col-left, .sticky-col-left-second)) {
    left: auto;
  }
  .dt-layout-table.dt-id-scrolls :deep(:is(td, th):is(.sticky-col-left, .sticky-col-left-second))::after {
    display: none;
  }
  .dt-layout-table :deep(.sticky-col-right) {
    width: 44px;
    min-width: 44px;
    padding-inline: 0;
    text-align: center;
  }
  /* Its header has no room for a word ("Actions" is wider than the square): the th keeps the name (aria-label). */
  .dt-actions-label {
    display: none;
  }
}
/* Touch on a phone: the frozen right column starts with an 8px opaque strip that takes a tap, so a control scrolled
   half under it (an account's scheduling switch) stays 8px clear of "⋯" and a tap beside "⋯" cannot reach it
   (step 2 acceptance, plan item 17). The column's shade starts past the strip. */
@media (max-width: 767px) and (pointer: coarse) {
  .dt-layout-table :deep(.sticky-col-right)::before {
    position: absolute;
    top: 0;
    bottom: 0;
    left: -8px;
    width: 8px;
    background: inherit;
    content: '';
  }
  .is-scrollable :deep(.sticky-col-right)::after {
    right: calc(100% + 8px);
  }
}
/* Touch (pointer: coarse): rows at least 48px, the header 40px, a check box's hit area 40px (the box itself keeps
   its size); layout still follows the width. */
@media (pointer: coarse) {
  .dt-layout-table :deep(tbody td) {
    height: 48px;
  }
  .dt-layout-table .sticky-header-cell {
    height: 40px;
  }
  /* The built-in check boxes' labels: 48px high in the body, 40px in the header. */
  .table-wrapper.dt-builtin-select :deep(tbody .dt-check) {
    min-height: 48px;
  }
}
/* Reload progress: a 2px bar on the top edge of the table in the primary colour. It never takes layout space and
   needs no script. */
.table-progress {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  pointer-events: none;
  overflow: hidden;
  height: 2px;
}
/* Sticky keeps the bar on the visible top edge and across the visible width after scrolling either way. Its negative
   margin cancels its height. */
.table-progress--table {
  position: sticky;
  top: 0;
  left: 0;
  margin-bottom: -2px;
  z-index: 230; /* above the sticky header cells */
}
.table-progress__bar {
  height: 100%;
  width: 100%;
  background: var(--accent);
  transform-origin: left center;
  animation: table-progress-slide 1.1s linear infinite;
}
/* With reduced motion the animation is cut short and the bar rests as a full-width line. */
@keyframes table-progress-slide {
  from {
    transform: translateX(-100%) scaleX(0.35);
  }
  to {
    transform: translateX(100%) scaleX(0.35);
  }
}
</style>

<style>
/* Round 12 review (Astra must-fix 1): a frozen column's two-line cell (.ld-c: a code or name over its id and notes) has
   the identity cell's cap from 768px, 40% of the visible width, its text wrapping at any character. Without it a long
   note without a break made the frozen promo-code column as wide as the note (1573px of a 1626px view at 1920): the
   columns between it and the frozen actions never came into view. Unscoped and as light as one class, so a page's own
   narrower cap (a name at 11em, a user at 280px; a scoped class weighs two) and a capped block (.cd-wrap) keep theirs. */
@media (min-width: 768px) {
  :where(.table-wrapper .sticky-col) .ld-c:where(:not(.cd-wrap)) {
    max-width: calc(var(--dt-view-w, 100vw) * 0.4);
    overflow-wrap: anywhere;
  }
}

/* The frozen columns' edge shade per theme (round 10 strengths: light .1, dark .34 of the theme's shade colour). Unscoped
   so the dark value is a whole selector, a class stronger than the light one. */
.table-wrapper {
  --dt-freeze-shade: rgba(var(--shade), 0.1);
}
:root.dark .table-wrapper {
  --dt-freeze-shade: rgba(var(--shade), 0.34);
}

/* ==========================================================================
   终极悬浮滚动条防丢器 (Sledgehammer Override)
   绕过 style.css 中 `* { scrollbar-color: transparent }` 的全局悬停隐身诅咒！
   ========================================================================== */

/* 1. 废除全局针对所有元素的 scrollbar-width 设定，拿回 Chrome/Safari 下 Webkit 滚动条规则的控制权！ */
.table-wrapper {
  scrollbar-width: auto !important; /* 阻止 Chrome 121 退化到原生 Mac 闪隐滚动条 */
}

/* 2. 重写 Webkit 滚动层，全部加上 !important 强制覆盖透明悬停陷阱。颜色来自墨色令牌，两个主题各自成立 */
.table-wrapper::-webkit-scrollbar {
  height: 12px !important;
  width: 12px !important;
  display: block !important;
  background-color: transparent !important;
}

.table-wrapper::-webkit-scrollbar-track {
  background-color: color-mix(in oklab, var(--ink-1) 4%, transparent) !important;
  border-radius: 6px !important;
  margin: 0 4px !important;
}

/* 常驻的滑块，无视鼠标是否 hover 都在那！ */
.table-wrapper::-webkit-scrollbar-thumb {
  background-color: color-mix(in oklab, var(--ink-3) 70%, transparent) !important;
  border-radius: 6px !important;
  border: 2px solid transparent !important;
  background-clip: padding-box !important;
  -webkit-appearance: none !important;
}
.table-wrapper::-webkit-scrollbar-thumb:hover {
  background-color: color-mix(in oklab, var(--ink-2) 85%, transparent) !important;
}

/* The corner where the two scrollbars meet stays the paper, not the browser's white (both themes). */
.table-wrapper::-webkit-scrollbar-corner {
  background-color: transparent !important;
}

/* Touch (mobile list plan): a finger scrolls the table itself, so the bars are 6px hints, not 12px targets. */
@media (pointer: coarse) {
  .table-wrapper {
    scrollbar-width: thin !important;
  }
  .table-wrapper::-webkit-scrollbar {
    width: 6px !important;
    height: 6px !important;
  }
  .table-wrapper::-webkit-scrollbar-thumb {
    border-width: 1px !important;
  }
}

/* 3. 仅给真正的 Firefox 留的后路 */
@supports (-moz-appearance:none) {
  .table-wrapper {
    scrollbar-width: thin !important;
    scrollbar-color: color-mix(in oklab, var(--ink-3) 55%, transparent) color-mix(in oklab, var(--ink-1) 4%, transparent) !important;
  }
}
</style>
