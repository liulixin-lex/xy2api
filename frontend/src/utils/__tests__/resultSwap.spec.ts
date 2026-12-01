import { describe, expect, it } from 'vitest'
import { isNewResult } from '../resultSwap'

const ids = (from: number, n: number) => Array.from({ length: n }, (_, i) => String(from + i))

describe('isNewResult', () => {
  it('is a new result for another page, another filter or another order', () => {
    expect(isNewResult(ids(1, 20), ids(21, 20))).toBe(true)
    expect(isNewResult(ids(1, 20), [...ids(1, 5), ...ids(40, 15)])).toBe(true)
    expect(isNewResult(ids(1, 20), ids(1, 20).reverse())).toBe(true)
  })

  it('is the same result refreshed in place, a row coming in at the top or a row leaving', () => {
    expect(isNewResult(ids(1, 20), ids(1, 20))).toBe(false)
    expect(isNewResult(ids(1, 20), ['new', ...ids(1, 19)])).toBe(false)
    expect(isNewResult(ids(1, 20), [...ids(1, 9), ...ids(11, 10)])).toBe(false)
    expect(isNewResult(ids(1, 20), [ids(1, 20)[1], ids(1, 20)[0], ...ids(3, 18)])).toBe(false)
  })

  it('is nothing to fade from or to with no rows', () => {
    expect(isNewResult([], ids(1, 5))).toBe(false)
    expect(isNewResult(ids(1, 5), [])).toBe(false)
  })
})
