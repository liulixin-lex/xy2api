<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :title="order ? `#${order.id}` : ''"
    :width="560"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="order" class="ld-muted"><CategoryTag ink kind="orderType" :value="order.order_type">{{ typeLabel }}</CategoryTag><span class="ld-sep">·</span><span class="cd-code__t od-trade" data-test="order-drawer-trade">{{ order.out_trade_no }}</span></span>
    </template>
    <template v-if="order" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 3" data-test="order-drawer-head">
        <div>
          <dt>{{ t('payment.orders.payAmount') }}</dt>
          <dd class="num">{{ paySymbol }}{{ order.pay_amount.toFixed(2) }}</dd>
        </div>
        <div>
          <dt>{{ t('payment.orders.amount') }}</dt>
          <dd class="num">{{ credited }}{{ order.amount.toFixed(2) }}</dd>
        </div>
        <div>
          <dt>{{ t('payment.orders.status') }}</dt>
          <dd><OrderStatusBadge :status="order.status" /></dd>
        </div>
      </dl>
    </template>
    <template #tabs>
      <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('payment.admin.orderDetail')" data-test="order-drawer-tabs" @update:model-value="tab = $event" />
    </template>

    <template v-if="order">
      <div v-if="tab === 'overview'" data-test="order-drawer-overview">
        <section class="dsec">
          <dl class="ld-kv">
            <dt>{{ t('payment.orders.orderNo') }}</dt>
            <dd class="cd-code__t">{{ order.out_trade_no }}</dd>
            <dt>{{ t('admin.ordersDesk.user') }}</dt>
            <dd>{{ userText }}</dd>
            <!-- Round 18 (G1): the user's notes are a fact of their own, not run on after the user. -->
            <template v-if="order.user_notes">
              <dt>{{ t('admin.ordersDesk.notes') }}</dt>
              <dd data-test="order-drawer-notes">{{ order.user_notes }}</dd>
            </template>
            <dt>{{ t('payment.orders.paymentMethod') }}</dt>
            <dd><CategoryTag kind="paymentMethod" :value="order.payment_type" data-test="order-drawer-method">{{ t(paymentMethodLabelKey(order.payment_type, true), order.payment_type) }}</CategoryTag></dd>
            <dt>{{ t('payment.admin.feeRate') }}</dt>
            <dd class="num">{{ order.fee_rate }}%</dd>
            <template v-if="(order.bonus_amount ?? 0) > 0">
              <dt>{{ t('payment.orders.creditedAmount') }}</dt>
              <dd class="num">{{ t('admin.ordersDesk.bonus', { amount: credited + (order.bonus_amount ?? 0).toFixed(2) }) }}</dd>
            </template>
            <dt>{{ t('payment.orders.createdAt') }}</dt>
            <dd class="num">{{ formatOrderDateTime(order.created_at) }}</dd>
            <dt>{{ t('payment.admin.expiresAt') }}</dt>
            <dd class="num">{{ formatOrderDateTime(order.expires_at) }}</dd>
            <template v-if="order.paid_at">
              <dt>{{ t('payment.admin.paidAt') }}</dt>
              <dd class="num">{{ formatOrderDateTime(order.paid_at) }}</dd>
            </template>
            <template v-if="order.refund_amount">
              <dt>{{ t('payment.admin.refundAmount') }}</dt>
              <dd class="num ld-err">{{ credited }}{{ order.refund_amount.toFixed(2) }}</dd>
            </template>
            <template v-if="order.refund_reason">
              <dt>{{ t('payment.admin.refundReason') }}</dt>
              <dd>{{ order.refund_reason }}</dd>
            </template>
          </dl>
        </section>
        <section v-if="order.refund_requested_at" class="dsec" data-test="order-drawer-request">
          <div class="dsec__head">
            <span class="dsec__title">{{ t('payment.admin.refundRequestInfo') }}</span>
          </div>
          <dl class="ld-kv">
            <dt>{{ t('payment.admin.refundRequestedAt') }}</dt>
            <dd class="num">{{ formatOrderDateTime(order.refund_requested_at) }}</dd>
            <dt>{{ t('payment.admin.refundRequestedBy') }}</dt>
            <dd class="num">#{{ order.refund_requested_by }}</dd>
            <dt>{{ t('payment.admin.refundRequestReason') }}</dt>
            <dd>{{ order.refund_request_reason || '—' }}</dd>
          </dl>
        </section>
        <div v-if="action" class="ld-dacts">
          <button type="button" class="btn btn--secondary btn--sm" :disabled="busy" :data-test="`order-drawer-${action.key}`" @click="emit('act', action.key, order)">
            <Icon :name="action.icon" size="sm" :class="{ 'animate-spin': busy && action.key === 'queryRefund' }" />{{ t(action.label) }}
          </button>
        </div>
      </div>

      <section v-else class="dsec" data-test="order-drawer-logs">
        <p v-if="!logs.length" class="ld-dempty">{{ loadingLogs ? t('common.loading') : t('admin.ordersDesk.noLogs') }}</p>
        <ol v-else class="order-logs">
          <li v-for="log in logs" :key="log.id" class="order-logs__row">
            <div class="order-logs__top">
              <span class="order-logs__act">{{ log.action }}</span>
              <span class="ld-num ld-muted">{{ formatOrderDateTime(log.created_at) }}</span>
            </div>
            <p v-if="log.detail" class="order-logs__detail">{{ log.detail }}</p>
            <p v-if="log.operator" class="ld-muted">{{ t('payment.admin.operator') }}: {{ log.operator }}</p>
          </li>
        </ol>
      </section>
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * An order's drawer (batch 3 page guide §1, in place of the order detail dialog): opened from a row, which stays
 * marked; previous / next (K / J) walk the page's rows. The head reads the paid amount, the credited amount and the
 * status. The overview lists the order's facts (and a refund request's), with the one action its state offers; the
 * audit log tab lists the order's log, read with the order when the drawer opens on it.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import OrderStatusBadge from '@/components/payment/OrderStatusBadge.vue'
