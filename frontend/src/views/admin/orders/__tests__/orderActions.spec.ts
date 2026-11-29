import { describe, expect, it } from 'vitest'
import { orderAction } from '../orderActions'
import { orderStatus } from '@/components/admin/commerceDesk/orderStatus'

const all = { canManage: true, canRefund: true }

describe('orderAction', () => {
  it('offers the one action each state had in the list', () => {
    expect(orderAction('PENDING', all)?.key).toBe('cancel')
    expect(orderAction('FAILED', all)?.key).toBe('retry')
    expect(orderAction('REFUND_REQUESTED', all)?.key).toBe('approveRefund')
    expect(orderAction('REFUND_FAILED', all)?.key).toBe('retryRefund')
    expect(orderAction('REFUND_PENDING', all)?.key).toBe('queryRefund')
    expect(orderAction('COMPLETED', all)?.key).toBe('refund')
    expect(orderAction('PARTIALLY_REFUNDED', all)?.key).toBe('refund')
    expect(orderAction('EXPIRED', all)).toBeNull()
  })

  it('keeps cancel to the managers and the rest to the refund right', () => {
    expect(orderAction('PENDING', { canManage: false, canRefund: false })).toBeNull()
    expect(orderAction('PENDING', { canManage: true, canRefund: false })?.key).toBe('cancel')
    expect(orderAction('COMPLETED', { canManage: true, canRefund: false })).toBeNull()
  })
})

describe('orderStatus', () => {
  it('reads done quiet, waiting amber, failures red', () => {
    expect(orderStatus('COMPLETED')).toMatchObject({ tone: 'ok', quiet: true, key: 'payment.status.completed' })
    expect(orderStatus('REFUND_REQUESTED')).toMatchObject({ tone: 'back', quiet: false })
    expect(orderStatus('REFUND_FAILED')).toMatchObject({ tone: 'error', quiet: false })
    expect(orderStatus('SOMETHING_NEW')).toMatchObject({ key: null })
  })
})
