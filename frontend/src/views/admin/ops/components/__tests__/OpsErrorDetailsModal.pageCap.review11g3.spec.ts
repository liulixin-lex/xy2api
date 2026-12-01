// Review 11, G3 #1: the request and upstream error APIs serve at most 500 a page (ops_handler ListRequestErrors,
// ListUpstreamErrors). A site offering more (up to 1000) asked for more, got 500 back and still counted the larger size
// a page: the errors after the 500th out of reach. Through the real pager and its real select: the largest size
// offered, then next until it stops.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import OpsErrorDetailsModal from '../OpsErrorDetailsModal.vue'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'

const api = vi.hoisted(() => ({ listRequestErrors: vi.fn(), listUpstreamErrors: vi.fn() }))
vi.mock('@/api/admin/ops', () => ({ opsAPI: api }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }),
}))

const API_CAP = 500
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({ id: i + 1, created_at: '2026-11-30T00:00:00Z', request_id: `tok-${i + 1}`, status_code: 502, message: 'x' }))
const serve = servePages(ALL, API_CAP)

beforeEach(() => {
  offerSitePageSizes()
  for (const fn of [api.listRequestErrors, api.listUpstreamErrors]) {
    fn.mockImplementation(async (params: { page: number; page_size: number }) => serve(params.page, params.page_size))
  }
})
afterEach(() => {
  vi.clearAllMocks()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('ops error details under the API cap (review 11, G3 #1)', () => {
  it.each([
    ['request', api.listRequestErrors],
    ['upstream', api.listUpstreamErrors],
  ] as const)('reaches the last %s error from the real pager after picking its largest page size', async (errorType, list) => {
    const wrapper = mount(OpsErrorDetailsModal, {
      attachTo: document.body,
      props: { show: true, timeRange: '1h', errorType },
      global: { stubs: {
        BaseDialog: { template: '<div><slot /></div>' },
        // Rows written out in full (the real table windows a page above 100 rows).
        DataTable: { props: ['data'], template: '<div class="rows"><div v-for="row in data" :key="row.id">{{ row.request_id }}</div></div>' },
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
