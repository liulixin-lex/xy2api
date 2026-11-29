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
  it('订阅写方案价格,不写到账金额', () => {
    const note = mountTable([order({})]).find('[data-test="order-paid-note"]').text()
    expect(note).toBe('payment.orders.planPrice $10.00')
  })

  it('余额充值照旧写到账金额', () => {
    const note = mountTable([order({ order_type: 'balance', amount: 12, pay_amount: 80 })]).find('[data-test="order-paid-note"]').text()
    expect(note).toBe('payment.orders.creditedAmount $12.00')
  })
})
