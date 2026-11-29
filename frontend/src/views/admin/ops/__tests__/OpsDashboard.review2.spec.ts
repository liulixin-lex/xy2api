import { flushPromises, shallowMount } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import OpsDashboard from '../OpsDashboard.vue'
import OpsThroughputCell from '../components/OpsThroughputCell.vue'
import OpsRequestDetailsModal from '../components/OpsRequestDetailsModal.vue'
import OpsErrorDetailModal from '../components/OpsErrorDetailModal.vue'
import OpsCodeErrorsDrawer from '../components/OpsCodeErrorsDrawer.vue'
import OpsSettingsDialog from '../components/OpsSettingsDialog.vue'
import OpsCustomRangePopover from '../components/OpsCustomRangePopover.vue'
import OpsResilienceCard from '../components/OpsResilienceCard.vue'
import OpsUndeliveredTable from '../components/OpsUndeliveredTable.vue'
import OpsConcurrencyCard from '../components/OpsConcurrencyCard.vue'
import OpsKpiBand from '../components/OpsKpiBand.vue'
import OpsSystemLogTable from '../components/OpsSystemLogTable.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'

const { ops, media, route, settings, replace } = vi.hoisted(() => ({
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
  media: { narrow: false, phone: false },
  route: { query: {} as Record<string, string> },
  settings: { enabled: true, fetch: null as null | (() => Promise<void>) },
  replace: vi.fn()
}))
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useMediaQuery: (q: string) => ref(q.includes('1279') ? media.narrow : q.includes('767') ? media.phone : false)
}))
vi.mock('vue-router', () => ({ useRoute: () => reactive(route), useRouter: () => ({ replace }) }))
vi.mock('@/api/admin/ops', () => ({ opsAPI: ops, default: ops }))
vi.mock('@/api', () => ({ adminAPI: { groups: { getAll: vi.fn().mockResolvedValue([]) } } }))
vi.mock('@/stores', () => ({
  useAppStore: () => ({ showError: vi.fn() }),
  useAdminSettingsStore: () => ({
    get opsMonitoringEnabled() { return settings.enabled },
    opsQueryModeDefault: 'auto',
    fetch: () => (settings.fetch ? settings.fetch() : Promise.resolve())
  })
}))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

function prime() {
  replace.mockReset().mockResolvedValue(undefined)
  Object.values(ops).forEach((f) => f.mockReset())
  ops.getAdvancedSettings.mockResolvedValue({ display_alert_events: false, display_openai_token_stats: false, auto_refresh_enabled: false, auto_refresh_interval_seconds: 30 })
  ops.getDashboardSnapshotV2.mockResolvedValue({ overview: null, throughput_trend: { bucket: '1m', points: [] }, error_trend: { bucket: '1m', points: [] } })
  for (const name of ['getThroughputTrend', 'getLatencyHistogram', 'getErrorTrend', 'getErrorDistribution', 'getMetricThresholds'] as const) ops[name].mockResolvedValue(null)
}
const stubs = { AppLayout: { template: '<div><slot /></div>' } }
afterEach(() => {
  route.query = {}
  media.narrow = false
  media.phone = false
  settings.enabled = true
  settings.fetch = null
})

