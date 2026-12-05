const { submitExport } = vi.hoisted(() => ({ submitExport: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/components/usage/UsageExportTasks.vue', async () => {
 const { defineComponent } = await import('vue')
 return { default: defineComponent({ props: ['scope'], setup(_, { expose }) { expose({ create: submitExport }); return {} }, template: '<div />' }) }
})
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import UsageView from '../UsageView.vue'
import UsageTable from '@/components/admin/usage/UsageTable.vue'
import Select, { type SelectOption } from '@/components/common/Select.vue'
import InsightRange from '@/components/admin/insight/InsightRange.vue'
import UserUsageInsight from '@/components/user/usage/UserUsageInsight.vue'
import UserRequestDrawer from '@/components/user/usage/UserRequestDrawer.vue'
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
const barStub = { template: '<div><slot name="scope" /><slot name="filters" /><slot name="actions" /></div>' }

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
          props: { columns: Array, showCacheHitRate: Boolean, showTokenSpeed: Boolean, showFallbackOrigin: { type: Boolean, default: undefined }, viewer: String, rowOpen: Boolean, data: Array, headFilters: Object, picks: Object },
          emits: ['open', 'headPick', 'headClear', 'cellPick'],
        },
        UserErrorRequestsTable: chartStub,
        UserUsageInsight: { ...chartStub, props: ['filters', 'span', 'range', 'gran'], emits: ['filter'] },
        UserRequestDrawer: { ...chartStub, props: ['row', 'index', 'list', 'picks'], emits: ['cellPick', 'close'] },
        ...extraStubs,
      },
    },
  })
}

