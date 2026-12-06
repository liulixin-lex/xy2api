const { submitExport } = vi.hoisted(() => ({ submitExport: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/components/usage/UsageExportTasks.vue', async () => {
 const { defineComponent } = await import('vue')
 return { default: defineComponent({ props: ['scope'], setup(_, { expose }) { expose({ create: submitExport }); return {} }, template: '<div />' }) }
})
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import UsageView from '../UsageView.vue'
// Round 19: the page's reads pass { signal } (aborted when a newer read or leaving the page replaces them); call
// assertions expect it as the last argument.

const metricSettings = vi.hoisted(() => ({ usageCacheHitRateEnabled: true, usageTokenSpeedEnabled: true, fetch: vi.fn() }))
vi.mock('@/stores/adminSettings', () => ({ useAdminSettingsStore: () => metricSettings }))
// Round 11: a click's reload starts a frame after it paints (afterPaint, tested on its own); these tests read the reload
// at once.
// Round 19: the page takes its afterPaint from useAfterPaint (bound to the page); both run the work at once here.
vi.mock('@/components/admin/usage/afterPaint', () => ({ afterPaint: (fn: () => void) => fn(), useAfterPaint: () => (fn: () => void) => fn() }))

const { list, exportList, getStats, getSnapshotV2, getById, getAccountById, getModelStats, getUsageTrend, listErrorLogs, routeQuery, saveAs } = vi.hoisted(() => {
  vi.stubGlobal('localStorage', {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  })

  return {
    list: vi.fn(),
		exportList: vi.fn(),
    getStats: vi.fn(),
    getSnapshotV2: vi.fn(),
    getById: vi.fn(),
    getAccountById: vi.fn(),
    getModelStats: vi.fn(),
    getUsageTrend: vi.fn(),
    listErrorLogs: vi.fn(),
    routeQuery: {} as Record<string, string>,
		saveAs: vi.fn(),
  }
})

const messages: Record<string, string> = {
  'admin.dashboard.timeRange': 'Time Range',
  'admin.dashboard.day': 'Day',
  'admin.dashboard.hour': 'Hour',
  'admin.usage.failedToLoadUser': 'Failed to load user',
	'admin.usage.requestId': 'Request ID',
	'admin.usage.upstreamRequestId': 'Upstream ID',
	'usage.requestedModel': 'Requested model',
	'usage.sentUpstreamModel': 'Sent upstream model',
	'usage.upstreamResponseModel': 'Upstream response model',
	'usage.upstreamModelMismatch': 'Upstream model mismatch',
	'common.yes': 'Yes',
	'common.no': 'No',
}

const formatLocalDate = (date: Date): string => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

vi.mock('@/api/admin', () => ({
  adminAPI: {
    usage: {
      list,
      getStats,
      // Round 19 fix pass (A3): the RPM / TPM task hands a failure to the scheduler (the head would read "out of date"):
      // the page's own read, answered here.
      getRates: vi.fn().mockResolvedValue({ rpm: 0, tpm: 0 }),
    },
    dashboard: {
      getSnapshotV2,
      getModelStats,
      getUsageTrend,
    },
    users: {
      getById,
    },
    accounts: {
      getById: getAccountById,
    },
  },
}))

vi.mock('@/api/admin/usage', () => ({
  adminUsageAPI: {
		list: exportList,
  },
}))

vi.mock('file-saver', () => ({ saveAs }))

vi.mock('@/api/admin/ops', () => ({
  listErrorLogs,
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({
    showError: vi.fn(),
    showWarning: vi.fn(),
    showSuccess: vi.fn(),
    showInfo: vi.fn(),
  }),
}))

vi.mock('@/utils/format', () => ({
  formatReasoningEffort: (value: string | null | undefined) => value ?? '-',
  formatUsdTotal: (value: number | null | undefined) => `$${value ?? 0}`,
  // The lists' time over its date (round 18): the mock's own "date time" string
  formatListDateTime: (value: string) => `d ${value}`,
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

vi.mock('vue-router', () => ({
  useRoute: () => ({
    query: routeQuery
  })
}))

const AppLayoutStub = { template: '<div><slot /></div>' }
const UsageFiltersStub = defineComponent({
  setup(_, { expose }) {
    const userKeyword = ref('')
    let userSearchRevision = 0
    const setUserKeyword = (email: string) => {
      userSearchRevision += 1
      userKeyword.value = email
    }
    const accountKeyword = ref('')
    expose({
      getUserSearchRevision: () => userSearchRevision,
      setUserKeyword,
      simulateUserInput: setUserKeyword,
      setAccountKeyword: (name: string) => { accountKeyword.value = name },
    })
    return { userKeyword, accountKeyword }
  },
  template: '<div><span data-test="user-filter-label">{{ userKeyword }}</span><span data-test="account-filter-label">{{ accountKeyword }}</span><slot name="status" /><slot name="after-reset" /><div data-test="phone-tools"><slot name="phone-tools" /></div><div data-test="info"><slot name="info" /></div></div>',
})
const UsageTableStub = {
  props: ['columns'],
  emits: ['userClick'],
  template: '<div data-test="usage-table"><button class="user-click" @click="$emit(\'userClick\', 2)">user</button></div>',
}
const UserTokenRankingStub = {
  emits: ['select-user'],
  template: '<div data-test="ranking"><button class="pick-user" @click="$emit(\'select-user\', 5, \'rank@test.com\')">pick</button></div>',
}
const ModelDistributionChartStub = {
  props: ['metric'],
  emits: ['update:metric'],
  template: `
    <div data-test="model-chart">
      <span class="metric">{{ metric }}</span>
      <button class="switch-metric" @click="$emit('update:metric', 'actual_cost')">switch</button>
    </div>
  `,
}
const GroupDistributionChartStub = {
  props: ['metric'],
  emits: ['update:metric'],
  template: `
    <div data-test="group-chart">
      <span class="metric">{{ metric }}</span>
      <button class="switch-metric" @click="$emit('update:metric', 'actual_cost')">switch</button>
    </div>
  `,
}

const mountRouteFilteredUsageView = () => mount(UsageView, {
  global: { stubs: {
    AppLayout: AppLayoutStub, UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: UsageFiltersStub,
    UsageTable: true, UsageExportProgress: true, UsageCleanupDialog: true,
    UserBalanceHistoryModal: true, Pagination: true, Select: true,
    DateRangePicker: true, Icon: true, TokenUsageTrend: true,
    ModelDistributionChart: true, GroupDistributionChart: true,
    EndpointDistributionChart: true, UserTokenRanking: true,
  } },
})

describe('admin UsageView route filters', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.keys(routeQuery).forEach((key) => delete routeQuery[key])
    list.mockReset().mockResolvedValue({ items: [], total: 0, pages: 0 })
    getStats.mockReset().mockResolvedValue({
      total_requests: 0,
      total_input_tokens: 0,
      total_output_tokens: 0,
      total_cache_tokens: 0,
      total_tokens: 0,
      total_cost: 0,
      total_actual_cost: 0,
      average_duration_ms: 0,
    })
    getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockReset().mockResolvedValue({ models: [] })
    getById.mockReset()
  })

  afterEach(() => {
    Object.keys(routeQuery).forEach((key) => delete routeQuery[key])
    vi.useRealTimers()
  })

  it.each([[true,true],[true,false],[false,true],[false,false]])('passes display settings only through the admin page: %s / %s', async (cache, speed) => {
    metricSettings.usageCacheHitRateEnabled = cache
    metricSettings.usageTokenSpeedEnabled = speed
    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()
    const table = wrapper.findComponent({ name: 'UsageTable' })
    expect(table.props('showCacheHitRate')).toBe(cache)
    expect(table.props('showTokenSpeed')).toBe(speed)
    expect(metricSettings.fetch).toHaveBeenCalledWith(true)
    wrapper.unmount()
  })

  it('asks the usage table to show the availability fallback origin on the admin page', async () => {
    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()
    expect(wrapper.findComponent({ name: 'UsageTable' }).props('showFallbackOrigin')).toBe(true)
    wrapper.unmount()
  })

  it('tells the usage table it is on the admin page (the mapping, the user, the account and the upstream ID)', async () => {
    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()
    expect(wrapper.findComponent({ name: 'UsageTable' }).props('viewer')).toBe('admin')
    wrapper.unmount()
  })

  it('shows the routed user while applying user_id to usage requests', async () => {
    routeQuery.user_id = '42'
    getById.mockResolvedValue({ id: 42, email: 'route-user@test.com' })

    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()

    expect(getById).toHaveBeenCalledWith(42, true)
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ user_id: 42 }), expect.anything())
    expect(wrapper.find('[data-test="user-filter-label"]').text()).toBe('route-user@test.com')
  })

  it('opens the error requests tab filtered to the account linked from the accounts list', async () => {
    routeQuery.tab = 'errors'
    routeQuery.account_id = '7'
    getAccountById.mockReset().mockResolvedValue({ id: 7, name: 'busy-account' })
    listErrorLogs.mockReset().mockResolvedValue({ items: [], total: 0 })

    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()

    expect((wrapper.vm as any).activeTab).toBe('errors')
    expect(listErrorLogs).toHaveBeenCalledWith(expect.objectContaining({ view: 'all', account_id: 7 }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ account_id: 7 }), expect.anything())
    expect(getAccountById).toHaveBeenCalledWith(7)
    expect(wrapper.find('[data-test="account-filter-label"]').text()).toBe('busy-account')
  })

  it('does not apply a stale routed user label after user_id changes', async () => {
    routeQuery.user_id = '42'
    let resolveLookup!: (user: { id: number; email: string }) => void
    getById.mockReturnValue(new Promise((resolve) => { resolveLookup = resolve }))

    const wrapper = mountRouteFilteredUsageView()
    await wrapper.vm.$nextTick()
    ;(wrapper.vm as any).filters.user_id = 84
    ;(wrapper.findComponent(UsageFiltersStub).vm as any).setUserKeyword('current-user@test.com')

    resolveLookup({ id: 42, email: 'stale-user@test.com' })
    await flushPromises()

    expect(wrapper.find('[data-test="user-filter-label"]').text()).toBe('current-user@test.com')
  })

  it('does not overwrite newer user input when the routed user lookup succeeds', async () => {
    routeQuery.user_id = '42'
    let resolveLookup!: (user: { id: number; email: string }) => void
    getById.mockReturnValue(new Promise((resolve) => { resolveLookup = resolve }))

    const wrapper = mountRouteFilteredUsageView()
    await wrapper.vm.$nextTick()
    ;(wrapper.findComponent(UsageFiltersStub).vm as any).simulateUserInput('new-search@test.com')

    resolveLookup({ id: 42, email: 'route-user@test.com' })
    await flushPromises()

    expect((wrapper.vm as any).filters.user_id).toBe(42)
    expect(wrapper.find('[data-test="user-filter-label"]').text()).toBe('new-search@test.com')
  })

  it('does not overwrite newer user input when the routed user lookup fails', async () => {
    routeQuery.user_id = '42'
    let rejectLookup!: (error: Error) => void
    getById.mockReturnValue(new Promise((_, reject) => { rejectLookup = reject }))

    const wrapper = mountRouteFilteredUsageView()
    await wrapper.vm.$nextTick()
    ;(wrapper.findComponent(UsageFiltersStub).vm as any).simulateUserInput('new-search@test.com')

    rejectLookup(new Error('lookup failed'))
    await flushPromises()

    expect((wrapper.vm as any).filters.user_id).toBe(42)
    expect(wrapper.find('[data-test="user-filter-label"]').text()).toBe('new-search@test.com')
  })

  it('shows the routed user ID when its label lookup fails', async () => {
    routeQuery.user_id = '42'
    getById.mockRejectedValue(new Error('lookup failed'))

    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()

    expect(list).toHaveBeenCalledWith(expect.objectContaining({ user_id: 42 }), expect.anything())
    expect(wrapper.find('[data-test="user-filter-label"]').text()).toBe('42')
  })
})

