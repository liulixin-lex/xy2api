import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import ChannelMonitorView from '@/views/admin/ChannelMonitorView.vue'

// P2-7(d)：provider 徽章旁并列 check_mode 徽章，三种检测模式一眼可分
// （quota 系 = 账号配额数据源，probe = 纯探活）。

const { listMonitors } = vi.hoisted(() => ({ listMonitors: vi.fn() }))

vi.mock('@/utils/featureFlags', () => ({
  isChannelMonitorV1Mode: () => true,
  isChannelMonitorV2Mode: () => false,
  getChannelMonitorMode: () => 'v1' as const,
}))

vi.mock('@/features/channel-monitor-v2/MonitorSettingsPanel.vue', () => ({
  default: { name: 'MonitorSettingsPanel', template: '<div data-testid="v2-settings" />' },
}))

vi.mock('@/api/admin', () => ({
  adminAPI: {
    channelMonitor: {
      list: listMonitors,
      duplicate: vi.fn(),
      update: vi.fn(),
      runNow: vi.fn(),
      del: vi.fn(),
    },
  },
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key }),
  }
})

const AppLayoutStub = defineComponent({
  template: '<main><slot /></main>',
})

const TablePageLayoutStub = defineComponent({
  template: '<section><slot name="filters" /><slot name="table" /><slot name="pagination" /></section>',
})

// Renders every column's cell slot (round 18: one field a column), so each cell can be read on its own.
const DataTableStub = defineComponent({
  props: {
    data: { type: Array, default: () => [] },
    columns: { type: Array, default: () => [] },
    loading: { type: Boolean, default: false },
  },
  template: '<div><div v-for="row in data" :key="row.id" class="row"><div v-for="col in columns" :key="col.key" :class="`cell-${col.key}`" :data-align="col.align || \'\'"><slot :name="`cell-${col.key}`" :row="row" :value="row[col.key]" /></div></div></div>',
})

function makeMonitor(overrides: Partial<ChannelMonitor> = {}): ChannelMonitor {
  return {
    id: 42,
    name: 'primary',
    provider: 'openai',
    api_mode: 'chat_completions',
    endpoint: 'https://api.example.com',
    api_key_masked: 'sk-t***',
    primary_model: 'gpt-4o-mini',
    extra_models: [],
    group_name: '',
    enabled: true,
    interval_seconds: 60,
    jitter_seconds: 0,
    last_checked_at: null,
    created_by: 1,
    created_at: '2026-07-16T00:00:00Z',
    updated_at: '2026-07-16T00:00:00Z',
    primary_status: '',
    primary_latency_ms: null,
    availability_7d: 0,
    extra_models_status: [],
    template_id: null,
    extra_headers: {},
    body_override_mode: 'off',
    body_override: null,
    check_mode: 'probe',
    account_id: null,
    ...overrides,
  }
}

function mountView() {
  return mount(ChannelMonitorView, {
    global: {
      stubs: {
        AppLayout: AppLayoutStub,
        TablePageLayout: TablePageLayoutStub,
        DataTable: DataTableStub,
        MonitorFiltersBar: true,
        Pagination: true,
        ConfirmDialog: true,
        EmptyState: true,
        HelpTooltip: true,
        Toggle: true,
        MonitorFormDialog: true,
        MonitorTemplateManagerDialog: true,
        MonitorRunResultDialog: true,
        MonitorPrimaryModelCell: true,
        teleport: true,
      },
    },
  })
}

describe('ChannelMonitorView check-mode badge', () => {
  beforeEach(() => {
    localStorage.clear()
    listMonitors.mockReset()
  })

  /*
   * P2-7(d) said the check mode reads next to the provider. Round 18 (G1): one field a column — the provider cell holds the
   * provider alone, and the check mode is a column of its own, optional (hidden until shown from the columns button).
   */
  it.each([
    ['quota', 'monitorCommon.checkMode.quota'],
    ['quota_probe', 'monitorCommon.checkMode.quota_probe'],
    ['probe', 'monitorCommon.checkMode.probe'],
  ] as const)('reads the %s mode in its own column, the provider alone in its cell', async (mode, label) => {
    localStorage.setItem('channel-monitor-hidden-columns', '[]')
    listMonitors.mockResolvedValue({
      items: [makeMonitor({ check_mode: mode })],
      total: 1,
      page: 1,
      page_size: 20,
      pages: 1,
    })
    const wrapper = mountView()
    await flushPromises()

    const provider = wrapper.get('.cell-provider')
    expect(provider.text()).toBe('monitorCommon.providers.openai')

    // The mode reads as words (no colour chip): a quota mode in the info ink, a probe quiet.
    const modeWord = wrapper.get('.cell-check_mode .cm-mode')
    expect(modeWord.text()).toBe(label)
    expect(modeWord.attributes('data-mode')).toBe(mode)
    expect(modeWord.classes().includes('is-quota')).toBe(mode !== 'probe')
    wrapper.unmount()
  })
})

describe('ChannelMonitorView V1 list columns (round 18)', () => {
  beforeEach(() => {
    localStorage.clear()
    listMonitors.mockReset()
    listMonitors.mockResolvedValue({
      items: [makeMonitor({
        name: 'Anthropic 官方主线',
        group_name: 'GPT-企业专线（不降智）',
        primary_status: 'degraded',
        extra_models: ['a', 'b'],
        extra_models_status: [{ model: 'a', status: 'operational', latency_ms: 812 }, { model: 'b', status: 'failed', latency_ms: null }],
        api_key_decrypt_failed: true,
      })],
      total: 1,
      page: 1,
      page_size: 20,
      pages: 1,
    })
  })

  const keys = (wrapper: ReturnType<typeof mountView>) => wrapper.findAll('.row > div').map((d) => d.classes()[0].replace('cell-', ''))

  it('shows one field a column by default; the key, check mode and quota are optional', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(keys(wrapper)).toEqual(['name', 'group', 'provider', 'primary_model', 'primary_status', 'extra_models', 'availability_7d', 'latency', 'enabled', 'actions'])
    expect(wrapper.get('.cell-name').text()).toBe('Anthropic 官方主线')
    expect(wrapper.get('.cell-group').text()).toBe('GPT-企业专线（不降智）')
    // The group name never breaks inside a word or bracket (BreakText name).
    expect(wrapper.get('.cell-group .bt').classes()).toContain('bt--name')
    // The figures right-aligned (G3).
    for (const key of ['extra_models', 'availability_7d', 'latency']) expect(wrapper.get(`.cell-${key}`).attributes('data-align')).toBe('right')
    wrapper.unmount()
  })

  it('shows the optional columns once chosen, and remembers the choice', async () => {
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-test="monitor-columns"]').trigger('click')
    await flushPromises()
    for (const key of ['key', 'check_mode', 'quota']) await wrapper.get(`[data-test="group-column-${key}"]`).trigger('click')
    await flushPromises()
    expect(keys(wrapper)).toEqual(['name', 'group', 'key', 'provider', 'check_mode', 'primary_model', 'primary_status', 'extra_models', 'quota', 'availability_7d', 'latency', 'enabled', 'actions'])
    expect(wrapper.get('.cell-key [data-test="monitor-key-failed"]').text()).toBe('admin.monitorDesk.keyUnavailable')
    expect(JSON.parse(localStorage.getItem('channel-monitor-hidden-columns') || 'null')).toEqual([])
    wrapper.unmount()
  })
})
