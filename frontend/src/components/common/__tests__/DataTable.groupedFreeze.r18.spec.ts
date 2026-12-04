/**
 * Round 18 (inventory, DataTable 待核 #7): the frozen widths and the cells observed for them were read from the header's
 * first row only; a frozen column under a group header has its cell in the second row, so keyboard focus could be
 * scrolled under it. Every header row is read now: each frozen column has one header cell (its own, or one spanning
 * both rows).
 */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('DataTable frozen columns under a group header (round 18)', () => {
  it('measures and observes the frozen cells in every header row', async () => {
    const observed: Element[] = []
    const callbacks: ResizeObserverCallback[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }
      observe = (el: Element) => observed.push(el)
      unobserve = vi.fn()
      disconnect = vi.fn()
    })
    const wrapper = mount(DataTable, {
      attachTo: document.body,
      props: {
        rowKey: 'id',
        data: [{ id: 1, a: 1, b: 2, c: 3 }],
        columns: [
          { key: 'a', label: 'A', group: 'g' },
          { key: 'b', label: 'B', group: 'g' },
          { key: 'c', label: 'C' },
          { key: 'actions', label: 'Actions' }
        ]
      }
    })
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const [top, bottom] = box.querySelectorAll('thead tr')
    const frozenLeft = bottom.querySelector<HTMLElement>('th.sticky-col-left')!
    expect(frozenLeft.textContent).toContain('A')
    expect(top.querySelector('th.sticky-col-left')).toBeNull()
    const frozenRight = top.querySelector<HTMLElement>('th.sticky-col-right')!
    // Every column's header cell is observed, the frozen one in the second row too; the blank is not.
    expect(observed).toContain(frozenLeft)
    expect(observed).toContain(frozenRight)
    expect(observed.some((el) => el.classList.contains('dt-filler'))).toBe(false)
    frozenLeft.getBoundingClientRect = () => ({ width: 150 }) as DOMRect
    frozenRight.getBoundingClientRect = () => ({ width: 60 }) as DOMRect
    callbacks.forEach((cb) => cb([{ target: frozenLeft } as ResizeObserverEntry], {} as ResizeObserver))
    await nextTick()
    expect(box.style.scrollPaddingLeft).toBe('150px')
    expect(box.style.scrollPaddingRight).toBe('60px')
    wrapper.unmount()
  })
})
