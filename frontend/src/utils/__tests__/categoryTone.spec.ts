import { describe, expect, it } from 'vitest'
import { orderTypeTone, paymentMethodTone, redeemTypeTone } from '../categoryTone'

describe('categoryTone (round 11): one fixed category colour per kind of value', () => {
  it('maps payment methods by family, aliases included, and anything else to neutral', () => {
    expect(['alipay', 'alipay_direct', 'wxpay', 'wxpay_direct', 'wechat_pay', 'stripe', 'stripe_hosted', 'airwallex'].map(paymentMethodTone)).toEqual([1, 1, 7, 7, 7, 6, 6, 5])
    expect([undefined, null, '', 'paypal'].map(paymentMethodTone)).toEqual([0, 0, 0, 0])
  })

  it('gives the same kind the same tone across orders and redeem records', () => {
    expect(orderTypeTone('balance')).toBe(redeemTypeTone('balance'))
    expect(orderTypeTone('subscription')).toBe(redeemTypeTone('subscription'))
    expect(redeemTypeTone('admin_balance')).toBe(redeemTypeTone('balance'))
    expect(redeemTypeTone('admin_concurrency')).toBe(redeemTypeTone('concurrency'))
    expect(redeemTypeTone('unknown')).toBe(0)
  })
})
