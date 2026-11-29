import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { getBatchUsersUsage, getUserApiKeys } = vi.hoisted(() => ({ getBatchUsersUsage: vi.fn(), getUserApiKeys: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { dashboard: { getBatchUsersUsage }, users: { getUserApiKeys } } }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (typeof params === 'object' && params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

import UserDrawer from '../UserDrawer.vue'

const user = { id: 36, email: 'yao@example.test', username: 'yao', notes: 'vip', role: 'user', status: 'active', balance: 96.12, concurrency: 1, current_concurrency: 0, allowed_groups: [7], created_at: '2026-11-27T10:17:53Z', subscriptions: [] }
const groups = [{ id: 7, name: 'Claude 高速', is_exclusive: true }, { id: 8, name: 'GPT 标准', is_exclusive: false }]
const mountDrawer = (tab = 'overview', canRead = true) =>
  mount(UserDrawer, {
    attachTo: document.body,
    props: { open: true, tab: tab as never, user: user as never, ids: [35, 36, 37], groups: groups as never, canEdit: true, canToggle: true, canAdjustBalance: true, canRead },
    global: { stubs: { TotpStepUpDialog: true } }
  })

describe('UserDrawer', () => {
  it('reads the balance, the usage and the exclusive groups, and hands the dialogs to the page', async () => {
    getBatchUsersUsage.mockResolvedValue({ stats: { 36: { user_id: 36, today_actual_cost: 0.46, total_actual_cost: 5.32, by_platform: [{ platform: 'openai', today_actual_cost: 0.46, total_actual_cost: 5.32 }] } } })
    const wrapper = mountDrawer()
    await flushPromises()
    expect(getBatchUsersUsage).toHaveBeenCalledWith([36])
    expect(document.body.querySelector('[data-test="user-drawer-head"]')!.textContent).toContain('$96.12')
    expect(document.body.querySelector('[data-test="usage-total"]')!.textContent).toBe('$5.32')
    expect(document.body.querySelector('[data-test="drawer-exclusive"]')!.textContent).toBe('Claude 高速')
    ;(document.body.querySelector('[data-test="drawer-deposit"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('open')!.at(-1)).toEqual(['deposit', user])
    ;(document.body.querySelector('[aria-label="nav.prevItem"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('navigate')!.at(-1)).toEqual([35])
    wrapper.unmount()
  })

  it("lists the user's keys and hands their management to the keys dialog", async () => {
    getUserApiKeys.mockResolvedValue({ items: [{ id: 1, name: 'default', status: 'active', group: { name: 'GPT 标准' }, last_used_at: null, quota: 0, quota_used: 1.5 }] })
    const wrapper = mountDrawer('keys')
    await flushPromises()
    expect(getUserApiKeys).toHaveBeenCalledWith(36, { page: 1, page_size: 20 })
    expect(document.body.querySelector('[data-test="user-drawer-keys"]')!.textContent).toContain('default')
    ;(document.body.querySelector('[data-test="drawer-manage-keys"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('open')!.at(-1)).toEqual(['apiKeys', user])
    wrapper.unmount()
  })

  it('reads no keys and offers no key management for a row the reader may not read (3H-4)', async () => {
    getUserApiKeys.mockClear()
    const wrapper = mountDrawer('keys', false)
    await flushPromises()
    expect(getUserApiKeys).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-test="user-drawer-keys"]')).toBeNull()
    expect(document.body.querySelector('[data-test="drawer-manage-keys"]')).toBeNull()
    wrapper.unmount()
  })

  it("counts the user's keys by the server's total and pages through them (3H-19)", async () => {
    const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: from + i, name: `key${from + i}`, status: 'active', group: null, last_used_at: null, quota: 0, quota_used: 0 }))
    getUserApiKeys.mockReset()
      .mockResolvedValueOnce({ total: 25, page: 1, page_size: 20, pages: 2, items: page(1, 20) })
      .mockResolvedValueOnce({ total: 25, page: 2, page_size: 20, pages: 2, items: page(21, 5) })
    const wrapper = mountDrawer('keys')
    await flushPromises()
    const section = () => document.body.querySelector('[data-test="user-drawer-keys"]')!
    expect(getUserApiKeys).toHaveBeenLastCalledWith(36, { page: 1, page_size: 20 })
    expect(section().querySelector('.dsec__read')!.textContent).toBe('25')
    expect(section().querySelectorAll('.uk-row')).toHaveLength(20)
    ;(section().querySelector('[data-test="drawer-keys-more"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(getUserApiKeys).toHaveBeenLastCalledWith(36, { page: 2, page_size: 20 })
    expect(section().querySelectorAll('.uk-row')).toHaveLength(25)
    expect(section().querySelector('[data-test="drawer-keys-more"]')).toBeNull()
    wrapper.unmount()
  })
})
