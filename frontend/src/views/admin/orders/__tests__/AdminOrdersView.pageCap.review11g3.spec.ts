// Review 11, G3 #1: the orders API serves at most 100 a page (payment_service applyPagination) and answers with the
// size asked for. Picking the site's largest size asked for more, got 100 back, and the answer's size and page count
// both said one page: the orders after the 100th out of reach. Through the real pager and its real select: the largest
// size offered, then next until it stops, the last order seen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import AdminOrdersView from '../AdminOrdersView.vue'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'

const api = vi.hoisted(() => ({ getOrders: vi.fn(), getOrder: vi.fn() }))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: api, default: api }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<object>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, locale: ref('en') })
}))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))

const API_CAP = 100
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({ id: i + 1, out_trade_no: `tok-${i + 1}`, status: 'COMPLETED', amount: 1, pay_amount: 1, fee_rate: 0 }))
const serve = servePages(ALL, API_CAP, { echo: true })

beforeEach(() => {
  offerSitePageSizes()
  api.getOrders.mockImplementation(async (params: { page: number; page_size: number }) => ({ data: serve(params.page, params.page_size) }))
})
afterEach(() => {
  vi.clearAllMocks()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('admin orders under the API cap (review 11, G3 #1)', () => {
  it('reaches the last order from the real pager after picking its largest page size', async () => {
    const wrapper = mount(AdminOrdersView, {
      attachTo: document.body,
      global: { stubs: {
        AppLayout: { template: '<main><slot/></main>' },
        TablePageLayout: { template: '<div><slot name="table"/><slot name="pagination"/></div>' },
        PageBar: true, ListToolRow: true, OrderDrawer: true, AdminRefundDialog: true,
        DataTable: { props: ['data'], template: '<div class="rows"><div v-for="row in data" :key="row.id">{{ row.out_trade_no }}</div></div>' },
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
    expect(api.getOrders).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: API_CAP }))
    wrapper.unmount()
  })
})
