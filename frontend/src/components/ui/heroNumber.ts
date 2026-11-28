/**
 * Hero numbers (the prototype's kit/number.js heroParts): a KPI's main figure written out, number and unit apart so the
 * unit can be set half size in the accent italic and "$" as a superscript (theme/fx-typeset.css).
 *
 * - requests and counts: thousands separators up to a billion (128,406), then four significant digits (1.234B);
 * - tokens: thousands separators below a million (84,312), then four significant digits (412.6M, 12.35M, 1.234B);
 * - money: to the cent below a million dollars ($3,912.40), then four significant digits ($1.235M).
 * No value reads "—", never 0.
 */
export type HeroKind = 'requests' | 'int' | 'tokens' | 'money'

export interface HeroParts {
  /** Before the number: "$", with a minus sign when negative */
  pre: string
  num: string
  /** After the number: K, M, B, T */
  post: string
  empty?: boolean
}

export const NO_VALUE = '—'
const TIERS = ['', 'K', 'M', 'B', 'T']

const known = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** n ≥ 0 as four significant digits with a unit, from tier minTier (1 = K, 2 = M, 3 = B) up. */
function sig4(n: number, minTier: number): { num: string; unit: string } {
  let tier = minTier
  while (tier < TIERS.length - 1 && n >= 1000 ** (tier + 1)) tier++
  const x = n / 1000 ** tier
  const dec = x >= 100 ? 1 : x >= 10 ? 2 : 3
  let s = x.toFixed(dec)
  if (parseFloat(s) >= 1000 && tier < TIERS.length - 1) {
    tier++
    s = (n / 1000 ** tier).toFixed(3)
  }
  return { num: s, unit: TIERS[tier] }
}

const grouped = (n: number, digits = 0) =>
  n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })

export function heroParts(v: number | null | undefined, kind: HeroKind): HeroParts {
  if (!known(v)) return { pre: '', num: NO_VALUE, post: '', empty: true }
  const neg = v < 0
  const a = Math.abs(v)
  const sign = (nonZero: boolean) => (neg && nonZero ? '−' : '')
  if (kind === 'money') {
    if (a < 1e6) {
      const cents = Math.round(a * 100)
      return { pre: `${sign(cents > 0)}$`, num: grouped(cents / 100, 2), post: '' }
    }
    const m = sig4(a, 2)
    return { pre: `${sign(true)}$`, num: m.num, post: m.unit }
  }
  if (kind === 'tokens') {
    if (a < 1e6) {
      const t = Math.round(a)
      return { pre: '', num: sign(t > 0) + grouped(t), post: '' }
    }
    const k = sig4(a, 2)
    return { pre: '', num: sign(true) + k.num, post: k.unit }
  }
  if (a < 1e9) {
    const r = Math.round(a)
    return { pre: '', num: sign(r > 0) + grouped(r), post: '' }
  }
  const b = sig4(a, 3)
  return { pre: '', num: sign(true) + b.num, post: b.unit }
}

export function heroText(v: number | null | undefined, kind: HeroKind): string {
  const p = heroParts(v, kind)
  return p.empty ? NO_VALUE : p.pre + p.num + p.post
}
