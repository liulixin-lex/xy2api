/**
 * The ops board's derived figures (the round-8 prototype's pages/ops.js, wired to the real responses):
 * buckets joined by bucket_start, SLA and error rate per bucket and per window, the fixed latency buckets, the switch
 * rate, the job states and the number formats the board writes. Pure functions, so the page and its cells share them.
 */
import type {
  OpsDashboardOverview,
  OpsErrorTrendPoint,
  OpsJobHeartbeat,
  OpsLatencyHistogramResponse,
  OpsThroughputTrendPoint
} from '@/api/admin/ops'
import type { HistBucket, TimeUnit } from '@/components/viz'

export const NO = '—'

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/* ---------- numbers ---------- */

/** 1,234 · — */
export function fmtInt(v: number | null | undefined): string {
  return finite(v) ? Math.round(v).toLocaleString('en-US') : NO
}

/** Three significant digits with K / M / B: 412M · 18.8K · 6.2; below 1,000 a whole number. */
export function fmtCompact(v: number | null | undefined): string {
  if (!finite(v)) return NO
  const a = Math.abs(v)
  const units: Array<[number, string]> = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]
  for (const [n, u] of units) {
    if (a >= n) {
      const x = v / n
      const s = Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2)
      return `${parseFloat(s)}${u}`
    }
  }
  return Math.round(v).toLocaleString('en-US')
}

/** A rate (QPS): one decimal below 100, whole up to 1,000, compact above. */
export function fmtRate(v: number | null | undefined): string {
  if (!finite(v)) return NO
  if (v >= 1000) return fmtCompact(v)
  if (v >= 100) return Math.round(v).toLocaleString('en-US')
  return v.toFixed(1)
}

/** A percentage already in percent: 98.88% · — */
export function fmtPct(v: number | null | undefined, digits = 2): string {
  return finite(v) ? `${v.toFixed(digits)}%` : NO
}

/** A ratio 0–1 as a percentage: 28.8% */
export function fmtShare(v: number | null | undefined): string {
  return finite(v) ? `${(v * 100).toFixed(1)}%` : NO
}

/** 850ms · 3.82s · 12.4s · 1m 27s */
export function fmtDur(ms: number | null | undefined): string {
  if (!finite(ms)) return NO
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 10) return `${s.toFixed(2)}s`
  if (s < 60) return `${s.toFixed(1)}s`
  const m = Math.floor(s / 60)
  const r = Math.round(s - m * 60)
  if (m < 60) return r ? `${m}m ${r}s` : `${m}m`
  const h = Math.floor(m / 60)
  return m - h * 60 ? `${h}h ${m - h * 60}m` : `${h}h`
}

