import { describe, expect, it } from 'vitest'

import { buildOverview, shares } from '../accountOverview'
import type { AccountUsageStatsResponse } from '@/types'

const day = (date: string, requests: number, user_cost: number) => ({ date, label: date.slice(5), requests, tokens: requests * 1000, cost: user_cost * 1.5, actual_cost: user_cost / 2, user_cost })
const stats = (history: ReturnType<typeof day>[], today: string | null): AccountUsageStatsResponse => ({
  history,
  summary: { today: today ? { date: today, cost: 0, user_cost: 0, requests: 0, tokens: 0 } : null } as never,
  models: [],
  endpoints: [],
  upstream_endpoints: []
})

describe('buildOverview', () => {
  it('lays the range out by day up to the answer\'s today, a day without a record null, never 0', () => {
    const view = buildOverview(stats([day('2026-11-26', 10, 1), day('2026-11-28', 20, 3)], '2026-11-28'), 7, new Date(2026, 10, 28, 9).getTime())
    expect(view.dates).toEqual(['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28'])
    expect(view.labels.at(-1)).toBe('11/28')
    expect(view.rows.map((row) => row?.requests ?? null)).toEqual([null, null, null, null, 10, null, 20])
    expect(view.times[1] - view.times[0]).toBe(86_400_000)
    expect(view.active).toBe(2)
  })

  it('sums each field over the days with a record; charged is user_cost, the account cost actual_cost', () => {
    const view = buildOverview(stats([day('2026-11-27', 10, 1), day('2026-11-28', 20, 3)], null), 30, new Date(2026, 10, 28, 9).getTime())
    expect(view.rows).toHaveLength(30)
    expect(view.sums).toEqual({ requests: 30, tokens: 30_000, user_cost: 4, actual_cost: 2, cost: 6 })
    expect(view.dates.at(-1)).toBe('2026-11-28')
    // Nothing in the range: no sums, not zeros.
    expect(buildOverview(stats([], '2026-11-28'), 7).sums.requests).toBeNull()
  })
})

// Review item 18: an account last used days ago keeps the range up to the asking day, that day empty and running.
describe('buildOverview range end', () => {
  const asked = new Date(2026, 10, 28, 9).getTime()
  it('ends on the asking day when today has no usage, three days after the last active day', () => {
    const view = buildOverview(stats([day('2026-11-20', 4, 1), day('2026-11-25', 5, 2)], null), 7, asked, asked)
    expect(view.dates).toEqual(['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28'])
    expect(view.rows.map((row) => row?.requests ?? null)).toEqual([null, null, null, 5, null, null, null])
    expect(view.partial).toBe(true)
  })
  it('is no longer running once the asking day is over', () => {
    const later = new Date(2026, 10, 29, 1).getTime()
    expect(buildOverview(stats([day('2026-11-25', 5, 2)], null), 7, asked, later).partial).toBe(false)
  })
  it('follows the answer when the site calendar is already a day ahead of the browser', () => {
    const view = buildOverview(stats([day('2026-11-29', 2, 1)], '2026-11-29'), 7, asked, asked)
    expect(view.dates.at(-1)).toBe('2026-11-29')
    expect(view.rows.at(-1)?.requests).toBe(2)
    expect(view.partial).toBe(true)
  })
})

describe('shares', () => {
  it('is each item\'s part of the total, 0 for all when the total is 0', () => {
    expect(shares([{ v: 3 }, { v: 1 }], (item) => item.v)).toEqual([0.75, 0.25])
    expect(shares([{ v: 0 }], (item) => item.v)).toEqual([0])
  })
})
