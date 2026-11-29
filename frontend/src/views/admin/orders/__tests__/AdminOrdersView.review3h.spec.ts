import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import AdminOrdersView from '../AdminOrdersView.vue'
import AdminPaymentDashboardView from '../AdminPaymentDashboardView.vue'
import OrderDrawer from '../OrderDrawer.vue'
import AdminRefundDialog from '@/components/admin/payment/AdminRefundDialog.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'

const api = vi.hoisted(() => ({ getDashboard: vi.fn(), getOrders: vi.fn(), getOrder: vi.fn(), refundOrder: vi.fn(), cancelOrder: vi.fn(), retryRecharge: vi.fn(), queryRefund: vi.fn() }))
vi.mock('@/api/admin/payment', () => ({ adminPaymentAPI: api, default: api }))
vi.mock('vue-i18n', async () => ({ ...(await vi.importActual<object>('vue-i18n')), useI18n: () => ({ t: (key: string) => key, locale: ref('en') }) }))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: ref(true), has: () => true }) }))
enableAutoUnmount(afterEach)

const row = (id: number, status = 'COMPLETED') => ({ id, status, user_id: id, amount: 50, pay_amount: 50, fee_rate: 0, out_trade_no: `T${id}`, payment_type: 'stripe', order_type: 'balance', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-02T00:00:00Z' })
const page = (...items: ReturnType<typeof row>[]) => ({ data: { items, total: items.length } })
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const shell = { AppLayout: { template: '<main><slot/></main>' }, TablePageLayout: { template: '<div><slot name="table"/></div>' }, PageBar: true, Pagination: true }
const stubDataTable = { props: ['data'], emits: ['row-click'], template: '<div><span v-for="item in data" :key="item.id"><span class="row" @click="$emit(\'row-click\', item)">{{ item.id }}</span><slot name="cell-actions" :row="item"/></span></div>' }
const mountOrders = (stubs: Record<string, unknown> = {}) =>
  mount(AdminOrdersView, {
    attachTo: document.body,
    global: { stubs: { ...shell, ListToolRow: { template: '<div><slot/></div>' }, DataTable: stubDataTable, OrderDrawer: true, BaseDialog: { template: '<div><slot/><slot name="footer"/></div>' }, ...stubs } }
  })

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset())
})

