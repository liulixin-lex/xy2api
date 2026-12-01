// Round 11 (F0): the one map of category colours. Every kind's values take their own tone, a meaning shared by several
// kinds takes one tone everywhere, variants read as their value, and anything the map does not name is neutral.
// Round 14 (the owner: "some capsules are coloured, some still are not"): a plain sync request is coloured too (violet
// beside the stream's blue), WebSocket v2 moves to indigo, and the user's error requests get a kind of their own whose
// values are meanings (a failure red, a limit yellow), so several of them share a status tone on purpose.
import { describe, expect, it } from 'vitest'
import {
  CATEGORY_ALIASES,
  CATEGORY_TONES,
  SHARED_MEANING,
  categoryCat,
  categoryTone,
  toneMark,
  type CategoryKind,
  type CategoryTone
} from '../categoryTone'

const KINDS = Object.keys(CATEGORY_TONES) as CategoryKind[]
const VALID: CategoryTone[] = [1, 2, 3, 4, 5, 6, 7, 8, 'ok', 'warn', 'err', 'off']

/** Kinds whose values are meanings rather than names (round 14): values of one meaning share its status tone. */
const BY_MEANING: CategoryKind[] = ['errorCategory']

describe('the category map', () => {
  it('gives every value of a kind a tone of its own, from the hues and the status colours only', () => {
    for (const kind of KINDS) {
      const tones = Object.values(CATEGORY_TONES[kind]) as CategoryTone[]
      expect(tones.every((tone) => VALID.includes(tone)), kind).toBe(true)
      if (BY_MEANING.includes(kind)) continue
      expect(new Set(tones).size, `${kind}: two values share a tone`).toBe(tones.length)
    }
  })

  it('round 14: an error request\'s kind is coloured by meaning — failures red, limits and a busy upstream yellow, each client fault its own hue', () => {
    const tones = Object.values(CATEGORY_TONES.errorCategory) as CategoryTone[]
    // only the status tones repeat; every category hue is still one value's own
    const hues = tones.filter((t) => typeof t === 'number')
    expect(new Set(hues).size).toBe(hues.length)
    for (const v of ['auth', 'upstream', 'internal', 'cyber'] as const) expect(categoryTone('errorCategory', v), v).toBe(SHARED_MEANING.failure)
    for (const v of ['rate_limit', 'service_unavailable'] as const) expect(categoryTone('errorCategory', v), v).toBe('warn')
    // a rejected cyber request is the same failure red as the request type's
    expect(categoryTone('errorCategory', 'cyber')).toBe(categoryTone('requestType', 'cyber'))
    // "other" (and anything unnamed) stays neutral
    expect(categoryTone('errorCategory', 'other')).toBe(0)
  })

  it('pins the unified table (a change here is a change on every page)', () => {
    expect(CATEGORY_TONES).toEqual({
      paymentMethod: { alipay: 1, wxpay: 7, stripe: 6, airwallex: 5, easypay: 4 },
      orderType: { balance: 3, subscription: 2 },
      redeemType: { balance: 3, concurrency: 1, subscription: 2, invitation: 4 },
      affiliateOutflow: { transfer: 3, withdraw: 5 },
      notifyMode: { popup: 2, silent: 1 },
      groupBilling: { standard: 3, subscription: 2 },
      groupExclusive: { true: 6 },
      proxyProtocol: { http: 1, https: 3, socks5: 6, socks5h: 2 },
      accountType: { oauth: 1, apikey: 3, 'setup-token': 6, upstream: 2, bedrock: 5, service_account: 4 },
      // round 14: sync is coloured (violet), WebSocket v2 indigo
      requestType: { sync: 2, stream: 1, ws_v2: 6, live: 3, cyber: 'err', unknown: 5 },
      billingMode: { token: 7, per_request: 6, image: 4, video: 8 },
      errorCategory: {
        auth: 'err',
        rate_limit: 'warn',
        quota: 5,
        invalid_request: 2,
        service_unavailable: 'warn',
        upstream: 'err',
        internal: 'err',
        cyber: 'err'
      },
      httpMethod: { POST: 7, PUT: 1, DELETE: 'err' },
      pricingWindow: { period: 1 },
      recordState: { active: 'ok', expired: 'warn', revoked: 'err', disabled: 'off' },
      switchState: { true: 'ok', false: 'off' },
      outcome: { true: 'ok', false: 'err' }
    })
  })
})

