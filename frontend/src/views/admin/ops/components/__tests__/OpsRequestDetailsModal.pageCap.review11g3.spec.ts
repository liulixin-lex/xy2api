// Review 11, G3 #1: the request list API serves at most 100 a page (ops_handler ListRequestDetails). Picking the
// site's largest size asked for more, got 100 back and still counted the larger size a page: the requests after the
// 100th out of reach. Through the real pager and its real select: the largest size offered, then next until it stops.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import OpsRequestDetailsModal from '../OpsRequestDetailsModal.vue'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'

const { listRequestDetails } = vi.hoisted(() => ({ listRequestDetails: vi.fn() }))
vi.mock('@/api/admin/ops', () => ({ opsAPI: { listRequestDetails } }))
vi.mock('@/api', () => ({ adminAPI: { groups: { getAll: vi.fn().mockResolvedValue([]) } } }))
vi.mock('@/stores', () => ({ useAppStore: () => ({ showError: vi.fn() }), useAdminSettingsStore: () => ({ opsRealtimeMonitoringEnabled: false }) }))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: vi.fn() }) }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }),
}))

const API_CAP = 100
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({ kind: 'success', created_at: '2026-11-30T00:00:00Z', request_id: `tok-${i + 1}`, duration_ms: 10 }))
const serve = servePages(ALL, API_CAP)

beforeEach(() => {
  offerSitePageSizes()
  listRequestDetails.mockImplementation(async (params: { page: number; page_size: number }) => serve(params.page, params.page_size))
})
afterEach(() => {
  listRequestDetails.mockReset()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('ops request details under the API cap (review 11, G3 #1)', () => {
  it('reaches the last request from the real pager after picking its largest page size', async () => {
    const wrapper = mount(OpsRequestDetailsModal, {
      attachTo: document.body,
      props: { modelValue: false, timeRange: '1h', preset: { title: 'Details' } },
      global: { stubs: { BaseDialog: { template: '<div><slot /></div>' } } },
    })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    const picked = await pickLargestPageSize(wrapper.element)
    const { seen, pages, last } = await walkToLastPage(() => wrapper.element, () => tokensIn(wrapper.get('tbody').text()))
    // Every record, the last among them, by the second page.
    expect(seen.size).toBe(TOTAL)
    expect(last).toContain(String(TOTAL))
    expect(last).toHaveLength(TOTAL - API_CAP)
    expect(pages).toBe(2)
    // The largest size offered is the API's cap, and no request asks for more.
    expect(picked).toBe(API_CAP)
    expect(listRequestDetails).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: API_CAP }))
    wrapper.unmount()
  })
})
