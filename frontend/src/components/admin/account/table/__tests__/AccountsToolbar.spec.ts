import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import AccountsToolbar from '../AccountsToolbar.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ isSimpleMode: false }) }))
vi.mock('@/stores/groupCategories', () => ({ useGroupCategoriesStore: () => ({ categories: [], reload: vi.fn() }) }))

const mountToolbar = (filters: Record<string, string>) => mount(AccountsToolbar, {
  attachTo: document.body,
  props: { filters, search: '', groups: [], total: 38 }
})
/** A phone: TableToolbar takes its phone layout (the filters in the bottom sheet). */
const asPhone = () => {
  const matchMedia = window.matchMedia
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
  onTestFinished(() => { window.matchMedia = matchMedia })
}

// The phone toolbar (2C): live state, refresh and "Add" moved to the floating bar; from 768px the page has its tool row.
describe('AccountsToolbar (phone)', () => {
  it('puts every filter in the bottom sheet, the chosen ones as tags counted on "Filters"', async () => {
    asPhone()
    const wrapper = mountToolbar({ platform: 'openai', type: 'apikey' })
    await flushPromises()
    expect(wrapper.findAll('[data-test="toolbar-tags"] .tb-tag').map((tag) => tag.attributes('data-key'))).toEqual(['platform', 'type'])
    expect(wrapper.get('[data-test="toolbar-filter-count"]').text()).toBe('2')
    expect(wrapper.find('[data-test="live-status"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="accounts-create"]').exists()).toBe(false)

    await wrapper.get('[data-test="toolbar-filter-button"]').trigger('click')
    await flushPromises()
    const sheet = () => document.querySelector<HTMLElement>('[data-test="filter-sheet"]')
    expect(Array.from(sheet()!.querySelectorAll<HTMLElement>('[data-filter]')).map((el) => el.dataset.filter)).toEqual(['platform', 'status', 'group', 'quality', 'type', 'privacy', 'iq'])
    sheet()!.querySelector<HTMLElement>('[data-filter="status"] button')!.click()
    await flushPromises()
    // The backend's "disabled" status is a choice of its own.
    const options = Array.from(document.body.querySelectorAll<HTMLElement>('.select-option'), (option) => option.textContent?.trim())
    expect(options).toContain('admin.accountsDesk.strip.statuses.disabled')
    Array.from(document.body.querySelectorAll<HTMLElement>('.select-option')).find((option) => option.textContent?.trim() === 'admin.accounts.status.active')!.click()
    await flushPromises()
    expect(wrapper.emitted('change')!.at(-1)![0]).toMatchObject({ platform: 'openai', type: 'apikey', status: 'active' })
    // Applied at once: the sheet stays open for the next filter.
    expect(sheet()).not.toBeNull()
    document.querySelector<HTMLElement>('[data-test="filter-sheet-clear"]')!.click()
    expect(wrapper.emitted('change')!.at(-1)![0]).toMatchObject({ platform: '', type: '', status: '' })

    await wrapper.get('[data-test="toolbar-tags"] .tb-tag[data-key="type"] .tb-tag__x').trigger('click')
    expect(wrapper.emitted('change')!.at(-1)![0]).toMatchObject({ type: '' })
    wrapper.unmount()
  })

  it('shows the count, opens the column sheet and passes the search on', async () => {
    asPhone()
    const wrapper = mountToolbar({})
    await flushPromises()
    expect(wrapper.get('[data-test="accounts-count"]').text()).toBe('common.table.count:{"n":"38"}')
    await wrapper.get('[data-test="accounts-columns"]').trigger('click')
    expect(wrapper.emitted('columns')).toHaveLength(1)
    await wrapper.get('[data-test="accounts-search"]').setValue('acc')
    expect(wrapper.emitted('update:search')!.at(-1)).toEqual(['acc'])
    wrapper.unmount()
  })
})
