import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

// Round 19 (P1): the rows being read stay where they are on screen when records arrive above them. Where the browser has
// no scroll anchoring (Safari before 27; Chrome keeps no table row at a phone's width), the table reads the first row in
// view before the new rows go in and scrolls by its shift once, in a ResizeObserver report after the frame's layout.
// jsdom has no layout and no anchoring: each row is ROW_H tall, the page scrolled by `scroll`.
const ROW_H = 40
let listTop = 0
let scroll = 0
const scrollBy = vi.fn((_x: number, y: number) => {
  scroll += y
})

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

/** Runs the report of the observer that holds the rows (the one watching the body), as the browser would after layout. */
const reportBody = () => {
  const body = document.querySelector('tbody')!
  const holder = FakeResizeObserver.all.find((o) => o.targets.has(body))
  holder?.callback([], holder as unknown as ResizeObserver)
  return !!holder
}

const columns = [{ key: 'name', label: 'Name' }]
const rows = (...ids: number[]) => ids.map((id) => ({ id, name: `row-${id}` }))
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

beforeEach(() => {
  scroll = 0
  listTop = 0
  scrollBy.mockClear()
  FakeResizeObserver.all = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll)
  vi.stubGlobal('scrollBy', scrollBy)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const at = this.tagName === 'TR' && this.parentElement ? [...this.parentElement.children].indexOf(this) : 0
    const top = listTop + at * ROW_H - scroll
    return { top, bottom: top + ROW_H, left: 0, right: 800, width: 800, height: ROW_H, x: 0, y: top, toJSON: () => ({}) } as DOMRect
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('DataTable holds the rows being read where the browser does not (round 19)', () => {
  it('scrolls by the new rows\' height once, after the layout, when records arrive above the rows in view', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(...range(1, 10)) }, attachTo: document.body })
    scroll = 100 // the first row whose top is in view: row 4 (top 20)
    await w.setProps({ data: rows(12, 11, ...range(1, 10)) })
    await nextTick()
    // Nothing is written before the layout: the shift is read in the observer's report.
    expect(scrollBy).not.toHaveBeenCalled()
    expect(reportBody()).toBe(true)
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollBy).toHaveBeenCalledWith(0, 2 * ROW_H)
    // Row 4 is back where it was read.
    const row4 = document.querySelector<HTMLElement>('tr[data-row-id="4"]')!
    expect(row4.getBoundingClientRect().top).toBe(20)
    // One report only: the body is not watched any more.
    expect(reportBody()).toBe(false)
    w.unmount()
  })

  it('writes nothing where the browser has already kept the row in place', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(...range(1, 10)) }, attachTo: document.body })
    scroll = 100
    await w.setProps({ data: rows(12, 11, ...range(1, 10)) })
    await nextTick()
    scroll += 2 * ROW_H // the browser's own anchoring
    reportBody()
    expect(scrollBy).not.toHaveBeenCalled()
    w.unmount()
  })

  it('leaves the page at its top: new records show there', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(...range(1, 10)) }, attachTo: document.body })
    await w.setProps({ data: rows(12, 11, ...range(1, 10)) })
    await nextTick()
    expect(reportBody()).toBe(false)
    expect(scrollBy).not.toHaveBeenCalled()
    w.unmount()
  })

  it('shows new records when the first row is visible below the page header', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(...range(1, 10)) }, attachTo: document.body })
    listTop = 1200
    scroll = 1020
    await w.setProps({ data: rows(12, 11, ...range(1, 8)) })
    reportBody()
    expect(scrollBy).not.toHaveBeenCalled()
    w.unmount()
  })

  it.each([
    [1, 2, 3, 8, 7, 4, 5, 6, 9, 10],
    [11, 1, 2, 3, 8, 7, 4, 5, 6, 9],
    [10, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  ].map((order) => [order]))('leaves the scroll position alone on a partial sort %j', async (order) => {
    const w = mount(DataTable, { props: { columns, data: rows(...range(1, 10)) }, attachTo: document.body })
    scroll = 100
    await w.setProps({ data: rows(...order) })
    reportBody()
    expect(scrollBy).not.toHaveBeenCalled()
    w.unmount()
  })

  it('does not follow a row that moved on its own (a sort) or left (another page)', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(...range(1, 10)) }, attachTo: document.body })
    scroll = 100
    await w.setProps({ data: rows(...range(1, 10).reverse()) })
    await nextTick()
    reportBody()
    expect(scrollBy).not.toHaveBeenCalled()
    await w.setProps({ data: rows(...range(21, 30)) })
    await nextTick()
    reportBody()
    expect(scrollBy).not.toHaveBeenCalled()
    w.unmount()
  })
})
