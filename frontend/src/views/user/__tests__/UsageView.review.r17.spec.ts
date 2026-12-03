// Round 17 review, user usage page: the RPM / TPM come from GET /usage/rates (the caller's two figures, not the whole
// dashboard stats) and a failed read holds the 20 s throttle; the trend and the groups settle on their own, each panel
// marked only by its own failure; in a zone with daylight saving the trend asks from the date of the oldest hour.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('@/components/usage/UsageExportTasks.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ props: ['scope'], setup(_, { expose }) { expose({ create: vi.fn() }); return {} }, template: '<div />' }) }
})

import UsageView from '../UsageView.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import InsightRange from '@/components/admin/insight/InsightRange.vue'

vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
const api = vi.hoisted(() => ({
  query: vi.fn(), getStats: vi.fn(), getDashboardModels: vi.fn(), getDashboardSnapshotV2: vi.fn(), getDashboardTrend: vi.fn(),
  getRates: vi.fn(), getDashboardStats: vi.fn(), listMyErrorRequests: vi.fn(), keys: vi.fn(), groups: vi.fn(),
}))
vi.mock('@/api', () => ({
  usageAPI: {
    query: api.query, getStats: api.getStats, getDashboardModels: api.getDashboardModels, getDashboardSnapshotV2: api.getDashboardSnapshotV2,
    getDashboardTrend: api.getDashboardTrend, getRates: api.getRates, getDashboardStats: api.getDashboardStats, listMyErrorRequests: api.listMyErrorRequests,
  },
  keysAPI: { list: api.keys },
  userGroupsAPI: { getAvailable: api.groups },
}))
vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError: vi.fn(), showWarning: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn(), cachedPublicSettings: { allow_user_view_error_requests: true } }),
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
    UiPopover: { template: '<div><slot /></div>' }, Pagination: true, Select: true, Icon: true, UsageTable: stub, UserRequestDrawer: stub,
    UserErrorRequestsTable: { ...stub, name: 'UserErrorRequestsTable' },
    UserUsageInsight: { ...stub, name: 'UserUsageInsight', props: ['range', 'span', 'gran', 'rangeText', 'filters', 'trend', 'groups', 'trendFailed', 'groupsFailed', 'rates', 'ratesPhase'], emits: ['update:gran', 'filter'] },
  } },
})
type View = ReturnType<typeof mountView>
const insight = (w: View) => w.findComponent({ name: 'UserUsageInsight' })
type Params = Record<string, unknown>

function resetApi() {
  for (const f of Object.values(api)) f.mockReset()
  api.query.mockResolvedValue({ items: [], total: 0, pages: 0 })
  api.getStats.mockResolvedValue({ total_requests: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, endpoints: [] })
  api.getDashboardModels.mockResolvedValue({ models: [] })
  api.getDashboardSnapshotV2.mockResolvedValue({ generated_at: '2026-12-03T02:15:00Z', trend: [], groups: [] })
  api.getDashboardTrend.mockResolvedValue({ trend: [] })
  api.getRates.mockResolvedValue({ rpm: 4, tpm: 1200 })
  api.getDashboardStats.mockResolvedValue({ rpm: 99, tpm: 99 })
  api.listMyErrorRequests.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 0 })
  api.keys.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100, pages: 1 })
  api.groups.mockResolvedValue([])
}

describe('user UsageView · round 17 review', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 3, 10, 15, 0), toFake: ['Date', 'setInterval', 'clearInterval'] })
    resetApi()
  })
  afterEach(() => vi.useRealTimers())

  it('reads its RPM / TPM from /usage/rates, never the whole dashboard stats', async () => {
    const w = mountView()
    await flushPromises()
    expect(api.getRates).toHaveBeenCalledTimes(1)
    expect(api.getDashboardStats).not.toHaveBeenCalled()
    expect(insight(w).props('rates')).toEqual({ rpm: 4, tpm: 1200 })
    expect(insight(w).props('ratesPhase')).toBe('loaded')
    w.unmount()
  })

  it('holds the 20 s throttle after a failed read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    api.getRates.mockRejectedValue(new Error('500'))
    const w = mountView()
    await flushPromises()
    expect(api.getRates).toHaveBeenCalledTimes(1)
    expect(insight(w).props('ratesPhase')).toBe('failed')
    // a filter change reads the insight again; the failed read a moment ago still holds the throttle
    insight(w).vm.$emit('filter', { model: 'm' })
    await flushPromises()
    expect(api.getRates).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 21_000)
    api.getRates.mockResolvedValue({ rpm: 5, tpm: 50 })
    insight(w).vm.$emit('filter', { model: undefined })
    await flushPromises()
    expect(api.getRates).toHaveBeenCalledTimes(2)
    expect(insight(w).props('rates')).toEqual({ rpm: 5, tpm: 50 })
    w.unmount()
  })

  it('commits the trend and the groups on their own: one failing marks only its panel', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const trend = [{ date: '2026-12-03 09:00', requests: 3 }]
    const groups = [{ group_id: 1, group_name: 'g', requests: 3 }]
    api.getDashboardSnapshotV2.mockImplementation((p: Params) => (p.include_trend ? Promise.resolve({ trend }) : Promise.reject(new Error('500'))))
    const w = mountView()
    await flushPromises()
    expect(insight(w).props('trend')).toEqual(trend)
    expect(insight(w).props('trendFailed')).toBe(false)
    expect(insight(w).props('groups')).toEqual([])
    expect(insight(w).props('groupsFailed')).toBe(true)

    api.getDashboardSnapshotV2.mockImplementation((p: Params) => (p.include_trend ? Promise.reject(new Error('500')) : Promise.resolve({ groups })))
    insight(w).vm.$emit('filter', { model: 'm' })
    await flushPromises()
    expect(insight(w).props('groups')).toEqual(groups)
    expect(insight(w).props('groupsFailed')).toBe(false)
    expect(insight(w).props('trend')).toEqual([])
    expect(insight(w).props('trendFailed')).toBe(true)
    w.unmount()
  })
})

