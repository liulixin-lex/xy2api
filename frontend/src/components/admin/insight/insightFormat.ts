/**
 * The three trend metrics the dashboard and the usage page share (requests, Token, cost), their colours and how
 * their figures are written. Colours come only from tokens: `--m-*` for lines and areas, `--m-*-ink` for text.
 */
import { formatCompactMoney, formatCompactRequests, formatCompactTokens } from '@/utils/compactNumber'
import type { KpiMetric } from '@/components/ui/types'
import type { HeroParts } from '@/components/ui/heroNumber'

export type InsightMetric = 'requests' | 'tokens' | 'cost'
export type FigureKind = 'requests' | 'tokens' | 'money'

export const METRIC_ORDER: InsightMetric[] = ['requests', 'tokens', 'cost']

export interface MetricDef {
  id: InsightMetric
  /** The shell's / KPI band's metric token */
  token: KpiMetric
  kind: FigureKind
  /** Trend / model / group field */
  field: 'requests' | 'total_tokens' | 'actual_cost'
  /** user-breakdown sort_by */
  sortBy: 'requests' | 'total_tokens' | 'actual_cost'
  color: string
  ink: string
}

export const METRICS: Record<InsightMetric, MetricDef> = {
  requests: { id: 'requests', token: 'request', kind: 'requests', field: 'requests', sortBy: 'requests', color: 'var(--m-request)', ink: 'var(--m-request-ink)' },
  tokens: { id: 'tokens', token: 'token', kind: 'tokens', field: 'total_tokens', sortBy: 'total_tokens', color: 'var(--m-token)', ink: 'var(--m-token-ink)' },
  cost: { id: 'cost', token: 'cost', kind: 'money', field: 'actual_cost', sortBy: 'actual_cost', color: 'var(--m-cost)', ink: 'var(--m-cost-ink)' }
}

export const NO_VALUE = '—'

export const known = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Short form for cells and lists: 3 significant digits. */
export function compact(v: number | null | undefined, kind: FigureKind): string {
  if (kind === 'money') return formatCompactMoney(v)
  if (kind === 'tokens') return formatCompactTokens(v)
  return formatCompactRequests(v)
}

/**
 * Round 17: a short-form figure as a hero number's parts ("5.83M" → "5.83" + "M"), for the RPM / TPM readings: three
 * significant digits, where the range totals' heroes keep four (heroNumber.ts).
 */
export function compactHero(v: number | null | undefined, kind: Exclude<FigureKind, 'money'>): HeroParts {
  if (!known(v)) return { pre: '', num: NO_VALUE, post: '', empty: true }
  const [, num, unit] = /^(.*?)([KMBT]?)$/.exec(compact(v, kind)) ?? ['', compact(v, kind), '']
  return { pre: '', num, post: unit }
}

/** Full form for read-outs: thousands separators; money to the cent ($1,234.56). */
export function full(v: number | null | undefined, kind: FigureKind): string {
  if (!known(v)) return NO_VALUE
  if (kind === 'money') {
    const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    return `${v < 0 ? '-' : ''}$${s}`
  }
  return Math.round(v).toLocaleString('en-US')
}

/** Axis numbers: shorter than the cards ($12, $1.2, $1.20K). */
export function axisFormat(kind: FigureKind) {
  return (v: number) => {
    if (kind === 'money') return v >= 1000 ? `$${formatCompactTokens(v)}` : `$${v >= 10 ? Math.round(v) : v.toFixed(1)}`
    return formatCompactTokens(v)
  }
}

/** 850ms, 3.82s, 12.4s, 1m 27s. */
export function duration(ms: number | null | undefined): string {
  if (!known(ms)) return NO_VALUE
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 10_000) return `${(ms / 1000).toFixed(2)}s`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const m = Math.floor(ms / 60_000)
  return `${m}m ${Math.round((ms - m * 60_000) / 1000)}s`
}

