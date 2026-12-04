// Round 17 review, admin usage page: the cleanup dialog opens without days from the rolling 24 hours; the export sends
// only what it accepts (not the errors tab's filters); the errors and ranking tabs read the window again when shown
// again, and a cleared hidden error list is not filled back in by an earlier read; each distribution's window goes to
// the paper (its drawer reads the same one); the trend and the groups settle on their own.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { submitExport, rankingReload } = vi.hoisted(() => ({ submitExport: vi.fn().mockResolvedValue(undefined), rankingReload: vi.fn() }))
vi.mock('@/components/usage/UsageExportTasks.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ props: ['scope'], setup(_, { expose }) { expose({ create: submitExport }); return {} }, template: '<div />' }) }
})

import UsageView from '../UsageView.vue'
import InsightRange from '@/components/admin/insight/InsightRange.vue'

vi.mock('@/stores/adminSettings', () => ({ useAdminSettingsStore: () => ({ usageCacheHitRateEnabled: true, usageTokenSpeedEnabled: true, fetch: vi.fn() }) }))
// Round 19: the page takes its afterPaint from useAfterPaint (bound to the page); both run the work at once here.
vi.mock('@/components/admin/usage/afterPaint', () => ({ afterPaint: (fn: () => void) => fn(), useAfterPaint: () => (fn: () => void) => fn() }))

const api = vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() })
  return {
    list: vi.fn(), getStats: vi.fn(), getRates: vi.fn(), getSnapshotV2: vi.fn(), getModelStats: vi.fn(), getUsageTrend: vi.fn(), listErrorLogs: vi.fn(),
  }
})
vi.mock('@/api/admin', () => ({
  adminAPI: {
    usage: { list: api.list, getStats: api.getStats, getRates: api.getRates },
    dashboard: { getSnapshotV2: api.getSnapshotV2, getModelStats: api.getModelStats, getUsageTrend: api.getUsageTrend },
    users: { getById: vi.fn() },
    accounts: { getById: vi.fn() },
  },
}))
vi.mock('@/api/admin/usage', () => ({ adminUsageAPI: { list: vi.fn() } }))
vi.mock('file-saver', () => ({ saveAs: vi.fn() }))
vi.mock('@/api/admin/ops', () => ({ listErrorLogs: api.listErrorLogs }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showWarning: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn() }) }))
vi.mock('@/utils/format', () => ({
  formatReasoningEffort: (value: string | null | undefined) => value ?? '-',
  formatUsdTotal: (value: number | null | undefined) => `$${value ?? 0}`,
}))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }) }))

const RankingStub = { name: 'UserTokenRanking', props: ['startDate', 'endDate', 'rolling', 'filters', 'model'], setup: (_: unknown, { expose }: { expose: (e: object) => void }) => { expose({ reload: rankingReload }); return {} }, template: '<div />' }
const FiltersStub = { name: 'UsageFilters', props: ['modelValue', 'mode', 'startDate', 'endDate'], emits: ['update:modelValue', 'change'], template: '<div />' }
const CleanupStub = { name: 'UsageCleanupDialog', props: ['show', 'filters', 'startDate', 'endDate'], template: '<div />' }
const ErrorTableStub = { name: 'OpsErrorLogTable', props: ['rows', 'total', 'loading'], template: '<div />' }
const mountView = () => mount(UsageView, {
  global: { stubs: {
    AppLayout: { template: '<div><slot /></div>' }, PageBar: { template: '<div><slot name="scope" /><slot name="actions" /></div>' },
    UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: FiltersStub, UsageTable: true, UsageCleanupDialog: CleanupStub,
    UserBalanceHistoryModal: true, Pagination: true, OpsErrorLogTable: ErrorTableStub, OpsErrorDetailModal: true, UserTokenRanking: RankingStub,
  } },
})
type View = ReturnType<typeof mountView>
const vm = (w: View) => w.vm as unknown as { switchTab: (t: string) => void; exportToExcel: () => Promise<void>; openCleanupDialog: () => void }
const paper = (w: View) => w.findComponent({ name: 'UsageInsightPaper' })
const range = (w: View) => w.findComponent(InsightRange)
const cleanup = (w: View) => w.findComponent({ name: 'UsageCleanupDialog' })
const errorTable = (w: View) => w.findComponent({ name: 'OpsErrorLogTable' })

