import type { StatusDotTone } from '@/components/common/StatusDot.vue'

/**
 * An order's status as the lists read it: the status dot's tone and the label's key (the same reading as the admin
 * orders page). Done orders read quiet (the green dot, secondary ink); the ones still moving take the blue; waiting on
 * someone (paying, a refund asked for or under way) the amber; failures the red; closed without money the hollow
 * ring; refunded the grey dot.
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

export function orderStatus(status: string): { tone: StatusDotTone; key: string | null; quiet: boolean } {
  const entry = STATUS[status]
  if (!entry) return { tone: 'observe', key: null, quiet: true }
  return { ...entry, quiet: entry.tone === 'ok' || entry.tone === 'off' || entry.tone === 'observe' }
}
