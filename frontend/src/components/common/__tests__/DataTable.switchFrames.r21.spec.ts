import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

/*
 * Round 21 (track F2): the frames of the switch from the full render to the window.
 * At 500 rows the sizing step's own frame laid out and painted the whole table again (its sizing rows joined the 500
 * rows rendered in full: 90–110 ms at 6x CPU), and at 412 px the fit it asked for read every row's frozen identity in
 * that frame. jsdom has no layout: these check where the sizing rows are displayed and when a fit is asked for (each
 * fit observes the table's box again, so the observer reports it after the next layout).
 */

const observed: Array<{ at: number; target: Element; by: FakeResizeObserver }> = []
class FakeResizeObserver {
  targets = new Set<Element>()
  /** The column fit's observer: the only one that observes the header (the window's own observe the box too). */
  fit = false
  constructor(public callback: ResizeObserverCallback) {}
  observe(target: Element) {
    this.targets.add(target)
    if (target.tagName === 'THEAD') this.fit = true
    observed.push({ at: marks.length, target, by: this })
  }
  unobserve(target: Element) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
  }
}

type Mark = { what: string; sizerRows: number; sizerShown: boolean }
const probes = globalThis as { __dtSwitch?: { log: unknown[] } }

const columns = [
  { key: 'name', label: 'Name', wrap: 180 },
  { key: 'note', label: 'Note' }
]
const rec = (id: number) => ({ id, name: `row-${id}`, note: `note ${id}` })
const rows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => rec(from + i))

let marks: Mark[] = []
let wrappers: VueWrapper[] = []
const mountWindow = (props: Record<string, unknown>) => {
  const w = mount(DataTable, { props: { columns, rowKey: (row: { id: number }) => row.id, windowScroll: true, virtualizeThreshold: 40, resultKey: 'q', ...props }, attachTo: document.body })
  wrappers.push(w)
  return w
}
const until = async (done: () => boolean, ms = 5000) => {
  for (let t = 0; t < ms && !done(); t++) await vi.advanceTimersByTimeAsync(1)
  expect(done()).toBe(true)
}
const indexOf = (what: string) => marks.findIndex((mark) => mark.what === what)
const sizer = () => document.querySelector<HTMLElement>('tbody.dt-sizer')!
/** Each time the fit observed the table's box again (a fit asked for) between two switch notes, by their indexes. */
const boxObservesBetween = (from: number, to: number) => observed.filter(({ at, target, by }) => by.fit && at > from && at <= to && target.classList.contains('table-wrapper')).length

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  ;(document.defaultView as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver
  observed.length = 0
  marks = []
  const log: unknown[] = []
  log.push = (...entries: unknown[]) => {
    for (const entry of entries as Array<{ what: string }>) {
      const body = document.querySelector<HTMLElement>('tbody.dt-sizer')
      marks.push({ what: entry.what, sizerRows: body?.querySelectorAll(':scope > tr').length ?? 0, sizerShown: !!body && body.style.display !== 'none' })
    }
    return Array.prototype.push.apply(log, entries)
  }
  probes.__dtSwitch = { log }
})

afterEach(() => {
  for (const w of wrappers) if (w.exists()) w.unmount()
  wrappers = []
  delete probes.__dtSwitch
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete (document.defaultView as unknown as { ResizeObserver?: unknown }).ResizeObserver
  document.body.innerHTML = ''
})

describe('the switch to the window: its sizing rows', () => {
  const N = 200

  it('are drawn a task before the switch, not displayed while every row is rendered, displayed from the switch on', async () => {
    mountWindow({ data: rows(1, N) })
    await until(() => indexOf('sized') >= 0)
    await vi.advanceTimersByTimeAsync(0)
    // Drawn (the sizing step's render), in a row group the table does not lay out yet.
    expect(indexOf('enter')).toBe(-1)
    expect(sizer().querySelectorAll(':scope > tr.dt-sizer-row')).toHaveLength(2)
    expect(sizer().style.display).toBe('none')
    // The switch's step turns the window on: from its frame the sizing rows size the columns with the window's rows.
    await until(() => indexOf('chunk') >= 0)
    const chunk = marks[indexOf('chunk')]
    expect(chunk.sizerRows).toBe(2)
    expect(chunk.sizerShown).toBe(true)
  })

  it('ask for no fit, in the sizing step or in the switch (they change no width; the header cells’ observer would see one)', async () => {
    mountWindow({ data: rows(1, N) })
    await until(() => indexOf('chunk') >= 0)
    const sized = indexOf('sized')
    const enter = indexOf('enter')
    // The sizing step's task (between the note before it and its own note): the box is not observed again.
    expect(boxObservesBetween(sized - 1, sized)).toBe(0)
    // Nor in the switch's task (its note, then the render that turns the window on).
    expect(boxObservesBetween(enter, indexOf('chunk'))).toBe(0)
  })
})
