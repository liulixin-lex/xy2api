import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

/**
 * Round 10, T9 (row cost). A class change on an element makes Chromium restyle the element's whole subtree whenever
 * the site has a rule like `[class*="grid-cols-"] > *` (the form dialogs' styles are loaded on every list page): a
 * state class on the wrapper restyled every row of the table each time the rows started or stopped passing under the
 * header (two to four 70–150ms tasks per swipe on a mid-range phone). The state lives on the header instead.
 */
describe('DataTable · state classes stay off the rows’ ancestors', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const columns = [{ key: 'name', label: 'Name' }]
  const data = [1, 2, 3].map((id) => ({ id, name: `row-${id}` }))

  it('marks the header, not the wrapper, while rows pass under it', async () => {
    const wrapper = mount(DataTable, { props: { columns, data, rowKey: 'id' }, attachTo: document.body })
    const scroller = wrapper.get('.table-wrapper').element as HTMLElement
    const before = scroller.className
    let top = 0
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => { top = value } })

    top = 120
    await wrapper.get('.table-wrapper').trigger('scroll')
    await nextTick()
    expect(wrapper.get('thead').classes()).toContain('is-scrolled-y')
    expect(scroller.className).toBe(before)

    top = 0
    await wrapper.get('.table-wrapper').trigger('scroll')
    await nextTick()
    expect(wrapper.get('thead').classes()).not.toContain('is-scrolled-y')
    expect(scroller.className).toBe(before)
    wrapper.unmount()
  })

  it('puts a page’s header classes on the <thead>', async () => {
    const wrapper = mount(DataTable, { props: { columns, data, rowKey: 'id', headClass: { 'is-head-stuck': true } } })
    expect(wrapper.get('thead').classes()).toContain('is-head-stuck')
    await wrapper.setProps({ headClass: undefined })
    expect(wrapper.get('thead').classes()).not.toContain('is-head-stuck')
    expect(wrapper.get('.table-wrapper').classes()).not.toContain('is-head-stuck')
    wrapper.unmount()
  })

  it('draws the solid header from the header’s own class', async () => {
    const source = (await import('../DataTable.vue?raw')).default as string
    expect(source).toMatch(/\.table-wrapper \.table-header\.is-scrolled-y \.sticky-header-cell \{/)
    expect(source).not.toMatch(/\.table-wrapper\.is-scrolled-y/)
  })
})

describe('DataTable · the header height restyles the scroll box alone', () => {
  // Measured (980px touch, 4× CPU): --table-head-h flips between 44px and 44.5px whenever the first row under the
  // header turns from a data row into the virtual scroll's spacer (half the collapsed border); inherited, each flip
  // restyled the ≈2,500 elements of the table, a 70–80ms task at the start and the end of a swipe.
  it('registers --table-head-h as not inherited, with no initial value (the stylesheet keeps its 40px fallback)', async () => {
    const source = (await import('../DataTable.vue?raw')).default as string
    expect(source).toMatch(/@property --table-head-h \{\s*syntax: '\*';\s*inherits: false;\s*\}/)
    expect(source).toMatch(/scroll-padding-top: var\(--table-head-h, var\(--header-height, 40px\)\);/)
    // Nothing below the box reads it (it would get nothing now).
    expect(source.match(/var\(--table-head-h/g)).toHaveLength(1)
  })
})

describe('DataTable · a scroll re-renders the window of rows, not the table', () => {
  // Measured (980px touch, 4× CPU, production build): the header and the page's header slots were rendered again for
  // every batch of rows the scroll brought in, 70% of the table's own render time. The window of rows now renders on
  // its own; the header is left alone.
  it('brings new rows in without rendering the header again', async () => {
    const { ref: vueRef, h } = await import('vue')
    const { TABLE_REGION_KEY } = await import('@/components/layout/tableRegion')
    const rows = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, name: `Row ${i + 1}` }))
    let headerRenders = 0
    const wrapper = mount(DataTable, {
      props: { columns: [{ key: 'name', label: 'Name' }], data: rows, rowKey: 'id', virtualizeThreshold: 50, estimateRowHeight: 50 },
      slots: { 'header-name': () => { headerRenders++; return h('span', 'Name') } },
      global: { provide: { [TABLE_REGION_KEY as symbol]: vueRef(true) } },
      attachTo: document.body
    })
    await flushRenders()
    const firstIndex = () => Number(wrapper.find('tbody tr[data-index]').attributes('data-index'))
    expect((wrapper.vm as any).shouldVirtualize).toBe(true)
    expect(firstIndex()).toBe(0)
    const before = headerRenders
    expect(before).toBeGreaterThan(0)

    const box = wrapper.get('.table-wrapper').element as HTMLElement
    let top = 0
    Object.defineProperty(box, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => { top = value } })
    top = 3000
    box.dispatchEvent(new Event('scroll'))
    await flushRenders()
    expect(firstIndex()).toBeGreaterThan(20)
    // The scrolled state's class on the header is one render of the table (rows passed under it); no more after that.
    const afterFirst = headerRenders
    expect(afterFirst - before).toBeLessThanOrEqual(1)
    top = 5000
    box.dispatchEvent(new Event('scroll'))
    await flushRenders()
    expect(firstIndex()).toBeGreaterThan(60)
    expect(headerRenders).toBe(afterFirst)
    wrapper.unmount()
  })
})

async function flushRenders() {
  for (let i = 0; i < 4; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}
