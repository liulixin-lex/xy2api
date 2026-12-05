import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive, ref } from 'vue'

import DataTable from '../DataTable.vue'
import { TABLE_REGION_KEY } from '@/components/layout/tableRegion'
import dataTableSource from '../DataTable.vue?raw'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

const stubViewport = (desktop: boolean) => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: desktop,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  })
}

interface Row {
  id: number
  name: string
  dim?: boolean
}
const columns = [{ key: 'name', label: 'Name', sortable: true }]
const rows = (...ids: number[]): Row[] => ids.map((id) => ({ id, name: `row-${id}` }))

/** The element's scrollTop as a plain value (jsdom does no layout). */
const trackScrollTop = (el: Element, start: number) => {
  let top = start
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => { top = value } })
  return () => top
}
const placeAt = (el: Element, top: number) => {
  el.getBoundingClientRect = () => ({ x: 0, y: top, top, left: 0, right: 0, bottom: top, width: 0, height: 0, toJSON: () => ({}) })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('DataTable row classes', () => {
  it('applies rowClass to desktop rows, re-rendering only the row whose classes change', async () => {
    stubViewport(true)
    const data = reactive(rows(1, 2))
    const calls: number[] = []
    const rowClass = (row: Row) => {
      calls.push(row.id)
      return { 'opacity-50': row.dim }
    }
    const wrapper = mount(DataTable, { props: { columns, data, rowKey: 'id', rowClass } })
    await nextTick()
    expect(wrapper.get('tr[data-row-id="2"]').classes()).not.toContain('opacity-50')

    calls.length = 0
    data[1].dim = true
    await nextTick()
    expect(wrapper.get('tr[data-row-id="2"]').classes()).toContain('opacity-50')
    expect(wrapper.get('tr[data-row-id="1"]').classes()).not.toContain('opacity-50')
    expect(calls).toEqual([2])
  })
})

/** A new batch goes back to the top in the next frame (measured with that frame's layout) */
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

describe('DataTable scroll to top', () => {
  it('scrolls the desktop table up on its own sort and on a batch with no row in common, not on reloads of the same rows', async () => {
    stubViewport(true)
    const wrapper = mount(DataTable, { props: { columns, data: rows(1, 2, 3), rowKey: 'id', serverSideSort: true } })
    await nextTick()
    const top = trackScrollTop(wrapper.get('.table-wrapper').element, 300)

    await wrapper.setProps({ data: rows(2, 3, 4) }) // a reload after a row action
    await wrapper.setProps({ data: rows(2, 3, 4) }) // a passive update: new objects, same rows
    await frame()
    expect(top()).toBe(300)

    await wrapper.setProps({ data: rows(7, 8, 9) }) // another page
    expect(top()).toBe(300) // not while the rows are being applied
    await frame()
    expect(top()).toBe(0)

    trackScrollTop(wrapper.get('.table-wrapper').element, 300)
    await wrapper.get('th').trigger('click')
    expect(wrapper.emitted('sort')).toEqual([['name', 'asc']])
    expect(wrapper.get('.table-wrapper').element.scrollTop).toBe(0)
  })

  it('also resets the virtualizer when the table is virtualized', async () => {
    stubViewport(true)
    // Rows are windowed only in a bounded table region (TablePageLayout's).
    const wrapper = mount(DataTable, {
      props: { columns, data: rows(1, 2, 3), rowKey: 'id', virtualizeThreshold: 1 },
      global: { provide: { [TABLE_REGION_KEY as symbol]: ref(true) } }
    })
    await nextTick()
    const vm = wrapper.vm as unknown as { shouldVirtualize: boolean; virtualizer: { scrollToOffset: (offset: number) => void }; scrollToTop: () => void }
    expect(vm.shouldVirtualize).toBe(true)
    const scrollToOffset = vi.spyOn(vm.virtualizer, 'scrollToOffset')
    vm.scrollToTop()
    expect(scrollToOffset).toHaveBeenCalledWith(0)
  })

  it('brings the mobile list back into view when its top scrolled above the window, and leaves it alone otherwise', async () => {
    stubViewport(false)
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined)
    const wrapper = mount(DataTable, { props: { columns, data: rows(1, 2), rowKey: 'id' }, attachTo: document.body })
    placeAt(wrapper.element, -400)

    await wrapper.setProps({ data: rows(1, 3) })
    await frame()
    expect(scrollBy).not.toHaveBeenCalled()
    await wrapper.setProps({ data: rows(5, 6) })
    await frame()
    expect(scrollBy).toHaveBeenCalledWith(0, -400)

    scrollBy.mockClear()
    placeAt(wrapper.element, 120) // in view
    ;(wrapper.vm as unknown as { scrollToTop: () => void }).scrollToTop()
    expect(scrollBy).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('DataTable scroll to top, more cases', () => {

  it('does not scroll on its own for rows without a stable key', async () => {
    stubViewport(true)
    const unkeyed = (...names: string[]) => names.map((name) => ({ name }))
    const wrapper = mount(DataTable, { props: { columns, data: unkeyed('a', 'b') } })
    await nextTick()
    const top = trackScrollTop(wrapper.get('.table-wrapper').element, 300)
    await wrapper.setProps({ data: unkeyed('c', 'd') }) // new objects, nothing to compare them by
    expect(top()).toBe(300)
  })
})

describe('DataTable at top', () => {
  it('is at the top only while the list\'s top is not under the sticky page header and the table is not scrolled (8.5a)', async () => {
    stubViewport(true)
    const wrapper = mount(DataTable, { props: { columns, data: rows(1, 2), rowKey: 'id' }, attachTo: document.body })
    await nextTick()
    const list = wrapper.get('.table-wrapper').element as HTMLElement
    list.style.scrollMarginTop = '64px' // --table-sticky-top: the page header
    trackScrollTop(list, 0)
    const table = wrapper.vm as unknown as { isAtTop: () => boolean }

    placeAt(list, 64)
    expect(table.isAtTop()).toBe(true)
    placeAt(list, 40) // the list's top went under the page header
    expect(table.isAtTop()).toBe(false)
    placeAt(list, 200)
    list.scrollTop = 30
    expect(table.isAtTop()).toBe(false)
    wrapper.unmount()
  })
})

describe('DataTable sideways scroll state', () => {
  const observeResizes = () => {
    const observers: Array<{ callback: ResizeObserverCallback; targets: Element[] }> = []
    vi.stubGlobal('ResizeObserver', class {
      targets: Element[] = []
      constructor(public callback: ResizeObserverCallback) { observers.push(this) }
      observe(target: Element) { this.targets.push(target) }
      unobserve() {}
      disconnect() {}
    })
    return (target: Element) => {
      const observer = observers.find((item) => item.targets.includes(target))!
      observer.callback([{ target } as unknown as ResizeObserverEntry], observer as unknown as ResizeObserver)
    }
  }
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // The sticky header covers the top of the scroll box: its measured height (both rows of a grouped header) is the
  // box's scroll-padding-top, so a focus scroll or scrollIntoView stops a row below it, whatever the page's header.
  it('keeps the sticky header\'s measured height as the scroll box\'s top padding, following the header\'s resizes', async () => {
    stubViewport(true)
    const resized = observeResizes()
    const wrapper = mount(DataTable, { props: { columns: [...columns, { key: 'note', label: 'Note' }], data: rows(1), rowKey: 'id' } })
    await nextTick()
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const head = box.querySelector<HTMLElement>(':scope > table > thead')!
    let height = 54
    vi.spyOn(head, 'getBoundingClientRect').mockImplementation(() => ({ height }) as DOMRect)
    resized(head)
    expect(box.style.getPropertyValue('--table-head-h')).toBe('54px')
    // Grouped columns add a second header row; the observer sees the header grow.
    await wrapper.setProps({ columns: [{ ...columns[0], group: 'g' }, { key: 'note', label: 'Note', group: 'g' }] })
    expect(head.querySelectorAll('tr')).toHaveLength(2)
    height = 105.5
    resized(head)
    expect(box.style.getPropertyValue('--table-head-h')).toBe('105.5px')
    expect(dataTableSource).toMatch(/\.table-wrapper \{[^}]*scroll-padding-top: var\(--table-head-h, var\(--header-height, 40px\)\);/)
    wrapper.unmount()
  })

  it('drops is-scrollable when the table narrows after the wrapper resized (7e-7)', async () => {
    stubViewport(true)
    const resized = observeResizes()
    const wrapper = mount(DataTable, { props: { columns, data: rows(1), rowKey: 'id' } })
    await nextTick()
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const table = box.querySelector(':scope > table')!
    let tableWidth = 1500
    Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => 1300 })
    Object.defineProperty(box, 'scrollWidth', { configurable: true, get: () => Math.max(1300, tableWidth) })
    vi.spyOn(table, 'getBoundingClientRect').mockImplementation(() => ({ width: tableWidth }) as DOMRect)
    // The wrapper narrowed first: the table still has its old width, so it scrolls.
    resized(box)
    await nextTick()
    expect(box.classList.contains('is-scrollable')).toBe(true)
    // Then the page narrows its columns: only the table changes size, and it is watched too.
    tableWidth = 1290
    resized(table)
    await nextTick()
    expect(box.classList.contains('is-scrollable')).toBe(false)
    wrapper.unmount()
  })

  // Round 20: the edge shades the class switches on stick out past a table that fits (a page-scrolling list does not
  // clip them) and the box's scrollWidth counts them; the table's own width decides, so the class does not keep itself on.
  it('reads the table, not the box: its own edge shades past a table that fits do not keep is-scrollable (round 20)', async () => {
    stubViewport(true)
    const resized = observeResizes()
    const wrapper = mount(DataTable, { props: { columns, data: rows(1), rowKey: 'id' } })
    await nextTick()
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const table = box.querySelector(':scope > table')!
    let tableWidth = 1400
    Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => 1300 })
    // The shades (14px) stick out once the class is on.
    Object.defineProperty(box, 'scrollWidth', { configurable: true, get: () => Math.max(tableWidth, 1300) + (box.classList.contains('is-scrollable') ? 14 : 0) })
    vi.spyOn(table, 'getBoundingClientRect').mockImplementation(() => ({ width: tableWidth }) as DOMRect)
    resized(table)
    await nextTick()
    expect(box.classList.contains('is-scrollable')).toBe(true)
    tableWidth = 1300
    resized(table)
    await nextTick()
    expect(box.classList.contains('is-scrollable')).toBe(false)
    wrapper.unmount()
  })

  // Round 20 review #6: a box drawn scaled (a dialog's entrance at 0.98) reads its layout as before round 20, scrollWidth
  // against clientWidth: drawn, the table looks narrower than the box it overflows, and the transform ending reports no
  // resize to correct it (the region's keyboard stop and edge shades would stay off).
  it('reads a box drawn scaled from its layout, not from its drawn table (round 20)', async () => {
    stubViewport(true)
    const resized = observeResizes()
    const wrapper = mount(DataTable, { props: { columns, data: rows(1), rowKey: 'id', scrollLabel: 'Keys' } })
    await nextTick()
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const table = box.querySelector(':scope > table')!
    // An 805px table laid out in an 800px box, drawn at 0.98: the box reads 784px, the table 789px.
    Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(box, 'offsetWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(box, 'scrollWidth', { configurable: true, get: () => 805 })
    vi.spyOn(box, 'getBoundingClientRect').mockImplementation(() => ({ width: 784 }) as DOMRect)
    vi.spyOn(table, 'getBoundingClientRect').mockImplementation(() => ({ width: 789 }) as DOMRect)
    resized(table)
    await nextTick()
    expect(box.classList.contains('is-scrollable')).toBe(true)
    expect(box.getAttribute('tabindex')).toBe('0')
    wrapper.unmount()
  })

  // 7g-4 measured the actions column on every resize of the wrapper (opening it and closing it again, two renders of
  // every row); nothing read the result, and round 11 F1 dropped it: neither resize looks the column up.
  it('does not measure the actions column on a resize of the table or the wrapper (7g-4, F1)', async () => {
    stubViewport(true)
    const resized = observeResizes()
    const wrapper = mount(DataTable, {
      props: { columns: [...columns, { key: 'actions', label: '' }], data: rows(1), rowKey: 'id' },
      slots: { 'cell-actions': '<div><button>a</button><button>b</button><button>c</button></div>' }
    })
    await nextTick()
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const measured = vi.spyOn(box, 'querySelector')
    const actionsLookups = () => measured.mock.calls.filter(([selector]) => selector === 'tbody tr:first-child td:last-child').length

    resized(box.querySelector(':scope > table')!)
    await nextTick()
    expect(actionsLookups()).toBe(0)
    resized(box)
    await nextTick()
    expect(actionsLookups()).toBe(0)
    wrapper.unmount()
  })
})
