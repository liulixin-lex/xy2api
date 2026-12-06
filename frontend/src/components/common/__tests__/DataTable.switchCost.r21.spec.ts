import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

/** Each read of a record's signature (the window's per-record check: a computed over the fields it renders). */
const sigReads = { n: 0 }
vi.mock('../dataTable/recordMeasure', async (importOriginal) => {
  const real = await importOriginal<typeof import('../dataTable/recordMeasure')>()
  return {
    ...real,
    createRecordSig: (extra: Parameters<typeof real.createRecordSig>[0]) => {
      const sig = real.createRecordSig(extra)
      return (row: unknown) => {
        sigReads.n++
        return sig(row)
      }
    }
  }
})

/*
 * Round 21 (track B): what the switch from the full render to the window, and a refresh's publish, cost per record.
 * At 500 rows the switch's first task ran 46–71 ms at 6x CPU: it checked every record again (a computed over each
 * record's fields), read each record's key three times, started the in-place signature watch (every record's signature,
 * then every record checked again) and looked every hidden row up by key; each later step rendered every kept row's
 * vnode again. jsdom has no layout, so these count what the work is made of: the table's key function (each read of a
 * record's key), the window's probe notes (dataTable/probes) and its trace counters. Frames and timers are fake.
 */

class FakeResizeObserver {
  targets = new Set<Element>()
  constructor(public callback: ResizeObserverCallback) {}
  observe(target: Element) {
    this.targets.add(target)
  }
  unobserve(target: Element) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
  }
}

type Mark = { what: string; keys: number; sigs: number; remeasures: number; mounted: number; hidden: number }
type Probes = {
  __dtSwitch?: { log: unknown[] }
  __dtStageLog?: Array<{ what: string }>
  __dtMeasureLog?: unknown[]
  __dtTrace?: Record<string, number>
}
const probes = globalThis as Probes

const columns = [
  { key: 'name', label: 'Name', wrap: 180 },
  { key: 'note', label: 'Note' }
]
const rec = (id: number, name = `row-${id}`) => ({ id, name, note: `note ${id}` })
const rows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => rec(from + i))

/** The table's key function: each call is one read of a record's key. */
const keyOf = vi.fn((row: { id: number }) => row.id)
/** Each switch note with the key reads and re-measures counted so far. */
let marks: Mark[] = []

let wrappers: VueWrapper[] = []
const mountWindow = (props: Record<string, unknown>) => {
  const w = mount(DataTable, { props: { columns, rowKey: keyOf, windowScroll: true, virtualizeThreshold: 40, resultKey: 'q', ...props }, attachTo: document.body })
  wrappers.push(w)
  return w
}
const until = async (done: () => boolean, ms = 5000) => {
  for (let t = 0; t < ms && !done(); t++) await vi.advanceTimersByTimeAsync(1)
  expect(done()).toBe(true)
}
const noted = (what: string) => marks.some((mark) => mark.what === what)
const markOf = (what: string, nth = 0) => marks.filter((mark) => mark.what === what)[nth]

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  ;(document.defaultView as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver
  keyOf.mockClear()
  sigReads.n = 0
  marks = []
  const log: unknown[] = []
  log.push = (...entries: unknown[]) => {
    for (const entry of entries as Array<{ what: string }>) marks.push({
      what: entry.what,
      keys: keyOf.mock.calls.length,
      sigs: sigReads.n,
      remeasures: probes.__dtTrace?.remeasures ?? 0,
      mounted: document.querySelectorAll('tbody.table-body > tr[data-row-id]').length,
      hidden: document.querySelectorAll('tbody.table-body > tr[data-row-id][data-dt-hidden]').length
    })
    return Array.prototype.push.apply(log, entries)
  }
  probes.__dtSwitch = { log }
  probes.__dtStageLog = []
  probes.__dtMeasureLog = []
  probes.__dtTrace = {}
})

/** Review RB #8: window properties a test redefines, restored after it (jsdom's own are plain values, scrollY 0). */
const redefined: Array<[PropertyKey, PropertyDescriptor | undefined]> = []
const redefine = (name: PropertyKey, get: () => number) => {
  redefined.push([name, Object.getOwnPropertyDescriptor(window, name)])
  Object.defineProperty(window, name, { configurable: true, get })
}