describe('user UsageView · round 17 review (second pass)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 3, 10, 15, 0), toFake: ['Date', 'setInterval', 'clearInterval'] })
    resetApi()
  })
  afterEach(() => vi.useRealTimers())

  const showTab = async (w: View, tab: 'usage' | 'errors') => {
    w.findAllComponents(UiSegmented).find((c) => c.attributes('data-testid') === 'usage-detail-tabs')!.vm.$emit('update:model-value', tab)
    await flushPromises()
  }

  it('shows the trend as soon as it answers, while the groups are still on their way', async () => {
    const trend = [{ date: '2026-12-03 09:00', requests: 3 }]
    const groups = [{ group_id: 1, group_name: 'g', requests: 3 }]
    let answerGroups!: (v: object) => void
    api.getDashboardSnapshotV2.mockImplementation((p: Params) => (p.include_trend ? Promise.resolve({ trend }) : new Promise((res) => { answerGroups = res })))
    const w = mountView()
    await flushPromises()
    expect(insight(w).props('trend')).toEqual(trend)
    expect(insight(w).props('trendFailed')).toBe(false)
    expect(insight(w).props('groups')).toEqual([])
    answerGroups({ groups })
    await flushPromises()
    expect(insight(w).props('groups')).toEqual(groups)
    w.unmount()
  })

  it('on a calendar range one combined read: its failure marks both panels', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const w = mountView()
    await flushPromises()
    api.getDashboardSnapshotV2.mockRejectedValue(new Error('500'))
    w.findComponent(InsightRange).vm.$emit('update:model-value', 'd7')
    await flushPromises()
    expect(api.getDashboardSnapshotV2.mock.calls.at(-1)![0]).toMatchObject({ include_trend: true, include_group_stats: true })
    expect(insight(w).props('trendFailed')).toBe(true)
    expect(insight(w).props('groupsFailed')).toBe(true)
    w.unmount()
  })

  it('reads the errors again when the tab is shown again on the last 24 hours, auto refresh off (not on a calendar range)', async () => {
    api.listMyErrorRequests.mockResolvedValue({ items: [{ id: 1 }], total: 1, page: 1, page_size: 20, pages: 1 })
    const w = mountView()
    await flushPromises()
    await showTab(w, 'errors')
    expect(api.listMyErrorRequests).toHaveBeenCalledTimes(1)
    const first = api.listMyErrorRequests.mock.calls[0][0] as Params

    await showTab(w, 'usage')
    vi.setSystemTime(Date.now() + 10 * 60_000)
    await showTab(w, 'errors')
    expect(api.listMyErrorRequests).toHaveBeenCalledTimes(2)
    const again = api.listMyErrorRequests.mock.calls[1][0] as Params
    expect(Date.parse(again.end_time as string)).toBeGreaterThan(Date.parse(first.end_time as string))

    // Picking the tab already shown reads nothing.
    await showTab(w, 'errors')
    expect(api.listMyErrorRequests).toHaveBeenCalledTimes(2)

    // A calendar range: its rows still stand when the tab comes back.
    w.findComponent(InsightRange).vm.$emit('update:model-value', 'd7')
    await flushPromises()
    const calls = api.listMyErrorRequests.mock.calls.length
    await showTab(w, 'usage')
    await showTab(w, 'errors')
    expect(api.listMyErrorRequests.mock.calls.length).toBe(calls)
    w.unmount()
  })
})

describe('user UsageView · last 24 hours across daylight saving (Europe/Madrid)', () => {
  let saved: string | undefined
  beforeAll(() => {
    saved = process.env.TZ
    process.env.TZ = 'Europe/Madrid'
  })
  afterAll(() => {
    if (saved === undefined) delete process.env.TZ
    else process.env.TZ = saved
  })
  beforeEach(() => {
    // 00:15 on 2026-03-30, after the 23-hour 2026-03-29: the oldest of the last 24 hours is 03-28 23:00
    vi.useFakeTimers({ now: Date.parse('2026-03-29T22:15:00Z'), toFake: ['Date', 'setInterval', 'clearInterval'] })
    resetApi()
  })
  afterEach(() => vi.useRealTimers())

  it('asks the trend from the date of the oldest slot', async () => {
    const w = mountView()
    await flushPromises()
    const trendAsk = api.getDashboardSnapshotV2.mock.calls.map((c) => c[0] as Params).find((p) => p.include_trend)!
    expect(trendAsk).toMatchObject({ start_date: '2026-03-28', end_date: '2026-03-30', granularity: 'hour' })
    w.unmount()
  })
})
