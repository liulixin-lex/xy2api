/**
 * The Token trend's parts (the old TokenUsageTrend's four series and its cache-hit line), for the dashboard and the
 * usage page. Under the Token metric the read-out row lists the parts; pressing one draws it on the main chart: a
 * component as the area with the other three as grey lines on the same axis, the hit rate as its own area on a
 * percentage axis in the cache colour. Pressing it again returns to the total.
 */
import type { TrendDataPoint } from '@/types'
import { cacheReadRatio } from '@/utils/usageMetrics'
import type { Overlay } from '@/components/viz'
import { axisFormat, compact } from './insightFormat'

export type TokenPart = 'input' | 'output' | 'cache_read' | 'cache_write' | 'hit_rate'
type Component = Exclude<TokenPart, 'hit_rate'>

export const TOKEN_PARTS: readonly TokenPart[] = ['input', 'output', 'cache_read', 'cache_write', 'hit_rate']
const COMPONENTS: readonly Component[] = ['input', 'output', 'cache_read', 'cache_write']
const FIELD: Record<Component, 'input_tokens' | 'output_tokens' | 'cache_read_tokens' | 'cache_creation_tokens'> = {
  input: 'input_tokens',
  output: 'output_tokens',
  cache_read: 'cache_read_tokens',
  cache_write: 'cache_creation_tokens'
}
/** i18n keys under admin.insight.read */
export const TOKEN_PART_LABEL: Record<TokenPart, string> = {
  input: 'input',
  output: 'output',
  cache_read: 'cacheRead',
  cache_write: 'cacheWrite',
  hit_rate: 'hitRate'
}

/**
 * Round 18: the order a narrow reading row lets the parts go (readFit.ts `data-rp`, lowest first): the hit rate, cache
 * write, cache read; then (at 40) yesterday's figure; output, input last.
 */
export const TOKEN_PART_PRIORITY: Record<TokenPart, number> = { hit_rate: 10, cache_write: 20, cache_read: 30, output: 50, input: 60 }

type Row = Pick<TrendDataPoint, 'input_tokens' | 'output_tokens' | 'cache_read_tokens' | 'cache_creation_tokens'>

/** A bucket's value of the part: tokens, or the hit rate in percent (null without a denominator). */
export function partValue(row: Row | null | undefined, part: TokenPart): number | null {
  if (!row) return null
  if (part === 'hit_rate') return cacheReadRatio(row)
  const v = row[FIELD[part]]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

export function partText(row: Row | null | undefined, part: TokenPart): string {
  const v = partValue(row, part)
  if (part !== 'hit_rate') return compact(v, 'tokens')
  return v == null ? '—' : `${v.toFixed(1)}%`
}

const pct = (v: number) => `${Math.round(v)}%`

/** What the main chart draws for a part: its values, the other components as grey lines, colour and formats. */
export function partChart(rows: ReadonlyArray<Row | null>, part: TokenPart) {
  const values = rows.map((r) => partValue(r, part))
  if (part === 'hit_rate') {
    return { values, overlays: [] as Overlay[], color: 'var(--m-cache)', fmtY: pct, fmtChip: (v: number) => `${v.toFixed(1)}%` }
  }
  const overlays: Overlay[] = COMPONENTS.filter((c) => c !== part).map((c) => ({ values: rows.map((r) => partValue(r, c)) }))
  return { values, overlays, color: 'var(--m-token)', fmtY: axisFormat('tokens'), fmtChip: (v: number) => compact(v, 'tokens') }
}
