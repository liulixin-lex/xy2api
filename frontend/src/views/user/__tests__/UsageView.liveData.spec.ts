const { submitExport } = vi.hoisted(() => ({ submitExport: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/components/usage/UsageExportTasks.vue', async () => {
 const { defineComponent } = await import('vue')
 return { default: defineComponent({ props: ['scope'], setup(_, { expose }) { expose({ create: submitExport }); return {} }, template: '<div />' }) }
})
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import UsageView from '../UsageView.vue'
import InsightRange from '@/components/admin/insight/InsightRange.vue'
import UserUsageInsight from '@/components/user/usage/UserUsageInsight.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
// Round 19: the page's reads pass { signal } (aborted when a newer read or leaving the page replaces them); call
// assertions expect it as the last argument.

const routeState = vi.hoisted(() => ({ query: {} as Record<string, string> }))
vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

const {
  query,
  getStats,
  getDashboardModels,
  getDashboardSnapshotV2,
  listMyErrorRequests,
  list,
  getAvailable,
  showError,
  showWarning,
  showSuccess,
  showInfo,
} = vi.hoisted(() => ({
  query: vi.fn(),
  getStats: vi.fn(),
  getDashboardModels: vi.fn(),
  getDashboardSnapshotV2: vi.fn(),
  listMyErrorRequests: vi.fn(),
  list: vi.fn(),
  getAvailable: vi.fn(),
  showError: vi.fn(),
  showWarning: vi.fn(),
  showSuccess: vi.fn(),
  showInfo: vi.fn(),
}))

const messages: Record<string, string> = {
  'admin.dashboard.timeRange': 'Time range',
  'admin.dashboard.granularity': 'Granularity',
  'admin.dashboard.day': 'Day',
  'admin.dashboard.hour': 'Hour',
  'admin.users.columnSettings': 'Columns',
  'admin.usage.group': 'Group',
  'admin.usage.billingType': 'Billing type',
  'admin.usage.billingMode': 'Billing mode',
  'admin.usage.allTypes': 'All types',
  'admin.usage.allBillingTypes': 'All billing types',
  'admin.usage.billingTypeBalance': 'Balance',
  'admin.usage.billingTypeSubscription': 'Subscription',
  'admin.usage.allBillingModes': 'All billing modes',
  'admin.usage.billingModeToken': 'Token',
  'admin.usage.billingModePerRequest': 'Per request',
  'admin.usage.billingModeImage': 'Image',
  'admin.usage.allGroups': 'All groups',
  'admin.usage.allModels': 'All models',
  'usage.allApiKeys': 'All API Keys',
  'usage.errors.allKeys': 'All API Keys',
  'usage.tabs.usage': 'Usage records',
  'usage.tabs.errors': 'Error records',
  'usage.apiKeyFilter': 'API Key',
  'usage.model': 'Model',
  'usage.type': 'Type',
  'usage.ws': 'WS',
  'usage.stream': 'Stream',
  'usage.sync': 'Sync',
  'usage.compactionFilter': 'Request Kind',
  'usage.allCompactionTypes': 'All Requests',
  'usage.compactionOnly': 'Compaction Only',
  'usage.exporting': 'Exporting',
  'usage.exportCsv': 'Export CSV',
  'usage.failedToLoad': 'Failed to load',
  'usage.noDataToExport': 'No data',
  'usage.preparingExport': 'Preparing export',
  'usage.exportSuccess': 'Export success',
  'usage.exportFailed': 'Export failed',
  'common.refresh': 'Refresh',
  'common.reset': 'Reset',
}

vi.mock('@/api', () => ({
  usageAPI: {
    query,
    getStats,
    getDashboardModels,
    getDashboardSnapshotV2,
    listMyErrorRequests,
  },
  keysAPI: {
    list,
  },
  userGroupsAPI: {
    getAvailable,
  },
}))

const appStoreState = vi.hoisted(() => ({
  cachedPublicSettings: { allow_user_view_error_requests: true } as Record<string, unknown>,
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({
    showError, showWarning, showSuccess, showInfo,
    get cachedPublicSettings() {
      return appStoreState.cachedPublicSettings
    },
  }),
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => messages[key] ?? key,
    }),
  }
})

const simpleStub = { template: '<div><slot /></div>' }
const chartStub = { template: '<div />' }
/** The bar's slots rendered in place (the page's range, chips and actions), as the shell would show them. */
const barStub = { name: 'PageBar', emits: ['update:autoRefresh', 'refresh'], template: '<div><slot name="scope" /><slot name="filters" /><slot name="actions" /></div>' }

