// Round 17 (owner): the usage pages' "last 24 hours" is a rolling window. In the insight papers that means: the users
// behind a distribution row are read over the same window (start_time / end_time, computed when the drawer asks), and
// the trend reads by the hour only — by day the 24 hours would be two calendar days (as on the dashboard).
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

const model = (name: string, tokens: number) => ({ model: name, requests: 10, input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, total_tokens: tokens, cost: 1, actual_cost: 1, account_cost: 0.5 })
const stats = { total_requests: 12, total_input_tokens: 0, total_output_tokens: 3, total_cache_tokens: 0, total_cache_creation_tokens: 0, total_cache_read_tokens: 0, total_tokens: 45, total_cost: 1, total_actual_cost: 1, total_account_cost: 0, average_duration_ms: 100, endpoints: [] }
const shared = (range: 'h24' | 'd7') => ({
  stats,
  trend: [],
  yesterday: null,
  range,
  span: range === 'h24' ? { start: '2026-12-02', end: '2026-12-03' } : { start: '2026-11-27', end: '2026-12-03' },
  gran: range === 'h24' ? 'hour' : 'day',
  now: Date.now(),
  rangeText: `admin.insight.range.${range}`,
  filters: {},
  metric: 'tokens',
  mode: 'none'
})

const wrappers: VueWrapper[] = []
const mountPaper = (range: 'h24' | 'd7') => {
  const w = mount(UsageInsightPaper, {
    props: {
      ...shared(range), statsPhase: 'loaded', modelSource: 'upstream', endpointSource: 'inbound', modelsLoading: false,
      models: { requested: [model('claude-a', 300)], upstream: [model('up-x', 50)], mapping: [] }, groups: [], endpoints: { inbound: [], upstream: [], path: [] }
    } as never,
    attachTo: document.body,
    global: { stubs: { Teleport: true } }
  })
  wrappers.push(w)
  return w
}
const mountUserInsight = (range: 'h24' | 'd7') => {
  const w = mount(UserUsageInsight, { props: { ...shared(range), models: [], modelsLoading: false, groups: [], endpoints: [] } as never })
  wrappers.push(w)
  return w
}
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  api.getUserBreakdown.mockReset()
  vi.useRealTimers()
})

describe('usage insight papers · last 24 hours (round 17)', () => {
  it('reads the users behind a row over the rolling window', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 3, 2, 15, 0), toFake: ['Date'] })
    api.getUserBreakdown.mockResolvedValue({ users: [] })
    const w = mountPaper('h24')
    await w.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    const asked = api.getUserBreakdown.mock.calls.at(-1)![0]
    expect(asked).toMatchObject({ model: 'up-x', start_time: '2026-12-02T02:15:00.000Z', end_time: '2026-12-03T02:15:00.000Z' })
    expect(asked.start_date).toBeUndefined()
    expect(asked.end_date).toBeUndefined()
  })

  it('reads them over the dates for any other range', async () => {
    api.getUserBreakdown.mockResolvedValue({ users: [] })
    const w = mountPaper('d7')
    await w.get('.mrow[data-id="up-x"]').trigger('click')
    await flushPromises()
    const asked = api.getUserBreakdown.mock.calls.at(-1)![0]
    expect(asked).toMatchObject({ start_date: '2026-11-27', end_date: '2026-12-03' })
    expect(asked.start_time).toBeUndefined()
  })

  it.each([
    ['admin', mountPaper],
    ['user', mountUserInsight]
  ] as const)('%s: offers no day granularity for the last 24 hours', (_name, mountIt) => {
    const day = (w: VueWrapper) => w.get('.ux-gran .seg__opt[data-value="day"]')
    expect(day(mountIt('h24')).attributes('aria-disabled')).toBe('true')
    expect(day(mountIt('d7')).attributes('aria-disabled')).toBeUndefined()
  })
})
