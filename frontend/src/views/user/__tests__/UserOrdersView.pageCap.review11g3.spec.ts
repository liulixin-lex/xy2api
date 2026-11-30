// Review 11, G3 #1: the orders API serves at most 100 a page (payment_service applyPagination) and answers with the
// size asked for. Picking the site's largest size asked for more, got 100 back, and the answer's size and page count
// both said one page: the orders after the 100th out of reach. Through the real pager and its real select: the largest
// size offered, then next until it stops, the last order seen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import UserOrdersView from '../UserOrdersView.vue'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'

const api = vi.hoisted(() => ({ getMyOrders: vi.fn(), getRefundEligibleProviders: vi.fn() }))
vi.mock('@/api/payment', () => ({ paymentAPI: api }))
vi.mock('@/stores', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('vue-i18n')>(),
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } })
}))

const API_CAP = 100
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({ id: i + 1, out_trade_no: `tok-${i + 1}`, status: 'COMPLETED' }))
const serve = servePages(ALL, API_CAP, { echo: true })

beforeEach(() => {
  offerSitePageSizes()
  api.getMyOrders.mockImplementation(async (params: { page: number; page_size: number }) => ({ data: serve(params.page, params.page_size) }))
  api.getRefundEligibleProviders.mockResolvedValue({ data: { provider_instance_ids: [] } })
})
afterEach(() => {
  vi.clearAllMocks()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('user orders under the API cap (review 11, G3 #1)', () => {
  it('reaches the last order from the real pager after picking its largest page size', async () => {
    const wrapper = mount(UserOrdersView, {
      attachTo: document.body,
      global: { stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: { template: '<div><slot name="filters" /><slot name="actions" /></div>' },
        OrderTable: { props: ['orders'], template: '<div class="rows"><div v-for="o in orders" :key="o.id">{{ o.out_trade_no }}</div></div>' },
        BaseDialog: true, Icon: true,
      } },
    })
    await flushPromises()

    const picked = await pickLargestPageSize(wrapper.element)
    const { seen, pages, last } = await walkToLastPage(() => wrapper.element, () => tokensIn(wrapper.get('.rows').text()))
    // Every record, the last among them, by the second page.
    expect(seen.size).toBe(TOTAL)
    expect(last).toContain(String(TOTAL))
    expect(last).toHaveLength(TOTAL - API_CAP)
    expect(pages).toBe(2)
    // The largest size offered is the API's cap, and no request asks for more.
    expect(picked).toBe(API_CAP)
    expect(api.getMyOrders).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: API_CAP }))
    wrapper.unmount()
  })
})
