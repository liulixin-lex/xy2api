/**
 * A rate multiplier's tier for its colour (round 9): under 1× is cheaper (green, --rate-low), over 1× dearer (amber,
 * --rate-high), exactly 1× or no rate takes no colour. The classes rate-low / rate-high are in styles/status.css.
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
