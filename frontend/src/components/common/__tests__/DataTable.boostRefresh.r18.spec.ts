/**
 * Round 18 fix pass (R-logic #4, #10): a wrapped column gets its one-line room (--dt-boost-<i>) also when it is the only
 * data column, and a refresh that changes only the values (no size the observers see) fits the table again.
 */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function stubLayout() {
  const callbacks: ResizeObserverCallback[] = []
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: ResizeObserverCallback) {
      callbacks.push(cb)
    }
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width: 768px'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const flushFrames = () => frames.splice(0).forEach((cb) => cb(0))
  const report = (box: HTMLElement) => callbacks.forEach((cb) => cb([{ target: box } as ResizeObserverEntry], {} as ResizeObserver))
  return { flushFrames, report }
}

/** Lays the table out: `oneLine(text)` is the box's width on one line; the cap otherwise. */
function layout(box: HTMLElement, cap: number, oneLine: (text: string) => number) {
  const table = box.querySelector('table')!
  const blank = box.querySelector<HTMLElement>('thead th.dt-filler')!
  Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => 800 })
  table.getBoundingClientRect = () => ({ width: 800 }) as DOMRect
  blank.getBoundingClientRect = () => ({ width: 600 }) as DOMRect
  box.querySelectorAll<HTMLElement>('tbody .dt-wrap').forEach((el) => {
    el.getBoundingClientRect = () => ({ width: box.classList.contains('dt-measure') ? oneLine(el.textContent ?? '') : Math.min(cap, oneLine(el.textContent ?? '')) }) as DOMRect
  })
}

describe('DataTable one-line room (round 18 fix pass)', () => {
  it('boosts a lone wrapped data column (no gap to share), also beside the frozen actions', async () => {
    const { report } = stubLayout()
    for (const columns of [
      [{ key: 'name', label: 'Name', wrap: 95 }],
      [{ key: 'name', label: 'Name', wrap: 95 }, { key: 'actions', label: 'Actions' }]
    ]) {
      const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: [{ id: 1, name: 'north division south division west' }] } })
      await nextTick()
      const box = wrapper.get('.table-wrapper').element as HTMLElement
      layout(box, 95, () => 215)
      report(box)
      expect(box.style.getPropertyValue('--dt-boost-0')).toBe('120px')
      // No gaps: no extra gap either.
      expect(box.style.getPropertyValue('--dt-gap-half')).toBe('')
      wrapper.unmount()
    }
  })

  it('fits again after a refresh changes only the values, once per frame', async () => {
    const { flushFrames, report } = stubLayout()
    const columns = [{ key: 'name', label: 'Name', wrap: 120 }, { key: 'n', label: 'N', align: 'right' as const }]
    const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: [{ id: 1, name: 'a'.repeat(20), n: 1 }] } })
    await nextTick()
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    // The first value needs 300px on one line: more than the room (800 − 200 = 600 is plenty, so make it huge).
    layout(box, 120, (text) => (text.length > 10 ? 900 : 153))
    report(box)
    flushFrames()
    expect(box.style.getPropertyValue('--dt-boost-0')).toBe('')
    // Same row, a shorter value: nothing the observers see changes, the scheduled fit measures it again.
    await wrapper.setProps({ data: [{ id: 1, name: 'short', n: 1 }] })
    await nextTick()
    layout(box, 120, (text) => (text.length > 10 ? 900 : 153))
    flushFrames()
    expect(box.style.getPropertyValue('--dt-boost-0')).toBe('33px')
    wrapper.unmount()
  })

  it('fits again when a row is edited in place (same array, same row object)', async () => {
    const { flushFrames, report } = stubLayout()
    const columns = [{ key: 'name', label: 'Name', wrap: 120 }, { key: 'n', label: 'N', align: 'right' as const }]
    const rows = reactive([{ id: 1, name: 'a'.repeat(20), n: 1 }])
    const wrapper = mount(DataTable, { attachTo: document.body, props: { rowKey: 'id', columns, data: rows } })
    await nextTick()
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const oneLine = (text: string) => (text.length > 10 ? 900 : 153)
    layout(box, 120, oneLine)
    report(box)
    flushFrames()
    expect(box.style.getPropertyValue('--dt-boost-0')).toBe('')
    // A rename saved into the same row (no new array, no size the observers see): the scheduled fit measures it again.
    rows[0].name = 'short'
    await nextTick()
    layout(box, 120, oneLine)
    flushFrames()
    expect(box.style.getPropertyValue('--dt-boost-0')).toBe('33px')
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
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const cell = box.querySelector<HTMLElement>('tbody td.sticky-col-left > .dt-wrap')!
    cell.style.lineHeight = '20px'
    let height = 40
    cell.getBoundingClientRect = () => ({ width: 180, height }) as DOMRect
    report(box)
    expect(box.classList.contains('dt-id-scrolls')).toBe(false)
    height = 60
    report(box)
    expect(box.classList.contains('dt-id-scrolls')).toBe(true)
    height = 40
    report(box)
    expect(box.classList.contains('dt-id-scrolls')).toBe(false)
    wrapper.unmount()
  })
})
