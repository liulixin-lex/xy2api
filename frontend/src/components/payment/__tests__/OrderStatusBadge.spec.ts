import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import OrderStatusBadge from '../OrderStatusBadge.vue'
import { orderStatus } from '../orderStatus'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

describe('order status', () => {
  it('reads each state as a dot tone, quiet for the settled ones', () => {
    expect(orderStatus('COMPLETED')).toEqual({ tone: 'ok', key: 'payment.status.completed', quiet: true })
    expect(orderStatus('PENDING')).toMatchObject({ tone: 'back', quiet: false })
    expect(orderStatus('PROCESSING')).toMatchObject({ tone: 'info', quiet: false })
    expect(orderStatus('FAILED')).toMatchObject({ tone: 'error', quiet: false })
    expect(orderStatus('CANCELLED')).toMatchObject({ tone: 'off', quiet: true })
    expect(orderStatus('REFUNDED')).toMatchObject({ tone: 'observe', quiet: true })
  })

  it('draws the dot and the word, no coloured pill', () => {
    const wrapper = mount(OrderStatusBadge, { props: { status: 'FAILED' } })
    expect(wrapper.find('.status-dot--error').exists()).toBe(true)
    expect(wrapper.text()).toBe('payment.status.failed')
    expect(wrapper.classes()).not.toContain('is-quiet')
    expect(wrapper.classes().some((c) => c.startsWith('bg-') || c.startsWith('rounded'))).toBe(false)
  })

  it('writes an unknown status as it came', () => {
    const wrapper = mount(OrderStatusBadge, { props: { status: 'ON_HOLD' } })
    expect(wrapper.text()).toBe('ON_HOLD')
    expect(wrapper.classes()).toContain('is-quiet')
  })
})
