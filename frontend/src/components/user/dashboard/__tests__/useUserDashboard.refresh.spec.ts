import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'
import type { UserDashboardBaseline, UserDashboardTodayStats } from '@/api/usage'
import { useUserDashboard } from '../useUserDashboard'

const api = vi.hoisted(() => ({
  getDashboardStats: vi.fn(),
  getDashboardSnapshotV2: vi.fn(),
  getDashboardTrend: vi.fn(),
  query: vi.fn()
}))
const auth = reactive({ user: { id: 41 } })
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('@/api/usage', () => ({ usageAPI: api }))
vi.mock('@/api/user', () => ({ getMyPlatformQuotas: async () => ({ platform_quotas: [] }) }))

const day = '2026-12-05T00:00:00+08:00'
const nextDay = '2026-12-06T00:00:00+08:00'
const initial: UserDashboardBaseline = {
  user_id: 41, today_start: day, total_api_keys: 2, active_api_keys: 1, rpm: 1, tpm: 10,
  total_requests: 10, total_input_tokens: 50, total_output_tokens: 30,
  total_cache_creation_tokens: 20, total_cache_read_tokens: 10, total_tokens: 110,
  total_cost: 15, total_actual_cost: 8,
  today_requests: 4, today_input_tokens: 5, today_output_tokens: 4,
  today_cache_creation_tokens: 3, today_cache_read_tokens: 2, today_tokens: 14,
  today_cost: 6, today_actual_cost: 4,
  average_duration_ms: 50, total_duration_sum_ms: 400, total_duration_count: 8,
  today_duration_sum_ms: 120, today_duration_count: 3,
  by_platform: [
    { platform: 'openai', total_requests: 5, total_tokens: 65, total_actual_cost: 4, today_requests: 2, today_tokens: 9, today_actual_cost: 2 },
    { platform: 'gemini', total_requests: 4, total_tokens: 40, total_actual_cost: 3, today_requests: 1, today_tokens: 1, today_actual_cost: 1 },
    { platform: 'kimi', total_requests: 1, total_tokens: 4, total_actual_cost: 1, today_requests: 1, today_tokens: 4, today_actual_cost: 1 }
  ]
}
const current: UserDashboardTodayStats = {
  user_id: 41, today_start: day, total_api_keys: 4, active_api_keys: 3, rpm: 2, tpm: 21,
  today_requests: 6, today_input_tokens: 16, today_output_tokens: 10,
  today_cache_creation_tokens: 2, today_cache_read_tokens: 5, today_tokens: 33,
  today_cost: 5, today_actual_cost: 2, today_duration_sum_ms: 180, today_duration_count: 4,
  by_platform: [
    { platform: 'openai', today_requests: 4, today_tokens: 25, today_actual_cost: 1.5 },
    { platform: 'anthropic', today_requests: 2, today_tokens: 8, today_actual_cost: 0.5 }
  ]
}

let scope = effectScope()
function dashboard() { return scope.run(() => useUserDashboard())! }
function scopes() { return api.getDashboardStats.mock.calls.map(([scope]) => scope) }

