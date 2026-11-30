import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
vi.mock('@/composables/useTableViewport', () => ({ useTableViewport: () => ({ phone: ref(true), desktop: ref(false), coarse: ref(true) }) }))
enableAutoUnmount(afterEach)

const base = { status: 'COMPLETED', user_id: 7, user_email: 'a@example.com', amount: 10, pay_amount: 10, fee_rate: 0, currency: 'CNY', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-02T00:00:00Z', payment_type: 'alipay' }
const orders = [
  { ...base, id: 9000, out_trade_no: 'PAY-DEMO-20261129-000001', order_type: 'balance' },
  { ...base, id: 9002, out_trade_no: 'PAY-DEMO-20261129-000003', order_type: 'subscription' }
]
const DataTable = { props: ['data'], template: '<div><div v-for="row in data" :key="row.id" data-test="row"><slot name="cell-id" :row="row" /></div></div>' }
const stubs = { AppLayout: { template: '<main><slot/></main>' }, TablePageLayout: { template: '<div><slot name="table"/></div>' }, PageBar: true, Pagination: true, ListToolRow: true, OrderDrawer: true, AdminRefundDialog: true, DataTable }

// The integration line's sweep (C4, passed on by the lead): on a 412 phone the frozen column wrote "#9000 · 余额充值" as
// one inline run; the type broke across two lines and its box lay over the number (8 overlaps, light and dark). Now the
// number and the type are two boxes in a wrapping row.
describe('orders on a phone: the frozen number and type (round 11 D1)', () => {
  it('writes the number and the type as the two boxes of one wrapping row, with no separator dot', async () => {
    api.getOrders.mockResolvedValue({ data: { items: orders, total: 2 } })
    const w = mount(AdminOrdersView, { global: { stubs } })
    await flushPromises()
    const ids = w.findAll('[data-test="order-id-phone"]')
    expect(ids).toHaveLength(2)
    for (const [i, id] of ids.entries()) {
      const kids = id.element.children
      expect([...kids].map((k) => k.getAttribute('data-test'))).toEqual(['order-open', 'order-type'])
      expect(kids[0].textContent).toBe(`#${orders[i].id}`)
      expect(id.find('.ld-sep').exists()).toBe(false)
    }
    expect(w.findAll('[data-test="order-type"]').map((t) => t.text())).toEqual(['payment.admin.balanceOrder', 'payment.admin.subscriptionOrder'])
    // The trade number stays whole on the identity's second line.
    expect(w.findAll('.table-identity__secondary').map((s) => s.text())).toEqual(orders.map((o) => o.out_trade_no))
  })

  it('lays the row out as wrapping flex boxes that wrap inside themselves only when a word is wider than the column', () => {
    const text = readFileSync(resolve(__dirname, '../AdminOrdersView.vue'), 'utf8')
    const css = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
    const row = css.match(/\.ord-ph-id \{([^}]*)\}/)![1]
    expect(row).toMatch(/display: flex;/)
    expect(row).toMatch(/flex-wrap: wrap;/)
    const kid = css.match(/\.ord-ph-id > \* \{([^}]*)\}/)![1]
    expect(kid).toMatch(/min-width: 0;/)
    expect(kid).toMatch(/overflow-wrap: anywhere;/)
    expect(css).not.toMatch(/\.ord-ph-id[^{]*\{[^}]*(text-overflow|white-space: nowrap)/)
  })
})
