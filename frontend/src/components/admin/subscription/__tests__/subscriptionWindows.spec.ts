import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserSubscription } from '@/types'
import { subscriptionWindows } from '../subscriptionWindows'

const t = (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
const NOW = new Date('2026-11-29T12:00:00Z')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

const row = (patch: Partial<UserSubscription>) =>
  ({
    id: 1, user_id: 2, group_id: 3, status: 'active', starts_at: '2026-11-01T00:00:00Z', expires_at: '2026-12-29T12:00:00Z',
    daily_usage_usd: 18, weekly_usage_usd: 75, monthly_usage_usd: 10, daily_window_start: '2026-11-29T09:00:00Z',
    weekly_window_start: null, monthly_window_start: '2026-11-20T12:00:00Z', created_at: '', updated_at: '',
    group: { daily_limit_usd: 20, weekly_limit_usd: 100, monthly_limit_usd: null },
    ...patch
  }) as unknown as UserSubscription

describe('subscriptionWindows', () => {
  it('lists the limited windows with their use, tone and reset', () => {
    const { windows } = subscriptionWindows(t)
    const [daily, weekly, ...rest] = windows(row({}))
    expect(rest).toEqual([])
    expect(daily).toMatchObject({ key: 'daily', used: 18, limit: 20, percent: 90, tone: 'err' })
    expect(daily.reset).toBe('admin.subscriptions.resetInHoursMinutes:{"hours":21,"minutes":0}')
    expect(weekly).toMatchObject({ key: 'weekly', percent: 75, tone: 'warn', reset: 'admin.subscriptions.windowNotActive' })
  })

  it('says when a one-day quota ends instead of when it resets, and reads the time left', () => {
    const { windows, remaining, daysLeft, expiringSoon } = subscriptionWindows(t)
    const oneDay = row({ starts_at: '2026-11-29T00:00:00Z', expires_at: '2026-11-29T18:30:00Z' })
    expect(windows(oneDay)[0].reset).toBe('admin.subscriptions.quotaEndsInHoursMinutes:{"hours":6,"minutes":30}')
    expect(remaining('2026-12-04T12:00:00Z')).toBe('admin.subscriptions.daysRemaining:{"days":5}')
    expect(remaining('2026-11-28T12:00:00Z')).toBeNull()
    expect(daysLeft('2026-11-28T12:00:00Z')).toBeNull()
    expect(expiringSoon('2026-12-04T12:00:00Z')).toBe(true)
    expect(expiringSoon('2027-01-04T12:00:00Z')).toBe(false)
  })
})
