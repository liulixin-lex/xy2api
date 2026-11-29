/**
 * The account drawer's overview from GET /admin/accounts/{id}/stats?days=N: a slot per day of the chosen range in the
 * site's calendar (the answer's own dates), the history's day or null where it has none (never filled with 0), and
 * each metric's sum over the days that have a record.
 *
 * In this answer `actual_cost` is the account's cost and `user_cost` what users were charged; `cost` is the standard
 * price. The overview's "charged" metric is `user_cost`, with the account cost and the standard price as readings of
 * the same day.
 */
import type { AccountUsageHistory, AccountUsageStatsResponse } from '@/types'

export type OverviewMetric = 'requests' | 'tokens' | 'cost'
export const OVERVIEW_METRICS: OverviewMetric[] = ['requests', 'tokens', 'cost']
/** The history field each metric reads. */
export const METRIC_FIELD: Record<OverviewMetric, 'requests' | 'tokens' | 'user_cost'> = { requests: 'requests', tokens: 'tokens', cost: 'user_cost' }
/** The models' field each metric ranks by (the charged metric ranks by the account cost: the models carry no user cost). */
export const MODEL_FIELD: Record<OverviewMetric, 'requests' | 'total_tokens' | 'account_cost'> = { requests: 'requests', tokens: 'total_tokens', cost: 'account_cost' }
export const ENDPOINT_FIELD: Record<OverviewMetric, 'requests' | 'total_tokens' | 'actual_cost'> = { requests: 'requests', tokens: 'total_tokens', cost: 'actual_cost' }
export const DAY_MS = 86_400_000

export interface OverviewView {
  /** One per day of the range, oldest first; null where the history has no record. */
  rows: Array<AccountUsageHistory | null>
  /** Each slot's day as UTC midnight (ms): the chart's bucket starts. */
  times: number[]
  /** "11/28" */
  labels: string[]
  /** "2026-11-28" */
  dates: string[]
  sums: { requests: number | null; tokens: number | null; user_cost: number | null; actual_cost: number | null; cost: number | null }
  /** Days with a record. */
  active: number
}

const pad2 = (n: number) => String(n).padStart(2, '0')
const isoDay = (ms: number) => {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

/** Sum of a field over the non-null rows; null when no row has it. */
function sumOf(rows: Array<AccountUsageHistory | null>, field: keyof AccountUsageHistory): number | null {
  let total = 0
  let any = false
  for (const row of rows) {
    const value = row?.[field]
    if (typeof value === 'number' && Number.isFinite(value)) {
      total += value
      any = true
    }
  }
  return any ? total : null
}

/**
 * The range's days, ending at the answer's today (its summary's today, else its last history day): `days` slots, the
 * history placed by date.
 */
export function buildOverview(stats: AccountUsageStatsResponse, days: number): OverviewView {
  const byDate = new Map(stats.history.map((row) => [row.date, row]))
  const lastDate = stats.summary.today?.date ?? stats.history[stats.history.length - 1]?.date
  const end = lastDate ? Date.parse(`${lastDate}T00:00:00Z`) : Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())
  const rows: Array<AccountUsageHistory | null> = []
  const times: number[] = []
  const labels: string[] = []
  const dates: string[] = []
  for (let i = days - 1; i >= 0; i--) {
    const ms = end - i * DAY_MS
    const date = isoDay(ms)
    const d = new Date(ms)
    rows.push(byDate.get(date) ?? null)
    times.push(ms)
    labels.push(`${d.getUTCMonth() + 1}/${d.getUTCDate()}`)
    dates.push(date)
  }
  return {
    rows,
    times,
    labels,
    dates,
    sums: {
      requests: sumOf(rows, 'requests'),
      tokens: sumOf(rows, 'tokens'),
      user_cost: sumOf(rows, 'user_cost'),
      actual_cost: sumOf(rows, 'actual_cost'),
      cost: sumOf(rows, 'cost')
    },
    active: rows.filter(Boolean).length
  }
}

/** Each item's share of the field's total (0–1); 0 when the total is 0. */
export function shares<T>(items: T[], value: (item: T) => number): number[] {
  const total = items.reduce((sum, item) => sum + (value(item) || 0), 0)
  return items.map((item) => (total > 0 ? (value(item) || 0) / total : 0))
}