// Mobile list plan: below 1024px the cards and charts start collapsed, and the date range, still on the page, keeps
// filtering the list.
describe('admin UsageView below 1024px', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: false, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }) as unknown as MediaQueryList)
    list.mockReset().mockResolvedValue({ items: [], total: 0, pages: 0 })
    getStats.mockReset().mockResolvedValue({ total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 })
    getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockReset().mockResolvedValue({ models: [] })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  // Redesign: the range is the bar's control (today · 7 days · 30 days · custom); a custom range reloads the list and
  // hands the paper its dates; the paper is on the page at every width.
  it('reloads the list for a custom range and hands the insight paper the dates', async () => {
    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()
    expect(wrapper.findComponent({ name: 'UsageInsightPaper' }).exists()).toBe(true)
    list.mockClear()
    ;(wrapper.vm as unknown as { applyCustom: (s: { start: string; end: string }) => void }).applyCustom({ start: '2026-11-01', end: '2026-11-02' })
    await flushPromises()
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ start_date: '2026-11-01', end_date: '2026-11-02' }), expect.anything())
    expect(wrapper.findComponent({ name: 'UsageInsightPaper' }).props('span')).toEqual({ start: '2026-11-01', end: '2026-11-02' })
    expect(wrapper.findComponent({ name: 'UsageInsightPaper' }).props('range')).toBe('custom')
    wrapper.unmount()
  })

})