afterEach(() => {
  for (const [name, descriptor] of redefined.reverse()) {
    if (descriptor) Object.defineProperty(window, name, descriptor)
    else delete (window as unknown as Record<PropertyKey, unknown>)[name]
  }
  redefined.length = 0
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

describe('the switch to the window: work per record in its tasks', () => {
  const N = 200

  it('reads each record’s key once in the switch’s own step, and checks no record a pass has just checked', async () => {
    mountWindow({ data: rows(1, N) })
    await until(() => noted('enter'))
    // From the sizing step (a pass over every record found them all measured) to the switch: the switch reads each
    // key once (its body check and its heights); it no longer checks every record again (a key read each) nor reads
    // the key again per row and per height.
    const step = markOf('enter').keys - markOf('sized').keys
    expect(step).toBeGreaterThanOrEqual(N)
    expect(step).toBeLessThan(1.5 * N)
    // The sizing step's pass found every record measured for this data and layout: the switch reads no signature.
    // Review RB #1: the signatures' watch starts with that pass (in its task: one cached read per record).
    expect(markOf('enter').sigs - markOf('sized').sigs).toBeLessThanOrEqual(N)
  })

  it('checks every record again when the data changed since that pass', async () => {
    const w = mountWindow({ data: rows(1, N) })
    await until(() => noted('sized'))
    // Another answer for the same query lands between the sizing step and the switch (a refresh the full render takes
    // in): the switch does not trust the earlier pass, it measures the new records first.
    await w.setProps({ data: [rec(5001), ...rows(1, N - 1)] })
    await until(() => noted('window'))
    const entered = marks.filter((mark) => mark.what === 'enter')
    expect(entered.length).toBe(1)
    expect(w.findAll('tbody.table-body > tr[data-row-id]')[0].attributes('data-row-id')).toBe('5001')
  })

  it('takes no record’s signature in the switch’s tasks, nor checks them all again when it ends', async () => {
    mountWindow({ data: rows(1, N) })
    await until(() => noted('window'))
    // Between the switch and its first unmount step (its own task's render included), no record was checked again.
    expect(markOf('chunk').remeasures - markOf('enter').remeasures).toBe(0)
    expect(markOf('chunk').sigs - markOf('enter').sigs).toBe(0)
    await vi.advanceTimersByTimeAsync(50)
    // Review RB #1: the signatures' watch runs from the pass the switch trusts (it signed every record), so neither the
    // window coming on nor the switch's end checks every record again; a change is measured when it happens
    // (DataTable.review.r21.spec.ts).
    expect((probes.__dtTrace?.remeasures ?? 0) - markOf('window').remeasures).toBe(0)
  })

  it('an unmount step reads each hidden row’s key once (its memo), not again for its vnode or to hide it', async () => {
    mountWindow({ data: rows(1, N) })
    await until(() => noted('window'))
    const chunks = marks.filter((mark) => mark.what === 'chunk')
    expect(chunks.length).toBeGreaterThanOrEqual(2)
    // The second step renders the rows it keeps: the hidden ones (most of them) and the window's.
    const { hidden, mounted } = chunks[1]
    expect(hidden).toBeGreaterThan(50)
    const reads = chunks[1].keys - chunks[0].keys
    // A window row is made again on every render, as before (its key, its data-row-id, the memo's check, and the
    // virtualizer's look-up of its index and key from its ref: 5 reads). A hidden row: the memo's check only. Before:
    // its vnode made again (2 reads) and its key looked up to hide it (syncHidden): 3 per hidden row.
    expect(reads).toBeLessThanOrEqual(hidden + 6 * (mounted - hidden))
  })

  it('still hides exactly the rows outside the window while the switch keeps them', async () => {
    const w = mountWindow({ data: rows(1, N) })
    await until(() => noted('enter'))
    await vi.advanceTimersByTimeAsync(0)
    const body = w.get('tbody.table-body').element
    const all = Array.from(body.querySelectorAll<HTMLElement>(':scope > tr[data-row-id]'))
    const hidden = all.filter((tr) => tr.hasAttribute('data-dt-hidden'))
    const shown = all.filter((tr) => !tr.hasAttribute('data-dt-hidden'))
    expect(all.length).toBe(N)
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.length).toBeLessThan(40)
    for (const tr of hidden) expect(tr.style.display).toBe('none')
    for (const tr of shown) expect(tr.style.display).toBe('')
    // The window's rows are the first ones (the page at its top), in order.
    expect(shown.map((tr) => tr.dataset.rowId)).toEqual(Array.from({ length: shown.length }, (_, i) => String(i + 1)))
  })
})

describe('rows the window keeps through a refresh', () => {
  it('write their new index when records arrive above them in mid-page (the virtualizer reads it)', async () => {
    // The page keeps an unchanged record's object through a refresh (only new records are new objects).
    const page = rows(1, 120)
    const w = mountWindow({ data: page })
    await until(() => noted('window'))
    await vi.advanceTimersByTimeAsync(2000)
    // The reader in the middle of the page: the window's rows are records 40 or so on, below the top spacer. The page
    // scrolls where the table asks (the reader's row held through the refresh).
    let y = 3000
    redefine('scrollY', () => y)
    redefine('pageYOffset', () => y)
    vi.spyOn(window, 'scrollTo').mockImplementation(((options: ScrollToOptions | number, top?: number) => {
      y = typeof options === 'number' ? (top ?? y) : (options.top ?? y)
      window.dispatchEvent(new Event('scroll'))
    }) as typeof window.scrollTo)
    // Rows laid out 56px apart by their index (the attribute the window writes), the body from the page's top.
    const real = HTMLElement.prototype.getBoundingClientRect
    const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 800, width: 800, x: 0, y: top }) as DOMRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.matches('tbody.table-body > tr[data-row-id]')) return rect(Number(this.dataset.index) * 56 - y, 56)
      if (this.matches('tbody.table-body')) return rect(-y, 130 * 56)
      return real.call(this)
    })
    window.dispatchEvent(new Event('scroll'))
    document.dispatchEvent(new Event('scrollend'))
    await vi.advanceTimersByTimeAsync(1200)
    const mountedIds = () => w.findAll('tbody.table-body > tr[data-row-id]').map((tr) => Number(tr.attributes('data-row-id')))
    expect(Math.min(...mountedIds())).toBeGreaterThan(10)
    const shown = () => probes.__dtStageLog!.filter((entry) => entry.what === 'shown').length
    const before = shown()
    // Ten records arrive above: the same rows stay mounted, in the same places of the window's list, ten indexes on.
    const ids = mountedIds()
    const next = [...rows(2001, 2010).reverse(), ...page]
    await w.setProps({ data: next })
    await until(() => shown() > before)
    await vi.advanceTimersByTimeAsync(50)
    const trs = w.findAll('tbody.table-body > tr[data-row-id]')
    // The same records stay mounted (the page followed them).
    expect(mountedIds().filter((id) => ids.includes(id)).length).toBeGreaterThan(ids.length / 2)
    for (const tr of trs) {
      const id = Number(tr.attributes('data-row-id'))
      expect(tr.attributes('data-index')).toBe(String(next.findIndex((r) => r.id === id)))
    }
  })
})

