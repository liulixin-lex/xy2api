import { describe, expect, it } from 'vitest'
import { rateBand, rateBandClass, rateTier, rateTierClass } from '../rateTier'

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

describe('rateBand (round 11): five ordered bands, cool to warm', () => {
  it('bands the boundaries: [0, .05) 1, [.05, 1) 2, 1 exactly 3, (1, 1.25) 4, from 1.25 5', () => {
    expect([0, 0.001, 0.049].map(rateBand)).toEqual([1, 1, 1])
    expect([0.05, 0.1, 0.92, 0.9999].map(rateBand)).toEqual([2, 2, 2, 2])
    expect(rateBand(1)).toBe(3)
    expect([1.0001, 1.08, 1.249].map(rateBand)).toEqual([4, 4, 4])
    expect([1.25, 2, 30].map(rateBand)).toEqual([5, 5, 5])
  })

  it('tells 0.001×, 0.1×, 1× and 1.25× apart', () => {
    expect(new Set([0.001, 0.1, 1, 1.25].map(rateBand)).size).toBe(4)
  })

  it('leaves a missing, non-finite or negative rate neutral', () => {
    expect([null, undefined, Number.NaN, Number.POSITIVE_INFINITY, -0.5].map(rateBand)).toEqual([0, 0, 0, 0, 0])
    expect(rateBandClass(null)).toBe('')
  })

  it('names the class for the band', () => {
    expect([0.001, 0.1, 1, 1.2, 1.25].map(rateBandClass)).toEqual(['rate-t1', 'rate-t2', 'rate-t3', 'rate-t4', 'rate-t5'])
  })
})
