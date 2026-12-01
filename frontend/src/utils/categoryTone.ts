/**
 * The one map of category colours (round 11, F0): every kind of label the app tells apart at a glance, each value and
 * the colour it takes on every page, user side and admin side alike. A payment method, an order's type or a request
 * type is the same colour in a list, a drawer, a filter and a chart, wherever it shows.
 *
 * Colours are tones, written on an element as data-cat (styles/status.css "Category colours"):
 * - 1 … 8: the general category hues (styles/COLOR-TOKENS.md "通用类别"), pure since round 14: 1 blue, 2 violet,
 *   3 yellow (gold words), 4 pink, 5 orange, 6 indigo, 7 green, 8 red (3 was teal, 5 aqua, 8 coral);
 * - ok / warn / err: the status colours, for a value that is itself a state or a failure;
 * - off: a state that is switched off (the quiet ink);
 * - 0: no colour, the neutral tag. An unknown value is always 0.
 *
 * Draw a label with components/common/CategoryTag.vue (kind + value); anything else that needs the tone asks here:
 * categoryCat() for a hot table's own span (no component per row), categoryTone() for a segmented control's option,
 * toneMark() for a chart's bar. Platforms keep their own hook (data-pf),
 * rate bands theirs (data-tier).
 */
export type CategoryHue = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
export type CategoryTone = 0 | CategoryHue | 'ok' | 'warn' | 'err' | 'off'
export type CategoryValue = string | number | boolean | null | undefined

/** Meanings that show under more than one kind, each given its colour once: "balance" is one gold on an order, a
 *  redeem code, a rebate moved into the balance and a balance-billed group; "subscription" one violet on an order, a
 *  redeem code, a group and the model plaza; a failure (a rejected request, a delete) the error colour. */
export const SHARED_MEANING = {
  balance: 3,
  subscription: 2,
  concurrency: 1,
  failure: 'err'
} as const satisfies Record<string, CategoryTone>

const M = SHARED_MEANING

/**
 * Kind → value → tone. Within a kind every value has its own tone (variants of one value are aliased below, not
 * repeated here); a value with no entry is neutral, so a kind colours only what there is to tell apart.
 */
export const CATEGORY_TONES = {
  /** How an order was paid, near each provider's own colour: Alipay blue, WeChat Pay green, Stripe indigo, Airwallex
   *  orange, EasyPay pink. */
  paymentMethod: { alipay: 1, wxpay: 7, stripe: 6, airwallex: 5, easypay: 4 },
  /** What an order buys. */
  orderType: { balance: M.balance, subscription: M.subscription },
  /** What a redeem code (or an admin's adjustment) gives. */
  redeemType: { balance: M.balance, concurrency: M.concurrency, subscription: M.subscription, invitation: 4 },
  /** Where an affiliate's rebate went: into the balance, or paid out offline. */
  affiliateOutflow: { transfer: M.balance, withdraw: 5 },
  /** How an announcement reaches the user: a popup that interrupts, or silently in the bell. */
  notifyMode: { popup: 2, silent: 1 },
  /** How a group bills: from the balance, or by subscription. */
  groupBilling: { standard: M.balance, subscription: M.subscription },
  /** An exclusive group (a public one is neutral). */
  groupExclusive: { true: 6 },
  /** A proxy's protocol. */
  proxyProtocol: { http: 1, https: 3, socks5: 6, socks5h: 2 },
  /** An account's type. */
  accountType: { oauth: 1, apikey: 3, 'setup-token': 6, upstream: 2, bedrock: 5, service_account: 4 },
  /** A usage record's request type (a rejected cyber request reads as a failure). Round 14 (the owner: "some capsules
   *  are coloured, some still are not"): a plain sync request is coloured too, light violet beside the stream's blue,
   *  and WebSocket v2 moves to indigo; a live request takes hue 3 (gold; green is the usual billing mode's, in the
   *  column beside). */
  requestType: { sync: 2, stream: 1, ws_v2: 6, live: 3, cyber: M.failure, unknown: 5 },
  /** How a request or a model is billed. Round 13 (as upstream, every mode in its colour, the usual one too): by token
   *  green, so the usual row reads the owner's fresh blue and green (the stream tag's blue beside it); per request
   *  indigo, image pink, video red. It sits next to the request type in the usage table, so it
   *  takes none of that column's hues (1, 2, 3, 5). */
  billingMode: { token: 7, per_request: 6, image: 4, video: 8 },
  /** An error request's kind (the user's error requests, round 14): a client's own fault in a category hue, a limit
   *  or a busy upstream the warning yellow, a failure on the way the error red; "other" stays neutral. */
  errorCategory: {
    auth: M.failure,
    rate_limit: 'warn',
    quota: 5,
    invalid_request: 2,
    service_unavailable: 'warn',
    upstream: M.failure,
    internal: M.failure,
    cyber: M.failure
  },
  /** An audited call by its method: create, change, delete (a read is neutral). */
  httpMethod: { POST: 7, PUT: 1, DELETE: M.failure },
  /** A model's time-of-day price window (the model plaza). */
  pricingWindow: { period: 1 },
  /** A record's state in a filter: active, expired, revoked, disabled (the same colours as the rows' status pills). */
  recordState: { active: 'ok', expired: 'warn', revoked: 'err', disabled: 'off' },
  /** A switch in a filter: on, off. */
  switchState: { true: 'ok', false: 'off' },
  /** A call's outcome in a filter: succeeded, failed. */
  outcome: { true: 'ok', false: 'err' }
} as const satisfies Record<string, Record<string, CategoryTone>>

