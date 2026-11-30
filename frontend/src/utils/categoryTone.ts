/**
 * Fixed category colours for labels with no order (round 11, styles/COLOR-TOKENS.md "通用类别"): each kind of value
 * maps to one of --cat-1 … --cat-8 and keeps it on every page, so the same payment method or order type reads the same
 * in a list, a drawer and a filter. 0 = no colour (the neutral tag). Hues: 1 sky, 2 violet, 3 teal, 4 pink, 5 amber,
 * 6 indigo, 7 green, 8 coral.
 */
export type CategoryTone = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8

/** A payment method by its family (the provider's own colour family where it has one): Alipay sky, WeChat Pay green,
 *  Stripe indigo, Airwallex amber; anything else neutral. */
export function paymentMethodTone(type: string | null | undefined): CategoryTone {
  const t = (type ?? '').toLowerCase()
  if (t.startsWith('alipay')) return 1
  if (t.startsWith('wxpay') || t.startsWith('wechat')) return 7
  if (t.startsWith('stripe')) return 6
  if (t.startsWith('airwallex')) return 5
  return 0
}

/** An order's type: a balance top-up teal, a subscription violet. */
export function orderTypeTone(type: string | null | undefined): CategoryTone {
  if (type === 'subscription') return 2
  if (type === 'balance') return 3
  return 0
}

/** What a redeem code (or an admin's adjustment) gave: balance teal (as a balance order), concurrency sky,
 *  a subscription violet (as a subscription order), an invitation pink. */
export function redeemTypeTone(type: string | null | undefined): CategoryTone {
  switch (type) {
    case 'balance':
    case 'admin_balance':
      return 3
    case 'concurrency':
    case 'admin_concurrency':
      return 1
    case 'subscription':
      return 2
    case 'invitation':
      return 4
    default:
      return 0
  }
}
