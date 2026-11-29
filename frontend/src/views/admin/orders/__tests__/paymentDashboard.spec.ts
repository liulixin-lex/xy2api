import { describe, expect, it } from 'vitest'
import { currencies, daySeries, money, moneyHero, otherAmounts } from '../paymentDashboard'
import type { DashboardStats } from '@/types/payment'

const stats = (over: Partial<DashboardStats> = {}): DashboardStats => ({
  today_amount: { USD: 5 },
  total_amount: { CNY: 400, USD: 20 },
  today_count: 1,
  total_count: 5,
  avg_amount: { CNY: 100, USD: 20 },
  daily_series: [
    { date: '2026-11-27', amount: { CNY: 100 }, count: 1 },
    { date: '2026-11-28', amount: { EUR: 3 }, count: 2 }
  ],
  payment_methods: [],
  top_users: {},
  ...over
})

describe('payment dashboard readings', () => {
  it('leads with the currency holding the most money, every currency of the period listed', () => {
    expect(currencies(stats())).toEqual(['CNY', 'USD', 'EUR'])
    expect(currencies(null)).toEqual([])
  })

  it('writes amounts with their symbol and keeps the others for the line under the figure', () => {
    expect(money('CNY', 1234.5)).toBe('¥1,234.50')
    expect(money('USD', -2)).toBe('−$2.00')
    expect(otherAmounts({ CNY: 400, USD: 20, EUR: 0 }, 'CNY')).toBe('$20.00')
    expect(moneyHero('CNY')(400)).toEqual({ pre: '¥', num: '400.00', post: '' })
    expect(moneyHero('CNY')(null).empty).toBe(true)
  })

  it('reads a day series of one currency (0 where the day has none) or of the counts', () => {
    const days = stats().daily_series
    expect(daySeries(days, 'CNY')).toEqual([100, 0])
    expect(daySeries(days, 'count')).toEqual([1, 2])
  })
})
