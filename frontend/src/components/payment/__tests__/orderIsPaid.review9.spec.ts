// Review 9 #4: an order's amount reads as paid when the money came in, a top-up or subscription that failed after the
// payment included (the backend keeps its paid_at; payment_fulfillment markFailed). The user's and the admin's order
// lists through the real DataTable with the app's CSS: the amount's final colour, the status pill's tone.
// Round 14 (the owner: "the original sub2api's words are light; ours are too deep, contrast and saturation too high"):
// a paid amount is the green status ink at Tailwind's -600 step (upstream writes text-green-600 for it), about 3.8:1 on
// white instead of "4.5:1 or more"; it must still read at 3.3:1 on the paper in light, 4.5:1 in dark.
// Round 15 (the owner found the deeper green heavy): the paid amount is upstream's green-600 step itself (#009c47, L .605),
// lighter than the status ink #009242 that sits on green washes: 3.5:1 or more on the white card, and on the papers the
// lists were measured on in Chrome 3.45:1 or more (3.50 on 252,252,253; 3.47 on the order list's 247,252,254). Dark keeps
// the status green, 4.5:1 or more.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

import OrderTable from '../OrderTable.vue'
import AdminOrdersView from '@/views/admin/orders/AdminOrdersView.vue'
import { orderIsPaid } from '../orderStatus'
import { applyAppStyles, contrast, MEASURED_PAPER, parseColor, sameColor, setTheme, textColor, type Rgba, type Theme } from '@/__tests__/helpers/appStyles'

const api = vi.hoisted(() => ({ getDashboard: vi.fn(), getOrders: vi.fn(), getOrder: vi.fn(), refundOrder: vi.fn(), cancelOrder: vi.fn(), retryRecharge: vi.fn(), queryRefund: vi.fn() }))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: api, default: api }))
vi.mock('vue-i18n', async () => ({ ...(await vi.importActual<object>('vue-i18n')), useI18n: () => ({ t: (key: string) => key, locale: ref('en') }) }))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))
enableAutoUnmount(afterEach)

const PAID_AT = '2026-11-20T08:00:05Z'
const order = (id: number, status: string, extra: Record<string, unknown> = {}) => ({
  id, user_id: 9, amount: 10, pay_amount: 10, currency: 'USD', fee_rate: 0, payment_type: 'stripe', out_trade_no: `T${id}`,
  status, order_type: 'balance', created_at: '2026-11-20T08:00:00Z', expires_at: '2026-11-20T08:30:00Z', refund_amount: 0, ...extra
})
/** Completed; paid, then the top-up failed; never paid and failed; fully refunded. */
const ORDERS = [
  order(1, 'COMPLETED', { paid_at: PAID_AT, completed_at: PAID_AT }),
  order(2, 'FAILED', { paid_at: PAID_AT }),
  order(3, 'FAILED'),
  order(4, 'REFUNDED', { paid_at: PAID_AT, refund_amount: 10 })
]
const PAID = [true, true, false, false]
const ORDER_PAPER: Record<Theme, Rgba> = { light: [247, 252, 254, 1], dark: [13, 19, 24, 1] }

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset())
})
let remove: (() => void) | undefined
afterEach(() => {
  remove?.()
  remove = undefined
  document.body.innerHTML = ''
  setTheme('light')
})

describe('orderIsPaid (review 9 #4)', () => {
  it('reads the whole order: a failure after the payment came in is paid, a failure before it and a full refund are not', () => {
    expect(ORDERS.map(orderIsPaid)).toEqual(PAID)
    expect(['PAID', 'RECHARGING', 'REFUND_REQUESTED', 'PARTIALLY_REFUNDED'].every((status) => orderIsPaid({ status }))).toBe(true)
    expect(['PENDING', 'PROCESSING', 'EXPIRED', 'CANCELLED'].some((status) => orderIsPaid({ status, paid_at: undefined }))).toBe(false)
  })
})

