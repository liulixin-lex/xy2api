import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import OrderStatusBadge from '../OrderStatusBadge.vue'
import { orderIsPaid, orderStatus } from '../orderStatus'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

describe('order status', () => {
  it('reads each state as a dot tone', () => {
    expect(orderStatus('COMPLETED')).toEqual({ tone: 'ok', key: 'payment.status.completed' })
    expect(orderStatus('PENDING')).toMatchObject({ tone: 'back' })
    expect(orderStatus('PROCESSING')).toMatchObject({ tone: 'info' })
    expect(orderStatus('FAILED')).toMatchObject({ tone: 'error' })
    expect(orderStatus('CANCELLED')).toMatchObject({ tone: 'off' })
    expect(orderStatus('REFUNDED')).toMatchObject({ tone: 'observe' })
  })

  // Round 9: a status pill (styles/status.css) whose tone comes from the dot inside it
  it('draws a status pill with the dot and the word', () => {
    const wrapper = mount(OrderStatusBadge, { props: { status: 'FAILED' } })
    expect(wrapper.classes()).toContain('st-pill')
    expect(wrapper.find('.st-pill > .status-dot--error').exists()).toBe(true)
    expect(wrapper.text()).toBe('payment.status.failed')
  })

  it('writes an unknown status as it came, on the neutral dot', () => {
    const wrapper = mount(OrderStatusBadge, { props: { status: 'ON_HOLD' } })
    expect(wrapper.text()).toBe('ON_HOLD')
    expect(wrapper.find('.status-dot--observe').exists()).toBe(true)
  })

  it('reads the amount as paid only while the order holds the money', () => {
    expect(['PAID', 'RECHARGING', 'COMPLETED', 'REFUND_REQUESTED', 'PARTIALLY_REFUNDED'].every((status) => orderIsPaid({ status }))).toBe(true)
    expect(['PENDING', 'PROCESSING', 'EXPIRED', 'CANCELLED', 'FAILED', 'REFUNDED', 'ON_HOLD'].some((status) => orderIsPaid({ status }))).toBe(false)
  })
})