// Mobile list plan (B): the usage columns are remembered twice, below 768px (phone defaults) and from 768px (the page's
// existing key and its version chain); the errors tab keeps its own keys the same way.
describe('admin UsageView columns per width', () => {
  const setPhone = (phone: boolean, mouse = !phone) => vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: query.includes('hover: hover') ? mouse : query.includes('min-width') ? !phone : true, media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }) as unknown as MediaQueryList)
  const mountView = () => mount(UsageView, {
    global: { stubs: {
      AppLayout: AppLayoutStub, UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: UsageFiltersStub, UsageTable: true,
      UsageExportProgress: true, UsageCleanupDialog: true, UserBalanceHistoryModal: true, Pagination: true, Select: true,
      DateRangePicker: true, Icon: true, TokenUsageTrend: true, ModelDistributionChart: true, GroupDistributionChart: true,
      EndpointDistributionChart: true, UserTokenRanking: true, Teleport: true, OpsErrorLogTable: true,
    } },
  })
  const keys = (w: ReturnType<typeof mountView>) => w.findComponent({ name: 'UsageTable' }).props('columns').map((c: { key: string }) => c.key)

  // This file stubs localStorage with mocks; back them with a map here.
  const store = new Map<string, string>()
  beforeEach(() => {
    vi.useFakeTimers()
    store.clear()
    vi.mocked(localStorage.getItem).mockImplementation((key: string) => store.get(key) ?? null)
    vi.mocked(localStorage.setItem).mockImplementation((key: string, value: string) => { store.set(key, String(value)) })
    vi.mocked(localStorage.removeItem).mockImplementation((key: string) => { store.delete(key) })
    list.mockReset().mockResolvedValue({ items: [], total: 1234, pages: 62 })
    getStats.mockReset().mockResolvedValue({ total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 })
    getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockReset().mockResolvedValue({ models: [] })
  })
  afterEach(() => {
    vi.mocked(window.matchMedia).mockRestore?.()
    vi.mocked(localStorage.getItem).mockReset().mockReturnValue(null)
    vi.mocked(localStorage.setItem).mockReset()
    vi.mocked(localStorage.removeItem).mockReset()
    vi.useRealTimers()
  })

  it('shows the phone defaults below 768px and keeps a change there in the phone memory only', async () => {
    setPhone(true)
    list.mockResolvedValue({ items: [], total: 0, pages: 1 })
    const w = mountView()
    await flushPromises()
    expect(keys(w)).toEqual(['email', 'account', 'model', 'tokens', 'cost', 'latency', 'created_at'])
    // Round 19: the phone's visible, filterable columns get funnels. Touch uses the drawer to filter by row.
    const table = w.findComponent({ name: 'UsageTable' })
    expect(Object.keys(table.props('headFilters'))).toEqual(['email', 'account', 'model'])
    expect(table.props('picks')).toBeUndefined()
    expect(w.findComponent({ name: 'UsageRequestDrawer' }).props('picks').user).toBeDefined()
    expect(w.get('[data-test="info"]').text()).toBe('common.table.count')
    const phoneTools = w.get('[data-test="phone-tools"]')
    await phoneTools.get('[data-testid="usage-column-settings"]').trigger('click')
    await phoneTools.get('[data-testid="usage-column-toggle-group"]').trigger('change')
    expect(keys(w)).toContain('group')
    expect(JSON.parse(localStorage.getItem('usage-hidden-columns-narrow')!)).not.toContain('group')
    expect(localStorage.getItem('usage-hidden-columns')).toBeNull()
    await phoneTools.get('[data-testid="usage-column-reset"]').trigger('click')
    expect(keys(w)).not.toContain('group')
    expect(localStorage.getItem('usage-hidden-columns-narrow')).toBeNull()
    w.unmount()
  })

  it.each([[true, true], [false, false]])('round 19: phone=%s, mouse=%s routes picks by input', async (phone, mouse) => {
    setPhone(phone, mouse)
    const w = mountView()
    await flushPromises()
    const table = w.findComponent({ name: 'UsageTable' })
    expect(table.props('headFilters').model).toBeDefined()
    expect(!!table.props('picks')).toBe(mouse)
    expect(!!w.findComponent({ name: 'UsageRequestDrawer' }).props('picks')).toBe(!mouse)
    w.unmount()
  })

  // Round 11 D1 (the lead's C6): from 1024px the pager under the list writes the total, so the list's head does not
  // count the rows again (usage or errors); the phone keeps its info line's count (below).
  it('does not count the rows in the list head on a desktop, the pager has the total', async () => {
    setPhone(false)
    const rows = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, source: 'usage', created_at: '2026-11-20T00:00:00Z' }))
    list.mockResolvedValue({ items: rows, total: 7, pages: 1 })
    const w = mountView()
    await flushPromises()
    ;(w.vm as any).filters = { ...(w.vm as any).filters, model: 'gpt-6.1' }
    ;(w.vm as any).applyFilters()
    await flushPromises()
    expect(w.findComponent({ name: 'Pagination' }).props('totalExact')).toBe(true)
    // (The filter bar's stub here renders its phone info slot at every width; the head is what this checks.)
    expect(w.get('.ux-list__head').find('[data-testid="usage-count"]').exists()).toBe(false)
    expect(w.get('.ux-list__head').text()).not.toContain('common.table.count')
    listErrorLogs.mockReset().mockResolvedValue({ items: [], total: 21 })
    ;(w.vm as any).switchTab('errors')
    await flushPromises()
    expect(w.get('.ux-list__head').find('[data-testid="usage-count"]').exists()).toBe(false)
    w.unmount()
  })

  // Browser acceptance (step 1), item 1: without a user, key or account filter the list's total is "this page's end + 1"
  // while more rows follow: the phone info line shows no count then; a narrowed list or the last page shows it.
  it('shows the usage count only when it is exact', async () => {
    setPhone(true)
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, source: 'usage', created_at: '2026-11-20T00:00:00Z' }))
    list.mockResolvedValue({ items: rows, total: 21, pages: 2 })
    const w = mountView()
    await flushPromises()
    expect(w.find('[data-testid="usage-count"]').exists()).toBe(false)
    // The pagination says "1–20", not "of 21", and keeps its next page.
    expect(w.findComponent({ name: 'Pagination' }).props('totalExact')).toBe(false)
    list.mockResolvedValue({ items: rows.slice(0, 7), total: 7, pages: 1 })
    ;(w.vm as any).filters = { ...(w.vm as any).filters, model: 'gpt-6.1' }
    ;(w.vm as any).applyFilters()
    await flushPromises()
    expect(w.get('[data-testid="usage-count"]').text()).toBe('common.table.count')
    // Once on a phone: the toolbar's info row has it, the tab row above it does not repeat it.
    expect(w.findAll('[data-testid="usage-count"]')).toHaveLength(1)
    expect(w.findComponent({ name: 'Pagination' }).props('totalExact')).toBe(true)
    list.mockResolvedValue({ items: rows, total: 1234, pages: 62 })
    ;(w.vm as any).filters = { ...(w.vm as any).filters, user_id: 7 }
    ;(w.vm as any).applyFilters()
    await flushPromises()
    expect(w.get('[data-testid="usage-count"]').exists()).toBe(true)
    // The errors list always counts.
    listErrorLogs.mockReset().mockResolvedValue({ items: [], total: 21 })
    ;(w.vm as any).filters = { ...(w.vm as any).filters, user_id: undefined }
    ;(w.vm as any).switchTab('errors')
    await flushPromises()
    expect(w.get('[data-testid="usage-count"]').exists()).toBe(true)
    w.unmount()
  })

  // Review after acceptance, items 1 and 2: the count and its exactness come from the answer for the query on screen.
  // While a page or filter is on its way, or after it failed, no count (an earlier total says nothing about it); an
  // empty page past the first goes back to the last page its answer allows and asks again.
  describe('the count follows the answer for the query on screen', () => {
    const rows = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ id: from + i, source: 'usage', created_at: '2026-11-20T00:00:00Z' }))
    const pager = (w: ReturnType<typeof mountView>) => w.findComponent({ name: 'Pagination' })
    const later = () => { let resolve!: (v: unknown) => void; let reject!: (e: unknown) => void; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }

    it('hides the count while the next page is on its way, then shows the exact one', async () => {
      setPhone(true)
      list.mockResolvedValueOnce({ items: rows(20), total: 21, pages: 2 })
      const w = mountView()
      await flushPromises()
      expect(w.find('[data-testid="usage-count"]').exists()).toBe(false)
      const next = later()
      list.mockReturnValueOnce(next.promise)
      ;(w.vm as any).handlePageChange(2)
      await flushPromises()
      expect(w.find('[data-testid="usage-count"]').exists()).toBe(false)
      expect(pager(w).props('totalExact')).toBe(false)
      // The page asked for, no further: page 2 is the last one an answer showed.
      expect(pager(w).props('total')).toBe(40)
      next.resolve({ items: rows(7, 21), total: 27, pages: 2 })
      await flushPromises()
      expect(w.get('[data-testid="usage-count"]').exists()).toBe(true)
      expect(pager(w).props('totalExact')).toBe(true)
      expect(pager(w).props('total')).toBe(27)
      w.unmount()
    })

    it('hides the old count while a narrowed list is on its way and after it failed', async () => {
      setPhone(true)
      list.mockResolvedValueOnce({ items: rows(20), total: 21, pages: 2 }).mockResolvedValueOnce({ items: rows(7), total: 7, pages: 1 })
      const w = mountView()
      await flushPromises()
      ;(w.vm as any).applyFilters()
      await flushPromises()
      expect(w.find('[data-testid="usage-count"]').exists()).toBe(true)
      const narrowed = later()
      list.mockReturnValueOnce(narrowed.promise)
      ;(w.vm as any).filters = { ...(w.vm as any).filters, user_id: 7 }
      ;(w.vm as any).applyFilters()
      await flushPromises()
      expect(w.find('[data-testid="usage-count"]').exists()).toBe(false)
      narrowed.reject(new Error('down'))
      await flushPromises()
      expect(w.find('[data-testid="usage-count"]').exists()).toBe(false)
      expect(pager(w).props('totalExact')).toBe(false)
      w.unmount()
    })

    // Review after acceptance (second round), item 1: while a page is slow or failed, "next" goes no further than the
    // pages an answer showed (the open range let it go on to pages 3 and 4); previous stays. Real Pagination.
    describe('with the real pagination', () => {
      const mountWithPager = () => mount(UsageView, {
        global: { stubs: {
          AppLayout: AppLayoutStub, UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: UsageFiltersStub, UsageTable: true,
          UsageExportProgress: true, UsageCleanupDialog: true, UserBalanceHistoryModal: true, Select: true,
          DateRangePicker: true, Icon: true, TokenUsageTrend: true, ModelDistributionChart: true, GroupDistributionChart: true,
          EndpointDistributionChart: true, UserTokenRanking: true, Teleport: true, OpsErrorLogTable: true,
        } },
      })
      const button = (w: ReturnType<typeof mountWithPager>, name: 'next' | 'previous') =>
        w.get(`[data-test="pagination-compact"] button[aria-label="pagination.${name}"]`)
      const pagesAsked = () => list.mock.calls.map(([params]) => (params as { page: number }).page)

      it('does not go past a page still on its way, however often "next" is pressed', async () => {
        setPhone(true)
        list.mockResolvedValueOnce({ items: rows(20), total: 21, pages: 2 })
        const w = mountWithPager()
        await flushPromises()
        const slow = later()
        list.mockReturnValueOnce(slow.promise)
        list.mockClear()
        await button(w, 'next').trigger('click')
        await flushPromises()
        // 750 ms of pressing "next" while page 2 is on its way.
        for (let i = 0; i < 3; i++) {
          vi.advanceTimersByTime(250)
          await button(w, 'next').trigger('click')
          await flushPromises()
        }
        expect(pagesAsked()).toEqual([2])
        expect(button(w, 'next').attributes('disabled')).toBeDefined()
        expect(button(w, 'previous').attributes('disabled')).toBeUndefined()
        slow.resolve({ items: rows(20, 21), total: 41, pages: 3 })
        await flushPromises()
        expect(button(w, 'next').attributes('disabled')).toBeUndefined()
        w.unmount()
      })

      it('does not go on after a failed page, but goes back', async () => {
        setPhone(true)
        list.mockResolvedValueOnce({ items: rows(20), total: 21, pages: 2 }).mockRejectedValueOnce(new Error('down'))
        const w = mountWithPager()
        await flushPromises()
        await button(w, 'next').trigger('click')
        await flushPromises()
        expect((w.vm as any).pagination.page).toBe(2)
        expect(button(w, 'next').attributes('disabled')).toBeDefined()
        list.mockResolvedValueOnce({ items: rows(20), total: 21, pages: 2 })
        list.mockClear()
        await button(w, 'previous').trigger('click')
        await flushPromises()
        expect(pagesAsked()).toEqual([1])
        expect(button(w, 'next').attributes('disabled')).toBeUndefined()
        w.unmount()
      })
    })

    it('goes back from an empty page past the end to the last page with rows', async () => {
      setPhone(true)
      list.mockResolvedValueOnce({ items: rows(20), total: 21, pages: 2 })
      const w = mountView()
      await flushPromises()
      // 47 rows became 6 before page 3 was opened: page 3 and then page 2 come back empty with their offsets.
      list.mockResolvedValueOnce({ items: [], total: 40, pages: 2 })
        .mockResolvedValueOnce({ items: [], total: 20, pages: 1 })
        .mockResolvedValueOnce({ items: rows(6), total: 6, pages: 1 })
      list.mockClear()
      ;(w.vm as any).handlePageChange(3)
      await flushPromises()
      expect(list.mock.calls.map(([params]) => (params as { page: number }).page)).toEqual([3, 2, 1])
      expect((w.vm as any).pagination.page).toBe(1)
      expect(w.get('[data-testid="usage-count"]').exists()).toBe(true)
      expect(pager(w).props('total')).toBe(6)
      expect(pager(w).props('totalExact')).toBe(true)
      w.unmount()
    })
  })

  // Browser acceptance (step 1), item 6: the errors tab's phone defaults: user, category, status, time and details.
  it('shows the errors tab\'s phone defaults below 768px', async () => {
    setPhone(true)
    listErrorLogs.mockReset().mockResolvedValue({ items: [], total: 0 })
    const w = mountView()
    await flushPromises()
    ;(w.vm as any).switchTab('errors')
    await flushPromises()
    expect(w.findComponent({ name: 'OpsErrorLogTable' }).props('visibleColumnKeys')).toEqual(['email', 'category', 'status', 'created_at', 'actions'])
    w.unmount()
    setPhone(false)
    const wide = mountView()
    await flushPromises()
    ;(wide.vm as any).switchTab('errors')
    await flushPromises()
    // Round 18: one field a column; the default row (fits 1536px) — the optional columns are in the settings.
    expect(wide.findComponent({ name: 'OpsErrorLogTable' }).props('visibleColumnKeys')).toEqual([
      'email', 'account', 'model', 'type', 'category', 'severity', 'status', 'message', 'created_at', 'actions',
    ])
    wide.unmount()
  })

  // Review item 7: each tab's headers follow the sort the page requests with; hiding its column names it in the toolbar.
  it('passes each tab\'s own sort to its table and names it while its column is hidden', async () => {
    setPhone(false)
    listErrorLogs.mockReset().mockResolvedValue({ items: [], total: 0 })
    const w = mountView()
    await flushPromises()
    const usage = w.findComponent({ name: 'UsageTable' })
    usage.vm.$emit('sort', 'model', 'asc')
    await flushPromises()
    expect(usage.props('sort')).toEqual({ key: 'model', order: 'asc' })
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ sort_by: 'model', sort_order: 'asc' }), expect.anything())
    expect(w.find('[data-test="table-sort-hint"]').exists()).toBe(false)
    ;(w.vm as any).toggleCurrentColumn('model')
    await flushPromises()
    expect(w.get('[data-test="info"]').find('[data-test="table-sort-hint"]').exists()).toBe(true)
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ sort_by: 'model', sort_order: 'asc' }), expect.anything())

    ;(w.vm as any).switchTab('errors')
    await flushPromises()
    expect(w.find('[data-test="table-sort-hint"]').exists()).toBe(false)
    const errors = w.findComponent({ name: 'OpsErrorLogTable' })
    errors.vm.$emit('sort', 'model', 'asc')
    await flushPromises()
    expect([errors.props('sortBy'), errors.props('sortOrder')]).toEqual(['model', 'asc'])
    expect(listErrorLogs).toHaveBeenLastCalledWith(expect.objectContaining({ sort_by: 'model', sort_order: 'asc' }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    ;(w.vm as any).toggleCurrentColumn('model')
    await flushPromises()
    expect(w.get('[data-test="info"]').find('[data-test="table-sort-hint"]').exists()).toBe(true)
    w.unmount()
  })

  it('reads the existing key from 768px, its version chain included, and leaves it alone on a phone', async () => {
    localStorage.setItem('usage-hidden-columns', JSON.stringify(['endpoint']))
    localStorage.setItem('usage-hidden-columns-version', 'request-id-hidden-by-default')
    setPhone(false)
    const wide = mountView()
    await flushPromises()
    // Round 9 (owner, 11-29): a saved set is the whole hidden set. Round 18: the old columns map to their new parts — the
    // user to its e-mail, the endpoint (hidden here) to the inbound endpoint (hidden); the parts split out start hidden.
    expect(keys(wide)).toEqual(['email', 'api_key', 'account', 'model', 'reasoning_effort', 'group', 'stream', 'billing_mode', 'tokens', 'cost', 'latency', 'created_at', 'ip_address', 'request_id', 'user_agent'])
    // The chain hid the column added since (upstream ID), then the split; written back once.
    const migrated = new Set(['upstream_request_id', 'user_id', 'result', 'switches', 'upstream_model', 'upstream_reasoning_effort', 'inbound_endpoint', 'upstream_endpoint', 'served_group', 'native_compaction', 'token_speed', 'ip_geo'])
    expect(new Set(JSON.parse(localStorage.getItem('usage-hidden-columns')!))).toEqual(migrated)
    wide.unmount()
    vi.mocked(window.matchMedia).mockRestore()

    setPhone(true)
    const narrow = mountView()
    await flushPromises()
    expect(keys(narrow)).toEqual(['email', 'account', 'model', 'tokens', 'cost', 'latency', 'created_at'])
    expect(new Set(JSON.parse(localStorage.getItem('usage-hidden-columns')!))).toEqual(migrated)
    narrow.unmount()
  })

  // Review 9 #8: a browser that used the redesign's preview saved the version two-line-cells, which already ran both
  // request-ID steps. Upgrading keeps every column the user expressed a choice on: the IDs they opened stay open.
  it('upgrades the preview\'s two-line-cells set without hiding the request IDs the user opened', async () => {
    localStorage.setItem('usage-hidden-columns', JSON.stringify(['endpoint']))
    localStorage.setItem('usage-hidden-columns-version', 'two-line-cells')
    setPhone(false)
    const w = mountView()
    await flushPromises()
    // Both IDs (and every other column the preview hid by default) were opened: they stay. The endpoint was still at the
    // preview's default (folded away), a column the user never chose for: it takes today's default and shows.
    expect(keys(w)).toEqual(expect.arrayContaining(['request_id', 'upstream_request_id', 'inbound_endpoint']))
    // Round 18: then the split — only the parts split out start hidden.
    expect(new Set(JSON.parse(localStorage.getItem('usage-hidden-columns')!))).toEqual(new Set(['user_id', 'result', 'switches', 'upstream_model', 'upstream_reasoning_effort', 'upstream_endpoint', 'served_group', 'native_compaction', 'token_speed', 'ip_geo']))
    expect(localStorage.getItem('usage-hidden-columns-version')).toBe('r18-one-field-columns')
    w.unmount()
  })

  it('opened, then upgraded: the preview\'s defaults come back to today\'s, the choices made on top of them stay', async () => {
    // The preview's default hidden set, then the user opened the request ID and the account, and hid the model.
    const previewDefaults = ['reasoning_effort', 'request_id', 'upstream_request_id', 'user_agent', 'api_key', 'account', 'stream', 'endpoint', 'billing_mode', 'ip_address']
    const saved = [...previewDefaults.filter((key) => key !== 'request_id' && key !== 'account'), 'model']
    localStorage.setItem('usage-hidden-columns', JSON.stringify(saved))
    localStorage.setItem('usage-hidden-columns-version', 'two-line-cells')
    setPhone(false)
    const w = mountView()
    await flushPromises()
    // Opened: request ID and account. Hidden by the user: model. The preview's folded columns the user never touched
    // take today's default (shown); the columns hidden by default then and now stay hidden.
    expect(keys(w)).toEqual(['email', 'api_key', 'account', 'inbound_endpoint', 'group', 'stream', 'billing_mode', 'tokens', 'cost', 'latency', 'created_at', 'ip_address', 'request_id'])
    expect(new Set(JSON.parse(localStorage.getItem('usage-hidden-columns')!))).toEqual(new Set([
      'reasoning_effort', 'upstream_request_id', 'user_agent', 'model',
      'user_id', 'result', 'switches', 'upstream_model', 'upstream_reasoning_effort', 'upstream_endpoint', 'served_group', 'native_compaction', 'token_speed', 'ip_geo',
    ]))
    // Once upgraded, nothing runs again.
    w.unmount()
    const again = mountView()
    await flushPromises()
    expect(keys(again)).toContain('request_id')
    again.unmount()
  })
  // Round 18 (decision 8 and the migration rule): the owner's saved columns — 用户, 账号, 模型, 推理强度, 端点, 分组, 类型,
  // Token, 延迟, 时间 visible — become 邮箱, 账号, 模型, 推理强度, 入站端点, 分组, 类型, Token, 延迟, 时间; a browser with nothing saved
  // gets the new default 邮箱 | 账号 | 模型 | 分组 | Token | 费用 | 延迟 | 时间.

    it('moves the owner\'s saved choice to the new keys: each old column visible shows its primary part', async () => {
      const ownerHidden = ['api_key', 'billing_mode', 'cost', 'ip_address', 'request_id', 'upstream_request_id', 'user_agent']
      localStorage.setItem('usage-hidden-columns', JSON.stringify(ownerHidden))
      localStorage.setItem('usage-hidden-columns-version', 'upstream-request-id-hidden-by-default')
      setPhone(false)
      list.mockResolvedValue({ items: [], total: 0, pages: 1 })
      const w = mountView()
      await flushPromises()
      expect(keys(w)).toEqual(['email', 'account', 'model', 'reasoning_effort', 'inbound_endpoint', 'group', 'stream', 'tokens', 'latency', 'created_at'])
      expect(localStorage.getItem('usage-hidden-columns-version')).toBe('r18-one-field-columns')
      w.unmount()
    })

    it('shows decision 8\'s default row when nothing is saved, every other field optional in the settings', async () => {
      setPhone(false)
      list.mockResolvedValue({ items: [], total: 0, pages: 1 })
      const w = mountView()
      await flushPromises()
      expect(keys(w)).toEqual(['email', 'account', 'model', 'group', 'tokens', 'cost', 'latency', 'created_at'])
      const toggleable = (w.vm as any).currentToggleableColumns.map((c: { key: string }) => c.key)
      expect(toggleable).toEqual(expect.arrayContaining(['api_key', 'user_id', 'upstream_model', 'reasoning_effort', 'upstream_reasoning_effort', 'inbound_endpoint', 'upstream_endpoint', 'stream', 'native_compaction', 'billing_mode', 'result', 'switches', 'ip_address', 'ip_geo', 'request_id', 'upstream_request_id', 'user_agent', 'served_group']))
      w.unmount()
    })
})

