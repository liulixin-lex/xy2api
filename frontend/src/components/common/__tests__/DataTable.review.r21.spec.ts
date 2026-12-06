import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { reactive, type VNode } from 'vue'

import DataTable from '../DataTable.vue'
import DataTableRow from '../DataTableRow'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

/*
 * Round 21, review RB of track B's switch (c4a613f45): the reviewer's scenarios, one per finding. jsdom has no layout:
 * a cell (and a wrap box) is as wide as 8 px a character of its text, so the widest record of a column is the one with
 * the longest text; frames and timers are fake.
 */

type Probes = { __dtSwitch?: { log: unknown[] }; __dtStageLog?: Array<{ what: string }>; __dtMeasureLog?: unknown[]; __dtTrace?: Record<string, number> }
const probes = globalThis as Probes

/** An observer that never reports (no size here changes by itself), as the other window specs use. */
class QuietResizeObserver {
  constructor(public callback: ResizeObserverCallback) {}
  observe() {}
  unobserve() {}
  disconnect() {}
}
/** An observer that reports a fresh observation after the task, as a browser does after the next layout. */
class ReportingResizeObserver {
  pending = new Set<Element>()
  timer: ReturnType<typeof setTimeout> | undefined
  constructor(public callback: ResizeObserverCallback) {}
  observe(target: Element) {
    this.pending.add(target)
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      const entries = [...this.pending].map((target) => {
        const r = target.getBoundingClientRect()
        const size = [{ inlineSize: r.width, blockSize: r.height }]
        return { target, contentRect: r, borderBoxSize: size, contentBoxSize: size, devicePixelContentBoxSize: size } as unknown as ResizeObserverEntry
      })
      this.pending.clear()
      if (entries.length) this.callback(entries, this as unknown as ResizeObserver)
    }, 0)
  }
  unobserve(target: Element) {
    this.pending.delete(target)
  }
  disconnect() {
    this.pending.clear()
  }
}

const columns = [
  { key: 'name', label: 'Name', wrap: 180 },
  { key: 'note', label: 'Note' }
]
const rec = (id: number, name = `row-${id}`) => ({ id, name, note: `note ${id}` })
const rows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => rec(from + i))
const rowKey = (row: { id: number }) => row.id

let marks: string[] = []
let wrappers: VueWrapper[] = []
const mountWindow = (props: Record<string, unknown>) => {
  const w = mount(DataTable, { props: { columns, rowKey, windowScroll: true, virtualizeThreshold: 40, resultKey: 'q', ...props }, attachTo: document.body })
  wrappers.push(w)
  return w
}
const until = async (done: () => boolean, ms = 5000) => {
  for (let t = 0; t < ms && !done(); t++) await vi.advanceTimersByTimeAsync(1)
  expect(done()).toBe(true)
}
const noted = (what: string) => marks.includes(what)
const sizerText = () => document.querySelector('tbody.dt-sizer')?.textContent ?? ''
const stage = (what: string) => probes.__dtStageLog!.filter((entry) => entry.what === what)
/** A scroll of the page by the reader, kept up for `ms` (a scroll event every 100 ms). */
const scrollFor = async (ms: number) => {
  for (let t = 0; t < ms; t += 100) {
    document.dispatchEvent(new Event('scroll'))
    await vi.advanceTimersByTimeAsync(100)
  }
}
const scrollEnds = async () => {
  document.dispatchEvent(new Event('scrollend'))
  await vi.advanceTimersByTimeAsync(1100)
}

const realRect = HTMLElement.prototype.getBoundingClientRect
const rect = (width: number, height: number) => ({ width, height, top: 0, bottom: height, left: 0, right: width, x: 0, y: 0, toJSON() {} }) as DOMRect

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', QuietResizeObserver)
  ;(document.defaultView as unknown as { ResizeObserver: unknown }).ResizeObserver = QuietResizeObserver
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.matches('td, th, .dt-wrap')) return rect(8 * (this.textContent?.trim().length ?? 0), 20)
    return realRect.call(this)
  })
  marks = []
  const log: unknown[] = []
  log.push = (...entries: unknown[]) => {
    for (const entry of entries as Array<{ what: string }>) marks.push(entry.what)
    return Array.prototype.push.apply(log, entries)
  }
  probes.__dtSwitch = { log }
  probes.__dtStageLog = []
  probes.__dtMeasureLog = []
  probes.__dtTrace = {}
})

afterEach(() => {
  for (const w of wrappers) if (w.exists()) w.unmount()
  wrappers = []
  delete probes.__dtSwitch
  delete probes.__dtStageLog
  delete probes.__dtMeasureLog
  delete probes.__dtTrace
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (document.defaultView as unknown as { ResizeObserver?: unknown }).ResizeObserver
  document.body.innerHTML = ''
})

