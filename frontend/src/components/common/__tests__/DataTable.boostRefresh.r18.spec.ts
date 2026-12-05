/**
 * Round 18 fix pass (R-logic #4, #10): a wrapped column gets its one-line room (--dt-boost-<i>) also when it is the only
 * data column, and a refresh that changes only the values (no size the observers see) fits the table again.
 *
 * Round 19 (P1, the owner: "刷新和滚动流畅丝滑，毫无卡顿"): the one-line widths are read from copies of the wrap boxes in
 * the table's probe (.dt-probe), only for content not measured yet, never by switching the live table to one line
 * (.dt-measure); the fit runs in the ResizeObserver's report for the box (a change elsewhere observes the box again:
 * "kick"), ignores pure height changes and its own echo, and waits for a scroll to end. The visible rules are round 18's.
 */
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

type Trace = Record<string, number>
const trace = () => (globalThis as { __dtTrace?: Trace }).__dtTrace!

beforeEach(() => {
  ;(globalThis as { __dtTrace?: Trace }).__dtTrace = {}
})
afterEach(() => {
  delete (globalThis as { __dtTrace?: Trace }).__dtTrace
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function stubLayout() {
  const callbacks: ResizeObserverCallback[] = []
  const observed: Element[] = []
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: ResizeObserverCallback) {
      callbacks.push(cb)
    }
    observe = (el: Element) => observed.push(el)
    unobserve = vi.fn()
    disconnect = vi.fn()
  })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width: 768px'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const flushFrames = () => frames.splice(0).forEach((cb) => cb(0))
  /** A report for `target` (no sizes: counts as a change), or with the given width and height. */
  const report = (target: Element, size?: { width: number; height: number }) => {
    const entry = { target, ...(size ? { contentRect: { width: size.width, height: size.height } } : {}) } as unknown as ResizeObserverEntry
    callbacks.forEach((cb) => cb([entry], {} as ResizeObserver))
  }
  /** How often the box has been (re)observed: a fit asked for outside the observer observes it again. */
  const kicks = (box: Element) => observed.filter((el) => el === box).length
  return { flushFrames, report, kicks }
}

/** Lays the table out: the box and the table 800px, the blank 600px; a probe copy is `oneLine(text)` wide. */
function layout(box: HTMLElement, oneLine: (text: string) => number) {
  const table = box.querySelector('table')!
  const blank = box.querySelector<HTMLElement>('thead th.dt-filler')!
  Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => 800 })
  table.getBoundingClientRect = () => ({ width: 800 }) as DOMRect
  blank.getBoundingClientRect = () => ({ width: 600 }) as DOMRect
  const real = HTMLElement.prototype.getBoundingClientRect
  const live = vi.fn()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.closest('.dt-probe')) {
      // Round 19: the width we supply is only valid on an uncapped, one-line clone at the moment of measurement.
      expect(this.style.maxWidth).toBe('none')
      expect(this.style.whiteSpace).toBe('nowrap')
      return { width: oneLine(this.textContent ?? '') } as DOMRect
    }
    if (this.classList.contains('dt-wrap')) live()
    return real.call(this)
  })
  return { live }
}

const box = (wrapper: ReturnType<typeof mount>) => wrapper.get('.table-wrapper').element as HTMLElement

const firstBoost = (el: HTMLElement) => getComputedStyle(el.querySelector('.dt-wrap[data-wcol="0"]')!).getPropertyValue('--dt-boost')