const usageLog = {
  id: 1,
  request_id: 'req-user-export',
  actual_cost: 0.092883,
  total_cost: 0.092883,
  rate_multiplier: 1,
  service_tier: 'priority',
  input_cost: 0.020285,
  output_cost: 0.00303,
  cache_creation_cost: 0.000001,
  cache_read_cost: 0.069568,
  input_tokens: 4057,
  output_tokens: 101,
  cache_creation_tokens: 4,
  cache_read_tokens: 278272,
  cache_creation_5m_tokens: 0,
  cache_creation_1h_tokens: 0,
  image_count: 0,
  image_size: null,
  first_token_ms: 12,
  duration_ms: 345,
  created_at: '2026-03-08T00:00:00Z',
  model: 'gpt-5.4',
  reasoning_effort: null,
  ip_address: '203.0.113.10',
  api_key: { name: 'demo-key' },
  billing_mode: 'token',
  request_type: 'sync',
  stream: false,
  native_compaction_v2: false,
}

function mountUsageView(extraStubs: Record<string, unknown> = {}) {
  return mount(UsageView, {
    global: {
      stubs: {

        AppLayout: simpleStub,
        PageBar: barStub,
        UiPopover: simpleStub,
        Pagination: true,
        Select: true,
        Icon: true,
        UsageTable: {
          ...chartStub,
          props: { columns: Array, showCacheHitRate: Boolean, showTokenSpeed: Boolean, showFallbackOrigin: { type: Boolean, default: undefined }, viewer: String, rowOpen: Boolean, data: Array },
          emits: ['open'],
        },
        UserErrorRequestsTable: { ...chartStub, name: 'UserErrorRequestsTable', props: ['rows', 'total', 'loading', 'page'], emits: ['update:page'] },
        UserUsageInsight: { ...chartStub, props: ['filters', 'span', 'range', 'gran'], emits: ['filter'] },
        UserRequestDrawer: { ...chartStub, props: ['row', 'index', 'list'] },
        ...extraStubs,
      },
    },
  })
}

type ErrorAnswer = { items: Array<{ id: number }>; total: number; page: number; page_size: number; pages: number }
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}
const errorPage = (ids: number[], total: number, page: number): ErrorAnswer => ({ items: ids.map((id) => ({ id })), total, page, page_size: 20, pages: Math.ceil(total / 20) })

function seedApi() {
  for (const f of [query, getStats, getDashboardModels, getDashboardSnapshotV2, listMyErrorRequests, list, getAvailable, showError]) f.mockReset()
  query.mockResolvedValue({ items: [usageLog], total: 1, pages: 1 })
  getStats.mockResolvedValue({
    total_requests: 1, total_input_tokens: 10, total_output_tokens: 20, total_cache_tokens: 0, total_tokens: 30,
    total_cost: 0.1, total_actual_cost: 0.08, average_duration_ms: 12, endpoints: [], upstream_endpoints: [], endpoint_paths: []
  })
  getDashboardModels.mockResolvedValue({ models: [] })
  getDashboardSnapshotV2.mockResolvedValue({ generated_at: '2026-05-20T00:00:00Z', trend: [], groups: [] })
  listMyErrorRequests.mockResolvedValue(errorPage([], 0, 1))
  list.mockResolvedValue({ items: [{ id: 1, name: 'demo-key' }], total: 1, page: 1, page_size: 100, pages: 1 })
  getAvailable.mockResolvedValue([{ id: 17, name: 'team' }])
}

async function openErrorsTab(wrapper: ReturnType<typeof mountUsageView>) {
  const tabs = wrapper.findAllComponents(UiSegmented).find((c) => c.attributes('data-testid') === 'usage-detail-tabs')!
  tabs.vm.$emit('update:model-value', 'errors')
  await flushPromises()
}
const errorTable = (wrapper: ReturnType<typeof mountUsageView>) => wrapper.findComponent({ name: 'UserErrorRequestsTable' })

