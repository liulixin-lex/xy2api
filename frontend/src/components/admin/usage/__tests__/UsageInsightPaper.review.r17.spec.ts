// Round 17 review: a distribution row's drawer reads the users behind it over the window the distribution was read over
// (not a fresh one, which could add up past 100% of the row); the trend and the groups each say on their own when their
// read failed (admin paper and user insight).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'

const api = vi.hoisted(() => ({ getUserBreakdown: vi.fn() }))
vi.mock('@/api/admin/dashboard', () => ({ getUserBreakdown: api.getUserBreakdown }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), locale: ref('zh') })
}))

import UsageInsightPaper from '../UsageInsightPaper.vue'
import UserUsageInsight from '@/components/user/usage/UserUsageInsight.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'

const model = (name: string, tokens: number) => ({ model: name, requests: 10, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: tokens, cost: 1, actual_cost: 1, account_cost: 0.5 })
const stats = { total_requests: 12, total_input_tokens: 0, total_output_tokens: 3, total_cache_tokens: 0, total_cache_creation_tokens: 0, total_cache_read_tokens: 0, total_tokens: 45, total_cost: 1, total_actual_cost: 1, total_account_cost: 0, average_duration_ms: 100, endpoints: [] }
const shared = (range: 'h24' | 'd7') => ({
  stats, trend: [], yesterday: null, range,
  span: range === 'h24' ? { start: '2026-12-02', end: '2026-12-03' } : { start: '2026-11-27', end: '2026-12-03' },
  gran: range === 'h24' ? 'hour' : 'day', now: Date.now(), rangeText: `admin.insight.range.${range}`, filters: {}, metric: 'tokens', mode: 'none'
})
const UPSTREAM_WINDOW = { start_time: '2026-12-02T02:00:00.000Z', end_time: '2026-12-03T02:00:00.000Z' }

const wrappers: VueWrapper[] = []
const mountPaper = (range: 'h24' | 'd7', extra: Record<string, unknown> = {}) => {
  const w = mount(UsageInsightPaper, {
    props: {
      ...shared(range), statsPhase: 'loaded', modelSource: 'upstream', endpointSource: 'inbound', modelsLoading: false,
      models: { requested: [model('claude-a', 300)], upstream: [model('up-x', 50)], mapping: [] }, groups: [], endpoints: { inbound: [], upstream: [], path: [] },
      ...extra
    } as never,
    attachTo: document.body,
    global: { stubs: { Teleport: true } }
  })
  wrappers.push(w)
  return w
}
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  api.getUserBreakdown.mockReset()
  vi.useRealTimers()
})

