// Review 11, G3 #1: the redeem history API serves at most 100 a page (redeem_handler GetHistory). Picking the site's
// largest size asked for more, got 100 back and still counted the larger size a page. Through the real pager and its
// real select: the largest size offered, then next until it stops, the last record seen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import RedeemView from '../RedeemView.vue'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'

const { getHistory } = vi.hoisted(() => ({ getHistory: vi.fn() }))

vi.mock('@/api', () => ({
  redeemAPI: { redeem: vi.fn(), getHistory },
  authAPI: { getPublicSettings: vi.fn().mockResolvedValue({}) },
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ user: { balance: 10, concurrency: 2 }, refreshUser: vi.fn() }) }))
vi.mock('@/stores/subscriptions', () => ({ useSubscriptionStore: () => ({ fetchActiveSubscriptions: vi.fn() }) }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showWarning: vi.fn(), showSuccess: vi.fn() }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }) }
})

const API_CAP = 100
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({ id: i + 1, code: `tok-${i + 1}`, type: 'balance', value: 1, used_at: '2026-11-30T00:00:00Z' }))
const serve = servePages(ALL, API_CAP)

beforeEach(() => {
  offerSitePageSizes()
  getHistory.mockImplementation(async (page: number, pageSize: number) => serve(page, pageSize))
})
afterEach(() => {
  getHistory.mockReset()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('user redeem history under the API cap (review 11, G3 #1)', () => {
  it('reaches the last record from the real pager after picking its largest page size', async () => {
    const wrapper = mount(RedeemView, { attachTo: document.body, global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, Icon: true } } })
    await flushPromises()

    const picked = await pickLargestPageSize(wrapper.element)
    const { seen, pages, last } = await walkToLastPage(() => wrapper.element, () => tokensIn(wrapper.get('table').text()))
    // Every record, the last among them, by the second page.
    expect(seen.size).toBe(TOTAL)
    expect(last).toContain(String(TOTAL))
    expect(last).toHaveLength(TOTAL - API_CAP)
    expect(pages).toBe(2)
    // The largest size offered is the API's cap, and no request asks for more.
    expect(picked).toBe(API_CAP)
    expect(getHistory).toHaveBeenLastCalledWith(2, API_CAP)
    wrapper.unmount()
  })
})
