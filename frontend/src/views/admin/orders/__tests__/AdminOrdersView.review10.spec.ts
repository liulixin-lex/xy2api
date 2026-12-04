import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import AdminOrdersView from '../AdminOrdersView.vue'

const api = vi.hoisted(() => ({ getOrders: vi.fn(), getOrder: vi.fn() }))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: api, default: api }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<object>('vue-i18n')),
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join(',')})` : key), locale: ref('en') })
}))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))
enableAutoUnmount(afterEach)

const order = {
  id: 9001, status: 'COMPLETED', user_id: 7, user_email: 'beichen-data-platform-oncall@example.com', amount: 110, pay_amount: 100, bonus_amount: 10,
  fee_rate: 0.6, currency: 'CNY', out_trade_no: 'PAY-1', payment_type: 'alipay', order_type: 'balance', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-02T00:00:00Z'
}
const DataTable = {
  props: ['data', 'columns'],
  template: '<div><div v-for="row in data" :key="row.id"><div data-test="user"><slot name="cell-user_email" :row="row" /></div><div data-test="paid"><slot name="cell-pay_amount" :row="row" /></div></div></div>'
}

// Review 10: the user and the amount cells take a second line (capped, wrapping) rather than widen the table past
// 1440 with the nav; the e-mail breaks before its "@", the credited / bonus / fee facts between them.
describe('orders list cells (review 10)', () => {
  it('wraps email at its domain and keeps the payment breakdown on its own right-aligned line', async () => {
    api.getOrders.mockResolvedValue({ data: { items: [order], total: 1 } })
    const w = mount(AdminOrdersView, {
      global: { stubs: { AppLayout: { template: '<main><slot/></main>' }, TablePageLayout: { template: '<div><slot name="table"/></div>' }, PageBar: true, Pagination: true, ListToolRow: true, OrderDrawer: true, AdminRefundDialog: true, DataTable } }
    })
    await flushPromises()
    const columns = w.getComponent(DataTable).props('columns')
    expect(columns.map((col: { key: string }) => col.key)).toEqual(['id', 'order_type', 'out_trade_no', 'user_email', 'pay_amount', 'payment_type', 'status', 'created_at', 'actions'])
    expect(columns).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'user_email', wrap: 180 }),
      expect.objectContaining({ key: 'pay_amount', align: 'right' }),
      expect.objectContaining({ key: 'actions', align: 'right' })
    ]))
    expect(w.findAll('[data-test="user"] .bt-part').map(part => part.text())).toEqual(['beichen-data-platform-oncall', '@example.com'])
    expect(w.get('[data-test="paid"] .ld-c').classes()).toContain('ld-c--end')
    const facts = w.get('[data-test="order-paid-facts"]')
    expect(facts.classes()).toContain('ord-facts')
    expect(facts.findAll(':scope > span:not(.ld-sep)').map((s) => s.text())).toEqual([
      'admin.ordersDesk.credited($110.00)',
      'admin.ordersDesk.bonus($10.00)',
      'admin.ordersDesk.fee(0.6)'
    ])
    expect(facts.find('wbr').exists()).toBe(false)
  })
})