describe('one meaning, one colour', () => {
  it('writes balance in one gold (round 14; was teal) on an order, a redeem code, a rebate moved into the balance and a balance-billed group', () => {
    const balance = [
      categoryTone('orderType', 'balance'),
      categoryTone('redeemType', 'balance'),
      categoryTone('redeemType', 'admin_balance'),
      categoryTone('affiliateOutflow', 'transfer'),
      categoryTone('groupBilling', 'standard')
    ]
    expect(new Set(balance)).toEqual(new Set([SHARED_MEANING.balance]))
  })

  it('writes subscription in one violet on an order, a redeem code and a group', () => {
    const subscription = [categoryTone('orderType', 'subscription'), categoryTone('redeemType', 'subscription'), categoryTone('groupBilling', 'subscription')]
    expect(new Set(subscription)).toEqual(new Set([SHARED_MEANING.subscription]))
  })

  it('writes concurrency the same for a code and an admin adjustment, and a failure in the error colour', () => {
    expect(categoryTone('redeemType', 'admin_concurrency')).toBe(categoryTone('redeemType', 'concurrency'))
    expect(categoryTone('redeemType', 'concurrency')).toBe(SHARED_MEANING.concurrency)
    expect(categoryTone('requestType', 'cyber')).toBe('err')
    expect(categoryTone('httpMethod', 'DELETE')).toBe('err')
  })

  it('keeps the kinds that share a row apart: an order type never takes a payment method\'s colour, nor a group tag the other\'s', () => {
    const methods = new Set(Object.values(CATEGORY_TONES.paymentMethod))
    for (const tone of Object.values(CATEGORY_TONES.orderType)) expect(methods.has(tone)).toBe(false)
    expect(categoryTone('groupExclusive', true)).not.toBe(categoryTone('groupBilling', 'subscription'))
    expect(categoryTone('pricingWindow', 'period')).not.toBe(categoryTone('billingMode', 'per_request'))
    // the usage table's two side-by-side columns: the request types a usual row carries (sync, stream) and the
    // unknown never take a billing mode's hue (round 11: unknown and video were both the fifth hue). Round 14 lets the
    // rare WebSocket v2 share indigo with per-request billing (a WebSocket request is billed by token).
    const billingHues = new Set(Object.values(CATEGORY_TONES.billingMode) as CategoryTone[])
    for (const value of ['sync', 'stream', 'live', 'unknown'] as const) {
      expect(billingHues.has(CATEGORY_TONES.requestType[value]), value).toBe(false)
    }
    // the usual row (a sync or stream request billed by token) reads three different colours
    expect(new Set([categoryTone('requestType', 'sync'), categoryTone('requestType', 'stream'), categoryTone('billingMode', 'token')]).size).toBe(3)
  })
})

describe('reading a raw value', () => {
  it('reads a payment method\'s variants as their provider, Stripe\'s own methods as Stripe', () => {
    expect(['alipay', 'alipay_direct', 'ALIPAY'].map((v) => categoryTone('paymentMethod', v))).toEqual([1, 1, 1])
    expect(['wxpay', 'wxpay_direct', 'wechat_pay'].map((v) => categoryTone('paymentMethod', v))).toEqual([7, 7, 7])
    expect(['stripe', 'stripe_hosted', 'card', 'link'].map((v) => categoryTone('paymentMethod', v))).toEqual([6, 6, 6, 6])
    expect(categoryTone('paymentMethod', 'airwallex')).toBe(5)
    expect(categoryTone('paymentMethod', 'easypay')).toBe(4)
  })

  it('reads each kind\'s own spelling and defaults', () => {
    expect(categoryTone('proxyProtocol', 'HTTPS')).toBe(3)
    expect(categoryTone('httpMethod', 'post')).toBe(7)
    expect(categoryTone('httpMethod', 'PATCH')).toBe(categoryTone('httpMethod', 'PUT'))
    expect(categoryTone('billingMode', null)).toBe(7)
    expect(categoryTone('billingMode', '')).toBe(categoryTone('billingMode', 'token'))
    expect(categoryTone('groupBilling', null)).toBe(categoryTone('groupBilling', 'standard'))
    expect(categoryTone('affiliateOutflow', 'withdraw')).toBe(5)
    expect(categoryTone('groupExclusive', true)).toBe(6)
    expect(categoryTone('switchState', 'true')).toBe('ok')
    expect(categoryTone('outcome', false)).toBe('err')
  })

  it('aliases only to values the kind names, and never shadows one', () => {
    for (const [kind, aliases] of Object.entries(CATEGORY_ALIASES) as [CategoryKind, Record<string, string>][]) {
      for (const [alias, target] of Object.entries(aliases)) {
        expect(Object.keys(CATEGORY_TONES[kind]), `${kind}.${alias}`).toContain(target)
        expect(Object.keys(CATEGORY_TONES[kind]), `${kind}.${alias}`).not.toContain(alias)
      }
    }
  })

  it('leaves an unknown, empty or missing value neutral in every kind', () => {
    const neutralKinds = KINDS.filter((kind) => kind !== 'billingMode' && kind !== 'groupBilling' && kind !== 'affiliateOutflow')
    for (const kind of neutralKinds) {
      for (const value of ['something-new', '', null, undefined, 'toString', '__proto__']) expect(categoryTone(kind, value), `${kind}: ${String(value)}`).toBe(0)
    }
    // the kinds with a default still leave a value they do not know neutral
    expect(categoryTone('billingMode', 'barter')).toBe(0)
    expect(categoryTone('requestType', 'batch')).toBe(0)
    expect(categoryTone('httpMethod', 'GET')).toBe(0)
    expect(categoryTone('groupExclusive', false)).toBe(0)
    expect(categoryTone('paymentMethod', 'paypal')).toBe(0)
  })
})

describe('categoryCat', () => {
  it('writes the tone as a data-cat, nothing for the neutral', () => {
    expect(categoryCat('accountType', 'oauth')).toBe(1)
    expect(categoryCat('requestType', 'cyber')).toBe('err')
    expect(categoryCat('requestType', 'sync')).toBe(2) // round 14: a plain sync request is coloured too
    expect(categoryCat('errorCategory', 'other')).toBeUndefined()
  })
})

describe('toneMark', () => {
  it('turns a tone into its mark colour, the quiet ink when it has none', () => {
    expect(toneMark(6)).toBe('var(--cat-6)')
    expect(toneMark('err')).toBe('var(--err)')
    expect(toneMark('ok')).toBe('var(--ok)')
    expect(toneMark('off')).toBe('var(--ink-3)')
    expect(toneMark(0)).toBe('var(--ink-3)')
  })
})
