/**
 * Time slots for the dashboard and usage pages' main charts (prototype pages/dashboard.js §view, pages/usage.js §view).
 *
 * Dates are the browser's local calendar (the API client sends the browser's time zone, as the pages did before), so a
 * trend point "2026-11-28 14:00" or "2026-11-28" is read as local time.
 *
 * - today: 24 hour slots from midnight; hours still to come are slots without a value (undefined); the running hour is
 *   the partial bucket (dashed); the reading rests on the last complete hour.
 * - h24: the last 24 whole hours, from the hour 24h before the current one up to it (the running hour is not in it).
 * - several days by day: one slot per day; today, when in the range, is the partial bucket.
 * - a missing bucket is null (the line breaks there); an explicit 0 from the API stays 0.
 */
export type RangeId = 'today' | 'h24' | 'd7' | 'd30' | 'custom'
export type Gran = 'hour' | 'day'

export interface DateSpan {
  /** YYYY-MM-DD, inclusive */
  start: string
  /** YYYY-MM-DD, inclusive */
  end: string
}

export const HOUR = 3_600_000
export const DAY = 86_400_000

const pad2 = (n: number) => String(n).padStart(2, '0')

/** YYYY-MM-DD of a date in local time. */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** Local midnight of YYYY-MM-DD (ms). */
export function dayStart(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1).getTime()
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return localDate(new Date(y, (m || 1) - 1, (d || 1) + n))
}

/** Whole days from start to end, both included. */
export function daysIn(span: DateSpan): number {
  return Math.round((dayStart(span.end) - dayStart(span.start)) / DAY) + 1
}

/** The dates a range asks for. */
export function spanOf(range: RangeId, now: Date, custom?: DateSpan | null): DateSpan {
  const today = localDate(now)
  if (range === 'h24') return { start: addDays(today, -1), end: today }
  if (range === 'd7') return { start: addDays(today, -6), end: today }
  if (range === 'd30') return { start: addDays(today, -29), end: today }
  if (range === 'custom' && custom) return custom.start <= custom.end ? custom : { start: custom.end, end: custom.start }
  return { start: today, end: today }
}

/** Hours for one day and for the last 24 hours, days for longer ranges. */
export function defaultGran(range: RangeId, span: DateSpan): Gran {
  if (range === 'h24') return 'hour'
  return span.start === span.end ? 'hour' : 'day'
}

/** Bucket start (ms) of a trend point's date, "YYYY-MM-DD" or "YYYY-MM-DD HH:mm". */
export function pointTime(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(date)
  if (!m) return NaN
  return new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0).getTime()
}

export interface SlotView<T> {
  gran: Gran
  bucketMs: number
  /** Bucket starts (ms) */
  times: number[]
  /** Per slot: the point, null for a missing bucket, undefined for a slot still to come */
  rows: Array<T | null | undefined>
  /** rows up to and including `limit` */
  live: Array<T | null>
  /** The last slot that has begun */
  limit: number
  /** That slot is still running */
  partial: boolean
  /** Where the reading rests: the last complete slot */
  pin: number
  /** Whether the slots cross midnight (labels carry the date) */
  multiDay: boolean
}

export interface SlotOptions {
  range: RangeId
  span: DateSpan
  gran: Gran
  now: number
}

/** Lays the trend points into the range's slots (see the file head). */
export function buildSlots<T extends { date: string }>(points: readonly T[] | null | undefined, o: SlotOptions): SlotView<T> {
  const bucketMs = o.gran === 'day' ? DAY : HOUR
  const times: number[] = []
  if (o.range === 'h24' && o.gran === 'hour') {
    const cur = new Date(o.now)
    cur.setMinutes(0, 0, 0)
    for (let i = 24; i >= 1; i--) times.push(cur.getTime() - i * HOUR)
  } else if (o.gran === 'day') {
    const n = daysIn(o.span)
    for (let i = 0; i < n; i++) times.push(dayStart(addDays(o.span.start, i)))
  } else {
    const n = daysIn(o.span)
    for (let d = 0; d < n; d++) {
      const base = addDays(o.span.start, d)
      for (let h = 0; h < 24; h++) {
        const [y, m, dd] = base.split('-').map(Number)
        times.push(new Date(y, m - 1, dd, h).getTime())
      }
    }
  }
  const byTime = new Map<number, T>()
  for (const p of points ?? []) {
    const t = pointTime(p.date)
    if (Number.isFinite(t)) byTime.set(t, p)
  }
  const rows = times.map((t) => (t <= o.now ? (byTime.get(t) ?? null) : undefined))
  let limit = 0
  times.forEach((t, i) => {
    if (t <= o.now) limit = i
  })
  const end = o.gran === 'day' ? dayStart(addDays(localDate(new Date(times[limit] ?? o.now)), 1)) : (times[limit] ?? 0) + HOUR
  const partial = times.length > 0 && times[limit] <= o.now && end > o.now
  const pin = partial && limit > 0 ? limit - 1 : limit
  const multiDay = o.gran === 'hour' && (o.range === 'h24' || daysIn(o.span) > 1)
  return { gran: o.gran, bucketMs, times, rows, live: rows.slice(0, limit + 1).map((r) => r ?? null), limit, partial, pin, multiDay }
}

/** Minutes the bucket covers so far: the running one up to now, a complete one its full length. */
export function elapsedMinutes(v: SlotView<unknown>, i: number, now: number): number {
  const full = v.gran === 'day' ? 1440 : 60
  if (!(i === v.limit && v.partial)) return full
  return Math.max(1, Math.min(full, Math.floor((now - v.times[i]) / 60_000)))
}

/** Labels for the slots: short (axis), full (read-out row), and the axis ticks. */
export function slotLabels(v: SlotView<unknown>, locale: string) {
  const day = new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' })
  const dayFull = new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday: 'short' })
  const hm = (t: number) => {
    const d = new Date(t)
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  }
  const md = (t: number) => {
    const d = new Date(t)
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  }
  const labels = v.times.map((t) => (v.gran === 'day' ? day.format(t) : hm(t)))
  const ticks = v.times.map((t) => (v.gran === 'day' ? day.format(t) : v.multiDay && new Date(t).getHours() === 0 ? md(t) : hm(t)))
  const full = v.times.map((t) => (v.gran === 'day' ? dayFull.format(t) : v.multiDay ? `${md(t)} ${hm(t)}` : hm(t)))
  return { labels, ticks, full }
}

/** "hh:mm" of an ISO time in local time, or null. */
export function hhmm(iso: string | null | undefined): string | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  const d = new Date(t)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** "11-28" of YYYY-MM-DD. */
export function shortDay(date: string): string {
  return date.slice(5).replace('-', '/')
}
