import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { UserSubscription } from '@/types'

const { extend } = vi.hoisted(() => ({ extend: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { subscriptions: { extend } } }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

import SubscriptionDrawer from '../drawer/SubscriptionDrawer.vue'

const sub = (patch: Partial<UserSubscription> = {}) =>
  ({ id: 8, user_id: 3, group_id: 1, status: 'active', starts_at: '', expires_at: new Date(Date.now() + 5 * 86400000).toISOString(), daily_usage_usd: 1, weekly_usage_usd: 0, monthly_usage_usd: 0, daily_window_start: null, weekly_window_start: null, monthly_window_start: null, created_at: '', updated_at: '', user: { email: 'a@example.com' }, group: { name: 'G', platform: 'openai', rate_multiplier: 1, daily_limit_usd: 10 }, ...patch }) as unknown as UserSubscription
const mountDrawer = (props: Record<string, unknown>) =>
  mount(SubscriptionDrawer, {
    props: { open: true, tab: 'overview', subscription: sub(), ids: [8], userName: 'a@example.com', canAdjust: true, canRevoke: true, ...props },
    global: { stubs: { UiDrawer: { props: ['open'], template: '<div v-if="open"><slot name="header" /><slot name="tabs" /><slot /></div>' }, RouterLink: { props: ['to'], template: '<a><slot /></a>' } } }
  })

beforeEach(() => extend.mockReset())

describe('SubscriptionDrawer', () => {
  it('offers the actions the status and the permissions allow', async () => {
    const wrapper = mountDrawer({})
    expect(wrapper.find('[data-test="drawer-reset-quota"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="drawer-revoke"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="drawer-restore"]').exists()).toBe(false)
    await wrapper.setProps({ subscription: sub({ status: 'revoked' }), canRevoke: false })
    expect(wrapper.find('[data-test="drawer-revoke"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="drawer-restore"]').exists()).toBe(true)
  })

  it('refuses an adjustment that would end in the past, and sends a valid one', async () => {
    extend.mockResolvedValue({ id: 8 })
    const wrapper = mountDrawer({ tab: 'adjust' })
    await wrapper.get('[data-test="drawer-adjust-days"]').setValue(-10)
    expect(wrapper.text()).toContain('admin.subscriptions.adjustWouldExpire')
    await wrapper.get('form').trigger('submit')
    expect(extend).not.toHaveBeenCalled()
    await wrapper.get('[data-test="drawer-adjust-days"]').setValue(30)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(extend).toHaveBeenCalledWith(8, { days: 30 })
    expect(wrapper.emitted('adjusted')).toHaveLength(1)
  })
})
