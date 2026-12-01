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

  // Round 14 (the owner: "the channel monitor's yellow and red disappeared, everything is green — bring back light
  // yellow and light red"; "keep each module's colour pure"): the 11 score bands are three pure runs — 10–8 green, 7–5
  // yellow, 4–0 red. Each step is one hue: a token of that hue alone, or mixed only with the card (--surface-base) or
  // another token of the same hue; no band blends two hues (round 11's mint-into-warning mixes read as a dull beige).
  it('fills the 11 score bands in three pure runs: green while healthy, yellow for a warning, red below', () => {
    const FAMILY: Record<string, 'green' | 'yellow' | 'red' | 'ground'> = {
      ok: 'green',
      'probe-ok': 'green',
      slow: 'yellow',
      'probe-slow': 'yellow',
      warn: 'yellow',
      'probe-fail': 'red',
      err: 'red',
      'probe-pale': 'ground',
      // the deepest step (0) is the failing red mixed with red-600: a stronger red, not another hue
      'color-red-600': 'red',
    }
    const runOf = (score: number) => (score >= 8 ? 'green' : score >= 5 ? 'yellow' : 'red')
    const fills = Array.from({ length: 11 }, (_, i) => healthFillClass(`health-score${i}`))
    fills.forEach((fill, score) => {
      const tokens = [...fill.matchAll(/(?:var\(|bg-\()--([a-z0-9-]+)\)/g)].map((m) => m[1])
      expect(tokens.length, `score ${score}: ${fill}`).toBeGreaterThan(0)
      const families = new Set(tokens.map((t) => FAMILY[t]))
      expect(families.has(undefined as never), `score ${score} uses a token outside the three runs: ${fill}`).toBe(false)
      families.delete('ground')
      expect([...families], `score ${score}: ${fill}`).toEqual([runOf(score)])
      // a mix is two colours at most, so a band is a tint of one hue, never a blend through another
      if (fill.includes('color-mix')) expect(tokens, `score ${score}`).toHaveLength(2)
    })
    // every score is a step of its own
    expect(new Set(fills).size).toBe(11)
    // round 14 review: every step is built from the probe colours alone (the dark theme's --ok and --probe-ok are one
    // colour, so 10 and 9 were one step there): 10 is the healthy anchor, 1 the failing one, 0 the failing red deepened
    expect(fills[10]).toBe('bg-(--probe-ok)')
    expect(fills[5]).toBe('bg-(--probe-slow)')
    expect(fills[1]).toBe('bg-(--probe-fail)')
    expect(fills[0]).toContain('var(--probe-fail)')
    expect(healthFillClass('health-healthy')).toBe('bg-(--probe-ok)')
    expect(healthFillClass('health-warning')).toBe('bg-(--probe-slow)')
    expect(healthFillClass('health-critical')).toBe('bg-(--probe-fail)')
    expect(healthFillClass('health-unknown')).toBe('')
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