describe('distribution drawer window (round 17 review)', () => {
  it('reads the users over the window the distribution was read over, however late the drawer opens', async () => {
    // the drawer opens 15 minutes after the distribution's read
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 3, 2, 15, 0), toFake: ['Date'] })
    api.getUserBreakdown.mockResolvedValue({ users: [] })
    const w = mountPaper('h24', { windows: { model: { upstream: UPSTREAM_WINDOW } } })
    await w.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    const asked = api.getUserBreakdown.mock.calls.at(-1)![0]
    expect(asked).toMatchObject({ model: 'up-x', ...UPSTREAM_WINDOW })
    expect(asked.start_date).toBeUndefined()
    expect(asked.end_date).toBeUndefined()
  })

  it('follows the distribution when it is read again over a newer window', async () => {
    api.getUserBreakdown.mockResolvedValue({ users: [] })
    const w = mountPaper('h24', { windows: { model: { upstream: UPSTREAM_WINDOW } } })
    await w.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    const newer = { start_time: '2026-12-02T02:30:00.000Z', end_time: '2026-12-03T02:30:00.000Z' }
    await w.setProps({ windows: { model: { upstream: newer } } } as never)
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenCalledTimes(2)
    expect(api.getUserBreakdown.mock.calls.at(-1)![0]).toMatchObject(newer)
  })

  it('reloads after a failed refresh when the next one brings a new window', async () => {
    api.getUserBreakdown.mockResolvedValueOnce({ users: [{ user_id: 1, email: 'old@x', requests: 1, total_tokens: 5, actual_cost: 1, cost: 1 }] })
    const w = mountPaper('h24', { windows: { model: { upstream: UPSTREAM_WINDOW } } })
    await w.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('old@x')
    // The refresh fails: the distribution has no window (its row stays listed here), and nothing is read.
    await w.setProps({ windows: { model: { upstream: null } } } as never)
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenCalledTimes(1)
    // The next refresh succeeds over a newer window: the users are read again over it, the old ones are gone.
    const newer = { start_time: '2026-12-02T03:00:00.000Z', end_time: '2026-12-03T03:00:00.000Z' }
    api.getUserBreakdown.mockResolvedValueOnce({ users: [{ user_id: 2, email: 'new@x', requests: 1, total_tokens: 5, actual_cost: 1, cost: 1 }] })
    await w.setProps({ windows: { model: { upstream: newer } } } as never)
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenCalledTimes(2)
    expect(api.getUserBreakdown.mock.calls.at(-1)![0]).toMatchObject(newer)
    expect(document.body.textContent).toContain('new@x')
    expect(document.body.textContent).not.toContain('old@x')
  })

  it('does not read twice when the drawer opens, nor again over the window it already used', async () => {
    api.getUserBreakdown.mockResolvedValue({ users: [] })
    const w = mountPaper('h24', { windows: { model: { upstream: UPSTREAM_WINDOW } } })
    await w.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    await w.setProps({ windows: { model: { upstream: { ...UPSTREAM_WINDOW } } } } as never)
    await flushPromises()
    expect(api.getUserBreakdown).toHaveBeenCalledTimes(1)
  })

  it('closes the breakdown when its row leaves the distribution', async () => {
    api.getUserBreakdown.mockResolvedValueOnce({ users: [{ user_id: 1, email: 'old@x', requests: 1, total_tokens: 5, actual_cost: 1, cost: 1 }] })
    const w = mountPaper('h24', { windows: { model: { upstream: UPSTREAM_WINDOW } } })
    const drawerOpen = () => w.findComponent(UiDrawer).props('open')
    await w.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    expect(drawerOpen()).toBe(true)
    expect(document.body.textContent).toContain('old@x')
    // A refresh without the row (or a failed one, which empties the list): the drawer closes, its users dropped.
    await w.setProps({ models: { requested: [model('claude-a', 300)], upstream: [model('up-y', 20)], mapping: [] }, windows: { model: { upstream: null } } } as never)
    await flushPromises()
    expect(drawerOpen()).toBe(false)
    expect(document.body.textContent).not.toContain('old@x')
    // The row back, over a new window: the drawer stays closed and nothing is read for it.
    await w.setProps({ models: { requested: [model('claude-a', 300)], upstream: [model('up-x', 50)], mapping: [] }, windows: { model: { upstream: { start_time: '2026-12-02T04:00:00.000Z', end_time: '2026-12-03T04:00:00.000Z' } } } } as never)
    await flushPromises()
    expect(drawerOpen()).toBe(false)
    expect(api.getUserBreakdown).toHaveBeenCalledTimes(1)
  })

  it('without a known window falls back to the rolling window read now; a calendar range keeps its dates', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 3, 2, 15, 0), toFake: ['Date'] })
    api.getUserBreakdown.mockResolvedValue({ users: [] })
    const w = mountPaper('h24')
    await w.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    expect(api.getUserBreakdown.mock.calls.at(-1)![0]).toMatchObject({ start_time: '2026-12-02T02:15:00.000Z', end_time: '2026-12-03T02:15:00.000Z' })

    const d7 = mountPaper('d7', { windows: { model: { upstream: UPSTREAM_WINDOW } } })
    await d7.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    const asked = api.getUserBreakdown.mock.calls.at(-1)![0]
    expect(asked).toMatchObject({ start_date: '2026-11-27', end_date: '2026-12-03' })
    expect(asked.start_time).toBeUndefined()
  })
})

describe('panel failures (round 17 review)', () => {
  it('admin paper: the trend and the groups each say when their own read failed', async () => {
    const w = mountPaper('h24', { trendFailed: true, groupsFailed: false })
    expect(w.find('[data-testid="usage-trend-failed"]').text()).toBe('admin.insight.loadFailed')
    await w.setProps({ trendFailed: false, groupsFailed: true } as never)
    expect(w.find('[data-testid="usage-trend-failed"]').exists()).toBe(false)
    // the models tab still lists its rows; the groups tab says its read failed
    expect(w.find('[data-testid="usage-dist-failed"]').exists()).toBe(false)
    await w.get('.ux-dist .seg__opt[data-value="group"]').trigger('click')
    expect(w.get('[data-testid="usage-dist-failed"]').text()).toBe('admin.insight.loadFailed')
  })

  it('user insight: the same, on its own panels', async () => {
    const w = mount(UserUsageInsight, { props: { ...shared('h24'), models: [], modelsLoading: false, groups: [], endpoints: [], trendFailed: true, groupsFailed: true } as never })
    wrappers.push(w)
    expect(w.get('[data-testid="uu-trend-failed"]').text()).toBe('admin.insight.loadFailed')
    expect(w.find('[data-testid="uu-dist-failed"]').exists()).toBe(false)
    await w.get('[data-testid="uu-dist"] .seg__opt[data-value="group"]').trigger('click')
    expect(w.get('[data-testid="uu-dist-failed"]').text()).toBe('admin.insight.loadFailed')
    await w.setProps({ trendFailed: false } as never)
    expect(w.find('[data-testid="uu-trend-failed"]').exists()).toBe(false)
  })
})
