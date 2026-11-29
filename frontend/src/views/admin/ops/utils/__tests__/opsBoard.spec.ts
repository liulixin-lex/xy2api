import { describe, expect, it } from 'vitest'
import {
  axisFor,
  bucketMs,
  fmtCompact,
  fmtDur,
  fmtRate,
  jobCounts,
  jobState,
  joinBuckets,
  latencyBucketOf,
  latencyBuckets,
  switchRate,
  upstreamCount,
  windowRates
} from '../opsBoard'
import { diagnose, isIdle } from '../opsDiagnosis'
import type { OpsDashboardOverview } from '@/api/admin/ops'

const thr = (start: string, request_count: number, extra: Record<string, number> = {}) => ({ bucket_start: start, request_count, token_consumed: 0, qps: 0, tps: 0, ...extra })
const err = (start: string, total: number, biz: number, sla: number) => ({
  bucket_start: start,
  error_count_total: total,
  business_limited_count: biz,
  error_count_sla: sla,
  upstream_error_count_excl_429_529: 1,
  upstream_429_count: 2,
  upstream_529_count: 3
})

describe('ops board figures', () => {
  it('joins buckets by start and breaks the line where nothing counts toward SLA', () => {
    const rows = joinBuckets(
      [thr('2026-11-11T00:00:00Z', 10), thr('2026-11-11T00:01:00Z', 4), thr('2026-11-11T00:02:00Z', 5)],
      [err('2026-11-11T00:00:00Z', 3, 2, 1), err('2026-11-11T00:01:00Z', 4, 4, 0)]
    )
    // D = 10 − 2 = 8: SLA (10 − 3) / 8, error rate 1 / 8.
    expect(rows[0].sla).toBeCloseTo(87.5)
    expect(rows[0].err).toBeCloseTo(12.5)
    // D = 0 and a bucket without an error row: no value, never 0.
    expect([rows[1].sla, rows[1].err, rows[1].D]).toEqual([null, null, 0])
    expect([rows[2].sla, rows[2].err, rows[2].D]).toEqual([null, null, null])
    expect(upstreamCount(rows[0].e)).toBe(6)
  })

  it('computes the window from the overview counts with the same formula', () => {
    const r = windowRates({ request_count_total: 100, business_limited_count: 20, error_count_total: 24, error_count_sla: 4 } as OpsDashboardOverview)
    expect(r).toEqual({ D: 80, success: 76, sla: 95, err: 5 })
    expect(windowRates({ request_count_total: 3, business_limited_count: 3, error_count_total: 3, error_count_sla: 0 } as OpsDashboardOverview).sla).toBeNull()
    expect(windowRates(null).sla).toBeNull()
  })

  it('matches latency buckets by their bounds and keeps a missing response unknown', () => {
    const b = latencyBuckets({ total_requests: 9, buckets: [{ range: '0-100ms', count: 2 }, { range: '2000ms+', count: 7 }] } as never)
    expect(b.map((x) => x.count)).toEqual([2, 0, 0, 0, 0, 7])
    expect(latencyBuckets(null).every((x) => x.count === null)).toBe(true)
    expect([latencyBucketOf(99), latencyBucketOf(100), latencyBucketOf(2000), latencyBucketOf(null)]).toEqual([0, 1, 5, null])
  })

  it('counts switches per hundred requests and leaves buckets without requests empty', () => {
    expect(switchRate([thr('a', 50, { switch_count: 2 }), thr('b', 0, { switch_count: 0 })])).toEqual([4, null])
  })

  it('judges jobs as the health score does', () => {
    const ref = Date.parse('2026-11-11T01:00:00Z')
    const fresh = { job_name: 'a', last_success_at: '2026-11-11T00:59:00Z', last_error_at: null }
    const stale = { job_name: 'b', last_success_at: '2026-11-11T00:30:00Z', last_error_at: null }
    const failed = { job_name: 'c', last_success_at: '2026-11-11T00:59:00Z', last_error_at: '2026-11-11T00:59:30Z' }
    const never = { job_name: 'd', last_success_at: null, last_error_at: null }
    expect([fresh, stale, failed, never].map((j) => jobState(j as never, ref))).toEqual(['ok', 'stale', 'fail', 'unknown'])
    expect(jobCounts([fresh, stale, failed, never] as never, ref)).toEqual({ ok: 1, fail: 1, stale: 1, unknown: 1 })
  })

  it('writes numbers whole or with their unit, never cut', () => {
    expect([fmtDur(850), fmtDur(3820), fmtDur(12_400), fmtDur(87_000), fmtDur(null)]).toEqual(['850ms', '3.82s', '12.4s', '1m 27s', '—'])
    expect([fmtCompact(412_600_000), fmtCompact(18_800), fmtCompact(999)]).toEqual(['413M', '18.8K', '999'])
    expect([fmtRate(6.24), fmtRate(412.6), fmtRate(18_800)]).toEqual(['6.2', '413', '18.8K'])
    expect([bucketMs('5m'), bucketMs('1h'), bucketMs(undefined)]).toEqual([300e3, 3600e3, 60e3])
    expect([axisFor(3600e3).unit, axisFor(24 * 3600e3).unit, axisFor(7 * 86400e3).unit]).toEqual(['minute', 'hour', 'day'])
  })

  it('diagnoses an idle window as idle and nothing else', () => {
    const t = (k: string) => k
    expect(isIdle(null)).toBe(true)
    const idle = { qps: { current: 0 }, error_rate: 0 } as OpsDashboardOverview
    expect(diagnose(idle, t).map((d) => d.message)).toEqual(['admin.ops.diagnosis.idle'])
    const busy = { qps: { current: 3 }, error_rate: 0.05, sla: 0.95, upstream_error_rate: 0, ttft: { p99_ms: 100 }, health_score: 50 } as unknown as OpsDashboardOverview
    expect(diagnose(busy, t).map((d) => d.message)).toEqual(['admin.ops.diagnosis.errorHigh', 'admin.ops.diagnosis.slaLow', 'admin.ops.diagnosis.healthCritical'])
  })
})