/* Review item 13: in fullscreen the board's read-only details open; settings and rules stay with the bar. */
describe('ops fullscreen details', () => {
  it('opens the request details from the throughput cell and an error from the status-code drawer in fullscreen', async () => {
    prime()
    route.query = { fullscreen: '1' }
    const w = shallowMount(OpsDashboard, { global: { stubs } })
    await flushPromises()
    expect(w.find('.ops-full').exists()).toBe(true)
    expect(w.findComponent(OpsSettingsDialog).exists()).toBe(false)
    w.findComponent(OpsThroughputCell).vm.$emit('openDetails')
    await flushPromises()
    expect(w.findComponent(OpsRequestDetailsModal).props('modelValue')).toBe(true)
    w.findComponent(OpsCodeErrorsDrawer).vm.$emit('open-error', 42)
    await flushPromises()
    expect(w.findComponent(OpsErrorDetailModal).props('show')).toBe(true)
    expect(w.findComponent(OpsErrorDetailModal).props('errorId')).toBe(42)
    // Esc closes the dialog's own layer; it does not also leave fullscreen, whether the layer is still open
    // or has already closed itself and marked the key handled.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(replace).not.toHaveBeenCalled()
    w.findComponent(OpsErrorDetailModal).vm.$emit('update:show', false)
    w.findComponent(OpsRequestDetailsModal).vm.$emit('update:modelValue', false)
    await flushPromises()
    const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    handled.preventDefault()
    window.dispatchEvent(handled)
    expect(replace).not.toHaveBeenCalled()
    // A plain Esc with nothing open leaves fullscreen.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(replace).toHaveBeenCalledWith({ query: {} })
    w.unmount()
  })
})

/* Review item 15: a custom window can be edited again by pressing the chosen "custom" (mouse or keyboard). */
describe('ops custom window', () => {
  it('reopens the window popover when the chosen custom option is pressed again', async () => {
    prime()
    // The range control lives in the bar's scope slot at every width (the phone shell folds the bar, not the page).
    const PageBar = { template: '<div class="page-bar"><slot name="scope" /><slot name="filters" /><slot name="actions" /><slot /></div>' }
    const w = shallowMount(OpsDashboard, { global: { stubs: { ...stubs, UiSegmented, PageBar } } })
    await flushPromises()
    const pop = () => w.findComponent(OpsCustomRangePopover)
    const custom = () => w.get('.page-bar .seg__opt[data-value="custom"]')
    await custom().trigger('click')
    expect(pop().props('open')).toBe(true)
    pop().vm.$emit('apply', '2026-11-04T00:00:00.000Z', '2026-11-11T00:00:00.000Z')
    pop().vm.$emit('update:open', false)
    await flushPromises()
    expect(w.get('.page-bar .seg__opt[data-value="custom"]').attributes('aria-checked')).toBe('true')
    expect(pop().props('open')).toBe(false)
    // A press on the chosen option (a click, or Enter / Space on the focused button) reopens it with the window.
    await custom().trigger('click')
    expect(pop().props('open')).toBe(true)
    expect(pop().props('start')).toBe('2026-11-04T00:00:00.000Z')
    // Pressing another option still just switches.
    pop().vm.$emit('update:open', false)
    await w.get('.page-bar .seg__opt[data-value="1h"]').trigger('click')
    await flushPromises()
    expect(pop().props('open')).toBe(false)
    w.unmount()
  })
})

/* Review item 19: with monitoring off, nothing that reads on its own mounts before the redirect. */
describe('ops board before the settings', () => {
  it('mounts no self-loading card while the settings load, and none at all when monitoring is off', async () => {
    prime()
    let release!: () => void
    settings.fetch = () => new Promise<void>((r) => (release = r))
    settings.enabled = false
    const w = shallowMount(OpsDashboard, { global: { stubs } })
    await flushPromises()
    for (const card of [OpsKpiBand, OpsConcurrencyCard, OpsResilienceCard, OpsUndeliveredTable, OpsSystemLogTable]) {
      expect(w.findComponent(card).exists()).toBe(false)
    }
    expect(w.find('[data-od-id="ops-paper-wait"]').exists()).toBe(true)
    release()
    await flushPromises()
    expect(replace).toHaveBeenCalled()
    expect(w.findComponent(OpsUndeliveredTable).exists()).toBe(false)
    expect(ops.getDashboardSnapshotV2).not.toHaveBeenCalled()
    w.unmount()
  })

  it('mounts the cards once the settings allow the board', async () => {
    prime()
    const w = shallowMount(OpsDashboard, { global: { stubs } })
    await flushPromises()
    expect(w.findComponent(OpsUndeliveredTable).exists()).toBe(true)
    expect(w.find('[data-od-id="ops-paper-wait"]').exists()).toBe(false)
    w.unmount()
  })
})

