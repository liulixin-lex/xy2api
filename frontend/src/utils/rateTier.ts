/**
 * A rate multiplier's tier for its colour (round 9): under 1× is cheaper (teal, --rate-low), over 1× dearer (coral,
 * --rate-high; round 11 C3: no amber), exactly 1× or no rate takes no colour. The classes rate-low / rate-high are in styles/status.css.
 */
export type RateTier = 'low' | 'high' | ''

export function rateTier(rate: number | null | undefined): RateTier {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate === 1) return ''
  return rate < 1 ? 'low' : 'high'
}

/** The class for a rate's tier ('' at 1×). */
export function rateTierClass(rate: number | null | undefined): string {
  const tier = rateTier(rate)
  return tier ? `rate-${tier}` : ''
}

/**
 * A rate multiplier's band (round 11, C1; boundaries from the S survey, 设计规划/开发/S/设计规范调研.md §1-11), cheapest
 * to dearest; round 11 C3 recoloured it "cheap leans green, 1× in the middle, dear leans coral" with no amber or yellow,
 * so 0.001×, 0.1×, 1× and 1.25× tell apart at a glance:
 *   1  [0, 0.05)      超值  green       (0×, 0.001×, 0.01×, 0.04×)
 *   2  [0.05, 1)      优惠  teal        (0.05×, 0.1×, 0.45×, 0.92×)
 *   3  exactly 1×     标准  steel blue  (the middle: coloured, but quiet)
 *   4  (1, 1.25)      溢价  coral       (1.0001×, 1.08×, 1.2×)
 *   5  [1.25, ∞)      高价  rose        (1.25×, 2×, 3×)
 * A missing, non-finite or negative rate has no band (0) and stays neutral. Colours: --tier-1 … --tier-5 with -ink and
 * -soft (styles/category.css); the classes rate-t1 … rate-t5 colour words, data-tier="1…5" gives a chip --tr, --tr-ink
 * and --tr-soft (styles/status.css).
 */
export type RateBand = 0 | 1 | 2 | 3 | 4 | 5

export function rateBand(rate: number | null | undefined): RateBand {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) return 0
  if (rate === 1) return 3
  if (rate < 0.05) return 1
  if (rate < 1) return 2
  return rate < 1.25 ? 4 : 5
}

/** The class for a rate's band: 'rate-t1' … 'rate-t5', '' without a band. */
export function rateBandClass(rate: number | null | undefined): string {
  const band = rateBand(rate)
  return band ? `rate-t${band}` : ''
}
