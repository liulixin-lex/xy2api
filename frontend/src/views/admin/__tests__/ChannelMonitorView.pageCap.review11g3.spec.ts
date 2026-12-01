// Review 11, G3 #1: the monitor list API serves at most 100 a page (channel_monitor_handler List). Picking the site's
// largest size asked for more, got 100 back and still counted the larger size a page: the rows after the 100th out of
// reach. Through the real pager and its real select: the largest size offered, then next until it stops.
import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import ChannelMonitorView from '@/views/admin/ChannelMonitorView.vue'
import { clearSitePageSizes, offerSitePageSizes, pickLargestPageSize, servePages, tokensIn, walkToLastPage } from '@/__tests__/helpers/pagerWalk'

const { listMonitors } = vi.hoisted(() => ({ listMonitors: vi.fn() }))
vi.mock('@/utils/featureFlags', () => ({
  isChannelMonitorV1Mode: () => true,
  isChannelMonitorV2Mode: () => false,
  getChannelMonitorMode: () => 'v1' as const,
}))
vi.mock('@/features/channel-monitor-v2/MonitorSettingsPanel.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/api/admin', () => ({
  adminAPI: { channelMonitor: { list: listMonitors, duplicate: vi.fn(), update: vi.fn(), runNow: vi.fn(), del: vi.fn() } },
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh' } }),
}))

const API_CAP = 100
const TOTAL = API_CAP + 85
const monitor = (n: number) => ({ id: n, name: `tok-${n}`, provider: 'openai', primary_model: 'm', enabled: true, extra_models_status: [] }) as unknown as ChannelMonitor
const ALL = Array.from({ length: TOTAL }, (_, i) => monitor(i + 1))
const serve = servePages(ALL, API_CAP)

const DataTableStub = defineComponent({
  props: { data: { type: Array, default: () => [] } },
  template: '<div class="rows"><div v-for="row in data" :key="row.id" class="row">{{ row.name }}</div></div>',
})

beforeEach(() => {
  offerSitePageSizes()
  listMonitors.mockImplementation(async (params: { page: number; page_size: number }) => serve(params.page, params.page_size))
})
afterEach(() => {
  listMonitors.mockReset()
  clearSitePageSizes()
  document.body.innerHTML = ''
})

describe('admin channel monitors page under the API cap (review 11, G3 #1)', () => {
  it('reaches the last monitor from the real pager after picking its largest page size', async () => {
    const wrapper = mount(ChannelMonitorView, {
      attachTo: document.body,
      global: {
        stubs: {
          AppLayout: { template: '<main><slot /></main>' },
          TablePageLayout: { template: '<section><slot name="table" /><slot name="pagination" /></section>' },
          DataTable: DataTableStub,
          MonitorFiltersBar: true, ConfirmDialog: true, EmptyState: true, HelpTooltip: true, Toggle: true,
          MonitorFormDialog: true, MonitorTemplateManagerDialog: true, MonitorRunResultDialog: true, MonitorPrimaryModelCell: true, MonitorDrawer: true,
        },
      },
    })
    await flushPromises()

    const picked = await pickLargestPageSize(wrapper.element)
    const { seen, pages, last } = await walkToLastPage(() => wrapper.element, () => tokensIn(wrapper.find('.rows').text()))
    // Every record, the last among them, by the second page.
    expect(seen.size).toBe(TOTAL)
    expect(last).toContain(String(TOTAL))
    expect(last).toHaveLength(TOTAL - API_CAP)
    expect(pages).toBe(2)
    // The largest size offered is the API's cap, and no request asks for more.
    expect(picked).toBe(API_CAP)
    expect(listMonitors).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: API_CAP }), expect.anything())
    wrapper.unmount()
  })
})
