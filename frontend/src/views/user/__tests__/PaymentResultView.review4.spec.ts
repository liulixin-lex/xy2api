import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

/* Batch-4 review items 3 and 8: the record another order left behind, and a subscription's two amounts. */

const routeState = vi.hoisted(() => ({ query: {} as Record<string, unknown> }))
const pollOrderStatus = vi.hoisted(() => vi.fn())
const verifyOrder = vi.hoisted(() => vi.fn())
const verifyOrderPublic = vi.hoisted(() => vi.fn())
const resolveOrderPublicByResumeToken = vi.hoisted(() => vi.fn())

vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router')
  return { ...actual, useRoute: () => routeState, useRouter: () => ({ push: vi.fn() }) }
})
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, locale: 'en' }) }
})
vi.mock('@/stores/payment', () => ({ usePaymentStore: () => ({ pollOrderStatus }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ refreshUser: vi.fn().mockResolvedValue({}), user: { id: 9 } }) }))
vi.mock('@/api/payment', () => ({ paymentAPI: { verifyOrder, verifyOrderPublic, resolveOrderPublicByResumeToken } }))

import PaymentResultView from '../PaymentResultView.vue'
import { PAYMENT_RECOVERY_STORAGE_KEY } from '@/components/payment/paymentFlow'

function order(id: number, status: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    user_id: 9,
    amount: 88,
    pay_amount: 88,
    fee_rate: 0,
    payment_type: 'alipay',
    out_trade_no: `sub2_order_${id}`,
    status,
    order_type: 'balance',
    created_at: '2026-04-20T12:00:00Z',
    expires_at: '2026-04-20T12:30:00Z',
    refund_amount: 0,
    ...extra,
  }
}

/** A waiting order's recovery record, as the purchase page leaves it. */
function recordFor(id: number) {
  return JSON.stringify({
    orderId: id,
    amount: 50,
    qrCode: '',
    expiresAt: '2099-01-01T00:10:00.000Z',
    paymentType: 'airwallex',
    payUrl: '',
    outTradeNo: `sub2_order_${id}`,
    clientSecret: 'secret',
    intentId: 'int_1',
    currency: 'CNY',
    countryCode: '',
    paymentEnv: 'demo',
    payAmount: 50,
    orderType: 'balance',
    paymentMode: 'redirect',
    resumeToken: `resume-${id}`,
    createdAt: Date.UTC(2099, 0, 1),
  })
}

const mountView = () => mount(PaymentResultView, { global: { stubs: { OrderStatusBadge: true, AmbientBackdrop: true } } })

describe('支付结果页:第四批审查修复', () => {
  beforeEach(() => {
    routeState.query = {}
    vi.clearAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  // 第 3 条
  it('已完成订单 42 的结果页不删待支付订单 84 的恢复记录', async () => {
    window.localStorage.setItem(PAYMENT_RECOVERY_STORAGE_KEY, recordFor(84))
    routeState.query = { order_id: '42' }
    pollOrderStatus.mockResolvedValue(order(42, 'COMPLETED'))
    const wrapper = mountView()
    await flushPromises()

    expect(pollOrderStatus).toHaveBeenCalledWith(42)
    expect(wrapper.text()).toContain('payment.result.success')
    wrapper.unmount()
    expect(window.localStorage.getItem(PAYMENT_RECOVERY_STORAGE_KEY)).toBe(recordFor(84))
  })

  it('轮询途中别的标签页换上了新订单的记录:本单完成时只清自己的,新记录留着', async () => {
    vi.useFakeTimers()
    window.localStorage.setItem(PAYMENT_RECOVERY_STORAGE_KEY, recordFor(42))
    routeState.query = { order_id: '42' }
    pollOrderStatus.mockResolvedValueOnce(order(42, 'PENDING')).mockResolvedValueOnce(order(42, 'COMPLETED'))
    const wrapper = mountView()
    await flushPromises()

    window.localStorage.setItem(PAYMENT_RECOVERY_STORAGE_KEY, recordFor(84))
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(wrapper.text()).toContain('payment.result.success')
    expect(window.localStorage.getItem(PAYMENT_RECOVERY_STORAGE_KEY)).toBe(recordFor(84))
  })

  it('离开页面后才回来的轮询结果不再清理记录', async () => {
    vi.useFakeTimers()
    window.localStorage.setItem(PAYMENT_RECOVERY_STORAGE_KEY, recordFor(42))
    routeState.query = { order_id: '42' }
    let release!: (value: unknown) => void
    pollOrderStatus.mockResolvedValueOnce(order(42, 'PENDING')).mockReturnValueOnce(new Promise((resolve) => { release = resolve }))
    const wrapper = mountView()
    await flushPromises()

    await vi.advanceTimersByTimeAsync(2000)
    wrapper.unmount()
    release(order(42, 'COMPLETED'))
    await flushPromises()
    expect(window.localStorage.getItem(PAYMENT_RECOVERY_STORAGE_KEY)).toBe(recordFor(42))
  })

  it('本单自己的记录在终态时照旧清掉', async () => {
    window.localStorage.setItem(PAYMENT_RECOVERY_STORAGE_KEY, recordFor(42))
    routeState.query = { order_id: '42' }
    pollOrderStatus.mockResolvedValue(order(42, 'COMPLETED'))
    mountView()
    await flushPromises()

    expect(window.localStorage.getItem(PAYMENT_RECOVERY_STORAGE_KEY)).toBeNull()
  })

  // 第 8 条
  it('10 美元的订阅付 70 元:写实付 ¥70.00 和方案价格 $10.00,不写到账金额', async () => {
    routeState.query = { order_id: '42' }
    pollOrderStatus.mockResolvedValue(order(42, 'COMPLETED', { order_type: 'subscription', amount: 10, pay_amount: 70, currency: 'CNY', plan_id: 3 }))
    const wrapper = mountView()
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('¥70.00')
    expect(wrapper.find('[data-testid="result-plan-price"]').text()).toBe('$10.00')
    expect(text).not.toContain('payment.orders.creditedAmount')
    expect(text).not.toContain('¥10.00')
  })

  it('余额充值照旧写到账金额(美元)', async () => {
    routeState.query = { order_id: '42' }
    pollOrderStatus.mockResolvedValue(order(42, 'COMPLETED', { amount: 12, pay_amount: 80, currency: 'CNY' }))
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-testid="result-credited"]').text()).toBe('$12.00')
    expect(wrapper.find('[data-testid="result-plan-price"]').exists()).toBe(false)
  })
})
