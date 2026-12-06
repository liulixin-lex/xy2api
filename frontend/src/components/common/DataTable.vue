<template>
  <div
    ref="tableWrapperRef"
    :data-dt-fit="fitId"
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
    <!-- Round 20: a document-windowed table mounts only the rows near the viewport; a screen reader is told the page's
         row count and each mounted row's number (aria-rowindex, written with its place). Only while records show
         (review 3, #14): the empty message's row and the skeleton are not the page's rows. -->
    <table class="w-full min-w-max" :aria-rowcount="docWindow && hasRows ? headerRows.length + sortedData.length : undefined">
      <!-- The scrolled state sits on the header, not the wrapper (round 10, T9): a class change on an element restyles its
           whole subtree under the site's `[class*=…] > *` rules, and the wrapper holds every row.
           Round 20 (p2 §3.3, reveal once): while the skeleton shows, the header keeps its band but not its labels
           (dt-veiled, the styles); they show with the first rows. -->
      <thead class="table-header bg-surface-header" :class="[{ 'is-scrolled-y': scrolledY, 'dt-veiled': showSkeleton }, headClass]">
        <tr v-for="(headerRow, rowIndex) in headerRows" :key="rowIndex" :aria-rowindex="docWindow ? rowIndex + 1 : undefined">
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
              :data-col="cell.index"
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
      <tbody ref="bodyRef" class="table-body bg-surface" :style="dimmed ? DIMMED_BODY : undefined" @focusin="onBodyFocusIn">
        <!-- Loading skeleton: only while there is nothing to show yet. Placeholders, not rows: hidden from assistive
             technology (the table is aria-busy meanwhile). -->
        <tr v-if="showSkeleton" v-for="i in 5" :key="i" class="table-row-border" aria-hidden="true">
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
        <tr v-else-if="!hasRows" class="table-row-border">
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
             The rows are still this template's (its scope id, refs and slots), handed the window as slot props.
             Review RB #6: it stays mounted under the skeleton and the empty row (it renders no row then). Replaced by
             them, its last list stayed in this template's v-memo cache: 100 detached rows and their elements while an
             empty result showed. -->
        <DataTableWindow :source="windowSource" v-slot="{ rows: windowRows }">
          <!-- Round 20: a spacer's height is its row's (the cell's a constant 0), never transitioned: with
               reduced motion every element has a 0.01ms transition of every property (transition-property defaults to
               all), so a new spacer height started a transition and every read before the next frame (the hold's) saw
               the old height. -->
          <!-- Round 20 (xb): no focus sentinels in the spacers; sequential focus across the window's edges is corrected
               where the browser lands (onNavFocus). -->
          <!-- Round 19 (R4): a row is its record's, by key, always: records that arrive above it insert rows above
               it (the browser's scroll anchoring keeps the rows being read where they are), and a row's open layer
               or focus stays with its record. Round 20: a row kept mounted away from the window (the
               focused one) has a spacer between it and the window (a gap item).
               Round 20 (x2): the top and bottom spacers are keyed items of the same list (windowSource), not v-if rows
               beside it. As v-if siblings, a render in which the top spacer comes back and the bottom one goes (the
               focus pin moving from the first rows to the last) matched the one's placeholder comment to the other's,
               and Vue moved the whole list of rows past it: every mounted row was taken out and put back, and the
               focused one lost its focus (Firefox: Shift+Tab from the pager, after a Tab into the first row, ended on
               the body). -->
          <!-- Round 21: memoized on everything a row's vnode is made of (keep it in step with the bindings below), so
               the rows the switch to the window keeps hidden (all but a screenful of 500, until its chunks unmount
               them) are neither made nor patched again on each render (it made and patched all 500: 7–10 ms of the
               switch's first task at 6x, as much in each step after it). Every other row also changes with its list
               item, a new object whenever the rows are worked out again (renderRows): a row with a ref
               (measureRowComponent) is patched then, which writes its index when records arrive above it (a reused
               vnode skipped it and the virtualizer took the row for another: the held row moved 65 px for a frame).
               A spacer is memoized on its height. v-memo on a v-for <template> is compiled by Vue (its v-for
               transform); the lint rule does not know it. Review RB #5: the header's row count too (a grouped
               header added in place: the ref writes each document row's aria-rowindex from it). -->
          <!-- eslint-disable-next-line vue/no-useless-template-attributes -->
          <template v-for="item in windowRows" :key="item.gap ? item.key : resolveRowKey(item.row, item.index)" v-memo="item.gap ? [item.height, item.pad, tableColumnCount] : [item.hidden && !item.measure && !pauseRows ? null : item, item.row, item.place, item.measure || pauseRows, shouldVirtualize && !docWindow ? item.index : -1, headerRows.length, columns, cellClasses, wrapBoxes, fillerAt, builtinSelectStickyClass, selectable, selectable && isRowSelected(item.row, item.index), isRowSelectable(item.row), selectable ? getRowSelectionLabel(item.row, item.index) : '', clickableRows, rowClass]">
          <tr v-if="item.gap" aria-hidden="true" :class="item.pad ? 'dt-spacer' : 'dt-gap dt-spacer'" :style="{ height: item.height + 'px' }">
            <td :colspan="tableColumnCount" class="dt-spacer-cell"></td>
          </tr>
          <DataTableRow
            v-else
            :ref="item.measure || pauseRows ? measureRowComponent : undefined"
            :data-row-id="resolveRowKey(item.row, item.index)"
            :data-index="shouldVirtualize && !docWindow ? item.index : undefined"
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
          </template>
        </DataTableWindow>
      </tbody>
      <!-- Round 20: the window's sizing rows (DataTableSizerRow): per column the page's widest cell, by
           min-content and by max-content, collapsed (no height, no paint) but in the column width computation.
           Round 21: not displayed while every row is rendered (they size nothing then). The switch to the window draws
           them a task before it; displayed, a row group added to the 500 rows rendered in full laid the whole table out
           and painted it again (a 90–110 ms frame at 6x), and the switch's own frame lays out only its window's rows. -->
      <tbody v-if="docWindow" v-show="shouldVirtualize" class="dt-sizer" aria-hidden="true" inert>
        <DataTableWindow :source="sizerSource" v-slot="{ rows: sizerList }">
          <DataTableSizerRow
            v-for="(cols, si) in sizerList"
            :key="si"
            :rows="cols"
            :columns="columns"
            :cell-classes="cellClasses"
            :wrap-boxes="wrapBoxes"
            :filler-at="fillerAt"
            :select-class="builtinSelectStickyClass"
            :selectable="selectable"
            :cell-slots="$slots"
          />
        </DataTableWindow>
      </tbody>
    </table>
    <!-- Round 19 (P1): where a wrapped column's new content is measured on one line (probeWidths). Empty between
         measures, hidden, contained: laying out what it holds lays out nothing else. -->
    <div ref="probeRef" class="dt-probe" aria-hidden="true" inert></div>
    <!-- Round 20: where a windowed table's records are drawn once to be measured (measureRecords): their
         height at the live column widths, each cell's min- and max-content and each wrap box's one-line width. Hidden,
         inert, contained; empty between batches. A leading and a trailing pad row make every record a middle row
         (the collapsed 1px row line is shared with its neighbours, as in the live table). -->
    <div v-if="docWindow" ref="sandboxRef" class="dt-probe dt-sandbox" aria-hidden="true" inert>
      <DataTableWindow :source="sandboxSource" v-slot="{ rows: batch }">
        <table v-if="batch.length" class="dt-sb-table">
          <colgroup><col v-for="ci in tableColumnCount" :key="ci" :style="{ width: sandboxColWidth(ci - 1) }" /></colgroup>
          <tbody>
            <tr class="dt-sb-pad"><td :colspan="tableColumnCount"></td></tr>
            <DataTableRow
              v-for="item in batch"
              :key="item.key"
              :data-sb-key="item.key"
              :row="item.row"
              :place="SANDBOX_PLACE"
              :columns="columns"
              :cell-classes="cellClasses"
              :wrap-boxes="wrapBoxes"
              :filler-at="fillerAt"
              :select-class="builtinSelectStickyClass"
              :selectable="selectable"
              :cell-slots="$slots"
            />
            <tr class="dt-sb-pad table-row-border"><td :colspan="tableColumnCount"></td></tr>
          </tbody>
        </table>
      </DataTableWindow>
    </div>
    <!-- Round 20 loadE (F1): where copies of the rendered rows are measured (measureClones) while a new result set is
         shown in full: each row's cells at min- and max-content, in one layout. Filled and emptied within one task. -->
    <div v-if="docWindow" ref="cloneBoxRef" class="dt-probe" aria-hidden="true" inert></div>
  </div>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, inject, ref, shallowReactive, onMounted, onUnmounted, watch, nextTick, normalizeClass, type ComponentPublicInstance } from 'vue'
import { useVirtualizer, useWindowVirtualizer, defaultRangeExtractor, observeElementRect as observeElementRectDefault, type Range, type Virtualizer } from '@tanstack/vue-virtual'
import { useI18n } from 'vue-i18n'
import type { Column } from './types'
import Icon from '@/components/icons/Icon.vue'
import DataTableRow, { DataTableSizerRow, DataTableWindow, rowsPausable, type DataTableWindowState } from './DataTableRow'
import { TABLE_REGION_KEY } from '@/components/layout/tableRegion'
import { isNewResult } from '@/utils/resultSwap'
import { motionAllowed } from '@/utils/interactionSpring'
import { useColumnFit, type FitHooks, type WrapBox } from './dataTable/useColumnFit'
import { useBoxAnchor } from './dataTable/boxAnchor'
import { createWindowState, useDocumentWindow } from './dataTable/useDocumentWindow'
import { useWindowFocus } from './dataTable/useWindowFocus'
import { useRowHold } from './dataTable/useRowHold'
import { buildRenderRows, nextLaidOut, withPads, type RenderRow, type RowItem } from './dataTable/windowRows'
import { windowingOff } from './dataTable/probes'
import { holdReducedMotionRule } from './dataTable/reducedMotion'
import { holdScrollIdle } from './dataTable/scrollIdle'
import { useRowGrowth } from './dataTable/useRowGrowth'

const { t } = useI18n()

const emit = defineEmits<{
  sort: [key: string, order: 'asc' | 'desc']
  rowClick: [row: any]
  'update:selectedKeys': [keys: Array<string | number>]
  selectionChange: [keys: Array<string | number>]
}>()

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
  /**
   * Round 20 phase 2 (Gd): a table that windows its rows in its box draws up to this many rows (0: only its window).
   * The rows beyond the window are added in idle slices after the first paint, none while the page scrolls, until the
   * page of rows is drawn. With it, windowed or not, drawn rows out of view are paused, and every drawn row while the
   * page scrolls: a change of their record renders once they are in view with the page still (dataTable/useRowGrowth).
   * Not for a document-windowed table.
   */
  growRows?: number
  /** Round 20 phase 2 (Gd): no growth slice for now (the page is about to switch between page and box mode). */
  growHold?: boolean
  /**
   * Round 20 (triage 2, Gd): the page is still completing the rows it loaded (values that other requests bring after
   * the load): no drawn row is paused for being out of view until it lets go (dataTable/useRowGrowth).
   */
  pauseHold?: boolean
  /**
   * Round 20: a page table (the document scrolls it, not a bounded region) windows its rows against the document once
   * the page has more rows than virtualizeThreshold. Its columns, row heights and reading place stay those of the fully
   * rendered page (dataTable/useDocumentWindow). Read once, at setup.
   */
  windowScroll?: boolean
  /**
   * Round 20: what else a row's cells render from besides its record's fields (a lookup's result), so a document-windowed
   * table measures the record again when it changes.
   */
  measureSig?: (row: any) => string
  /**
   * Round 20 (decision 2): the query the rows answer (filters, page, order). Rows for the same query are a refresh, even
   * when none of the old records is left (the reader stays where they are); rows for another query are a new result set
   * (from the top). Without it, rows that share no record with the old ones are a new result set.
   */
  resultKey?: unknown
  /**
   * Round 20 (review 3, #2): the page hides the table for now (a tab's v-show). A document-windowed table measures
   * nothing and takes no row size while hidden (its nodes have no layout), and goes on once it shows again.
   */
  inactive?: boolean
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

// 表格容器引用
const tableWrapperRef = ref<HTMLElement | null>(null)
const bodyRef = ref<HTMLElement | null>(null)
/** Round 19 (P1): where a wrapped column's new content is measured on one line (the fit's probeWidths). */
const probeRef = ref<HTMLElement | null>(null)
/** Round 20: where a windowed table's refreshed records are measured off screen (the window's sandbox). */
const sandboxRef = ref<HTMLElement | null>(null)
/** Round 20: where copies of the rendered rows are measured while a new result set is shown in full. */
const cloneBoxRef = ref<HTMLElement | null>(null)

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
const observeElementRectNonZero = (instance: any, cb: (rect: { width: number; height: number }) => void) =>
  observeElementRectDefault(instance, (rect) => {
    if (rect.height > 0) cb(rect)
  })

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

/**
 * Where rows may be windowed: only inside a bounded table region, at every width (TablePageLayout's one decision,
 * useTableRegion); a table outside it, or while the page scrolls, renders every row.
 */
const tableRegion = inject(TABLE_REGION_KEY, null)
const windowedHere = computed(() => tableRegion?.value === true)

const DIMMED_BODY = { opacity: 0.6 }
// A parity probe's reference (windowingOff): a document-windowed table rendered as any other table renders a page in
// full, without the window's machinery (what the acceptance suite's reference build does to the usage tables).
const probeFull = !!props.windowScroll && windowingOff()
const threshold = () => (probeFull ? Infinity : props.virtualizeThreshold ?? 100)

/*
 * Round 20: a document-windowed table (windowScroll) shows the rows it has published: a refresh's records joining a
 * windowed list are measured first (dataTable/useDocumentWindow). Any other table shows the rows it is given.
 */
const docWindow = !!props.windowScroll && !probeFull
const windowState = createWindowState(docWindow ? props.data ?? [] : [], docWindow ? threshold() : Infinity)
// A reload keeps the rows it already has (same DOM nodes, same scroll position) and shows a thin progress bar; the
// skeleton is only for a load with nothing on screen yet. The table stays clickable throughout (no inert).
const tableData = computed<any[]>(() => (docWindow ? windowState.published.value : props.data) ?? [])
const hasRows = computed(() => tableData.value.length > 0)
const showSkeleton = computed(() => props.loading && !hasRows.value)
const refreshing = computed(() => props.loading && hasRows.value)

// The swap (round 11, S-08 / S-20): when the rows that arrive are a new result (another page, filter or order) the
// body fades in from .5 over 180ms, once, as a block; rows refreshed in place, or one coming in or going, change only
// themselves. Opacity only (the rows are laid out at once, the scroll position and the bars stay put). Round 20: rows
// for the query already shown are a refresh, also when no record of it is left (decision 2).
let shownKeys: string[] = []
let shownResult: unknown = props.resultKey
const keysOf = (rows: readonly any[] | null | undefined) => (rows ?? []).map((row, i) => String(resolveRowKey(row, i)))
/** The rows that changed answer the query already shown (a page that says which query its rows answer). */
const sameResult = () => {
  const key = props.resultKey
  const same = key !== undefined && key === shownResult
  shownResult = key
  return same
}
onMounted(() => {
  shownKeys = keysOf(tableData.value)
})
watch(
  tableData,
  (rows) => {
    const keys = keysOf(rows)
    const before = shownKeys
    shownKeys = keys
    const body = bodyRef.value
    if (!body || resultOfKeys.same || !isNewResult(before, keys) || !motionAllowed() || typeof body.animate !== 'function') return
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
const keyText = (row: any, index: number) => String(resolveRowKey(row, index))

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
  if (props.serverSideSort || !sortKey.value || !tableData.value) return tableData.value

  const key = sortKey.value
  const order = sortOrder.value

  // Stable sort (tie-break with original index) to avoid jitter when values are equal.
  return tableData.value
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
 * The columns' widths (round 18, G2; the gaps and the blank: dataTable/useColumnFit). From 768px every column's header
 * cell is 1px wide in the table's sizing (.dt-col), so a column is exactly as wide as its widest cell, and the blank
 * (.dt-filler, the one column without a width) takes the rest; the table stays at least as wide as all its content
 * (`min-w-max`). The data columns are all but the frozen actions and an explicit check box column: their gaps take the
 * extra (.dt-gl on the left of all but the first, .dt-gr on the right of all but the last). The blank sits right before
 * the frozen actions, or after the last column (that column, .dt-end, keeps the row's end inset). `width` gives a column
 * its own width. Column.flex no longer gives anyone the room: a former flex column of text wraps inside DEFAULT_WRAP.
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
const wrapBoxes = computed<Array<WrapBox | null>>(() =>
  props.columns.map((column, index) => {
    const cap = column.wrap ?? (column.flex && column.key !== 'actions' ? DEFAULT_WRAP : undefined)
    if (!cap) return null
    const align = column.align ?? classAlign(column.class) ?? 'left'
    // The cap grows by --dt-boost when the table has room to show the column's content on one line (the fit); a fixed
    // cap (Column.wrapFixed, review 3 #11) never does.
    return {
      col: index,
      cap,
      ...(column.wrapFixed ? { fixed: true } : {}),
      class: normalizeClass(['dt-wrap', { 'dt-wrap--end': align === 'right', 'dt-wrap--mid': align === 'center' }]),
      style: { maxWidth: column.wrapFixed ? `${cap}px` : `calc(${cap}px + var(--dt-boost, 0px))` }
    }
  })
)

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

// --- Virtual scrolling ---
// 是否启用虚拟化:仅在有界表格区内且行数超过阈值时开启。小列表全量渲染,彻底绕开虚拟器的
// 估算/测量/滚动补偿链路,消除可变行高导致的滚动抖动。Round 20: a document-windowed table, once its page is
// measured (windowReady).
const shouldVirtualize = computed(() =>
  (docWindow ? windowState.windowReady.value : windowedHere.value) && (sortedData.value?.length ?? 0) > threshold()
)
/** Rows windowed against the document (their measures stand for the rows not mounted). */
const docWindowed = () => docWindow && shouldVirtualize.value

/*
 * The column fit (dataTable/useColumnFit): the gaps, the one-line room, the sideways scroll, the frozen edges. Its hooks
 * into the document window are set once the window is (below).
 */
const fitHooks: FitHooks = {
  windowed: docWindowed,
  layoutChanged: () => {},
  afterCheck: () => {},
  beforeWrite: () => {},
  identityTall: () => false
}
const fit = useColumnFit({
  wrapper: tableWrapperRef,
  body: bodyRef,
  probe: probeRef,
  columns: () => props.columns,
  stickyFirstColumn: () => props.stickyFirstColumn,
  hasRows,
  wrapBoxes,
  cellClasses,
  dataGapCount,
  hooks: fitHooks
})
const { fitId, isScrollable, freezeInsets } = fit

/*
 * The box's own inline style: the frozen insets as its scroll padding, and, while rows are windowed, no scroll anchoring
 * (round 19): the window keeps the rows in view itself, and the browser's anchoring would move them a second time.
 */
const wrapperStyle = computed(() => ({
  scrollPaddingLeft: `${freezeInsets.value.left}px`,
  scrollPaddingRight: `${freezeInsets.value.right}px`,
  scrollPaddingTop: `${freezeInsets.value.top}px`,
  overflowAnchor: shouldVirtualize.value ? ('none' as const) : undefined
}))

// 行高只取 ResizeObserver 给出的 borderBoxSize。默认实现在 ref 回调里同步读 offsetHeight,
// 会在 Vue 打补丁途中强制布局；这里同步路径直接沿用当前已知高度(已测或估算),
// 真实高度由随后的 ResizeObserver 回调补上。
const measureRowFromObserver = (element: Element, entry: ResizeObserverEntry | undefined, instance: Virtualizer<HTMLElement, Element>) => {
  // A row the switch hides (a window row a scroll left behind) is not laid out: it keeps its size.
  if (entry && !(element as HTMLElement).hasAttribute('data-dt-hidden')) {
    const box = entry.borderBoxSize?.[0]
    const size = box ? box.blockSize : entry.contentRect.height
    if (!docWindow) return Math.round(size)
    // Round 20 (review 3, #2): a page that hides the table (another tab) leaves its rows without layout, each reported
    // 0 tall: a row keeps its size until the table shows again (a laid-out row is never 0 tall).
    if (props.inactive || size <= 0) return keptRowSize(element, instance)
    // Round 20: a document-windowed row keeps its fraction, and its size is always its size as a middle row of the
    // table. The 1px row line is each row's collapsed top border, half in the row above it: a row with a spacer (no
    // line) or nothing after it lays out that half shorter (62.5px for 63). Recorded as laid out, a row measured next to
    // a spacer would keep the short size once scrolled past, and its spacer would be short by the half.
    const next = nextLaidOut(element)
    return next && next.dataset.rowId !== undefined ? size : size + windowState.rowTrim
  }
  return keptRowSize(element, instance)
}
/** A row's size as last known (measured, else estimated), for a report that says nothing about it. */
function keptRowSize(element: Element, instance: Virtualizer<HTMLElement, Element>) {
  const index = instance.indexFromElement(element)
  return instance.measurementsCache[index]?.size ?? (props.estimateRowHeight ?? 56)
}

const windowOptions = computed(() => {
  const data = sortedData.value ?? []
  const on = shouldVirtualize.value
  void windowState.heightsVersion.value
  const pin = windowState.pinnedKey.value
  const pinIndex = pin === null || !on ? -1 : data.findIndex((row, index) => keyText(row, index) === pin)
  return {
    count: on ? data.length : 0,
    enabled: on,
    getItemKey: (index: number) => {
      const row = data[index]
      return row != null ? resolveRowKey(row, index) : index
    },
    estimateSize: (index: number) => {
      const row = data[index]
      return (row != null ? windowState.measures.get(keyText(row, index))?.h : undefined) || windowState.typicalHeight || (props.estimateRowHeight ?? 56)
    },
    overscan: props.overscan ?? 5,
    scrollMargin: windowState.bodyOrigin.value,
    initialRect: { width: typeof window === 'undefined' ? 0 : window.innerWidth, height: typeof window === 'undefined' ? 600 : window.innerHeight },
    // Measured in the observer's own callback, so a correction it makes lands in the frame it was seen in.
    useAnimationFrameWithResizeObserver: false,
    measureElement: measureRowFromObserver,
    rangeExtractor: (range: Range) => {
      const base = defaultRangeExtractor(range)
      // The window's own range, read by renderRows (the switch's hidden rows are those outside it).
      windowState.windowSpan = base.length ? [base[0], base[base.length - 1]] : null
      if (pinIndex < 0 || base.includes(pinIndex)) return base
      return [...base, pinIndex].sort((a, b) => a - b)
    }
  }
})

/* Round 20 phase 2 (Gd): the box window's growth to the whole page and the paused rows (dataTable/useRowGrowth). */
const growth = useRowGrowth({
  growRows: () => props.growRows,
  hold: () => !!props.growHold,
  pauseHold: () => !!props.pauseHold,
  threshold,
  pausable: rowsPausable(getCurrentInstance()),
  docWindow,
  shouldVirtualize,
  sortedData,
  body: bodyRef,
  wrapper: tableWrapperRef
})
const { pauseRows } = growth

/* Round 20 (review 3, #4): the box window's reading place as it comes on or goes off (dataTable/boxAnchor). */
const boxAnchor = docWindow
  ? null
  : useBoxAnchor({
      wrapper: tableWrapperRef,
      body: bodyRef,
      shouldVirtualize,
      sortedData,
      keyText,
      // The starts for the options just set (getMeasurements: private in TanStack's types only; measurementsCache lags).
      starts: () => (rowVirtualizer.value as unknown as { getMeasurements(): Array<{ start: number } | undefined> }).getMeasurements()
    })

const rowVirtualizer = (docWindow ? useWindowVirtualizer(windowOptions as any) : useVirtualizer(computed(() => ({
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
  // Round 20 phase 2 (Gd): the window plus the rows grown around it (undefined: TanStack's own range).
  rangeExtractor: growth.extractor.value,
  initialOffset: () => boxAnchor?.seed() ?? 0,
})))) as unknown as import('vue').Ref<Virtualizer<any, Element>>

const virtualItems = computed(() => rowVirtualizer.value.getVirtualItems())

// Round 20: in document coordinates a row's start includes the body's own offset (scrollMargin); the spacers are the body's.
const virtualPaddingTop = computed(() => {
  const items = virtualItems.value
  return items.length > 0 ? items[0].start - (rowVirtualizer.value.options.scrollMargin || 0) : 0
})

const virtualPaddingBottom = computed(() => {
  const items = virtualItems.value
  if (items.length === 0) return 0
  return rowVirtualizer.value.getTotalSize() - (items[items.length - 1].end - (rowVirtualizer.value.options.scrollMargin || 0))
})

/** The header rows before the records (aria-rowindex counts from the first header row). */
const headRowCount = computed(() => headerRows.value.length)
const measureRowComponent = (instance: any) => {
  const el = (instance as ComponentPublicInstance | null)?.$el as HTMLElement | undefined
  // A document-windowed row's index is its attribute, written here (the virtualizer reads it next) and not passed
  // down: a new attribute re-rendered the row, so every row the switch to the window keeps would render again.
  const place = docWindow ? (instance as { $props?: { place?: { index: number } } } | null)?.$props?.place : undefined
  if (el && place) {
    const index = String(place.index)
    if (el.dataset.index !== index) el.dataset.index = index
    // Its row number for a screen reader, among the page's rows (most are not mounted).
    const rowIndex = String(headRowCount.value + place.index + 1)
    if (el.getAttribute('aria-rowindex') !== rowIndex) el.setAttribute('aria-rowindex', rowIndex)
  }
  // Round 20 phase 2 (Gd): the ref is set on every drawn row while rows are paused, also when none is windowed.
  if (el && shouldVirtualize.value) rowVirtualizer.value.measureElement(el as Element)
  growth.seeRow(el, instance)
}

/*
 * Round 20 (x2, every engine): a row that leaves the window stops being observed as soon as it leaves, in the flush that
 * removed it. TanStack measures the rows in its ResizeObserver's own callback and lets go of rows that have left there
 * too, but the window it changes there is drawn after the callback (Vue flushes in that callback's microtasks): a row it
 * then removes was still observed, and its last report (a 0x0 size) was held back to the next frame ("ResizeObserver loop
 * completed with undelivered notifications"). measureElement(null) lets go of every row no longer in the document.
 */
if (docWindow) watch(virtualItems, () => rowVirtualizer.value.measureElement(null), { flush: 'post' })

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
    // Round 20: never a document-windowed table: its offset 0 is the page's top, not the list's.
    if (shouldVirtualize.value && !docWindow) rowVirtualizer.value.scrollToOffset(0)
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
// stable key cannot be compared across reloads and never scroll on their own. Round 20 (decision 2): rows the page
// says answer the same query are a refresh, whatever they share.
const isStableKey = (key: RowIdentityToken) => typeof key === 'string' || typeof key === 'number'
const sharesNoRow = (current: RowIdentityToken[], previous: RowIdentityToken[]) => {
  if (!current.length || !previous.length || ![...current, ...previous].every(isStableKey)) return false
  const previousKeys = new Set(previous)
  return !current.some((key) => previousKeys.has(key))
}
/**
 * Whether the rows that changed (this flush) answer the query already shown; read by every watcher of the change.
 * Round 20 (review 3, #3): a document-windowed table's rows change when it publishes them, and it publishes each answer
 * as what it decided when the answer came (a refresh or a new result set, by the page's key): that decision stands.
 */
const resultOfKeys = { same: false }
watch(rowIdentityKeys, () => (resultOfKeys.same = docWindow ? !windowState.shownFresh : sameResult()), { flush: 'pre' })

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
    // Round 20 (review 3, #3): where the page says which query its rows answer, another query starts from the top
    // whatever it shares (a page size of 500 after 100); without it, a batch that shares no row does.
    const newPage =
      previous.length > 0 && current.length > 0 && (props.resultKey !== undefined ? !resultOfKeys.same : sharesNoRow(current, previous))
    fit.setRefresh(previous.length > 0 && current.length > 0 && !newPage)
    if (newPage) scrollToTopSoon()
    // Round 19 (P1): a row that left the page takes its wrap widths with it; it may have been a column's widest.
    fit.pruneRows(new Set((sortedData.value ?? []).map((row, index) => keyText(row, index))))
    if (hasSameRowIdentitySet(current, previous)) return

    if (docWindow) {
      // Round 20: a record keeps its measured height through a refresh (a prepend and a trimmed tail): only the sizes of
      // records that left are dropped; a record never seen is estimated from its measure.
      const kept = new Set<unknown>(current)
      const cache = rowVirtualizer.value.itemSizeCache
      for (const key of [...cache.keys()]) if (!kept.has(key)) cache.delete(key)
      rowVirtualizer.value.measureElement(null)
      const pinned = windowState.pinnedKey.value
      if (pinned !== null && !current.some((key) => String(key) === pinned)) windowState.pinnedKey.value = null
      const measures = windowState.measures
      if (measures.size > 4 * Math.max(current.length, 50)) {
        const live = new Set(current.map((key) => String(key)))
        for (const key of [...measures.keys()]) if (!live.has(key)) measures.delete(key)
      }
      return
    }

    // The virtualizer owns caches across option updates. A new page/filter result
    // must release detached rows and sizes, while pure reordering keeps them.
    rowVirtualizer.value.measureElement(null)
    rowVirtualizer.value.measure()
  },
  { flush: 'post' }
)

/*
 * The rows the template renders (dataTable/windowRows). Round 19 (P1): a row's place is handed in a holder kept per
 * record and updated here, not as a number: records arriving above a row move its place without changing any of its
 * props, so a live refresh renders the new rows only. An unwindowed row's data-index (its place, for the swipe select)
 * is written after the patch (syncRowPlaces); a windowed row keeps it as an attribute of its own.
 */
const rowPlaces = new WeakMap<object, { index: number }>()
const placeOf = (row: any, index: number) => {
  if (row === null || typeof row !== 'object') return { index }
  let place = rowPlaces.get(row)
  if (!place) rowPlaces.set(row, (place = shallowReactive({ index })))
  else place.index = index
  return place
}
/** The rows are windowed now (a print draws them all). */
const windowing = computed(() => shouldVirtualize.value && !windowState.printing.value)
const renderRows = computed<RenderRow[]>(() => {
  const data = sortedData.value ?? []
  if (windowing.value) return buildRenderRows(data, virtualItems.value, windowState.keepRange.value, windowState.rowTrim, placeOf)
  return data.map((row, index) => ({ index, row, measure: false, place: placeOf(row, index) }))
})
const syncRowPlaces = () => {
  if (windowing.value) return
  const body = bodyRef.value
  if (!body) return
  const rows = renderRows.value
  const heads = headRowCount.value
  let at = 0
  for (const tr of body.children) {
    if (!(tr instanceof HTMLElement) || tr.dataset.rowId === undefined) continue
    const item = rows[at++]
    if (!item || item.gap) break
    const index = String(item.index)
    if (tr.dataset.index !== index) tr.dataset.index = index
    if (docWindow) {
      const rowIndex = String(heads + item.index + 1)
      if (tr.getAttribute('aria-rowindex') !== rowIndex) tr.setAttribute('aria-rowindex', rowIndex)
    }
  }
}
watch(renderRows, syncRowPlaces, { flush: 'post' })
// Review RB #5: a header that gains or loses its group row moves every row's number (aria-rowindex).
watch(headRowCount, syncRowPlaces, { flush: 'post' })
onMounted(syncRowPlaces)
// Round 20 phase 2 (Gd): another page, filter or order draws its window alone again; rendered rows go on growing.
watch(rowIdentityKeys, (current, previous) => growth.keysChanged(current, previous), { flush: 'pre' })
watch(renderRows, () => growth.rowsRendered(), { flush: 'post' })
/**
 * Round 20: the switch's hidden rows (renderRows), hidden in the patch that leaves them out of the window, before the
 * frame: display none, so the table lays out and paints only the window's rows, as it will once they are unmounted. A
 * row the window takes back (a scroll during the switch) is shown again in the same way.
 */
let hiddenCount = 0
const syncHidden = () => {
  if (!docWindow) return
  const body = bodyRef.value
  if (!body || (!windowState.keepRange.value && !hiddenCount)) return
  const rows = windowState.keepRange.value && windowing.value ? (renderRows.value.filter((item) => !item.gap) as RowItem[]) : []
  const trs = (Array.from(body.children) as HTMLElement[]).filter((tr) => tr.dataset.rowId !== undefined)
  // Round 21: the body's record rows are the list's rows in its order (keyed), so each is paired with its item by
  // place: the switch's first step hides some 480 rows of 500, and looking each up by key (a read of the record and of
  // the table's key prop) was 3 ms of its task at 6x. By key only when the body does not hold the list's rows.
  const byKey = rows.length && trs.length !== rows.length ? new Set(rows.flatMap((item) => (item.hidden ? [keyText(item.row, item.index)] : []))) : null
  let count = 0
  trs.forEach((tr, i) => {
    const want = byKey ? byKey.has(tr.dataset.rowId as string) : !!rows[i]?.hidden
    if (want) count++
    if (want === tr.hasAttribute('data-dt-hidden')) return
    if (want) {
      tr.setAttribute('data-dt-hidden', '')
      tr.style.display = 'none'
    } else {
      tr.removeAttribute('data-dt-hidden')
      tr.style.removeProperty('display')
    }
  })
  hiddenCount = count
}
watch(renderRows, syncHidden, { flush: 'post' })

/** Read by the window of rows in its own render, so only it follows the scroll (one stable function for its prop). */
const windowSource = (): DataTableWindowState => {
  const rows = renderRows.value
  if (!windowing.value) return { rows, top: 0, bottom: 0 }
  const top = virtualPaddingTop.value
  const bottom = virtualPaddingBottom.value
  return { rows: withPads(rows, top, bottom), top, bottom }
}

/* Round 20: the document window (dataTable/useDocumentWindow), the sizing rows and the sandbox it draws in. */
const SANDBOX_PLACE = { index: 0 }
const sandboxSource = (): DataTableWindowState => ({ rows: windowState.sandboxBatch.value, top: 0, bottom: 0 })
/** A sandbox column's width as the height pass last wrote it (the pass writes the columns themselves). */
const sandboxColWidth = (i: number) => (windowState.sandboxWidths[i] === undefined ? 'auto' : `${windowState.sandboxWidths[i]}px`)
const sizerSource = (): DataTableWindowState => ({ rows: windowState.sizerRows.value, top: 0, bottom: 0 })

const docWin = docWindow
  ? useDocumentWindow({
      state: windowState,
      data: () => props.data,
      columns: () => props.columns,
      stickyFirstColumn: () => props.stickyFirstColumn,
      threshold,
      estimateRowHeight: () => props.estimateRowHeight ?? 56,
      measureSig: () => props.measureSig,
      resultKey: () => props.resultKey,
      inactive: () => !!props.inactive,
      wrapper: tableWrapperRef,
      body: bodyRef,
      sandbox: sandboxRef,
      cloneBox: cloneBoxRef,
      sortedData,
      shouldVirtualize,
      hasRows,
      virtualizer: rowVirtualizer as unknown as import('vue').Ref<Virtualizer<Window, Element>>,
      keyText,
      resolveRowKey,
      keysOf,
      fillerAt,
      tableColumnCount,
      viewTop: (wrapper) => viewOf(wrapper).top(),
      fit
    })
  : null
if (docWin) Object.assign(fitHooks, docWin.fitHooks)

/* The reading place while every row is rendered (round 19; round 20's decisions for a document-windowed table). */
useRowHold({
  wrapper: tableWrapperRef,
  body: bodyRef,
  rowKeys: rowIdentityKeys,
  active: () => !shouldVirtualize.value,
  decisions: docWindow,
  // A refresh of the rows shown: the same query, where the page says which (decision 2); else rows in common.
  isRefresh: (current, previous) =>
    previous.length > 0 && (props.resultKey !== undefined ? resultOfKeys.same : !sharesNoRow(current, previous)),
  viewOf
})

/* Keyboard focus in the window (dataTable/useWindowFocus). */
const windowFocus = docWindow
  ? useWindowFocus({ wrapper: tableWrapperRef, body: bodyRef, sortedData, shouldVirtualize, pinnedKey: windowState.pinnedKey, keyText })
  : null
const onBodyFocusIn = (event: FocusEvent) => windowFocus?.onBodyFocusIn(event)

// The table's size tracking (sideways scroll, the frozen edges, the header's height), from its first render.
onMounted(fit.attach)

// With reduced motion nothing in a table transitions (dataTable/reducedMotion: the rule exists only then).
let releaseMotionRule: (() => void) | null = null
onMounted(() => {
  releaseMotionRule = holdReducedMotionRule()
})
onUnmounted(() => releaseMotionRule?.())

// Round 20 (review 3, #16): the page's scroll listeners (dataTable/scrollIdle) are there while a table is. Released
// after the window's own unmount (registered above), so what still waits for a scroll to end finds itself retired.
let releaseScrollIdle: (() => void) | null = null
onMounted(() => {
  releaseScrollIdle = holdScrollIdle()
})
onUnmounted(() => releaseScrollIdle?.())

// 数据/列变化时重新检查滚动状态
// The sideways scroll is read in the ResizeObserver's callback only (after layout, no forced reflow): new rows or
// columns resize the table, and newly observed frozen cells report at once. Round 19 (P1): another set of columns is
// measured again, all its rows; the first rows (or none left) fit again too. Rows coming and going otherwise fit only
// through what they change (the body's mutations, a row that left, a header cell).
watch(
  [() => tableData.value.length, columnsSignature],
  async ([length, columns], [lengthBefore, columnsBefore]) => {
    await nextTick()
    if (fit.hasObserver()) fit.observeHeaderCells()
    if (columns !== columnsBefore) {
      fit.markAllRowsDirty()
      // Round 20: another set of columns: every record is measured again.
      docWin?.columnsChanged()
    }
    if (columns !== columnsBefore || (length > 0) !== (lengthBefore > 0) || !fit.hasObserver()) fit.scheduleFit()
  },
  { flush: 'post' }
)

// Round 19 (P1): the body is watched for new content only while a column may wrap.
watch(() => wrapBoxes.value.some(Boolean), (on) => {
  if (fit.tracking()) fit.watchBody(on)
})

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
  /** Round 20 phase 2: the table draws every row of its page now (none windowed, or grown to them all). */
  rowsAllDrawn: growth.allDrawn,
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
/* Round 20 (p2 §3.3, the owner: the columns move once when a list first opens; "量好再显示", show it once it is measured):
   while the skeleton shows there are no rows, and an automatic table sizes its columns by their labels alone, packed to
   the left with the blank taking the rest. When the rows came the labels moved to the columns the rows need (users 713 px,
   audit logs 959 px at 1920). Now the header keeps its band, its line and its height while the skeleton shows, and its
   labels show with the first rows, in the frame that lays them out and fits them (the fit runs in that frame's
   ResizeObserver step, before it is painted), so the first columns seen are the settled ones. Only the pixels: nothing
   is laid out differently, and opacity (not visibility) keeps the labels in the accessibility tree and a focused header
   control focused (a sort that reloads an empty list from the server shows the skeleton under it). Review #8: a control
   with keyboard focus (and its ring), and a check box that can be used (a page's own select-all), stay visible; :where()
   keeps the rule's weight as it was. */
.table-header.dt-veiled .sticky-header-cell > :where(:not(:focus-visible, :has(:focus-visible), :has(input[type='checkbox']:enabled))) {
  opacity: 0;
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
/* Round 20: the fit declares the gap on each cell (useColumnFit), unregistered, so it would be inherited by everything
   in the cell and every gap change would restyle the cells' content too. The cells' children take none (an unset value:
   var() falls back to 0); a .dt-gap-reader below a cell gets the gap from the fit. */
.table-wrapper :deep(:where(.dt-col > *)) {
  --dt-gap-half: initial;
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
  /* The capped ancestor matches every sibling with that class substring (Selectors 4 "n of S").
     A bare [class*=...] ancestor makes Blink restyle the entire document whenever a modal toggles a
     class on html or body. :where keeps the existing specificity. */
  .table-wrapper :deep(td.dt-col:not(.dt-fixed) :is(.ld-c, .cd-wrap, .table-identity, .table-identity-box, [class*='max-w-']):not(:is(.ld-c, .cd-wrap, .table-identity, .table-identity-box, :where(:nth-child(n of [class*='max-w-'])), .dt-wrap) *)) {
    width: max-content;
  }
  .table-wrapper :deep(td.dt-col:not(.dt-fixed) [class*='max-w-']:not(.truncate, .whitespace-nowrap, :is(.ld-c, .cd-wrap, .table-identity, .table-identity-box, :where(:nth-child(n of [class*='max-w-'])), .dt-wrap) *)) {
    white-space: normal;
  }
  .table-wrapper :deep(td.dt-col.text-right:not(.dt-fixed) [class*='max-w-']:not(:is(.ld-c, .cd-wrap, .table-identity, .table-identity-box, :where(:nth-child(n of [class*='max-w-'])), .dt-wrap) *)) {
    margin-left: auto;
  }
  /* Anything else a cell holds is at least as wide as its whole line: at 1px a column would size to its content's
     narrowest wrap (a block of white-space: normal text, a capsule allowed to wrap), which the table's old sizing never
     did (it gave every column its widest content). Light (one class and the scope), so a page's own rule still wins. A
     column whose content may wrap says so (Column.wrap); a column with a width of its own (Column.width) wraps in it. */
  .table-wrapper :deep(:where(td.dt-col:not(.dt-fixed) > :not(.ld-c, .cd-wrap, .table-identity, .table-identity-box, [class*='max-w-'], .dt-wrap, .dt-sz-carrier))) {
    min-width: max-content;
  }
  /* Round 20 (xb): a sizing row's cell holds its content in a carrier (.dt-sz-carrier): the rule reaches through it. */
  .table-wrapper :deep(:where(td.dt-col:not(.dt-fixed) > .dt-sz-carrier > :not(.ld-c, .cd-wrap, .table-identity, .table-identity-box, [class*='max-w-'], .dt-wrap))) {
    min-width: max-content;
  }
  /* Chromium breaks a line at a <wbr> even under white-space: nowrap (measured): in a one-line column it would wrap
     there and its column shrink to the longest piece. A column that may wrap (its .dt-wrap box, or a width of its own)
     keeps them, and so does a capped block that wraps inside its cap (an e-mail before its "@"). */
  .table-wrapper :deep(td.dt-col:not(.dt-fixed) wbr:not(:is(.dt-wrap, .ld-c, .cd-wrap, .table-identity, .table-identity-box, :where(:nth-child(n of [class*='max-w-']))) *)) {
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
   prompt audit's preview: 3,198px at 412px); the full text stays in the row's detail.
   Round 20 (item 6, round 19's "WebKit: the fit stops short"): a table box. WebKit leaves the max-width of a
   max-content block out of its cell's intrinsic widths (fixed or calc alike; measured in WebKit 27.2): a column sized
   to its cells (width: 1px) took the box's whole one-line text, the box wrapped at its cap inside a wider column, and a
   boost widened nothing, so the fit gave the room it counted for its boosts to nothing and stopped up to 136.5px short
   of its fixed point. A table box's widths are capped by its max-width in WebKit as in Chromium and Firefox (long,
   short, unbreakable, boosted: the same widths, heights and placement as the block in Chromium and Firefox). */
.table-wrapper :deep(.dt-wrap) {
  display: table;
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
   the table (the fit's measureIdentity, dataTable/useColumnFit). */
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
  /* Round 20 (xb): also a sizing row's wrap box, one level down in its carrier (.dt-sz-carrier). */
  .dt-layout-table :deep(:is(.sticky-col-left, .sticky-col-left-second) > .dt-wrap),
  .dt-layout-table :deep(:is(.sticky-col-left, .sticky-col-left-second) > .dt-sz-carrier > .dt-wrap) {
    max-width: min(60vw, 260px) !important;
  }
  /* Freezing would force a third line: the identity scrolls with the table. Round 20 (E1): the fit writes that to the
     identity cells alone, through the table's own rules (dataTable/useColumnFit: `left: auto`, no edge shade); a class
     on the wrapper restyled every row. */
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

/* Round 20: a document-windowed table's sizing rows (DataTableSizerRow): no height, no paint, but part of the
   column width computation. No border: a 1px row line would add half a pixel to the table.
   Round 20 (xb, cross-engine): not `visibility: collapse`. WebKit and Gecko count a collapsed row's content in the scroll
   box's overflow (the box scrolled 20–500px vertically; WebKit's classic scrollbar narrowed every column by 12px), Gecko
   collapses flex items under the inherited `collapse` (their width contribution went to 0), and older WebKit rendered a
   collapsed row as hidden, its height kept (WebKit bug 8735). Instead each cell's content sits in a zero-height carrier
   with its overflow clipped, the cell has no vertical padding or border, so the row is 0 tall in every engine; the
   carrier is a plain block holding the content, so the cell's min- and max-content widths are the content's. */
.table-wrapper > table > tbody.dt-sizer > tr {
  visibility: hidden;
}
.table-wrapper > table > tbody.dt-sizer > tr > td {
  height: 0;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  border-top-width: 0 !important;
  border-bottom-width: 0 !important;
}
/* Positioned, so it is the containing block of every positioned piece inside it: WebKit (27.2) let a positioned
   descendant's overflow past a static overflow:hidden box (the admin e-mail cell: 18px of scroll at 1920). */
.table-wrapper > table > tbody.dt-sizer > tr > td > .dt-sz-carrier {
  display: block;
  position: relative;
  height: 0;
  overflow: hidden;
}
/* What the window measures is never transitioned: with reduced motion every element has a 0.01ms transition of every
   property, and a read in the frame of a change would see the old value. */
.table-wrapper > table > tbody.dt-sizer *,
.table-wrapper .dt-sandbox,
.table-wrapper .dt-sandbox * {
  transition-property: none !important;
}
/* The window's spacers (see the template): the row carries the height, the cell none and no line. Never transitioned
   (reduced motion's global 0.01ms transition would keep the old height until the next frame). */
.table-wrapper > table > tbody > tr.dt-spacer,
.table-wrapper > table > tbody > tr.dt-spacer > td.dt-spacer-cell {
  transition-property: none !important;
}
/* Round 20 (round 19's problem 1): with reduced motion nothing in a table transitions: a rule present only while motion
   is reduced (dataTable/reducedMotion.ts; as a fixed rule here it cost every element of the page a style check). */
/* Round 20 (x2): the scroll box's own height hold (pinExtent, a min-height) is never transitioned either. With reduced
   motion a raised hold kept the old min-height for one frame (getComputedStyle still gave it): the fit's hold
   (holdExtentForFit) was written, the scrollbar went in the same callback, and the box and <html> shrank by it all the
   same (WebKit's loop notice). The box has no transition of its own (none in full motion: durations are 0). */
.table-wrapper {
  transition-property: none;
}
.table-wrapper > table > tbody > tr.dt-spacer > td.dt-spacer-cell {
  height: 0;
  padding: 0;
  border: none;
}
/* The sandbox's passes (heightPass, minPass, maxPass): the height pass lays the records out at the live column widths; the min and max
   passes give every cell its own intrinsic width (a block at min-content or max-content) with its wrap box uncapped. */
.table-wrapper .dt-sandbox .dt-sb-pad > td {
  height: 0;
  padding: 0 !important;
}
/* Round 20 (xb): the min and max passes compare records measured at different times, so they read the cells without the
   fit's gap (--dt-gap-half, in every data cell's padding): a record measured after a refresh (gap 10.25px) beat a
   wider one measured at load (gap 0) by the 20.5px of padding, and the sizing row carried the narrower content (WebKit,
   admin 1920, S0 -> S1: the cost column 12.64px short until the wider row mounted; the fit then flipped as the reader
   scrolled). Every cell gets the same gap in the table, so the widest content is still the widest cell.
   The gap is the table's own rule on its cells (and its readers), so it is cleared on them, over that rule; the copies
   of rendered rows (measureClones) sit outside the rule's reach already. */
.table-wrapper .dt-sandbox:is(.is-min, .is-max) .dt-sb-table > tbody > tr > td,
.table-wrapper .dt-sandbox:is(.is-min, .is-max) .dt-sb-table > tbody > tr > td .dt-gap-reader {
  --dt-gap-half: 0px !important;
}
.table-wrapper .dt-sandbox.is-min .dt-sb-table > tbody > tr > td {
  display: block !important;
  width: min-content !important;
}
.table-wrapper .dt-sandbox.is-max .dt-sb-table > tbody > tr > td {
  display: block !important;
  width: max-content !important;
}
.table-wrapper .dt-sandbox.is-min .dt-sb-table > tbody > tr > td > .dt-wrap.dt-wrap {
  width: min-content !important;
  max-width: none !important;
}
.table-wrapper .dt-sandbox.is-max .dt-sb-table > tbody > tr > td > .dt-wrap.dt-wrap {
  width: max-content !important;
  max-width: none !important;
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
