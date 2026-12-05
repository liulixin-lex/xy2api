import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useDebounceFn, useEventListener } from '@vueuse/core'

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
 */
export function tableNeed(box: HTMLElement, table: HTMLTableElement): number {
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

export function usePaperList(options: {
  /** The paper's table area (the element around DataTable) */
  area: Ref<HTMLElement | null>
  /** DataTable's scroll box (its exposed tableWrapperEl) */
  scrollBox: () => HTMLElement | null
  /** From 1024px */
  desktop: Ref<boolean>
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
   *   table wider only by DataTable's gaps (its columns fit) is DataTable's to fit, and is given 2 s to do it;
   * - the region leaves for a paper wider than the one the table overflowed, by at least as much as it overflowed; for
   *   another header (another set of columns); or once it draws every row (no windowing) and fits a box no wider than
   *   the page mode's — the same table in a box at least as wide fits there too. Never because its first rows alone fit.
   * Each switch back is to a page mode the table fits, or follows a change from outside: the modes cannot alternate.
   * Whether the table fits is read on the table itself, not on its box's scrollWidth (which counts DataTable's edge
   * shades sticking out past a table that fits): in the page mode on what its columns need at the least (tableNeed: a
   * table wider only by gaps DataTable has not yet fitted to a wider value does not overflow), in the region on its
   * width as drawn (it goes back only once that fits).
   */
  let overflowed: { paper: number; box: number; by: number; head: string } | null = null
  /**
   * An overflow the page mode has seen and not yet acted on: the narrowest need since (tableNeed), the table's width as
   * drawn, whether its columns fit (only DataTable's gaps overflow: `owed`), and whether its wait is over.
   */
  let settling: { need: number; width: number; owed: boolean; ready: boolean } | null = null
  let cancelSettle = () => {}
  /** Looks again once the browser is idle (ms 0), or after ms. */
  const settleAfter = (ms: number) => {
    cancelSettle()
    const done = () => {
      if (settling) settling.ready = true
      schedule()
    }
    if (!ms && typeof requestIdleCallback === 'function') {
      const handle = requestIdleCallback(done, { timeout: 1000 })
      cancelSettle = () => cancelIdleCallback(handle)
    } else {
      const handle = window.setTimeout(done, ms || 250)
      cancelSettle = () => clearTimeout(handle)
    }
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
    const head = table?.tHead?.rows[0]?.textContent ?? ''
    // The table's own width against the box: DataTable's edge shades (while it scrolls sideways) stick out past a table
    // that fits, and the box's scrollWidth counts them; it also rounds a table a pixel over its box down to a fit.
    const width = table ? table.getBoundingClientRect().width : box.scrollWidth
    if (fits.value) {
      if (width - box.clientWidth <= 1) {
        settling = null
        cancelSettle()
        return
      }
      const need = table ? tableNeed(box, table) : width
      const owed = need - box.clientWidth <= 1
      if (!settling || need < settling.need - 0.5 || owed !== settling.owed || (owed && Math.abs(width - settling.width) > 0.5)) {
        // Seen now, or the table has narrowed since (it may be settling): looked at again once the browser is idle (the
        // work in hand done). A table that only grows wider (more rows drawn in) overflows for real: no new wait. Columns
        // that fit (only DataTable's gaps overflow) wait for DataTable's fit, a moment later: 2 s from its last change.
        settling = { need, width, owed, ready: false }
        settleAfter(owed ? 2000 : 0)
        return
      }
      if (!settling.ready) return
      settling = null
      // Overflowing still: for real, or DataTable has not fitted its gaps in 2 s (the region's box makes it fit them).
      overflowed = { paper: paper(), box: box.clientWidth, by: Math.max(1, Math.ceil((owed ? width : need) - box.clientWidth)), head }
      fits.value = false
      return
    }
    if (width - box.clientWidth > 1) return
    if (overflowed && overflowed.head === head) {
      const now = paper()
      // The page mode's box now: the one the table overflowed, as much wider as the paper is. Every row drawn, a table
      // no wider than that needs no more there (tableNeed is at most the table's width).
      const pageBox = overflowed.box + now - overflowed.paper
      if (now < overflowed.paper + overflowed.by && !(drawsAllRows(table) && width - pageBox <= 1)) return
    }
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
  onBeforeUnmount(() => {
    observer?.disconnect()
    if (frame) cancelAnimationFrame(frame)
    cancelSettle()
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

  /** The layout's classes: the page-scroll mode and the stuck header (listDesk.css). */
  const layoutClass = computed(() => ({ 'ld-page': pageScroll.value, 'is-head-stuck': pageScroll.value && headStuck.value }))

  return { pageScroll, headStuck, layoutClass, scrollToList, remeasure: schedule }
}
