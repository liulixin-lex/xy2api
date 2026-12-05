import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { useUserDashboard } from '../useUserDashboard'

const api = vi.hoisted(() => ({
  getDashboardStats: vi.fn(),
  getDashboardSnapshotV2: vi.fn(),
  getDashboardTrend: vi.fn(),
  query: vi.fn(),
  getMyPlatformQuotas: vi.fn()
}))

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ user: { id: 41 } }) }))
vi.mock('@/api/usage', () => ({
  usageAPI: {
    getDashboardStats: api.getDashboardStats,
    getDashboardSnapshotV2: api.getDashboardSnapshotV2,
    getDashboardTrend: api.getDashboardTrend,
    query: api.query
  }
}))
vi.mock('@/api/user', () => ({ getMyPlatformQuotas: api.getMyPlatformQuotas }))

const model = (name: string) => ({
  model: name, requests: 1, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: 2, cost: 1, actual_cost: 1
})

type Snapshot = { trend: unknown[]; models?: ReturnType<typeof model>[]; generated_at?: string }

function deferred() {
  let resolve!: (value: Snapshot) => void
  const promise = new Promise<Snapshot>((r) => { resolve = r })
  return { promise, resolve }
}

describe('useUserDashboard · an automatic refresh during a range change', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.setItem('auth_user', JSON.stringify({ id: 41 }))
    api.getDashboardStats.mockResolvedValue(null)
    api.getDashboardTrend.mockResolvedValue({ trend: [] })
    api.query.mockResolvedValue({ items: [] })
    api.getMyPlatformQuotas.mockResolvedValue({ platform_quotas: [] })
  })

  it('still shows the new range\'s models when its answer lands after a refresh tick', async () => {
    api.getDashboardSnapshotV2.mockResolvedValueOnce({ trend: [], models: [model('seven-day-model')] })
    const d = useUserDashboard({ range: 'd7' })
    await d.loadAll()
    expect(d.models.value?.map((x) => x.model)).toEqual(['seven-day-model'])

    const todayAnswer = deferred()
    api.getDashboardSnapshotV2.mockImplementationOnce(() => todayAnswer.promise)
    d.S.range = 'today'
    const rangeLoad = d.loadRange()

    // A 30 s tick reads the trend only, and answers first.
    api.getDashboardSnapshotV2.mockResolvedValueOnce({ trend: [] })
    await d.loadTick()
    expect(api.getDashboardSnapshotV2.mock.calls.at(-1)?.[0]).toMatchObject({ include_model_stats: false })

    todayAnswer.resolve({ trend: [], models: [model('today-model')] })
    await rangeLoad
    await flushPromises()

    expect(d.models.value?.map((x) => x.model)).toEqual(['today-model'])
    expect(d.loading.range).toBe(false)
    expect(d.failed.range).toBe(false)
  })

  it('drops an older range\'s models once a newer range was asked for', async () => {
    api.getDashboardSnapshotV2.mockResolvedValueOnce({ trend: [], models: [model('seven-day-model')] })
    const d = useUserDashboard({ range: 'd7' })
    await d.loadAll()

    const todayAnswer = deferred()
    api.getDashboardSnapshotV2.mockImplementationOnce(() => todayAnswer.promise)
    d.S.range = 'today'
    const first = d.loadRange()
    api.getDashboardSnapshotV2.mockResolvedValueOnce({ trend: [], models: [model('thirty-day-model')] })
    d.S.range = 'd30'
    await d.loadRange()

    todayAnswer.resolve({ trend: [], models: [model('today-model')] })
    await first
    await flushPromises()

    expect(d.models.value?.map((x) => x.model)).toEqual(['thirty-day-model'])
  })
})
