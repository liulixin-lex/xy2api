/**
 * Round 11 (P3): the kinds the commerce and notice pages tell apart at a glance, each mapped to one of the general
 * category hues (--cat-1…8, styles/category.css). The tag itself is `.cd-kind[data-cat]` (commerceDesk.css): a soft
 * wash of the hue with the word in its ink. 0 is "no hue", the neutral tag.
 *
 * One kind keeps one hue everywhere it shows: a payment method is the same colour in the orders list, the order's
 * drawer, the rebate records and the payment overview; "balance" is the same teal on an order, a redeem code and an
 * affiliate transfer; "subscription" the same pink. The payment methods lean on their brands' own colours (Alipay
 * blue, WeChat green, Stripe violet) so the hue reads before the word.
 */
export type CatHue = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8

/** The order of the general hues (COLOR-TOKENS.md): 1 sky, 2 violet, 3 teal, 4 pink, 5 amber, 6 indigo, 7 green, 8 coral. */
const PAYMENT_METHOD: Record<string, CatHue> = {
  alipay: 1,
  alipay_direct: 1,
  wxpay: 7,
  wxpay_direct: 7,
  stripe: 2,
  stripe_hosted: 2,
  card: 2,
  link: 2,
  airwallex: 6,
  easypay: 5
}

/** A payment method's hue; an unknown method is neutral. */
export function paymentMethodHue(method: string | null | undefined): CatHue {
  return (method && PAYMENT_METHOD[method]) || 0
}

/** What money buys: a balance top-up (teal), a subscription (pink). */
export function orderTypeHue(type: string | null | undefined): CatHue {
  if (type === 'subscription') return 4
  if (type === 'balance') return 3
  return 0
}

const REDEEM_TYPE: Record<string, CatHue> = {
  balance: 3,
  admin_balance: 3,
  subscription: 4,
  concurrency: 6,
  invitation: 2
}

/** A redeem code's type: balance teal and subscription pink as on the orders, concurrency indigo, invitation violet. */
export function redeemTypeHue(type: string | null | undefined): CatHue {
  return (type && REDEEM_TYPE[type]) || 0
}

/** An affiliate outflow: moved into the balance (teal, as every balance), or paid out offline (amber). */
export function outflowHue(action: string | null | undefined): CatHue {
  return action === 'withdraw' ? 5 : 3
}

/** An announcement's delivery: a popup that interrupts (violet), or silent in the bell (sky). */
export function notifyModeHue(mode: string | null | undefined): CatHue {
  if (mode === 'popup') return 2
  if (mode === 'silent') return 1
  return 0
}
