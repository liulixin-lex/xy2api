import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import TableIdentityCell from '../TableIdentityCell.vue'

// Nothing is cut with "…" and nothing folds away (batch 3F): the name and the secondary line are both whole and wrap
// where the frozen column is narrower. Only the page's own text (`full`, more than the two lines) goes to a tip.

enableAutoUnmount(afterEach)
afterEach(() => document.getElementById('sq-tip')?.remove())

describe('TableIdentityCell', () => {
  it('shows both lines whole, offers no tip and is no tab stop', async () => {
    const wrapper = mount(TableIdentityCell, { props: { primary: 'someone@example.test', secondary: 'A much longer user name · #42' }, attachTo: document.body })
    expect(wrapper.get('.table-identity__primary').text()).toBe('someone@example.test')
    expect(wrapper.get('.table-identity__secondary').text()).toBe('A much longer user name · #42')
    expect(wrapper.find('.is-folded').exists()).toBe(false)
    const cell = wrapper.get('[data-test="table-identity"]')
    expect(cell.attributes('tabindex')).toBeUndefined()
    expect(cell.classes()).not.toContain('table-identity--tap')
    await cell.trigger('click')
    expect(document.getElementById('sq-tip')?.textContent ?? '').toBe('')
  })

  it("puts the page's own text in the tip, reachable by keyboard and described for screen readers", async () => {
    const wrapper = mount(TableIdentityCell, { props: { primary: 'a', secondary: 'b', full: 'a\nb\nc' }, attachTo: document.body })
    const cell = wrapper.get('[data-test="table-identity"]')
    expect(cell.attributes('tabindex')).toBe('0')
    expect(document.getElementById(cell.attributes('aria-describedby')!)?.textContent).toBe('a\nb\nc')
    await cell.trigger('keydown', { key: 'Enter' })
    expect(document.getElementById('sq-tip')?.textContent).toBe('a\nb\nc')
  })

  it('renders slot-filled lines', () => {
    const wrapper = mount(TableIdentityCell, { props: { primary: 'Claude Fast' }, slots: { secondary: '<span class="pill">CF</span>' } })
    expect(wrapper.get('.table-identity__secondary .pill').text()).toBe('CF')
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
