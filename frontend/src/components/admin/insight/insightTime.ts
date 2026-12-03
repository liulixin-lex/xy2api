/**
 * Time slots for the dashboard and usage pages' main charts (prototype pages/dashboard.js §view, pages/usage.js §view).
 *
 * Dates are the browser's local calendar (the API client sends the browser's time zone, as the pages did before), so a
 * trend point "2026-11-28 14:00" or "2026-11-28" is read as local time.
 *
 * - today: 24 hour slots from midnight; hours still to come are slots without a value (undefined); the running hour is
 *   the partial bucket (dashed); the reading rests on the last complete hour.
 * - h24: the last 24 whole hours, from the hour 24h before the current one up to it (the running hour is not in it);
 *   always by hour, so its figures are those 24 hours whichever endpoint the chart reads. The usage pages' "last 24
 *   hours" is rolling instead (rangeParams): their records, figures and distributions read [now − 24 h, now), and only
 *   their trend keeps these whole-hour slots (asked by hour from the date of the oldest slot to today, see spanOf; the
 *   last 24 buckets kept). The current hour is found from the time elapsed in it (hourStart), so the repeated hour of a
 *   fall-back night is not mistaken for the first one.
 * - hours over whole days are the hours that actually pass between the local midnights: 23 on the day clocks spring
 *   forward, 25 on the day they fall back, so no hour is counted twice or lost.
 * - points join their slots by the bucket's local label ("YYYY-MM-DD HH:00" / "YYYY-MM-DD"), not by a rebuilt
 *   timestamp; the repeated hour of a fall-back day takes the labels in order.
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

/**
 * Start (ms) of the local hour that contains `now`, found by taking off the minutes, seconds and milliseconds that have
 * passed in it. Setting the clock fields back (setMinutes(0)) would be ambiguous in the hour clocks repeat when they fall
 * back: during the second 02:30 it lands on the first 02:00, an hour early.
 */
export function hourStart(now: number): number {
  const d = new Date(now)
  return now - (d.getMinutes() * 60_000 + d.getSeconds() * 1000 + d.getMilliseconds())
}

/** The last 24 whole hours' starts (ms), oldest first: the hour 24 h before the current one up to the hour before it. */
export function h24Slots(now: number): number[] {
  const cur = hourStart(now)
  const times: number[] = []
  for (let i = 24; i >= 1; i--) times.push(cur - i * HOUR)
  return times
}

/**
 * The dates a range asks for. The last 24 hours ask from the date of their oldest hour, which is not always yesterday:
 * just after midnight following a 23-hour day it is the day before (in Madrid at 00:15 on 2026-03-30 the oldest hour is
 * 03-28 23:00).
 */
export function spanOf(range: RangeId, now: Date, custom?: DateSpan | null): DateSpan {
  const today = localDate(now)
  if (range === 'h24') return { start: localDate(new Date(h24Slots(now.getTime())[0])), end: today }
  if (range === 'd7') return { start: addDays(today, -6), end: today }
  if (range === 'd30') return { start: addDays(today, -29), end: today }
  if (range === 'custom' && custom) return custom.start <= custom.end ? custom : { start: custom.end, end: custom.start }
  return { start: today, end: today }
}

/** A rolling window as the usage reads take it (start_time / end_time, RFC3339 in UTC); end_time is exclusive. */
export interface TimeWindow {
  start_time: string
  end_time: string
}

/** The usage pages' "last 24 hours": [now − 24 h, now), not whole hours. */
export function rollingWindow(now: number): TimeWindow {
  return { start_time: new Date(now - DAY).toISOString(), end_time: new Date(now).toISOString() }
}

/**
 * A usage read's range parameters. The rolling 24 hours replace the dates with start_time / end_time, computed when the
 * read is made (call it per request, so the automatic refresh slides the window); every other range keeps its dates.
 */
export function rangeParams<T extends { start_date?: string; end_date?: string }>(range: RangeId, params: T, now: number = Date.now()): T & Partial<TimeWindow> {
  if (range !== 'h24') return params
  return { ...params, start_date: undefined, end_date: undefined, ...rollingWindow(now) }
}

/** Hours for one day and for the last 24 hours, days for longer ranges. */
export function defaultGran(range: RangeId, span: DateSpan): Gran {
  if (range === 'h24') return 'hour'
  return span.start === span.end ? 'hour' : 'day'
}

/** The last 24 hours are 24 whole hours: by day they would read two calendar days instead. */
export function granFor(range: RangeId, span: DateSpan, chosen: Gran | null): Gran {
  if (range === 'h24') return 'hour'
  return chosen ?? defaultGran(range, span)
}

/** The local bucket label of a slot: "YYYY-MM-DD HH:00" by hour, "YYYY-MM-DD" by day (the API's own labels). */
export function slotKey(t: number, gran: Gran): string {
  const d = new Date(t)
  return gran === 'day' ? localDate(d) : `${localDate(d)} ${pad2(d.getHours())}:00`
}

/** A trend point's date as a bucket label, or null. */
export function pointKey(date: string, gran: Gran): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}))?/.exec(date)
  if (!m) return null
  return gran === 'day' ? `${m[1]}-${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]} ${m[4] ?? '00'}:00`
}

/**
 * Puts each point into the slot of the same label, in order: a label seen twice (the repeated hour when clocks fall
 * back) fills its two slots one after the other, and no point lands in two slots.
 */
export function layByKey<T>(times: readonly number[], gran: Gran, points: readonly T[] | null | undefined, dateOf: (p: T) => string): Array<T | null> {
  const queues = new Map<string, T[]>()
  for (const p of points ?? []) {
    const k = pointKey(dateOf(p), gran)
    if (!k) continue
    const q = queues.get(k)
    if (q) q.push(p)
    else queues.set(k, [p])
  }
  return times.map((t) => queues.get(slotKey(t, gran))?.shift() ?? null)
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
    times.push(...h24Slots(o.now))
  } else if (o.gran === 'day') {
    const n = daysIn(o.span)
    for (let i = 0; i < n; i++) times.push(dayStart(addDays(o.span.start, i)))
  } else {
    // The hours that pass between the first midnight and the one after the last day.
    const stop = dayStart(addDays(o.span.end, 1))
    for (let t = dayStart(o.span.start); t < stop; t += HOUR) times.push(t)
  }
  const laid = layByKey(times, o.gran, points, (p) => p.date)
  const rows = times.map((t, i) => (t <= o.now ? laid[i] : undefined))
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