describe('admin UsageView native compaction filter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    list.mockReset().mockResolvedValue({ items: [], total: 0, pages: 0 })
    getStats.mockReset().mockResolvedValue({
      total_requests: 0,
      total_input_tokens: 0,
      total_output_tokens: 0,
      total_cache_tokens: 0,
      total_tokens: 0,
      total_cost: 0,
      total_actual_cost: 0,
      average_duration_ms: 0,
    })
    getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockReset().mockResolvedValue({ models: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // Review item 2: the user-wait card follows the current filter's stats, never the previous filter's.
  it('marks the stats as the current filter\'s only after they load for it, and as failed when they do not', async () => {
    getStats.mockResolvedValue({ total_requests: 12, e2e_first_output_p50_ms: 51_000, e2e_first_output_samples: 12 })
    const wrapper = mountRouteFilteredUsageView()
    vi.advanceTimersByTime(120)
    await flushPromises()
    const cards = () => wrapper.findComponent({ name: 'UsageInsightPaper' })
    expect(cards().props('statsPhase')).toBe('loaded')
    expect(cards().props('stats')).toMatchObject({ e2e_first_output_samples: 12 })

    getStats.mockRejectedValueOnce(new Error('down'))
    ;(wrapper.vm as any).filters.group_id = 54
    await wrapper.vm.$nextTick()
    expect(cards().props('statsPhase')).toBe('loading')
    ;(wrapper.vm as any).applyFilters()
    await flushPromises()
    expect(getStats).toHaveBeenLastCalledWith(expect.objectContaining({ group_id: 54 }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(cards().props('statsPhase')).toBe('failed')

    getStats.mockResolvedValueOnce({ total_requests: 3, e2e_first_output_p50_ms: 9_000, e2e_first_output_samples: 3 })
    ;(wrapper.vm as any).refreshData()
    await flushPromises()
    expect(cards().props('statsPhase')).toBe('loaded')
    expect(cards().props('stats')).toMatchObject({ e2e_first_output_samples: 3 })
    wrapper.unmount()
  })

  // Second review item 2: the list keeps failing for a new filter, so its stats are never read: the card says so.
  it('says the stats were not read while the current filter\'s list fails, and loads them once the list does', async () => {
    getStats.mockResolvedValue({ total_requests: 12, e2e_first_output_p50_ms: 51_000, e2e_first_output_samples: 12 })
    const wrapper = mountRouteFilteredUsageView()
    vi.advanceTimersByTime(120)
    await flushPromises()
    const cards = () => wrapper.findComponent({ name: 'UsageInsightPaper' })
    expect(cards().props('statsPhase')).toBe('loaded')

    list.mockRejectedValue(new Error('down'))
    getStats.mockClear().mockResolvedValue({ total_requests: 56, e2e_first_output_p50_ms: 4_000, e2e_first_output_samples: 56 })
    ;(wrapper.vm as any).filters.group_id = 56
    ;(wrapper.vm as any).applyFilters()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(cards().props('statsPhase')).toBe('blocked')

    list.mockResolvedValue({ items: [], total: 0, pages: 0 })
    ;(wrapper.vm as any).refreshData()
    await flushPromises()
    expect(getStats).toHaveBeenLastCalledWith(expect.objectContaining({ group_id: 56 }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(cards().props('statsPhase')).toBe('loaded')
    expect(cards().props('stats')).toMatchObject({ e2e_first_output_samples: 56 })
    wrapper.unmount()
  })

  it('rolls the KPI digits when the 30 s beat refreshes the same query, not when the query changes', async () => {
    getStats.mockResolvedValue({ total_requests: 12, e2e_first_output_p50_ms: 1_000, e2e_first_output_samples: 12 })
    const wrapper = mountRouteFilteredUsageView()
    vi.advanceTimersByTime(120)
    await flushPromises()
    const paper = () => wrapper.findComponent({ name: 'UsageInsightPaper' })
    expect(paper().props('roll')).toBe(false)
    getStats.mockResolvedValueOnce({ total_requests: 13, e2e_first_output_p50_ms: 1_000, e2e_first_output_samples: 13 })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(paper().props('stats')).toMatchObject({ total_requests: 13 })
    expect(paper().props('roll')).toBe(true)
    ;(wrapper.vm as any).filters.group_id = 77
    ;(wrapper.vm as any).applyFilters()
    await flushPromises()
    expect(getStats).toHaveBeenLastCalledWith(expect.objectContaining({ group_id: 77 }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(paper().props('roll')).toBe(false)
    wrapper.unmount()
  })

  // Second review item 2: going back to a filter whose stats failed, the new request reads as loading, not failed.
  it('shows loading, not the earlier failure, while a filter\'s stats are asked again', async () => {
    getStats.mockResolvedValue({ total_requests: 12, e2e_first_output_p50_ms: 51_000, e2e_first_output_samples: 12 })
    const wrapper = mountRouteFilteredUsageView()
    vi.advanceTimersByTime(120)
    await flushPromises()
    const cards = () => wrapper.findComponent({ name: 'UsageInsightPaper' })
    const setGroup = async (id: number) => {
      ;(wrapper.vm as any).filters.group_id = id
      ;(wrapper.vm as any).applyFilters()
      await flushPromises()
    }
    getStats.mockRejectedValueOnce(new Error('down'))
    await setGroup(54)
    expect(cards().props('statsPhase')).toBe('failed')
    // The engine's own retry of the failed stats is a new request too: loading while it is out.
    let retried!: (value: unknown) => void
    getStats.mockReturnValueOnce(new Promise((_, reject) => { retried = reject }))
    const asked = getStats.mock.calls.length
    await vi.advanceTimersByTimeAsync(30_000)
    expect(getStats.mock.calls.length).toBe(asked + 1)
    expect(cards().props('statsPhase')).toBe('loading')
    retried(new Error('down again'))
    await flushPromises()
    expect(cards().props('statsPhase')).toBe('failed')
    getStats.mockResolvedValueOnce({ total_requests: 55, e2e_first_output_p50_ms: 5_000, e2e_first_output_samples: 55 })
    await setGroup(55)
    expect(cards().props('statsPhase')).toBe('loaded')

    let answer!: (value: unknown) => void
    getStats.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    await setGroup(54)
    expect(getStats).toHaveBeenLastCalledWith(expect.objectContaining({ group_id: 54 }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(cards().props('statsPhase')).toBe('loading')
    answer({ total_requests: 54, e2e_first_output_p50_ms: 6_000, e2e_first_output_samples: 54 })
    await flushPromises()
    expect(cards().props('statsPhase')).toBe('loaded')
    expect(cards().props('stats')).toMatchObject({ e2e_first_output_samples: 54 })
    wrapper.unmount()
  })

  // Third review item 1: on the same filter, a retry from a failure reads loading, never the answer shown before it.
  it('never shows a filter\'s earlier answer again after its refresh failed, until a new answer comes', async () => {
    getStats.mockResolvedValue({ total_requests: 12, e2e_first_output_p50_ms: 51_000, e2e_first_output_samples: 12 })
    const wrapper = mountRouteFilteredUsageView()
    vi.advanceTimersByTime(120)
    await flushPromises()
    const cards = () => wrapper.findComponent({ name: 'UsageInsightPaper' })
    const refresh = async () => { (wrapper.vm as any).refreshData(); await flushPromises() }
    expect(cards().props('statsPhase')).toBe('loaded')

    getStats.mockRejectedValueOnce(new Error('down'))
    await refresh()
    expect(cards().props('statsPhase')).toBe('failed')

    let fail!: (error: unknown) => void
    getStats.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    await refresh()
    expect(cards().props('statsPhase')).toBe('loading')
    fail(new Error('down again'))
    await flushPromises()
    expect(cards().props('statsPhase')).toBe('failed')

    // Round 19 fix pass (A6): the manual refresh of the filter on screen reads its stats alongside the list, so a failed
    // list no longer blocks them (a new filter's stats still wait for its list: blocked, see the case above): the card
    // waits for the new answer, never the one shown before the failures.
    list.mockRejectedValue(new Error('list down'))
    let answer!: (value: unknown) => void
    getStats.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    await refresh()
    expect(cards().props('statsPhase')).toBe('loading')
    answer({ total_requests: 20, e2e_first_output_p50_ms: 8_000, e2e_first_output_samples: 20 })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(cards().props('statsPhase')).toBe('loaded')
    expect(cards().props('stats')).toMatchObject({ e2e_first_output_samples: 20 })
    wrapper.unmount()
  })

  // Third review item 2: a cancelled list request of the same filter, ending late, changes nothing. Round 19 fix pass
  // (A6): the manual refresh of the filter on screen now reads its stats alongside the list, so the list-following path
  // (the filter applied again: the stats wait for its list) carries the case.
  it.each([
    ['a late success after a newer failure', 'resolve', false, 'blocked'],
    ['a late failure after a newer success', 'reject', true, 'loaded']
  ] as const)('keeps the state of the newer list request on %s', async (_, late, newerSucceeds, expected) => {
    getStats.mockResolvedValue({ total_requests: 12, e2e_first_output_p50_ms: 51_000, e2e_first_output_samples: 12 })
    const wrapper = mountRouteFilteredUsageView()
    vi.advanceTimersByTime(120)
    await flushPromises()
    const cards = () => wrapper.findComponent({ name: 'UsageInsightPaper' })
    getStats.mockRejectedValueOnce(new Error('down'))
    ;(wrapper.vm as any).refreshData()
    await flushPromises()
    expect(cards().props('statsPhase')).toBe('failed')

    let settleOld!: { resolve: (value: unknown) => void; reject: (error: unknown) => void }
    list.mockReturnValueOnce(new Promise((resolve, reject) => { settleOld = { resolve, reject } }))
    ;(wrapper.vm as any).applyFilters()
    await flushPromises()
    if (newerSucceeds) list.mockResolvedValueOnce({ items: [], total: 0, pages: 0 })
    else list.mockRejectedValueOnce(new Error('list down'))
    ;(wrapper.vm as any).applyFilters()
    await flushPromises()
    expect(cards().props('statsPhase')).toBe(expected)
    const statsCalls = getStats.mock.calls.length

    if (late === 'resolve') settleOld.resolve({ items: [], total: 0, pages: 0 })
    else settleOld.reject(new Error('old list down'))
    await flushPromises()
    expect(cards().props('statsPhase')).toBe(expected)
    expect(getStats.mock.calls.length).toBe(statsCalls)
    wrapper.unmount()
  })

  // Fourth review: the 5 s membership check shares the list request but starts no stats; its failure is no block.
  it('keeps loading, then the stats failure, when the background membership check fails meanwhile', async () => {
    getStats.mockResolvedValue({ total_requests: 12, e2e_first_output_p50_ms: 51_000, e2e_first_output_samples: 12 })
    const wrapper = mountRouteFilteredUsageView()
    vi.advanceTimersByTime(120)
    await flushPromises()
    const cards = () => wrapper.findComponent({ name: 'UsageInsightPaper' })
    let fail!: (error: unknown) => void
    getStats.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    ;(wrapper.vm as any).filters.group_id = 54
    ;(wrapper.vm as any).applyFilters()
    await flushPromises()
    expect(getStats).toHaveBeenLastCalledWith(expect.objectContaining({ group_id: 54 }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(cards().props('statsPhase')).toBe('loading')
    const statsCalls = getStats.mock.calls.length

    list.mockRejectedValue(new Error('membership down'))
    const listCalls = list.mock.calls.length
    await vi.advanceTimersByTimeAsync(5_000)
    expect(list.mock.calls.length).toBeGreaterThan(listCalls)
    expect(cards().props('statsPhase')).toBe('loading')

    fail(new Error('stats down'))
    await flushPromises()
    expect(cards().props('statsPhase')).toBe('failed')
    const afterFailure = list.mock.calls.length
    await vi.advanceTimersByTimeAsync(5_000)
    expect(list.mock.calls.length).toBeGreaterThan(afterFailure)
    expect(cards().props('statsPhase')).toBe('failed')
    expect(getStats.mock.calls.length).toBe(statsCalls)
    wrapper.unmount()
  })

  it('propagates the filter to list/stats/model/snapshot requests and clears it on reset', async () => {
    const wrapper = mountRouteFilteredUsageView()
    vi.advanceTimersByTime(120)
    await flushPromises()

    list.mockClear()
    getStats.mockClear()
    getModelStats.mockClear()
    getSnapshotV2.mockClear()

    ;(wrapper.vm as any).filters.native_compaction_v2 = true
    ;(wrapper.vm as any).applyFilters()
    await flushPromises()

    expect((wrapper.vm as any).breakdownFilters.native_compaction_v2).toBe(true)
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ native_compaction_v2: true }),
      expect.anything()
    )
    expect(getStats).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: true }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getModelStats).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: true }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: true }), expect.objectContaining({ signal: expect.any(AbortSignal) }))

    list.mockClear()
    getStats.mockClear()
    getModelStats.mockClear()
    getSnapshotV2.mockClear()

    ;(wrapper.vm as any).resetFilters()
    await flushPromises()

    expect((wrapper.vm as any).filters.native_compaction_v2).toBeNull()
    expect((wrapper.vm as any).breakdownFilters).not.toHaveProperty('native_compaction_v2')
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ native_compaction_v2: null }),
      expect.anything()
    )
    expect(getStats).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: null }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getModelStats).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: null }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: null }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })
})

