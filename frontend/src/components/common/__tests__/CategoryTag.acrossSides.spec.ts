// Round 11 (F0): the same kind is the same colour on the user's pages and the admin's. Each pair of real views below
// is mounted with the same records and compared tag by tag — orders (the user's list, the admin's list and drawer),
// redeem codes (the user's history, the admin's list), usage records (the user's and the admin's table), and
// "subscription" wherever it shows (the model plaza, an order, a redeem code).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'

const api = vi.hoisted(() => ({
  getOrders: vi.fn(),
  getOrder: vi.fn(),
  adminRedeemList: vi.fn(),
  userRedeemHistory: vi.fn()
}))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: api, default: api }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    redeem: { list: api.adminRedeemList, generate: vi.fn(), delete: vi.fn(), batchDelete: vi.fn(), batchUpdate: vi.fn(), exportCodes: vi.fn() },
    groups: { getAll: vi.fn().mockResolvedValue([]) }
  }
}))
vi.mock('@/api', () => ({
  redeemAPI: { redeem: vi.fn(), getHistory: api.userRedeemHistory },
  authAPI: { getPublicSettings: vi.fn().mockResolvedValue({}) }
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ user: { balance: 10, concurrency: 2 }, refreshUser: vi.fn() }) }))
vi.mock('@/stores/subscriptions', () => ({ useSubscriptionStore: () => ({ fetchActiveSubscriptions: vi.fn() }) }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn(), showWarning: vi.fn(), cachedPublicSettings: null }) }))
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => ({ copyToClipboard: vi.fn() }) }))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))
vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<object>('vue-i18n')),
  useI18n: () => ({ t: (key: string, p?: unknown) => (typeof p === 'string' ? `${key}|${p}` : key), locale: ref('en') })
}))

import OrderTable from '@/components/payment/OrderTable.vue'
import AdminOrdersView from '@/views/admin/orders/AdminOrdersView.vue'
import OrderDrawer from '@/views/admin/orders/OrderDrawer.vue'
import UserRedeemView from '@/views/user/RedeemView.vue'
import AdminRedeemView from '@/views/admin/RedeemView.vue'
import UsageTable from '@/components/admin/usage/UsageTable.vue'
import PlazaGroupSection from '@/components/modelPlaza/PlazaGroupSection.vue'
import { PageBarStub } from '@/views/admin/__tests__/accountsViewStubs'
import { CATEGORY_TONES, categoryTone } from '@/utils/categoryTone'

enableAutoUnmount(afterEach)

/** A table that renders each row's cells for the keys these tests read. */
const DataTable = {
  props: ['data', 'columns'],
  template:
    '<div><div v-for="row in data" :key="row.id" data-test="row">' +
    '<slot name="cell-id" :row="row" :value="row.id" /><slot name="cell-payment_type" :row="row" :value="row.payment_type" />' +
    '<slot name="cell-type" :row="row" :value="row.type" /></div></div>'
}
const cats = (w: VueWrapper, selector: string) => w.findAll(selector).map((el) => el.attributes('data-cat'))

describe('orders: the user\'s list and the admin\'s list and drawer', () => {
  const base = { status: 'COMPLETED', user_id: 7, user_email: 'a@example.com', amount: 10, pay_amount: 10, fee_rate: 0, currency: 'CNY', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-02T00:00:00Z', refund_amount: 0 }
  const methods = ['alipay', 'alipay_direct', 'wxpay', 'wxpay_direct', 'stripe', 'stripe_hosted', 'card', 'link', 'airwallex', 'easypay', 'paypal']
  const orders = methods.map((payment_type, i) => ({ ...base, id: i + 1, out_trade_no: `P-${i + 1}`, payment_type, order_type: i % 2 ? 'subscription' : 'balance' }))

  it('tags every payment method and order type in the same colour on both sides', async () => {
    const user = mount(OrderTable, { props: { orders: orders as never, loading: false }, global: { stubs: { DataTable } } })
    api.getOrders.mockResolvedValue({ data: { items: orders, total: orders.length } })
    const admin = mount(AdminOrdersView, {
      global: { stubs: { AppLayout: { template: '<main><slot/></main>' }, TablePageLayout: { template: '<div><slot name="table"/></div>' }, PageBar: true, Pagination: true, ListToolRow: true, OrderDrawer: true, AdminRefundDialog: true, DataTable } }
    })
    await flushPromises()

    const userMethods = cats(user, '[data-test="order-method"]')
    expect(userMethods).toEqual(methods.map((m) => (categoryTone('paymentMethod', m) || undefined)?.toString()))
    expect(cats(admin, '[data-test="order-method"]')).toEqual(userMethods)
    expect(cats(admin, '[data-test="order-type"]')).toEqual(cats(user, '[data-test="order-type"]'))
    // every hue of the map shows up, and the unknown method is the neutral tag on both sides
    expect(new Set(userMethods)).toEqual(new Set([...Object.values(CATEGORY_TONES.paymentMethod).map(String), undefined]))

    for (const order of orders) {
      const drawer = mount(OrderDrawer, { props: { open: true, order: order as never, ids: [order.id], logs: [], loadingLogs: false, action: null, busy: false }, global: { stubs: { UiDrawer: { template: '<div><slot name="sub"/><slot name="head"/><slot/><slot name="foot"/></div>' } } } })
      expect(drawer.get('[data-test="order-drawer-method"]').attributes('data-cat'), order.payment_type).toBe(userMethods[order.id - 1])
      drawer.unmount()
    }
  })
})

describe('redeem codes: the user\'s history and the admin\'s list', () => {
  it('tags each type in the same colour on both sides, an admin adjustment as the code it stands for', async () => {
    const types = ['balance', 'concurrency', 'subscription', 'admin_balance', 'admin_concurrency']
    const rows = types.map((type, i) => ({ id: i + 1, code: `CODE-${i + 1}`, type, value: 1, status: 'used', used_by: null, used_at: '2026-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z', expires_at: null }))
    api.userRedeemHistory.mockResolvedValue({ items: rows, total: rows.length })
    api.adminRedeemList.mockResolvedValue({ items: rows, total: rows.length, page: 1, page_size: 20, pages: 1 })
    const user = mount(UserRedeemView, { global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, Icon: true, DataTable } } })
    const admin = mount(AdminRedeemView, {
      global: { stubs: { AppLayout: { template: '<div><slot /></div>' }, PageBar: PageBarStub, TablePageLayout: { template: '<div><slot name="table" /></div>' }, DataTable, Pagination: true, RedeemDrawer: true, BaseDialog: true, ConfirmDialog: true } }
    })
    await flushPromises()
    const userTags = cats(user, '[data-test="redeem-type"]')
    expect(userTags).toEqual(['3', '1', '2', '3', '1'])
    expect(cats(admin, '[data-test="redeem-type"]')).toEqual(userTags)
  })
})

