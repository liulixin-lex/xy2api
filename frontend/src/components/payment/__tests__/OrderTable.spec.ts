import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import OrderTable from '../OrderTable.vue'

/* Batch-4 review item 8: under a subscription's paid amount, its plan's price, never a "credited" amount. */

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const DataTableStub = {
  name: 'DataTable',
  props: { data: Array, columns: Array },
  template: '<div><div v-for="row in data" :key="row.id" data-test="row"><slot name="cell-pay_amount" :row="row" :value="row.pay_amount" /></div></div>',
}

function order(extra: Record<string, unknown>) {
  return {
    id: 1,
    user_id: 9,
    amount: 10,
    pay_amount: 70,
    currency: 'CNY',
    fee_rate: 0,
    payment_type: 'alipay',
    out_trade_no: 'sub2_1',
    status: 'COMPLETED',
    order_type: 'subscription',
    created_at: '2026-04-20T12:00:00Z',
    expires_at: '2026-04-20T12:30:00Z',
    refund_amount: 0,
    ...extra,
  }
}

const mountTable = (orders: unknown[]) => mount(OrderTable, { props: { orders: orders as never, loading: false }, global: { stubs: { DataTable: DataTableStub } } })

describe('OrderTable 实付下的说明', () => {
  it('pins the merchant number and keeps the optional internal ID independent of type', async () => {
    const wrapper = mountTable([order({})])
    const columns = () => wrapper.getComponent(DataTableStub).props('columns') as { key: string; align?: string }[]
    expect(columns().map(c => c.key)).toEqual(['out_trade_no', 'order_type', 'pay_amount', 'payment_type', 'status', 'created_at', 'actions'])
    expect(columns().find(c => c.key === 'pay_amount')?.align).toBe('right')
    await wrapper.setProps({ isVisible: key => key === 'id' })
    expect(columns().map(c => c.key).slice(0, 3)).toEqual(['out_trade_no', 'id', 'pay_amount'])
  })

  it('订阅写方案价格,不写到账金额', () => {
    const note = mountTable([order({})]).find('[data-test="order-paid-note"]').text()
    expect(note).toBe('payment.orders.planPrice $10.00')
  })

  it('余额充值照旧写到账金额', () => {
    const note = mountTable([order({ order_type: 'balance', amount: 12, pay_amount: 80 })]).find('[data-test="order-paid-note"]').text()
    expect(note).toBe('payment.orders.creditedAmount $12.00')
  })
})

/* Round 11: an order's type and its payment method are tags in fixed category colours (utils/categoryTone). */
const TagStub = {
  name: 'DataTable',
  props: { data: Array, columns: Array },
  template: '<div><div v-for="row in data" :key="row.id" data-test="row"><slot name="cell-order_type" :row="row" /><slot name="cell-payment_type" :row="row" :value="row.payment_type" /></div></div>',
}
describe('OrderTable category colours (round 11)', () => {
  it('colours the method by family and the type by kind, the same tone for the same value', () => {
    const wrapper = mount(OrderTable, {
      props: { orders: [order({ id: 1 }), order({ id: 2, order_type: 'balance', payment_type: 'wxpay_direct' }), order({ id: 3, payment_type: 'paypal' })] as never, loading: false },
      global: { stubs: { DataTable: TagStub } },
    })
    expect(wrapper.findAll('[data-test="order-method"]').map((t) => t.attributes('data-cat'))).toEqual(['1', '7', undefined])
    expect(wrapper.findAll('[data-test="order-type"]').map((t) => t.attributes('data-cat'))).toEqual(['2', '3', '2'])
  })
})

