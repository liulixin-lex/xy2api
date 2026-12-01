import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

import ListToolRow from '../ListToolRow.vue'

const mountRow = (props: Record<string, unknown> = {}, slots: Record<string, string> = {}) =>
  mount(ListToolRow, {
    attachTo: document.body,
    props: { search: '', placeholder: 'Search', range: { from: 1, to: 20, total: 1234 }, ...props },
    slots
  })

describe('ListToolRow', () => {
  it('reports typing, clears the search on Esc, and names the field by its label', async () => {
    const wrapper = mountRow({ search: 'abc', label: 'Search users by mail' })
    expect(wrapper.get('.sr-only').text()).toBe('Search users by mail')
    const input = wrapper.get('input[type="search"]')
    await input.setValue('abcd')
    expect(wrapper.emitted('update:search')!.at(-1)).toEqual(['abcd'])
    await input.trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('update:search')!.at(-1)).toEqual([''])
    wrapper.unmount()
  })

  it('takes a search field of its own in the search slot (the subscriptions page searches by user)', () => {
    const wrapper = mountRow({}, { search: '<input data-test="own-search" />', default: '<span data-test="quick" />' })
    expect(wrapper.find('[data-test="list-search"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="own-search"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="quick"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('focuses the search on "/" outside a field', async () => {
    const wrapper = mountRow()
    const input = wrapper.get('input[type="search"]').element as HTMLInputElement
    Object.defineProperty(input, 'offsetParent', { configurable: true, get: () => document.body })
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    expect(document.activeElement).toBe(input)
    wrapper.unmount()
  })

  it('writes the page range with separators; over an empty list it is unseen, keeping its room (round 11 D2)', async () => {
    const wrapper = mountRow()
    const range = () => wrapper.get('[data-test="list-range"]')
    expect(range().text()).toBe('admin.listDesk.range:{"from":"1","to":"20","total":"1,234"}')
    expect(range().classes()).not.toContain('is-empty')
    expect(range().attributes('aria-hidden')).toBeUndefined()
    await wrapper.setProps({ range: { from: 0, to: 0, total: 0 } })
    expect(range().text()).toBe('0 / 0')
    expect(range().classes()).toContain('is-empty')
    expect(range().attributes('aria-hidden')).toBe('true')
    // 4E: a list counting by cursor has no total: the range alone.
    await wrapper.setProps({ range: { from: 1001, to: 1020, total: null } })
    expect(wrapper.get('[data-test="list-range"]').text()).toBe('1,001–1,020')
    wrapper.unmount()
  })

  it('offers "Filters" only with a popover slot, counts the set ones and clears them', async () => {
    expect(mountRow().find('[data-test="more-filters"]').exists()).toBe(false)
    const wrapper = mountRow({ moreCount: 2 }, { more: '<div class="ld-filter__row" data-test="slot-row">row</div>' })
    expect(wrapper.get('[data-test="more-filters-count"]').text()).toBe('2')
    await wrapper.get('[data-test="more-filters"]').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-test="slot-row"]')).not.toBeNull()
    ;(document.body.querySelector('[data-test="clear-filters"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('clear')).toHaveLength(1)
    wrapper.unmount()
  })
})
