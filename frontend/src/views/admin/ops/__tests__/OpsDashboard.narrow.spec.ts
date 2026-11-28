import { flushPromises, shallowMount } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import OpsDashboard from '../OpsDashboard.vue'
import PageBar from '@/components/layout/PageBar.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import OpsSettingsDialog from '../components/OpsSettingsDialog.vue'
import type { MenuItem } from '@/components/ui/types'

const { ops, media } = vi.hoisted(() => ({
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
  /** What the two width queries answer: below 1280, below 768 */
  media: { narrow: false, phone: false }
}))
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useMediaQuery: (q: string) => ref(q.includes('1279') ? media.narrow : q.includes('767') ? media.phone : false)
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

async function mountAt(narrow: boolean, phone: boolean) {
  media.narrow = narrow
  media.phone = phone
  ops.getAdvancedSettings.mockResolvedValue({ display_alert_events: false, display_openai_token_stats: false, auto_refresh_enabled: false, auto_refresh_interval_seconds: 30 })
  ops.getDashboardSnapshotV2.mockResolvedValue({ overview: null, throughput_trend: { bucket: '1m', points: [] }, error_trend: { bucket: '1m', points: [] } })
  for (const name of ['getThroughputTrend', 'getLatencyHistogram', 'getErrorTrend', 'getErrorDistribution', 'getMetricThresholds'] as const) ops[name].mockResolvedValue(null)
  const wrapper = shallowMount(OpsDashboard, { global: { stubs: { AppLayout: { template: '<div><slot /></div>' } } } })
  await flushPromises()
  return wrapper
}

const keys = (items: MenuItem[]) => items.map((i) => i.key)

describe('OpsDashboard bar by width', () => {
  it('keeps the range, filter and actions in the bar from 1280 up', async () => {
    const wrapper = await mountAt(false, false)
    expect(wrapper.find('.ops-mbar').exists()).toBe(false)
    expect(wrapper.findComponent(UiMenu).exists()).toBe(false)
    expect(wrapper.findComponent(PageBar).props('autoRefresh')).toBe(false)
    wrapper.unmount()
  })

  it('below 1280 moves them to the tool row; the bar keeps refresh and auto-refresh', async () => {
    const wrapper = await mountAt(true, false)
    expect(wrapper.find('.ops-mbar').exists()).toBe(true)
    expect(wrapper.find('[data-od-id="ops-range"]').exists()).toBe(true)
    expect(wrapper.find('[data-od-id="ops-refresh"]').exists()).toBe(false)
    expect(wrapper.findComponent(PageBar).props('autoRefresh')).toBe(false)
    expect(keys(wrapper.findComponent(UiMenu).props('items'))).toEqual(['rules', 'settings', 'fullscreen'])
    wrapper.unmount()
  })

  it('on a phone the tool row refreshes and its menu switches auto-refresh and opens the rules and settings', async () => {
    const wrapper = await mountAt(true, true)
    expect(wrapper.findComponent(PageBar).props('autoRefresh')).toBeUndefined()
    expect(wrapper.find('[data-od-id="ops-refresh"]').exists()).toBe(true)

    const menu = () => wrapper.findComponent(UiMenu)
    expect(keys(menu().props('items'))).toEqual(['auto', 'rules', 'settings', 'fullscreen'])
    expect(menu().props('items')[0].checked).toBe(false)
    menu().vm.$emit('select', { key: 'auto', label: '' })
    await flushPromises()
    expect(menu().props('items')[0].checked).toBe(true)

    const rules = () => wrapper.findAllComponents(BaseDialog).find((d) => d.props('title') === 'admin.ops.alertRules.title')!
    expect(rules().props('show')).toBe(false)
    menu().vm.$emit('select', { key: 'rules', label: '' })
    await flushPromises()
    expect(rules().props('show')).toBe(true)

    menu().vm.$emit('select', { key: 'settings', label: '' })
    await flushPromises()
    expect(wrapper.findComponent(OpsSettingsDialog).props('show')).toBe(true)
    wrapper.unmount()
  })
})
