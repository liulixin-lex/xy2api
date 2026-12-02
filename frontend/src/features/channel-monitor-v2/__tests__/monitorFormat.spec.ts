import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
  healthToken,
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
  // Round 16 (the owner of dark: "too bright, it dazzles"; "port upstream sub2api mainline's colours directly or slightly
  // changed"): each band is a token, --health-0 … --health-10 (styles/category.css). Light keeps round 14's three runs
  // (the tokens hold the very expressions the classes held); dark follows upstream RelayPulseMatrix's solid ramp, where the
  // pale steps mixed toward the light ink had been the brightest, most glaring blocks on the page. Then (the owner, on the
  // matrix: "the colours can take gradients and smooth transitions, more comfortable to look at"): upstream's hues in its
  // order, its lightness smoothed into one arc (upstream's green-600 / 500 / 400 jump L .63 / .72 / .80; yellow-400 L .86).
  it('fills the 11 score bands from the --health tokens: light in three pure runs, dark upstream\'s hues on one smooth arc, the greens deeper as health rises', () => {
    const fills = Array.from({ length: 11 }, (_, i) => healthFillClass(`health-score${i}`))
    fills.forEach((fill, score) => expect(fill, `score ${score}`).toBe(`bg-(--health-${score})`))
    expect(healthFillClass('health-healthy')).toBe('bg-(--health-healthy)')
    expect(healthFillClass('health-warning')).toBe('bg-(--health-warning)')
    expect(healthFillClass('health-critical')).toBe('bg-(--health-critical)')
    expect(healthFillClass('health-unknown')).toBe('')

    const css = readFileSync(resolve(__dirname, '../../../styles/category.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const block = (head: string) => { const at = css.indexOf(head); expect(at, head).toBeGreaterThanOrEqual(0); return css.slice(at, css.indexOf('\n}', at)) }
    const tokens = (b: string) => Object.fromEntries([...b.matchAll(/(--health-[a-z0-9]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
    const light = tokens(block(':root {'))
    const dark = tokens(block(':root.dark {'))

    // light (round 14, unchanged): three pure runs built from the probe colours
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
    const steps = Array.from({ length: 11 }, (_, i) => light[`--health-${i}`])
    steps.forEach((value, score) => {
      expect(value, `light --health-${score}`).toBeTruthy()
      const used = [...value.matchAll(/var\(--([a-z0-9-]+)\)/g)].map((m) => m[1])
      expect(used.length, `score ${score}: ${value}`).toBeGreaterThan(0)
      const families = new Set(used.map((t) => FAMILY[t]))
      expect(families.has(undefined as never), `score ${score} uses a token outside the three runs: ${value}`).toBe(false)
      families.delete('ground')
      expect([...families], `score ${score}: ${value}`).toEqual([runOf(score)])
      // a mix is two colours at most, so a band is a tint of one hue, never a blend through another
      if (value.includes('color-mix')) expect(used, `score ${score}`).toHaveLength(2)
    })
    // every score is a step of its own; 10 is the healthy anchor, 5 the slow one, 1 the failing one, 0 the failing red deepened
    expect(new Set(steps).size).toBe(11)
    expect(light['--health-10']).toBe('var(--probe-ok)')
    expect(light['--health-5']).toBe('var(--probe-slow)')
    expect(light['--health-1']).toBe('var(--probe-fail)')
    expect(light['--health-0']).toContain('var(--probe-fail)')
    expect(light['--health-healthy']).toBe('var(--probe-ok)')
    expect(light['--health-warning']).toBe('var(--probe-slow)')
    expect(light['--health-critical']).toBe('var(--probe-fail)')
    expect(light['--health-unknown']).toBe('var(--probe-empty)')

    // dark (round 16): upstream's hues in upstream's order — green, lime, yellow, amber, orange, then a pure red where
    // upstream's 2 is a rose-400; the coarse states are three of the steps; a bucket it cannot score is upstream's gray-400
    for (let n = 0; n <= 10; n++) expect(dark[`--health-${n}`], `dark --health-${n}`).toMatch(/^#[0-9a-f]{6}$/)
    expect(dark['--health-healthy']).toBe(dark['--health-9'])
    expect(dark['--health-warning']).toBe(dark['--health-4'])
    expect(dark['--health-critical']).toBe(dark['--health-1'])
    expect(dark['--health-unknown']).toBe('#9ca3af')
    expect(dark['--health-legend']).toMatch(/^linear-gradient\(90deg, var\(--health-0\) 0%,[^;]*var\(--health-10\) 100%\)$/)
    const lch = (hex: string) => {
      const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
      const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255))
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
      const [L, A, B] = [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
      return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360]
    }
    // the greens get deeper as health rises: 10 darker than 9, darker than 8 (a solid healthy block, not a glaring pale one)
    expect(lch(dark['--health-10'])[0]).toBeLessThan(lch(dark['--health-9'])[0])
    expect(lch(dark['--health-9'])[0]).toBeLessThan(lch(dark['--health-8'])[0])
    for (const n of [10, 9, 8]) expect(lch(dark[`--health-${n}`])[2], `dark --health-${n} green`).toBeGreaterThanOrEqual(140)
    // below 3 a pure red (H 18–32), never upstream's pink-leaning rose
    for (const n of [2, 1, 0]) {
      const H = lch(dark[`--health-${n}`])[2]
      expect(H, `dark --health-${n} red`).toBeGreaterThanOrEqual(18)
      expect(H, `dark --health-${n} red`).toBeLessThanOrEqual(32)
    }
    // the hue walks one way, green to red, never back: lime at 7 (H 115–140), yellow at 6 (H 88–100), amber, orange
    const H = (n: number) => lch(dark[`--health-${n}`])[2]
    for (let n = 10; n > 0; n--) expect(H(n), `dark hue ${n} → ${n - 1}`).toBeGreaterThanOrEqual(H(n - 1) - 0.5)
    expect(H(7)).toBeGreaterThanOrEqual(115)
    expect(H(7)).toBeLessThanOrEqual(140)
    expect(H(6)).toBeGreaterThanOrEqual(88)
    expect(H(6)).toBeLessThanOrEqual(100)
    // one smooth arc of lightness: up from the deepest green to the yellow, then down to the deepest red, each step at
    // most .065 from the next (upstream's steps jump up to .09 and back), chroma .16–.20 throughout (pure, not neon)
    const Lof = (n: number) => lch(dark[`--health-${n}`])[0]
    for (let n = 10; n > 6; n--) expect(Lof(n), `dark lightness rises ${n} → ${n - 1}`).toBeLessThan(Lof(n - 1))
    for (let n = 6; n > 0; n--) expect(Lof(n), `dark lightness falls ${n} → ${n - 1}`).toBeGreaterThan(Lof(n - 1))
    for (let n = 10; n > 0; n--) expect(Math.abs(Lof(n) - Lof(n - 1)), `dark step ${n} → ${n - 1}`).toBeLessThanOrEqual(0.065)
    for (let n = 0; n <= 10; n++) {
      const C = lch(dark[`--health-${n}`])[1]
      expect(C, `dark --health-${n} chroma`).toBeGreaterThanOrEqual(0.16)
      expect(C, `dark --health-${n} chroma`).toBeLessThanOrEqual(0.2)
    }
    // every score a step of its own in dark too
    expect(new Set(Array.from({ length: 11 }, (_, i) => dark[`--health-${i}`])).size).toBe(11)
  })

  // Round 16: a matrix cell shades toward its neighbours, so it needs its colour as a token, not only as a class
  it('names the --health token each health class paints with; anything without a fill reads as unknown', () => {
    for (let i = 0; i <= 10; i++) expect(healthToken(`health-score${i}`)).toBe(`--health-${i}`)
    expect(healthToken('health-healthy')).toBe('--health-healthy')
    expect(healthToken('health-warning')).toBe('--health-warning')
    expect(healthToken('health-critical')).toBe('--health-critical')
    expect(healthToken('health-unknown')).toBe('--health-unknown')
    expect(healthToken('health-score11')).toBe('--health-11')
    expect(healthToken('')).toBe('--health-unknown')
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
