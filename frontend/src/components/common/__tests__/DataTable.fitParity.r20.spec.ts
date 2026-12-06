import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

/*
 * Round 20, acceptance parity (user page, 1920, S2: the refresh that brings a record widening a column). After that
 * refresh the full render runs one fit and keeps its gap; round 19's full render is the same. The window ran the fit
 * again on its own, twice:
 * - after measuring the records again for their heights alone (the boosts changed), it asked for a fit although nothing
 *   the fit reads from the measures had changed;
 * - while scrolling, the header cells were reported for a height change (the collapsed line under the header differs
 *   when the window's top spacer is the first body row) and compared by border box against widths from before the
 *   fit's own gap write, so every scroll between the list's top and its middle read as a column that moved.
 * Each fit found the first fit's half-pixel rounding and moved every gap by half a pixel.
 * jsdom has no layout: the fit's ResizeObserver is a fake that reports what a test hands it; a fit asked for shows as
 * the fit observing its box again (kick).
 */

class FakeResizeObserver {
  static all: FakeResizeObserver[] = []
  targets = new Set<Element>()
  observed: Element[] = []
  constructor(public callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this)
  }
  observe(target: Element) {
    this.targets.add(target)
    this.observed.push(target)
  }
  unobserve(target: Element) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
  }
}

type Probes = { __dtSwitch?: { log: Array<{ what: string }> } }
const probes = globalThis as Probes

let wrappers: VueWrapper[] = []
beforeEach(() => {
  vi.useFakeTimers()
  FakeResizeObserver.all = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  ;(document.defaultView as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver
})
afterEach(() => {
  for (const w of wrappers) if (w.exists()) w.unmount()
  wrappers = []
  delete probes.__dtSwitch
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (document.defaultView as unknown as { ResizeObserver?: unknown }).ResizeObserver
  document.body.innerHTML = ''
})

const rec = (id: number) => ({ id, name: `row-${id}`, note: `note ${id}` })
const rows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => rec(from + i))
/** The fit's observer: the one watching the header's column cells. */
const fitObserver = (th: Element) => FakeResizeObserver.all.find((o) => o.targets.has(th))!
/** Fits asked for so far: each one observes the table's box again. */
const kicks = (o: FakeResizeObserver, box: Element) => o.observed.filter((t) => t === box).length

describe('the fit judges a header cell by its content box (what it observes)', () => {
  const entry = (target: Element, border: number, content: number, height: number) =>
    ({
      target,
      borderBoxSize: [{ inlineSize: border, blockSize: 40 }],
      contentBoxSize: [{ inlineSize: content, blockSize: height }],
      contentRect: { width: content, height }
    }) as unknown as ResizeObserverEntry

  it('fits nothing when a cell is reported for its height after the gap (its padding) changed, and fits when its own width did', async () => {
    const columns = [
      { key: 'name', label: 'Name' },
      { key: 'note', label: 'Note' }
    ]
    const w = mount(DataTable, { props: { columns, data: rows(1, 3), rowKey: 'id' }, attachTo: document.body })
    wrappers.push(w)
    await nextTick()
    const th = w.get('thead th.dt-col').element
    const box = w.element
    const ro = fitObserver(th)
    // First reports: the box and the cell (a fit runs).
    ro.callback([entry(th, 200, 160, 39.5), entry(box, 1000, 1000, 400)], ro as unknown as ResizeObserver)
    await vi.advanceTimersByTimeAsync(50)
    const before = kicks(ro, box)
    // The gap grew by a pixel a side (padding: the border box only), then the cell is reported for its height alone.
    ro.callback([entry(th, 202, 160, 40)], ro as unknown as ResizeObserver)
    await vi.advanceTimersByTimeAsync(50)
    expect(kicks(ro, box)).toBe(before)
    // The column itself got wider (its content box): the room changed, a fit is asked for.
    ro.callback([entry(th, 212, 170, 40)], ro as unknown as ResizeObserver)
    await vi.advanceTimersByTimeAsync(50)
    expect(kicks(ro, box)).toBe(before + 1)
  })
})

describe('a document window fits again after measuring records only when what the fit reads changed', () => {
  const columns = [
    { key: 'name', label: 'Name', wrap: 100 },
    { key: 'note', label: 'Note' }
  ]
  /** The one-line width each record's wrap box reads in the sandbox (the full render's own reads stay at jsdom's 0). */
  let wrapWidth = 0
  beforeEach(() => {
    wrapWidth = 0
    const native = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('dt-wrap') && this.closest('.dt-sandbox')) {
        return { top: 0, bottom: 20, left: 0, right: wrapWidth, width: wrapWidth, height: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
      }
      return native.call(this)
    })
    probes.__dtSwitch = { log: [] }
  })

  it('asks for no fit when the records were measured again but their one-line widths did not change; asks when they did', async () => {
    const w = mount(DataTable, {
      props: { columns, data: rows(1, 60), rowKey: 'id', windowScroll: true, virtualizeThreshold: 40, resultKey: 'q', measureSig: () => 'a' },
      attachTo: document.body
    })
    wrappers.push(w)
    for (let t = 0; t < 3000 && !probes.__dtSwitch!.log.some((e) => e.what === 'window'); t++) await vi.advanceTimersByTimeAsync(1)
    expect(probes.__dtSwitch!.log.some((e) => e.what === 'window')).toBe(true)
    await vi.advanceTimersByTimeAsync(3000)
    const th = w.get('thead th.dt-col').element
    const box = w.element
    const ro = fitObserver(th)
    // Every record's signature changes (a page's display setting): every record is measured again, same widths.
    const quiet = kicks(ro, box)
    await w.setProps({ measureSig: () => 'b' })
    await vi.advanceTimersByTimeAsync(3000)
    expect(kicks(ro, box)).toBe(quiet)
    // Measured again with a one-line width past the column's cap: the fit's needs changed, a fit is asked for.
    wrapWidth = 300
    await w.setProps({ measureSig: () => 'c' })
    await vi.advanceTimersByTimeAsync(3000)
    expect(kicks(ro, box)).toBeGreaterThan(quiet)
  })
})
