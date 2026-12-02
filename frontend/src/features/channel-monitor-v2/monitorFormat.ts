/**
 * Shared display formatters for channel-monitor-v2.
 * Kept pure so unit tests can lock metric presentation accuracy.
 *
 * Privacy: prefer rates (error_rate, RPM, TPM, success %) over absolute
 * request/error/token counts in user-facing surfaces.
 */

import type { HealthScoreBand, HealthState, MonitorHealth } from '@/api/channelMonitorV2'
import { formatCompactNumber } from '@/utils/format'
import type { MonitorBand } from '@/components/admin/monitor/monitorStatus'

export function monitorIntlLocale(): string {
  if (typeof document !== 'undefined') {
    const htmlLang = document.documentElement.getAttribute('lang')?.trim()
    if (htmlLang) return htmlLang
  }
  if (typeof navigator !== 'undefined' && navigator.language) return navigator.language
  return 'zh-CN'
}

export function formatMonitorNumber(value: number, compactAt = 10000, locale = monitorIntlLocale()): string {
  return Intl.NumberFormat(locale, {
    notation: value >= compactAt ? 'compact' : 'standard',
    maximumFractionDigits: 1,
  }).format(value || 0)
}

export function formatMonitorRate(value: number, locale = monitorIntlLocale()): string {
  return Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value || 0)
}

/**
 * RPM/TPM throughput display: always K/M compact (1.0K, 1.5M) for ops-readable density.
 * Prefer this over formatMonitorRate for rate KPIs and table cells.
 */
export function formatMonitorThroughput(value: number | null | undefined): string {
  if (value == null || Number.isNaN(Number(value))) return '0'
  const n = Number(value)
  if (Math.abs(n) < 1000) {
    return Intl.NumberFormat(monitorIntlLocale(), { maximumFractionDigits: 1 }).format(n)
  }
  return formatCompactNumber(n)
}

/**
 * Backend stores tokens-per-minute as `tpm`. Convert to tokens-per-second for display.
 */
export function tokensPerSecondFromTpm(tpm: number | null | undefined): number {
  if (tpm == null || Number.isNaN(Number(tpm))) return 0
  return Number(tpm) / 60
}

/** Tokens/sec from backend TPM (per-minute), compact ops formatting. */
export function formatMonitorTokensPerSecond(tpm: number | null | undefined): string {
  return formatMonitorThroughput(tokensPerSecondFromTpm(tpm))
}


export function formatMonitorPercent(value: number, locale = monitorIntlLocale()): string {
  return `${new Intl.NumberFormat(locale, {
    minimumFractionDigits: value < 0.01 ? 2 : 1,
    maximumFractionDigits: value < 0.01 ? 2 : 1,
  }).format((value || 0) * 100)}%`
}

