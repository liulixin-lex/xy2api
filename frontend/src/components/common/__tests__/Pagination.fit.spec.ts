import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import Pagination from '../Pagination.vue'

// The wide row shows as many pages around the current one as it holds (Astra post-acceptance review, suggestion 3):
// 1024px with thousands of pages ran past the row's edge. jsdom lays nothing out, so the row's widths are stubbed:
// each button 50px, the row 400px. Round 19 (P1): the row is fitted in the ResizeObserver's report (after the browser's
// layout), and only when its width or what it holds can change; the observer is stubbed so a test reports by hand.

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }))
enableAutoUnmount(afterEach)

let observers: Array<{ cb: ResizeObserverCallback; targets: Element[] }> = []
let observations = 0
beforeEach(() => {
  observers = []
  observations = 0
  vi.stubGlobal('ResizeObserver', class {
    private entry: { cb: ResizeObserverCallback; targets: Element[] }
    constructor(cb: ResizeObserverCallback) {
      this.entry = { cb, targets: [] }
      observers.push(this.entry)
    }
    observe = (el: Element) => {
      observations++
      this.entry.targets.push(el)
    }
    unobserve = (el: Element) => {
      this.entry.targets = this.entry.targets.filter((t) => t !== el)
    }
    disconnect = () => {
      this.entry.targets = []
    }
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const BUTTON = 50
const ROW = 400
function mountWide(props: Record<string, unknown>, rowWidth = ROW) {
  const wrapper = mount(Pagination, {
    props: { pageSize: 20, showPageSizeSelector: true, ...props },
    global: { stubs: { Icon: true, Select: { props: ['ariaLabel'], template: '<button class="select-trigger" :aria-label="ariaLabel" />' } } },
    attachTo: document.body
  })
  const row = wrapper.get('.pager-wide').element as HTMLElement
  Object.defineProperty(row, 'clientWidth', { configurable: true, get: () => rowWidth })
  Object.defineProperty(row, 'scrollWidth', { configurable: true, get: () => row.querySelectorAll('nav button, nav .pager-gap').length * BUTTON })
  return wrapper
}
/** The row's pages in order; a run of skipped pages reads "gap" (a glyph, not a button) */
const pages = (wrapper: ReturnType<typeof mountWide>) =>
  wrapper
    .findAll('nav[aria-label="Pagination"] button, nav[aria-label="Pagination"] .pager-gap')
    .map((el) => (el.classes('pager-gap') ? 'gap' : el.text()))
    .filter(Boolean)
/** The observer reports the row's parent (at `width`), after the browser's layout; the fit then runs to its end. */
const report = async (width = 1200) => {
  await flushPromises()
  for (const { cb, targets } of observers) {
    if (targets.length) cb(targets.map((target) => ({ target, contentRect: { width, height: 60 } }) as unknown as ResizeObserverEntry), {} as ResizeObserver)
  }
  await flushPromises()
}
const settle = report

describe('Pagination fits its pages to the wide row', () => {
  // Review 2D suggestion: the mount and the row's resize measured outside the frame the other changes share. Round 19:
  // in the observer's first report, after the browser's own layout (a read there lays nothing out).
  it("makes its first fit in the observer's first report, with that frame's layout, not right after mounting", async () => {
    let reads = 0
    const wrapper = mountWide({ total: 200_000, page: 5000 })
    const row = wrapper.get('.pager-wide').element as HTMLElement
    Object.defineProperty(row, 'clientWidth', { configurable: true, get: () => (reads++, ROW) })
    await flushPromises()
    expect(reads).toBe(0)
    await settle()
    expect(reads).toBeGreaterThan(0)
    expect(pages(wrapper)).toEqual(['1', 'gap', '5000', 'gap', '10000'])
  })

  it('measures nothing when a refresh only moves the total (same pages, a range as wide), nor on its own changes', async () => {
    let reads = 0
    const wrapper = mountWide({ total: 200_000, page: 5000 })
    const row = wrapper.get('.pager-wide').element as HTMLElement
    Object.defineProperty(row, 'clientWidth', { configurable: true, get: () => (reads++, ROW) })
    await settle()
    const fitted = reads
    const before = observations
    // 199,990 records: still 10,000 pages, and "199,990" is as wide as "200,000" in tabular figures.
    await wrapper.setProps({ total: 199_990 })
    await flushPromises()
    expect(observations).toBe(before)
    // The fit's own change (pages dropped: the nav narrower) and a report of the same width: no fit either.
    await settle()
    expect(reads).toBe(fitted)
    // A total with one digit more widens the range: the row is fitted again, after the next layout.
    await wrapper.setProps({ total: 2_000_000 })
    await flushPromises()
    expect(observations).toBe(before + 1)
    expect(reads).toBe(fitted)
    await settle()
    expect(reads).toBeGreaterThan(fitted)
    // The row's width changes: fitted again.
    const again = reads
    await report(1100)
    expect(reads).toBeGreaterThan(again)
  })

  it('drops pages either side of the current one until the row holds them', async () => {
    const wrapper = mountWide({ total: 200_000, page: 4999 })
    await wrapper.setProps({ page: 5000 })
    await settle()
    // 2 either side would be 11 buttons (550px), 1 would be 9 (450px): 0 leaves 7 (350px).
    expect(pages(wrapper)).toEqual(['1', 'gap', '5000', 'gap', '10000'])
    // the gaps are a quiet glyph: not a button, not read out
    expect(wrapper.findAll('.pager-gap').every((g) => g.attributes('aria-hidden') === 'true')).toBe(true)
  })

  it('keeps two either side where they fit, and refits when the page changes', async () => {
    const wrapper = mountWide({ total: 100, page: 1 })
    await wrapper.setProps({ page: 2 })
    await settle()
    expect(pages(wrapper)).toEqual(['1', '2', '3', '4', '5'])
    // Page 3 of 10,000: 2 either side would be 9 buttons (450px), 1 leaves 8 (400px).
    await wrapper.setProps({ total: 200_000, page: 3 })
    await settle()
    expect(pages(wrapper)).toEqual(['1', '2', '3', '4', 'gap', '10000'])
  })

  it('gives the pages a line of their own only when none either side still does not fit', async () => {
    const wide = mountWide({ total: 200_000, page: 4999 })
    await wide.setProps({ page: 5000 })
    await settle()
    expect(wide.get('.pager-wide').classes()).not.toContain('pager-wide--wrap')

    const narrow = mountWide({ total: 200_000, page: 4999 }, 300)
    await narrow.setProps({ page: 5000 })
    await settle()
    expect(pages(narrow)).toEqual(['1', 'gap', '5000', 'gap', '10000'])
    expect(narrow.get('.pager-wide').classes()).toContain('pager-wide--wrap')
  })
})

describe('Pagination leaves the hidden wide row alone below 1024px (round 11, P2: a layout read on 980t)', () => {
  it('does not read the row’s width while the viewport is narrow', async () => {
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({ matches: !query.includes('min-width: 1024px'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia
    try {
      let reads = 0
      const wrapper = mountWide({ total: 200_000, page: 5000 })
      const row = wrapper.get('.pager-wide').element as HTMLElement
      Object.defineProperty(row, 'clientWidth', { configurable: true, get: () => (reads++, ROW) })
      Object.defineProperty(row, 'scrollWidth', { configurable: true, get: () => (reads++, 0) })
      await settle()
      await wrapper.setProps({ total: 300_000 })
      await settle()
      expect(reads).toBe(0)
    } finally {
      window.matchMedia = original
    }
  })
})
