import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import UserOrdersView from '../UserOrdersView.vue'
import OrderTable from '@/components/payment/OrderTable.vue'
import Pagination from '@/components/common/Pagination.vue'

const api = vi.hoisted(() => ({ getMyOrders: vi.fn(), getRefundEligibleProviders: vi.fn() }))
vi.mock('@/api/payment', () => ({ paymentAPI: api }))
vi.mock('@/stores', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('vue-i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('vue-i18n')>(),
  useI18n: () => ({ t: (key: string) => key })
}))
enableAutoUnmount(afterEach)

type Answer = { data: { items: Array<{ id: number; status: string }>; total: number } }

function deferred() {
  let resolve!: (value: Answer) => void
  const promise = new Promise<Answer>((r) => { resolve = r })
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
  api.getRefundEligibleProviders.mockResolvedValue({ data: { provider_instance_ids: [] } })
})

async function openOrders() {
  api.getMyOrders.mockResolvedValueOnce({ data: { items: [{ id: 1, status: 'COMPLETED' }], total: 1 } })
  const wrapper = mount(UserOrdersView, {
    global: { stubs: {
      AppLayout: { template: '<div><slot /></div>' },
      PageBar: { template: '<div><slot name="filters" /><slot name="actions" /></div>' },
      OrderTable: true, BaseDialog: true, Icon: true, Pagination: true, teleport: true
    } }
  })
  await flushPromises()
  return wrapper
}

describe('UserOrdersView · answers that arrive out of order', () => {
  it('shows the rows and total of the last chosen status even when an earlier answer lands last', async () => {
    const wrapper = await openOrders()
    const pending = deferred()
    const completed = deferred()
    api.getMyOrders.mockImplementationOnce(() => pending.promise).mockImplementationOnce(() => completed.promise)

    await wrapper.get('[data-test="orders-status-seg"] [data-value="PENDING"]').trigger('click')
    await wrapper.get('[data-test="orders-status-seg"] [data-value="COMPLETED"]').trigger('click')

    completed.resolve({ data: { items: [{ id: 22, status: 'COMPLETED' }], total: 1 } })
    await flushPromises()
    pending.resolve({ data: { items: [{ id: 11, status: 'PENDING' }], total: 7 } })
    await flushPromises()

    expect(wrapper.get('[data-test="orders-chip"]').text()).toContain('payment.status.completed')
    expect(wrapper.getComponent(OrderTable).props('orders')).toEqual([{ id: 22, status: 'COMPLETED' }])
    expect(wrapper.getComponent(Pagination).props('total')).toBe(1)
    expect(wrapper.getComponent(OrderTable).props('loading')).toBe(false)
  })

  it('keeps the rows of the page asked for last when two page answers cross', async () => {
    const wrapper = await openOrders()
    const second = deferred()
    const third = deferred()
    api.getMyOrders.mockImplementationOnce(() => second.promise).mockImplementationOnce(() => third.promise)

    wrapper.getComponent(Pagination).vm.$emit('update:page', 2)
    wrapper.getComponent(Pagination).vm.$emit('update:page', 3)
    // The newer page is still loading while the older one answers: the table keeps waiting for it.
    second.resolve({ data: { items: [{ id: 2, status: 'COMPLETED' }], total: 60 } })
    await flushPromises()
    expect(wrapper.getComponent(OrderTable).props('loading')).toBe(true)

    third.resolve({ data: { items: [{ id: 3, status: 'COMPLETED' }], total: 61 } })
    await flushPromises()
    expect(wrapper.getComponent(Pagination).props('page')).toBe(3)
    expect(wrapper.getComponent(OrderTable).props('orders')).toEqual([{ id: 3, status: 'COMPLETED' }])
    expect(wrapper.getComponent(Pagination).props('total')).toBe(61)
    expect(wrapper.getComponent(OrderTable).props('loading')).toBe(false)
  })
})
