import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useDebounceFn, useEventListener } from '@vueuse/core'
import { columnNeedOf } from '@/components/common/dataTable/useColumnFit'

/**
 * A list on paper (batch 3 page guide §1, after the accounts page): from 1024px the whole page scrolls and the table's
 * header sticks under the floating bar, while the table fits its paper. A table wider than its paper (optional columns
 * shown) keeps the bounded region instead (TablePageLayout's table layout), which scrolls both ways under its own
 * sticky header: a header in a box that scrolls sideways cannot stick to the page. Below 1024px the mobile list plan's
 * layout is kept as it was.
 *
 * Whether the table fits is read on the table's scroll box: its content wider than the box. Each mode keeps itself:
 * the page mode leaves only when the table overflows there, the region mode only when it fits beside the region's
 * scrollbar gutter as well, so a table within a gutter's width of the paper never flips between the two.
 */

/**
 * The narrowest DataTable's columns go with what they show now (round 20): the table less what DataTable's fit gives
 * back once it runs — the blank before the actions (.dt-filler), the extra gap between data columns (--dt-gap-half on
 * each .dt-gl and .dt-gr side) and the one-line room it gave wrapped columns (--dt-boost-<i>). The fit runs a moment
 * after a change (a frame, or more while the browser is busy); until then the table can be wider than its box with
 * columns that fit it (a wider value arriving into the gaps of the narrower one before it). This width is the same
 * before and after the fit.
 *
 * Round 20 phase 2: DataTable's fit keeps its gap and boosts in its own stylesheet (dataTable/fitSheet), not on the
 * wrapper, so the read below finds neither there and would give the drawn width less the blank. The fit's own answer
 * comes first (columnNeedOf: fitGaps's `need`, read now, by this box); the read from the wrapper stays for a table
 * whose fit is not attached (and for a table that still carries the values inline).
 */
export function tableNeed(box: HTMLElement, table: HTMLTableElement): number {
  const own = columnNeedOf(box)
  if (own !== null) return own
  const half = parseFloat(box.style.getPropertyValue('--dt-gap-half')) || 0
  let gives = 0
  for (let i = 0; i < box.style.length; i++) {
    const name = box.style[i]
    if (name.startsWith('--dt-boost-')) gives += parseFloat(box.style.getPropertyValue(name)) || 0
  }
  for (const cell of Array.from(table.tHead?.rows[0]?.cells ?? [])) {
    if (cell.classList.contains('dt-filler')) gives += cell.getBoundingClientRect().width
    else gives += half * (Number(cell.classList.contains('dt-gl')) + Number(cell.classList.contains('dt-gr')))
  }
  return table.getBoundingClientRect().width - gives
}

/** Columns told apart by their keys (usePaperList's `columns`): two sets whose headers read the same still differ. */
export const columnKeys = (columns: readonly { key: string }[]) => JSON.stringify(columns.map((column) => column.key))

/**
 * The box is drawn scaled (a transform: a dialog's entrance at 0.98, say), so a drawn width is not its laid-out one
 * (offsetWidth). Its widths are read from the layout then (scrollWidth), as before round 20. The paper lists are pages,
 * never scaled today; DataTable's checkScrollable has the same guard.
 */
export const drawnScaled = (box: HTMLElement) => Math.abs(box.getBoundingClientRect().width - box.offsetWidth) > 1

/** How long the page mode waits for DataTable to fit its gaps to wider columns that fit (see usePaperList). */
export const GAP_FIT_WAIT_MS = 2000