/** The amount cell's figure and the status pill of each order's row, in the list's order. */
function readRows(amounts: Element[], pills: Element[], theme: Theme) {
  const root = getComputedStyle(document.documentElement)
  const paid = parseColor(root.getPropertyValue('--amt-paid'))
  // the paid figure is green: in light (round 15) upstream's green-600 step, a step lighter than the healthy green's ink
  // (which sits on green washes), so it still keeps a value of its own beside an OpenAI name; the healthy ink in dark
  const ok = parseColor(root.getPropertyValue('--ok-ink'))
  const white: Rgba = [255, 255, 255, 1]
  if (theme === 'dark') expect(sameColor(paid, ok), '--amt-paid is the ok ink in dark').toBe(true)
  else {
    expect(paid[1] > paid[0] && paid[1] > paid[2], '--amt-paid is green').toBe(true)
    expect(sameColor(paid, ok), '--amt-paid is not the status ink in light').toBe(false)
    expect(contrast(paid, white), '--amt-paid lighter than the status ink').toBeLessThan(contrast(ok, white))
    expect(contrast(paid, white), '--amt-paid on the white card').toBeGreaterThanOrEqual(3.5)
    expect(contrast(paid, white), '--amt-paid not deep').toBeLessThanOrEqual(3.8)
  }
  const floor = theme === 'light' ? 3.45 : 4.5
  expect(amounts).toHaveLength(ORDERS.length)
  amounts.forEach((el, i) => {
    const got = textColor(el)
    expect(sameColor(got, paid), `order ${ORDERS[i].id} (${ORDERS[i].status}) paid`).toBe(PAID[i])
    // On the paper, and on the order list's own paper as measured in Chrome (light 247,252,254 under the space layer).
    if (PAID[i]) for (const bg of [MEASURED_PAPER[theme], ORDER_PAPER[theme]]) expect(contrast(got, bg), `order ${ORDERS[i].id} on ${bg}`).toBeGreaterThanOrEqual(floor)
  })
  // The pill still says what happened to the order: both failures red, whether or not the money came in.
  expect(pills.map((pill) => pill.querySelector('.status-dot')?.className)).toEqual([
    expect.stringContaining('status-dot--ok'),
    expect.stringContaining('status-dot--error'),
    expect.stringContaining('status-dot--error'),
    expect.stringContaining('status-dot--observe')
  ])
}

describe('order lists mark every paid amount (review 9 #4)', () => {
  it.each<Theme>(['light', 'dark'])('%s: the user’s orders', async (theme) => {
    setTheme(theme)
    const w = mount(OrderTable, { props: { orders: ORDERS as never, loading: false }, attachTo: document.body })
    await flushPromises()
    remove = await applyAppStyles({ files: ['components/desk/list/listDesk.css', 'components/payment/payDesk.css'] })
    const amounts = ORDERS.map((o) => w.get(`tr[data-row-id="${o.id}"] .ld-c--end .ld-c__p`).element)
    readRows(amounts, ORDERS.map((o) => w.get(`tr[data-row-id="${o.id}"] .st-pill`).element), theme)
  })

  it.each<Theme>(['light', 'dark'])('%s: the admin’s orders', async (theme) => {
    api.getOrders.mockResolvedValue({ data: { items: ORDERS, total: ORDERS.length } })
    setTheme(theme)
    const shell = { AppLayout: { template: '<main><slot/></main>' }, TablePageLayout: { template: '<div><slot name="table"/></div>' }, PageBar: true, Pagination: true }
    const w = mount(AdminOrdersView, { attachTo: document.body, global: { stubs: { ...shell, ListToolRow: true, OrderDrawer: true, AdminRefundDialog: true } } })
    await flushPromises()
    remove = await applyAppStyles({ files: ['components/desk/list/listDesk.css', 'components/admin/commerceDesk/commerceDesk.css'] })
    const amounts = ORDERS.map((o) => w.get(`tr[data-row-id="${o.id}"] .ld-c--end .ld-c__p`).element)
    readRows(amounts, ORDERS.map((o) => w.get(`tr[data-row-id="${o.id}"] .st-pill`).element), theme)
  })
})