describe('a refresh that brings a phone identity of more than two lines (S2 at 412 px)', () => {
  const own = (el: HTMLElement) => `[data-dt-fit="${el.dataset.dtFit}"]`
  const released = (el: HTMLElement) =>
    (document.adoptedStyleSheets ?? [])
      .flatMap((sheet) => Array.from(sheet.cssRules) as CSSStyleRule[])
      .some((rule) => rule.selectorText?.includes(own(el)) && rule.style?.getPropertyValue('left') === 'auto')

  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    // A wrapped identity reads 100px tall (more than two 19.6px lines) when it holds a long value.
    const real = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('dt-wrap') && this.textContent?.includes('TALL')) return { width: 180, height: 100, top: 0, bottom: 100, left: 0, right: 180 } as DOMRect
      return real.call(this)
    })
  })

  const refresh = async (incoming: ReturnType<typeof rec>) => {
    const w = mountWindow({ data: rows(1, 60) })
    await until(() => noted('window'))
    await vi.advanceTimersByTimeAsync(2000)
    const el = w.get('.table-wrapper').element as HTMLElement
    expect(released(el)).toBe(false)
    const shown = () => probes.__dtStageLog!.filter((entry) => entry.what === 'shown').length
    const before = shown()
    await w.setProps({ data: [incoming, ...rows(1, 60)] })
    await until(() => shown() > before)
    return el
  }

  it('releases the frozen identity in the rows’ frame, before its layout (no second layout in the observer)', async () => {
    const el = await refresh(rec(1001, 'TALL '.repeat(30)))
    // Not in the task that publishes the rows (a read later in it would lay the old rows out again)...
    expect(released(el)).toBe(false)
    // ...but in the next frame's callbacks. No observer report came (the fake never reports): the publish asked for it.
    await vi.advanceTimersByTimeAsync(20)
    expect(released(el)).toBe(true)
  })

  it('leaves it frozen when no incoming record is that tall (the observer decides the rest, as before)', async () => {
    const el = await refresh(rec(1001, 'short'))
    await vi.advanceTimersByTimeAsync(20)
    expect(released(el)).toBe(false)
  })
})

describe('the window these specs leave (review RB #8)', () => {
  it('still reads jsdom’s own scroll position after the mid-page case (its getters were deleted, not restored)', () => {
    expect(window.scrollY).toBe(0)
    expect(window.pageYOffset).toBe(0)
  })
})
