import type { IconName } from '@/components/ui/types'

/** What an admin may do with an order in its state (the orders page's rows and drawer). */
export type OrderActionKey = 'cancel' | 'retry' | 'approveRefund' | 'retryRefund' | 'queryRefund' | 'refund'

export interface OrderAction {
  key: OrderActionKey
  /** The label's key */
  label: string
  icon: IconName
}

/**
 * The one action an order's state offers, as the list had them: a pending order can be cancelled (management right);
 * with the refund right a failed one retried, a refund request approved, a failed refund retried, a pending refund
 * queried, a completed or partly refunded order refunded. A failed order is retried only once it was paid (`paidAt`):
 * the server refuses to retry the fulfilment of an order it never received money for.
 */
export function orderAction(
  status: string,
  rights: { canManage: boolean; canRefund: boolean },
  paidAt?: string | null
): OrderAction | null {
  if (status === 'PENDING') return rights.canManage ? { key: 'cancel', label: 'payment.orders.cancel', icon: 'x' } : null
  if (!rights.canRefund) return null
  switch (status) {
    case 'FAILED':
      return paidAt ? { key: 'retry', label: 'payment.admin.retry', icon: 'refresh' } : null
    case 'REFUND_REQUESTED':
      return { key: 'approveRefund', label: 'payment.admin.approveRefund', icon: 'check' }
    case 'REFUND_FAILED':
      return { key: 'retryRefund', label: 'payment.admin.retryRefund', icon: 'refresh' }
    case 'REFUND_PENDING':
      return { key: 'queryRefund', label: 'payment.admin.queryRefundStatus', icon: 'refresh' }
    case 'COMPLETED':
    case 'PARTIALLY_REFUNDED':
      return { key: 'refund', label: 'payment.admin.refund', icon: 'dollar' }
    default:
      return null
  }
}