/** A duration split into number and unit, for a figure set like a hero number (unit half size). */
export function durationParts(ms: number | null | undefined): { num: string; unit: string } {
  const s = duration(ms)
  const m = /^([\d.,]+)(ms|s)$/.exec(s)
  return m ? { num: m[1], unit: m[2] } : { num: s, unit: '' }
}

/** Share text: "—" when either side is unknown, `empty` when the whole is 0. */
export function share(v: number | null | undefined, whole: number | null | undefined, empty = NO_VALUE): string {
  if (!known(v) || !known(whole)) return NO_VALUE
  if (!(whole > 0)) return empty
  return `${((v / whole) * 100).toFixed(1)}%`
}

export function sumOf<T>(list: readonly (T | null | undefined)[] | null | undefined, pick: (x: T) => number | null | undefined): number | null {
  let s = 0
  let any = false
  for (const x of list ?? []) {
    if (x == null) continue
    const v = pick(x)
    if (known(v)) {
      s += v
      any = true
    }
  }
  return any ? s : null
}

/**
 * Round 18 (G1: one place, one field): a distribution row's figures, each with its label, for the row's tip (FlowList
 * `details`) — requests, Token, charged, standard, and the account cost where the row has one. They were a second line
 * under the name mixing two of them.
 */
export function flowDetails(
  x: { requests: number; total_tokens: number; actual_cost: number; cost: number; account_cost?: number | null },
  t: (key: string) => string
): [string, string][] {
  const out: [string, string][] = [
    [t('admin.insight.dash.drawer.requests'), full(x.requests, 'requests')],
    [t('admin.insight.dash.drawer.tokens'), compact(x.total_tokens, 'tokens')],
    [t('admin.insight.dash.drawer.actual'), full(x.actual_cost, 'money')],
    [t('admin.insight.dash.drawer.standard'), full(x.cost, 'money')]
  ]
  if (known(x.account_cost)) out.push([t('admin.insight.dash.drawer.accountCost'), full(x.account_cost, 'money')])
  return out
}
/**
 * A name (an email, a model, a group) cut where a narrow column may wrap it (G4), to be joined with <wbr>: before "@",
 * after "-", "_", "/", ":" and after a "." followed by a letter — never inside "5.1".
 */
export const nameBreaks = (name: string) => name.split(/(?=@)|(?<=[-_/:])(?=[^-_/:])|(?<=\.)(?=[^\d.])/)

/**
 * The columns of a drawer's ranked list (dashboard.css .d-rank--cols, round 18): the rank (optional), the name taking
 * what is left, `n` figure columns as wide as their widest figure, the share (optional).
 */
export const colsOf = (rank: boolean, n: number, shareCol: boolean) =>
  `${rank ? '[rk] auto ' : ''}[nm] minmax(0, 1fr)${' auto'.repeat(n)}${shareCol ? ' [s] auto' : ''}`

/** The names an "other N" row holds, for its tip: the first six, then "and more". */
export const restNames = (names: readonly string[], t: (key: string, p: Record<string, unknown>) => string) =>
  t('admin.insight.dash.models.etc', { names: names.slice(0, 6).join('、') })

/**
 * Rank colours fixed for the session (prototype R1-5): the first five names seen, in the order first seen, get
 * --rank-1…5; later ones the "other" grey. A name keeps its slot when the order changes.
 */
const SLOTS = new Map<string, Map<string, number>>()
export function rankSlot(space: string, name: string, top = 5): number {
  let m = SLOTS.get(space)
  if (!m) SLOTS.set(space, (m = new Map()))
  const hit = m.get(name)
  if (hit != null) return hit
  const used = Array.from(m.values()).filter((v) => v > 0).length
  const slot = used < top ? used + 1 : 0
  m.set(name, slot)
  return slot
}
export const rankColor = (slot: number) => (slot > 0 ? `var(--rank-${slot})` : 'var(--rank-other)')
