<template>
  <!-- The table at every width (mobile list plan): the order freezes as the identity; the actions (one to three
       buttons with text) scroll with the row on a phone, where they do not fit its 44px frozen column. -->
  <DataTable
    ref="tableRef"
    class="order-table"
    :scroll-label="scrollLabel"
    :columns="columns"
    :data="orders"
    :loading="loading"
    row-key="id"
    :sticky-actions-column="!phone"
  >
    <template #cell-id="{ row }">
      <span class="ld-num" data-test="order-id">#{{ row.id }}</span>
    </template>
    <!-- The order number, the id (optional) and the type in columns of their own. -->
    <template #cell-out_trade_no="{ row }">
      <BreakText :text="row.out_trade_no" kind="slug" class="order-trade pd-mono ld-c__p--strong" data-test="order-trade" />
    </template>
    <template #cell-order_type="{ row }">
      <CategoryTag kind="orderType" :value="row.order_type" data-test="order-type">{{ typeLabel(row) }}</CategoryTag>
    </template>
    <template v-if="showUser" #cell-user_email="{ value, row }">
      <BreakText v-if="value" :text="value" kind="email" />
      <span v-else>{{ row.user_name || '#' + row.user_id }}</span>
    </template>
    <template v-if="showUser" #cell-user_notes="{ row }">
      <BreakText v-if="row.user_notes" :text="row.user_notes" />
      <CellEmpty v-else />
    </template>
    <!-- Paid, right-aligned; then what was credited (with its bonus) and the fee when they differ. -->
    <template #cell-pay_amount="{ value, row }">
      <div class="ld-c ld-c--end">
        <span class="ld-c__p ld-num" :class="{ 'amt-paid': orderIsPaid(row) }">{{ paymentAmountSymbol(row) }}{{ value.toFixed(2) }}</span>
        <span v-if="paidNote(row)" class="ld-c__s ld-num" data-test="order-paid-note">{{ paidNote(row) }}</span>
      </div>
    </template>
    <!-- The method in its family's colour (utils/categoryTone.ts), the same on every page that lists orders -->
    <template #cell-payment_type="{ value }">
      <CategoryTag kind="paymentMethod" :value="value" data-test="order-method">{{ t(paymentMethodLabelKey(value, showCheckoutMode), value) }}</CategoryTag>
    </template>
    <template #cell-status="{ value }">
      <OrderStatusBadge :status="value" />
    </template>
    <template #cell-created_at="{ value }">
      <span class="ld-num ld-muted">{{ formatListDateTime(value) }}</span>
    </template>
    <template #cell-actions="{ row }">
      <slot name="actions" :row="row" />
    </template>
    <template #empty>
      <p class="tbl-empty">{{ t('payment.orders.empty') }}</p>
    </template>
  </DataTable>
</template>

<script lang="ts">
/** The optional columns (the id and the type, listed in the page's column settings) hidden until shown: the id. */
export const ORDER_DEFAULT_HIDDEN: readonly string[] = ['id']
</script>

<script setup lang="ts">
import { computed, ref } from 'vue'
import CategoryTag from '@/components/common/CategoryTag.vue'
import { useI18n } from 'vue-i18n'
import type { PaymentOrder } from '@/types/payment'
import type { Column } from '@/components/common/types'
import CellEmpty from '@/components/common/CellEmpty.vue'
import BreakText from '@/components/common/BreakText.vue'
import DataTable from '@/components/common/DataTable.vue'
import { usePhoneViewport } from '@/composables/useTableViewport'
import { formatListDateTime } from '@/utils/format'
import OrderStatusBadge from '@/components/payment/OrderStatusBadge.vue'
import { orderIsPaid } from '@/components/payment/orderStatus'
import { currencySymbol } from '@/components/payment/currency'
import { paymentMethodLabelKey } from '@/components/payment/paymentFlow'
import '@/components/desk/list/listDesk.css'
import './payDesk.css'

const { t } = useI18n()

const props = defineProps<{
  orders: PaymentOrder[]
  loading: boolean
  showUser?: boolean
  showCheckoutMode?: boolean
  /** Names the table's scroll area (the page's title). */
  scrollLabel?: string
  /** The page supplies its saved column selection. */
  isVisible?: (key: string) => boolean
}>()

const typeLabel = (order: PaymentOrder) => (order.order_type === 'subscription' ? t('payment.admin.subscriptionOrder') : t('payment.admin.balanceOrder'))

const phone = usePhoneViewport()

const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
/** DataTable's scroll box, for the page's paper list (usePaperList); the shown columns are exposed below. */
const tableWrapperEl = computed(() => tableRef.value?.tableWrapperEl ?? null)

const creditedAmountSymbol = currencySymbol('USD')

function paymentAmountSymbol(order: PaymentOrder): string {
  return currencySymbol(order.currency)
}

/**
 * Under the paid amount, when it differs: for a top-up what was credited (and its bonus), for a subscription its plan's
 * price (in the plans' unit, dollars; a subscription credits no balance). Then the fee.
 */
function paidNote(order: PaymentOrder): string {
  const parts: string[] = []
  const bonus = order.bonus_amount ?? 0
  if (order.order_type === 'subscription') {
    if (order.amount !== order.pay_amount) parts.push(`${t('payment.orders.planPrice')} ${creditedAmountSymbol}${order.amount.toFixed(2)}`)
  } else if (order.amount !== order.pay_amount || bonus > 0) {
    parts.push(`${t('payment.orders.creditedAmount')} ${creditedAmountSymbol}${order.amount.toFixed(2)}`)
    if (bonus > 0) parts.push(t('payment.orders.bonusIncluded', { amount: creditedAmountSymbol + bonus.toFixed(2) }))
  }
  if (order.fee_rate > 0) parts.push(`${t('payment.orders.fee')} ${order.fee_rate}%`)
  return parts.join(' · ')
}

const columns = computed((): Column[] => {
  const shown = (key: string) => props.isVisible?.(key) ?? !ORDER_DEFAULT_HIDDEN.includes(key)
  const cols: Column[] = [{ key: 'out_trade_no', label: t('payment.orders.orderNo'), wrap: phone.value ? 192 : undefined }]
  if (shown('id')) cols.push({ key: 'id', label: t('payment.orders.orderId') })
  if (shown('order_type')) cols.push({ key: 'order_type', label: t('payment.admin.orderType') })
  if (props.showUser) {
    cols.push({ key: 'user_email', label: t('payment.admin.colUser'), wrap: 180 })
    if (props.isVisible?.('user_notes')) cols.push({ key: 'user_notes', label: t('admin.ordersDesk.notes'), wrap: 200 })
  }
  cols.push(
    { key: 'pay_amount', label: t('payment.orders.payAmount'), align: 'right' },
    { key: 'payment_type', label: t('payment.orders.paymentMethod') },
    { key: 'status', label: t('payment.orders.status') },
    { key: 'created_at', label: t('payment.orders.createdAt') },
    { key: 'actions', label: t('common.actions'), align: 'left', headerClass: 'order-actions-heading' },
  )
  return cols
})

/** DataTable's scroll box and the shown columns (their keys tell another set apart), for the page's paper list (usePaperList). */
defineExpose({ tableWrapperEl, columns })
</script>

<style scoped>
:deep(.order-actions-heading > div) { padding-inline-start: 8px; }
</style>

<style scoped>
@media (max-width: 767px) {
  .order-table.dt-layout-table { --table-identity-width: clamp(154px, 47vw, 200px); }
  .order-trade :deep(.bt-seg) {
    display: inline-block;
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
</style>