export function formatMonitorMs(value: number | null | undefined): string {
  if (value == null) return '-'
  return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${Math.round(value)}ms`
}

export function formatMonitorSuccessRate(successRequests: number, requestCount: number): string {
  if (!requestCount) return '-'
  return formatMonitorPercent(successRequests / requestCount)
}

export function formatMonitorSuccessRateFromError(errorRate: number): string {
  return formatMonitorPercent(1 - (errorRate || 0))
}

/**
 * Map continuous 0–100 score to 11 fine bands for multi-stop green→yellow→red.
 * score10 = best (green), score0 = worst (red).
 */
export function scoreToBand(score: number | null | undefined): HealthScoreBand {
  if (score == null || Number.isNaN(score)) return 'unknown'
  const clamped = Math.max(0, Math.min(100, score))
  // 0–100 → score0..score10 (11 stops for green→yellow→red gradient)
  const band = Math.round(clamped / 10)
  return `score${Math.max(0, Math.min(10, band))}` as HealthScoreBand
}

export type HealthDisplayMode = 'overall' | 'success' | 'ttft' | 'cache'

/** Resolve the score used for a health mode. */
export function healthModeScore(
  health: MonitorHealth,
  mode: HealthDisplayMode,
): number | null {
  if (mode === 'success') {
    return health.error_rate_score ?? null
  }
  if (mode === 'ttft') {
    return health.ttft_score ?? null
  }
  if (mode === 'cache') {
    return health.cache_score ?? null
  }
  return health.score ?? null
}

export function healthScoreClass(
  health: MonitorHealth,
  mode: HealthDisplayMode,
  requestCount: number,
): string {
  const score = healthModeScore(health, mode)
  // Sync-only traffic has no first-token samples. Never paint TTFT as red/empty-fail.
  if (mode === 'ttft' && score == null) return 'health-unknown'
  if (score == null) {
    if (requestCount <= 0) return 'health-unknown'
    // Fall back to coarse state when score is absent (older payloads).
    const coarse =
      mode === 'success'
        ? health.error_rate
        : mode === 'cache'
          ? health.cache
          : health.overall
    return healthStateClass(coarse)
  }
  return `health-${scoreToBand(score)}`
}

/**
 * The fill for a health class (a pulse cell) over the 11 score bands. Round 14 (the owner: "the channel monitor's yellow
 * and red are gone, all of it is green — bring back light yellow and light red"; "no mixed hues"): upstream sub2api runs
 * green → lime → yellow → amber → orange → red; here the same order in three pure hues, each band a step of one hue
 * (never two hues blended, which reads as olive or orange). Each run is built from its probe colour alone, so every
 * step differs in both themes (the dark theme's --ok and --probe-ok are one colour): the full colour at the far end of
 * its run, paler steps toward the middle — mixed toward --probe-pale (the paper in light; the light ink in dark, where
 * mixing toward the dark paper turned a yellow olive). Healthy 10–8 green (10 full), warning 7–5 yellow (5 full),
 * critical 4–0 red (1 full, 0 the deepest: the red mixed with red-600, a stronger red of the same hue). No data keeps the pale --probe-empty; the coarse states of
 * older payloads take the three anchors.
 * Round 16 (the owner, dark: "too bright"; "port upstream sub2api mainline's colours directly or slightly changed"): the
 * steps are tokens, --health-0 … --health-10 (styles/category.css). Light keeps the round 14 runs above; dark takes
 * upstream's solid ramp in its own order (green, lime, yellow, amber, orange, then a pure red where upstream has a
 * rose), its lightness smoothed into one arc (the owner: "gradients and smooth transitions"), where the paler steps
 * mixed toward the light ink had made the brightest, most glaring blocks on the page. healthToken() names a class's
 * token, so a matrix cell can shade toward its neighbours (RelayPulseMatrix).
 */
const HEALTH_FILL: Record<string, string> = {
  'health-score10': 'bg-(--health-10)',
  'health-score9': 'bg-(--health-9)',
  'health-score8': 'bg-(--health-8)',
  'health-score7': 'bg-(--health-7)',
  'health-score6': 'bg-(--health-6)',
  'health-score5': 'bg-(--health-5)',
  'health-score4': 'bg-(--health-4)',
  'health-score3': 'bg-(--health-3)',
  'health-score2': 'bg-(--health-2)',
  'health-score1': 'bg-(--health-1)',
  'health-score0': 'bg-(--health-0)',
  'health-healthy': 'bg-(--health-healthy)',
  'health-warning': 'bg-(--health-warning)',
  'health-critical': 'bg-(--health-critical)',
}

/** A V2 health dot (a model row) in the matrix's three anchors: healthy light green, warning yellow, critical light red. */
export const HEALTH_DOT: Record<MonitorBand, string> = {
  ok: 'bg-(--probe-ok)',
  warn: 'bg-(--warn)',
  err: 'bg-(--probe-fail)',
  none: 'bg-(--probe-empty)',
}

export function healthFillClass(healthClass: string): string {
  return HEALTH_FILL[healthClass] ?? ''
}

/**
 * The --health-* token a health class paints with (round 16: the matrix's cells shade toward their neighbours, so a
 * cell needs its own colour and its neighbours' as values, not only as a class). A class with no fill reads as unknown.
 */
export function healthToken(healthClass: string): string {
  const score = /^health-score(\d+)$/.exec(healthClass)
  if (score) return `--health-${score[1]}`
  if (healthClass === 'health-healthy' || healthClass === 'health-warning' || healthClass === 'health-critical') {
    return `--${healthClass}`
  }
  return '--health-unknown'
}

/** Missing first-token samples are "not applicable", not a failed latency budget. */
export function isTtftUnavailable(ttft?: { p50_ms?: number | null; sample_count?: number } | null): boolean {
  if (ttft == null) return true
  return ttft.p50_ms == null
}

/** A health the page colours: the blended overall, the error (success) rate, the first token, the cache. */
export type HealthMetric = 'overall' | 'error_rate' | 'ttft' | 'cache'

const STATE_BAND: Record<HealthState, MonitorBand> = { healthy: 'ok', warning: 'warn', critical: 'err', unknown: 'none' }

/**
 * Whether the backend rates the cache at all: with zero / zero floors (the default) cache misses never affect health
 * and its "healthy" means "not judged", so the cache rate is an unrated figure until an operator sets the floors.
 */
export function cacheRated(health: MonitorHealth | null | undefined): boolean {
  const t = health?.thresholds
  return (t?.warning_cache_rate ?? 0) > 0 || (t?.critical_cache_rate ?? 0) > 0
}

/**
 * A metric's band as the backend judged it (channel_monitor_v2.go): the error rate and the first token against the
 * operator's warning / critical thresholds, the blended score at 80 / 50, the cache against its floors. The KPI band
 * and the model rows both read this, so one metric is one colour on the page and a configured threshold moves both;
 * the matrix keeps its continuous score ramp. Under the minimum sample the backend says unknown, a first token
 * without samples is never judged, and an unrated cache (cacheRated) is not either: all stay quiet.
 */
export function healthMetricBand(
  health: MonitorHealth | null | undefined,
  metric: HealthMetric,
  ttft?: { p50_ms?: number | null } | null,
): MonitorBand {
  if (metric === 'ttft' && isTtftUnavailable(ttft)) return 'none'
  if (metric === 'cache' && !cacheRated(health)) return 'none'
  const state = health?.[metric]
  return state ? STATE_BAND[state] : 'none'
}

export function healthStateClass(state: string | undefined): string {
  return `health-${state || 'unknown'}`
}

/** Privacy-safe latency summary: avg + p50 + p90 (no absolute sample counts). */
export function formatLatencyPrivacy(
  p50: number | null | undefined,
  p90: number | null | undefined,
  avg?: number | null | undefined,
  p95?: number | null | undefined,
): string {
  const parts: string[] = []
  if (avg != null) parts.push(`AVG ${formatMonitorMs(avg)}`)
  if (p50 != null) parts.push(`P50 ${formatMonitorMs(p50)}`)
  if (p90 != null) parts.push(`P90 ${formatMonitorMs(p90)}`)
  // p95 only as fallback when p90 missing (older payloads)
  if (p90 == null && p95 != null) parts.push(`P95 ${formatMonitorMs(p95)}`)
  return parts.length ? parts.join(' · ') : '-'
}

/**
 * KPI secondary line for latency: AVG + P90 only (P50 is the primary value).
 * Falls back to P95 when P90 is absent. Delimiter is " · " so MetricCell can
 * split into non-truncated chips.
 */
export function formatLatencyKpiSecondary(
  avg?: number | null | undefined,
  p90?: number | null | undefined,
  p95?: number | null | undefined,
): string {
  const parts: string[] = []
  if (avg != null && Number.isFinite(avg)) parts.push(`AVG ${formatMonitorMs(avg)}`)
  if (p90 != null && Number.isFinite(p90)) parts.push(`P90 ${formatMonitorMs(p90)}`)
  else if (p95 != null && Number.isFinite(p95)) parts.push(`P95 ${formatMonitorMs(p95)}`)
  return parts.length ? parts.join(' · ') : '-'
}

/** Fallback when i18n key is missing; prefer `channelMonitorV2.errorCategories.*`. */
export function monitorErrorCategoryLabel(category: string): string {
  return category
}
