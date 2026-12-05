import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, h, nextTick, ref } from 'vue'

import DataTable from '../DataTable.vue'
import { useWindowFocus } from '../dataTable/useWindowFocus'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

/*
 * Round 20, review 3 (usage window): the document window's fixes, through the real DataTable. jsdom has no layout (every
 * box reads 0), so these follow what the window decides and when, by its probe notes (dataTable/probes): the switch log
 * (`full` when a new result set is rendered in full, `window` when the switch ends), the stage log (`held`, `shown`),
 * the sandbox's reads (`sandboxReads`, one per batch drawn) and its finished batches (measure log entries with `slowest`).
 * Frames and timers are fake (vitest.config: requestAnimationFrame and performance too).
 */

class FakeResizeObserver {
  static all: FakeResizeObserver[] = []
  targets = new Set<Element>()
  constructor(public callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this)
  }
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

type Probes = {
  __dtSwitch?: { log: Array<{ what: string; n: number }> }
  __dtStageLog?: Array<{ what: string; rows?: number; full?: boolean }>
  __dtMeasureLog?: Array<Record<string, unknown>>
  __dtTrace?: Record<string, number>
}
const probes = globalThis as Probes

const columns = [
  { key: 'name', label: 'Name' },
  { key: 'note', label: 'Note' }
]
const rec = (id: number) => ({ id, name: `row-${id}`, note: `note ${id}` })
const rows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => rec(from + i))

const switchLog = () => probes.__dtSwitch!.log.map((entry) => entry.what)
const fullRenders = () => switchLog().filter((what) => what === 'full').length
const stage = (what: string) => probes.__dtStageLog!.filter((entry) => entry.what === what)
const sandboxReads = () => probes.__dtTrace!.sandboxReads ?? 0
const sandboxBatchesDone = () => probes.__dtMeasureLog!.filter((entry) => 'slowest' in entry).length

let wrappers: VueWrapper[] = []
const mountWindow = (props: Record<string, unknown>) => {
  const w = mount(DataTable, { props: { columns, rowKey: 'id', windowScroll: true, virtualizeThreshold: 40, ...props }, attachTo: document.body })
  wrappers.push(w)
  return w
}
/** Runs frames until `done`, 1 ms at a time (each frame's tasks in their order). */
const until = async (done: () => boolean, ms = 3000) => {
  for (let t = 0; t < ms && !done(); t++) await vi.advanceTimersByTimeAsync(1)
  expect(done()).toBe(true)
}
const windowed = () => until(() => switchLog().includes('window'))
/** Lets the background measuring after the switch (the fit's first checks) finish. */
const settle = () => vi.advanceTimersByTimeAsync(3000)