const NOW = new Date(2026, 11, 3, 10, 15, 0)
type Params = Record<string, unknown>
const last = (fn: { mock: { calls: unknown[][] } }) => fn.mock.calls.at(-1)?.[0] as Params
const errRow = (id: number) => ({ id, created_at: '2026-12-03T01:00:00Z', status_code: 429 })

async function opened() {
  const w = mountView()
  await flushPromises()
  await vi.advanceTimersByTimeAsync(120)
  await flushPromises()
  return w
}

describe('admin UsageView · round 17 review', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    for (const f of Object.values(api)) f.mockReset()
    api.list.mockResolvedValue({ items: [], total: 0, pages: 0 })
    api.getStats.mockResolvedValue({ total_requests: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0, endpoints: [] })
    api.getRates.mockResolvedValue({ rpm: 1, tpm: 2 })
    api.getSnapshotV2.mockResolvedValue({ trend: [], groups: [] })
    api.getModelStats.mockResolvedValue({ models: [] })
    api.getUsageTrend.mockResolvedValue({ trend: [] })
    api.listErrorLogs.mockResolvedValue({ items: [errRow(1)], total: 1, page: 1, page_size: 20 })
    submitExport.mockClear()
    rankingReload.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  it('opens the cleanup dialog without days from the last 24 hours, with the range\'s days otherwise', async () => {
    const w = await opened()
    vm(w).openCleanupDialog()
    await flushPromises()
    expect(cleanup(w).props('show')).toBe(true)
    expect(cleanup(w).props('startDate')).toBe('')
    expect(cleanup(w).props('endDate')).toBe('')

    range(w).vm.$emit('update:model-value', 'd7')
    await flushPromises()
    expect(cleanup(w).props('startDate')).toBe('2026-11-27')
    expect(cleanup(w).props('endDate')).toBe('2026-12-03')
    w.unmount()
  })

  it('exports only the parameters the export accepts, after the errors tab\'s filters were set', async () => {
    const w = await opened()
    vm(w).switchTab('errors')
    await flushPromises()
    const filters = w.findComponent({ name: 'UsageFilters' })
    filters.vm.$emit('update:modelValue', { ...filters.props('modelValue'), status_code: 429, error_phase: 'upstream', error_category: 'rate_limit', result: 'failed', user_id: 7 })
    await flushPromises()
    vm(w).switchTab('usage')
    await vm(w).exportToExcel()
    const sent = last(submitExport)
    for (const key of ['status_code', 'error_phase', 'error_category', 'result', 'page', 'page_size', 'exact_total']) expect(sent).not.toHaveProperty(key)
    expect(sent).toMatchObject({ user_id: 7, sort_by: 'created_at', sort_order: 'desc' })
    expect(sent.start_time).toMatch(/Z$/)
    for (const value of Object.values(sent)) expect(value).not.toBeNull()
    w.unmount()
  })

  it('reads the errors tab again when it is shown again on the last 24 hours (not on a calendar range)', async () => {
    const w = await opened()
    vm(w).switchTab('errors')
    await flushPromises()
    expect(api.listErrorLogs).toHaveBeenCalledTimes(1)
    const first = last(api.listErrorLogs)

    vm(w).switchTab('usage')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    vm(w).switchTab('errors')
    await flushPromises()
    expect(api.listErrorLogs).toHaveBeenCalledTimes(2)
    expect(Date.parse(last(api.listErrorLogs).end_time as string)).toBeGreaterThan(Date.parse(first.end_time as string))

    range(w).vm.$emit('update:model-value', 'd7')
    await flushPromises()
    const calls = api.listErrorLogs.mock.calls.length
    vm(w).switchTab('usage')
    vm(w).switchTab('errors')
    await flushPromises()
    expect(api.listErrorLogs.mock.calls.length).toBe(calls)
    w.unmount()
  })

  it('reloads the ranking when it is shown again on the last 24 hours', async () => {
    const w = await opened()
    vm(w).switchTab('ranking')
    await flushPromises()
    expect(rankingReload).not.toHaveBeenCalled() // its first mount reads by itself
    vm(w).switchTab('usage')
    vm(w).switchTab('ranking')
    await flushPromises()
    expect(rankingReload).toHaveBeenCalledTimes(1)

    range(w).vm.$emit('update:model-value', 'd30')
    await flushPromises()
    vm(w).switchTab('usage')
    vm(w).switchTab('ranking')
    await flushPromises()
    expect(rankingReload).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('keeps the hidden error list empty after a filter change, even when an earlier read answers late', async () => {
    const w = await opened()
    let answer!: (v: object) => void
    api.listErrorLogs.mockImplementationOnce(() => new Promise((res) => { answer = res }))
    vm(w).switchTab('errors')
    await flushPromises()
    vm(w).switchTab('usage')
    paper(w).vm.$emit('filter', { model: 'gpt-6.2-astra' })
    await flushPromises()
    expect(errorTable(w).props('rows')).toEqual([])

    answer({ items: [errRow(1), errRow(2)], total: 2, page: 1, page_size: 20 })
    await flushPromises()
    expect(errorTable(w).props('rows')).toEqual([])
    expect(errorTable(w).props('loading')).toBe(false)

    // shown again, it reads the new filter
    api.listErrorLogs.mockResolvedValue({ items: [errRow(3)], total: 1, page: 1, page_size: 20 })
    vm(w).switchTab('errors')
    await flushPromises()
    expect(last(api.listErrorLogs)).toMatchObject({ model: 'gpt-6.2-astra' })
    expect(errorTable(w).props('rows')).toEqual([errRow(3)])
    w.unmount()
  })

  it('hands the paper the window each distribution was read over', async () => {
    const w = await opened()
    const windows = paper(w).props('windows') as { model: Record<string, Params | null>; group: Params | null; endpoint: Params | null }
    const modelAsk = last(api.getModelStats)
    const groupAsk = api.getSnapshotV2.mock.calls.map((c) => c[0] as Params).find((p) => p.include_group_stats)!
    const statsAsk = api.getStats.mock.calls.map((c) => c[0] as Params)[0]
    expect(windows.model.requested).toEqual({ start_time: modelAsk.start_time, end_time: modelAsk.end_time })
    expect(windows.group).toEqual({ start_time: groupAsk.start_time, end_time: groupAsk.end_time })
    expect(windows.endpoint).toEqual({ start_time: statsAsk.start_time, end_time: statsAsk.end_time })

    // a calendar range reads by dates: no window
    range(w).vm.$emit('update:model-value', 'd7')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(120)
    await flushPromises()
    const after = paper(w).props('windows') as typeof windows
    expect(after.model.requested).toBeNull()
    expect(after.group).toBeNull()
    w.unmount()
  })

  it('shows the trend as soon as it answers, while the groups are still on their way (and the other way round)', async () => {
    const trend = [{ date: '2026-12-03 09:00', requests: 3 }]
    const groups = [{ group_id: 1, group_name: 'g', requests: 3 }]
    let answerGroups!: (v: object) => void
    api.getSnapshotV2.mockImplementation((p: Params) => (p.include_trend ? Promise.resolve({ trend, groups: [] }) : new Promise((res) => { answerGroups = res })))
    const w = await opened()
    expect(paper(w).props('trend')).toEqual(trend)
    expect(paper(w).props('trendFailed')).toBe(false)
    expect(paper(w).props('groups')).toEqual([])
    answerGroups({ groups })
    await flushPromises()
    expect(paper(w).props('groups')).toEqual(groups)
    expect(paper(w).props('groupsFailed')).toBe(false)

    // The groups first, the trend still pending.
    let answerTrend!: (v: object) => void
    const newer = [{ date: '2026-12-03 10:00', requests: 5 }]
    api.getSnapshotV2.mockImplementation((p: Params) => (p.include_trend ? new Promise((res) => { answerTrend = res }) : Promise.resolve({ groups: [] })))
    ;(w.vm as unknown as { refreshData: () => void }).refreshData()
    await flushPromises()
    expect(paper(w).props('groups')).toEqual([])
    expect(paper(w).props('trend')).toEqual(trend)
    answerTrend({ trend: newer })
    await flushPromises()
    expect(paper(w).props('trend')).toEqual(newer)
    w.unmount()
  })

  // Round 19 fix pass (A5): a read identical to the one on its way joins it (the refresh asks nothing new and takes its
  // answer); a read for another query replaces it, and the replaced read's late answer is still dropped.
  it('drops an answer that comes back after a newer read was asked', async () => {
    const stale = [{ date: '2026-12-03 08:00', requests: 1 }]
    let answerStale!: (v: object) => void
    api.getSnapshotV2.mockImplementation((p: Params) => (p.include_trend ? new Promise((res) => { answerStale = res }) : Promise.resolve({ groups: [] })))
    const w = await opened()
    const trendReads = () => api.getSnapshotV2.mock.calls.filter(([p]) => (p as Params).include_trend).length
    const asked = trendReads()
    ;(w.vm as unknown as { refreshData: () => void }).refreshData() // the same query: joins the read on its way
    await flushPromises()
    expect(trendReads()).toBe(asked)

    const fresh = [{ date: '2026-12-03 10:00', requests: 5 }]
    api.getSnapshotV2.mockImplementation((p: Params) => Promise.resolve(p.include_trend ? { trend: fresh } : { groups: [] }))
    paper(w).vm.$emit('filter', { model: 'gpt-x' }) // another query: replaces it
    await flushPromises()
    expect(trendReads()).toBe(asked + 1)
    answerStale({ trend: stale })
    await flushPromises()
    expect(paper(w).props('trend')).toEqual(fresh)
    w.unmount()
  })

  it('on a calendar range one combined read: its failure marks both panels', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const w = await opened()
    api.getSnapshotV2.mockRejectedValue(new Error('500'))
    range(w).vm.$emit('update:model-value', 'd7')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(120)
    await flushPromises()
    const asked = last(api.getSnapshotV2)
    expect(asked).toMatchObject({ include_trend: true, include_group_stats: true })
    expect(paper(w).props('trendFailed')).toBe(true)
    expect(paper(w).props('groupsFailed')).toBe(true)

    const trend = [{ date: '2026-12-01', requests: 2 }]
    const groups = [{ group_id: 1, group_name: 'g', requests: 2 }]
    api.getSnapshotV2.mockResolvedValue({ trend, groups })
    ;(w.vm as unknown as { refreshData: () => void }).refreshData()
    await flushPromises()
    expect(paper(w).props('trend')).toEqual(trend)
    expect(paper(w).props('groups')).toEqual(groups)
    expect(paper(w).props('trendFailed')).toBe(false)
    expect(paper(w).props('groupsFailed')).toBe(false)
    w.unmount()
  })

  it('commits the trend and the groups on their own: one failing marks only its panel', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const trend = [{ date: '2026-12-03 09:00', requests: 3 }]
    const groups = [{ group_id: 1, group_name: 'g', requests: 3 }]
    api.getSnapshotV2.mockImplementation((p: Params) => (p.include_trend ? Promise.resolve({ trend, groups: [] }) : Promise.reject(new Error('500'))))
    const w = await opened()
    expect(paper(w).props('trend')).toEqual(trend)
    expect(paper(w).props('trendFailed')).toBe(false)
    expect(paper(w).props('groups')).toEqual([])
    expect(paper(w).props('groupsFailed')).toBe(true)

    api.getSnapshotV2.mockImplementation((p: Params) => (p.include_trend ? Promise.reject(new Error('500')) : Promise.resolve({ groups })))
    ;(w.vm as unknown as { refreshData: () => void }).refreshData()
    await flushPromises()
    expect(paper(w).props('groups')).toEqual(groups)
    expect(paper(w).props('groupsFailed')).toBe(false)
    // Round 19 (R10): a failed refresh of the same query keeps the trend on screen and marks its panel (until round 19
    // the trend was emptied); a new query that fails still clears it (the calendar-range case above).
    expect(paper(w).props('trend')).toEqual(trend)
    expect(paper(w).props('trendFailed')).toBe(true)
    w.unmount()
  })
})