export function usePaperList(options: {
  /** The paper's table area (the element around DataTable) */
  area: Ref<HTMLElement | null>
  /** DataTable's scroll box (its exposed tableWrapperEl) */
  scrollBox: () => HTMLElement | null
  /** From 1024px */
  desktop: Ref<boolean>
  /**
   * The shown columns, told apart by their keys (columnKeys(columns)): another set measures again (hiding a column can
   * change nothing any observer sees), and leaves the region if it fits the page mode. Without it, the header's text.
   */
  columns?: () => string
}) {
  const fits = ref(true)
  const pageScroll = computed(() => options.desktop.value && fits.value)

  let frame = 0
  /*
   * Round 20 (the accounts page's flip-flop, 2026-12-05): the two modes do not measure the same table. In the page mode
   * the page has a scrollbar of its own, and a region with more rows than DataTable's threshold windows them (its table
   * only as wide as the rows it draws), so fitting the region does not prove fitting the page mode. And a table can be
   * wider for a moment while rows mount. Now:
   * - the page mode leaves for an overflow that lasts: still there once the browser is idle, the table no narrower; a
   *   table wider only by DataTable's gaps (its columns fit) is DataTable's to fit, and is given 2 s from the first time
   *   it was seen so (however its width moves meanwhile);
   * - the region leaves only for a page mode whose box the columns of its drawn rows fit (the region's own box is
   *   narrower or wider by the bars): once the paper is wider than the one the table overflowed by at least as much as
   *   it overflowed; for another set of columns (by their keys); or, when its columns overflowed, once it draws every
   *   row (no windowing) — the same table in a box at least as wide fits there too. Never because its first rows alone
   *   fit. A region taken at the 2 s deadline (the columns fitted all along, DataTable never fitted its gaps) does not
   *   leave for every row drawn: those columns fitted the page mode's box before the switch too, so it proves nothing,
   *   and the region still draws every row in its first frames (its window of rows comes a frame later), which took
   *   the page mode back at once, to wait 2 s again (the follow-up of 2026-12-05). It leaves for the wider paper or
   *   other columns; until then it stays the region.
   * Each switch back is to a page mode the table fits, or follows a change from outside: the modes cannot alternate.
   * A region taken for columns that overflow cannot leave through those first frames either: every row drawn, its
   * columns need what they needed a frame before, more than the page mode's box, unless the rows' content has changed.
   * Whether the table fits is read on the table itself, not on its box's scrollWidth (which counts DataTable's edge
   * shades sticking out past a table that fits), on what its columns need at the least (tableNeed: a table wider only
   * by gaps DataTable has not yet fitted to a wider value does not overflow; a table that fits its box is stretched to
   * it). The page mode leaves only while the table as drawn overflows too; the region stays while the page mode's box
   * is narrower than that need.
   */
  /**
   * The page mode's lasting overflow: the paper and the box it had, by how much, with which columns, and whether it was
   * owed (the columns fitted; only DataTable's gaps overflowed until the 2 s deadline).
   */
  let overflowed: { paper: number; box: number; by: number; head: string; owed: boolean } | null = null
  /** An overflow the page mode has seen whose columns need more than the box: the narrowest need since, and whether the browser has been idle since. */
  let settling: { need: number; ready: boolean } | null = null
  /**
   * The same overflow seen with columns that fit (only DataTable's gaps overflow): one deadline, GAP_FIT_WAIT_MS from
   * the first time it was seen so (`due` once over). The table's width moving meanwhile does not restart it; only a
   * table that fits again ends it.
   */
  let owing: { due: boolean } | null = null
  let cancelSettle = () => {}
  let cancelOwing = () => {}
  /** Looks again once the browser is idle (a 250 ms timer without requestIdleCallback). */
  const settleWhenIdle = () => {
    cancelSettle()
    const done = () => {
      if (settling) settling.ready = true
      schedule()
    }
    if (typeof requestIdleCallback === 'function') {
      const handle = requestIdleCallback(done, { timeout: 1000 })
      cancelSettle = () => cancelIdleCallback(handle)
    } else {
      const handle = window.setTimeout(done, 250)
      cancelSettle = () => clearTimeout(handle)
    }
  }
  const startOwing = () => {
    cancelOwing()
    owing = { due: false }
    const handle = window.setTimeout(() => {
      if (owing) owing.due = true
      schedule()
    }, GAP_FIT_WAIT_MS)
    cancelOwing = () => clearTimeout(handle)
  }
  /** The overflow is over (the table fits, or the mode changed): no wait left. */
  const clearWaits = () => {
    settling = null
    owing = null
    cancelSettle()
    cancelOwing()
  }
  /** The paper's width as the page mode has it, read the same in either mode: the table area plus the page's scrollbar. */
  const paper = () => (options.area.value?.getBoundingClientRect().width ?? 0) + window.innerWidth - document.documentElement.clientWidth
  /** The table draws every row: DataTable windows none (no spacer row above or below the drawn ones). */
  const drawsAllRows = (table: HTMLTableElement | null) => !!table && !table.querySelector(':scope > tbody > tr[aria-hidden="true"]')
  const measure = () => {
    frame = 0
    const box = options.scrollBox()
    if (!box || !box.clientWidth) return
    const table = box.querySelector<HTMLTableElement>(':scope > table')
    const head = options.columns ? options.columns() : (table?.tHead?.rows[0]?.textContent ?? '')
    // The table's own width against the box: DataTable's edge shades (while it scrolls sideways) stick out past a table
    // that fits, and the box's scrollWidth counts them; it also rounds a table a pixel over its box down to a fit. A box
    // drawn scaled is read from its layout instead (drawnScaled).
    const drawn = !!table && !drawnScaled(box)
    const width = drawn ? table.getBoundingClientRect().width : box.scrollWidth
    if (fits.value) {
      if (width - box.clientWidth <= 1) {
        clearWaits()
        return
      }
      const need = drawn ? tableNeed(box, table) : width
      const owed = need - box.clientWidth <= 1
      // No record drawn yet (the loading skeleton, the empty state; DataTable marks each record's row with data-row-id):
      // the header's columns alone overflow, and records only widen columns, so the overflow lasts. The region at once,
      // before the first answer: waiting for the browser's idle lost the race with that answer, and the first page was
      // drawn in the page mode, then moved to the region.
      const headerOnly = drawn && !table.querySelector(':scope > tbody > tr[data-row-id]')
      if (owed) {
        // Columns that fit (only DataTable's gaps overflow): DataTable's fit, a moment later, ends it. One deadline from
        // the first time this overflow was seen so; a width that keeps moving does not put it off. Columns that overflow
        // again afterwards wait for the browser's idle again.
        if (!owing) startOwing()
        settling = null
        cancelSettle()
        if (!owing?.due) return
      } else if (headerOnly) {
        // Lasting already (above): no wait.
      } else if (!settling || need < settling.need - 0.5) {
        // Seen now, or the table has narrowed since (it may be settling): looked at again once the browser is idle (the
        // work in hand done). A table that only grows wider (more rows drawn in) overflows for real: no new wait.
        settling = { need, ready: false }
        settleWhenIdle()
        return
      } else if (!settling.ready) return
      clearWaits()
      // Overflowing still: for real, or DataTable has not fitted its gaps in time (the region's box makes it fit them).
      overflowed = { paper: paper(), box: box.clientWidth, by: Math.max(1, Math.ceil((owed ? width : need) - box.clientWidth)), head, owed }
      fits.value = false
      return
    }
    if (overflowed) {
      const now = paper()
      // The page mode's box now: the one the table overflowed, as much wider as the paper is. The region's own box is
      // narrower by its gutter, or wider where the page's scrollbar is wider than that gutter (bars not reserved).
      const pageBox = overflowed.box + now - overflowed.paper
      // Back only to a page mode whose box the drawn rows' columns fit: what they need (tableNeed), not the drawn width
      // (a table that fits the region's box is as wide as that box, DataTable's blank and gaps filling it).
      const need = drawn ? tableNeed(box, table) : width
      const fitsPage = need - pageBox <= 1
      if (overflowed.head !== head) {
        // Other columns: the page mode if they fit its box; else the region, now for these columns.
        if (!fitsPage) {
          overflowed = { paper: now, box: pageBox, by: Math.max(1, Math.ceil(need - pageBox)), head, owed: false }
          return
        }
      } else if (!fitsPage || (now < overflowed.paper + overflowed.by && (overflowed.owed || !drawsAllRows(table)))) {
        // The same columns: back once the paper has grown by the overflow (whatever the region's narrower box shows), or,
        // when the columns overflowed, once every row is drawn (the whole table is the drawn one; tableNeed is at most the
        // table's width). An owed overflow's columns fitted all along: only the wider paper.
        return
      }
    } else if (width - box.clientWidth > 1) return
    overflowed = null
    fits.value = true
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure)
  }
  let observer: ResizeObserver | null = null
  let observed: HTMLElement[] = []
  // Round 19 (P1): whether the table fits depends on widths only. A live refresh makes the table taller or shorter
  // (rows in and out) on every refresh: that measures nothing. Round 20: except in the region, where drawing every row
  // (a filter, rows grown in) may let the page mode back without the table's width changing.
  const widths = new WeakMap<Element, number>()
  const onResize = (entries: ResizeObserverEntry[]) => {
    let moved = false
    for (const entry of entries) {
      const width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect?.width
      if (width === undefined || Number.isNaN(width) || Math.abs(width - (widths.get(entry.target) ?? -1)) > 0.25) moved = true
      if (width !== undefined) widths.set(entry.target, width)
    }
    if (moved || !fits.value) schedule()
  }
  const observe = () => {
    observer?.disconnect()
    const box = options.scrollBox()
    const table = box?.querySelector('table') ?? null
    observed = [box, table].filter((el): el is HTMLElement => !!el)
    if (!observer && typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(onResize)
    observed.forEach((el) => observer?.observe(el))
    schedule()
  }
  onMounted(() => void nextTick(observe))
  watch(options.scrollBox, () => void nextTick(observe))
  // Another set of columns measures again: hiding one can leave the box and the table their sizes (the blank takes the
  // room), so no observer reports it. Watched from the mount (stopped with the component): a page may declare its
  // columns after this call, and the first measure comes after the mount anyway.
  const columns = options.columns
  if (columns) onMounted(() => watch(columns, () => void nextTick(schedule)))
  onBeforeUnmount(() => {
    observer?.disconnect()
    if (frame) cancelAnimationFrame(frame)
    clearWaits()
  })

  /** The header is stuck under the bar (rows pass under it): it takes the paper's solid fill then. */
  const headStuck = ref(false)
  /** The header's top while stuck: under the bar, 8px of air between (theme/kit.css --table-stick-top). */
  const stickTop = () => {
    const root = getComputedStyle(document.documentElement)
    return (parseFloat(root.getPropertyValue('--bar-stick-top')) || 12) + (parseFloat(root.getPropertyValue('--bar-h')) || 48) + 8
  }
  const setStuck = (next: boolean) => {
    if (next !== headStuck.value) headStuck.value = next
  }
  /*
   * Round 19 (P1, the owner: "刷新和滚动流畅丝滑，毫无卡顿"): nothing runs while the page scrolls. Round 18 read the area's
   * box and the root's style on every scroll event (a layout and a style pass in the scroll's frame whenever a refresh
   * had just changed the page). An IntersectionObserver watches the band above the bar's line (the viewport's top down
   * to the bar's bottom and its air): the area's top crossing the line changes its intersection with the band, and the
   * observer reports it after the browser's own layout, with the area's box. The band follows the viewport's height
   * and the bar's line, so a resize makes it again (AccountsView's sentinel, round 10, without a sentinel: the area is
   * every page's own element). Without an IntersectionObserver: one read a frame while the page scrolls.
   */
  let stuckObserver: IntersectionObserver | null = null
  let readFrame = 0
  const readHeadStuck = () => {
    readFrame = 0
    const top = options.area.value?.getBoundingClientRect().top
    setStuck(pageScroll.value && top !== undefined && top < stickTop() - 0.5)
  }
  const observeHeadStuck = () => {
    stuckObserver?.disconnect()
    stuckObserver = null
    const area = options.area.value
    if (!pageScroll.value || !area) return setStuck(false)
    if (typeof IntersectionObserver === 'undefined') return readHeadStuck()
    const line = stickTop()
    const below = Math.max(0, Math.round(window.innerHeight - line) + 1)
    stuckObserver = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (entry) setStuck(entry.boundingClientRect.top < line - 0.5)
    }, { rootMargin: `0px 0px ${-below}px 0px`, threshold: 0 })
    stuckObserver.observe(area)
  }
  if (typeof IntersectionObserver === 'undefined') {
    useEventListener(window, 'scroll', () => {
      if (pageScroll.value && !readFrame) readFrame = requestAnimationFrame(readHeadStuck)
    }, { passive: true })
  }
  useEventListener(window, 'resize', useDebounceFn(observeHeadStuck, 150), { passive: true })
  watch([pageScroll, options.area], () => void nextTick(observeHeadStuck))
  onMounted(() => void nextTick(observeHeadStuck))
  onBeforeUnmount(() => {
    stuckObserver?.disconnect()
    if (readFrame) cancelAnimationFrame(readFrame)
  })

  /** A new filter or page: back to the top of the list (the paper's head under the bar when the page scrolls). */
  const scrollToList = (scrollRegionToTop: () => void) => {
    if (!pageScroll.value) {
      scrollRegionToTop()
      return
    }
    const paper = options.area.value?.closest('.table-scroll-container') as HTMLElement | null
    const rect = (paper ?? options.area.value)?.getBoundingClientRect()
    // Nothing laid out (no rect height): nothing to scroll to.
    if (rect?.height && rect.top < stickTop()) window.scrollBy({ top: rect.top - stickTop(), behavior: 'auto' })
  }

  /** The layout's class: the page-scroll mode (listDesk.css). */
  const layoutClass = computed(() => ({ 'ld-page': pageScroll.value }))
  /**
   * The header's class while it is stuck under the bar (listDesk.css), for DataTable's head-class. Round 20 (p2 §3.1):
   * on the header, not the layout. A class change on the layout restyled the whole list at the moment the header stuck
   * or came loose (80–170 ms at 4x CPU on 100 rows, a dropped run of frames in mid-scroll); on the header it restyles
   * the header's cells alone.
   */
  const headClass = computed(() => (pageScroll.value && headStuck.value ? 'is-head-stuck' : undefined))

  return { pageScroll, headStuck, headClass, layoutClass, scrollToList, remeasure: schedule }
}
