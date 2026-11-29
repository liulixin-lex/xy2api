import type { CurrencyAmounts, DailyPaymentStats, DashboardStats } from '@/types/payment'
import type { HeroParts } from '@/components/ui/heroNumber'
import { currencySymbol } from '@/components/payment/currency'

/**
 * The payment dashboard's readings (batch 3E): the amounts come per currency. The lead currency is the one with the
 * most money in the period (then the most today, then by name); its figures are the KPI band's and the chart's, the
 * others follow as a line under them and as dashed overlays.
 */
export function currencies(stats: DashboardStats | null): string[] {
  if (!stats) return []
  const names = new Set<string>([...Object.keys(stats.total_amount || {}), ...Object.keys(stats.today_amount || {})])
  for (const day of stats.daily_series || []) Object.keys(day.amount || {}).forEach((c) => names.add(c))
  return [...names].sort((a, b) => (stats.total_amount?.[b] ?? 0) - (stats.total_amount?.[a] ?? 0) || (stats.today_amount?.[b] ?? 0) - (stats.today_amount?.[a] ?? 0) || a.localeCompare(b))
}

/** An amount in its currency: the symbol, then the grouped number to the cent. */
export function money(currency: string, amount: number): string {
  const sign = amount < 0 ? '−' : ''
  return `${sign}${currencySymbol(currency)}${Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * An axis label in a currency: whole amounts, large ones compact in the reader's language ("¥10万", "$100K"), so the
 * labels keep inside the chart's right margin; the reading line above the chart carries the exact amount.
 */
export function moneyAxis(currency: string, amount: number, locale = 'en'): string {
  const sign = amount < 0 ? '−' : ''
  const abs = Math.abs(amount)
  const body = abs >= 10000 ? new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(abs) : Math.round(abs).toLocaleString('en-US')
  return `${sign}${currencySymbol(currency)}${body}`
}

/** The chart's value chip in a currency: to the cent under 100, whole above (the reading line keeps the cents). */
export function moneyChip(currency: string, amount: number): string {
  if (Math.abs(amount) < 100) return money(currency, amount)
  const sign = amount < 0 ? '−' : ''
  return `${sign}${currencySymbol(currency)}${Math.round(Math.abs(amount)).toLocaleString('en-US')}`
}

/** A KPI's hero figure in a currency (the band sets the symbol apart). */
export function moneyHero(currency: string): (v: number | null | undefined) => HeroParts {
  return (v) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return { pre: '', num: '—', post: '', empty: true }
    return { pre: `${v < 0 ? '−' : ''}${currencySymbol(currency)}`, num: Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), post: '' }
  }
}

/** The amounts other than the lead currency's, written out ("$12.00 · €3.00"). */
export function otherAmounts(amounts: CurrencyAmounts | undefined, lead: string): string {
  return Object.entries(amounts || {})
    .filter(([currency, amount]) => currency !== lead && amount)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => money(currency, amount))
    .join(' · ')
}

/** A day "2026-11-28" as local midnight (ms), the chart's bucket start. */
export function dayStart(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1).getTime()
}

/** The series per day of one currency's amount, or of the order count. */
export function daySeries(days: DailyPaymentStats[], pick: 'count' | string): number[] {
  return days.map((day) => (pick === 'count' ? day.count : (day.amount?.[pick] ?? 0)))
}
