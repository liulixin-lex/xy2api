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
  const measure = () => {
    frame = 0
    const box = options.scrollBox()
    if (!box || !box.clientWidth) return
    const over = box.scrollWidth - box.clientWidth > 1
    // In the page mode the box draws no gutter: overflowing there is not fitting. In the region mode the box is the
    // paper less its gutter: fitting there is fitting the paper too.
    if (fits.value === over) fits.value = !over
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure)
  }
  let observer: ResizeObserver | null = null
  let observed: HTMLElement[] = []
  // Round 19 (P1): whether the table fits depends on widths only. A live refresh makes the table taller or shorter
  // (rows in and out) on every refresh: that measures nothing.
  const widths = new WeakMap<Element, number>()
  const onResize = (entries: ResizeObserverEntry[]) => {
    let moved = false
    for (const entry of entries) {
      const width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect?.width
      if (width === undefined || Number.isNaN(width) || Math.abs(width - (widths.get(entry.target) ?? -1)) > 0.25) moved = true
      if (width !== undefined) widths.set(entry.target, width)
    }
    if (moved) schedule()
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
