import type { MonitorStatus } from '@/api/admin/channelMonitor'

/**
 * How the monitor pages (the user's channel status, the admin's monitor list and drawer) colour what they show, in the
 * theme's state tokens (round 14: light green, light yellow and light red; styles/category.css and theme/graphite-*.css): a
 * state as a pale capsule in its own hue with a dot, an availability and a latency in the ink of their band, a check
 * as a square bar in the probe colours (--probe-ok, --probe-slow, --probe-fail, --probe-empty). A provider's tag takes
 * the shared platform colours (data-pf, theme/accents.css).
 */

type Status = MonitorStatus | '' | undefined | null
export type MonitorBand = 'ok' | 'warn' | 'err' | 'none'

export function monitorBand(status: Status): MonitorBand {
  if (status === 'operational') return 'ok'
  if (status === 'degraded') return 'warn'
  if (status === 'failed' || status === 'error') return 'err'
  return 'none'
}

/** The state capsule: a pale fill and words of the same hue (the pre-redesign status badge). The middle band (warn:
    degraded, a 95–99% availability, a middling latency) is the slow tone: light yellow with gold words (round 14, the
    owner: "the channel monitor's yellow and red are gone, all of it is green — bring back light yellow and light red";
    round 11 had painted it a paler mint). Failures are light red. */
/** Round 15: the pills' fills (--tone-*-fill: the status washes in light, a clear tint in dark), as every status pill */
const PILL: Record<MonitorBand, string> = {
  ok: 'bg-(--tone-ok-fill) text-(--ok-ink)',
  warn: 'bg-(--tone-slow-fill) text-(--slow-ink)',
  err: 'bg-(--tone-err-fill) text-(--err-ink)',
  none: 'bg-(--tone-neutral-fill) text-(--tone-neutral-ink)',
}

/** A bar or a dot in the state's probe colour (the last checks, a V2 health dot; a capsule's dot takes its ink). */
export const MONITOR_FILL: Record<MonitorBand, string> = {
  ok: 'bg-(--probe-ok)',
  warn: 'bg-(--probe-slow)',
  err: 'bg-(--probe-fail)',
  none: 'bg-(--probe-empty)',
}

/** Words or a figure in the band's ink (an availability, a latency, a V2 rate). */
export const MONITOR_INK: Record<MonitorBand, string> = {
  ok: 'text-(--ok-ink)',
  warn: 'text-(--slow-ink)',
  err: 'text-(--err-ink)',
  none: '',
}

/**
 * A reading's ink (a latency, an availability): its band's hue, the quiet ink (.is-none, monitorDesk.css) when there
 * is no reading. The user's cards and detail and the admin list and drawer all take it, on the number itself rather
 * than its cell, so a page rule colouring the cell never covers it.
 */
export function readingInk(band: MonitorBand): string {
  return band === 'none' ? 'is-none' : MONITOR_INK[band]
}

/** A large figure in its band's bright display colour (the status cards' readings: 22px semibold, large type, so
    3:1 is enough). The availability is the health figure and takes the ok colour too; a latency stays in the plain
    ink while fast (paintOk false) and is coloured only when slow or failing. No reading is the quiet ink. */
export const MONITOR_DISPLAY: Record<MonitorBand, string> = {
  ok: 'text-(--ok-display)',
  warn: 'text-(--slow-ink)',
  err: 'text-(--err-display)',
  none: 'is-none',
}

/** A health metric's large figure (V2: an error rate, a first token, a cache rate judged against the backend's
    thresholds): its middle band is a warning that needs a person, the warning yellow (a deeper gold than a probe's). */
const HEALTH_DISPLAY: Record<MonitorBand, string> = { ...MONITOR_DISPLAY, warn: 'text-(--warn-display)' }

export function figureTone(band: MonitorBand, paintOk: boolean, health = false): string {
  if (band === 'ok' && !paintOk) return ''
  return (health ? HEALTH_DISPLAY : MONITOR_DISPLAY)[band]
}

/** A health metric's small ink (V2's model rows), the warning band as on its large figure. */
export const HEALTH_INK: Record<MonitorBand, string> = { ...MONITOR_INK, warn: 'text-(--warn-ink)' }

export function monitorPillClass(status: Status): string {
  return PILL[monitorBand(status)]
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
