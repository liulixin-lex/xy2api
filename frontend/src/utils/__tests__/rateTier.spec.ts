import { describe, expect, it } from 'vitest'
import { rateTier, rateTierClass } from '../rateTier'

describe('rateTier', () => {
  it('reads under 1× as low, over 1× as high, 1× and no rate as none', () => {
    expect([0.5, 0.99].map(rateTier)).toEqual(['low', 'low'])
    expect([1.01, 2].map(rateTier)).toEqual(['high', 'high'])
    expect([1, null, undefined, Number.NaN].map(rateTier)).toEqual(['', '', '', ''])
  })

  it('names the class for the tier, none at 1×', () => {
    expect(rateTierClass(0.85)).toBe('rate-low')
    expect(rateTierClass(1.2)).toBe('rate-high')
    expect(rateTierClass(1)).toBe('')
  })
})