describe('personal dashboard refresh', () => {
  afterEach(() => { scope.stop() })
  beforeEach(() => {
    scope = effectScope()
    vi.resetAllMocks()
    auth.user = { id: 41 }
    localStorage.setItem('auth_user', JSON.stringify(auth.user))
    api.getDashboardStats.mockImplementation(async (scope: string) => scope === 'full' ? initial : current)
    api.query.mockResolvedValue({ items: [{ id: 17 }] })
    api.getDashboardSnapshotV2.mockResolvedValue({ trend: [{ date: '2026-12-05' }] })
  })

  it('rebases each field and platform on the last full read, including signed corrections and non-null durations', async () => {
    const d = dashboard()
    await d.loadAll()
    await d.loadTick()
    expect(d.stats.value).toMatchObject({
      total_api_keys: 4, active_api_keys: 3, rpm: 2, tpm: 21,
      total_requests: 12, total_input_tokens: 61, total_output_tokens: 36,
      total_cache_creation_tokens: 19, total_cache_read_tokens: 13, total_tokens: 129,
      total_cost: 14, total_actual_cost: 6, total_duration_sum_ms: 460, total_duration_count: 9, average_duration_ms: 460 / 9,
      today_requests: 6, today_tokens: 33, today_actual_cost: 2
    })
    expect(d.stats.value?.by_platform).toEqual([
      { platform: 'openai', total_requests: 7, total_tokens: 81, total_actual_cost: 3.5, today_requests: 4, today_tokens: 25, today_actual_cost: 1.5 },
      { platform: 'gemini', total_requests: 3, total_tokens: 39, total_actual_cost: 2, today_requests: 0, today_tokens: 0, today_actual_cost: 0 },
      { platform: 'anthropic', total_requests: 2, total_tokens: 8, total_actual_cost: 0.5, today_requests: 2, today_tokens: 8, today_actual_cost: 0.5 }
    ])
    const previous = d.stats.value
    await d.loadTick()
    expect(d.stats.value).toEqual(previous)
    expect(scopes()).toEqual(['full', 'today', 'today'])
    expect(api.query.mock.calls.map(([p]) => [p.page_size, p.exact_total])).toEqual([[8, false], [8, false], [8, false]])
  })

  it('fetches a full baseline when the server day changes and retries a failed rollover', async () => {
    const d = dashboard()
    await d.loadAll()
    api.getDashboardStats.mockResolvedValueOnce({ ...current, today_start: nextDay }).mockRejectedValueOnce(Error())
    await d.loadTick()
    expect(d.stats.value).toEqual(initial)
    expect(d.failed.stats).toBe(true)
    const fresh = { ...initial, today_start: nextDay, total_requests: 80, today_requests: 0, total_duration_count: 0,
      today_duration_count: 0, total_duration_sum_ms: 0, today_duration_sum_ms: 0, average_duration_ms: 0 }
    api.getDashboardStats.mockResolvedValueOnce(fresh)
    await d.loadTick()
    expect(d.stats.value).toEqual(fresh)
    expect(d.failed.stats).toBe(false)
    api.getDashboardStats.mockResolvedValueOnce({ ...current, today_start: nextDay, today_duration_count: 0, today_duration_sum_ms: 0 })
    await d.loadTick()
    expect(d.stats.value?.total_requests).toBe(86)
    expect(d.stats.value?.average_duration_ms).toBe(0)
    expect(scopes()).toEqual(['full', 'today', 'full', 'full', 'today'])
  })

  it('gives a manual full refresh priority over an in-flight tick and uses its replacement baseline', async () => {
    const d = dashboard()
    await d.loadAll()
    let finishTick!: (v: UserDashboardTodayStats) => void
    let finishFull!: (v: UserDashboardBaseline) => void
    api.getDashboardStats.mockImplementationOnce(() => new Promise(resolve => { finishTick = resolve }))
    const pendingTick = d.loadTick()
    api.getDashboardStats.mockImplementationOnce(() => new Promise(resolve => { finishFull = resolve }))
    const manual = d.loadAll()
    await d.loadTick()
    finishFull({ ...initial, total_requests: 50 })
    await manual
    finishTick({ ...current, today_start: nextDay })
    await pendingTick
    expect(d.stats.value?.total_requests).toBe(50)
    await d.loadTick()
    expect(d.stats.value?.total_requests).toBe(52)
    expect(scopes()).toEqual(['full', 'today', 'full', 'today'])
  })

  it('clears the previous account and drops its late tick after the auth store switches users', async () => {
    const d = dashboard()
    await d.loadAll()
    let finishTick!: (v: UserDashboardTodayStats) => void
    api.getDashboardStats.mockImplementationOnce(() => new Promise(resolve => { finishTick = resolve }))
    const oldTick = d.loadTick()
    const fresh = { ...initial, user_id: 52, total_requests: 3, today_requests: 3, by_platform: [] }
    let finishFull!: (v: UserDashboardBaseline) => void
    api.getDashboardStats.mockImplementationOnce(() => new Promise(resolve => { finishFull = resolve }))
    localStorage.setItem('auth_user', JSON.stringify({ id: 52 }))
    auth.user = { id: 52 }
    await nextTick()
    expect(d.stats.value).toBeNull()
    finishFull(fresh)
    await vi.waitFor(() => expect(d.stats.value).toEqual(fresh))
    finishTick(current)
    await oldTick
    expect(d.stats.value).toEqual(fresh)
    expect(scopes()).toEqual(['full', 'today', 'full'])
  })

  it('rejects another caller’s same-day delta while the profile for this tab is still stale', async () => {
    const d = dashboard()
    await d.loadAll()
    const fresh = { ...initial, user_id: 52, total_requests: 3, today_requests: 3, by_platform: [] }
    api.getDashboardStats.mockResolvedValueOnce({ ...current, user_id: 52 }).mockResolvedValue(fresh)
    await d.loadTick()
    expect(d.stats.value).toBeNull()
    localStorage.setItem('auth_user', JSON.stringify({ id: 52 }))
    auth.user = { id: 52 }
    await vi.waitFor(() => expect(d.stats.value).toEqual(fresh))
    expect(scopes().at(-1)).toBe('full')
  })

  it('drops a response that finishes after another tab changed the shared session', async () => {
    const d = dashboard()
    await d.loadAll()
    let finishFull!: (v: UserDashboardBaseline) => void
    api.getDashboardStats.mockImplementationOnce(() => new Promise(resolve => { finishFull = resolve }))
    const oldFull = d.loadAll()
    localStorage.setItem('auth_user', JSON.stringify({ id: 52 }))
    finishFull(initial)
    await oldFull
    expect(d.stats.value).toBeNull()
  })

  it('keeps the displayed snapshot on a failed manual full read and retries full on the next tick', async () => {
    const d = dashboard()
    await d.loadAll()
    api.getDashboardStats.mockRejectedValueOnce(Error())
    await d.loadAll()
    expect(d.stats.value).toEqual(initial)
    expect(d.failed.stats).toBe(true)
    const corrected = { ...initial, total_requests: 7 }
    api.getDashboardStats.mockResolvedValueOnce(corrected)
    await d.loadTick()
    expect(scopes()).toEqual(['full', 'full', 'full'])
    expect(d.stats.value).toEqual(corrected)
    expect(d.failed.stats).toBe(false)
  })

  it('uses a legacy full response to a today request immediately and asks for a baseline next tick', async () => {
    const d = dashboard()
    await d.loadAll()
    const { user_id: _user, today_start: _day, today_duration_count: _count, today_duration_sum_ms: _sum,
      total_duration_count: _totalCount, total_duration_sum_ms: _totalSum, ...legacy } = { ...initial, total_requests: 0 }
    api.getDashboardStats.mockResolvedValueOnce(legacy)
    await d.loadTick()
    expect(scopes()).toEqual(['full', 'today'])
    expect(d.stats.value).toEqual(legacy)
    await d.loadTick()
    expect(scopes()).toEqual(['full', 'today', 'full'])
    expect(d.stats.value).toEqual(initial)
  })

  it('retains the last successful stats, trend and records on a failed periodic read', async () => {
    const d = dashboard()
    await d.loadAll()
    await d.loadTick()
    const previous = [d.stats.value, d.trend.value, d.recent.value]
    api.getDashboardStats.mockRejectedValueOnce(Error())
    api.getDashboardSnapshotV2.mockRejectedValueOnce(Error())
    api.query.mockRejectedValueOnce(Error())
    await d.loadTick()
    expect([d.stats.value, d.trend.value, d.recent.value]).toEqual(previous)
    expect(d.failed).toEqual({ stats: true, range: true, recent: true })
    await d.loadTick()
    expect(d.failed).toEqual({ stats: false, range: false, recent: false })
  })
})