/** MiB as GB: 8.36 GB / 16.0 GB */
export function fmtGB(mb: number | null | undefined): string {
  if (!finite(mb)) return NO
  return `${(mb / 1024).toFixed(mb >= 10240 ? 1 : 2)} GB`
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** hh:mm in local time */
export function hhmm(ts: number | string | null | undefined): string {
  if (ts == null) return NO
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? NO : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** hh:mm:ss in local time */
export function hms(ts: number | string | null | undefined): string {
  if (ts == null) return NO
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? NO : `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

/** MM/DD hh:mm in local time */
export function mdhm(ts: number | string | null | undefined): string {
  if (ts == null) return NO
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? NO : `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${hhmm(d.getTime())}`
}

/* ---------- buckets ---------- */

export function bucketMs(bucket: string | null | undefined): number {
  if (bucket === '5m') return 300e3
  if (bucket === '1h') return 3600e3
  if (bucket === '1d') return 86400e3
  return 60e3
}

export interface OpsBucketRow {
  t: number
  p: OpsThroughputTrendPoint
  e: OpsErrorTrendPoint | null
  /** request_count − business_limited_count; null without the error bucket */
  D: number | null
  /** Percent; null where D ≤ 0 (the line breaks there) */
  sla: number | null
  err: number | null
}

/** Joins throughput and error buckets by bucket_start; D = requests − business-limited, D ≤ 0 breaks the line. */
export function joinBuckets(thr: readonly OpsThroughputTrendPoint[] | null | undefined, err: readonly OpsErrorTrendPoint[] | null | undefined): OpsBucketRow[] {
  const byStart = new Map<number, OpsErrorTrendPoint>()
  for (const e of err ?? []) byStart.set(Date.parse(e.bucket_start), e)
  return (thr ?? []).map((p) => {
    const t = Date.parse(p.bucket_start)
    const e = byStart.get(t) ?? null
    const D = e ? p.request_count - (e.business_limited_count ?? 0) : null
    return {
      t,
      p,
      e,
      D,
      sla: e && D != null && D > 0 ? ((p.request_count - (e.error_count_total ?? 0)) / D) * 100 : null,
      err: e && D != null && D > 0 ? ((e.error_count_sla ?? 0) / D) * 100 : null
    }
  })
}

export interface WindowRates {
  D: number | null
  sla: number | null
  err: number | null
  success: number | null
}

/** The window's SLA and error rate from the overview's counts, the same formula as the buckets. */
export function windowRates(ov: OpsDashboardOverview | null | undefined): WindowRates {
  if (!ov) return { D: null, sla: null, err: null, success: null }
  const D = ov.request_count_total - ov.business_limited_count
  const success = ov.request_count_total - ov.error_count_total
  return {
    D,
    success,
    sla: D > 0 ? (success / D) * 100 : null,
    err: D > 0 ? (ov.error_count_sla / D) * 100 : null
  }
}

/** Upstream errors in a bucket: excluding 429/529, plus 429, plus 529. */
export function upstreamCount(e: Pick<OpsErrorTrendPoint, 'upstream_error_count_excl_429_529' | 'upstream_429_count' | 'upstream_529_count'> | null | undefined): number | null {
  if (!e) return null
  return (e.upstream_error_count_excl_429_529 ?? 0) + (e.upstream_429_count ?? 0) + (e.upstream_529_count ?? 0)
}

/** Switches per hundred requests; null without requests (one request may switch more than once). */
export function switchRate(points: readonly OpsThroughputTrendPoint[] | null | undefined): Array<number | null> {
  return (points ?? []).map((p) => (p.request_count > 0 && finite(p.switch_count) ? (p.switch_count / p.request_count) * 100 : null))
}

/** Axis unit and label budget per window (ticks on whole 10 minutes, hours or days). */
export function axisFor(spanMs: number): { unit: TimeUnit; maxTicks: number } {
  if (spanMs <= 2 * 3600e3) return { unit: 'minute', maxTicks: 7 }
  if (spanMs <= 26 * 3600e3) return { unit: 'hour', maxTicks: 7 }
  return { unit: 'day', maxTicks: 7 }
}

/* ---------- latency ---------- */

/** Fixed buckets: right-open, the last one includes 2,000 ms. Labels are the board's own. */
export const LATENCY_BUCKETS: ReadonlyArray<{ lo: number; hi: number | null; label: string }> = [
  { lo: 0, hi: 100, label: '<100 ms' },
  { lo: 100, hi: 200, label: '100–200' },
  { lo: 200, hi: 500, label: '200–500' },
  { lo: 500, hi: 1000, label: '0.5–1 s' },
  { lo: 1000, hi: 2000, label: '1–2 s' },
  { lo: 2000, hi: null, label: '≥2 s' }
]

/** "0-100ms" · "2000ms+" → [lo, hi] */
function parseRange(range: string): [number, number | null] | null {
  const m = /^(\d+)\s*-\s*(\d+)\s*ms$/i.exec(range.trim())
  if (m) return [Number(m[1]), Number(m[2])]
  const o = /^(\d+)\s*ms\s*\+$/i.exec(range.trim())
  return o ? [Number(o[1]), null] : null
}

/** The response's buckets matched to the fixed ones by their bounds; a missing bucket counts null, never 0. */
export function latencyBuckets(h: OpsLatencyHistogramResponse | null | undefined): HistBucket[] {
  const counts = new Map<string, number>()
  for (const b of h?.buckets ?? []) {
    const r = parseRange(b.range)
    if (r) counts.set(`${r[0]}:${r[1] ?? ''}`, b.count)
  }
  return LATENCY_BUCKETS.map((x) => {
    const c = counts.get(`${x.lo}:${x.hi ?? ''}`)
    return { label: x.label, lo: x.lo, hi: x.hi, count: h ? (c ?? 0) : null }
  })
}

/** The bucket holding a duration, or null. */
export function latencyBucketOf(ms: number | null | undefined): number | null {
  if (!finite(ms)) return null
  const i = LATENCY_BUCKETS.findIndex((b) => ms >= b.lo && (b.hi == null || ms < b.hi))
  return i < 0 ? null : i
}

/* ---------- health ---------- */

export type Tone = 'ok' | 'warn' | 'err'

export function healthTone(score: number | null | undefined): Tone | null {
  if (!finite(score)) return null
  return score >= 90 ? 'ok' : score >= 60 ? 'warn' : 'err'
}

/** Over its line: ≥ max for "max" thresholds (the existing header's rule), < min for SLA. */
export function overMax(v: number | null | undefined, max: number | null | undefined): boolean {
  return finite(v) && finite(max) && v >= max
}

export function underMin(v: number | null | undefined, min: number | null | undefined): boolean {
  return finite(v) && finite(min) && v < min
}

/** A job is stale when its last success is more than 15 minutes old (as the health score counts it). */
export const JOB_STALE_MS = 15 * 60e3

export type JobState = 'ok' | 'fail' | 'stale' | 'unknown'

export function jobState(j: OpsJobHeartbeat, ref: number): JobState {
  const ok = j.last_success_at ? Date.parse(j.last_success_at) : null
  const er = j.last_error_at ? Date.parse(j.last_error_at) : null
  if (er != null && (ok == null || er > ok)) return 'fail'
  if (ok != null) return ref - ok > JOB_STALE_MS ? 'stale' : 'ok'
  return 'unknown'
}

export function jobCounts(list: readonly (OpsJobHeartbeat | null | undefined)[] | null | undefined, ref: number): Record<JobState, number> {
  const c: Record<JobState, number> = { ok: 0, fail: 0, stale: 0, unknown: 0 }
  for (const j of list ?? []) if (j) c[jobState(j, ref)]++
  return c
}

/* ---------- concurrency ---------- */

export function loadPct(used: number | null | undefined, cap: number | null | undefined): number | null {
  return finite(used) && finite(cap) && cap > 0 ? (used / cap) * 100 : null
}