export type CategoryKind = keyof typeof CATEGORY_TONES

/** Variants that read as another value of their kind: a direct or hosted checkout as its provider, Stripe's own
 *  methods (card, Link) as Stripe, an admin's adjustment as the code it stands for, PATCH as PUT. */
export const CATEGORY_ALIASES: Partial<Record<CategoryKind, Record<string, string>>> = {
  paymentMethod: {
    alipay_direct: 'alipay',
    wxpay_direct: 'wxpay',
    wechat: 'wxpay',
    wechat_pay: 'wxpay',
    stripe_hosted: 'stripe',
    card: 'stripe',
    link: 'stripe'
  },
  redeemType: { admin_balance: 'balance', admin_concurrency: 'concurrency' },
  httpMethod: { PATCH: 'PUT' }
}

/** How a kind's raw value is written before the lookup (case, and the defaults a kind's records leave out). */
const KEY_OF: Partial<Record<CategoryKind, (value: string) => string>> = {
  paymentMethod: (v) => v.toLowerCase(),
  proxyProtocol: (v) => v.toLowerCase(),
  httpMethod: (v) => v.toUpperCase(),
  /** A record with no billing mode was billed by token. */
  billingMode: (v) => v || 'token',
  /** Any group that is not a subscription group bills from the balance. */
  groupBilling: (v) => (v === 'subscription' ? v : 'standard'),
  /** A rebate not paid out offline went into the balance (the records' own label reads the same). */
  affiliateOutflow: (v) => (v === 'withdraw' ? v : 'transfer')
}

const own = (map: object, key: string) => Object.prototype.hasOwnProperty.call(map, key)

/** Hues for kinds the admin names (a group's categories, round 13): the n-th in the admin's order takes the n-th hue, so
 *  each category keeps one colour on every page and the first few are told apart at once. Blue and green first (the
 *  owner's fresh pair), gold and orange last. */
export const CATEGORY_CYCLE: readonly CategoryHue[] = [1, 7, 6, 2, 4, 8, 3, 5]

/** The cycle's hue for the n-th named category (from 0). */
export function cycleTone(index: number): CategoryHue {
  return CATEGORY_CYCLE[((index % CATEGORY_CYCLE.length) + CATEGORY_CYCLE.length) % CATEGORY_CYCLE.length]
}

/** The tone a value of a kind takes; 0 (neutral) for anything the map does not name. */
export function categoryTone(kind: CategoryKind, value: CategoryValue): CategoryTone {
  const raw = value == null ? '' : String(value)
  let key = KEY_OF[kind]?.(raw) ?? raw
  const aliases = CATEGORY_ALIASES[kind]
  if (aliases && own(aliases, key)) key = aliases[key]
  const tones: Record<string, CategoryTone> = CATEGORY_TONES[kind]
  return own(tones, key) ? tones[key] : 0
}

/** The tone as an element's data-cat (styles/status.css), none for the neutral. For a hot table cell, where a
 *  CategoryTag instance per row would cost too much (the accounts and usage tables): `<span class="cat-tag"
 *  :data-cat="categoryCat(kind, value)">`. */
export function categoryCat(kind: CategoryKind, value: CategoryValue): Exclude<CategoryTone, 0> | undefined {
  return categoryTone(kind, value) || undefined
}

/** A tone as a colour for a mark (a bar, a dot): the hue's mark colour, the quiet ink when it has none. */
export function toneMark(tone: CategoryTone): string {
  if (tone === 0 || tone === 'off') return 'var(--ink-3)'
  return typeof tone === 'number' ? `var(--cat-${tone})` : `var(--${tone})`
}
