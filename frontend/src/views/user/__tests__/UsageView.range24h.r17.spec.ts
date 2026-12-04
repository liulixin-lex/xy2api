// Round 17 (owner): the user usage page's presets are today · last 24 hours · 7 days · 30 days · custom, and "last 24
// hours" is the default — a rolling window, now − 24 h … now. Its reads (records, figures, models, groups, error
// requests, the export) send start_time / end_time computed at each request, so the automatic refresh slides it; the
// trend keeps whole-hour buckets (from the date of the oldest of the 24 hours to today by the hour, as the dashboard).
// Every other preset sends start_date / end_date as before.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { submitExport } = vi.hoisted(() => ({ submitExport: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/components/usage/UsageExportTasks.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ props: ['scope'], setup(_, { expose }) { expose({ create: submitExport }); return {} }, template: '<div />' }) }
})

import UsageView from '../UsageView.vue'
import InsightRange from '@/components/admin/insight/InsightRange.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'

const routeState = vi.hoisted(() => ({ query: {} as Record<string, string> }))
vi.mock('vue-router', () => ({ useRoute: () => routeState, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))

const api = vi.hoisted(() => ({
  query: vi.fn(),
  getStats: vi.fn(),
  getDashboardModels: vi.fn(),
  getDashboardSnapshotV2: vi.fn(),
  getDashboardTrend: vi.fn(),
  getRates: vi.fn(),
  listMyErrorRequests: vi.fn(),
  keys: vi.fn(),
  groups: vi.fn(),
}))
vi.mock('@/api', () => ({
  usageAPI: {
    query: api.query,
    getStats: api.getStats,
    getDashboardModels: api.getDashboardModels,
    getDashboardSnapshotV2: api.getDashboardSnapshotV2,
    getDashboardTrend: api.getDashboardTrend,
    getRates: api.getRates,
    listMyErrorRequests: api.listMyErrorRequests,
  },
  keysAPI: { list: api.keys },
  userGroupsAPI: { getAvailable: api.groups },
}))
vi.mock('@/stores/app', () => ({
  useAppStore: () => ({
    showError: vi.fn(), showWarning: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn(),
    cachedPublicSettings: { allow_user_view_error_requests: true },
  }),
}))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const stub = { template: '<div />' }
const mountView = () => mount(UsageView, {
  global: { stubs: {
    AppLayout: { template: '<div><slot /></div>' },
    PageBar: { name: 'PageBar', emits: ['update:autoRefresh', 'refresh'], template: '<div><slot name="scope" /><slot name="actions" /></div>' },
    UiPopover: { template: '<div><slot /></div>' }, Pagination: true, Select: true, Icon: true,
    UsageTable: stub, UserRequestDrawer: stub,
    UserErrorRequestsTable: { ...stub, name: 'UserErrorRequestsTable' },
    UserUsageInsight: { ...stub, name: 'UserUsageInsight', props: ['range', 'span', 'gran', 'rangeText', 'filters'], emits: ['update:gran', 'filter'] },
  } },
})
type View = ReturnType<typeof mountView>
const range = (w: View) => w.findComponent(InsightRange)
const insight = (w: View) => w.findComponent({ name: 'UserUsageInsight' })
const vm = (w: View) => w.vm as unknown as { resetFilters: () => void; exportToCSV: () => Promise<void> }

const NOW = new Date(2026, 11, 3, 10, 15, 0) // 3 Dec 2026, 10:15 local
const H24 = 24 * 3_600_000
type Params = Record<string, unknown>
const last = (fn: { mock: { calls: unknown[][] } }) => fn.mock.calls.at(-1)?.[0] as Params
function expectRolling(p: Params, from = NOW.getTime(), to = from + 1_000) {
  expect(p.start_date).toBeUndefined()
  expect(p.end_date).toBeUndefined()
  expect(p.end_time).toMatch(/Z$/)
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
const snapshots = () => api.getDashboardSnapshotV2.mock.calls.map((c) => c[0] as Params)

describe('user UsageView · last 24 hours (round 17)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] })
    routeState.query = {}
    for (const f of Object.values(api)) f.mockReset()
    api.query.mockResolvedValue({ items: [], total: 0, pages: 0 })
    api.getStats.mockResolvedValue({ total_requests: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, endpoints: [] })
    api.getDashboardModels.mockResolvedValue({ models: [] })
    api.getDashboardSnapshotV2.mockResolvedValue({ generated_at: '2026-12-03T02:15:00Z', trend: [], groups: [] })
    api.getDashboardTrend.mockResolvedValue({ trend: [] })
    api.getRates.mockResolvedValue({ rpm: 1, tpm: 2 })
    api.listMyErrorRequests.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 0 })
    api.keys.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100, pages: 1 })
    api.groups.mockResolvedValue([])
    submitExport.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  it('opens on the last 24 hours and reads the rolling window', async () => {
    const w = mountView()
    await flushPromises()

    expect(range(w).props('modelValue')).toBe('h24')
    expect(range(w).props('ranges')).toEqual(['today', 'h24', 'd7', 'd30', 'custom'])
    expect(range(w).props('rolling')).toBe(true)
    expect(insight(w).props('range')).toBe('h24')
    expect(insight(w).props('gran')).toBe('hour')
    expect(insight(w).props('rangeText')).toBe('admin.insight.range.h24')

    expectRolling(last(api.query))
    expectRolling(last(api.getStats))
    expectRolling(last(api.getDashboardModels))
    expect(snapshots()).toHaveLength(2)
    const trend = snapshots().find((p) => p.include_trend)!
    const groups = snapshots().find((p) => !p.include_trend)!
    expectDates(trend, '2026-12-02', '2026-12-03')
    expect(trend).toMatchObject({ granularity: 'hour', include_group_stats: false })
    expectRolling(groups)
    expect(groups).toMatchObject({ include_group_stats: true })
    expect(api.getDashboardTrend).not.toHaveBeenCalled() // yesterday's line belongs to "today"
    w.unmount()
  })

  it('slides the window on the automatic refresh', async () => {
    // Round 19: the automatic refresh runs on the page's refresh scheduler (one setTimeout, the performance clock).
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] })
    const w = mountView()
    await flushPromises()
    w.findComponent({ name: 'PageBar' }).vm.$emit('update:autoRefresh', true)
    await flushPromises()

    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()

    expectRolling(last(api.query), NOW.getTime() + 30_000)
    expectRolling(last(api.getStats), NOW.getTime() + 30_000)
    expectRolling(last(api.getDashboardModels), NOW.getTime() + 30_000)
    w.unmount()
  })

  it.each([
    ['today', '2026-12-03', '2026-12-03', 'hour'],
    ['d7', '2026-11-27', '2026-12-03', 'day'],
    ['d30', '2026-11-04', '2026-12-03', 'day'],
  ] as const)('%s sends its dates, as before', async (preset, start, end, gran) => {
    const w = mountView()
    await flushPromises()
    api.getDashboardSnapshotV2.mockClear()

    range(w).vm.$emit('update:model-value', preset)
    await flushPromises()

    expect(range(w).props('modelValue')).toBe(preset)
    expectDates(last(api.query), start, end)
    expectDates(last(api.getStats), start, end)
    expectDates(last(api.getDashboardModels), start, end)
    expect(snapshots()).toHaveLength(1)
    expectDates(snapshots()[0], start, end)
    expect(snapshots()[0]).toMatchObject({ granularity: gran, include_trend: true, include_group_stats: true })
    w.unmount()
  })

  it('a custom span sends its dates; "reset" goes back to the last 24 hours', async () => {
    const w = mountView()
    await flushPromises()
    range(w).vm.$emit('apply-custom', { start: '2026-11-01', end: '2026-11-02' })
    await flushPromises()
    expect(range(w).props('modelValue')).toBe('custom')
    expectDates(last(api.query), '2026-11-01', '2026-11-02')

    vm(w).resetFilters()
    await flushPromises()
    expect(range(w).props('modelValue')).toBe('h24')
    expect(insight(w).props('gran')).toBe('hour')
    expectRolling(last(api.query))
    expectRolling(last(api.getStats))
    w.unmount()
  })

  it('reads the last 24 hours by the hour only', async () => {
    const w = mountView()
    await flushPromises()
    const reads = api.getDashboardSnapshotV2.mock.calls.length
    insight(w).vm.$emit('update:gran', 'day')
    await flushPromises()
    expect(insight(w).props('gran')).toBe('hour')
    expect(api.getDashboardSnapshotV2.mock.calls.length).toBe(reads)
    w.unmount()
  })

  it('the error requests and the export read the window; 7 days reads its dates', async () => {
    const w = mountView()
    await flushPromises()
    const tabs = w.findAllComponents(UiSegmented).find((c) => c.attributes('data-testid') === 'usage-detail-tabs')!
    tabs.vm.$emit('update:model-value', 'errors')
    await flushPromises()
    expectRolling(last(api.listMyErrorRequests))

    await vm(w).exportToCSV()
    expectRolling(last(submitExport))

    range(w).vm.$emit('update:model-value', 'd7')
    await flushPromises()
    expectDates(last(api.listMyErrorRequests), '2026-11-27', '2026-12-03')
    await vm(w).exportToCSV()
    expectDates(last(submitExport), '2026-11-27', '2026-12-03')
    w.unmount()
  })

  it('a dashboard link\'s dates still open their own range', async () => {
    routeState.query = { start_date: '2026-12-03', end_date: '2026-12-03' }
    const w = mountView()
    await flushPromises()
    expect(range(w).props('modelValue')).toBe('today')
    expectDates(last(api.query), '2026-12-03', '2026-12-03')
    w.unmount()
  })
})
