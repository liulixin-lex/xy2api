// Round 17 (owner: the usage pages get an RPM / TPM cell, and accepted that it ignores the page's filters): the admin
// page reads the site's last five minutes and hands them to the insight paper; the page task re-reads them on the live
// beat at most every 20 s, the manual refresh always; a failed read says "unknown". Round 17 review: they come from
// GET /admin/usage/rates (usage:view), not the dashboard stats an operator with only the usage module cannot read, and
// a failed read holds the 20 s throttle too.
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
vi.mock('@/api/admin/ops', () => ({ listErrorLogs: vi.fn() }))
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

describe('admin UsageView RPM / TPM (round 17)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    api.list.mockReset().mockResolvedValue({ items: [], total: 0, pages: 0 })
    api.getStats.mockReset().mockResolvedValue({ total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 })
    api.getSnapshotV2.mockReset().mockResolvedValue({ trend: [], models: [], groups: [] })
    api.getModelStats.mockReset().mockResolvedValue({ models: [] })
    api.getUsageTrend.mockReset().mockResolvedValue({ trend: [] })
    api.dashboardStats.mockReset().mockRejectedValue(new Error('403 ADMIN_PERMISSION_DENIED'))
    api.rates.mockReset().mockResolvedValue({ rpm: 412, tpm: 5_831_200 })
  })
  afterEach(() => vi.useRealTimers())

  it('hands the site RPM / TPM to the paper, whatever the filters', async () => {
    const w = mountView()
    expect(paper(w).props('ratesPhase')).toBe('loading')
    await flushPromises()
    expect(api.rates).toHaveBeenCalledTimes(1)
    expect(api.rates).toHaveBeenCalledWith(expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(api.dashboardStats).not.toHaveBeenCalled()
    expect(paper(w).props('rates')).toEqual({ rpm: 412, tpm: 5_831_200 })
    expect(paper(w).props('ratesPhase')).toBe('loaded')
    w.unmount()
  })

  it('asks again on the live beat at most every 20 s, and at once on the manual refresh', async () => {
    const w = mountView()
    await flushPromises()
    expect(api.rates).toHaveBeenCalledTimes(1)
    // a filter picked within 20 s reloads the list and runs its page tasks (the stats), but asks no rates
    const lists = api.list.mock.calls.length
    const stats = api.getStats.mock.calls.length
    paper(w).vm.$emit('filter', { model: 'gpt-6.2-astra' })
    await flushPromises()
    expect(api.list.mock.calls.length).toBeGreaterThan(lists)
    expect(api.getStats.mock.calls.length).toBeGreaterThan(stats)
    expect(api.rates).toHaveBeenCalledTimes(1)
    // the manual refresh always asks
    ;(w.vm as unknown as { refreshData: () => void }).refreshData()
    await flushPromises()
    expect(api.rates).toHaveBeenCalledTimes(2)
    api.rates.mockResolvedValue({ rpm: 9, tpm: 1200 })
    // the 30 s beat
    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()
    expect(api.rates).toHaveBeenCalledTimes(3)
    expect(paper(w).props('rates')).toEqual({ rpm: 9, tpm: 1200 })
    w.unmount()
  })

  it('says unknown when the read fails, rather than keep figures that no longer say "now"', async () => {
    api.rates.mockRejectedValue(new Error('500'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const w = mountView()
    await flushPromises()
    expect(paper(w).props('rates')).toBeNull()
    expect(paper(w).props('ratesPhase')).toBe('failed')
    w.unmount()
  })

  it('holds the 20 s throttle after a failed read: list loads within it ask nothing, the beat after it asks again', async () => {
    api.rates.mockRejectedValue(new Error('500'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const w = mountView()
    await flushPromises()
    expect(api.rates).toHaveBeenCalledTimes(1)
    expect(paper(w).props('ratesPhase')).toBe('failed')

    // filter changes and page loads run the page tasks; the failed read 0 s ago still holds the throttle
    paper(w).vm.$emit('filter', { model: 'gpt-6.2-astra' })
    await flushPromises()
    paper(w).vm.$emit('filter', { model: undefined })
    await flushPromises()
    expect(api.rates).toHaveBeenCalledTimes(1)

    api.rates.mockResolvedValue({ rpm: 3, tpm: 300 })
    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()
    expect(api.rates).toHaveBeenCalledTimes(2)
    expect(paper(w).props('rates')).toEqual({ rpm: 3, tpm: 300 })
    w.unmount()
  })
})
