/**
 * Round 10 (T7, smoothness): the table region's decision is not re-measured for what the windowed rows do to the
 * table's height. Its observer used to measure on every resize of the table; in the bounded region that is every batch
 * of rows the virtualizer windows in, and the measure read offsetHeight right after the virtualizer had re-rendered
 * rows, a forced layout of the whole table each time (accounts page, 980px touch, CPU 4×: ~140ms of a 4s scroll).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, inject, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import TablePageLayout from '../TablePageLayout.vue'
import { TABLE_REGION_KEY } from '../tableRegion'

type Callback = (entries: Array<{ target: Element }>) => void
const observers: Array<{ callback: Callback; targets: Set<Element> }> = []
class FakeResizeObserver {
  private record: { callback: Callback; targets: Set<Element> }
  constructor(callback: Callback) {
    this.record = { callback, targets: new Set() }
    observers.push(this.record)
  }
  observe(target: Element) { this.record.targets.add(target) }
  unobserve(target: Element) { this.record.targets.delete(target) }
  disconnect() { this.record.targets.clear() }
}

const original = globalThis.ResizeObserver
beforeEach(() => {
  observers.length = 0
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
})
afterEach(() => {
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = original
})

function mountWithTable(withRow: boolean) {
  const Table = defineComponent({
    setup() {
      inject(TABLE_REGION_KEY)
      return () => h('div', { class: 'table-wrapper' }, [h('table', [h('thead'), h('tbody', withRow ? [h('tr', { 'data-row-id': '1' })] : [])])])
    }
  })
  const wrapper = mount(TablePageLayout, { props: { tableLayout: true }, slots: { table: () => h(Table) }, attachTo: document.body })
  const el = wrapper.element as HTMLElement
  const box = el.querySelector('.table-wrapper') as HTMLElement
  let reads = 0
  const spy = (node: Element | null, value: number) => node && Object.defineProperty(node, 'offsetHeight', { configurable: true, get: () => (reads++, value) })
  spy(el, 600)
  spy(box, 400)
  spy(box.querySelector('thead'), 45)
  spy(box.querySelector('tbody tr'), 68)
  return { wrapper, table: box.querySelector('table')!, thead: box.querySelector('thead')!, reads: () => reads }
}

/** The region's own observer: the one that watches the table. */
const regionObserver = (table: Element) => observers.find((o) => o.targets.has(table))!

describe('table region: measures what the decision reads, not the windowed rows (round 10, T7)', () => {
  it('watches the header on its own', async () => {
    const { wrapper, table, thead } = mountWithTable(true)
    await nextTick()
    const observer = regionObserver(table)
    expect(observer).toBeTruthy()
    expect(observer.targets.has(thead)).toBe(true)
    wrapper.unmount()
  })

  it('does not measure when only the table resized once a row has been measured', async () => {
    const { wrapper, table, reads } = mountWithTable(true)
    await nextTick()
    const observer = regionObserver(table)
    observer.callback([{ target: table }]) // the first report measures and sees the row
    const before = reads()
    observer.callback([{ target: table }])
    observer.callback([{ target: table }])
    expect(reads()).toBe(before)
    wrapper.unmount()
  })

  it('measures again when the header or the room around the table changes', async () => {
    const { wrapper, table, thead, reads } = mountWithTable(true)
    await nextTick()
    const observer = regionObserver(table)
    observer.callback([{ target: table }])
    let before = reads()
    observer.callback([{ target: thead }])
    expect(reads()).toBeGreaterThan(before)
    before = reads()
    observer.callback([{ target: table }, { target: wrapper.element as Element }])
    expect(reads()).toBeGreaterThan(before)
    wrapper.unmount()
  })

  it('keeps measuring the table until a real row is in', async () => {
    const { wrapper, table, reads } = mountWithTable(false)
    await nextTick()
    const observer = regionObserver(table)
    observer.callback([{ target: table }])
    const before = reads()
    observer.callback([{ target: table }])
    expect(reads()).toBeGreaterThan(before)
    wrapper.unmount()
  })
})
