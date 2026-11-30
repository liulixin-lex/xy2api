// Review 11, G3 #1: the affiliate record APIs (invites, rebates, transfers) serve at most 100 a page
// (affiliate_handler parseAffiliateRecordFilter). Picking the site's largest size asked for more, got 100 back and
// still counted the larger size a page. Through the real pager and its real select, for each of the three lists: the
// largest size offered, then next until it stops, the last record seen.
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminAffiliateRecordsTable from '../AdminAffiliateRecordsTable.vue'
import { PageBarStub } from '../../__tests__/accountsViewStubs'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'

const api = vi.hoisted(() => ({ listInviteRecords: vi.fn(), listRebateRecords: vi.fn(), listTransferRecords: vi.fn(), getUserOverview: vi.fn() }))
vi.mock('@/api/admin/affiliates', () => ({ affiliatesAPI: api, default: api }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }),
}))

const API_CAP = 100
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({ id: i + 1, inviter_email: `tok-${i + 1}`, user_email: `tok-${i + 1}` }))
const serve = servePages(ALL, API_CAP)

beforeEach(() => {
  offerSitePageSizes()
  for (const fn of [api.listInviteRecords, api.listRebateRecords, api.listTransferRecords]) {
    fn.mockImplementation(async (params: { page: number; page_size: number }) => serve(params.page, params.page_size))
  }
})
afterEach(() => {
  vi.clearAllMocks()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('admin affiliate records under the API cap (review 11, G3 #1)', () => {
  it.each([
    ['invites', api.listInviteRecords],
    ['rebates', api.listRebateRecords],
    ['transfers', api.listTransferRecords],
  ] as const)('reaches the last %s record from the real pager after picking its largest page size', async (type, list) => {
    const wrapper = mount(AdminAffiliateRecordsTable, {
      props: { type },
      attachTo: document.body,
      global: { stubs: {
        AppLayout: { template: '<main><slot /></main>' },
        PageBar: PageBarStub,
        TablePageLayout: { template: '<div><slot name="table" /><slot name="pagination" /></div>' },
        DataTable: { props: ['data'], template: '<div class="rows"><div v-for="row in data" :key="row.id">{{ row.inviter_email }}</div></div>' },
        Icon: true, BaseDialog: true, AffiliateOfflineWithdrawDialog: true,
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
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: API_CAP }))
    wrapper.unmount()
  })
})
