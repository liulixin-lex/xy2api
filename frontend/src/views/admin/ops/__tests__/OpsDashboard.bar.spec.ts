import { flushPromises, shallowMount } from '@vue/test-utils'
import { reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import OpsDashboard from '../OpsDashboard.vue'

const { ops } = vi.hoisted(() => ({
  ops: {
    getAdvancedSettings: vi.fn(),
    getDashboardSnapshotV2: vi.fn(),
    getThroughputTrend: vi.fn(),
    getLatencyHistogram: vi.fn(),
    getErrorTrend: vi.fn(),
    getErrorDistribution: vi.fn(),
    getDashboardOverview: vi.fn(),
    getMetricThresholds: vi.fn()
  }
}))
vi.mock('vue-router', () => ({ useRoute: () => reactive({ query: {} }), useRouter: () => ({ replace: vi.fn().mockResolvedValue(undefined) }) }))
vi.mock('@/api/admin/ops', () => ({ opsAPI: ops, default: ops }))
vi.mock('@/api', () => ({ adminAPI: { groups: { getAll: vi.fn().mockResolvedValue([]) } } }))
vi.mock('@/stores', () => ({
  useAppStore: () => ({ showError: vi.fn() }),
  useAdminSettingsStore: () => ({ opsMonitoringEnabled: true, opsQueryModeDefault: 'auto', fetch: vi.fn().mockResolvedValue(undefined) })
}))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

async function mountPage() {
  ops.getAdvancedSettings.mockResolvedValue({ display_alert_events: false, display_openai_token_stats: false, auto_refresh_enabled: false, auto_refresh_interval_seconds: 30 })
  ops.getDashboardSnapshotV2.mockResolvedValue({ overview: null, throughput_trend: { bucket: '1m', points: [] }, error_trend: { bucket: '1m', points: [] } })
  for (const name of ['getThroughputTrend', 'getLatencyHistogram', 'getErrorTrend', 'getErrorDistribution', 'getMetricThresholds'] as const) ops[name].mockResolvedValue(null)
  const wrapper = shallowMount(OpsDashboard, {
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        // the bar's slots rendered in place
        PageBar: { name: 'PageBar', props: ['autoRefresh', 'stamp'], template: '<div><slot name="scope" /><slot name="filters" /><slot name="actions" /></div>' }
      }
    }
  })
  await flushPromises()
  return wrapper
}

describe('OpsDashboard bar', () => {
  // The shell folds the bar on a phone and wraps it on a narrow desktop: the page hands it everything at every width.
  it('puts the range, filter and actions in the bar, with no tool row of its own', async () => {
    const wrapper = await mountPage()
    const bar = wrapper.findComponent({ name: 'PageBar' })
    expect(bar.props('autoRefresh')).toBe(false)
    expect(wrapper.find('.ops-mbar').exists()).toBe(false)
    expect(wrapper.find('[data-od-id="ops-range"]').exists()).toBe(true)
    expect(wrapper.find('[data-od-id="ops-alert-rules"]').exists()).toBe(true)
    expect(wrapper.find('[data-od-id="ops-settings"]').exists()).toBe(true)
    expect(wrapper.find('[data-od-id="ops-fullscreen"]').exists()).toBe(true)
    // the filter stays on the phone's folded bar
    expect(wrapper.get('[data-od-id="ops-filter"]').attributes()).toHaveProperty('data-bar-keep')
    wrapper.unmount()
  })
})
