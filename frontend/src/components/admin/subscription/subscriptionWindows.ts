import type { UserSubscription } from '@/types'
import {
  getRemainingDurationParts,
  getRemainingExpiryDuration,
  isOneTimeDailyQuota,
  type RemainingDurationParts
} from '@/utils/subscriptionQuota'

type Translate = (key: string, params?: Record<string, unknown>) => string

export type WindowKey = 'daily' | 'weekly' | 'monthly'

export interface UsageWindow {
  key: WindowKey
  /** "Daily" … */
  label: string
  used: number
  limit: number
  /** 0–100, capped */
  percent: number
  /** At 90% or more the error ink, at 70% the warning ink */
  tone: 'err' | 'warn' | null
  /** "Resets in 3 h 12 min", or when a one-time daily quota ends */
  reset: string
}

const PERIOD_MS: Record<WindowKey, number> = { daily: 86400000, weekly: 7 * 86400000, monthly: 30 * 86400000 }

/**
 * A subscription's usage windows (daily, weekly, monthly: those its group limits), each with its use against the limit
 * and when it resets; the time left before it expires. Shared by the subscriptions table and its drawer.
 */
export function subscriptionWindows(t: Translate) {
  const resetDuration = (parts: RemainingDurationParts) => {
    if (parts.days > 0) return t('admin.subscriptions.resetInDaysHours', { days: parts.days, hours: parts.hours })
    if (parts.hours > 0) return t('admin.subscriptions.resetInHoursMinutes', { hours: parts.hours, minutes: parts.minutes })
    return t('admin.subscriptions.resetInMinutes', { minutes: parts.minutes })
  }
  const quotaEndDuration = (parts: RemainingDurationParts) => {
    if (parts.days > 0) return t('admin.subscriptions.quotaEndsInDaysHours', { days: parts.days, hours: parts.hours })
    if (parts.hours > 0) return t('admin.subscriptions.quotaEndsInHoursMinutes', { hours: parts.hours, minutes: parts.minutes })
    return t('admin.subscriptions.quotaEndsInMinutes', { minutes: parts.minutes })
  }
  const resetText = (start: string | null, key: WindowKey, now = new Date()) => {
    if (!start) return t('admin.subscriptions.windowNotActive')
    const parts = getRemainingDurationParts(new Date(new Date(start).getTime() + PERIOD_MS[key]), now)
    return parts ? resetDuration(parts) : t('admin.subscriptions.windowNotActive')
  }
  const dailyReset = (row: UserSubscription) => {
    if (isOneTimeDailyQuota(row) && row.expires_at) {
      const parts = getRemainingDurationParts(row.expires_at)
      return parts ? quotaEndDuration(parts) : t('admin.subscriptions.windowNotActive')
    }
    return resetText(row.daily_window_start, 'daily')
  }

  const windows = (row: UserSubscription): UsageWindow[] => {
    const group = row.group
    const out: UsageWindow[] = []
    const add = (key: WindowKey, used: number | null | undefined, limit: number | null | undefined, reset: string) => {
      if (!limit) return
      const value = used ?? 0
      const percent = Math.min((value / limit) * 100, 100)
      out.push({ key, label: t(`admin.subscriptions.${key}`), used: value, limit, percent, tone: percent >= 90 ? 'err' : percent >= 70 ? 'warn' : null, reset })
    }
    add('daily', row.daily_usage_usd, group?.daily_limit_usd, dailyReset(row))
    add('weekly', row.weekly_usage_usd, group?.weekly_limit_usd, resetText(row.weekly_window_start, 'weekly'))
    add('monthly', row.monthly_usage_usd, group?.monthly_limit_usd, resetText(row.monthly_window_start, 'monthly'))
    return out
  }

  /** "3 days left", "5 h 12 min left", "12 min left"; null once it has expired. */
  const remaining = (expiresAt: string) => {
    const duration = getRemainingExpiryDuration(expiresAt)
    if (!duration) return null
    if (duration.unit === 'days') return t('admin.subscriptions.daysRemaining', { days: duration.days })
    if (duration.hours) return t('admin.subscriptions.hoursMinutesRemaining', { hours: duration.hours, minutes: duration.minutes })
    return t('admin.subscriptions.minutesRemaining', { minutes: duration.minutes })
  }
  /** Whole days left, or null once expired. */
  const daysLeft = (expiresAt: string) => {
    const diff = new Date(expiresAt).getTime() - Date.now()
    return diff < 0 ? null : Math.ceil(diff / 86400000)
  }
  const expiringSoon = (expiresAt: string) => {
    const days = daysLeft(expiresAt)
    return days !== null && days <= 7
  }
  const money = (value: number) => `$${value.toFixed(2)}`

  return { windows, remaining, daysLeft, expiringSoon, money }
}
