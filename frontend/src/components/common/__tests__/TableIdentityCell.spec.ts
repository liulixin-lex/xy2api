import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import TableIdentityCell from '../TableIdentityCell.vue'

// Nothing is cut with "…": the name wraps, the secondary line folds away whole into the cell's tip. A line wider than
// its box by less than a pixel still folds: rounded widths alone miss it.

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
  delete (Range.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect
  document.getElementById('sq-tip')?.remove()
})
/** jsdom has no Range.getBoundingClientRect: each line's text width, by the element the range selects. */
const textWidths = (widths: Map<Node, number>) =>
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value(this: Range) { return { width: widths.get(this.startContainer) ?? 0 } }
  })

const box = (el: Element, rounded: number, exact: number) => {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: rounded })
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: rounded })
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ width: exact } as DOMRect)
}

describe('TableIdentityCell', () => {
  it('folds a secondary line wider than the cell by under a pixel, and a tap shows both lines', async () => {
    const wrapper = mount(TableIdentityCell, { props: { primary: 'someone@example.test', secondary: 'Someone Else' }, attachTo: document.body })
    const secondary = wrapper.get('.table-identity__secondary').element
    box(secondary, 30, 30)
    textWidths(new Map([[secondary, 30.4]]))
    await wrapper.get('[data-test="table-identity"]').trigger('click')
    expect(document.getElementById('sq-tip')?.textContent).toBe('someone@example.test\nSomeone Else')
    expect(wrapper.get('.table-identity__secondary').classes()).toContain('is-folded')
    expect(wrapper.get('[data-test="table-identity"]').classes()).toContain('table-identity--tap')
  })

  it('never cuts the name: it wraps, so a long name alone offers no tip', async () => {
    const wrapper = mount(TableIdentityCell, { props: { primary: 'tdf-a-rather-long-account-name@example.test' }, attachTo: document.body })
    const primary = wrapper.get('.table-identity__primary').element
    box(primary, 116, 116.391)
    textWidths(new Map([[primary, 300]]))
    await wrapper.get('[data-test="table-identity"]').trigger('click')
    expect(document.getElementById('sq-tip')?.textContent ?? '').toBe('')
    expect(wrapper.get('[data-test="table-identity"]').classes()).not.toContain('table-identity--tap')
  })

  it('keeps both lines and offers no tip when the secondary line fits', async () => {
    const wrapper = mount(TableIdentityCell, { props: { primary: 'a@b.c', secondary: 'A' }, attachTo: document.body })
    const secondary = wrapper.get('.table-identity__secondary').element
    box(secondary, 20, 20)
    textWidths(new Map([[secondary, 15]]))
    await wrapper.get('[data-test="table-identity"]').trigger('click')
    expect(document.getElementById('sq-tip')?.textContent ?? '').toBe('')
    expect(wrapper.get('.table-identity__secondary').classes()).not.toContain('is-folded')
  })

  it("shows the page's own text in the tip whatever fits", async () => {
    const wrapper = mount(TableIdentityCell, { props: { primary: 'a', secondary: 'b', full: 'a\nb\nc' }, attachTo: document.body })
    await wrapper.get('[data-test="table-identity"]').trigger('click')
    expect(document.getElementById('sq-tip')?.textContent).toBe('a\nb\nc')
  })
})

describe('TableIdentityCell name segments', () => {
  it('offers a break before the "@" of an address, the text unchanged', () => {
    const wrapper = mount(TableIdentityCell, { props: { primary: 'someone@example.test' } })
    const primary = wrapper.get('.table-identity__primary')
    expect(primary.text()).toBe('someone@example.test')
    expect(primary.findAll('wbr')).toHaveLength(1)
  })
})