describe('usage records: the user\'s table and the admin\'s', () => {
  const row = (id: number, request_type: string, billing_mode: string) => ({
    id, request_id: `req-${id}`, model: 'model-a', api_key: { name: 'k' }, group: { name: 'g' }, group_id: 3, request_type, stream: request_type === 'stream', native_compaction_v2: false, billing_mode,
    input_tokens: 1, output_tokens: 1, cache_creation_tokens: 0, cache_read_tokens: 0, cache_creation_5m_tokens: 0, cache_creation_1h_tokens: 0, input_cost: 0, output_cost: 0, cache_creation_cost: 0, cache_read_cost: 0, total_cost: 0, actual_cost: 0, rate_multiplier: 1, first_token_ms: 1, duration_ms: 1, image_count: 0, created_at: '2026-11-29T03:43:04Z'
  })
  const data = [row(1, 'stream', 'token'), row(2, 'ws_v2', 'per_request'), row(3, 'sync', 'image'), row(4, 'live', 'video')]
  const columns = ['stream', 'billing_mode'].map((key) => ({ key, label: key }))
  const table = (viewer: 'user' | 'admin') =>
    mount(UsageTable, { props: { data: data as never, loading: false, columns, viewer, showAccountBilling: false, showUpstreamEndpoint: false }, global: { stubs: { Teleport: true, IpGeoCell: true } } })

  it('tags each request type and billing mode in the same colour on both sides', () => {
    const user = table('user')
    const admin = table('admin')
    expect(cats(user, '.cat-tag')).toEqual(cats(admin, '.cat-tag'))
    // round 14 (the owner: "some capsules are coloured, some are not"): every request type is coloured — stream blue,
    // WebSocket v2 indigo, a plain sync violet, live gold; green is the usual billing mode's, in the column beside
    expect(cats(user, '[data-testid="request-type-badge"]')).toEqual(['1', '6', '2', '3'])
    expect(cats(user, '[data-testid="usage-billing-mode"]')).toEqual(['7', '6', '4', '8'])
  })
})

describe('"subscription" wherever it shows', () => {
  it('is one colour on the model plaza, an order and a redeem code; "exclusive" another', () => {
    const plaza = mount(PlazaGroupSection, {
      props: { group: { id: 1, name: 'g', description: '', platform: 'openai', rate_multiplier: 1, is_exclusive: true, show_exclusive_badge: true, subscription_type: 'subscription', models: [] } as never },
      global: { stubs: { PlazaModelPricingTable: true, PlazaGroupBadge: true, Icon: true } }
    })
    const [exclusive, subscription] = plaza.findAll('.pz-tag')
    expect(subscription.attributes('data-cat')).toBe(String(categoryTone('orderType', 'subscription')))
    expect(subscription.attributes('data-cat')).toBe(String(categoryTone('redeemType', 'subscription')))
    expect(exclusive.attributes('data-cat')).toBe(String(categoryTone('groupExclusive', true)))
    expect(exclusive.attributes('data-cat')).not.toBe(subscription.attributes('data-cat'))
  })
})
