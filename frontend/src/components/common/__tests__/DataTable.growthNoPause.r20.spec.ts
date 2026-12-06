/**
 * Round 20 phase 2 (track A): Gd relies on each component's own effect scope (`instance.scope`, Vue 3.5, not in its
 * public types). A Vue without it (renamed, reshaped) must not break a table: the table draws as it did before Gd, its
 * window only, rows coming and going with the scroll, nothing paused. Here DataTableRow's check answers no.
 */
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import DataTable from '../DataTable.vue'
import { TABLE_REGION_KEY } from '@/components/layout/tableRegion'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
const paused = vi.hoisted(() => ({ calls: 0 }))
vi.mock('../DataTableRow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../DataTableRow')>()
  return {
    ...actual,
    rowsPausable: () => false,
    setRowPaused: (...args: Parameters<typeof actual.setRowPaused>) => {
      paused.calls++
      return actual.setRowPaused(...args)
    }
  }
})

async function flushRenders() {
  for (let i = 0; i < 4; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('DataTable with a Vue whose rows cannot be paused', () => {
  it('keeps its window only: no growth, no paused row, and a scroll still brings its rows in', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, name: `Row ${i + 1}` }))
    const wrapper = mount(DataTable, {
      props: { columns: [{ key: 'name', label: 'Name' }], data: rows, rowKey: 'id', virtualizeThreshold: 50, estimateRowHeight: 50, growRows: 150 },
      global: { provide: { [TABLE_REGION_KEY as symbol]: ref(true) } },
      attachTo: document.body
    })
    await flushRenders()
    const drawn = () => wrapper.findAll('tbody tr[data-row-id]').length
    const window = drawn()
    expect(window).toBeGreaterThan(0)
    expect(window).toBeLessThan(40)
    // Idle time passes: nothing grows.
    await new Promise((resolve) => setTimeout(resolve, 400))
    await flushRenders()
    expect(drawn()).toBe(window)
    expect(paused.calls).toBe(0)
    // The window follows a scroll, as before Gd.
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    let top = 0
    Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => { top = value } })
    top = 3000
    box.dispatchEvent(new Event('scroll'))
    await flushRenders()
    expect(Number(wrapper.find('tbody tr[data-index]').attributes('data-index'))).toBeGreaterThan(20)
    expect(drawn()).toBeLessThan(40)
    wrapper.unmount()
  })
})