describe('#1: a record edited in place after the pass the switch trusts', () => {
  it('between the sizing step and the switch: measured before it enters, its sizing rows hold it', async () => {
    const data = reactive(rows(1, 100))
    data[0].name = 'wide-'.repeat(8)
    mountWindow({ data })
    await until(() => noted('sized'))
    // Offscreen row 91 becomes the widest, its key unchanged.
    data[90].name = 'widest-'.repeat(12)
    await until(() => noted('chunk'))
    // The switch has entered: the window's columns are sized by the edited record, not by row 1.
    expect(sizerText()).toContain('widest-')
  })

  it('during the switch: measured at once, not when the switch ends (a scroll postpones it)', async () => {
    const data = reactive(rows(1, 100))
    mountWindow({ data })
    await until(() => noted('enter'))
    const before = probes.__dtTrace?.remeasures ?? 0
    await scrollFor(300)
    data[90].name = 'widest-'.repeat(12)
    await scrollFor(500)
    // The switch is still held by the scroll; the edited record was checked (and queued for measuring) already.
    expect(noted('window')).toBe(false)
    expect((probes.__dtTrace?.remeasures ?? 0) - before).toBeGreaterThanOrEqual(1)
    await scrollEnds()
    await until(() => noted('window'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(sizerText()).toContain('widest-')
  })
})

describe('#2: a refresh measured while the switch is held', () => {
  it('keeps its own measure after it is shown (a check of the old page does not overwrite it)', async () => {
    const page = rows(1, 100)
    page[0] = rec(1, 'wide-'.repeat(8))
    const w = mountWindow({ data: page })
    await until(() => noted('enter'))
    // A scroll holds the switch's chunks; the refresh brings row 91 as a new object, its identity the widest.
    await scrollFor(200)
    const next = [...page]
    next[90] = rec(91, 'widest-'.repeat(12))
    await w.setProps({ data: next })
    await scrollFor(800)
    expect(noted('window')).toBe(false)
    await scrollEnds()
    await until(() => noted('window'))
    await until(() => stage('shown').length > 0)
    await vi.advanceTimersByTimeAsync(2000)
    expect(w.findAll('tbody.table-body > tr[data-row-id]').length).toBeGreaterThan(0)
    expect(sizerText()).toContain('widest-')
  })
})

describe('Review RF #2: a refresh waiting to be measured when the page’s own version of its record is edited', () => {
  it('is shown with the sizing rows of its own record (the edit did not take its place in the queue)', async () => {
    const data = reactive(rows(1, 100))
    data[0].name = 'wide-'.repeat(8)
    const w = mountWindow({ data })
    await until(() => noted('window'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(sizerText()).toContain('wide-')
    // The sizing rows as the refresh is shown (its 'shown' note follows the patch).
    const atShown: string[] = []
    const log = probes.__dtStageLog!
    log.push = (...entries: Array<{ what: string }>) => {
      for (const entry of entries) if (entry.what === 'shown') atShown.push(sizerText())
      return Array.prototype.push.apply(log, entries)
    }
    // The refresh brings offscreen row 91 as a new object, the widest; before its batch starts, the page's own row 91
    // (still shown) is edited, and that check queues the old object under the same key.
    const next = [...data]
    next[90] = rec(91, 'widest-'.repeat(12))
    await w.setProps({ data: next })
    data[90].name = 'edited'
    await until(() => atShown.length > 0)
    expect(atShown[0]).toContain('widest-')
  })
})

describe('#3: a record spliced into the same array after the sizing step', () => {
  it('is measured and the switch completes (it threw at the height write)', async () => {
    const errors: unknown[] = []
    const onError = (event: PromiseRejectionEvent) => errors.push(event.reason)
    window.addEventListener('unhandledrejection', onError)
    // An initially empty table given a reactive array: the table shows that array itself (not a copy made at mount).
    const w = mountWindow({ data: [] })
    const data = reactive(rows(1, 100))
    await w.setProps({ data })
    await until(() => noted('sized'))
    data.splice(90, 1, rec(1091, 'spliced-'.repeat(10)))
    await until(() => noted('window'))
    window.removeEventListener('unhandledrejection', onError)
    expect(errors).toEqual([])
    await vi.advanceTimersByTimeAsync(500)
    expect(sizerText()).toContain('spliced-')
  })
})

describe('#4: a phone identity released by a refresh (412 px)', () => {
  const own = (el: HTMLElement) => `[data-dt-fit="${el.dataset.dtFit}"]`
  const released = (el: HTMLElement) =>
    (document.adoptedStyleSheets ?? [])
      .flatMap((sheet) => Array.from(sheet.cssRules) as CSSStyleRule[])
      .some((rule) => rule.selectorText?.includes(own(el)) && rule.style?.getPropertyValue('left') === 'auto')

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', ReportingResizeObserver)
    ;(document.defaultView as unknown as { ResizeObserver: unknown }).ResizeObserver = ReportingResizeObserver
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    // The frozen identity column is 180 px wide; an identity holding TALL wraps to 100 px (more than two lines).
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.matches('.dt-wrap') && this.textContent?.includes('TALL')) return rect(180, 100)
      if (this.matches('.dt-wrap')) return rect(160, 20)
      if (this.matches('th.sticky-col-left, td.sticky-col-left')) return rect(180, 20)
      if (this.matches('td, th')) return rect(8 * (this.textContent?.trim().length ?? 0), 20)
      return realRect.call(this)
    })
  })

  it('frees the frozen inset with it, and freezes it again when the tall record leaves', async () => {
    const page = rows(1, 60)
    const w = mountWindow({ data: page })
    await until(() => noted('window'))
    await vi.advanceTimersByTimeAsync(2000)
    const el = w.get('.table-wrapper').element as HTMLElement
    expect(released(el)).toBe(false)
    expect(el.style.scrollPaddingLeft).toBe('180px')
    // An offscreen record comes back with a three-line identity; no observed size changes.
    const shown = () => stage('shown').length
    let before = shown()
    const tall = [...page]
    tall[54] = rec(55, 'TALL '.repeat(30))
    await w.setProps({ data: tall })
    await until(() => shown() > before)
    await vi.advanceTimersByTimeAsync(200)
    expect(released(el)).toBe(true)
    expect(el.style.scrollPaddingLeft).toBe('0px')
    // Its short version again: the identity freezes again, and its inset with it.
    before = shown()
    const short = [...page]
    short[54] = rec(55, 'short again')
    await w.setProps({ data: short })
    await until(() => shown() > before)
    await vi.advanceTimersByTimeAsync(200)
    expect(released(el)).toBe(false)
    expect(el.style.scrollPaddingLeft).toBe('180px')
  })
})

