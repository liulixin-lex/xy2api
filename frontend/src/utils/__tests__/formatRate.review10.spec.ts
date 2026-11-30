import { describe, expect, it } from 'vitest'
import { formatRate } from '../formatters'

// Round 10: the groups table formats each row's rate in its template; a row without one threw (toFixed of undefined)
// and the table stopped rendering. A missing rate reads as the table's dash.
describe('formatRate (round 10)', () => {
  it('keeps the list format for real rates', () => {
    expect(formatRate(1)).toBe('1.0x')
    expect(formatRate(1.5)).toBe('1.5x')
    expect(formatRate(0.035)).toBe('0.035x')
  })

  it('writes a dash for a missing or broken rate instead of throwing', () => {
    expect(formatRate(undefined)).toBe('—')
    expect(formatRate(null)).toBe('—')
    expect(formatRate(Number.NaN)).toBe('—')
  })
})