describe('DataTable one-line room (round 18 fix pass, round 19 measuring)', () => {
  it('boosts a lone wrapped data column (no gap to share), also beside the frozen actions', async () => {
    const { report } = stubLayout()
    for (const columns of [
      [{ key: 'name', label: 'Name', wrap: 95 }],
      [{ key: 'name', label: 'Name', wrap: 95 }, { key: 'actions', label: 'Actions' }]
    ]) {
      const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: [{ id: 1, name: 'north division south division west' }] } })
      await nextTick()
      const el = box(wrapper)
      layout(el, () => 215)
      report(el)
      expect(firstBoost(el)).toBe('120px')
      expect(el.style.getPropertyValue('--dt-boost-0')).toBe('')
      // No gaps: no extra gap either.
      expect(getComputedStyle(el.querySelector('th.dt-col')!).getPropertyValue('--dt-gap-half')).toBe('')
      wrapper.unmount()
      vi.restoreAllMocks()
    }
  })

  it('gives the boost to a sizing row’s box too, in its carrier (round 20: the window’s widths come from it)', async () => {
    const { report } = stubLayout()
    const columns = [{ key: 'name', label: 'Name', wrap: 95 }]
    const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: [{ id: 1, name: 'north division south division west' }] } })
    await nextTick()
    const el = box(wrapper)
    layout(el, () => 215)
    report(el)
    // A sizing row as DataTableSizerRow lays it out (the window's tbody.dt-sizer): the box one level down, in a carrier.
    const sizer = document.createElement('tbody')
    sizer.className = 'dt-sizer'
    sizer.innerHTML = '<tr><td class="dt-col"><div class="dt-sz-carrier"><div class="dt-wrap" data-wcol="0">x</div></div></td></tr>'
    el.querySelector('table')!.appendChild(sizer)
    expect(getComputedStyle(sizer.querySelector('.dt-wrap')!).getPropertyValue('--dt-boost')).toBe('120px')
    wrapper.unmount()
  })

  it('reads the one-line widths from copies in the probe, never by switching the live rows to one line', async () => {
    const { report } = stubLayout()
    const columns = [{ key: 'name', label: 'Name', wrap: 120 }, { key: 'n', label: 'N', align: 'right' as const }]
    const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: [{ id: 1, name: 'a'.repeat(20), n: 1 }, { id: 2, name: 'short', n: 2 }] } })
    await nextTick()
    const el = box(wrapper)
    const classes: string[] = []
    new MutationObserver((records) => records.forEach(() => classes.push(el.className))).observe(el, { attributes: true, attributeFilter: ['class'] })
    const { live } = layout(el, (text) => (text.length > 10 ? 300 : 153))
    report(el)
    await nextTick()
    expect(firstBoost(el)).toBe('180px')
    // The live wrap boxes were never measured, and the table never took a one-line class.
    expect(live).not.toHaveBeenCalled()
    expect(classes.some((c) => c.includes('dt-measure'))).toBe(false)
    // The probe is empty again, and only the distinct contents were copied, in one batch.
    expect(el.querySelector('.dt-probe')!.childElementCount).toBe(0)
    expect(trace().probes).toBe(1)
    wrapper.unmount()
  })

  it('fits again after a refresh changes only the values (no size the observers see), after the next layout', async () => {
    const { report, kicks } = stubLayout()
    const columns = [{ key: 'name', label: 'Name', wrap: 120 }, { key: 'n', label: 'N', align: 'right' as const }]
    const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: [{ id: 1, name: 'a'.repeat(20), n: 1 }] } })
    await nextTick()
    const el = box(wrapper)
    // The first value needs 900px on one line: more than the room.
    layout(el, (text) => (text.length > 10 ? 900 : 153))
    report(el)
    expect(firstBoost(el)).toBe('')
    // Same row, a shorter value: the body's change asks for a fit (the box observed again), which runs in the report.
    const before = kicks(el)
    await wrapper.setProps({ data: [{ id: 1, name: 'short', n: 1 }] })
    await nextTick()
    expect(kicks(el)).toBe(before + 1)
    report(el)
    expect(firstBoost(el)).toBe('33px')
    wrapper.unmount()
  })

  it('fits again when a row is edited in place (same array, same row object)', async () => {
    const { report, kicks } = stubLayout()
    const columns = [{ key: 'name', label: 'Name', wrap: 120 }, { key: 'n', label: 'N', align: 'right' as const }]
    const rows = reactive([{ id: 1, name: 'a'.repeat(20), n: 1 }])
    const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: rows } })
    await nextTick()
    const el = box(wrapper)
    layout(el, (text) => (text.length > 10 ? 900 : 153))
    report(el)
    expect(firstBoost(el)).toBe('')
    // A rename saved into the same row (no new array, no size the observers see): measured again.
    const before = kicks(el)
    rows[0].name = 'short'
    await nextTick()
    await nextTick()
    expect(kicks(el)).toBe(before + 1)
    report(el)
    expect(firstBoost(el)).toBe('33px')
    wrapper.unmount()
  })

  it('measures only what it has not seen: a refresh of the same values reads nothing, a longer new value gets its room', async () => {
    const { report } = stubLayout()
    const columns = [{ key: 'name', label: 'Name', wrap: 120 }, { key: 'n', label: 'N', align: 'right' as const }]
    const page = (...names: Array<[number, string]>) => names.map(([id, name]) => ({ id, name, n: id }))
    const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: page([1, 'alpha'], [2, 'beta']) } })
    await nextTick()
    const el = box(wrapper)
    layout(el, (text) => 60 + text.length * 10)
    report(el, { width: 800, height: 100 })
    expect(trace().probes).toBe(1)
    expect(firstBoost(el)).toBe('')
    // The same records again (new objects): nothing renders differently, nothing is measured or fitted.
    const fits = trace().fits
    await wrapper.setProps({ data: page([1, 'alpha'], [2, 'beta']) })
    await nextTick()
    report(el, { width: 800, height: 120 })
    expect(trace().probes).toBe(1)
    expect(trace().fits).toBe(fits)
    // A new record on top whose value was seen before (on another row): no copy is made.
    await wrapper.setProps({ data: page([3, 'beta'], [1, 'alpha'], [2, 'beta']) })
    await nextTick()
    report(el)
    expect(trace().probes).toBe(1)
    // A new, longer value: one copy, and the column gets its one-line room (60 + 8 × 10 = 140, 20 over its cap).
    await wrapper.setProps({ data: page([4, 'gammadel'], [3, 'beta'], [1, 'alpha'], [2, 'beta']) })
    await nextTick()
    report(el)
    expect(trace().probes).toBe(2)
    expect(firstBoost(el)).toBe('20px')
    // Its record leaves the page: the column is as wide as its widest remaining row again.
    await wrapper.setProps({ data: page([3, 'beta'], [1, 'alpha'], [2, 'beta']) })
    await nextTick()
    report(el)
    expect(firstBoost(el)).toBe('')
    wrapper.unmount()
  })

  it('ignores a change of height, and the header cells resizing after its own writes', async () => {
    const { report, flushFrames, kicks } = stubLayout()
    const columns = [{ key: 'name', label: 'Name', wrap: 100 }, { key: 'n', label: 'N', align: 'right' as const }]
    const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: [{ id: 1, name: 'abcdefgh', n: 1 }] } })
    await nextTick()
    const el = box(wrapper)
    layout(el, (text) => 60 + text.length * 10)
    report(el, { width: 800, height: 400 })
    expect(firstBoost(el)).toBe('40px')
    const fits = trace().fits
    // Rows in or out: the box is only taller.
    report(el, { width: 800, height: 460 })
    expect(trace().fits).toBe(fits)
    // The header cells resize right after the fit's writes: its echo, not a reason to fit again.
    const th = el.querySelector('thead th.dt-col')!
    report(th, { width: 140, height: 40 })
    report(th, { width: 180, height: 40 })
    expect(kicks(el)).toBe(1)
    // A frame later a header cell resizing on its own (a wider value in another column) asks for a fit.
    flushFrames()
    report(th, { width: 200, height: 40 })
    flushFrames()
    expect(kicks(el)).toBe(2)
    wrapper.unmount()
  })

  it('waits for the scroll to end before fitting new content', async () => {
    const { report, kicks } = stubLayout()
    const columns = [{ key: 'name', label: 'Name', wrap: 100 }, { key: 'n', label: 'N', align: 'right' as const }]
    const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: [{ id: 1, name: 'abc', n: 1 }] } })
    await nextTick()
    const el = box(wrapper)
    layout(el, (text) => 60 + text.length * 10)
    report(el)
    const before = kicks(el)
    // The reader scrolls; a refresh brings a longer value.
    window.dispatchEvent(new Event('scroll'))
    await wrapper.setProps({ data: [{ id: 2, name: 'a much longer value', n: 2 }, { id: 1, name: 'abc', n: 1 }] })
    await nextTick()
    expect(kicks(el)).toBe(before)
    // A report while scrolling fits nothing either.
    const fits = trace().fits
    report(el, { width: 800, height: 500 })
    expect(trace().fits).toBe(fits)
    // Once the scroll has ended (scrollend, or 300 ms without a scroll event), the fit is asked for.
    window.dispatchEvent(new Event('scrollend'))
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(kicks(el)).toBe(before + 1)
    report(el)
    expect(firstBoost(el)).toBe('150px')
    expect(trace().fitsWhileScrolling ?? 0).toBe(0)
    wrapper.unmount()
  })
})

