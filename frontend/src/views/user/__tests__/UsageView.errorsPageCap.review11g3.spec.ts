// Review 11, G3 #1: the user's error list API serves at most 100 a page (usage_handler ListErrors). Picking the site's
// largest size asked for more, got 100 back and still counted the larger size a page. Through the real pager and its
// real select in the errors tab: the largest size offered, then next until it stops, the last error seen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import UsageView from '../UsageView.vue'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'
// Round 19: the page's reads pass { signal } (aborted when a newer read or leaving the page replaces them); call
// assertions expect it as the last argument.

vi.mock('@/components/usage/UsageExportTasks.vue', () => ({ default: { template: '<div />' } }))
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))

const { listMyErrorRequests, query } = vi.hoisted(() => ({ listMyErrorRequests: vi.fn(), query: vi.fn() }))
vi.mock('@/api', () => ({
  usageAPI: {
    query,
    getStats: vi.fn().mockResolvedValue({ total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0, endpoints: [], upstream_endpoints: [], endpoint_paths: [] }),
    getDashboardModels: vi.fn().mockResolvedValue({ models: [], start_date: '2026-11-30', end_date: '2026-11-30' }),
    getDashboardSnapshotV2: vi.fn().mockResolvedValue({ generated_at: '2026-11-30T00:00:00Z', start_date: '2026-11-30', end_date: '2026-11-30', granularity: 'hour', trend: [], groups: [] }),
    listMyErrorRequests,
  },
  keysAPI: { list: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100, pages: 0 }) },
  userGroupsAPI: { getAvailable: vi.fn().mockResolvedValue([]) },
}))
vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError: vi.fn(), showWarning: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn(), cachedPublicSettings: { allow_user_view_error_requests: true } }),
}))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => (key === 'usage.tabs.errors' ? 'Error records' : key), locale: { value: 'zh' } }) }
})

const API_CAP = 100
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({
  id: i + 1, created_at: '2026-11-30T00:00:00Z', model: 'm', inbound_endpoint: '/v1/messages', status_code: 502, category: 'upstream',
  platform: 'anthropic', message: 'x', key_name: `tok-${i + 1}`, key_deleted: false,
}))
const serve = servePages(ALL, API_CAP)

beforeEach(() => {
  offerSitePageSizes()
  query.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 0 })
  listMyErrorRequests.mockImplementation(async (params: { page: number; page_size: number }) => serve(params.page, params.page_size))
})
afterEach(() => {
  listMyErrorRequests.mockReset()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('user error records under the API cap (review 11, G3 #1)', () => {
  it('reaches the last error from the real pager after picking its largest page size', async () => {
    const wrapper = mount(UsageView, {
      attachTo: document.body,
      global: {
        stubs: {
          AppLayout: { template: '<div><slot /></div>' },
          PageBar: { template: '<div><slot name="scope" /><slot name="filters" /><slot name="actions" /></div>' },
          Icon: true,
          UsageTable: { template: '<div />' },
          UserUsageInsight: { template: '<div />', props: ['filters', 'span', 'range', 'gran'] },
          UserRequestDrawer: { template: '<div />', props: ['row', 'index', 'list'] },
        },
      },
    })
    await flushPromises()
    await wrapper.findAll('button').find((button) => button.text() === 'Error records')!.trigger('click')
    await flushPromises()

    const errors = () => wrapper.get('.uu-errors').element
    const picked = await pickLargestPageSize(errors())
    const { seen, pages, last } = await walkToLastPage(errors, () => tokensIn(errors().querySelector('table')?.textContent))
    // Every record, the last among them, by the second page.
    expect(seen.size).toBe(TOTAL)
    expect(last).toContain(String(TOTAL))
    expect(last).toHaveLength(TOTAL - API_CAP)
    expect(pages).toBe(2)
    // The largest size offered is the API's cap, and no request asks for more.
    expect(picked).toBe(API_CAP)
    expect(listMyErrorRequests).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: API_CAP }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    wrapper.unmount()
  })
})
