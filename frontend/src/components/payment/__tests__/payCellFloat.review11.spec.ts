/**
 * Round 11: the top-up page's amount and method cells are clickable cards, so they take the shared hover float
 * (styles: [data-hover-float]); the float is their one transform writer, so the cells no longer scale on press.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(resolve(__dirname, '..', file), 'utf8')

describe('payment cells float on hover', () => {
  it('marks the amount cells and the method cells with the hover-float hook', () => {
    expect(read('AmountInput.vue')).toMatch(/class="pd-cell pd-amount__cell"\s+data-hover-float/)
    expect(read('PaymentMethodSelector.vue')).toMatch(/class="pd-cell pd-method"\s+data-hover-float/)
  })

  it('gives a cell no transform of its own (the float is its only transform writer)', () => {
    const css = read('payDesk.css')
    for (const rule of css.match(/\.pd-cell[^{]*\{[^}]*\}/g) ?? []) expect(rule, rule).not.toMatch(/transform\s*:/)
  })
})
