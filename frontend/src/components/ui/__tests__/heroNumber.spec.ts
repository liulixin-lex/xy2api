import { describe, expect, it } from 'vitest'
import { NO_VALUE, heroParts, heroText } from '../heroNumber'

const MINUS = '−'

describe('heroParts · no value', () => {
  it.each([null, undefined, Number.NaN, Number.POSITIVE_INFINITY])('%s reads "—" and is marked empty', (v) => {
    expect(heroParts(v, 'int')).toEqual({ pre: '', num: NO_VALUE, post: '', empty: true })
    expect(heroText(v, 'money')).toBe(NO_VALUE)
  })

  it('zero is a value, not "—"', () => {
    expect(heroText(0, 'int')).toBe('0')
    expect(heroText(0, 'tokens')).toBe('0')
    expect(heroText(0, 'money')).toBe('$0.00')
  })
})

describe('heroParts · requests and int', () => {
  it.each([
    [128406, '128,406', ''],
    [2.5, '3', ''],
    [999_999_999, '999,999,999', ''],
    [1e9, '1.000', 'B'],
    [1_234_000_000, '1.234', 'B'],
    [12.5e9, '12.50', 'B'],
    [123.45e9, '123.5', 'B'],
    [1.5e12, '1.500', 'T']
  ])('%d -> %s%s', (v, num, post) => {
    expect(heroParts(v, 'requests')).toEqual({ pre: '', num, post })
    expect(heroParts(v, 'int')).toEqual({ pre: '', num, post })
  })

  it('carries a value that rounds to 1000 of a tier into the next tier', () => {
    expect(heroText(999.99e9, 'requests')).toBe('1.000T')
  })

  it('writes negatives with a true minus, but never "−0"', () => {
    expect(heroText(-1234, 'int')).toBe(`${MINUS}1,234`)
    expect(heroText(-2e9, 'int')).toBe(`${MINUS}2.000B`)
    expect(heroText(-0.4, 'int')).toBe('0')
  })
})

describe('heroParts · tokens', () => {
  it.each([
    [84312, '84,312', ''],
    [999_999.4, '999,999', ''],
    [1e6, '1.000', 'M'],
    [12_345_678, '12.35', 'M'],
    [412.6e6, '412.6', 'M'],
    [999_990_000, '1.000', 'B'],
    [1.234e9, '1.234', 'B']
  ])('%d -> %s%s', (v, num, post) => {
    expect(heroParts(v, 'tokens')).toEqual({ pre: '', num, post })
  })

  it('negatives', () => {
    expect(heroText(-5e6, 'tokens')).toBe(`${MINUS}5.000M`)
    expect(heroText(-0.3, 'tokens')).toBe('0')
  })
})

describe('heroParts · money', () => {
  it('to the cent below a million, "$" apart from the number', () => {
    expect(heroParts(3912.4, 'money')).toEqual({ pre: '$', num: '3,912.40', post: '' })
    expect(heroParts(999_999.99, 'money')).toEqual({ pre: '$', num: '999,999.99', post: '' })
    expect(heroText(0.126, 'money')).toBe('$0.13')
  })

  it('four significant digits from a million up', () => {
    expect(heroParts(1_234_567, 'money')).toEqual({ pre: '$', num: '1.235', post: 'M' })
    expect(heroParts(2.5e9, 'money')).toEqual({ pre: '$', num: '2.500', post: 'B' })
  })

  it('puts the minus before "$", and drops it when the cents round to zero', () => {
    expect(heroParts(-12.5, 'money')).toEqual({ pre: `${MINUS}$`, num: '12.50', post: '' })
    expect(heroText(-3e6, 'money')).toBe(`${MINUS}$3.000M`)
    expect(heroParts(-0.004, 'money')).toEqual({ pre: '$', num: '0.00', post: '' })
  })
})
