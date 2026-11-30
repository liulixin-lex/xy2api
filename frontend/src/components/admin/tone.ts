/**
 * Round 11 (P2): which general category colour (--cat-1…8, styles/COLOR-TOKENS.md) each kind of label on the admin
 * pages takes. The pages write it as data-cat on a .cat-tag or .cat-ink (components/admin/tone.css). One kind keeps
 * one colour on every page (a protocol is the same colour in the filter, the row and the drawer); the most frequent
 * value of a family takes the first colour of the order (1 sky, 2 violet, 3 teal, 4 pink, 5 amber, 6 indigo, 7 green,
 * 8 coral). A value with no entry stays neutral: no colour where there is nothing to tell apart.
 */
export type CatTone = '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | 'err'

const PROXY_PROTOCOL: Record<string, CatTone> = { http: '1', https: '3', socks5: '6', socks5h: '2' }
const ACCOUNT_TYPE: Record<string, CatTone> = { oauth: '1', apikey: '3', 'setup-token': '6', upstream: '2', bedrock: '5', service_account: '4' }
/** Groups: a balance group, a subscription group; an exclusive group (the type column); a public one is neutral. */
const GROUP_BILLING: Record<string, CatTone> = { standard: '1', subscription: '2' }
const GROUP_EXCLUSIVE: CatTone = '6'
/** Usage records: the request type (sync, the plain kind, stays neutral; a rejected cyber request reads as an error). */
const REQUEST_TYPE: Record<string, CatTone> = { stream: '1', ws_v2: '2', live: '7', cyber: 'err', unknown: '5' }
/** Usage records: how the request was billed (by token is the usual one; teal so it is not the stream tag's sky). */
const BILLING_MODE: Record<string, CatTone> = { token: '3', per_request: '2', image: '4', video: '5' }
/** Audit log: what the call did by its method — create, change, delete. A read is neutral. */
const HTTP_METHOD: Record<string, CatTone> = { POST: '7', PUT: '1', PATCH: '1', DELETE: 'err' }

const pick = (map: Record<string, CatTone>, key: string | null | undefined): CatTone | undefined =>
  key == null ? undefined : map[key]

export const proxyProtocolTone = (protocol: string | null | undefined) => pick(PROXY_PROTOCOL, protocol?.toLowerCase())
export const accountTypeTone = (type: string | null | undefined) => pick(ACCOUNT_TYPE, type)
export const groupBillingTone = (subscriptionType: string | null | undefined) =>
  pick(GROUP_BILLING, subscriptionType === 'subscription' ? 'subscription' : 'standard')
export const groupExclusiveTone = (exclusive: boolean | null | undefined): CatTone | undefined =>
  exclusive ? GROUP_EXCLUSIVE : undefined
export const requestTypeTone = (requestType: string | null | undefined) => pick(REQUEST_TYPE, requestType)
export const billingModeTone = (mode: string | null | undefined) => pick(BILLING_MODE, mode || 'token')
export const httpMethodTone = (method: string | null | undefined) => pick(HTTP_METHOD, method?.toUpperCase())
