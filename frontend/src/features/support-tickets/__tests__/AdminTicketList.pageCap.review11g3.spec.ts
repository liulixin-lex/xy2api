// Review 11, G3 #1: the ticket API serves at most 100 a page (support_ticket list). Picking the site's largest size
// asked for more, got 100 back and still counted the larger size a page: the tickets after the 100th out of reach.
// Through the real pager and its real select: the largest size offered, then next until it stops, the last ticket seen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import AdminTicketList from '../AdminTicketList.vue'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'

const api = vi.hoisted(() => ({ listTickets: vi.fn(), getAdminSummary: vi.fn() }))
vi.mock('@/api/supportTickets', () => api)
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canView: ref(true), canManage: ref(true), has: () => true }) }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), cachedPublicSettings: { support_ticket_enabled: true } }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ user: { id: 1, role: 'admin' } }) }))
vi.mock('@/stores/supportTickets', () => ({ useSupportTicketStore: () => ({ setAdminPending: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<object>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, locale: ref('zh') })
}))

const API_CAP = 100
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({ id: i + 1, title: `tok-${i + 1}`, status: 'pending', message_count: 1, last_message_at: '2026-11-30T00:00:00Z' }))
const serve = servePages(ALL, API_CAP)

beforeEach(() => {
  offerSitePageSizes()
  api.listTickets.mockImplementation(async (params: { page: number; page_size: number }) => serve(params.page, params.page_size))
  api.getAdminSummary.mockResolvedValue({ pending_count: 0, categories: [] })
})
afterEach(() => {
  vi.clearAllMocks()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('admin tickets under the API cap (review 11, G3 #1)', () => {
  it('reaches the last ticket from the real pager after picking its largest page size', async () => {
    const wrapper = mount(AdminTicketList, {
      attachTo: document.body,
      global: { stubs: {
        TablePageLayout: { template: '<div><slot name="table"/><slot name="pagination"/></div>' },
        ListToolRow: true, Icon: true,
        DataTable: { props: ['data'], template: '<div class="rows"><div v-for="row in data" :key="row.id">{{ row.title }}</div></div>' },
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
    expect(api.listTickets).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: API_CAP }))
    wrapper.unmount()
  })
})
