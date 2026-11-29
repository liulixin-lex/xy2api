import type { MonitorStatus } from '@/api/admin/channelMonitor'

/**
 * How the monitor pages (the user's channel status, the admin's monitor list and drawer) colour what they show, in the
 * Tailwind ramps the pages used before the redesign (main 949b3a908), so the round-9 palette tunes them in one place:
 * a state as a pale capsule in its own hue with a dot, an availability and a latency in the ink of their band, a
 * provider as a tag in its platform hue, a check as a thin bar in the state's fill.
 */

type Status = MonitorStatus | '' | undefined | null
export type MonitorBand = 'ok' | 'warn' | 'err' | 'none'

export function monitorBand(status: Status): MonitorBand {
  if (status === 'operational') return 'ok'
  if (status === 'degraded') return 'warn'
  if (status === 'failed' || status === 'error') return 'err'
  return 'none'
}

/** The state capsule: a pale fill and words of the same hue (the pre-redesign status badge). */
const PILL: Record<MonitorBand, string> = {
  ok: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  warn: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  err: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  none: 'bg-gray-100 text-gray-600 dark:bg-dark-700 dark:text-gray-300',
}

/** A dot or a thin bar in the state's fill (the capsule's dot, the last checks, a V2 health dot). */
export const MONITOR_FILL: Record<MonitorBand, string> = {
  ok: 'bg-emerald-500',
  warn: 'bg-amber-500',
  err: 'bg-red-500',
  none: 'bg-gray-300 dark:bg-dark-500',
}

/** Words or a figure in the band's ink (an availability, a latency, a V2 rate). */
export const MONITOR_INK: Record<MonitorBand, string> = {
  ok: 'text-emerald-600 dark:text-emerald-400',
  warn: 'text-amber-600 dark:text-amber-400',
  err: 'text-red-600 dark:text-red-400',
  none: '',
}

/**
 * A reading's ink (a latency, an availability): its band's hue, the quiet ink (.is-none, monitorDesk.css) when there
 * is no reading. The card's figures and the detail's cells both take it, on the number itself rather than its cell, so
 * a page rule colouring the cell never covers it.
 */
export function readingInk(band: MonitorBand): string {
  return band === 'none' ? 'is-none' : MONITOR_INK[band]
}

export function monitorPillClass(status: Status): string {
  return PILL[monitorBand(status)]
}

export function monitorDotClass(status: Status): string {
  return MONITOR_FILL[monitorBand(status)]
}

/**
 * A model's availability once it has been checked. With no history the backend sends an empty state and 0
 * (MonitorStatusSummary: an empty PrimaryStatus means no history, Availability7d is then 0): no reading, not 0%. The
 * user's cards and detail and the admin list and drawer all read it through this, so an unchecked model shows the
 * empty mark in the quiet ink everywhere; a model that failed every check keeps its real, red 0%.
 */
export function checkedAvailability(status: Status, value: number | null | undefined): number | null {
  return status ? (value ?? null) : null
}

/** An availability percentage: 99% and up is ok, 95% and up the warning band, below that the error band. */
export function availabilityBand(value: number | null | undefined): MonitorBand {
  if (value == null || Number.isNaN(value)) return 'none'
  if (value >= 99) return 'ok'
  return value >= 95 ? 'warn' : 'err'
}

/**
 * A probe's latency, fast / middling / slow. A whole response is slow from 10 s, where the backend marks the check
 * degraded; the endpoint's ping is a round trip, slow from 1 s.
 */
export const LATENCY_BANDS_MS = {
  response: { warn: 3_000, err: 10_000 },
  ping: { warn: 300, err: 1_000 },
} as const

export function latencyBand(ms: number | null | undefined, kind: keyof typeof LATENCY_BANDS_MS): MonitorBand {
  if (ms == null || Number.isNaN(ms)) return 'none'
  const b = LATENCY_BANDS_MS[kind]
  if (ms >= b.err) return 'err'
  return ms >= b.warn ? 'warn' : 'ok'
}

/** A provider's tag in its platform hue (the pre-redesign provider badge; the same hues as the platform colours). */
const PROVIDER_TAG: Record<string, string> = {
  openai: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  anthropic: 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300',
  gemini: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  grok: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-500/15 dark:text-zinc-300',
  antigravity: 'bg-purple-100 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300',
  kimi: 'bg-pink-100 text-pink-700 dark:bg-pink-500/15 dark:text-pink-300',
  zhipu: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  deepseek: 'bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300',
  minimax: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
  opencode_go: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
}

export function providerTagClass(provider: string | null | undefined): string {
  return PROVIDER_TAG[provider ?? ''] ?? PILL.none
}
