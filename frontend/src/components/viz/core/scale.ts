/** Scales and ticks shared by every chart. One y axis, always from 0; no second axis. */

export type TimeUnit = 'minute' | 'hour' | 'day'

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** A round step near `v`: 1, 2, 2.5, 5 or 10 × 10ⁿ. */
export function niceStep(v: number): number {
  if (!(v > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  const m = v / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p
}

/** The top of the axis: `v` rounded up to a whole number of nice steps (about `count` grid lines). */
export function niceMax(v: number, count = 4): number {
  if (!(v > 0)) return 1
  const st = niceStep(v / count)
  return Math.ceil(v / st) * st
}

/** The largest value across series, ignoring missing buckets; 0 when there is none. */
export function maxOf(series: ReadonlyArray<ReadonlyArray<number | null | undefined> | null | undefined>): number {
  let m = 0
  for (const a of series) for (const v of a ?? []) if (v != null && v > m) m = v
  return m
}

/** True when no series has a single value (no samples): the chart then draws its grid only. */
export function isEmpty(series: ReadonlyArray<ReadonlyArray<number | null | undefined> | null | undefined>): boolean {
  return !series.some((a) => (a ?? []).some((v) => v != null && Number.isFinite(v)))
}

/** At most this many grid lines whatever the input (a nice step gives about `count`). */
const MAX_GRID_LINES = 50

/**
 * Grid values from one step up to the top (0 is the baseline, drawn apart). The count comes from max / step, a ratio
 * (so a tolerance that does not depend on the data's magnitude), and every value is index × step: never a running sum
 * whose error grows, never a line past the top. A max that is not a positive finite number has no grid.
 */
export function gridValues(max: number, count = 4): number[] {
  if (!Number.isFinite(max) || !(max > 0)) return []
  const st = niceStep(max / count)
  if (!Number.isFinite(st) || !(st > 0)) return []
  const lines = Math.min(MAX_GRID_LINES, Math.floor(max / st + 1e-9))
  const out: number[] = []
  for (let k = 1; k <= lines; k++) out.push(Number((k * st).toPrecision(12)))
  return out
}

/** Label every n-th bucket so that at most about `maxTicks` labels show. */
export function tickEvery(n: number, maxTicks: number, unit: TimeUnit): number {
  const steps =
    unit === 'day' ? [1, 2, 5, 7, 10, 14] : unit === 'minute' ? [1, 5, 10, 15, 30, 60, 120] : [1, 2, 3, 4, 6, 8, 12]
  for (const s of steps) if (Math.ceil(n / s) <= maxTicks) return s
  return steps[steps.length - 1]
}

/**
 * The bucket holding time `ts`: `times` are bucket starts in ascending order, `bucketMs` the bucket width.
 * -1 when `ts` falls outside the chart. Charts share a cursor by time, never by index or pixel.
 */
export function locate(times: readonly number[] | null | undefined, bucketMs: number, ts: number | null | undefined): number {
  if (!times || !times.length || ts == null) return -1
  let lo = 0
  let hi = times.length - 1
  if (ts < times[0] || ts >= times[hi] + bucketMs) return -1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (times[mid] <= ts) lo = mid
    else hi = mid - 1
  }
  return ts < times[lo] + bucketMs ? lo : -1
}

/** Linear x for bucket i of n across [l, r]; a single slot sits in the middle. */
export function xOf(i: number, n: number, l: number, r: number): number {
  return n > 1 ? l + (i * (r - l)) / (n - 1) : (l + r) / 2
}

/** The nearest bucket under pixel x (inverse of xOf), clamped to [0, limit]. */
export function indexAt(x: number, n: number, l: number, r: number, limit: number): number {
  if (n < 2) return 0
  const i = Math.round((x - l) / ((r - l) / (n - 1)))
  return clamp(i, 0, Math.max(0, limit))
}