describe('user UsageView · stats bound to the filter', () => {
  beforeEach(seedApi)

  it('drops the previous charge and says the stats failed when the new filter\'s stats cannot be read', async () => {
    const wrapper = mountUsageView({ UserUsageInsight: false, AreaChart: true, FlowList: true, Spark: true })
    await flushPromises()
    const cost = () => wrapper.get('[data-kpi="cost"]').text()
    expect(cost()).toContain('0.08')

    getStats.mockRejectedValueOnce(new Error('stats down'))
    wrapper.findComponent(UserUsageInsight).vm.$emit('filter', { group_id: 17 })
    await flushPromises()

    expect(wrapper.findComponent(UserUsageInsight).props('filters')).toEqual({ model: undefined, group_id: 17 })
    expect(cost()).not.toContain('0.08')
    expect(wrapper.get('[data-kpi="dur"]').text()).toContain('admin.insight.loadFailed')

    getStats.mockResolvedValueOnce({
      total_requests: 4, total_input_tokens: 1, total_output_tokens: 1, total_cache_tokens: 0, total_tokens: 2,
      total_cost: 0.6, total_actual_cost: 0.5, average_duration_ms: 9, endpoints: []
    })
    await wrapper.get('[data-testid="uu-stats-retry"]').trigger('click')
    await flushPromises()

    expect(getStats).toHaveBeenLastCalledWith(expect.objectContaining({ group_id: 17 }), undefined, expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(cost()).toContain('0.5')
    expect(wrapper.find('[data-testid="uu-stats-retry"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('user UsageView · the errors tab', () => {
  beforeEach(seedApi)
  afterEach(() => vi.useRealTimers())

  it('keeps the page asked for last when two error pages answer out of order', async () => {
    listMyErrorRequests.mockResolvedValueOnce(errorPage([1, 2], 40, 1))
    const wrapper = mountUsageView()
    await flushPromises()
    await openErrorsTab(wrapper)
    expect(errorTable(wrapper).props('rows')).toEqual([{ id: 1 }, { id: 2 }])

    const first = deferred<ErrorAnswer>()
    const second = deferred<ErrorAnswer>()
    listMyErrorRequests.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
    errorTable(wrapper).vm.$emit('update:page', 1)
    errorTable(wrapper).vm.$emit('update:page', 2)
    second.resolve(errorPage([21, 22], 41, 2))
    await flushPromises()
    first.resolve(errorPage([1, 2], 40, 1))
    await flushPromises()

    expect(errorTable(wrapper).props('page')).toBe(2)
    expect(errorTable(wrapper).props('rows')).toEqual([{ id: 21 }, { id: 22 }])
    expect(errorTable(wrapper).props('total')).toBe(41)
    expect(errorTable(wrapper).props('loading')).toBe(false)
    wrapper.unmount()
  })

  it('refreshes the error list, not the hidden usage list, on the automatic refresh', async () => {
    // Round 19: the automatic refresh runs on the page's refresh scheduler (one setTimeout, the performance clock), no
    // longer a setInterval.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const wrapper = mountUsageView()
    await flushPromises()
    await openErrorsTab(wrapper)
    wrapper.findComponent({ name: 'PageBar' }).vm.$emit('update:auto-refresh', true)
    await flushPromises()
    query.mockClear()
    listMyErrorRequests.mockClear()
    listMyErrorRequests.mockResolvedValueOnce(errorPage([9], 1, 1))

    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()

    expect(listMyErrorRequests).toHaveBeenCalledTimes(1)
    expect(errorTable(wrapper).props('rows')).toEqual([{ id: 9 }])
    expect(query).not.toHaveBeenCalled()

    // Back on the usage tab, the list the refresh skipped is read again.
    const tabs = wrapper.findAllComponents(UiSegmented).find((c) => c.attributes('data-testid') === 'usage-detail-tabs')!
    tabs.vm.$emit('update:model-value', 'usage')
    await flushPromises()
    expect(query).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})

describe('user UsageView · across midnight', () => {
  beforeEach(seedApi)
  afterEach(() => vi.useRealTimers())

  const lastDates = (fn: typeof query) => {
    const p = fn.mock.calls.at(-1)?.[0] as { start_date?: string; end_date?: string }
    return [p?.start_date, p?.end_date]
  }

  it('moves "today" to the new date on the automatic refresh after midnight', async () => {
    // Round 19: the page's refresh scheduler (one setTimeout, the performance clock), no longer a setInterval.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] })
    vi.setSystemTime(new Date(2026, 4, 20, 23, 59, 50))
    const wrapper = mountUsageView()
    await flushPromises()
    // Round 17: the page opens on the last 24 hours; "today" is picked
    wrapper.findComponent(InsightRange).vm.$emit('update:model-value', 'today')
    await flushPromises()
    expect(lastDates(query)).toEqual(['2026-05-20', '2026-05-20'])
    wrapper.findComponent({ name: 'PageBar' }).vm.$emit('update:auto-refresh', true)
    await flushPromises()

    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()

    expect(new Date().getDate()).toBe(21)
    expect(lastDates(query)).toEqual(['2026-05-21', '2026-05-21'])
    expect(lastDates(getStats)).toEqual(['2026-05-21', '2026-05-21'])
    expect(wrapper.findComponent(UserUsageInsight).props('span')).toEqual({ start: '2026-05-21', end: '2026-05-21' })
    expect(wrapper.findComponent(UserUsageInsight).props('range')).toBe('today')
    expect(wrapper.findComponent(InsightRange).props('max')).toBe('2026-05-21')
    wrapper.unmount()
  })

  it('moves the last 7 days on a manual refresh and when the page shows again; a chosen span stays', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 4, 20, 23, 0))
    const wrapper = mountUsageView()
    await flushPromises()
    wrapper.findComponent(InsightRange).vm.$emit('update:model-value', 'd7')
    await flushPromises()
    expect(lastDates(query)).toEqual(['2026-05-14', '2026-05-20'])

    vi.setSystemTime(new Date(2026, 4, 21, 0, 5))
    wrapper.findComponent({ name: 'PageBar' }).vm.$emit('refresh')
    await flushPromises()
    expect(lastDates(query)).toEqual(['2026-05-15', '2026-05-21'])

    vi.setSystemTime(new Date(2026, 4, 22, 8, 0))
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(lastDates(query)).toEqual(['2026-05-16', '2026-05-22'])

    wrapper.findComponent(InsightRange).vm.$emit('apply-custom', { start: '2026-05-01', end: '2026-05-03' })
    await flushPromises()
    vi.setSystemTime(new Date(2026, 4, 23, 8, 0))
    wrapper.findComponent({ name: 'PageBar' }).vm.$emit('refresh')
    await flushPromises()
    expect(lastDates(query)).toEqual(['2026-05-01', '2026-05-03'])
    wrapper.unmount()
  })
})

// Round 19: the records are a live table in log mode (until round 19 the automatic refresh put a whole new page in).
describe('user UsageView · live records (round 19)', () => {
  beforeEach(seedApi)
  afterEach(() => {
    vi.useRealTimers()
    Reflect.deleteProperty(document, 'hidden')
  })
  const records = (wrapper: ReturnType<typeof mountUsageView>) => wrapper.findComponent({ name: 'UsageTableStub' }).props('data') as Array<{ id: number }>
  const tableStub = { UsageTable: { name: 'UsageTableStub', props: ['data', 'columns', 'loading', 'dimmed'], template: '<div><slot name="above-table" /></div>' } }
  const turnAutoOn = async (wrapper: ReturnType<typeof mountUsageView>) => {
    wrapper.findComponent({ name: 'PageBar' }).vm.$emit('update:auto-refresh', true)
    await flushPromises()
  }

  it('puts a beat\'s new records at the top and keeps the record objects it already shows', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const wrapper = mountUsageView(tableStub)
    await flushPromises()
    const before = records(wrapper)[0]
    await turnAutoOn(wrapper)
    query.mockResolvedValue({ items: [{ ...usageLog, id: 2 }, usageLog], total: 2, pages: 1 })
    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()
    expect(records(wrapper).map((r) => r.id)).toEqual([2, 1])
    expect(records(wrapper)[1]).toBe(before)
    wrapper.unmount()
  })

  it('reading another page, counts the new records instead of moving the rows', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    query.mockResolvedValue({ items: [usageLog], total: 21, pages: 2 })
    const wrapper = mountUsageView(tableStub)
    await flushPromises()
    wrapper.findComponent({ name: 'Pagination' }).vm.$emit('update:page', 2)
    await flushPromises()
    await turnAutoOn(wrapper)
    query.mockResolvedValue({ items: [{ ...usageLog, id: 3 }], total: 22, pages: 2 })
    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()
    expect(records(wrapper).map((r) => r.id)).toEqual([1])
    expect(wrapper.findComponent({ name: 'PendingChangesPill' }).props('count')).toBe(1)
    wrapper.unmount()
  })

  it('asks nothing while auto refresh is off or the tab is hidden, and catches up once when it shows', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    let hidden = false
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    const wrapper = mountUsageView(tableStub)
    await flushPromises()
    query.mockClear()
    getStats.mockClear()
    await vi.advanceTimersByTimeAsync(120_000) // auto refresh is off by default
    expect([query.mock.calls.length, getStats.mock.calls.length]).toEqual([0, 0])

    // Turned on two minutes later: one catch-up (the jobs a few frames apart), then nothing while hidden.
    await turnAutoOn(wrapper)
    await vi.advanceTimersByTimeAsync(1000)
    expect([query.mock.calls.length, getStats.mock.calls.length]).toEqual([1, 1])
    query.mockClear()
    getStats.mockClear()
    hidden = true
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(120_000)
    expect([query.mock.calls.length, getStats.mock.calls.length]).toEqual([0, 0])

    hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect([query.mock.calls.length, getStats.mock.calls.length]).toEqual([1, 1])
    wrapper.unmount()
  })
})
