import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

const api = vi.hoisted(() => ({
  getSnapshotV2: vi.fn(),
  getUserUsageTrend: vi.fn(),
  getUserSpendingRanking: vi.fn(),
  getUsageTrend: vi.fn(),
  getModelStats: vi.fn(),
  getUserBreakdown: vi.fn()
}))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    dashboard: {
      getSnapshotV2: api.getSnapshotV2,
      getUserUsageTrend: api.getUserUsageTrend,
      getUserSpendingRanking: api.getUserSpendingRanking,
      getUsageTrend: api.getUsageTrend,
      getModelStats: api.getModelStats
    }
  }
}))
vi.mock('@/api/admin/dashboard', () => ({ getUserBreakdown: api.getUserBreakdown }))

import { useDashboard } from '../useDashboard'

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const model = (name: string) => ({ model: name, requests: 1, input_tokens: 0, output_tokens: 0, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: 1, cost: 0, actual_cost: 0, account_cost: 0.5 })
const stats = (total_users: number) => ({ total_users }) as never

/* Review item 7: overlapping snapshot calls carry different parts; each part is claimed by the newest call asking for it. */
describe('useDashboard snapshot parts', () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset())
    api.getUserUsageTrend.mockResolvedValue({ trend: [] })
    api.getUserSpendingRanking.mockResolvedValue(null)
    api.getUsageTrend.mockResolvedValue({ trend: [] })
    api.getModelStats.mockResolvedValue({ models: [] })
    api.getUserBreakdown.mockResolvedValue({ users: [] })
  })

  it('an automatic refresh during a range change does not drop the range\'s models', async () => {
    api.getSnapshotV2.mockResolvedValueOnce({ stats: stats(1), trend: [], models: [model('old')] })
    const d = useDashboard()
    await d.loadAll()
    const range = deferred<unknown>()
    api.getSnapshotV2.mockReturnValueOnce(range.promise)
    d.S.range = 'd7'
    const ranged = d.loadRange()
    api.getSnapshotV2.mockResolvedValueOnce({ stats: stats(2), trend: [{ date: '2026-11-29', requests: 5 }] })
    await d.loadTick()
    expect(api.getSnapshotV2).toHaveBeenLastCalledWith(expect.objectContaining({ include_model_stats: false }))
    range.resolve({ trend: [{ date: '2026-11-29', requests: 4 }], models: [model('new')] })
    await ranged
    expect(d.models.requested?.map((m) => m.model)).toEqual(['new'])
    expect(d.trend.value[0]?.requests).toBe(5) // the refresh asked for the trend later
    expect(d.stats.value).toEqual(stats(2))
    expect(d.loading.snapshot).toBe(false)
  })

  it('a range change during the first load keeps the first answer\'s site stats', async () => {
    const first = deferred<unknown>()
    api.getSnapshotV2.mockReturnValueOnce(first.promise)
    const d = useDashboard()
    const loaded = d.loadAll()
    d.S.range = 'd7'
    api.getSnapshotV2.mockResolvedValueOnce({ trend: [], models: [model('d7')] })
    await d.loadRange()
    first.resolve({ stats: stats(41), trend: [], models: [model('today')] })
    await loaded
    expect(d.stats.value).toEqual(stats(41))
    expect(d.models.requested?.map((m) => m.model)).toEqual(['d7'])
    expect(d.loading.first).toBe(false)
  })

  it('a failed range change clears the old range\'s models and trend and says it failed', async () => {
    api.getSnapshotV2.mockResolvedValueOnce({ stats: stats(1), trend: [{ date: '2026-11-29 00:00', requests: 9 }], models: [model('today')] })
    const d = useDashboard()
    await d.loadAll()
    expect(d.accountCost.value).toBe(0.5)
    api.getSnapshotV2.mockRejectedValueOnce(new Error('down'))
    d.S.range = 'd30'
    await d.loadRange()
    await flushPromises()
    expect(d.failed.snapshot).toBe(true)
    expect(d.models.requested).toBeNull()
    expect(d.trend.value).toEqual([])
    expect(d.accountCost.value).toBeNull()
    expect(d.stats.value).toEqual(stats(1)) // site-wide, not the range's
  })

  it('a failed refresh of the same range keeps what is shown', async () => {
    api.getSnapshotV2.mockResolvedValueOnce({ stats: stats(1), trend: [{ date: '2026-11-29 00:00', requests: 9 }], models: [model('today')] })
    const d = useDashboard()
    await d.loadAll()
    api.getSnapshotV2.mockRejectedValueOnce(new Error('blip'))
    await expect(d.loadTick()).rejects.toThrow('blip')
    expect(d.trend.value).toHaveLength(1)
    expect(d.models.requested).toHaveLength(1)
  })

  it('the last 24 hours always read by hour', async () => {
    api.getSnapshotV2.mockResolvedValue({ trend: [], models: [] })
    const d = useDashboard({ range: 'h24', gran: 'day' })
    expect(d.gran.value).toBe('hour')
    await d.loadRange()
    expect(api.getSnapshotV2).toHaveBeenLastCalledWith(expect.objectContaining({ granularity: 'hour' }))
  })
})
