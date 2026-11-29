import type { StatusDotTone } from '@/components/common/StatusDot.vue'

/**
 * An order's status as the lists read it: the status dot's tone and the label's key (the same reading as the admin
 * orders page), shown as a status pill: done orders green; the ones still moving sky; waiting on someone (paying, a
 * refund asked for or under way) amber; failures red; closed without money neutral with the hollow ring; refunded
 * neutral with the grey dot.
 */
const STATUS: Record<string, { tone: StatusDotTone; key: string }> = {
  PENDING: { tone: 'back', key: 'payment.status.pending' },
  PROCESSING: { tone: 'info', key: 'payment.status.processing' },
  PAID: { tone: 'info', key: 'payment.status.paid' },
  RECHARGING: { tone: 'info', key: 'payment.status.recharging' },
  COMPLETED: { tone: 'ok', key: 'payment.status.completed' },
  EXPIRED: { tone: 'off', key: 'payment.status.expired' },
  CANCELLED: { tone: 'off', key: 'payment.status.cancelled' },
  FAILED: { tone: 'error', key: 'payment.status.failed' },
  REFUND_REQUESTED: { tone: 'back', key: 'payment.status.refund_requested' },
  REFUNDING: { tone: 'back', key: 'payment.status.refunding' },
  REFUND_PENDING: { tone: 'back', key: 'payment.status.refund_pending' },
  REFUNDED: { tone: 'observe', key: 'payment.status.refunded' },
  PARTIALLY_REFUNDED: { tone: 'observe', key: 'payment.status.partially_refunded' },
  REFUND_FAILED: { tone: 'error', key: 'payment.status.refund_failed' }
}

export function orderStatus(status: string): { tone: StatusDotTone; key: string | null } {
  return STATUS[status] ?? { tone: 'observe', key: null }
}

/** Money the order has taken and still holds: its amount reads in the paid green (round 9). */
const HELD = new Set(['PAID', 'RECHARGING', 'COMPLETED', 'REFUND_REQUESTED', 'REFUNDING', 'REFUND_PENDING', 'REFUND_FAILED', 'PARTIALLY_REFUNDED'])

export function orderIsPaid(status: string): boolean {
  return HELD.has(status)
}
