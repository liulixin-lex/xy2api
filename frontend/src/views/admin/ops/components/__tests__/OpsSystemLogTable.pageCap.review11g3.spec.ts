// Review 11, G3 #1: the system log API serves at most 200 a page (ops_system_log_handler ListSystemLogs). A site
// offering more (up to 1000) asked for more, got 200 back and still counted the larger size a page: the logs after the
// 200th out of reach. Through the real pager and its real select: the largest size offered, then next until it stops.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import OpsSystemLogTable from '../OpsSystemLogTable.vue'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'

const api = vi.hoisted(() => ({ listSystemLogs: vi.fn(), cleanupSystemLogs: vi.fn(), getSystemLogSinkHealth: vi.fn(), getRuntimeLogConfig: vi.fn(), updateRuntimeLogConfig: vi.fn() }))
vi.mock('@/api/admin/ops', () => ({ opsAPI: api }))
vi.mock('@/stores', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }),
}))

// The table loads its first page when it nears the viewport; here it is always in view.
class InViewObserver {
  constructor(private cb: IntersectionObserverCallback) {}
  observe(el: Element) { this.cb([{ isIntersecting: true, target: el } as IntersectionObserverEntry], this as unknown as IntersectionObserver) }
  disconnect() {}
  unobserve() {}
}
globalThis.IntersectionObserver = InViewObserver as unknown as typeof IntersectionObserver

const API_CAP = 200
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({ id: i + 1, created_at: '2026-11-30T00:00:00Z', host: 'h', level: 'warn', component: 'app', message: `tok-${i + 1}` }))
const serve = servePages(ALL, API_CAP)

beforeEach(() => {
  offerSitePageSizes()
  api.listSystemLogs.mockImplementation(async (params: { page: number; page_size: number }) => serve(params.page, params.page_size))
  api.getSystemLogSinkHealth.mockResolvedValue({ queue_depth: 0, queue_capacity: 5000, dropped_count: 0, write_failed_count: 0, written_count: 1, avg_write_delay_ms: 0 })
  api.getRuntimeLogConfig.mockResolvedValue({ level: 'info', persist_access_logs: false, enable_sampling: false, sampling_initial: 100, sampling_thereafter: 100, caller: true, stacktrace_level: 'error', retention_days: 30, request_retention_days: 90 })
})
afterEach(() => {
  vi.clearAllMocks()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('ops system logs under the API cap (review 11, G3 #1)', () => {
  it('reaches the last log from the real pager after picking its largest page size', async () => {
    const wrapper = mount(OpsSystemLogTable, { attachTo: document.body })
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
    expect(api.listSystemLogs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: API_CAP }))
    wrapper.unmount()
  })
})