describe('admin UsageView distribution metric toggles', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    list.mockReset()
    getStats.mockReset()
    getSnapshotV2.mockReset()
    getById.mockReset()
    getModelStats.mockReset()

    list.mockResolvedValue({
      items: [],
      total: 0,
      pages: 0,
    })
    getStats.mockResolvedValue({
      total_requests: 0,
      total_input_tokens: 0,
      total_output_tokens: 0,
      total_cache_tokens: 0,
      total_tokens: 0,
      total_cost: 0,
      total_actual_cost: 0,
      average_duration_ms: 0,
    })
    getSnapshotV2.mockResolvedValue({
      trend: [],
      models: [],
      groups: [],
    })
    getModelStats.mockResolvedValue({ models: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps previous model stats visible during refresh until new data arrives', async () => {
    // 首次加载返回 A
    getModelStats.mockResolvedValueOnce({ models: [{ model: 'A', total_tokens: 10 }] })

    const wrapper = mount(UsageView, {
      global: { stubs: {
        AppLayout: AppLayoutStub, UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: UsageFiltersStub,
        UsageTable: true, UsageExportProgress: true, UsageCleanupDialog: true,
        UserBalanceHistoryModal: true, AuditLogModal: true, Pagination: true, Select: true,
        DateRangePicker: true, Icon: true, TokenUsageTrend: true,
        ModelDistributionChart: ModelDistributionChartStub, GroupDistributionChart: GroupDistributionChartStub,
        EndpointDistributionChart: true, UserTokenRanking: true,
      } },
    })
    vi.advanceTimersByTime(120)
    await flushPromises()
    expect((wrapper.vm as any).requestedModelStats).toEqual([{ model: 'A', total_tokens: 10 }])

    // 刷新:让第二次 getModelStats 处于 pending,断言旧数据 A 仍在(不被清空成 [])
    let resolveSecond: (v: any) => void = () => {}
    getModelStats.mockReturnValueOnce(new Promise((res) => { resolveSecond = res }))
    ;(wrapper.vm as any).refreshData()
    await flushPromises()
    expect((wrapper.vm as any).requestedModelStats).toEqual([{ model: 'A', total_tokens: 10 }])

    // 新数据到达后替换为 B
    resolveSecond({ models: [{ model: 'B', total_tokens: 20 }] })
    await flushPromises()
    expect((wrapper.vm as any).requestedModelStats).toEqual([{ model: 'B', total_tokens: 20 }])
  })

  // Round 17: the page opens on the last 24 hours, the trend by the hour over yesterday and today (whole-hour buckets,
  // as the dashboard), the group distribution over the rolling window.
  it('switches the insight metric without refetching chart data, and loads the last 24 hours by the hour', async () => {
    const wrapper = mount(UsageView, {
      global: {
        stubs: {
          AppLayout: AppLayoutStub,
          UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true,
          UsageFilters: UsageFiltersStub,
          UsageTable: true,
          UsageExportProgress: true,
          UsageCleanupDialog: true,
          UserBalanceHistoryModal: true,
          Pagination: true,
          UserTokenRanking: true,
        },
      },
    })

    vi.advanceTimersByTime(120)
    await flushPromises()

    expect(getSnapshotV2).toHaveBeenCalledTimes(2)
    const now = new Date()
    const today = formatLocalDate(now)
    const yesterday = formatLocalDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
    expect(getSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({ start_date: yesterday, end_date: today, granularity: 'hour', include_trend: true, include_group_stats: false }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getSnapshotV2).toHaveBeenCalledWith(expect.objectContaining({ start_time: expect.any(String), end_time: expect.any(String), include_trend: false, include_group_stats: true }), expect.objectContaining({ signal: expect.any(AbortSignal) }))

    const paper = wrapper.findComponent({ name: 'UsageInsightPaper' })
    expect(paper.props('range')).toBe('h24')
    expect(paper.props('metric')).toBe('tokens')
    paper.vm.$emit('update:metric', 'cost')
    await flushPromises()
    expect(paper.props('metric')).toBe('cost')
    expect(getSnapshotV2).toHaveBeenCalledTimes(2)
  })
})

