import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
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

// Review 1A-7: a folded line must be reachable without a pointer, and slot-filled lines must reach the tip too.
describe('TableIdentityCell keyboard and screen readers', () => {
  const foldSecondary = () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('table-identity__secondary') ? 300 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('table-identity__secondary') ? 120 : 0
    })
  }

  it('a folded cell takes keyboard focus and is described by both lines whole', async () => {
    foldSecondary()
    const wrapper = mount(TableIdentityCell, { props: { primary: 'someone@example.test', secondary: 'A much longer user name' }, attachTo: document.body })
    await nextTick()
    const cell = wrapper.get('[data-test="table-identity"]')
    expect(cell.attributes('tabindex')).toBe('0')
    const desc = document.getElementById(cell.attributes('aria-describedby')!)
    expect(desc?.textContent).toBe('someone@example.test\nA much longer user name')
    expect(desc?.classList.contains('sr-only')).toBe(true)
    await cell.trigger('keydown', { key: 'Enter' })
    expect(document.getElementById('sq-tip')?.textContent).toBe('someone@example.test\nA much longer user name')
  })

  it('a cell with nothing folded is not a tab stop', async () => {
    const wrapper = mount(TableIdentityCell, { props: { primary: 'a@b.c', secondary: 'A' } })
    await nextTick()
    const cell = wrapper.get('[data-test="table-identity"]')
    expect(cell.attributes('tabindex')).toBeUndefined()
    expect(cell.attributes('aria-describedby')).toBeUndefined()
  })

  it('takes the words of a slot-filled line for the tip and the description', async () => {
    foldSecondary()
    const wrapper = mount(TableIdentityCell, {
      props: { primary: 'Claude Fast' },
      slots: { secondary: '<span class="pill">CF</span>' },
      attachTo: document.body
    })
    await nextTick()
    const cell = wrapper.get('[data-test="table-identity"]')
    expect(document.getElementById(cell.attributes('aria-describedby')!)?.textContent).toBe('Claude Fast\nCF')
    await cell.trigger('keydown', { key: ' ' })
    expect(document.getElementById('sq-tip')?.textContent).toBe('Claude Fast\nCF')
  })
})
