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
/** Round 20: an overflow is acted on once the browser is idle (here a 250 ms timer) and a frame later. */
const settle = async () => {
  await new Promise<void>((resolve) => setTimeout(resolve, 300))
  await frame()
}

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
    await settle()
    expect(api().pageScroll.value).toBe(false)
    wrapper.unmount()
  })

  // Round 20 (the accounts page's flip-flop): the region windows its rows and keeps its own gutter, so its table can
  // fit where the page mode's (every row drawn) did not; and a table can be wider for a moment while rows mount.
  describe('the switches (round 20)', () => {
    /** A scroll box holding a table; `windowed` adds DataTable's spacer row (rows not drawn). */
    const tableBox = (box: number, content: number, windowed = false) => {
      const el = scrollBox(box, content)
      const table = document.createElement('table')
      table.createTHead().insertRow().insertCell().textContent = 'Name'
      const body = table.createTBody()
      const setWindowed = (on: boolean) => {
        body.replaceChildren(document.createElement('tr'))
        if (on) {
          const spacer = document.createElement('tr')
          spacer.setAttribute('aria-hidden', 'true')
          body.append(spacer)
        }
      }
      setWindowed(windowed)
      const setContent = (next: number) => {
        Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => Math.max(box, next) })
        Object.defineProperty(table, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, Math.max(box, next), 100) })
      }
      setContent(content)
      el.append(table)
      return { el, setWindowed, setContent }
    }
    const paperHost = (box: HTMLElement, paper: { width: number }) => {
      let api!: ReturnType<typeof usePaperList>
      const el = document.createElement('div')
      Object.defineProperty(el, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, paper.width, 600) })
      const area = ref<HTMLElement | null>(el)
      const wrapper = mount(defineComponent({
        setup() {
          api = usePaperList({ area, scrollBox: () => box, desktop: ref(true) })
          return () => h('div')
        }
      }))
      return { wrapper, api: () => api }
    }

    it('leaves the page mode only for an overflow that lasts until the browser is idle', async () => {
      const t = tableBox(1200, 1100)
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      // Wider for a moment (a status folds its reason after the first layout): no switch.
      t.setContent(1290)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      t.setContent(1150)
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(true)
      // Wider for good: the region, once idle.
      t.setContent(1290)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      await settle()
      expect(api().pageScroll.value).toBe(false)
      wrapper.unmount()
    })

    it('stays in the region while the paper is the same, though the windowed region fits', async () => {
      const t = tableBox(1200, 1290)
      const paper = { width: 1240 }
      const { wrapper, api } = paperHost(t.el, paper)
      await nextTick()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      // The region draws its first rows only: its table now fits (the old rule switched back here, and looped).
      t.setWindowed(true)
      t.setContent(1150)
      for (let i = 0; i < 3; i++) {
        api().remeasure()
        await frame()
        expect(api().pageScroll.value).toBe(false)
      }
      // A paper wider by less than the overflow (90px): still the region.
      paper.width = 1300
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // Wider by the overflow: the page mode again.
      paper.width = 1330
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      wrapper.unmount()
    })

    it('goes back to the page mode once the region draws every row and they fit', async () => {
      const t = tableBox(1200, 1290)
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      // Windowed and fitting: no.
      t.setWindowed(true)
      t.setContent(1150)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // Every row drawn (a filter, or rows grown in) and fitting a box no wider than the page mode's: the page mode.
      t.setWindowed(false)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      // And it stays there: the same table fits.
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(true)
      wrapper.unmount()
    })

    it('reads the table itself: edge shades sticking out past a table that fits are no overflow', async () => {
      const t = tableBox(1200, 1200)
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      // DataTable's edge shades (14px, left on from a moment it scrolled) past the table: the box's scrollWidth reads more.
      Object.defineProperty(t.el, 'scrollWidth', { configurable: true, get: () => 1214 })
      for (let i = 0; i < 2; i++) {
        api().remeasure()
        await frame()
        await settle()
        expect(api().pageScroll.value).toBe(true)
      }
      wrapper.unmount()
    })

    it("reads what the columns need: a table wider only by DataTable's gaps and one-line room, not yet fitted, fits", async () => {
      const t = tableBox(1200, 1100)
      const head = t.el.querySelector('thead tr') as HTMLTableRowElement
      for (let i = 0; i < 10; i++) head.insertCell().classList.add('dt-gl', 'dt-gr')
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      // A wider value arrives into the gaps fitted to the one before (20 sides × 4px) and a 30px one-line room: the
      // table is 1300px for a moment, its columns 1190px.
      t.el.style.setProperty('--dt-gap-half', '4px')
      t.el.style.setProperty('--dt-boost-2', '30px')
      t.setContent(1300)
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(true)
      // DataTable fits again with no room to give: the columns need 1300px, the region.
      t.el.style.removeProperty('--dt-gap-half')
      t.el.style.removeProperty('--dt-boost-2')
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      wrapper.unmount()
    })

    it('gives DataTable 2 s to fit its gaps to the columns, then takes the region', async () => {
      const t = tableBox(1200, 1100)
      const head = t.el.querySelector('thead tr') as HTMLTableRowElement
      for (let i = 0; i < 10; i++) head.insertCell().classList.add('dt-gl', 'dt-gr')
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      // Wider only by gaps (columns 1180px) that DataTable never fits again: the page mode waits for it.
      t.el.style.setProperty('--dt-gap-half', '6px')
      t.setContent(1300)
      api().remeasure()
      await frame()
      await new Promise<void>((resolve) => setTimeout(resolve, 1500))
      await frame()
      expect(api().pageScroll.value).toBe(true)
      // 2 s on: the region, whose box makes DataTable fit again.
      await new Promise<void>((resolve) => setTimeout(resolve, 700))
      await frame()
      expect(api().pageScroll.value).toBe(false)
      wrapper.unmount()
    })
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