describe('user UsageView', () => {
  beforeEach(() => {
    query.mockReset()
    getStats.mockReset()
    getDashboardModels.mockReset()
    getDashboardSnapshotV2.mockReset()
    listMyErrorRequests.mockReset()
    list.mockReset()
    getAvailable.mockReset()
    showError.mockReset()
    showWarning.mockReset()
    showSuccess.mockReset()
    showInfo.mockReset()

    query.mockResolvedValue({ items: [usageLog], total: 1, pages: 1 })
    getStats.mockResolvedValue({
      total_requests: 1,
      total_input_tokens: 10,
      total_output_tokens: 20,
      total_cache_tokens: 0,
      total_tokens: 30,
      total_cost: 0.1,
      total_actual_cost: 0.08,
      average_duration_ms: 12,
      endpoints: [],
      upstream_endpoints: [],
      endpoint_paths: [],
    })
    getDashboardModels.mockResolvedValue({
      models: [{ model: 'gpt-5.4', requests: 1, input_tokens: 10, output_tokens: 20, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: 30, cost: 0.1, actual_cost: 0.08 }],
      start_date: '2026-03-08',
      end_date: '2026-03-08',
    })
    getDashboardSnapshotV2.mockResolvedValue({
      generated_at: '2026-03-08T00:00:00Z',
      start_date: '2026-03-08',
      end_date: '2026-03-08',
      granularity: 'hour',
      trend: [],
      groups: [],
    })
    listMyErrorRequests.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 0 })
    list.mockResolvedValue({ items: [{ id: 1, name: 'demo-key' }], total: 1, page: 1, page_size: 100, pages: 1 })
    getAvailable.mockResolvedValue([{ id: 1, name: 'default' }])
  })

  // Batch 4: the bar's range (today · 7 days · 30 days · custom) drives the list, the stats, the models and the trend.
  it('reloads the list and the insight paper on the bar\'s range', async () => {
    const wrapper = mountUsageView()
    await flushPromises()
    query.mockClear()
    getStats.mockClear()
    getDashboardSnapshotV2.mockClear()
    wrapper.findComponent(InsightRange).vm.$emit('apply-custom', { start: '2026-11-01', end: '2026-11-02' })
    await flushPromises()
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ start_date: '2026-11-01', end_date: '2026-11-02', page: 1 }), expect.anything())
    expect(getStats).toHaveBeenCalledWith(expect.objectContaining({ start_date: '2026-11-01', end_date: '2026-11-02' }), undefined, expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getDashboardSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({ start_date: '2026-11-01', end_date: '2026-11-02', granularity: 'day' }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(wrapper.findComponent(UserUsageInsight).props('range')).toBe('custom')
    wrapper.unmount()
  })

  // Batch 4: the dashboard links here with its dates and a model.
  it('takes the dashboard link\'s dates and model', async () => {
    routeState.query = { start_date: '2026-11-20', end_date: '2026-11-26', model: 'gpt-5.4' }
    try {
      const wrapper = mountUsageView()
      await flushPromises()
      expect(query).toHaveBeenCalledWith(expect.objectContaining({ start_date: '2026-11-20', end_date: '2026-11-26', model: 'gpt-5.4' }), expect.anything())
      expect(wrapper.text()).toContain('gpt-5.4')
      wrapper.unmount()
    } finally {
      routeState.query = {}
    }
  })

  // Batch 4: a model or group row of the distribution filters the list (and its chip in the bar removes it).
  it('filters the list from the insight paper\'s distribution', async () => {
    const wrapper = mountUsageView()
    await flushPromises()
    query.mockClear()
    wrapper.findComponent(UserUsageInsight).vm.$emit('filter', { group_id: 1 })
    await flushPromises()
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ group_id: 1, page: 1 }), expect.anything())
    expect(wrapper.findComponent(UserUsageInsight).props('filters')).toEqual({ model: undefined, group_id: 1 })
    wrapper.unmount()
  })

  // Batch 4: a row opens the request drawer, as on the admin page.
  it('opens the request drawer from a row', async () => {
    const wrapper = mountUsageView()
    await flushPromises()
    const table = wrapper.findComponent(UsageTable)
    expect(table.props('viewer')).toBe('user')
    expect(table.props('rowOpen')).toBe(true)
    table.vm.$emit('open', usageLog)
    await flushPromises()
    expect(wrapper.findComponent(UserRequestDrawer).props('row')).toMatchObject({ id: 1 })
    expect(wrapper.findComponent(UserRequestDrawer).props('index')).toBe(0)
    wrapper.unmount()
  })

  // Round 20, review 3: #7 the drawer walks the rows the table shows (a refresh joins the table once measured and once a
  // scroll has ended, so for a moment the page's newer answer is not what the reader sees); #2 the table is told when
  // another tab hides it.
  it('steps the request drawer through the rows the table shows, and tells the table when the errors tab hides it', async () => {
    const shownRows = ref<unknown[]>([])
    const TableShowing = defineComponent({
      name: 'UsageTable',
      props: { columns: Array, showCacheHitRate: Boolean, showTokenSpeed: Boolean, showFallbackOrigin: { type: Boolean, default: undefined }, viewer: String, rowOpen: Boolean, data: Array, headFilters: Object, picks: Object, inactive: Boolean },
      emits: ['open', 'headPick', 'headClear', 'cellPick'],
      setup(_, { expose }) {
        expose({ shownRows, isAtTop: () => true, scrollToTop: () => {} })
        return () => h('div')
      },
    })
    const wrapper = mountUsageView({ UsageTable: TableShowing })
    await flushPromises()
    const table = wrapper.findComponent(TableShowing)
    expect(table.props('inactive')).toBe(false)
    // Record 9 is still on screen; the page's newer answer (record 1 only) left it out.
    const older = { ...usageLog, id: 9 }
    shownRows.value = [older, usageLog]
    table.vm.$emit('open', older)
    await flushPromises()
    const drawer = wrapper.findComponent(UserRequestDrawer)
    expect(drawer.props('list')).toEqual([9, 1])
    expect(drawer.props('index')).toBe(0)
    drawer.vm.$emit('step', 1)
    await flushPromises()
    expect(wrapper.findComponent(UserRequestDrawer).props('row')).toMatchObject({ id: 1 })
    ;(wrapper.vm as any).activeTab = 'errors'
    await flushPromises()
    expect(table.props('inactive')).toBe(true)
    wrapper.unmount()
  })

  // Round 9 (owner, 11-29): a saved wide set is the user's own. Round 18 (G1, D4): one field a column, the default
  // API 密钥 | 模型 | 入站端点 | 分组 | 类型 | Token | 费用 | 延迟 | 时间; a set saved before moves to the new keys once (the
  // endpoint to the inbound endpoint, the parts split out hidden), the user's choices kept.
  it('shows the round-18 default columns and moves a saved wide set to the new keys', async () => {
    localStorage.removeItem('user-usage-hidden-columns')
    try {
      const fresh = mountUsageView()
      await flushPromises()
      expect(fresh.findComponent(UsageTable).props('columns').map((c: { key: string }) => c.key))
        .toEqual(['api_key', 'model', 'inbound_endpoint', 'group', 'stream', 'tokens', 'cost', 'latency', 'created_at'])
      fresh.unmount()
      // A set saved before round 18 (a browser that never ran this version)
      localStorage.removeItem('user-usage-hidden-columns-version')
      localStorage.setItem('user-usage-hidden-columns', JSON.stringify(['endpoint']))
      const saved = mountUsageView()
      await flushPromises()
      const keys = saved.findComponent(UsageTable).props('columns').map((c: { key: string }) => c.key)
      expect(keys).toEqual(['api_key', 'model', 'reasoning_effort', 'group', 'stream', 'billing_mode', 'tokens', 'cost', 'latency', 'created_at', 'ip_address', 'user_agent'])
      expect(new Set(JSON.parse(localStorage.getItem('user-usage-hidden-columns')!))).toEqual(new Set(['inbound_endpoint', 'native_compaction', 'token_speed', 'ip_geo']))
      expect(localStorage.getItem('user-usage-hidden-columns-version')).toBe('r18-one-field-columns')
      saved.unmount()
    } finally {
      localStorage.removeItem('user-usage-hidden-columns')
      localStorage.removeItem('user-usage-hidden-columns-version')
    }
  })

  // Mobile list plan (B): below 768px the phone defaults (API key frozen first) and the phone toolbar, whose tags remove
  // a filter at once; the wide memory keeps the page's existing key.
  it('shows the phone defaults and the phone toolbar below 768px, a tag removing its filter at once', async () => {
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
      matches: !q.includes('min-width') && !q.includes('hover: hover'), media: q, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }) as unknown as MediaQueryList)
    localStorage.removeItem('user-usage-hidden-columns-narrow')
    localStorage.setItem('user-usage-hidden-columns', JSON.stringify(['model']))
    try {
      const wrapper = mountUsageView({ Teleport: true })
      await flushPromises()
      expect(wrapper.findComponent(UsageTable).props('columns').map((c: { key: string }) => c.key))
        .toEqual(['api_key', 'model', 'tokens', 'cost', 'latency', 'created_at'])
      expect(wrapper.find('[data-testid="usage-filters-phone"]').exists()).toBe(true)
      expect(wrapper.find('label.input-label').exists()).toBe(false)

      // Round 19: both phone columns have funnels; a touch user can also filter from the open record.
      const table = wrapper.findComponent(UsageTable)
      expect(Object.keys(table.props('headFilters'))).toEqual(['api_key', 'model'])
      expect(table.props('picks')).toBeUndefined()
      table.vm.$emit('open', usageLog)
      await flushPromises()
      const drawer = wrapper.findComponent(UserRequestDrawer)
      expect(Object.keys(drawer.props('picks'))).toEqual(['api_key', 'model', 'group'])
      drawer.vm.$emit('cellPick', 'model', usageLog)
      drawer.vm.$emit('close')
      await flushPromises()
      expect(drawer.props('row')).toBeNull()
      expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ model: usageLog.model, page: 1 }), expect.anything())
      const tag = wrapper.get('[data-testid="usage-filter-tag"]')
      expect(tag.text()).toBe('Model：gpt-5.4')
      query.mockClear()
      await tag.get('button').trigger('click')
      await flushPromises()
      expect(query).toHaveBeenCalledWith(expect.objectContaining({ model: undefined }), expect.anything())
      expect(wrapper.find('[data-testid="usage-filter-tag"]').exists()).toBe(false)
      expect(JSON.parse(localStorage.getItem('user-usage-hidden-columns')!)).toEqual(['model'])
      // Review item 9: the frozen API key cannot be hidden on a phone (no toggle; a saved hide is ignored there).
      localStorage.setItem('user-usage-hidden-columns-narrow', JSON.stringify(['api_key', 'reasoning_effort', 'endpoint', 'ip_address', 'group', 'stream', 'billing_mode', 'user_agent']))
      wrapper.unmount()
      const again = mountUsageView({ Teleport: true })
      await flushPromises()
      expect(again.findComponent(UsageTable).props('columns').map((c: { key: string }) => c.key)[0]).toBe('api_key')
      expect((again.vm as any).currentToggleableColumns.map((c: { key: string }) => c.key)).not.toContain('api_key')
      again.unmount()
      localStorage.removeItem('user-usage-hidden-columns-narrow')
    } finally {
      media.mockRestore()
      localStorage.removeItem('user-usage-hidden-columns')
    }
  })

  // Round 11 D1 (the lead's C6): from 1024px the pager writes the total; the list's head does not count the rows again
  // (the same head as the admin page's).
  it('does not count the rows in the list head on a desktop', async () => {
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
      matches: true, media: q, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }) as unknown as MediaQueryList)
    query.mockResolvedValue({ items: Array.from({ length: 7 }, (_, i) => ({ ...usageLog, id: i + 1 })), total: 7, pages: 1 })
    try {
      const wrapper = mountUsageView({ Teleport: true })
      await flushPromises()
      expect((wrapper.vm as any).pagination.total).toBe(7)
      expect(wrapper.find('[data-testid="usage-count"]').exists()).toBe(false)
      expect(wrapper.get('.ux-list__head').text()).not.toContain('common.table.count')
      wrapper.unmount()
    } finally {
      media.mockRestore()
    }
  })

  // Browser acceptance (step 1), item 1: the user's own list is always counted (the server narrows it to the user), so
  // its count stays even when it looks like "this page's end + 1".
  it('keeps the exact count on the phone info line', async () => {
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
      matches: q.includes('min-width') ? false : true, media: q, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }) as unknown as MediaQueryList)
    query.mockResolvedValue({ items: Array.from({ length: 20 }, (_, i) => ({ ...usageLog, id: i + 1 })), total: 21, pages: 2 })
    try {
      const wrapper = mountUsageView({ Teleport: true })
      await flushPromises()
      expect((wrapper.vm as any).pagination.total).toBe(21)
      expect(wrapper.get('[data-testid="usage-count"]').text()).toBe('common.table.count')
      wrapper.unmount()
    } finally {
      media.mockRestore()
    }
  })

  // Browser acceptance (step 1), item 6: the errors tab's phone defaults: key name, category, status and time.
  it('shows the errors tab\'s phone defaults below 768px', async () => {
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
      matches: q.includes('min-width') ? false : true, media: q, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }) as unknown as MediaQueryList)
    localStorage.removeItem('user-usage-error-hidden-columns-narrow')
    try {
      const wrapper = mountUsageView({ Teleport: true })
      await flushPromises()
      expect((wrapper.vm as any).errVisibleColumnKeys).toEqual(['key_name', 'category', 'status', 'created_at'])
      wrapper.unmount()
    } finally {
      media.mockRestore()
    }
  })

  // Browser acceptance (step 1), item 3: on a tablet (768–1023px) the filters are in the sheet too, while the columns
  // follow the wide memory (no frozen API key there).
  it('uses the sheet toolbar up to 1024px, the columns switching at 768px', async () => {
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => {
      const min = /min-width:\s*(\d+)px/.exec(q)
      const max = /max-width:\s*(\d+)px/.exec(q)
      return {
        matches: min ? 834 >= Number(min[1]) : max ? 834 <= Number(max[1]) : true, media: q, onchange: null,
        addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
      } as unknown as MediaQueryList
    })
    try {
      const wrapper = mountUsageView({ Teleport: true })
      await flushPromises()
      expect(wrapper.find('[data-testid="usage-filters-phone"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="toolbar-first-row"]').exists()).toBe(false)
      expect((wrapper.vm as any).alwaysVisible).toEqual(['created_at'])
      wrapper.unmount()
    } finally {
      media.mockRestore()
    }
  })

  // Shared layer's review fix (data-filter): every field carries its filter's key, in the sheet and the row alike, so
  // crossing 1024px moves the focus to the same field (useFilterFocusHandoff, tested with the admin filters).
  // Round 19: at every width a shown column's filter is in its header (the API key, model, group and type
  // columns by default), so the popover keeps only the filters without a shown column.
  it('marks each row field with its filter key, the popover keeping those without a shown column', async () => {
    const wrapper = mountUsageView()
    await flushPromises()
    expect(wrapper.findAll('[data-filter]').map((el) => el.attributes('data-filter')))
      .toEqual(['native_compaction_v2', 'billing_type', 'billing_mode'])
    expect(Object.keys(wrapper.findComponent(UsageTable).props('headFilters'))).toEqual(['api_key', 'model', 'group', 'stream'])
    ;(wrapper.vm as any).activeTab = 'errors'
    await flushPromises()
    expect(wrapper.findAll('[data-filter]').map((el) => el.attributes('data-filter')))
      .toEqual(['error_api_key_id', 'error_model', 'error_category', 'error_status_code'])
    wrapper.unmount()
  })

  it('keeps usage metrics hidden from users until an admin makes them public', async () => {
    const wrapper = mountUsageView()
    await flushPromises()
    const table = wrapper.findComponent(UsageTable)
    expect(table.props('showCacheHitRate')).toBe(false)
    expect(table.props('showTokenSpeed')).toBe(false)
    wrapper.unmount()
  })

  it('never asks the usage table for the availability fallback origin', async () => {
    // Fallback is internal routing: users only ever see their own group.
    const wrapper = mountUsageView()
    await flushPromises()
    expect(wrapper.findComponent(UsageTable).props('showFallbackOrigin')).toBeUndefined()
    wrapper.unmount()
  })

  it('tells the usage table it is on the user page: the model and effort asked for, no upstream ID', async () => {
    const wrapper = mountUsageView()
    await flushPromises()
    expect(wrapper.findComponent(UsageTable).props('viewer')).toBe('user')
    wrapper.unmount()
  })

  it.each([[true, false], [false, true], [true, true]])('shows each public usage metric on its own: cache %s / TPS %s', async (cache, speed) => {
    const previous = appStoreState.cachedPublicSettings
    appStoreState.cachedPublicSettings = { ...previous, user_usage_cache_hit_rate_enabled: cache, user_usage_token_speed_enabled: speed }
    try {
      const wrapper = mountUsageView()
      await flushPromises()
      const table = wrapper.findComponent(UsageTable)
      expect(table.props('showCacheHitRate')).toBe(cache)
      expect(table.props('showTokenSpeed')).toBe(speed)
      wrapper.unmount()
    } finally {
      appStoreState.cachedPublicSettings = previous
    }
  })

  it('loads logs, stats, model stats, and snapshot on first render', async () => {
    const wrapper = mountUsageView()
    await flushPromises()

    expect(wrapper.findComponent(UsageTable).props('columns').map((column: { key: string }) => column.key)).toContain('latency')
    expect(query).toHaveBeenCalled()
    expect(getStats).toHaveBeenCalled()
    expect(getDashboardModels).toHaveBeenCalled()
    // Round 17: the default last 24 hours reads the trend by the hour over yesterday and today, the groups over the
    // rolling window.
    expect(getDashboardSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({
      granularity: 'hour',
      include_trend: true,
      include_model_stats: false,
      include_group_stats: false,
    }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getDashboardSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({
      start_time: expect.any(String),
      end_time: expect.any(String),
      include_trend: false,
      include_model_stats: false,
      include_group_stats: true,
    }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(list).toHaveBeenCalledTimes(1)
    expect(list).toHaveBeenCalledWith(1, 100)
    expect(getAvailable).toHaveBeenCalled()
  })

  // Round 18 (点选下钻): "only this key / model / group" on a cell filters the list; again on the same value clears it.
  it('filters by a cell\'s "only this" button and clears it the second time', async () => {
    const wrapper = mountUsageView()
    await flushPromises()
    const table = wrapper.findComponent(UsageTable)
    expect(table.props('picks')).toEqual({ api_key: { value: undefined }, model: { value: undefined }, group: { value: undefined } })
    query.mockClear()
    table.vm.$emit('cellPick', 'model', { model: 'gpt-5.1', api_key_id: 3, group_id: 7 })
    await flushPromises()
    expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ model: 'gpt-5.1', page: 1 }), expect.anything())
    expect(table.props('picks').model).toEqual({ value: 'gpt-5.1' })
    table.vm.$emit('cellPick', 'model', { model: 'gpt-5.1', api_key_id: 3, group_id: 7 })
    await flushPromises()
    expect(table.props('picks').model).toEqual({ value: undefined })
    table.vm.$emit('cellPick', 'group', { model: 'gpt-5.1', api_key_id: 3, group_id: 7 })
    await flushPromises()
    expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ group_id: 7 }), expect.anything())
    wrapper.unmount()
  })

  it('includes API keys after the first page in both record filters and queries by the selected key', async () => {
    const firstPageKeys = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      name: `key-${index + 1}`,
    }))
    const laterKey = { id: 101, name: 'key-from-second-page' }
    list
      .mockResolvedValueOnce({ items: firstPageKeys, total: 101, page: 1, page_size: 100, pages: 2 })
      .mockResolvedValueOnce({ items: [laterKey], total: 101, page: 2, page_size: 100, pages: 2 })

    const wrapper = mountUsageView()
    await flushPromises()

    expect(list.mock.calls).toEqual([[1, 100], [2, 100]])
    // Round 18: the usage tab's key filter is the API key column's header picker (its options without "all")
    const table = wrapper.findComponent(UsageTable)
    const keyOptions = table.props('headFilters').api_key.options
    expect(keyOptions).toHaveLength(101)
    expect(keyOptions).toContainEqual({ value: laterKey.id, label: laterKey.name })

    query.mockClear()
    table.vm.$emit('headPick', 'api_key', { value: laterKey.id, label: laterKey.name })
    await flushPromises()
    expect(table.props('headFilters').api_key).toMatchObject({ active: true, value: laterKey.id, activeText: laterKey.name })

    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ api_key_id: laterKey.id, page: 1 }),
      expect.anything()
    )

    await wrapper.findAll('button').find((button) => button.text() === 'Error records')!.trigger('click')
    await flushPromises()

    const errorKeySelect = wrapper.findAllComponents(Select).find((select) =>
      select.props('options').some((option: SelectOption) => option.label === 'All API Keys')
    )!
    expect(errorKeySelect.props('options')).toHaveLength(102)
    expect(errorKeySelect.props('options')).toContainEqual({ value: laterKey.id, label: laterKey.name })

    listMyErrorRequests.mockClear()
    errorKeySelect.vm.$emit('update:modelValue', laterKey.id)
    errorKeySelect.vm.$emit('change', laterKey.id)
    await flushPromises()

    expect(listMyErrorRequests).toHaveBeenCalledWith(
      expect.objectContaining({ api_key_id: laterKey.id, page: 1 }), expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(list).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('does not request another API key page when the user has no keys', async () => {
    list.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100, pages: 0 })

    const wrapper = mountUsageView()
    await flushPromises()

    expect(list.mock.calls).toEqual([[1, 100]])
    expect(wrapper.findComponent(UsageTable).props('headFilters').api_key.options).toEqual([])
    expect(getAvailable).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('stops loading API keys when a later page is empty despite an outdated page count', async () => {
    const firstPageKeys = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      name: `key-${index + 1}`,
    }))
    list
      .mockResolvedValueOnce({ items: firstPageKeys, total: 201, page: 1, page_size: 100, pages: 3 })
      .mockResolvedValueOnce({ items: [], total: 201, page: 2, page_size: 100, pages: 3 })

    const wrapper = mountUsageView()
    await flushPromises()

    expect(list.mock.calls).toEqual([[1, 100], [2, 100]])
    const keyOptions = wrapper.findComponent(UsageTable).props('headFilters').api_key.options
    expect(keyOptions).toHaveLength(100)
    expect(keyOptions).toContainEqual({ value: 100, label: 'key-100' })
    wrapper.unmount()
  })

  it('propagates and resets the native compaction filter across page requests', async () => {
    const wrapper = mountUsageView()
    await flushPromises()

    expect((wrapper.vm as any).compactionOptions).toEqual([
      { value: null, label: 'All Requests' },
      { value: true, label: 'Compaction Only' },
    ])

    query.mockClear()
    getStats.mockClear()
    getDashboardModels.mockClear()
    getDashboardSnapshotV2.mockClear()

    ;(wrapper.vm as any).filters.native_compaction_v2 = true
    ;(wrapper.vm as any).applyFilters()
    await flushPromises()

    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ native_compaction_v2: true }),
      expect.anything()
    )
    expect(getStats).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: true }), undefined, expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getDashboardModels).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: true }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getDashboardSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: true }), expect.objectContaining({ signal: expect.any(AbortSignal) }))

    query.mockClear()
    getStats.mockClear()
    getDashboardModels.mockClear()
    getDashboardSnapshotV2.mockClear()

    ;(wrapper.vm as any).resetFilters()
    await flushPromises()

    expect((wrapper.vm as any).filters.native_compaction_v2).toBeNull()
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ native_compaction_v2: null }),
      expect.anything()
    )
    expect(getStats).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: null }), undefined, expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getDashboardModels).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: null }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getDashboardSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: null }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })

  it('submits the current export filters without requesting history pages', async () => {
    const wrapper = mountUsageView()
    await flushPromises()
    ;(wrapper.vm as any).filters.native_compaction_v2 = true
    query.mockClear()
    await (wrapper.vm as any).exportToCSV()
    expect(submitExport).toHaveBeenCalledWith(expect.objectContaining({
      sort_by: 'created_at', sort_order: 'desc', native_compaction_v2: true,
    }))
    expect(query).not.toHaveBeenCalled()
    wrapper.unmount()
  })

})

describe('UsageView subscription feature flag', () => {
  afterEach(() => {
    appStoreState.cachedPublicSettings = { allow_user_view_error_requests: true }
  })

  function billingTypeSelect(wrapper: ReturnType<typeof mountUsageView>) {
    return wrapper.findAllComponents(Select).find((select) =>
      select.props('options').some((option: SelectOption) => option.label === 'Subscription')
    )
  }

  it('offers the balance / subscription billing-type filter by default', async () => {
    const wrapper = mountUsageView()
    await flushPromises()

    expect(billingTypeSelect(wrapper)).toBeDefined()
    expect(wrapper.text()).toContain('Billing type')
    wrapper.unmount()
  })

  it('hides the billing-type filter entirely when subscriptions are disabled', async () => {
    appStoreState.cachedPublicSettings = { allow_user_view_error_requests: true, subscription_enabled: false }

    const wrapper = mountUsageView()
    await flushPromises()

    expect(billingTypeSelect(wrapper)).toBeUndefined()
    expect(wrapper.text()).not.toContain('Billing type')
    wrapper.unmount()
  })
})
