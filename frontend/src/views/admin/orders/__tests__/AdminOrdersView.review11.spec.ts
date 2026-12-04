import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import AdminOrdersView from '../AdminOrdersView.vue'
import OrderDrawer from '../OrderDrawer.vue'

const api = vi.hoisted(() => ({ getOrders: vi.fn(), getOrder: vi.fn() }))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: api, default: api }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<object>('vue-i18n')),
  useI18n: () => ({ t: (key: string, p?: unknown) => (typeof p === 'string' ? `${key}|${p}` : key), locale: ref('en') })
}))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))
enableAutoUnmount(afterEach)

const base = { status: 'COMPLETED', user_id: 7, user_email: 'a@example.com', amount: 10, pay_amount: 10, fee_rate: 0, currency: 'CNY', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-02T00:00:00Z' }
const orders = [
  { ...base, id: 1, out_trade_no: 'P-1', payment_type: 'alipay', order_type: 'balance' },
  { ...base, id: 2, out_trade_no: 'P-2', payment_type: 'wxpay_direct', order_type: 'subscription' },
  { ...base, id: 3, out_trade_no: 'P-3', payment_type: 'stripe', order_type: 'balance' }
]
const DataTable = {
  props: ['data'],
  template: '<div><div v-for="row in data" :key="row.id" data-test="row"><slot name="cell-order_type" :row="row" /><slot name="cell-payment_type" :row="row" /></div></div>'
}

// Review 11 (P3-06, F0): the payment method is a tag in its hue, the order's type a word in its hue, both from the one
// map (utils/categoryTone.ts) the user's orders use too; the drawer repeats both in the same hues.
describe('orders list kinds (review 11)', () => {
  it('tags each payment method and type in its hue', async () => {
    api.getOrders.mockResolvedValue({ data: { items: orders, total: 3 } })
    const w = mount(AdminOrdersView, {
      global: { stubs: { AppLayout: { template: '<main><slot/></main>' }, TablePageLayout: { template: '<div><slot name="table"/></div>' }, PageBar: true, Pagination: true, ListToolRow: true, OrderDrawer: true, AdminRefundDialog: true, DataTable } }
    })
    await flushPromises()
    const methods = w.findAll('[data-test="order-method"]')
    expect(methods.map((m) => m.classes())).toEqual(Array(3).fill(['cat-tag']))
    expect(methods.map((m) => m.attributes('data-cat'))).toEqual(['1', '7', '6'])
    const types = w.findAll('[data-test="order-type"]')
    expect(types.map((m) => m.attributes('data-cat'))).toEqual(['3', '2', '3'])
    expect(types[0].classes()).toEqual(['cat-ink'])
  })

  it('repeats the method in its hue in the drawer', () => {
    const w = mount(OrderDrawer, { props: { open: true, order: orders[1] as never, ids: [2], logs: [], loadingLogs: false, action: null, busy: false }, global: { stubs: { UiDrawer: { template: '<div><slot name="head"/><slot/><slot name="foot"/></div>' } } } })
    expect(w.get('[data-test="order-drawer-method"]').attributes('data-cat')).toBe('7')
  })
})