/** A scroll of the page by the reader (the shared tracker listens on the window, capturing). */
const pageScrolls = () => document.dispatchEvent(new Event('scroll'))
/** The scroll ends: scrollend where the browser has it, else no scroll event for a while. */
const pageScrollEnds = async () => {
  document.dispatchEvent(new Event('scrollend'))
  await vi.advanceTimersByTimeAsync(1100)
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeResizeObserver.all = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  // TanStack takes the observer from the scroll element's window (document.defaultView).
  ;(document.defaultView as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver
  probes.__dtSwitch = { log: [] }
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

describe('#1: the sandbox worker ends with its table and with its result set', () => {
  it('stops after the table goes: no frame loop, nothing measured', async () => {
    const w = mountWindow({ data: rows(1, 60), resultKey: 'q1' })
    await windowed()
    await settle()
    // A refresh of the same query: its new records go to the sandbox, a batch per frame.
    await w.setProps({ data: [rec(1001), rec(1002), ...rows(1, 60)] })
    expect(stage('data').length).toBe(1)
    w.unmount()
    const done = sandboxBatchesDone()
    const frames = vi.spyOn(globalThis, 'requestAnimationFrame')
    await vi.advanceTimersByTimeAsync(1000)
    // Before the fix the worker found no sandbox, queued the batch again and asked for the next frame, for ever.
    expect(frames.mock.calls.length).toBeLessThan(3)
    expect(sandboxBatchesDone()).toBe(done)
  })

  it('stores nothing from a batch whose rows another query replaced', async () => {
    const w = mountWindow({ data: rows(1, 60), resultKey: 'q1' })
    await windowed()
    await settle()
    const reads = sandboxReads()
    await w.setProps({ data: [rec(1001), rec(1002), ...rows(1, 60)] })
    // The first batch is drawn and its heights read; its next passes are a frame away each.
    await until(() => sandboxReads() > reads)
    const done = sandboxBatchesDone()
    await w.setProps({ data: rows(2001, 2060), resultKey: 'q2' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(sandboxBatchesDone()).toBe(done)
  })
})

describe('#2: nothing is measured while the page hides the table (another tab)', () => {
  it('waits while hidden, then measures and shows the refresh once the table shows again', async () => {
    const w = mountWindow({ data: rows(1, 60), resultKey: 'q1' })
    await windowed()
    await settle()
    const reads = sandboxReads()
    await w.setProps({ inactive: true })
    await w.setProps({ data: [rec(1001), rec(1002), ...rows(1, 60)] })
    await vi.advanceTimersByTimeAsync(1000)
    expect(sandboxReads()).toBe(reads)
    expect(stage('shown').filter((entry) => entry.rows === 62)).toHaveLength(0)
    await w.setProps({ inactive: false })
    await settle()
    expect(sandboxReads()).toBeGreaterThan(reads)
    expect(stage('shown').filter((entry) => entry.rows === 62)).toHaveLength(1)
  })

  it('measures a batch again when the table was hidden between two of its passes', async () => {
    const w = mountWindow({ data: rows(1, 60), resultKey: 'q1' })
    await windowed()
    await settle()
    const reads = sandboxReads()
    const done = sandboxBatchesDone()
    await w.setProps({ data: [rec(1001), rec(1002), ...rows(1, 60)] })
    await until(() => sandboxReads() > reads)
    // Hidden and shown again before the batch's next pass: what it read first is another layout's.
    await w.setProps({ inactive: true })
    await w.setProps({ inactive: false })
    await settle()
    expect(stage('shown').filter((entry) => entry.rows === 62)).toHaveLength(1)
    // Every finished batch was drawn once, and the one the table was hidden under once more.
    expect(sandboxReads() - reads).toBe(sandboxBatchesDone() - done + 1)
  })

  it('takes no 0 px row size from the row observer while hidden', async () => {
    const w = mountWindow({ data: rows(1, 60), resultKey: 'q1' })
    await windowed()
    await settle()
    const virtualizer = (w.vm as unknown as { virtualizer: { measurementsCache: Array<{ size: number }>; indexFromElement(el: Element): number } }).virtualizer
    const tr = document.querySelector<HTMLElement>('tbody.table-body > tr[data-row-id="3"]')!
    const observer = FakeResizeObserver.all.find((o) => o.targets.has(tr))
    expect(observer).toBeDefined()
    const index = virtualizer.indexFromElement(tr)
    const before = virtualizer.measurementsCache[index].size
    expect(before).toBeGreaterThan(0)
    const zero = { target: tr, borderBoxSize: [{ blockSize: 0, inlineSize: 0 }], contentRect: { height: 0, width: 0 } } as unknown as ResizeObserverEntry
    await w.setProps({ inactive: true })
    observer!.callback([zero], observer as unknown as ResizeObserver)
    expect(virtualizer.measurementsCache[index].size).toBe(before)
    await w.setProps({ inactive: false })
    // A row that reads 0 tall is not laid out (a hidden ancestor the page did not say about): kept too.
    observer!.callback([zero], observer as unknown as ResizeObserver)
    expect(virtualizer.measurementsCache[index].size).toBe(before)
  })
})

describe('#3: the page’s query key decides a new result set', () => {
  it('renders a page size of 500 after 100 in full from the top, though it keeps the first 100 records', async () => {
    const w = mountWindow({ data: rows(1, 100), resultKey: 'size-100' })
    w.element.getBoundingClientRect = () => ({ top: -400, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: -400, toJSON: () => ({}) })
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined)
    expect(fullRenders()).toBe(1)
    await w.setProps({ data: rows(1, 500), resultKey: 'size-500' })
    await vi.advanceTimersByTimeAsync(20)
    expect(fullRenders()).toBe(2)
    // Back to the list's top (it was 400 px above the view's first line).
    expect(scrollBy).toHaveBeenCalledWith(0, -400)
  })

  it('keeps a refresh of the same query a refresh (no new full render, no scroll)', async () => {
    const w = mountWindow({ data: rows(1, 100), resultKey: 'q1' })
    w.element.getBoundingClientRect = () => ({ top: -400, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: -400, toJSON: () => ({}) })
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined)
    await w.setProps({ data: [rec(1001), ...rows(1, 99)] })
    await vi.advanceTimersByTimeAsync(20)
    expect(fullRenders()).toBe(1)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('takes the key of an answer that brings the very same records, so the next answer for it is a refresh', async () => {
    const data = rows(1, 100)
    const w = mountWindow({ data, resultKey: 'q1' })
    // Another query whose answer is the same records: the rows do not change.
    await w.setProps({ resultKey: 'q2' })
    await vi.advanceTimersByTimeAsync(5)
    await w.setProps({ data: [rec(1001), ...data.slice(0, 99)] })
    await vi.advanceTimersByTimeAsync(20)
    expect(fullRenders()).toBe(1)
  })
})

describe('#8: a refresh of the query on screen waits for the scroll in every phase', () => {
  it('a page still rendered in full takes the refresh once the scroll has ended, the latest answer only', async () => {
    const w = mountWindow({ data: rows(1, 100), resultKey: 'q1' })
    await nextTick()
    pageScrolls()
    await w.setProps({ data: [rec(1001), ...rows(1, 100)] })
    await w.setProps({ data: [rec(1002), rec(1001), ...rows(1, 100)] })
    expect(document.querySelectorAll('tbody.table-body > tr[data-row-id]')).toHaveLength(100)
    expect(stage('held')).toHaveLength(2)
    await pageScrollEnds()
    expect(stage('shown').map((entry) => entry.rows)).toEqual([102])
  })

  it('a short page takes the refresh once the scroll has ended', async () => {
    const w = mountWindow({ data: rows(1, 10), resultKey: 'q1' })
    await nextTick()
    pageScrolls()
    await w.setProps({ data: [rec(1001), ...rows(1, 10)] })
    await nextTick()
    expect(document.querySelectorAll('tbody.table-body > tr[data-row-id]')).toHaveLength(10)
    await pageScrollEnds()
    expect(document.querySelectorAll('tbody.table-body > tr[data-row-id]')).toHaveLength(11)
  })

  it('shows a new query at once, scroll or not', async () => {
    const w = mountWindow({ data: rows(1, 10), resultKey: 'q1' })
    await nextTick()
    pageScrolls()
    await w.setProps({ data: rows(201, 220), resultKey: 'q2' })
    await nextTick()
    expect(document.querySelectorAll('tbody.table-body > tr[data-row-id]')).toHaveLength(20)
    expect(stage('held')).toHaveLength(0)
  })
})

describe('#14: the row count a screen reader hears', () => {
  it('declares the page’s rows only while records show; the skeleton is hidden, the empty message is not', async () => {
    const w = mountWindow({ data: [], loading: true, resultKey: 'q1' })
    await nextTick()
    expect(w.get('table').attributes('aria-rowcount')).toBeUndefined()
    const skeleton = w.findAll('tbody.table-body > tr')
    expect(skeleton).toHaveLength(5)
    for (const tr of skeleton) expect(tr.attributes('aria-hidden')).toBe('true')
    await w.setProps({ loading: false })
    expect(w.get('table').attributes('aria-rowcount')).toBeUndefined()
    const empty = w.findAll('tbody.table-body > tr')
    expect(empty).toHaveLength(1)
    expect(empty[0].attributes('aria-hidden')).toBeUndefined()
    expect(empty[0].text()).toContain('empty.noData')
    await w.setProps({ data: rows(1, 60) })
    expect(w.get('table').attributes('aria-rowcount')).toBe('61')
  })
})

describe('#16: the page’s scroll listeners live with the tables', () => {
  it('are added with the first table and removed with the last', async () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const scrolls = (spy: typeof add) => spy.mock.calls.filter(([type, , options]) => type === 'scroll' && (options as AddEventListenerOptions)?.capture).length
    const a = mount(DataTable, { props: { columns, data: rows(1, 3) }, attachTo: document.body })
    const b = mount(DataTable, { props: { columns, data: rows(1, 3) }, attachTo: document.body })
    expect(scrolls(add)).toBe(1)
    a.unmount()
    expect(scrolls(remove)).toBe(0)
    b.unmount()
    expect(scrolls(remove)).toBe(1)
  })

  it('the module adds none when it is loaded, only when a table holds it', async () => {
    vi.resetModules()
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const scrolls = (spy: typeof add) => spy.mock.calls.filter(([type]) => type === 'scroll').length
    const module = await import('../dataTable/scrollIdle')
    expect(scrolls(add)).toBe(0)
    const first = module.holdScrollIdle()
    const second = module.holdScrollIdle()
    expect(scrolls(add)).toBe(1)
    first()
    first() // letting go twice counts once
    expect(scrolls(remove)).toBe(0)
    second()
    expect(scrolls(remove)).toBe(1)
  })
})

/*
 * #9: Tab across the rows the switch to the window still keeps but hides (data-dt-hidden, display none). A harness
 * renders ten records: the rows outside `shown` are kept hidden (as the switch keeps them between its chunks), and a row
 * the focus pin names is shown (as the window does when it mounts the pinned row).
 */
describe('#9: Tab and Shift+Tab during the switch to the window', () => {
  const keys = Array.from({ length: 10 }, (_, i) => String(i))
  const Harness = defineComponent({
    props: { shown: { type: Array as () => number[], required: true } },
    setup(props) {
      const wrapper = ref<HTMLElement | null>(null)
      const body = ref<HTMLElement | null>(null)
      const pinnedKey = ref<string | null>(null)
      const data = keys.map((key) => ({ id: key }))
      const { onBodyFocusIn } = useWindowFocus({
        wrapper,
        body,
        sortedData: computed(() => data),
        shouldVirtualize: computed(() => true),
        pinnedKey,
        keyText: (row) => String(row.id)
      })
      return () =>
        h('div', [
          h('button', { class: 'before' }, 'before'),
          h('div', { ref: wrapper }, [
            h('table', [
              h(
                'tbody',
                { ref: body, onFocusin: onBodyFocusIn },
                keys.map((key, index) => {
                  const hidden = !props.shown.includes(index) && pinnedKey.value !== key
                  return h('tr', { key, 'data-row-id': key, 'data-index': String(index), 'data-dt-hidden': hidden ? '' : undefined, style: hidden ? 'display: none' : undefined }, [
                    h('td', [h('button', { class: 'first' }, `first ${key}`), h('button', { class: 'last' }, `last ${key}`)])
                  ])
                })
              )
            ])
          ]),
          h('button', { class: 'pager' }, 'pager')
        ])
    }
  })

  beforeEach(() => {
    vi.useRealTimers()
    // jsdom has no layout: an element is rendered unless it or its row is hidden.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
      return (this.closest('tr[data-dt-hidden]') ? [] : [{}]) as unknown as DOMRectList
    })
  })

  /** The browser's landing after the key: focus moves from `from` to `to` (focusin, with where it came from). */
  async function tabLands(shift: boolean, from: HTMLElement, to: HTMLElement) {
    from.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true }))
    let heard = 0
    const count = () => heard++
    document.addEventListener('focusin', count)
    to.focus()
    document.removeEventListener('focusin', count)
    if (!heard) to.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: from }))
    for (let i = 0; i < 5; i++) await nextTick()
  }

  it('Tab from the last mounted row past the hidden rows lands on the next record, not on the pager', async () => {
    const w = mount(Harness, { props: { shown: [0, 1, 2, 3, 4] }, attachTo: document.body })
    await tabLands(false, w.get('tr[data-row-id="4"] .last').element as HTMLElement, w.get('.pager').element as HTMLElement)
    expect(document.activeElement).toBe(w.get('tr[data-row-id="5"] .first').element)
    w.unmount()
  })

  it('Shift+Tab from the first mounted row past the hidden rows lands on the record before it', async () => {
    const w = mount(Harness, { props: { shown: [5, 6, 7, 8, 9] }, attachTo: document.body })
    await tabLands(true, w.get('tr[data-row-id="5"] .first').element as HTMLElement, w.get('.before').element as HTMLElement)
    expect(document.activeElement).toBe(w.get('tr[data-row-id="4"] .last').element)
    w.unmount()
  })
})
