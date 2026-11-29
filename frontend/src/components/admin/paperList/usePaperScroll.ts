import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useEventListener } from '@vueuse/core'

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
export function usePaperScroll(options: {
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
  const observe = () => {
    observer?.disconnect()
    const box = options.scrollBox()
    const table = box?.querySelector('table') ?? null
    observed = [box, table].filter((el): el is HTMLElement => !!el)
    if (!observer && typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(schedule)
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
  const readHeadStuck = () => {
    if (!pageScroll.value) {
      if (headStuck.value) headStuck.value = false
      return
    }
    const top = options.area.value?.getBoundingClientRect().top
    const next = top !== undefined && top < stickTop() - 0.5
    if (next !== headStuck.value) headStuck.value = next
  }
  useEventListener(window, 'scroll', readHeadStuck, { passive: true })
  watch(pageScroll, () => void nextTick(readHeadStuck))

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

  /** The layout's classes: the page-scroll mode and the stuck header (paperList.css). */
  const layoutClass = computed(() => ({ 'pl-page': pageScroll.value, 'is-head-stuck': pageScroll.value && headStuck.value }))

  return { pageScroll, headStuck, layoutClass, scrollToList, remeasure: schedule }
}