describe('orders page (3H review fixes)', () => {
  it('3H-1 #1 refunds the order the admin picked even when an earlier detail answer arrives late', async () => {
    api.getOrders.mockResolvedValue(page(row(41), row(82)))
    const detail41 = deferred<unknown>()
    api.getOrder.mockImplementationOnce(() => detail41.promise)
    api.refundOrder.mockResolvedValue({ data: { success: true } })
    const w = mountOrders()
    await flushPromises()
    await w.findAll('.row')[0].trigger('click')
    w.getComponent(OrderDrawer).vm.$emit('update:open', false)
    await flushPromises()
    await w.findAll('[data-test="order-refund"]')[1].trigger('click')
    await flushPromises()
    detail41.resolve({ data: { order: row(41) } })
    await flushPromises()
    const dialog = w.getComponent(AdminRefundDialog)
    expect(dialog.props('order')?.id).toBe(82)
    expect(dialog.get('[data-test="refund-order"]').text()).toContain('#82')
    await dialog.get('#refund-amount').setValue('5')
    await dialog.get('#refund-reason').setValue('review')
    await dialog.get('form').trigger('submit')
    await flushPromises()
    expect(api.refundOrder).toHaveBeenCalledTimes(1)
    expect(api.refundOrder.mock.calls[0][0]).toBe(82)
    expect(api.refundOrder.mock.calls[0][1]).toMatchObject({ amount: 5, reason: 'review' })
  })

  it('3H-1 #1 keeps the refund target while the drawer stays open on another order', async () => {
    api.getOrders.mockResolvedValue(page(row(41), row(82)))
    const detail41 = deferred<unknown>()
    api.getOrder.mockImplementationOnce(() => detail41.promise)
    api.refundOrder.mockResolvedValue({ data: { success: true } })
    const w = mountOrders()
    await flushPromises()
    await w.findAll('.row')[0].trigger('click')
    await w.findAll('[data-test="order-refund"]')[1].trigger('click')
    detail41.resolve({ data: { order: { ...row(41), amount: 30 } } })
    await flushPromises()
    expect(w.getComponent(OrderDrawer).props('order')?.id).toBe(41)
    expect(w.getComponent(AdminRefundDialog).props('order')?.id).toBe(82)
    const dialog = w.getComponent(AdminRefundDialog)
    await dialog.get('#refund-reason').setValue('review')
    await dialog.get('form').trigger('submit')
    await flushPromises()
    expect(api.refundOrder.mock.calls[0][0]).toBe(82)
    expect(api.refundOrder.mock.calls[0][1].amount).toBe(50)
  })

  it('3H-1 #11 reads the order again after a cancel: the drawer drops the cancel action', async () => {
    api.getOrders.mockResolvedValueOnce(page(row(41, 'PENDING'))).mockResolvedValue(page(row(41, 'CANCELLED')))
    api.getOrder.mockResolvedValueOnce({ data: { order: row(41, 'PENDING') } }).mockResolvedValue({ data: { order: row(41, 'CANCELLED') } })
    api.cancelOrder.mockResolvedValue({})
    const w = mountOrders()
    await flushPromises()
    await w.get('.row').trigger('click')
    await flushPromises()
    const drawer = w.getComponent(OrderDrawer)
    expect(drawer.props('action')?.key).toBe('cancel')
    drawer.vm.$emit('act', 'cancel', drawer.props('order'))
    await flushPromises()
    expect(drawer.props('order')?.status).toBe('CANCELLED')
    expect(drawer.props('action')).toBeNull()
    expect(w.find('[data-test="order-cancel"]').exists()).toBe(false)
    expect(api.cancelOrder).toHaveBeenCalledTimes(1)
  })

  it('3H-1 #11 disables the order\'s action while its write is in flight', async () => {
    api.getOrders.mockResolvedValue(page(row(41, 'PENDING')))
    api.getOrder.mockResolvedValue({ data: { order: row(41, 'PENDING') } })
    const cancel = deferred<unknown>()
    api.cancelOrder.mockImplementation(() => cancel.promise)
    const w = mountOrders()
    await flushPromises()
    await w.get('.row').trigger('click')
    await flushPromises()
    const drawer = w.getComponent(OrderDrawer)
    drawer.vm.$emit('act', 'cancel', drawer.props('order'))
    await flushPromises()
    expect(drawer.props('busy')).toBe(true)
    expect((w.get('[data-test="order-cancel"]').element as HTMLButtonElement).disabled).toBe(true)
    drawer.vm.$emit('act', 'cancel', drawer.props('order'))
    await w.get('[data-test="order-cancel"]').trigger('click')
    cancel.resolve({})
    await flushPromises()
    expect(api.cancelOrder).toHaveBeenCalledTimes(1)
  })

  it('3H-1 #12 a late list answer for an older filter does not replace the latest one', async () => {
    const older = deferred<unknown>()
    api.getOrders
      .mockResolvedValueOnce(page(row(1)))
      .mockImplementationOnce(() => older.promise)
      .mockResolvedValueOnce(page(row(3)))
    const w = mountOrders()
    await flushPromises()
    const seg = w.getComponent(UiSegmented)
    seg.vm.$emit('update:modelValue', 'balance')
    seg.vm.$emit('update:modelValue', 'subscription')
    await flushPromises()
    older.resolve(page(row(2)))
    await flushPromises()
    expect(api.getOrders.mock.calls[2][0]).toMatchObject({ order_type: 'subscription' })
    expect(w.findAll('.row').map((r) => r.text())).toEqual(['3'])
  })

  it('3H-1 #16 every order, a closed one too, has a focusable details button on its number', async () => {
    api.getOrders.mockResolvedValue(page(row(99, 'CANCELLED')))
    api.getOrder.mockResolvedValue({ data: { order: row(99, 'CANCELLED') } })
    const w = mount(AdminOrdersView, { attachTo: document.body, global: { stubs: { ...shell, ListToolRow: true, OrderDrawer: true, AdminRefundDialog: true } } })
    await flushPromises()
    const open = w.get('tr[data-row-id="99"] [data-test="order-open"]')
    expect(open.element.tagName).toBe('BUTTON')
    expect((open.element as HTMLButtonElement).tabIndex).toBe(0)
    ;(open.element as HTMLButtonElement).focus()
    expect(document.activeElement).toBe(open.element)
    await open.trigger('click')
    await flushPromises()
    expect(api.getOrder).toHaveBeenCalledTimes(1)
    expect(api.getOrder).toHaveBeenCalledWith(99)
    expect(w.getComponent(OrderDrawer).props('open')).toBe(true)
  })
})

describe('payment dashboard (3H review fixes)', () => {
  it('3H-1 #12 a late answer for the earlier period does not land under the new period', async () => {
    const result = (n: number) => ({ data: { today_amount: { USD: 1 }, total_amount: { USD: n }, avg_amount: { USD: 1 }, today_count: 1, total_count: n, daily_series: [], payment_methods: [], top_users: {} } })
    const first = deferred<unknown>()
    api.getDashboard.mockImplementationOnce(() => first.promise).mockResolvedValueOnce(result(7))
    const w = mount(AdminPaymentDashboardView, { global: { stubs: { AppLayout: { template: '<main><slot/></main>' }, PageBar: { template: '<div><slot name="scope"/><slot name="actions"/></div>' }, UiPaper: { template: '<main><slot/></main>' }, KpiBand: true, AreaChart: true } } })
    await flushPromises()
    const seg = w.getComponent(UiSegmented)
    seg.vm.$emit('update:modelValue', 7)
    await flushPromises()
    first.resolve(result(30))
    await flushPromises()
    expect(api.getDashboard.mock.calls.map((c) => c[0])).toEqual([30, 7])
    expect(w.getComponent({ name: 'KpiBand' }).props('values').revenue).toBe(7)
  })
})
