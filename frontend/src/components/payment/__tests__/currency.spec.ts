import { describe, expect, it } from 'vitest'
import { currencySymbol, formatPaymentAmount, splitMoney } from '../currency'

describe('formatPaymentAmount', () => {
  it('uses the currency default fraction digits', () => {
    expect(formatPaymentAmount(100, 'JPY', 'en-US')).not.toContain('.00')
    expect(formatPaymentAmount(100, 'KRW', 'en-US')).not.toContain('.00')
    expect(formatPaymentAmount(100, 'HKD', 'en-US')).toContain('.00')
  })
})

describe('currencySymbol', () => {
  it('maps common payment currencies and falls back safely', () => {
    expect(currencySymbol('USD')).toBe('$')
    expect(currencySymbol('cny')).toBe('¥')
    expect(currencySymbol('EUR')).toBe('€')
    expect(currencySymbol('')).toBe('¥')
    expect(currencySymbol('XYZ')).toBe('XYZ')
  })
})

describe('splitMoney', () => {
  it('sets a leading symbol apart from the figure', () => {
    expect(splitMoney('¥100.00')).toEqual({ pre: '¥', num: '100.00', post: '' })
    expect(splitMoney('US$1,234.50')).toEqual({ pre: 'US$', num: '1,234.50', post: '' })
  })

  it('keeps a trailing symbol on its side', () => {
    expect(splitMoney('100,00 €')).toEqual({ pre: '', num: '100,00', post: '€' })
  })

  it('leaves text without a figure untouched', () => {
    expect(splitMoney('—')).toEqual({ pre: '', num: '—', post: '' })
  })
})
