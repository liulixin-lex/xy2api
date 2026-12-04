import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import AdminOrdersView from '../AdminOrdersView.vue'

const api = vi.hoisted(() => ({ getOrders: vi.fn(), getOrder: vi.fn() }))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: api, default: api }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<object>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, locale: ref('zh') })
}))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))
vi.mock('@/composables/useTableViewport', () => ({ usePhoneViewport: () => ref(true), useTableViewport: () => ({ phone: ref(true), desktop: ref(false), coarse: ref(true) }) }))
enableAutoUnmount(afterEach)

const base = { status: 'COMPLETED', user_id: 7, user_email: 'a@example.com', amount: 10, pay_amount: 10, fee_rate: 0, currency: 'CNY', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-02T00:00:00Z', payment_type: 'alipay' }
const orders = [
  { ...base, id: 9000, out_trade_no: 'PAY-DEMO-20261129-000001', order_type: 'balance' },
  { ...base, id: 9002, out_trade_no: 'PAY-DEMO-20261129-000003', order_type: 'subscription' }
]
const DataTable = { props: ['data', 'columns'], template: `<div><div v-for="row in data" :key="row.id" data-test="row"><div v-for="col in columns" :key="col.key" :data-col="col.key"><slot v-if="['id','order_type','out_trade_no'].includes(col.key)" :name="'cell-'+col.key" :row="row" /></div></div></div>` }
const stubs = { AppLayout: { template: '<main><slot/></main>' }, TablePageLayout: { template: '<div><slot name="table"/></div>' }, PageBar: true, Pagination: true, ListToolRow: true, OrderDrawer: true, AdminRefundDialog: true, DataTable }

describe('order identities on a phone', () => {
  it('keeps each full order ID, type and merchant number in its own cell', async () => {
    api.getOrders.mockResolvedValue({ data: { items: orders, total: 2 } })
    const w = mount(AdminOrdersView, { global: { stubs } })
    await flushPromises()
    const rows = w.findAll('[data-test="row"]')
    expect(rows).toHaveLength(orders.length)
    rows.forEach((row, i) => {
      expect(row.get('[data-col="id"]').text()).toBe(`#${orders[i].id}`)
      expect(row.get('[data-col="out_trade_no"]').text()).toBe(orders[i].out_trade_no)
      expect(row.get('[data-col="order_type"]').text()).toBe(i ? 'payment.admin.subscriptionOrder' : 'payment.admin.balanceOrder')
    })
  })
})
