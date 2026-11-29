import { describe, expect, it } from 'vitest'
import { orderAction } from '../orderActions'

const all = { canManage: true, canRefund: true }

describe('orderAction', () => {
  it('offers the one action each state had in the list', () => {
    expect(orderAction('PENDING', all)?.key).toBe('cancel')
    expect(orderAction('FAILED', all, '2026-11-29T10:00:00Z')?.key).toBe('retry')
    expect(orderAction('REFUND_REQUESTED', all)?.key).toBe('approveRefund')
    expect(orderAction('REFUND_FAILED', all)?.key).toBe('retryRefund')
    expect(orderAction('REFUND_PENDING', all)?.key).toBe('queryRefund')
    expect(orderAction('COMPLETED', all)?.key).toBe('refund')
    expect(orderAction('PARTIALLY_REFUNDED', all)?.key).toBe('refund')
    expect(orderAction('EXPIRED', all)).toBeNull()
  })

  it('offers no retry for a failed order that was never paid (the server refuses it)', () => {
    expect(orderAction('FAILED', all)).toBeNull()
    expect(orderAction('FAILED', all, null)).toBeNull()
    expect(orderAction('FAILED', all, '')).toBeNull()
    expect(orderAction('FAILED', all, '2026-11-29T10:00:00Z')?.key).toBe('retry')
  })

  it('keeps cancel to the managers and the rest to the refund right', () => {
    expect(orderAction('PENDING', { canManage: false, canRefund: false })).toBeNull()
    expect(orderAction('PENDING', { canManage: true, canRefund: false })?.key).toBe('cancel')
    expect(orderAction('COMPLETED', { canManage: true, canRefund: false })).toBeNull()
  })
})
