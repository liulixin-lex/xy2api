import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import SubscriptionsView from '../SubscriptionsView.vue'
import HBar from '@/components/viz/HBar.vue'

const { getMySubscriptions, push } = vi.hoisted(() => ({ getMySubscriptions: vi.fn(), push: vi.fn() }))
vi.mock('@/api/subscriptions', () => ({ default: { getMySubscriptions } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), cachedPublicSettings: {} }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key) })
}))
enableAutoUnmount(afterEach)

const DAY = 86400000
const at = (ms: number) => new Date(Date.now() + ms).toISOString()
function sub(over: Record<string, unknown> = {}, group: Record<string, unknown> = {}) {
  return {
    id: 1, user_id: 1, group_id: 3, status: 'active', starts_at: at(-DAY), expires_at: at(20 * DAY),
    daily_usage_usd: 9.5, weekly_usage_usd: 7.5, monthly_usage_usd: 1, daily_window_start: at(-3600000), weekly_window_start: at(-DAY), monthly_window_start: null,
    created_at: at(-DAY), updated_at: at(0),
    group: { id: 3, name: 'Claude Pro', platform: 'anthropic', rate_multiplier: 1, daily_limit_usd: 10, weekly_limit_usd: 10, monthly_limit_usd: null, ...group },
    ...over
  }
}

async function open(list: unknown[]) {
  getMySubscriptions.mockResolvedValue(list)
  const wrapper = mount(SubscriptionsView, {
    global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, PageBar: { template: '<div><slot name="actions" /></div>' }, Icon: true } }
  })
  await flushPromises()
  return wrapper
}

describe('SubscriptionsView', () => {
  beforeEach(() => vi.clearAllMocks())

  it('draws each limited window as use against limit on a thin bar, in the status ink from 70% and 90%', async () => {
    const wrapper = await open([sub()])
    const wins = wrapper.findAll('.sb-win')
    expect(wins.map((w) => w.attributes('data-window'))).toEqual(['daily', 'weekly'])
    expect(wins[0].text()).toContain('$9.50 / $10.00')
    expect(wins[0].get('b').classes()).toContain('sb-ink--err')
    expect(wins[1].get('b').classes()).toContain('sb-ink--warn')
    const bars = wrapper.findAllComponents(HBar)
    expect(bars[0].props()).toMatchObject({ value: 9.5, max: 10, warnAt: 70, errAt: 90 })
  })

  it('writes the expiry out in full with the days left, and an unlimited one as such', async () => {
    const wrapper = await open([sub({ expires_at: at(2 * DAY + 3600000) }, { daily_limit_usd: null, weekly_limit_usd: null })])
    const expiry = wrapper.get('[data-test="subs-expiry"]')
    // The date with its year and the time to the minute (in the locale's own order)
    expect(expiry.get('.sb-exp__v').text()).toMatch(/20\d\d/)
    expect(expiry.get('.sb-exp__v').text()).toMatch(/\d{2}:\d{2}/)
    expect(expiry.get('.sb-exp__s').classes()).toContain('sb-ink--err')
    expect(wrapper.find('.sb-win').exists()).toBe(false)
    expect(wrapper.text()).toContain('userSubscriptions.unlimited')
  })

  it('keeps platform and rate separate and opens the labelled peak rules and description', async () => {
    const wrapper = await open([sub({}, { description: 'Weekend team', peak_rate_enabled: true, peak_start: '18:00', peak_end: '22:00', peak_rate_multiplier: 2 })])
    expect(wrapper.get('.sb-name').text()).toBe('Claude Pro')
    expect(wrapper.get('.sb-platform').text()).toContain('Anthropic')
    expect(wrapper.get('.sb-rate').text()).toContain('×1')
    expect(wrapper.get('.sb-row').text()).not.toContain('Weekend team')
    await wrapper.get('[data-test="subs-details"]').trigger('click')
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('Weekend team')
    expect(dialog?.textContent).toContain('18:00-22:00 ×2')
    expect(dialog?.textContent).toContain('$10.00')
  })

  it('renews an active subscription on the purchase page, nothing for an expired one', async () => {
    const wrapper = await open([sub(), sub({ id: 2, status: 'expired', expires_at: at(-DAY) })])
    const renew = wrapper.findAll('[data-test="subs-renew"]')
    expect(renew).toHaveLength(1)
    await renew[0].trigger('click')
    expect(push).toHaveBeenCalledWith({ path: '/purchase', query: { tab: 'subscription', group: '3' } })
  })

  it('says there is none on an empty list', async () => {
    const wrapper = await open([])
    expect(wrapper.get('[data-test="subs-empty"]').text()).toBe('userSubscriptions.noActiveSubscriptions')
  })
})
