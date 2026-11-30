import { describe, expect, it } from 'vitest'
import { notifyModeHue, orderTypeHue, outflowHue, paymentMethodHue, redeemTypeHue } from '../cdKinds'

// Review 11 (P3): one kind, one hue, wherever it shows.
describe('commerce kinds', () => {
  it('gives each payment method its brand-near hue, a variant the same as its method, an unknown one none', () => {
    expect(paymentMethodHue('alipay')).toBe(1)
    expect(paymentMethodHue('alipay_direct')).toBe(paymentMethodHue('alipay'))
    expect(paymentMethodHue('wxpay')).toBe(7)
    expect(paymentMethodHue('wxpay_direct')).toBe(paymentMethodHue('wxpay'))
    expect(paymentMethodHue('stripe')).toBe(2)
    expect(paymentMethodHue('stripe_hosted')).toBe(paymentMethodHue('stripe'))
    expect(paymentMethodHue('airwallex')).toBe(6)
    expect(paymentMethodHue('easypay')).toBe(5)
    expect(paymentMethodHue('something-new')).toBe(0)
    expect(paymentMethodHue('')).toBe(0)
    expect(paymentMethodHue(null)).toBe(0)
  })

  it('keeps balance one teal and subscription one pink across orders, codes and transfers', () => {
    expect(orderTypeHue('balance')).toBe(3)
    expect(redeemTypeHue('balance')).toBe(3)
    expect(redeemTypeHue('admin_balance')).toBe(3)
    expect(outflowHue('transfer')).toBe(3)
    expect(orderTypeHue('subscription')).toBe(4)
    expect(redeemTypeHue('subscription')).toBe(4)
    expect(redeemTypeHue('concurrency')).toBe(6)
    expect(redeemTypeHue('invitation')).toBe(2)
    expect(outflowHue('withdraw')).toBe(5)
    expect(orderTypeHue(undefined)).toBe(0)
    expect(redeemTypeHue('other')).toBe(0)
  })

  it('tells a popup from a silent announcement', () => {
    expect(notifyModeHue('popup')).toBe(2)
    expect(notifyModeHue('silent')).toBe(1)
    expect(notifyModeHue('')).toBe(0)
  })
})
