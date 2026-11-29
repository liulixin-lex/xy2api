/**
 * The user dashboard's platform rows: one per platform with usage or with at least one limit set, in a fixed order
 * (unknown platforms after it, by name); the difference between the totals and the platforms' sum (rows the backend
 * cannot place on a platform) as an "other" row, so the rows add up to the KPI figures.
 */
import type { PlatformDashboardStats, UserDashboardStats } from '@/api/usage'
import type { PlatformQuotaItem } from '@/types'

export interface PlatformCard {
  platform: string
  total_actual_cost: number
  today_actual_cost: number
  total_requests: number
  total_tokens: number
  isOther?: boolean
  quota?: PlatformQuotaItem
}

export type QuotaWindow = 'daily' | 'weekly' | 'monthly'
export const QUOTA_WINDOWS: QuotaWindow[] = ['daily', 'weekly', 'monthly']

const LABELS: Record<string, string> = {
  anthropic: 'Claude',
  openai: 'OpenAI',
  gemini: 'Gemini',
  antigravity: 'Antigravity',
  grok: 'Grok',
  kimi: 'Kimi',
  zhipu: 'Zhipu GLM',
  deepseek: 'DeepSeek',
  minimax: 'MiniMax',
  typesafe: 'TypeSafe / Jev'
}
const ORDER = ['anthropic', 'openai', 'gemini', 'antigravity', 'grok', 'typesafe']
const OTHER_THRESHOLD = 0.0001

export const platformLabel = (p: string) => LABELS[p] ?? p

export function hasAnyLimit(q: PlatformQuotaItem | undefined | null): q is PlatformQuotaItem {
  if (!q) return false
  return q.daily_limit_usd != null || q.weekly_limit_usd != null || q.monthly_limit_usd != null
}

export function platformCards(stats: UserDashboardStats | null | undefined, quotas: PlatformQuotaItem[] | null | undefined): PlatformCard[] {
  const byPlat = new Map<string, PlatformDashboardStats>()
  for (const item of stats?.by_platform ?? []) byPlat.set(item.platform, item)
  const byQuota = new Map<string, PlatformQuotaItem>()
  for (const q of quotas ?? []) byQuota.set(q.platform, q)

  const platforms = new Set<string>(byPlat.keys())
  for (const [p, q] of byQuota) if (hasAnyLimit(q)) platforms.add(p)

  const cards: PlatformCard[] = []
  for (const p of platforms) {
    const s = byPlat.get(p)
    cards.push({
      platform: p,
      total_actual_cost: s?.total_actual_cost ?? 0,
      today_actual_cost: s?.today_actual_cost ?? 0,
      total_requests: s?.total_requests ?? 0,
      total_tokens: s?.total_tokens ?? 0,
      quota: byQuota.get(p)
    })
  }
  cards.sort((a, b) => {
    const ai = ORDER.indexOf(a.platform)
    const bi = ORDER.indexOf(b.platform)
    if (ai === -1 && bi === -1) return a.platform.localeCompare(b.platform)
    if (ai === -1) return 1
    if (bi === -1) return -1
    return ai - bi
  })

  const diffTotal = Math.max(0, (stats?.total_actual_cost ?? 0) - cards.reduce((s, c) => s + c.total_actual_cost, 0))
  const diffToday = Math.max(0, (stats?.today_actual_cost ?? 0) - cards.reduce((s, c) => s + c.today_actual_cost, 0))
  if (diffTotal > OTHER_THRESHOLD || diffToday > OTHER_THRESHOLD) {
    cards.push({ platform: '__other__', total_actual_cost: diffTotal, today_actual_cost: diffToday, total_requests: 0, total_tokens: 0, isOther: true })
  }
  return cards
}

/** A window's limit, its usage and when it resets; null when the window has no limit. */
export function quotaWindow(q: PlatformQuotaItem | undefined, w: QuotaWindow): { limit: number; usage: number; resetsAt: string | null } | null {
  const limit = q?.[`${w}_limit_usd`]
  if (limit == null) return null
  return { limit, usage: q?.[`${w}_usage_usd`] ?? 0, resetsAt: q?.[`${w}_window_resets_at`] ?? null }
}
