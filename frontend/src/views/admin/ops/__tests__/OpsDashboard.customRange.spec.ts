import { flushPromises, shallowMount } from '@vue/test-utils'
import { reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import OpsDashboard from '../OpsDashboard.vue'
import OpsCustomRangePopover from '../components/OpsCustomRangePopover.vue'
import OpsFilterPopover from '../components/OpsFilterPopover.vue'
import OpsRequestDetailsModal from '../components/OpsRequestDetailsModal.vue'
import OpsThroughputCell from '../components/OpsThroughputCell.vue'

const { ops, route, groups } = vi.hoisted(() => ({
  ops: {
    getAdvancedSettings: vi.fn(),
    getDashboardSnapshotV2: vi.fn(),
    getThroughputTrend: vi.fn(),
    getLatencyHistogram: vi.fn(),
    getErrorTrend: vi.fn(),
    getErrorDistribution: vi.fn(),
    getDashboardOverview: vi.fn(),
    getMetricThresholds: vi.fn()
  },
  route: { query: {} as Record<string, string> },
  groups: vi.fn()
}))
vi.mock('vue-router', () => ({ useRoute: () => reactive(route), useRouter: () => ({ replace: vi.fn().mockResolvedValue(undefined) }) }))
vi.mock('@/api/admin/ops', () => ({ opsAPI: ops, default: ops }))
vi.mock('@/api', () => ({ adminAPI: { groups: { getAll: groups } } }))
vi.mock('@/stores', () => ({
  useAppStore: () => ({ showError: vi.fn() }),
  useAdminSettingsStore: () => ({ opsMonitoringEnabled: true, opsQueryModeDefault: 'auto', fetch: vi.fn().mockResolvedValue(undefined) })
}))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

const overview = {
  start_time: '2026-11-10T23:00:00Z',
  end_time: '2026-11-11T00:00:00Z',
  platform: '',
  request_count_total: 10,
  business_limited_count: 0,
  error_count_total: 1,
  error_count_sla: 1,
  success_count: 9,
  request_count_sla: 10
}

function mountBoard() {
  ops.getAdvancedSettings.mockResolvedValue({ display_alert_events: false, display_openai_token_stats: false, auto_refresh_enabled: false, auto_refresh_interval_seconds: 30 })
  ops.getDashboardSnapshotV2.mockResolvedValue({ overview, throughput_trend: { bucket: '1m', points: [], by_platform: [{ platform: 'openai', request_count: 4, token_consumed: 10 }] }, error_trend: { bucket: '1m', points: [] } })
  for (const name of ['getThroughputTrend', 'getLatencyHistogram', 'getErrorTrend', 'getErrorDistribution', 'getMetricThresholds'] as const) ops[name].mockResolvedValue(null)
  groups.mockResolvedValue([{ id: 7, name: 'G7', platform: 'anthropic' }])
  return shallowMount(OpsDashboard, { global: { stubs: { AppLayout: { template: '<div><slot /></div>' } } } })
}

describe('OpsDashboard board', () => {
  // Item 1 of the first observe-fe review: a past window picked as a custom range (7 days, then 30) loads the board
  // for that window each time, and the request details get the same start and end, not the last hour.
  it('reloads on another custom window and hands the same start and end to the request details', async () => {
    const wrapper = mountBoard()
    await flushPromises()
    const windows = [
      { start: '2026-11-04T00:00:00.000Z', end: '2026-11-11T00:00:00.000Z' },
      { start: '2026-10-12T00:00:00.000Z', end: '2026-11-11T00:00:00.000Z' }
    ]
    for (const window of windows) {
      wrapper.findComponent(OpsCustomRangePopover).vm.$emit('apply', window.start, window.end)
      await flushPromises()
      expect(ops.getDashboardSnapshotV2).toHaveBeenLastCalledWith(expect.objectContaining({ start_time: window.start, end_time: window.end }), expect.anything())
      const modal = wrapper.findComponent(OpsRequestDetailsModal)
      expect(modal.props('timeRange')).toBe('custom')
      expect(modal.props('customStartTime')).toBe(window.start)
      expect(modal.props('customEndTime')).toBe(window.end)
    }
    wrapper.unmount()
  })

  it('filters by the platform and group picked in the popover or from the throughput split', async () => {
    const wrapper = mountBoard()
    await flushPromises()
    wrapper.findComponent(OpsFilterPopover).vm.$emit('pick', { platform: 'anthropic', groupId: 7 })
    await flushPromises()
    expect(ops.getDashboardSnapshotV2).toHaveBeenLastCalledWith(expect.objectContaining({ platform: 'anthropic', group_id: 7 }), expect.anything())
    wrapper.findComponent(OpsThroughputCell).vm.$emit('selectPlatform', 'openai')
    await flushPromises()
    const last = ops.getDashboardSnapshotV2.mock.calls.at(-1)?.[0]
    expect(last).toMatchObject({ platform: 'openai' })
    expect(last.group_id).toBeUndefined()
    wrapper.unmount()
  })

  it('joins the throughput and error buckets by start into SLA and error rate rows', async () => {
    ops.getDashboardSnapshotV2.mockReset()
    const wrapper = mountBoard()
    ops.getDashboardSnapshotV2.mockResolvedValue({
      overview,
      throughput_trend: { bucket: '1m', points: [
        { bucket_start: '2026-11-10T23:58:00Z', request_count: 10, token_consumed: 5, qps: 0.2, tps: 1 },
        { bucket_start: '2026-11-10T23:59:00Z', request_count: 2, token_consumed: 5, qps: 0, tps: 0 }
      ] },
      error_trend: { bucket: '1m', points: [
        { bucket_start: '2026-11-10T23:58:00Z', error_count_total: 2, business_limited_count: 2, error_count_sla: 0 },
        { bucket_start: '2026-11-10T23:59:00Z', error_count_total: 2, business_limited_count: 2, error_count_sla: 0 }
      ] }
    })
    await flushPromises()
    wrapper.findComponent(OpsFilterPopover).vm.$emit('pick', { platform: 'openai', groupId: null })
    await flushPromises()
    const rows = wrapper.findComponent(OpsThroughputCell).props('rows') as Array<{ sla: number | null; err: number | null }>
    // D = 10 − 2 = 8: SLA = (10 − 2) / 8, error rate 0; the second bucket has nothing to count (D = 0) and breaks.
    expect(rows.map((r) => [r.sla, r.err])).toEqual([[100, 0], [null, null]])
    wrapper.unmount()
  })
})