describe('admin UsageView request ID column visibility', () => {
  // From 1024px the column settings sit in the list's head (redesign).
  afterEach(() => { vi.mocked(window.matchMedia).mockRestore?.() })
  beforeEach(() => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: true, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }) as unknown as MediaQueryList)
    vi.useFakeTimers()
    vi.mocked(localStorage.getItem).mockReset().mockReturnValue(null)
    vi.mocked(localStorage.setItem).mockReset()
    list.mockReset().mockResolvedValue({ items: [], total: 0, pages: 0 })
    getStats.mockReset().mockResolvedValue({
      total_requests: 0, total_input_tokens: 0, total_output_tokens: 0,
      total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0,
    })
    getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockReset().mockResolvedValue({ models: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps request ID hidden by default and allows enabling it from column settings', async () => {
    const wrapper = mount(UsageView, {
      global: {
        stubs: {
          AppLayout: AppLayoutStub,
          UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true,
          UsageFilters: UsageFiltersStub,
          UsageTable: UsageTableStub,
          UsageExportProgress: true,
          UsageCleanupDialog: true,
          UserBalanceHistoryModal: true,
          AuditLogModal: true,
          Pagination: true,
          Select: true,
          DateRangePicker: true,
          Icon: true,
          TokenUsageTrend: true,
          ModelDistributionChart: true,
          GroupDistributionChart: true,
          EndpointDistributionChart: true,
          UserTokenRanking: true,
          // The column menu is the kit's popover (4E), on body: render it in place.
          Teleport: true,
        },
      },
    })
    await wrapper.vm.$nextTick()

    const usageTable = wrapper.findComponent(UsageTableStub)
    expect(usageTable.props('columns')).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'request_id' })]),
    )

    await wrapper.get('button[title="admin.users.columnSettings"]').trigger('click')
    const requestIdToggle = wrapper.findAll('button').find((button) => button.text() === 'Request ID')
    expect(requestIdToggle).toBeDefined()
    await requestIdToggle!.trigger('click')

    expect(usageTable.props('columns')).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'request_id', label: 'Request ID' })]),
    )
    expect(localStorage.setItem).toHaveBeenCalledWith(
      'usage-hidden-columns-version',
      'r18-one-field-columns',
    )
  })

  it('keeps upstream ID hidden by default and allows enabling it from column settings', async () => {
    const wrapper = mount(UsageView, {
      global: {
        stubs: {
          AppLayout: AppLayoutStub,
          UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true,
          UsageFilters: UsageFiltersStub,
          UsageTable: UsageTableStub,
          UsageExportProgress: true,
          UsageCleanupDialog: true,
          UserBalanceHistoryModal: true,
          AuditLogModal: true,
          Pagination: true,
          Select: true,
          DateRangePicker: true,
          Icon: true,
          TokenUsageTrend: true,
          ModelDistributionChart: true,
          GroupDistributionChart: true,
          EndpointDistributionChart: true,
          UserTokenRanking: true,
          // The column menu is the kit's popover (4E), on body: render it in place.
          Teleport: true,
        },
      },
    })
    await wrapper.vm.$nextTick()

    const usageTable = wrapper.findComponent(UsageTableStub)
    expect(usageTable.props('columns')).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'upstream_request_id' })]),
    )

    await wrapper.get('button[title="admin.users.columnSettings"]').trigger('click')
    const upstreamToggle = wrapper.findAll('button').find((button) => button.text() === 'Upstream ID')
    expect(upstreamToggle).toBeDefined()
    await upstreamToggle!.trigger('click')

    expect(usageTable.props('columns')).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'upstream_request_id', label: 'Upstream ID' })]),
    )
  })
})

describe('admin UsageView handleUserClick', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    list.mockReset()
    getStats.mockReset()
    getSnapshotV2.mockReset()
    getById.mockReset()

    list.mockResolvedValue({ items: [], total: 0, pages: 0 })
    getStats.mockResolvedValue({
      total_requests: 0, total_input_tokens: 0, total_output_tokens: 0,
      total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0,
    })
    getSnapshotV2.mockResolvedValue({ trend: [], models: [], groups: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens user via include_deleted when clicking a usage row user', async () => {
    getById.mockResolvedValue({ id: 2, email: 'd@test.com', deleted_at: '2026-05-28T00:00:00Z' })

    const wrapper = mount(UsageView, {
      global: {
        stubs: {
          AppLayout: AppLayoutStub,
          UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true,
          UsageFilters: UsageFiltersStub,
          UsageTable: UsageTableStub,
          UsageExportProgress: true,
          UsageCleanupDialog: true,
          UserBalanceHistoryModal: true,
          AuditLogModal: true,
          Pagination: true,
          Select: true,
          DateRangePicker: true,
          Icon: true,
          TokenUsageTrend: true,
          ModelDistributionChart: true,
          GroupDistributionChart: true,
          EndpointDistributionChart: true,
          UserTokenRanking: true,
        },
      },
    })

    vi.advanceTimersByTime(120)
    await flushPromises()

    await wrapper.find('[data-test="usage-table"] .user-click').trigger('click')
    await flushPromises()

    expect(getById).toHaveBeenCalledWith(2, true)
  })
})

