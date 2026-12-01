import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import AccountsToolRow from '../AccountsToolRow.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ isSimpleMode: false }) }))
const categoryStore = vi.hoisted(() => ({ categories: [] as Array<{ id: number; name: string }>, reload: vi.fn() }))
vi.mock('@/stores/groupCategories', () => ({ useGroupCategoriesStore: () => categoryStore }))

const groups = [
  { id: 2, name: 'GPT 标准', platform: 'openai' },
  { id: 5, name: 'Claude 高速', platform: 'anthropic' }
]
const mountRow = (filters: Record<string, string> = {}, search = '') => mount(AccountsToolRow, {
  attachTo: document.body,
  props: { filters, search, groups: groups as never, range: { from: 21, to: 40, total: 128 } }
})

describe('AccountsToolRow', () => {
  it('shows the platforms the groups use as segments, "All" first, and the current platform even when no group uses it', async () => {
    const wrapper = mountRow()
    await flushPromises()
    const segments = () => wrapper.findAll('[data-test="platform-seg"] .seg__opt').map((option) => option.attributes('data-value'))
    expect(segments()).toEqual(['', 'anthropic', 'openai'])
    await wrapper.setProps({ filters: { platform: 'grok' } })
    expect(segments()).toEqual(['', 'anthropic', 'openai', 'grok'])
    wrapper.unmount()
  })

  it('emits the filters with the one that changed: a segment, the group, a filter of the popover', async () => {
    const wrapper = mountRow({ platform: '', group: '', status: 'error' })
    await flushPromises()
    await wrapper.get('[data-test="platform-seg"] .seg__opt[data-value="openai"]').trigger('click')
    expect(wrapper.emitted('change')!.at(-1)).toEqual([{ platform: 'openai', group: '', status: 'error' }])

    await wrapper.get('[data-filter="group"] button').trigger('click')
    await flushPromises()
    Array.from(document.body.querySelectorAll<HTMLElement>('.select-option')).find((option) => option.textContent?.trim() === 'Claude 高速')!.click()
    await flushPromises()
    expect(wrapper.emitted('change')!.at(-1)).toEqual([{ platform: '', group: '5', status: 'error' }])

    // The popover holds every filter but the status (the strip's) and the group (on the row).
    await wrapper.get('[data-test="more-filters"]').trigger('click')
    await flushPromises()
    const menu = document.querySelector<HTMLElement>('[data-test="more-filters-menu"]')!
    expect(Array.from(menu.querySelectorAll<HTMLElement>('[data-filter]'), (el) => el.dataset.filter)).toEqual(['platform', 'quality', 'type', 'privacy', 'iq'])
    menu.querySelector<HTMLElement>('[data-filter="iq"] button')!.click()
    await flushPromises()
    const panel = Array.from(document.body.querySelectorAll<HTMLElement>('.select-dropdown-portal')).at(-1)!
    const option = Array.from(panel.querySelectorAll<HTMLElement>('.select-option')).find((el) => el.textContent?.trim() === 'admin.accounts.iqCheckStatus.degraded')!
    for (const type of ['mousedown', 'mouseup', 'click']) {
      option.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
      await flushPromises()
    }
    expect(wrapper.emitted('change')!.at(-1)).toEqual([{ platform: '', group: '', status: 'error', iq_status: 'degraded' }])
    // A pick in the list opened from the popover leaves the popover open.
    expect(document.querySelector('[data-test="more-filters-menu"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('counts the popover\'s chosen filters on its button and clears all but the status', async () => {
    const wrapper = mountRow({ platform: 'openai', type: 'apikey', iq_status: 'smart', status: 'error' })
    await flushPromises()
    expect(wrapper.get('[data-test="more-filters-count"]').text()).toBe('2')
    await wrapper.get('[data-test="more-filters"]').trigger('click')
    await flushPromises()
    document.querySelector<HTMLElement>('.acct-filter__clear')!.click()
    expect(wrapper.emitted('change')!.at(-1)).toEqual([{ platform: '', type: '', iq_status: '', status: 'error', group: '', sched_quality: '', privacy_mode: '', group_category: '' }])
    wrapper.unmount()
  })

  it('writes the page\'s range, passes the search on and clears it on Esc', async () => {
    const wrapper = mountRow({}, 'gpt')
    await flushPromises()
    expect(wrapper.get('[data-test="accounts-range"]').text()).toBe('admin.accountsDesk.tools.range:{"from":"21","to":"40","total":"128"}')
    const input = wrapper.get('[data-test="accounts-search"]')
    await input.setValue('gpt-team')
    expect(wrapper.emitted('update:search')!.at(-1)).toEqual(['gpt-team'])
    await input.trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('update:search')!.at(-1)).toEqual([''])
    await wrapper.setProps({ range: { from: 0, to: 0, total: 0 } })
    expect(wrapper.get('[data-test="accounts-range"]').text()).toBe('0 / 0')
    wrapper.unmount()
  })

  // Round 11 D1, as the list desk's tool row (D2): no "0 / 0" over an empty list (unseen, its room kept), and from
  // 1024px no range above a table whose pager writes it in full.
  it('keeps the empty count unseen and leaves the range to the pager from 1024px', async () => {
    const wrapper = mountRow()
    await flushPromises()
    const range = () => wrapper.get('[data-test="accounts-range"]')
    expect(range().classes()).not.toContain('is-empty')
    expect(range().attributes('aria-hidden')).toBeUndefined()
    await wrapper.setProps({ range: { from: 0, to: 0, total: 0 } })
    expect(range().classes()).toContain('is-empty')
    expect(range().attributes('aria-hidden')).toBe('true')
    wrapper.unmount()
    const text = readFileSync(resolve(__dirname, '../AccountsToolRow.vue'), 'utf8')
    const css = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/\.acct-tools__range\.is-empty \{\s*visibility: hidden;\s*\}/)
    expect(css).toMatch(/@media \(min-width: 1024px\) \{\s*\.accounts-layout:has\(\.pager-bar\) \.acct-tools__range \{\s*display: none;\s*\}\s*\}/)
  })

  it('loads the group categories and offers their filter in the popover', async () => {
    categoryStore.reload.mockClear()
    categoryStore.categories = [{ id: 7, name: '主力' }]
    const wrapper = mountRow()
    await flushPromises()
    expect(categoryStore.reload).toHaveBeenCalledTimes(1)
    await wrapper.get('[data-test="more-filters"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('[data-test="more-filters-menu"] [data-filter="category"]')).not.toBeNull()
    categoryStore.categories = []
    wrapper.unmount()
  })
})
