/**
 * The audit log's time window (the page's filter, as before the redesign): all time, a preset back from now, or a
 * custom start and end in local time.
 */
export const AUDIT_RANGES = ['', '30m', '1h', '6h', '24h', '7d', '30d', 'custom'] as const
export type AuditRange = (typeof AUDIT_RANGES)[number]

const RANGE_MINUTES: Record<string, number> = {
  '30m': 30,
  '1h': 60,
  '6h': 6 * 60,
  '24h': 24 * 60,
  '7d': 7 * 24 * 60,
  '30d': 30 * 24 * 60
}

const pad = (n: number) => String(n).padStart(2, '0')

/** A datetime-local value (minutes) for a moment. */
export function toLocalInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** "11-28 09:30" for a datetime-local value (the chip's short form). */
export function shortLocal(raw: string): string {
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return raw
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function toRFC3339(local: string): string | undefined {
  if (!local) return undefined
  const d = new Date(local)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

/** The list query's start and end for a window (now is read at the call). */
export function rangeQuery(range: AuditRange, customStart: string, customEnd: string, now = Date.now()): { start_time?: string; end_time?: string } {
  if (range === 'custom') return { start_time: toRFC3339(customStart), end_time: toRFC3339(customEnd) }
  const minutes = RANGE_MINUTES[range]
  return minutes ? { start_time: new Date(now - minutes * 60e3).toISOString() } : {}
}
