// Round 17 (owner): the admin usage page's presets are today · last 24 hours · 7 days · 30 days · custom, and "last 24
// hours" is the default — a rolling window, now − 24 h … now. Its reads (records, figures, model and group
// distributions, the errors tab, the ranking, the export) send start_time / end_time computed at each request, so the
// live beat slides it; the trend keeps whole-hour buckets (yesterday and today by the hour, as the dashboard). Every
// other preset sends start_date / end_date as before.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { submitExport } = vi.hoisted(() => ({ submitExport: vi.fn().mockResolvedValue(undefined) }))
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
    list: vi.fn(),
    getStats: vi.fn(),
    getSnapshotV2: vi.fn(),
    getModelStats: vi.fn(),
    getUsageTrend: vi.fn(),
    dashboardStats: vi.fn(),
    listErrorLogs: vi.fn(),
  }
})

vi.mock('@/api/admin', () => ({
  adminAPI: {
    usage: { list: api.list, getStats: api.getStats },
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

const RankingStub = { name: 'UserTokenRanking', props: ['startDate', 'endDate', 'rolling', 'filters', 'model'], setup: (_: unknown, { expose }: { expose: (e: object) => void }) => { expose({ reload: vi.fn() }); return {} }, template: '<div />' }
const mountView = () => mount(UsageView, {
  global: { stubs: {
    AppLayout: { template: '<div><slot /></div>' }, PageBar: { template: '<div><slot name="scope" /><slot name="actions" /></div>' },
    UsageInsightPaper: true, UsageRequestDrawer: true, UsageFilters: true, UsageTable: true, UsageCleanupDialog: true,
    UserBalanceHistoryModal: true, Pagination: true, OpsErrorLogTable: true, OpsErrorDetailModal: true, UserTokenRanking: RankingStub,
  } },
})
type View = ReturnType<typeof mountView>
const vm = (w: View) => w.vm as unknown as { switchTab: (t: string) => void; resetFilters: () => void; exportToExcel: () => Promise<void> }
const paper = (w: View) => w.findComponent({ name: 'UsageInsightPaper' })
const range = (w: View) => w.findComponent(InsightRange)

const NOW = new Date(2026, 11, 3, 10, 15, 0) // 3 Dec 2026, 10:15 local
const H24 = 24 * 3_600_000
type Params = Record<string, unknown>
const last = (fn: { mock: { calls: unknown[][] } }) => fn.mock.calls.at(-1)?.[0] as Params
/** A rolling window ending within [from, to]: exactly 24 hours, RFC3339 in UTC, and no dates beside it. */
function expectRolling(p: Params, from = NOW.getTime(), to = from + 1_000) {
  expect(p.start_date).toBeUndefined()
  expect(p.end_date).toBeUndefined()
  expect(p.start_time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/)
  expect(p.end_time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/)
  const start = Date.parse(p.start_time as string)
  const end = Date.parse(p.end_time as string)
  expect(end - start).toBe(H24)
  expect(end).toBeGreaterThanOrEqual(from)
  expect(end).toBeLessThanOrEqual(to)
}
function expectDates(p: Params, start: string, end: string) {
  expect(p).toMatchObject({ start_date: start, end_date: end })
  expect(p.start_time).toBeUndefined()
  expect(p.end_time).toBeUndefined()
}
const snapshotCalls = () => api.getSnapshotV2.mock.calls.map((c) => c[0] as Params)

async function opened() {
  const w = mountView()
  await flushPromises()
  await vi.advanceTimersByTimeAsync(120) // the chart read waits a beat after the list
  await flushPromises()
  return w
}

describe('admin UsageView · last 24 hours (round 17)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    api.list.mockReset().mockResolvedValue({ items: [], total: 0, pages: 0 })
    api.getStats.mockReset().mockResolvedValue({ total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_cache_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 })
    api.getSnapshotV2.mockReset().mockResolvedValue({ trend: [], groups: [] })
    api.getModelStats.mockReset().mockResolvedValue({ models: [] })
    api.getUsageTrend.mockReset().mockResolvedValue({ trend: [] })
    api.dashboardStats.mockReset().mockResolvedValue({ rpm: 1, tpm: 2 })
    api.listErrorLogs.mockReset().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20 })
    submitExport.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  it('opens on the last 24 hours and reads the rolling window', async () => {
    const w = await opened()

    expect(range(w).props('modelValue')).toBe('h24')
    expect(range(w).props('ranges')).toEqual(['today', 'h24', 'd7', 'd30', 'custom'])
    expect(range(w).props('rolling')).toBe(true)
    expect(paper(w).props('range')).toBe('h24')
    expect(paper(w).props('gran')).toBe('hour')
    expect(paper(w).props('rangeText')).toBe('admin.insight.range.h24')
    expect(paper(w).props('span')).toEqual({ start: '2026-12-02', end: '2026-12-03' })

    expectRolling(last(api.list))
    expectRolling(last(api.getStats))
    expectRolling(last(api.getModelStats))
    // The trend: yesterday and today by the hour (the paper keeps the last 24 whole hours); the groups: the window.
    const [trend, groups] = [snapshotCalls().find((p) => p.include_trend), snapshotCalls().find((p) => !p.include_trend)]
    expect(snapshotCalls()).toHaveLength(2)
    expectDates(trend!, '2026-12-02', '2026-12-03')
    expect(trend).toMatchObject({ granularity: 'hour', include_group_stats: false })
    expectRolling(groups!, NOW.getTime(), NOW.getTime() + 1_000)
    expect(groups).toMatchObject({ include_group_stats: true })
    // Yesterday's comparison line belongs to "today" only.
    expect(api.getUsageTrend).not.toHaveBeenCalled()
    w.unmount()
  })

  it('slides the window on the live beat: each read computes it again', async () => {
    const w = await opened()
    const firstEnd = Date.parse(last(api.getStats).end_time as string)

    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()

    const stats = last(api.getStats)
    expectRolling(stats, NOW.getTime() + 30_000, NOW.getTime() + 31_500)
    expect(Date.parse(stats.end_time as string)).toBeGreaterThan(firstEnd)
    // the list's 5 s check asks with the moved window too
    expectRolling(last(api.list), NOW.getTime() + 25_000, NOW.getTime() + 31_500)
    w.unmount()
  })

  it.each([
    ['today', '2026-12-03', '2026-12-03', 'hour'],
    ['d7', '2026-11-27', '2026-12-03', 'day'],
    ['d30', '2026-11-04', '2026-12-03', 'day'],
  ] as const)('%s sends its dates, as before', async (preset, start, end, gran) => {
    const w = await opened()
    api.getSnapshotV2.mockClear()

    range(w).vm.$emit('update:model-value', preset)
    await flushPromises()

    expect(range(w).props('modelValue')).toBe(preset)
    expectDates(last(api.list), start, end)
    expectDates(last(api.getStats), start, end)
    expectDates(last(api.getModelStats), start, end)
    expect(snapshotCalls()).toHaveLength(1)
    expectDates(snapshotCalls()[0], start, end)
    expect(snapshotCalls()[0]).toMatchObject({ granularity: gran, include_trend: true, include_group_stats: true })
    w.unmount()
  })

  it('a custom span sends its dates; picking the last 24 hours again reads the window', async () => {
    const w = await opened()
    range(w).vm.$emit('apply-custom', { start: '2026-11-01', end: '2026-11-02' })
    await flushPromises()
    expect(range(w).props('modelValue')).toBe('custom')
    expectDates(last(api.list), '2026-11-01', '2026-11-02')
    expectDates(last(api.getStats), '2026-11-01', '2026-11-02')

    range(w).vm.$emit('update:model-value', 'h24')
    await flushPromises()
    expect(range(w).props('modelValue')).toBe('h24')
    expect(paper(w).props('gran')).toBe('hour')
    expectRolling(last(api.list))
    expectRolling(last(api.getStats))
    expectRolling(last(api.getModelStats))
    w.unmount()
  })

  it('"reset" goes back to the last 24 hours', async () => {
    const w = await opened()
    range(w).vm.$emit('update:model-value', 'd30')
    await flushPromises()
    expectDates(last(api.list), '2026-11-04', '2026-12-03')

    vm(w).resetFilters()
    await flushPromises()
    expect(range(w).props('modelValue')).toBe('h24')
    expect(paper(w).props('range')).toBe('h24')
    expect(paper(w).props('gran')).toBe('hour')
    expectRolling(last(api.list))
    expectRolling(last(api.getStats))
    w.unmount()
  })

  it('reads the last 24 hours by the hour only', async () => {
    const w = await opened()
    const reads = api.getSnapshotV2.mock.calls.length
    paper(w).vm.$emit('update:gran', 'day')
    await flushPromises()
    expect(paper(w).props('gran')).toBe('hour')
    expect(api.getSnapshotV2.mock.calls.length).toBe(reads)
    w.unmount()
  })

  it('the errors tab and the ranking read the window; today reads its day', async () => {
    const w = await opened()
    vm(w).switchTab('errors')
    await flushPromises()
    const err = last(api.listErrorLogs)
    expectRolling(err)

    vm(w).switchTab('ranking')
    await flushPromises()
    const ranking = w.findComponent({ name: 'UserTokenRanking' })
    expect(ranking.props('rolling')).toBe(true)

    vm(w).switchTab('errors')
    range(w).vm.$emit('update:model-value', 'today')
    await flushPromises()
    expect(last(api.listErrorLogs)).toMatchObject({
      start_time: new Date(2026, 11, 3, 0, 0, 0).toISOString(),
      end_time: new Date(2026, 11, 3, 23, 59, 59, 999).toISOString(),
    })
    expect(ranking.props('rolling')).toBe(false)
    expect(ranking.props('startDate')).toBe('2026-12-03')
    w.unmount()
  })

  it('the export takes the range on screen', async () => {
    const w = await opened()
    await vm(w).exportToExcel()
    expectRolling(last(submitExport))

    range(w).vm.$emit('update:model-value', 'd7')
    await flushPromises()
    await vm(w).exportToExcel()
    expectDates(last(submitExport), '2026-11-27', '2026-12-03')
    w.unmount()
  })
})
