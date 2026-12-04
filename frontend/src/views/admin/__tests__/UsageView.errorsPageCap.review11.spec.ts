// Round 11 (G3's note for the admin usage page): the error list API serves at most 500 a page (ops_handler GetErrorLogs).
// A site offering more (up to 1000) asked for more, got 500 back and still counted the larger size a page, so the
// errors after the 500th were out of reach. Through the errors tab's real pager and its real select: the largest size
// offered, then next until it stops.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import UsageView from '../UsageView.vue'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'
// Round 19: the page's reads pass { signal } (aborted when a newer read or leaving the page replaces them); call
// assertions expect it as the last argument.

vi.mock('@/components/usage/UsageExportTasks.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/stores/adminSettings', () => ({
  useAdminSettingsStore: () => ({ usageCacheHitRateEnabled: true, usageTokenSpeedEnabled: true, fetch: vi.fn() }),
}))
// Round 19: the page takes its afterPaint from useAfterPaint (bound to the page); both run the work at once here.
vi.mock('@/components/admin/usage/afterPaint', () => ({ afterPaint: (fn: () => void) => fn(), useAfterPaint: () => (fn: () => void) => fn() }))

const { listErrorLogs, routeQuery } = vi.hoisted(() => ({ listErrorLogs: vi.fn(), routeQuery: {} as Record<string, string> }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    usage: {
      list: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 0 }),
      getStats: vi.fn().mockResolvedValue({ total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 }),
    },
    dashboard: {
      getSnapshotV2: vi.fn().mockResolvedValue({ trend: [], models: [], groups: [] }),
      getModelStats: vi.fn().mockResolvedValue({ models: [] }),
      getUsageTrend: vi.fn().mockResolvedValue({ trend: [] }),
    },
    users: { getById: vi.fn() },
    accounts: { getById: vi.fn() },
  },
}))
vi.mock('@/api/admin/usage', () => ({ adminUsageAPI: { list: vi.fn() } }))
vi.mock('@/api/admin/ops', () => ({ listErrorLogs }))
vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError: vi.fn(), showWarning: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn() }),
}))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }) }
})
vi.mock('vue-router', () => ({ useRoute: () => ({ query: routeQuery }), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))

const API_CAP = 500
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({
  id: i + 1, created_at: '2026-11-30T00:00:00Z', request_id: `tok-${i + 1}`, status_code: 502, phase: 'upstream', type: 'upstream_error', message: 'x',
}))
const serve = servePages(ALL, API_CAP)

beforeEach(() => {
  offerSitePageSizes()
  routeQuery.tab = 'errors'
  listErrorLogs.mockImplementation(async (params: { page: number; page_size: number }) => serve(params.page, params.page_size))
})
afterEach(() => {
  listErrorLogs.mockReset()
  delete routeQuery.tab
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('admin usage errors tab under the API cap (round 11)', () => {
  it('reaches the last error from the real pager after picking its largest page size', async () => {
    const wrapper = mount(UsageView, {
      attachTo: document.body,
      global: {
        stubs: {
          AppLayout: { template: '<div><slot /></div>' },
          UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: true, UsageTable: true,
          UsageExportProgress: true, UsageCleanupDialog: true, UserBalanceHistoryModal: true, DateRangePicker: true, Icon: true,
          TokenUsageTrend: true, ModelDistributionChart: true, GroupDistributionChart: true, EndpointDistributionChart: true,
          UserTokenRanking: true, OpsErrorDetailModal: true,
          // Rows written out in full (the real table windows a page above 100 rows).
          DataTable: { props: ['data'], template: '<div class="err-rows"><div v-for="row in data" :key="row.id">{{ row.request_id }}</div></div>' },
        },
      },
    })
    await flushPromises()

    // The errors tab's own table and pager.
    const errors = () => wrapper.findComponent({ name: 'OpsErrorLogTable' }).element as ParentNode
    const picked = await pickLargestPageSize(errors())
    const { seen, pages, last } = await walkToLastPage(errors, () => tokensIn(wrapper.get('.err-rows').text()))
    // Every record, the last among them, by the second page.
    expect(seen.size).toBe(TOTAL)
    expect(last).toContain(String(TOTAL))
    expect(last).toHaveLength(TOTAL - API_CAP)
    expect(pages).toBe(2)
    // The largest size offered is the API's cap, and no request asks for more.
    expect(picked).toBe(API_CAP)
    expect(listErrorLogs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: API_CAP }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    wrapper.unmount()
  })
})