describe('admin UsageView errors tab filter forwarding', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    list.mockReset()
    getStats.mockReset()
    getSnapshotV2.mockReset()
    getModelStats.mockReset()
    listErrorLogs.mockReset()

    list.mockResolvedValue({ items: [], total: 0, pages: 0 })
    getStats.mockResolvedValue({
      total_requests: 0, total_input_tokens: 0, total_output_tokens: 0,
      total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0,
    })
    getSnapshotV2.mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockResolvedValue({ models: [] })
    listErrorLogs.mockResolvedValue({ items: [], total: 0, pages: 0 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('forwards model/account_id/group_id to listErrorLogs on the errors tab', async () => {
    const wrapper = mount(UsageView, {
      global: { stubs: {
        AppLayout: AppLayoutStub, UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: UsageFiltersStub,
        UsageTable: true, UsageExportProgress: true, UsageCleanupDialog: true,
        UserBalanceHistoryModal: true, AuditLogModal: true, Pagination: true, Select: true,
        DateRangePicker: true, Icon: true, TokenUsageTrend: true,
        ModelDistributionChart: true, GroupDistributionChart: true, EndpointDistributionChart: true,
        UserTokenRanking: true, OpsErrorLogTable: true, OpsErrorDetailModal: true,
      } },
    })
    vi.advanceTimersByTime(120)
    await flushPromises()

    // 模拟用户在过滤器里选择了模型/账户/分组
    const vm = wrapper.vm as any
    vm.filters.model = 'gpt-5.3-codex'
    vm.filters.account_id = 7
    vm.filters.group_id = 3
    await flushPromises()

    // 切换到「错误请求」标签（第二个 tab 按钮）触发 loadAdminErrors
    const tabs = wrapper.findAll('[data-testid="usage-detail-tabs"] .seg__opt')
    await tabs[1].trigger('click')
    await flushPromises()

    expect(listErrorLogs).toHaveBeenCalledWith(expect.objectContaining({
      view: 'all',
      model: 'gpt-5.3-codex',
      account_id: 7,
      group_id: 3,
    }), expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })
})

describe('admin UsageView ranking tab', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    list.mockReset()
    getStats.mockReset()
    getSnapshotV2.mockReset()
    getModelStats.mockReset()

    list.mockResolvedValue({ items: [], total: 0, pages: 0 })
    getStats.mockResolvedValue({
      total_requests: 0, total_input_tokens: 0, total_output_tokens: 0,
      total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0,
    })
    getSnapshotV2.mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockResolvedValue({ models: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('mounts ranking lazily and drill-down sets user filter then jumps back to usage tab', async () => {
    const wrapper = mount(UsageView, {
      global: { stubs: {
        AppLayout: AppLayoutStub, UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: UsageFiltersStub,
        UsageTable: true, UsageExportProgress: true, UsageCleanupDialog: true,
        UserBalanceHistoryModal: true, Pagination: true, Select: true,
        DateRangePicker: true, Icon: true, TokenUsageTrend: true,
        ModelDistributionChart: true, GroupDistributionChart: true, EndpointDistributionChart: true,
        UserTokenRanking: UserTokenRankingStub, OpsErrorLogTable: true, OpsErrorDetailModal: true,
      } },
    })
    vi.advanceTimersByTime(120)
    await flushPromises()

    // 懒挂载:切到排行 tab 前不渲染
    expect(wrapper.find('[data-test="ranking"]').exists()).toBe(false)

    const tabs = wrapper.findAll('[data-testid="usage-detail-tabs"] .seg__opt')
    expect(tabs).toHaveLength(3)
    await tabs[2].trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="ranking"]').exists()).toBe(true)

    // 下钻:设置 user_id、切回用量明细 tab 并按新筛选重新拉取列表
    list.mockClear()
    await wrapper.find('[data-test="ranking"] .pick-user').trigger('click')
    await flushPromises()

    expect((wrapper.vm as any).activeTab).toBe('usage')
    expect((wrapper.vm as any).filters.user_id).toBe(5)
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ user_id: 5 }), expect.anything())
  })
})