import { formatOrderDateTime } from '@/components/payment/orderUtils'
import { paymentMethodLabelKey } from '@/components/payment/paymentFlow'
import CategoryTag from '@/components/common/CategoryTag.vue'
import '@/components/admin/commerceDesk/commerceDesk.css'
import { currencySymbol } from '@/components/payment/currency'
import type { PaymentOrder } from '@/types/payment'
import type { OrderAction, OrderActionKey } from './orderActions'

export interface OrderAuditLog {
  id: number
  action: string
  detail: string | null
  operator: string | null
  created_at: string
}
export type AdminOrderRow = PaymentOrder & { user_email?: string; user_name?: string; user_notes?: string }

const props = defineProps<{
  open: boolean
  order: AdminOrderRow | null
  ids: number[]
  logs: OrderAuditLog[]
  loadingLogs: boolean
  action: OrderAction | null
  busy: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  navigate: [id: number]
  act: [key: OrderActionKey, order: AdminOrderRow]
}>()
const { t } = useI18n()

const tab = ref<'overview' | 'logs'>('overview')
const tabOptions = computed(() => [
  { value: 'overview' as const, label: t('admin.ordersDesk.detailTabs.overview') },
  { value: 'logs' as const, label: t('admin.ordersDesk.detailTabs.logs') }
])
const index = computed(() => (props.order ? props.ids.indexOf(props.order.id) : -1))
const go = (step: number) => {
  const next = props.ids[index.value + step]
  if (next !== undefined) emit('navigate', next)
}
const credited = currencySymbol('USD')
const paySymbol = computed(() => currencySymbol(props.order?.currency))
const typeLabel = computed(() => (props.order?.order_type === 'subscription' ? t('payment.admin.subscriptionOrder') : t('payment.admin.balanceOrder')))
const userText = computed(() => {
  const order = props.order
  if (!order) return ''
  return order.user_email || order.user_name || `#${order.user_id}`
})
</script>

<style scoped>
/* The trade number moves to the next line whole on a narrow drawer rather than break inside the number. */
.od-trade {
  display: inline-block;
  max-width: 100%;
}
.order-logs {
  margin: 0;
  padding: 0;
  list-style: none;
}
.order-logs__row {
  padding: 10px 0;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-small);
}
.order-logs__row:last-child {
  border-bottom: 0;
}
.order-logs__top {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
}
.order-logs__act {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.order-logs__detail {
  margin: 4px 0 0;
  color: var(--ink-2);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
