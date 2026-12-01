import { describe, expect, it } from 'vitest'
import {
  formatLatencyKpiSecondary,
  formatLatencyPrivacy,
  formatMonitorMs,
  formatMonitorNumber,
  formatMonitorPercent,
  formatMonitorRate,
  formatMonitorSuccessRate,
  formatMonitorSuccessRateFromError,
  formatMonitorThroughput,
  formatMonitorTokensPerSecond,
  cacheRated,
  healthFillClass,
  healthMetricBand,
  healthScoreClass,
  healthStateClass,
  scoreToBand,
  tokensPerSecondFromTpm,
} from '../monitorFormat'
import type { MonitorHealth } from '@/api/channelMonitorV2'

describe('monitorFormat accuracy', () => {
  it('converts backend TPM (per minute) to tokens/sec for display', () => {
    expect(tokensPerSecondFromTpm(60)).toBe(1)
    expect(tokensPerSecondFromTpm(6000)).toBe(100)
    expect(formatMonitorTokensPerSecond(60)).toBe('1')
    expect(formatMonitorTokensPerSecond(null)).toBe('0')
  })

  it('formats request/token counts with compact notation above threshold', () => {
    expect(formatMonitorNumber(10)).toBe('10')
    expect(formatMonitorNumber(9999)).toBe('9,999')
    // compact at >= 10000
    expect(formatMonitorNumber(10000)).toMatch(/1/)
    expect(formatMonitorNumber(0)).toBe('0')
  })

  it('formats rates and percents from raw API fractions without hardcoding pretty values', () => {
    expect(formatMonitorRate(12.56)).toBe('12.6')
    expect(formatMonitorPercent(0.1)).toBe('10.0%')
    expect(formatMonitorPercent(0.005)).toBe('0.50%')
    // value < 0.01 uses 2 decimal places (includes exact 0)
    expect(formatMonitorPercent(0)).toBe('0.00%')
    expect(formatMonitorPercent(0.5)).toBe('50.0%')
  })

  it('formats RPM/TPM throughput with K/M compact notation', () => {
    expect(formatMonitorThroughput(12.56)).toBe('12.6')
    expect(formatMonitorThroughput(999)).toMatch(/999/)
    expect(formatMonitorThroughput(1000)).toBe('1.0K')
    expect(formatMonitorThroughput(1500)).toBe('1.5K')
    expect(formatMonitorThroughput(1_000_000)).toBe('1.0M')
    expect(formatMonitorThroughput(1_500_000)).toBe('1.5M')
    expect(formatMonitorThroughput(0)).toBe('0')
  })

  it('formats latency ms/s boundaries from API fields', () => {
    expect(formatMonitorMs(null)).toBe('-')
    expect(formatMonitorMs(300)).toBe('300ms')
    expect(formatMonitorMs(1500)).toBe('1.5s')
    expect(formatMonitorMs(999)).toBe('999ms')
  })

  it('formats KPI secondary latency as AVG · P90 (P50 is primary)', () => {
    expect(formatLatencyKpiSecondary(150, 400)).toBe('AVG 150ms · P90 400ms')
    expect(formatLatencyKpiSecondary(1500, null, 2000)).toBe('AVG 1.5s · P95 2.0s')
    expect(formatLatencyKpiSecondary(null, null)).toBe('-')
  })

  it('computes success rate from success_requests / request_count', () => {
    expect(formatMonitorSuccessRate(9, 10)).toBe('90.0%')
    expect(formatMonitorSuccessRate(0, 0)).toBe('-')
    expect(formatMonitorSuccessRate(1, 3)).toBe('33.3%')
  })

  it('derives success rate from error_rate without absolute counts', () => {
    expect(formatMonitorSuccessRateFromError(0.1)).toBe('90.0%')
    expect(formatMonitorSuccessRateFromError(0)).toBe('100.0%')
  })

  it('maps continuous scores to multi-stop bands', () => {
    expect(scoreToBand(100)).toBe('score10')
    expect(scoreToBand(95)).toBe('score10')
    expect(scoreToBand(80)).toBe('score8')
    expect(scoreToBand(50)).toBe('score5')
    expect(scoreToBand(0)).toBe('score0')
    expect(scoreToBand(null)).toBe('unknown')
  })

  it('builds score-based health classes for matrix cells', () => {
    const health: MonitorHealth = {
      overall: 'warning',
      error_rate: 'warning',
      ttft: 'healthy',
      cache: 'warning',
      score: 52,
      error_rate_score: 40,
      ttft_score: 100,
      cache_score: 50,
      minimum_sample: 20,
    }
    expect(healthScoreClass(health, 'overall', 10)).toBe('health-score5')
    expect(healthScoreClass(health, 'success', 10)).toBe('health-score4')
    expect(healthScoreClass(health, 'ttft', 10)).toBe('health-score10')
    expect(healthScoreClass(health, 'cache', 10)).toBe('health-score5')
    // Redacted user payloads have request_count=0 but keep score fields.
    expect(healthScoreClass(health, 'overall', 0)).toBe('health-score5')
    expect(healthScoreClass({ ...health, score: null }, 'overall', 0)).toBe('health-unknown')
  })

  it('maps health states for status dots', () => {
    expect(healthStateClass('healthy')).toBe('health-healthy')
    expect(healthStateClass(undefined)).toBe('health-unknown')
  })

  it('keeps missing first-token samples neutral instead of critical', () => {
    const health: MonitorHealth = {
      overall: 'healthy',
      error_rate: 'healthy',
      ttft: 'critical',
      cache: 'healthy',
      score: 90,
      error_rate_score: 100,
      ttft_score: null,
      cache_score: 100,
      minimum_sample: 20,
    }
    expect(healthScoreClass(health, 'ttft', 200)).toBe('health-unknown')
    expect(healthMetricBand(health, 'ttft', { p50_ms: null })).toBe('none')
    expect(healthMetricBand(health, 'ttft', { p50_ms: 400 })).toBe('err')
  })

  it('formats privacy-safe latency lines with avg/p50/p90', () => {
    expect(formatLatencyPrivacy(100, 250, 120, 300)).toBe('AVG 120ms · P50 100ms · P90 250ms')
    expect(formatLatencyPrivacy(100, null, null, 300)).toBe('P50 100ms · P95 300ms')
    expect(formatLatencyPrivacy(null, null)).toBe('-')
  })

  // Round 11, the owner's third reference: mint, a paler mint, rose, the warning colour between; the two runs meet at
  // a step (the healthy bands never mix with the warning or failing hues, which would pass through a dull beige).
  it('fills the 11 score bands: mint into the paler mint while healthy, the warning colour into rose below', () => {
    expect(healthFillClass('health-score10')).toBe('bg-(--probe-ok)')
    expect(healthFillClass('health-score9')).toBe('bg-[color-mix(in_oklab,var(--probe-ok)_50%,var(--probe-slow))]')
    expect(healthFillClass('health-score8')).toBe('bg-(--probe-slow)')
    expect(healthFillClass('health-score7')).toBe('bg-(--warn)')
    expect(healthFillClass('health-score3')).toBe('bg-[color-mix(in_oklab,var(--warn)_40%,var(--probe-fail))]')
    expect(healthFillClass('health-score0')).toBe('bg-(--probe-fail)')
    expect(healthFillClass('health-warning')).toBe('bg-(--warn)')
    expect(healthFillClass('health-unknown')).toBe('')
    const mixes = Object.values(Array.from({ length: 11 }, (_, i) => healthFillClass(`health-score${i}`)))
    for (const fill of mixes) {
      // no band mixes a mint with the warning colour or rose
      expect(/probe-(ok|slow)\)_\d+%,var\(--(warn|probe-fail)/.test(fill) || /--(warn|probe-fail)\)_\d+%,var\(--probe-(ok|slow)/.test(fill)).toBe(false)
    }
  })

  it('bands a metric by the backend state, never by a score cut of its own', () => {
    const health: MonitorHealth = {
      overall: 'warning',
      error_rate: 'warning',
      ttft: 'healthy',
      cache: 'critical',
      score: 78,
      error_rate_score: 75,
      ttft_score: 40,
      cache_score: 100,
      minimum_sample: 50,
    }
    expect(healthMetricBand(health, 'overall')).toBe('warn')
    expect(healthMetricBand(health, 'error_rate')).toBe('warn')
    expect(healthMetricBand(health, 'ttft', { p50_ms: 4000 })).toBe('ok')
    expect(healthMetricBand(health, 'cache')).toBe('none') // zero / zero floors: the cache is not rated
    const floors = { warning_error_rate: 0.05, critical_error_rate: 0.2, target_ttft_ms: 3000, warning_ttft_ms: 3000, critical_ttft_ms: 10000, warning_cache_rate: 0.2, critical_cache_rate: 0.05, error_weight: 0.6, ttft_weight: 0.2, cache_weight: 0.2 }
    expect(cacheRated(health)).toBe(false)
    expect(cacheRated({ ...health, thresholds: floors })).toBe(true)
    expect(healthMetricBand({ ...health, thresholds: floors }, 'cache')).toBe('err')
    expect(healthMetricBand({ ...health, error_rate: 'unknown' }, 'error_rate')).toBe('none')
    expect(healthMetricBand(null, 'overall')).toBe('none')
  })
})
