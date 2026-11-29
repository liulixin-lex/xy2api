import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import type { UserSubscription } from '@/types'
import { adjustBlock, adjustedExpiry } from '../subscriptionAdjust'

const api = vi.hoisted(() => ({ extend: vi.fn(), list: vi.fn(), getAll: vi.fn(), showError: vi.fn(), showSuccess: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { subscriptions: { extend: api.extend, list: api.list }, groups: { getAll: api.getAll }, users: { list: vi.fn() }, usage: { searchUsers: vi.fn() } } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: api.showError, showSuccess: api.showSuccess }) }))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))
vi.mock('vue-i18n', async () => ({ ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')), useI18n: () => ({ t: (key: string) => key }) }))
enableAutoUnmount(afterEach)

import SubscriptionDrawer from '../drawer/SubscriptionDrawer.vue'
import SubscriptionsView from '@/views/admin/SubscriptionsView.vue'
import { PageBarStub } from '@/views/admin/__tests__/paperDeskStubs'

const DAY = 86400000
const sub = (patch: Partial<UserSubscription> = {}) =>
  ({ id: 8, user_id: 3, group_id: 1, status: 'active', starts_at: '', expires_at: new Date(Date.now() + 5 * DAY).toISOString(), daily_usage_usd: 0, weekly_usage_usd: 0, monthly_usage_usd: 0, daily_window_start: null, weekly_window_start: null, monthly_window_start: null, created_at: '', updated_at: '', user: { email: 'a@example.com' }, ...patch }) as UserSubscription
const expired = () => sub({ status: 'expired', expires_at: new Date(Date.now() - 45 * DAY).toISOString() })
const mountDrawer = (props: Record<string, unknown>) =>
  mount(SubscriptionDrawer, {
    props: { open: true, tab: 'adjust', subscription: sub(), ids: [8], userName: 'a@example.com', canAdjust: true, canRevoke: true, ...props },
    global: { stubs: { UiDrawer: { props: ['open'], template: '<div v-if="open"><slot name="header" /><slot name="tabs" /><slot /></div>' }, RouterLink: { props: ['to'], template: '<a><slot /></a>' } } }
  })

beforeEach(() => Object.values(api).forEach((fn) => fn.mockReset()))

describe('subscription adjust (3H review fixes)', () => {
  it('3H-1 #14 counts an expired subscription from now, as the server does', () => {
    const now = new Date('2026-11-29T08:00:00Z')
    const old = new Date(now.getTime() - 45 * DAY).toISOString()
    expect(adjustedExpiry(old, 30, now)?.getTime()).toBe(new Date(now.getTime() + 30 * DAY).getTime())
    expect(adjustBlock(old, 30, now)).toBeNull()
    expect(adjustBlock(old, -1, now)).toBe('shortenExpired')
    const live = new Date(now.getTime() + 5 * DAY).toISOString()
    expect(adjustBlock(live, -10, now)).toBe('wouldExpire')
    expect(adjustBlock(live, -4, now)).toBeNull()
  })

  it('3H-1 #14 the drawer extends an expired subscription by 30 days from today', async () => {
    api.extend.mockResolvedValue({ id: 8 })
    const w = mountDrawer({ subscription: expired() })
    await w.get('[data-test="drawer-adjust-days"]').setValue(30)
    expect(w.text()).not.toContain('admin.subscriptions.adjustWouldExpire')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.extend).toHaveBeenCalledWith(8, { days: 30 })
    await w.get('[data-test="drawer-adjust-days"]').setValue(-3)
    expect(w.text()).toContain('admin.subscriptionsDesk.drawer.cannotShortenExpired')
    await w.get('form').trigger('submit')
    expect(api.extend).toHaveBeenCalledTimes(1)
  })

  it('3H-1 #14 the page\'s adjust dialog reckons the same way', async () => {
    api.list.mockResolvedValue({ items: [{ ...expired(), id: 9 }], total: 1, pages: 1 })
    api.getAll.mockResolvedValue([])
    api.extend.mockResolvedValue({})
    const DataTableStub = { props: ['data'], template: '<div><div v-for="row in data" :key="row.id"><slot name="cell-actions" :row="row" /></div></div>' }
    const w = mount(SubscriptionsView, {
      global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, PageBar: PageBarStub, TablePageLayout: { template: '<div><slot name="table" /></div>' }, DataTable: DataTableStub, ListToolRow: true, Pagination: true, SubscriptionDrawer: true, SubscriptionUserFilter: true, BaseDialog: { props: ['show'], template: '<div v-if="show"><slot /><slot name="footer" /></div>' }, ConfirmDialog: true, RouterLink: true } }
    })
    await flushPromises()
    await w.get('[data-test="row-adjust"]').trigger('click')
    await w.get('#sv-adjust-days').setValue(30)
    await w.get('#extend-subscription-form').trigger('submit')
    await flushPromises()
    expect(api.showError).not.toHaveBeenCalled()
    expect(api.extend).toHaveBeenCalledWith(9, { days: 30 })
  })
})

describe('subscription drawer numbers (3H review fixes)', () => {
  it('3H-1 #13 a fractional day count is told in place and never sent', async () => {
    const w = mountDrawer({})
    await w.get('[data-test="drawer-adjust-days"]').setValue(1.5)
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.extend).not.toHaveBeenCalled()
    expect(w.get('[data-field="days"]').text()).toContain('admin.listDesk.number.integer')
    await w.get('[data-test="drawer-adjust-days"]').setValue(40000)
    await w.get('form').trigger('submit')
    expect(api.extend).not.toHaveBeenCalled()
    expect(w.get('[data-field="days"]').text()).toContain('admin.listDesk.number.max')
  })

  it('3H-1 suggestion 2 the drawer tints a used amount with the merged list colour classes', () => {
    const group = { id: 1, name: 'G', platform: 'openai', rate_multiplier: 1, daily_limit_usd: 10, weekly_limit_usd: null, monthly_limit_usd: null }
    const w = mountDrawer({ tab: 'overview', subscription: sub({ daily_usage_usd: 9.5, daily_window_start: new Date().toISOString(), group: group as never }) })
    const used = w.get('[data-test="subscription-drawer-overview"] .ld-kv dd .ld-num')
    expect(used.classes()).toContain('ld-err')
    expect(w.html()).not.toMatch(/\bpl-(warn|err)\b/)
  })
})