describe('#5: a grouped header added in place', () => {
  it('moves every mounted row’s accessible number', async () => {
    const cols = reactive(columns.map((column) => ({ ...column })) as Array<{ key: string; label: string; wrap?: number; group?: string }>)
    const w = mountWindow({ data: rows(1, 60), columns: cols })
    await until(() => noted('window'))
    await vi.advanceTimersByTimeAsync(2000)
    const first = () => w.find('tbody.table-body > tr[data-row-id="1"]')
    expect(first().attributes('aria-rowindex')).toBe('2')
    cols[1].group = 'g'
    await vi.advanceTimersByTimeAsync(50)
    expect(w.findAll('thead > tr')).toHaveLength(2)
    expect(first().attributes('aria-rowindex')).toBe('3')
  })
})

describe('#6: an ordinary table filtered to no rows', () => {
  /** The row vnodes the table's render cache still holds (its v-memo list). */
  const cachedRows = (w: VueWrapper) => {
    let n = 0
    const seen = new Set<unknown>()
    const walk = (value: unknown) => {
      if (!value || typeof value !== 'object' || seen.has(value)) return
      seen.add(value)
      if (Array.isArray(value)) return value.forEach(walk)
      const vnode = value as VNode
      if (!('__v_isVNode' in vnode)) return
      if (vnode.type === DataTableRow) n++
      if (Array.isArray(vnode.children)) vnode.children.forEach(walk)
    }
    walk((w.vm.$ as unknown as { renderCache: unknown[] }).renderCache)
    return n
  }

  it('lets go of its rows (the empty row replaced the list while its memo cache held them)', async () => {
    const w = mount(DataTable, { props: { columns, rowKey, data: rows(1, 100) }, attachTo: document.body })
    wrappers.push(w)
    await vi.advanceTimersByTimeAsync(0)
    expect(w.findAll('tbody.table-body > tr[data-row-id]')).toHaveLength(100)
    await w.setProps({ data: [] })
    await vi.advanceTimersByTimeAsync(0)
    expect(w.text()).toContain('empty.noData')
    expect(cachedRows(w)).toBe(0)
    // Rows again: the list renders them as before.
    await w.setProps({ data: rows(1, 3) })
    await vi.advanceTimersByTimeAsync(0)
    expect(w.findAll('tbody.table-body > tr[data-row-id]').map((tr) => tr.attributes('data-row-id'))).toEqual(['1', '2', '3'])
  })
})
