import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import zh from '@/i18n/locales/zh/dashboard'
import MonitorDrawer from '@/components/admin/monitor/drawer/MonitorDrawer.vue'
import ChannelMonitorView from '@/views/admin/ChannelMonitorView.vue'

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
const EMPTY = zh.monitorCommon.latencyEmpty
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => (key === 'monitorCommon.latencyEmpty' ? EMPTY : key) }),
}))

afterEach(() => listMonitors.mockReset())

const HUE = /(^|:)text-\(--(ok|warn|err)-(ink|display)\)$/
const hues = (w: { classes(): string[]; findAll(s: string): Array<{ classes(): string[] }> }) =>
  [w, ...w.findAll('*')].flatMap((e) => e.classes()).filter((c) => HUE.test(c))

/** Never checked: the backend's empty state with 0 availability and no latency. */
function monitor(overrides: Partial<ChannelMonitor> = {}): ChannelMonitor {
  return {
    id: 42, name: 'fresh', provider: 'openai', api_mode: 'chat_completions', endpoint: 'https://api.example.com', api_key_masked: 'sk-t***',
    primary_model: 'gpt-5.5', extra_models: [], group_name: '', enabled: true, interval_seconds: 60, jitter_seconds: 0, last_checked_at: null,
    created_by: 1, created_at: '2026-11-29T00:00:00Z', updated_at: '2026-11-29T00:00:00Z', primary_status: '', primary_latency_ms: null,
    availability_7d: 0, extra_models_status: [], template_id: null, extra_headers: {}, body_override_mode: 'off', body_override: null,
    check_mode: 'probe', account_id: null, ...overrides,
  } as ChannelMonitor
}

const DataTableStub = defineComponent({
  props: { data: { type: Array, default: () => [] } },
  template: `<div><div v-for="row in data" :key="row.id" class="row">
    <div class="avail"><slot name="cell-availability_7d" :row="row" /></div>
    <div class="latency"><slot name="cell-latency" :row="row" /></div>
  </div></div>`,
})

async function listRow(row: ChannelMonitor) {
  listMonitors.mockResolvedValue({ items: [row], total: 1, page: 1, page_size: 20, pages: 1 })
  const wrapper = mount(ChannelMonitorView, {
    global: {
      stubs: {
        AppLayout: { template: '<main><slot /></main>' },
        TablePageLayout: { template: '<section><slot name="table" /></section>' },
        DataTable: DataTableStub,
        MonitorFiltersBar: true, Pagination: true, ConfirmDialog: true, EmptyState: true, HelpTooltip: true, Toggle: true,
        MonitorFormDialog: true, MonitorTemplateManagerDialog: true, MonitorRunResultDialog: true, MonitorPrimaryModelCell: true, MonitorDrawer: true,
      },
    },
  })
  await flushPromises()
  return wrapper
}

const drawer = (m: ChannelMonitor) =>
  mount(MonitorDrawer, {
    props: { open: true, monitor: m, ids: [m.id], canManage: true, canSeeEndpoint: false, running: false, duplicating: false },
    global: { stubs: { UiDrawer: { props: ['open'], template: '<div v-if="open"><slot name="header" /><slot /></div>' }, MonitorQuotaView: true } },
  })

describe('admin channel monitor: a never-checked monitor reads no availability, as on the user cards', () => {
  it('writes the list’s availability and latency as the empty mark in the quiet ink', async () => {
    const wrapper = await listRow(monitor())
    for (const cell of [wrapper.get('.avail'), wrapper.get('.latency')]) {
      expect(cell.text()).toBe('—')
      expect(hues(cell)).toEqual([])
      // Both empty marks in the one quiet ink the cards and the detail use (readingInk).
      expect(cell.get('.ld-num').classes()).toContain('is-none')
    }
    wrapper.unmount()
  })

  it('keeps a failed monitor’s real 0% red in the list', async () => {
    const wrapper = await listRow(monitor({ primary_status: 'failed' }))
    expect(wrapper.get('.avail').text()).toBe('0.00%')
    expect(hues(wrapper.get('.avail'))).toContain('text-(--err-ink)')
    wrapper.unmount()
  })

  // Round 11, third wave: the drawer's head is the user card's shared readings (large figures in the display colours)
  it('writes the drawer head the same way', () => {
    const head = drawer(monitor()).get('[data-test="monitor-drawer-head"]')
    const availability = head.get('[data-testid="monitor-availability"]')
    const latency = head.get('[data-testid="monitor-latency"]')
    expect(availability.text()).toBe('—')
    expect(latency.text()).toBe('—')
    expect(hues(availability)).toEqual([])
    for (const fig of [availability, latency]) expect(fig.classes()).toContain('is-none')
    // Round 17 (the owner, 「丙」): the availability is plain everywhere in the V1 status UI — a failed monitor's too
    const failed = drawer(monitor({ primary_status: 'failed' })).get('[data-test="monitor-drawer-head"] [data-testid="monitor-availability"]')
    expect(hues(failed)).toEqual([])
    expect(failed.text()).toBe('0.00%')
  })
})
