import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

/**
 * Round 11, F1. On every resize of the table (a new page of rows, a refresh that changes a row's height) the table
 * opened its "actions" column for a measure and closed it again: two renders of every row, whose result nothing read
 * (57–79ms per page change on the admin usage page, 980px touch, CPU 4×). A resize, new rows or a new page re-render
 * only the rows whose data changed.
 */
describe('DataTable · a resize re-renders no row', () => {
  const columns = [
    { key: 'name', label: 'Name' },
    { key: 'actions', label: 'Actions' }
  ]
  const data = [1, 2, 3].map((id) => ({ id, name: `row-${id}` }))

  const mountCounting = () => {
    let renders = 0
    const wrapper = mount(DataTable, {
      props: { columns, data, rowKey: 'id' },
      slots: {
        'cell-actions': () => {
          renders++
          return h('div', [h('button', 'A'), h('button', 'B'), h('button', 'C')])
        }
      },
      attachTo: document.body
    })
    return { wrapper, renders: () => renders }
  }

  it('does not render the rows again when the table or its box resizes', async () => {
    const callbacks: ResizeObserverCallback[] = []
    const Original = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) { callbacks.push(cb) }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
    try {
      const { wrapper, renders } = mountCounting()
      await nextTick()
      await nextTick()
      const settled = renders()
      const box = wrapper.get('.table-wrapper').element
      const table = wrapper.get('table').element
      for (const target of [box, table]) {
        for (const cb of callbacks) cb([{ target } as unknown as ResizeObserverEntry], {} as ResizeObserver)
        await nextTick()
        await nextTick()
        await nextTick()
      }
      expect(renders()).toBe(settled)
      wrapper.unmount()
    } finally {
      globalThis.ResizeObserver = Original
    }
  })

  it('renders only the new rows when rows are added', async () => {
    const { wrapper, renders } = mountCounting()
    await nextTick()
    await nextTick()
    const settled = renders()
    await wrapper.setProps({ data: [...data, { id: 4, name: 'row-4' }] })
    await nextTick()
    await nextTick()
    expect(renders() - settled).toBe(1)
    wrapper.unmount()
  })

  // The live pages dimmed every row while a new page, sort or filter loaded (a class read in each row's render): the
  // loading flag re-rendered all rows and restyled each one's cells. The whole body dims instead, one inline opacity.
  it('dims the body while a reload is on its way, rendering no row again', async () => {
    const { wrapper, renders } = mountCounting()
    await nextTick()
    await nextTick()
    const settled = renders()
    const body = wrapper.get('tbody').element as HTMLElement
    expect(body.style.opacity).toBe('')
    await wrapper.setProps({ dimmed: true })
    expect(body.style.opacity).toBe('0.6')
    await wrapper.setProps({ dimmed: false })
    expect(body.style.opacity).toBe('')
    expect(renders()).toBe(settled)
    wrapper.unmount()
  })
})
