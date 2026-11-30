<template>
  <!-- The table at every width (mobile list plan): the order freezes as the identity; the actions (one to three
       buttons with text) scroll with the row on a phone, where they do not fit its 44px frozen column. -->
  <DataTable
    ref="tableRef"
    :scroll-label="scrollLabel"
    :columns="columns"
    :data="orders"
    :loading="loading"
    row-key="id"
    :sticky-actions-column="!phone"
  >
    <!-- The order: its number and type, then the merchant's trade number (whole, wrapping at any character). -->
    <template #cell-id="{ row }">
      <div class="ld-c" data-test="order-id">
        <span class="ld-c__p pd-order-id"><span class="ld-num ld-c__p--strong">#{{ row.id }}</span><CategoryTag :tone="orderTypeTone(row.order_type)" data-test="order-type">{{ row.order_type === 'subscription' ? t('payment.admin.subscriptionOrder') : t('payment.admin.balanceOrder') }}</CategoryTag></span>
        <!-- The cell keeps its lines (nowrap); the trade number alone wraps, at any character, so the frozen column shows it whole. -->
        <span class="ld-c__s pd-mono whitespace-normal">{{ row.out_trade_no }}</span>
      </div>
    </template>
    <template v-if="showUser" #cell-user_email="{ value, row }">
      <div class="ld-c">
        <span class="ld-c__p">{{ value || row.user_name || '#' + row.user_id }}</span>
        <span v-if="row.user_notes" class="ld-c__s">{{ row.user_notes }}</span>
      </div>
    </template>
    <!-- Paid, right-aligned; then what was credited (with its bonus) and the fee when they differ. -->
    <template #cell-pay_amount="{ value, row }">
      <div class="ld-c ld-c--end">
        <span class="ld-c__p ld-num" :class="{ 'amt-paid': orderIsPaid(row) }">{{ paymentAmountSymbol(row) }}{{ value.toFixed(2) }}</span>
        <span v-if="paidNote(row)" class="ld-c__s ld-num" data-test="order-paid-note">{{ paidNote(row) }}</span>
      </div>
    </template>
    <!-- The method in its family's colour (utils/categoryTone), the same on every page that lists orders -->
    <template #cell-payment_type="{ value }">
      <CategoryTag :tone="paymentMethodTone(value)" data-test="order-method">{{ t(paymentMethodLabelKey(value, showCheckoutMode), value) }}</CategoryTag>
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

<script setup lang="ts">
import { computed, ref } from 'vue'
import CategoryTag from '@/components/common/CategoryTag.vue'
import { orderTypeTone, paymentMethodTone } from '@/utils/categoryTone'
import { useI18n } from 'vue-i18n'
import type { PaymentOrder } from '@/types/payment'
import type { Column } from '@/components/common/types'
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
}>()

const phone = usePhoneViewport()

const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
/** DataTable's scroll box, for the page's paper list (usePaperList). */
defineExpose({ tableWrapperEl: computed(() => tableRef.value?.tableWrapperEl ?? null) })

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
  const cols: Column[] = [{ key: 'id', label: t('payment.orders.orderNo') }]
  if (props.showUser) {
    cols.push({ key: 'user_email', label: t('payment.admin.colUser') })
  }
  cols.push(
    { key: 'pay_amount', label: t('payment.orders.payAmount'), class: 'text-right', headerClass: 'text-right' },
    { key: 'payment_type', label: t('payment.orders.paymentMethod') },
    { key: 'status', label: t('payment.orders.status') },
    { key: 'created_at', label: t('payment.orders.createdAt') },
    { key: 'actions', label: t('common.actions') },
  )
  return cols
})
</script>
