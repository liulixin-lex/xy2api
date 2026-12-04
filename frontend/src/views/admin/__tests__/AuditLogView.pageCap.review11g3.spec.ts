// Review 11, G3 #1: the audit log API serves at most 200 a page (audit_log_handler List). A site offering more (up to
// 1000) asked for more, got 200 back and still counted the larger size a page: the entries after the 200th out of
// reach. Through the real pager and its real select: the largest size offered, then next until it stops.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import DataTable from '@/components/common/DataTable.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import AuditLogView from '../AuditLogView.vue'
import { PageBarStub } from './accountsViewStubs'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'

const { auditList } = vi.hoisted(() => ({ auditList: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { audit: { list: auditList, clear: vi.fn() } } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn() }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }) }
})

const API_CAP = 200
const TOTAL = API_CAP + 85
const ALL = Array.from({ length: TOTAL }, (_, i) => ({ id: i + 1, created_at: '2026-11-30T00:00:00Z', method: 'POST', path: `/tok-${i + 1}`, action: 'a', status_code: 200, success: true }))
const serve = servePages(ALL, API_CAP)

beforeEach(() => {
  offerSitePageSizes()
  auditList.mockImplementation(async (params: { page: number; page_size: number }) => serve(params.page, params.page_size))
})
afterEach(() => {
  auditList.mockReset()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('audit log under the API cap (review 11, G3 #1)', () => {
  it('separates actor, action and HTTP fields, preserving column choices across mounts', async () => {
    const options = { global: { stubs: {
      AppLayout: { template: '<div><slot /></div>' }, PageBar: PageBarStub,
      TablePageLayout: { template: '<div><slot name="table" /></div>' },
      AuditLogDrawer: true, BaseDialog: true, ConfirmDialog: true, Pagination: true,
    } } }
    let wrapper = mount(AuditLogView, options)
    await flushPromises()
    const keys = () => wrapper.getComponent(DataTable).props('columns').map(column => column.key)
    expect(keys()).toEqual(['created_at', 'actor_email', 'actor_role', 'action', 'status_code', 'latency_ms', 'client_ip', 'actions'])
    expect(wrapper.getComponent(DataTable).props('columns').find(column => column.key === 'latency_ms')?.align).toBe('right')
    const settings = wrapper.getComponent(ListColumnSettings)
    for (const key of ['auth_method', 'method', 'path']) settings.vm.$emit('toggle', key)
    await flushPromises()
    wrapper.unmount()
    wrapper = mount(AuditLogView, options)
    await flushPromises()
    expect(keys()).toEqual(['created_at', 'actor_email', 'actor_role', 'auth_method', 'action', 'method', 'path', 'status_code', 'latency_ms', 'client_ip', 'actions'])
    expect(wrapper.get('[data-test="audit-action"]').text()).toBe('a')
    expect(wrapper.get('[data-test="audit-path"]').text()).toBe('/tok-1')
    wrapper.getComponent(ListColumnSettings).vm.$emit('reset')
    wrapper.unmount()
  })

  it('reaches the last entry from the real pager after picking its largest page size', async () => {
    const wrapper = mount(AuditLogView, {
      attachTo: document.body,
      global: { stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: { template: '<div><slot name="table" /><slot name="pagination" /></div>' },
        // Rows written out in full (the real table windows a page above 100 rows).
        DataTable: { props: ['data'], template: '<div class="rows"><div v-for="row in data" :key="row.id">{{ row.path }}</div></div>' },
        BaseDialog: true, ConfirmDialog: true,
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
    expect(auditList).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: API_CAP }))
    wrapper.unmount()
  })
})