describe('DataTable phone identity (round 18 fix pass, R-render #5, #11)', () => {
  it('lets the frozen identity scroll with the table when a wrapped value still needs more than two lines', async () => {
    const { report } = stubLayout()
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const wrapper = mount(DataTable, {
      attachTo: document.body,
      props: { rowKey: 'id', columns: [{ key: 'email', label: 'Email', wrap: 180 }, { key: 'n', label: 'N' }], data: [{ id: 1, email: 'a@b.c', n: 1 }] }
    })
    await nextTick()
    const el = box(wrapper)
    const cell = el.querySelector<HTMLElement>('tbody td.sticky-col-left > .dt-wrap')!
    cell.style.lineHeight = '20px'
    let height = 40
    cell.getBoundingClientRect = () => ({ width: 180, height }) as DOMRect
    // Round 20: written to the table's own fit sheet on the identity cells (left: auto), no longer as a class on the
    // wrapper: a wrapper class restyled every cell of the table (E1: a 56 ms phone refresh).
    // (jsdom's computed `left` is 'auto' by default: the rule itself is read, and that it matches the identity cells.)
    const own = `[data-dt-fit="${el.dataset.dtFit}"]`
    const letGo = () =>
      (document.adoptedStyleSheets ?? [])
        .flatMap((sheet) => Array.from(sheet.cssRules) as CSSStyleRule[])
        .filter((rule) => rule.selectorText?.includes(own) && rule.style?.getPropertyValue('left') === 'auto')
    const scrolls = () => letGo().some((rule) => el.querySelector('tbody td.sticky-col-left')!.matches(rule.selectorText))
    report(el)
    expect(scrolls()).toBe(false)
    height = 60
    report(el)
    expect(scrolls()).toBe(true)
    expect(letGo().some((rule) => el.querySelector('thead th.sticky-col-left')!.matches(rule.selectorText))).toBe(true)
    expect(el.classList.contains('dt-id-scrolls')).toBe(false)
    height = 40
    report(el)
    expect(scrolls()).toBe(false)
    wrapper.unmount()
  })
})
