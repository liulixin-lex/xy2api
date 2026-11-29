import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getStats } = vi.hoisted(() => ({ getStats: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { accounts: { getStats } } }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, v?: Record<string, unknown>) => (v ? `${key}:${JSON.stringify(v)}` : key) })
}))

import AccountStatsModal from '../AccountStatsModal.vue'

const day = (date: string, n: number) => ({ date, label: date.slice(5), requests: n, tokens: n * 100, cost: n / 10, actual_cost: n / 20, user_cost: n / 8 })
const answer = {
  history: [day('2026-11-27', 10), day('2026-11-28', 30)],
  summary: {
    days: 30, actual_days_used: 2, total_cost: 2, total_user_cost: 5, total_standard_cost: 4, total_requests: 40, total_tokens: 4000,
    avg_daily_cost: 1, avg_daily_user_cost: 2.5, avg_daily_requests: 20, avg_daily_tokens: 2000, avg_duration_ms: 1500,
    today: { date: '2026-11-28', cost: 1.5, user_cost: 3.75, requests: 30, tokens: 3000 },
    highest_cost_day: { date: '2026-11-28', label: '11/28', cost: 1.5, user_cost: 3.75, requests: 30 },
    highest_request_day: { date: '2026-11-28', label: '11/28', requests: 30, cost: 1.5, user_cost: 3.75 }
  },
  models: [
    { model: 'small', requests: 10, total_tokens: 1000, cost: 1, actual_cost: 1, account_cost: 0.5 },
    { model: 'large', requests: 30, total_tokens: 3000, cost: 3, actual_cost: 3, account_cost: 1.5 }
  ],
  endpoints: [{ endpoint: '/v1/messages', requests: 40, total_tokens: 4000, cost: 4, actual_cost: 2 }],
  upstream_endpoints: [{ endpoint: '/v1/messages', requests: 40, total_tokens: 4000, cost: 4, actual_cost: 2 }]
}

describe('AccountStatsModal', () => {
  // The overview ends on the day it was asked (review item 18), so pin the clock to the fixture's today.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-28T12:00:00'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("reads 30 days and lays out the totals, the days' chart, the three days and the ranked lists", async () => {
    getStats.mockResolvedValue(answer)
    const w = mount(AccountStatsModal, {
      props: { show: true, account: { id: 7, name: 'Team · 01', status: 'active' } as never },
      global: { stubs: { BaseDialog: { template: '<div><slot /><slot name="footer" /></div>' }, AreaChart: { name: 'AreaChart', props: ['data'], template: '<svg />' } } }
    })
    await flushPromises()
    expect(getStats).toHaveBeenCalledWith(7, 30)
    expect(w.get('[data-test="account-stats-summary"]').text()).toContain('$2.00')
    expect(w.get('[data-test="account-stats-summary"]').text()).toContain('1.50s')
    // the charged metric first: users' charge, with the account cost and the standard price over it
    const chart = w.findComponent({ name: 'AreaChart' })
    expect(chart.props('data').values.slice(-2)).toEqual([1.25, 3.75])
    expect(chart.props('data').overlays).toHaveLength(2)
    // models ranked by the account cost under "charged"
    const models = w.get('[data-test="account-stats-models"]')
    expect(models.findAll('.asm-rank__nm').map((n) => n.text())).toEqual(['large', 'small'])
    expect(w.find('[data-test="account-stats-inbound"]').exists()).toBe(true)
    expect(w.find('[data-test="account-stats-upstream"]').exists()).toBe(true)
    w.unmount()
  })

  it('draws with the chart components, no chart library', () => {
    const src = readFileSync(join(process.cwd(), 'src/components/admin/account/AccountStatsModal.vue'), 'utf8')
    expect(src).not.toMatch(/chart\.js|vue-chartjs|components\/charts\//)
  })
})