describe('admin UsageView model audit export', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		list.mockReset().mockResolvedValue({ items: [], total: 0, pages: 0 })
		exportList.mockReset().mockResolvedValue({
			items: [{
				id: 1,
				created_at: '2026-08-04T00:00:00Z',
				model: 'gpt-5.6-sol',
				upstream_model: 'gpt-5.5',
				upstream_response_model: 'gpt-5.4',
				upstream_model_mismatch: true,
				request_type: 'sync',
				input_tokens: 1,
				output_tokens: 1,
				cache_read_tokens: 0,
				cache_creation_tokens: 0,
				duration_ms: 10,
			}],
			total: 1,
			pages: 1,
		})
		getStats.mockReset().mockResolvedValue({
			total_requests: 0, total_input_tokens: 0, total_output_tokens: 0,
			total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0,
		})
		getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
		getModelStats.mockReset().mockResolvedValue({ models: [] })
		saveAs.mockClear()
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	it('submits an admin export task without loading history pages', async () => {
    const wrapper = mountRouteFilteredUsageView()
    vi.advanceTimersByTime(120)
    await flushPromises()
    ;(wrapper.vm as any).filters.native_compaction_v2 = true
    exportList.mockClear()
    await (wrapper.vm as any).exportToExcel()
    expect(submitExport).toHaveBeenCalledWith(expect.objectContaining({ native_compaction_v2: true }))
    expect(exportList).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('admin UsageView live log', () => {
  let atTop = true
  const LiveUsageTableStub = {
    name: 'UsageTable',
    props: ['data', 'loading', 'rowClass'],
    methods: { isAtTop: () => atTop, scrollToTop: () => undefined },
    // The "N new records" anchor sits in the table's above-table slot (7j-4).
    template: '<div><slot name="above-table" /></div>',
  }
  const page = (...keys: string[]) => ({
    items: keys.map((key) => {
      const [source, id] = key.split(':')
      return { id: Number(id), source: source === 'usage' ? undefined : source, user_id: 1, model: 'm', created_at: '' }
    }),
    total: keys.length,
    pages: 1,
  })

  beforeEach(() => {
    vi.useFakeTimers()
    atTop = true
    Object.keys(routeQuery).forEach((key) => delete routeQuery[key])
    getStats.mockReset().mockResolvedValue({ total_requests: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0 })
    getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockReset().mockResolvedValue({ models: [] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const mountLive = () => mount(UsageView, {
    global: { stubs: {
      AppLayout: AppLayoutStub, UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: UsageFiltersStub,
      UsageTable: LiveUsageTableStub, UsageExportProgress: true, UsageCleanupDialog: true,
      UserBalanceHistoryModal: true, Pagination: true, Select: true,
      DateRangePicker: true, Icon: true, TokenUsageTrend: true,
      ModelDistributionChart: true, GroupDistributionChart: true,
      EndpointDistributionChart: true, UserTokenRanking: true,
    } },
  })
  const shownIn = (wrapper: ReturnType<typeof mountLive>) => () =>
    (wrapper.findComponent(LiveUsageTableStub).props('data') as Array<{ id: number; source?: string }>)
      .map((row) => `${row.source ?? 'usage'}:${row.id}`)

  it('follows new records at the top on page 1, newest first, with the list top in view; otherwise only counts them', async () => {
    list.mockReset().mockResolvedValue(page('usage:2', 'unbilled:2', 'usage:1'))
    const wrapper = mountLive()
    await flushPromises()
    const shown = shownIn(wrapper)
    expect(shown()).toEqual(['usage:2', 'unbilled:2', 'usage:1']) // the same id from two sources: two rows

    list.mockResolvedValue(page('usage:3', 'usage:2', 'unbilled:2', 'usage:1'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(shown()).toEqual(['usage:3', 'usage:2', 'unbilled:2', 'usage:1'])

    atTop = false // the user scrolled into the list
    list.mockResolvedValue(page('usage:4', 'usage:3', 'usage:2', 'unbilled:2', 'usage:1'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(shown()).toEqual(['usage:3', 'usage:2', 'unbilled:2', 'usage:1'])
    expect((wrapper.vm as any).liveUsage.pending.value).toBe(1)

    atTop = true
    ;(wrapper.vm as any).handleSort('model', 'asc') // not newest first: no following
    await flushPromises()
    list.mockResolvedValue(page('usage:5', 'usage:4', 'usage:3', 'usage:2', 'unbilled:2', 'usage:1'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(shown()).toEqual(['usage:4', 'usage:3', 'usage:2', 'unbilled:2', 'usage:1'])
    expect((wrapper.vm as any).liveUsage.pending.value).toBe(1)
    wrapper.unmount()
  })

  it('holds the list\'s 5 s check on the errors and ranking tabs while the cards go on, and checks at once on the way back (8.5a)', async () => {
    list.mockReset().mockResolvedValue(page('usage:1'))
    listErrorLogs.mockReset().mockResolvedValue({ items: [], total: 0 })
    const wrapper = mountLive()
    await flushPromises()
    const tabs = wrapper.findAll('[data-testid="usage-detail-tabs"] .seg__opt')
    const listed = list.mock.calls.length
    const stats = getStats.mock.calls.length

    await tabs[1].trigger('click') // errors
    await vi.advanceTimersByTimeAsync(30_000)
    expect(list.mock.calls.length).toBe(listed)
    expect(getStats.mock.calls.length).toBe(stats + 1)

    await tabs[0].trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    expect(list.mock.calls.length).toBe(listed + 1)
    wrapper.unmount()
  })

  it('offers the records that came in while away from the top as "N new records"; a click takes them in', async () => {
    list.mockReset().mockResolvedValue(page('usage:1'))
    const wrapper = mountLive()
    await flushPromises()
    const shown = shownIn(wrapper)
    expect(wrapper.find('[data-test="live-status"]').exists()).toBe(true)

    atTop = false
    list.mockResolvedValue(page('usage:2', 'usage:1'))
    await vi.advanceTimersByTimeAsync(5000)
    const notice = wrapper.get('[data-test="pending-changes"]')
    expect(notice.text()).toContain('admin.usage.newRecords')
    expect(shown()).toEqual(['usage:1'])

    await notice.trigger('click')
    await flushPromises()
    expect(shown()).toEqual(['usage:2', 'usage:1'])
    wrapper.unmount()
  })
})

/* Review items 17 and 20 (usage): one auto-refresh setting for every entry; the error list keeps its newest read. */
describe('admin UsageView live setting and error list order', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.keys(routeQuery).forEach((key) => delete routeQuery[key])
    list.mockReset().mockResolvedValue({ items: [], total: 0, pages: 0 })
    getStats.mockReset().mockResolvedValue({ total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 })
    getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockReset().mockResolvedValue({ models: [] })
  })
  afterEach(() => {
    Object.keys(routeQuery).forEach((key) => delete routeQuery[key])
    vi.useRealTimers()
  })

  it('pausing from the table head turns the bar\'s switch off, and turning it on resumes the head', async () => {
    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()
    const head = () => wrapper.findComponent({ name: 'LiveStatusIndicator' })
    expect(head().props('status')).toBe('live')
    await head().find('button').trigger('click')
    expect((wrapper.vm as any).liveOn).toBe(false)
    expect(head().props('status')).toBe('paused')
    ;(wrapper.vm as any).setLive(true)
    await flushPromises()
    expect(head().props('status')).toBe('live')
    await head().find('button').trigger('click')
    await head().find('button').trigger('click') // the head again: resumes the same setting
    expect((wrapper.vm as any).liveOn).toBe(true)
    wrapper.unmount()
  })

  it('a hidden tab pauses the polling without turning the switch off', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect((wrapper.vm as any).liveOn).toBe(true)
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(wrapper.findComponent({ name: 'LiveStatusIndicator' }).props('status')).toBe('live')
    wrapper.unmount()
    hidden.mockRestore()
  })

  it('keeps the newest status-code filter\'s rows and total when an older answer lands last', async () => {
    routeQuery.tab = 'errors'
    const waits: Array<(v: unknown) => void> = []
    listErrorLogs.mockReset().mockImplementation(() => new Promise((r) => waits.push(r)))
    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()
    const vm = wrapper.vm as any
    waits.splice(0).forEach((r) => r({ items: [], total: 0 }))
    await flushPromises()
    vm.filters.status_code = 429
    vm.loadAdminErrors() // A
    vm.filters.status_code = 502
    vm.loadAdminErrors() // B
    const [a, b] = waits.splice(0)
    b!({ items: [{ id: 2, status_code: 502 }], total: 1 })
    await flushPromises()
    a!({ items: [{ id: 1, status_code: 429 }, { id: 3, status_code: 429 }], total: 2 })
    await flushPromises()
    expect(vm.errRows.map((r: { id: number }) => r.id)).toEqual([2])
    expect(vm.errTotal).toBe(1)
    expect(vm.errLoading).toBe(false)
    wrapper.unmount()
  })
})

/* Review suggestion (usage yesterday comparison): yesterday's line is the whole site's day; a filter the trend follows,
   the upstream-model mismatch or a stream filter included, leaves it out. */
describe('admin UsageView yesterday comparison', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.keys(routeQuery).forEach((key) => delete routeQuery[key])
    list.mockReset().mockResolvedValue({ items: [], total: 0, pages: 0 })
    getStats.mockReset().mockResolvedValue({ total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 })
    getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockReset().mockResolvedValue({ models: [] })
    getUsageTrend.mockReset().mockResolvedValue({ trend: [{ date: '2026-11-28 01:00', requests: 3 }] })
  })
  afterEach(() => {
    vi.useRealTimers()
    Object.keys(routeQuery).forEach((key) => delete routeQuery[key])
  })

  it.each([
    ['upstream model mismatch', { upstream_model_mismatch: true }],
    ['stream', { stream: true }]
  ])('does not compare with the site\'s yesterday under a %s filter', async (_name, patch) => {
    // Yesterday's line belongs to "today" (round 17: no longer the default range); a link on today's date opens it.
    routeQuery.start_date = routeQuery.end_date = formatLocalDate(new Date())
    const wrapper = mountRouteFilteredUsageView()
    await flushPromises()
    const vm = wrapper.vm as any
    await vm.loadYesterday()
    expect(vm.yesterdayTrend).not.toBeNull()
    getUsageTrend.mockClear()
    Object.assign(vm.filters, patch)
    await vm.loadYesterday()
    expect(getUsageTrend).not.toHaveBeenCalled()
    expect(vm.yesterdayTrend).toBeNull()
    wrapper.unmount()
  })
})


// Round 11, F1: a page change, a sort or a refresh re-renders the page (the loading state, the new rows). The insight
// paper (KPI band, trend, distribution) and the request drawer were handed new objects on every such render, so they and
// their charts rendered again with nothing changed (70–78ms with 4x CPU at 980px, in the click's own frame).
describe('admin UsageView · what a reload leaves alone', () => {
  const mountView = () => mount(UsageView, {
    global: { stubs: {
      AppLayout: AppLayoutStub, UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: UsageFiltersStub,
      UsageTable: true, UsageExportProgress: true, UsageCleanupDialog: true, UserBalanceHistoryModal: true, Pagination: true,
      Select: true, Icon: true, UserTokenRanking: true, Teleport: true, OpsErrorLogTable: true,
    } },
  })

  beforeEach(() => {
    vi.useFakeTimers()
    list.mockReset().mockResolvedValue({ items: [{ id: 1, created_at: '2026-01-01T00:00:00Z' }], total: 1, pages: 1 })
    getStats.mockReset().mockResolvedValue({ total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 })
    getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockReset().mockResolvedValue({ models: [] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('hands the insight paper and the drawer the same values while the list reloads', async () => {
    const w = mountView()
    await flushPromises()
    vi.advanceTimersByTime(200)
    await flushPromises()
    const paper = () => w.findComponent({ name: 'UsageInsightPaper' })
    const drawer = () => w.findComponent({ name: 'UsageRequestDrawer' })
    const before = { span: paper().props('span'), models: paper().props('models'), endpoints: paper().props('endpoints'), list: drawer().props('list') }
    list.mockReturnValueOnce(new Promise(() => {}))
    ;(w.vm as unknown as { refreshData: () => void }).refreshData()
    await flushPromises()
    expect(w.findComponent({ name: 'UsageTable' }).props('loading')).toBe(true)
    expect(paper().props('span')).toBe(before.span)
    expect(paper().props('models')).toBe(before.models)
    expect(paper().props('endpoints')).toBe(before.endpoints)
    expect(drawer().props('list')).toBe(before.list)
    w.unmount()
  })

  // The rows on screen dim as one body while another page is on its way, not each row by its own class: the flag read
  // in every row's render re-rendered all of them, and a class on each row restyled every cell. Round 19 (stale while
  // revalidate): the manual refresh reads the same query again and leaves the rows undimmed (the progress bar runs).
  it('dims the table body, not each row, while another page loads; a manual refresh does not dim (round 19)', async () => {
    const w = mountView()
    await flushPromises()
    const table = () => w.findComponent({ name: 'UsageTable' })
    const row = { id: 1, created_at: '2026-01-01T00:00:00Z' }
    const vm = w.vm as unknown as { refreshData: () => void; handlePageChange: (page: number) => void }
    expect(table().props('dimmed')).toBe(false)
    list.mockReturnValueOnce(new Promise(() => {}))
    vm.refreshData()
    await flushPromises()
    expect([table().props('loading'), table().props('dimmed')]).toEqual([true, false])
    list.mockReturnValueOnce(new Promise(() => {}))
    vm.handlePageChange(2)
    await flushPromises()
    expect(table().props('dimmed')).toBe(true)
    expect(table().props('rowClass')(row, 0) ?? '').not.toContain('opacity-60')
    w.unmount()
  })
})

// Round 20, review 3: #7 the request drawer walks the rows the table shows (a refresh joins the table once measured and
// once a scroll has ended: for a moment the page's newer answer is not what the reader sees); #2 the table is told when
// another tab hides it.
describe('admin UsageView drawer and the rows the table shows', () => {
  const shownRows = ref<unknown[]>([])
  const TableShowing = defineComponent({
    name: 'UsageTable',
    props: ['columns', 'data', 'inactive', 'headFilters', 'picks', 'showCacheHitRate', 'showTokenSpeed', 'viewer', 'rowOpen'],
    emits: ['open', 'userClick'],
    setup(_, { expose }) {
      expose({ shownRows, isAtTop: () => true, scrollToTop: () => {} })
      return () => h('div')
    },
  })
  const mountView = () => mount(UsageView, {
    global: { stubs: {
      AppLayout: AppLayoutStub, UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: UsageFiltersStub, UsageTable: TableShowing,
      UsageExportProgress: true, UsageCleanupDialog: true, UserBalanceHistoryModal: true, Pagination: true, Select: true,
      DateRangePicker: true, Icon: true, TokenUsageTrend: true, ModelDistributionChart: true, GroupDistributionChart: true,
      EndpointDistributionChart: true, UserTokenRanking: true, Teleport: true, OpsErrorLogTable: true,
    } },
  })
  const record = (id: number) => ({ id, source: 'usage', created_at: '2026-01-01T00:00:00Z' })

  beforeEach(() => {
    vi.useFakeTimers()
    list.mockReset().mockResolvedValue({ items: [record(1), record(2)], total: 2, pages: 1 })
    getStats.mockReset().mockResolvedValue({ total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 })
    getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    getModelStats.mockReset().mockResolvedValue({ models: [] })
    listErrorLogs.mockReset().mockResolvedValue({ items: [], total: 0 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('steps through the rows on screen, and the table hears when the errors tab hides it', async () => {
    const w = mountView()
    await flushPromises()
    const table = w.findComponent(TableShowing)
    expect(table.props('inactive')).toBe(false)
    // Record 9 is still on screen; the page's newer answer (records 1 and 2) left it out.
    shownRows.value = [record(9), record(1), record(2)]
    table.vm.$emit('open', record(9))
    await flushPromises()
    const drawer = w.findComponent({ name: 'UsageRequestDrawer' })
    expect(drawer.props('list')).toEqual(['usage:9', 'usage:1', 'usage:2'])
    expect(drawer.props('index')).toBe(0)
    drawer.vm.$emit('step', 1)
    await flushPromises()
    expect(w.findComponent({ name: 'UsageRequestDrawer' }).props('row')).toMatchObject({ id: 1 })
    ;(w.vm as any).switchTab('errors')
    await flushPromises()
    expect(table.props('inactive')).toBe(true)
    w.unmount()
  })
})
