import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { usePaperList } from '../usePaperList'

/** A scroll box whose content is `content` px wide in a box of `box` px. */
const scrollBox = (box: number, content: number) => {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => box })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => Math.max(box, content) })
  return el
}

const host = (box: HTMLElement, desktop = true) => {
  let api!: ReturnType<typeof usePaperList>
  const area = ref<HTMLElement | null>(document.createElement('div'))
  const wrapper = mount(defineComponent({
    setup() {
      api = usePaperList({ area, scrollBox: () => box, desktop: ref(desktop) })
      return () => h('div')
    }
  }))
  return { wrapper, api: () => api }
}
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

describe('usePaperList', () => {
  it('lets the page scroll while the table fits its paper, and keeps the region once it overflows', async () => {
    const box = scrollBox(1200, 1100)
    const { wrapper, api } = host(box)
    await nextTick()
    await frame()
    expect(api().pageScroll.value).toBe(true)
    expect(api().layoutClass.value).toMatchObject({ 'ld-page': true })

    Object.defineProperty(box, 'scrollWidth', { configurable: true, get: () => 1300 })
    api().remeasure()
    await frame()
    expect(api().pageScroll.value).toBe(false)
    wrapper.unmount()
  })

  it('never lets the page scroll below 1024px', async () => {
    const { wrapper, api } = host(scrollBox(900, 600), false)
    await frame()
    expect(api().pageScroll.value).toBe(false)
    wrapper.unmount()
  })

  it("brings the list's head under the bar in the page mode, or scrolls the region to its top", async () => {
    const { wrapper, api } = host(scrollBox(1200, 1100))
    await frame()
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -200, 800, 500))
    const regionTop = vi.fn()
    api().scrollToList(regionTop)
    expect(scrollBy).toHaveBeenCalledWith({ top: -268, behavior: 'auto' })
    expect(regionTop).not.toHaveBeenCalled()
    rect.mockRestore()
    scrollBy.mockRestore()
    wrapper.unmount()
  })

  // Round 19 (P1): nothing runs while the page scrolls. The stuck header comes from an IntersectionObserver on the band
  // above the bar's line (no box or style read in a scroll event); a resize makes the band again.
  describe('the stuck header (round 19)', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    })

    it('watches the band above the bar line with an IntersectionObserver, and reads nothing on scroll', async () => {
      const observers: Array<{ cb: IntersectionObserverCallback; opts?: IntersectionObserverInit; targets: Element[]; disconnect: () => void }> = []
      vi.stubGlobal('IntersectionObserver', class {
        entry: (typeof observers)[number]
        constructor(cb: IntersectionObserverCallback, opts?: IntersectionObserverInit) {
          this.entry = { cb, opts, targets: [], disconnect: vi.fn() }
          observers.push(this.entry)
        }
        observe = (el: Element) => this.entry.targets.push(el)
        disconnect = () => this.entry.disconnect()
      })
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
      const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      const { wrapper, api } = host(scrollBox(1200, 1100))
      await nextTick()
      await frame()
      await nextTick()
      expect(api().pageScroll.value).toBe(true)
      const live = observers.at(-1)!
      // The line: 12 (--bar-stick-top) + 48 (--bar-h) + 8 = 68px; the band is the viewport's top 67px.
      expect(live.opts?.rootMargin).toBe('0px 0px -833px 0px')
      expect(live.targets).toHaveLength(1)
      // The area's top passes above the line: stuck; back below it: not.
      live.cb([{ boundingClientRect: new DOMRect(0, 20, 800, 500), isIntersecting: true } as unknown as IntersectionObserverEntry], {} as IntersectionObserver)
      expect(api().headStuck.value).toBe(true)
      expect(api().layoutClass.value).toMatchObject({ 'is-head-stuck': true })
      live.cb([{ boundingClientRect: new DOMRect(0, 300, 800, 500), isIntersecting: false } as unknown as IntersectionObserverEntry], {} as IntersectionObserver)
      expect(api().headStuck.value).toBe(false)
      // Scrolling reads no box.
      rect.mockClear()
      window.dispatchEvent(new Event('scroll'))
      await frame()
      expect(rect).not.toHaveBeenCalled()
      wrapper.unmount()
      expect(live.disconnect).toHaveBeenCalled()
    })
  })
})
