import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { getUsageSummary, getCapacitySummary } = vi.hoisted(() => ({ getUsageSummary: vi.fn(), getCapacitySummary: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { groups: { getUsageSummary, getCapacitySummary } } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ isSimpleMode: false }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (typeof params === 'object' && params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

import GroupDrawer from '../GroupDrawer.vue'
import { groupRowActions } from '@/components/admin/group/groupRowActions'

const group = { id: 2, name: 'GPT 标准', alias: '', platform: 'openai', status: 'active', subscription_type: 'standard', is_exclusive: false, rate_multiplier: 1, rpm_limit: 0, account_count: 7, active_account_count: 6, rate_limited_account_count: 1, description: 'stable' }
const mountDrawer = () =>
  mount(GroupDrawer, {
    attachTo: document.body,
    props: { open: true, tab: 'overview', group: group as never, ids: [1, 2, 3], actions: groupRowActions(group, { simpleMode: false, manage: true, adjustBalance: true }), canManage: true, duplicating: false },
    global: { stubs: { GroupAliasPill: true, GroupCategoryTags: true, Icon: true } }
  })

describe('GroupDrawer', () => {
  it('reads the accounts, the costs and the live capacity, walks the page and hands the row actions back', async () => {
    getUsageSummary.mockResolvedValue([{ group_id: 2, today_cost: 2.13, yesterday_cost: 3.3, total_cost: 23.93 }])
    getCapacitySummary.mockResolvedValue([{ group_id: 2, concurrency_used: 3, concurrency_max: 71, concurrency_group_used: 0, sessions_used: 0, sessions_max: 48, rpm_used: 5, rpm_max: 0 }])
    const wrapper = mountDrawer()
    await flushPromises()
    const head = document.body.querySelector('[data-test="group-drawer-head"]')!
    expect(head.textContent).toContain('6 / 7')
    expect(document.body.querySelector('[data-test="usage-today"]')!.textContent).toBe('$2.13')
    expect(document.body.querySelector('[data-test="group-capacity"]')!.textContent!.replace(/\s+/g, ' ')).toContain('3 / 71')
    expect(document.body.querySelector('[data-test="group-capacity"]')!.textContent).toContain('RPM5')

    ;(document.body.querySelector('[aria-label="nav.nextItem"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('navigate')!.at(-1)).toEqual([3])
    ;(document.body.querySelector('[data-test="drawer-duplicate"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('action')!.at(-1)).toEqual(['duplicate'])
    ;(document.body.querySelector('[data-test="drawer-board"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('action')!.at(-1)).toEqual(['board'])
    wrapper.unmount()
  })
})
