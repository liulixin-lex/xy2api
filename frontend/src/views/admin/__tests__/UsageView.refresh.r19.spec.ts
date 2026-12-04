/**
 * Round 19 fix pass on the admin usage page's refresh:
 * - A5: a read identical to the one on its way joins it (two refreshes of a fixed range ask the trend, the groups, the
 *   errors and the rates once), a read with other parameters replaces it;
 * - A6: the manual refresh of the query on screen reads the stats alongside the list, whatever the list does (a slow
 *   list does not hold them, a failed one does not stop them), and the run after that list asks nothing again; a new
 *   query still waits for its list (the blocked state stays);
 * - A3: the RPM / TPM task hands its failure to the scheduler; a permanent one is not asked again on the beat;
 * - A7: a failed refresh of the model distribution is said to the paper (its rows stay).
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('@/components/usage/UsageExportTasks.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ props: ['scope'], setup(_, { expose }) { expose({ create: vi.fn() }); return {} }, template: '<div />' }) }
})

import UsageView from '../UsageView.vue'
// Round 19: the page's reads pass { signal } (aborted when a newer read or leaving the page replaces them); call
// assertions expect it as the last argument.

vi.mock('@/stores/adminSettings', () => ({ useAdminSettingsStore: () => ({ usageCacheHitRateEnabled: true, usageTokenSpeedEnabled: true, fetch: vi.fn() }) }))
// Round 19: the page takes its afterPaint from useAfterPaint (bound to the page); both run the work at once here.
vi.mock('@/components/admin/usage/afterPaint', () => ({ afterPaint: (fn: () => void) => fn(), useAfterPaint: () => (fn: () => void) => fn() }))

const api = vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() })
  return {
    list: vi.fn(),
    getStats: vi.fn(),
    getSnapshotV2: vi.fn(),
    getModelStats: vi.fn(),
    getUsageTrend: vi.fn(),
    dashboardStats: vi.fn(),
    rates: vi.fn(),
    listErrorLogs: vi.fn(),
  }
})

vi.mock('@/api/admin', () => ({
  adminAPI: {
    usage: { list: api.list, getStats: api.getStats, getRates: api.rates },
    dashboard: { getSnapshotV2: api.getSnapshotV2, getModelStats: api.getModelStats, getUsageTrend: api.getUsageTrend, getStats: api.dashboardStats },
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

const mountView = () => mount(UsageView, {
  global: { stubs: {
    AppLayout: { template: '<div><slot /></div>' }, UsageStatsCards: true, UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: true,
    UsageTable: true, UsageExportProgress: true, UsageCleanupDialog: true, UserBalanceHistoryModal: true, Pagination: true, Select: true,
    DateRangePicker: true, Icon: true, TokenUsageTrend: true, ModelDistributionChart: true, GroupDistributionChart: true,
    EndpointDistributionChart: true, UserTokenRanking: true,
  } },
})
const paper = (w: ReturnType<typeof mountView>) => w.findComponent({ name: 'UsageInsightPaper' })


function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const stats = (n: number) => ({ total_requests: n, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 })
const refresh = (w: ReturnType<typeof mountView>) => (w.vm as unknown as { refreshData: () => void }).refreshData()

describe('admin UsageView refresh (round 19 fix pass)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    api.list.mockReset().mockResolvedValue({ items: [], total: 0, pages: 0 })
    api.getStats.mockReset().mockResolvedValue(stats(1))
    api.getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    api.getModelStats.mockReset().mockResolvedValue({ models: [] })
    api.getUsageTrend.mockReset().mockResolvedValue({ trend: [] })
    api.dashboardStats.mockReset()
    api.rates.mockReset().mockResolvedValue({ rpm: 1, tpm: 2 })
    api.listErrorLogs.mockReset().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20 })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('A5: two refreshes of a fixed range ask the trend, the errors and the rates once each', async () => {
    const w = mountView()
    await vi.advanceTimersByTimeAsync(200)
    await flushPromises()
    ;(w.vm as unknown as { applyCustom: (s: { start: string; end: string }) => void }).applyCustom({ start: '2026-05-01', end: '2026-05-03' })
    await flushPromises()
    w.findAllComponents({ name: 'UiSegmented' }).find((c) => c.attributes('data-testid') === 'usage-detail-tabs')!.vm.$emit('update:modelValue', 'errors')
    await flushPromises()
    const trend = deferred<unknown>()
    api.getSnapshotV2.mockClear().mockReturnValueOnce(trend.promise)
    api.listErrorLogs.mockClear()
    api.rates.mockClear()
    refresh(w)
    refresh(w)
    await flushPromises()
    expect(api.getSnapshotV2).toHaveBeenCalledTimes(1)
    expect(api.getSnapshotV2.mock.calls[0][1].signal.aborted).toBe(false)
    expect(api.listErrorLogs).toHaveBeenCalledTimes(1)
    expect(api.rates).toHaveBeenCalledTimes(1)
    trend.resolve({ trend: [{ date: '2026-05-01' }], groups: [] })
    await flushPromises()
    expect(paper(w).props('trend')).toEqual([{ date: '2026-05-01' }])
    w.unmount()
  })

  it('A6: the manual refresh reads the stats alongside a slow list, and the run after the list asks nothing again', async () => {
    const w = mountView()
    await flushPromises()
    expect(api.getStats).toHaveBeenCalledTimes(1)
    const slow = deferred<unknown>()
    api.list.mockReturnValueOnce(slow.promise)
    api.getStats.mockResolvedValueOnce(stats(7))
    refresh(w)
    await flushPromises()
    expect(api.getStats).toHaveBeenCalledTimes(2)
    expect(paper(w).props('stats')).toEqual(stats(7))
    slow.resolve({ items: [], total: 0, pages: 0 })
    await flushPromises()
    expect(api.getStats).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(30_000) // the beat goes on
    expect(api.getStats).toHaveBeenCalledTimes(3)
    w.unmount()
  })

  it('A6: a failed list does not stop the refreshed stats', async () => {
    const w = mountView()
    await flushPromises()
    api.list.mockRejectedValueOnce({ status: 502 })
    api.getStats.mockResolvedValueOnce(stats(9))
    refresh(w)
    await flushPromises()
    expect(api.getStats).toHaveBeenCalledTimes(2)
    expect(paper(w).props('stats')).toEqual(stats(9))
    expect(paper(w).props('statsPhase')).toBe('loaded')
    w.unmount()
  })

  it('A6: a new query still waits for its list: a failed list leaves its stats blocked', async () => {
    const w = mountView()
    await flushPromises()
    api.list.mockRejectedValue({ status: 502 })
    paper(w).vm.$emit('filter', { model: 'gpt-x' })
    await flushPromises()
    expect(api.getStats).toHaveBeenCalledTimes(1)
    expect(paper(w).props('statsPhase')).toBe('blocked')
    refresh(w) // the stats on screen are another query's: the refresh waits for the list too
    await flushPromises()
    expect(api.getStats).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('A3: a permanently refused RPM / TPM read is not asked again on the beat; the manual refresh asks', async () => {
    const w = mountView()
    await flushPromises()
    api.rates.mockReset().mockRejectedValue({ status: 403 })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(api.rates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(api.rates).toHaveBeenCalledTimes(1)
    expect(paper(w).props('ratesPhase')).toBe('failed')
    api.rates.mockResolvedValue({ rpm: 5, tpm: 6 })
    refresh(w)
    await flushPromises()
    expect(api.rates).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(31_000)
    expect(api.rates).toHaveBeenCalledTimes(3)
    w.unmount()
  })

  it('A7: says a failed refresh of the model distribution to the paper, which keeps its rows', async () => {
    api.getModelStats.mockResolvedValue({ models: [{ model: 'm1', requests: 1 }] })
    const w = mountView()
    await flushPromises()
    expect(paper(w).props('modelsFailed')).toBe(false)
    api.getModelStats.mockRejectedValue({ status: 502 })
    refresh(w)
    await flushPromises()
    expect(paper(w).props('modelsFailed')).toBe(true)
    expect(paper(w).props('models').requested).toEqual([{ model: 'm1', requests: 1 }])
    api.getModelStats.mockResolvedValue({ models: [{ model: 'm1', requests: 2 }] })
    refresh(w)
    await flushPromises()
    expect(paper(w).props('modelsFailed')).toBe(false)
    w.unmount()
  })
})
