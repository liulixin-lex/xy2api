import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('@/api/admin', () => ({ adminAPI: { accounts: { getStats: vi.fn(() => new Promise(() => {})) } } }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

import AccountDrawer from '../AccountDrawer.vue'

const quality = (patch: Record<string, unknown> = {}) => ({
  account_id: 8, group_status: { 2: 'rear' }, reset_at: null, stop: null,
  first_output: { n: 40, timeouts: 0, p50_ms: 3400 }, slow_10s: { n: 40, slow: 2, timeouts: 0 },
  error: { n: 120, short: false, red: true, rate: 0.088, failed: 11 }, cache: { ratio: 0.74, turns: 30 },
  recent_since: null, rear: [{ group_id: 2, model: 'gpt-6-astra', lines: ['error'], until: '2026-11-28T12:00:00Z', exempt: false, effective: true }],
  trial: [], exemptions: [], ...patch
})
const account = (patch: Record<string, unknown> = {}) => ({
  id: 8, name: 'GPT Team · 08', platform: 'openai', type: 'oauth', status: 'active', schedulable: true, priority: 30,
  concurrency: 8, current_concurrency: 4, rate_multiplier: 0.7, group_ids: [2], extra: {}, notes: '报错偏高，观察中', quality: quality(), ...patch
})
const mountDrawer = (props: Record<string, unknown> = {}) => mount(AccountDrawer, {
  attachTo: document.body,
  props: { open: true, tab: 'overview', account: account() as never, ids: [7, 8, 9], groups: [{ id: 2, name: '团队', platform: 'openai' }] as never, qualityMeta: { global_enabled: true, stale: false }, canManage: true, ...props },
  global: { stubs: { AccountDrawerOverview: true, AccountStatusCell: true } }
})

describe('AccountDrawer', () => {
  it('heads the drawer with the account\'s readings, its notes and the error rate above a group\'s line', async () => {
    const wrapper = mountDrawer()
    await flushPromises()
    const head = document.querySelector<HTMLElement>('[data-test="drawer-head"]')!
    expect(head.textContent).toContain('4 / 8')
    expect(head.textContent).toContain('admin.accountsDesk.drawer.head.priority:{"n":30}')
    expect(document.querySelector('[data-test="drawer-over-line"]')!.textContent).toBe(
      'admin.accountsDesk.drawer.overLine:{"rate":"8.8%","groups":"admin.accountsDesk.drawer.overLineGroup:{\\"name\\":\\"团队\\"}"}'
    )
    expect(document.querySelector('.ad-note')!.textContent).toBe('报错偏高，观察中')
    // Below the line (or too few samples), no alert.
    await wrapper.setProps({ account: account({ quality: quality({ error: { n: 120, short: false, red: false, rate: 0.01, failed: 1 } }) }) })
    expect(document.querySelector('[data-test="drawer-over-line"]')).toBeNull()
    wrapper.unmount()
  })

  it('shows the live proxy and country, and restricts Revert to the authorised drawer', async () => {
    const fallback = account({ proxy: { name: 'Fallback', country_code: 'DE' }, proxy_fallback_origin_id: 2 })
    const wrapper = mountDrawer({ account: fallback })
    await flushPromises()
    const detail = document.querySelector('[data-test="drawer-proxy"]')!
    expect(detail.textContent).toContain('Fallback (DE)')
    expect(detail.textContent).toContain('admin.accounts.fallbackActive')
    expect(detail.querySelector('button')).toBeNull()
    await wrapper.setProps({ canRevertProxy: true })
    detail.querySelector('button')!.click()
    expect(wrapper.emitted('revert-proxy')).toEqual([[fallback]])
    wrapper.unmount()
  })

  it('walks the page\'s rows with previous / next and J / K, and switches tabs', async () => {
    const wrapper = mountDrawer()
    await flushPromises()
    expect(document.querySelector('.drawer__pos')!.textContent).toBe('2 / 3')
    ;(document.querySelector('.drawer') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))
    ;(document.querySelector('.drawer') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }))
    expect(wrapper.emitted('navigate')).toEqual([[9], [7]])
    document.querySelector<HTMLElement>('[data-test="drawer-tabs"] [data-value="quality"]')!.click()
    expect(wrapper.emitted('update:tab')).toEqual([['quality']])
    wrapper.unmount()
  })

  it('opens the quality panel on a group from the quality tab', async () => {
    const wrapper = mountDrawer({ tab: 'quality' })
    await flushPromises()
    const rear = document.querySelector('[data-group="2"] .ad-qt')!
    expect(rear.textContent).toContain('gpt-6-astra')
    document.querySelector<HTMLElement>('[data-test="quality-open-2"]')!.click()
    expect(wrapper.emitted('open-quality')![0][1]).toBe(2)
    wrapper.unmount()
  })

  // Review item 4: viewers keep overview, quality and usage; the edit tab and its full-editor entry are not offered.
  it('offers a viewer no edit tab and shows the overview for a stale edit tab', async () => {
    const wrapper = mountDrawer({ canManage: false, tab: 'edit' })
    await flushPromises()
    const tabs = [...document.querySelectorAll<HTMLElement>('[data-test="drawer-tabs"] [data-value]')].map((el) => el.dataset.value)
    expect(tabs).toEqual(['overview', 'quality', 'usage'])
    expect(document.querySelector('[data-test="drawer-edit"]')).toBeNull()
    expect(document.querySelector('[data-test="edit-full"]')).toBeNull()
    expect(wrapper.findComponent({ name: 'AccountDrawerOverview' }).exists()).toBe(true)
    wrapper.unmount()
  })
})
