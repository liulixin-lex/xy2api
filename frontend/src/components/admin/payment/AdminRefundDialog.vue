<template>
  <BaseDialog
    :show="show"
    :title="t('payment.admin.refundOrder')"
    width="normal"
    @close="emit('cancel')"
  >
    <form id="refund-form" ref="formRef" class="fd space-y-5" novalidate @submit.prevent="handleSubmit">
      <!-- The order: its number, what was credited and paid, what was refunded already. -->
      <div class="fd-facts" data-test="refund-order">
        <span><span class="fd-facts__k">{{ t('payment.orders.orderId') }}</span><span class="fd-facts__v">#{{ order?.id }}</span></span>
        <span><span class="fd-facts__k">{{ t('payment.orders.creditedAmount') }}</span><span class="fd-facts__v">{{ creditedAmountSymbol }}{{ order?.amount?.toFixed(2) }}</span></span>
        <span><span class="fd-facts__k">{{ t('payment.orders.payAmount') }}</span><span class="fd-facts__v">{{ paymentAmountSymbol }}{{ order?.pay_amount?.toFixed(2) }}</span></span>
        <span v-if="actuallyRefunded > 0"><span class="fd-facts__k">{{ t('payment.admin.alreadyRefunded') }}</span><span class="fd-facts__v ld-err">{{ creditedAmountSymbol }}{{ actuallyRefunded.toFixed(2) }}</span></span>
      </div>

      <!-- A refund the user asked for: when and why. -->
      <div class="fd-row" v-if="order?.refund_requested_at || order?.refund_request_reason" data-field="request">
        <label class="input-label">{{ t('payment.admin.refundRequestInfo') }}</label>
        <dl class="refund-request">
          <template v-if="order?.refund_requested_at">
            <dt>{{ t('payment.admin.refundRequestedAt') }}</dt>
            <dd class="num">{{ formatDateTime(order.refund_requested_at) }}</dd>
          </template>
          <template v-if="order?.refund_request_reason">
            <dt>{{ t('payment.admin.refundRequestReason') }}</dt>
            <dd>{{ order.refund_request_reason }}</dd>
          </template>
        </dl>
      </div>

      <div class="fd-row" data-field="deduct">
        <label class="input-label" for="deduct-balance">{{ t('payment.admin.deductBalance') }}</label>
        <div>
          <label class="refund-check">
            <input id="deduct-balance" v-model="form.deduct_balance" type="checkbox" class="ld-check" />
            <span>{{ t('payment.admin.deductBalanceHint') }}</span>
          </label>
          <div v-if="form.deduct_balance && userBalance != null" class="fd-facts mt-2">
            <span><span class="fd-facts__k">{{ t('payment.admin.userBalance') }}</span><span class="fd-facts__v">{{ creditedAmountSymbol }}{{ userBalance.toFixed(2) }}</span></span>
            <span><span class="fd-facts__k">{{ t('payment.admin.orderAmount') }}</span><span class="fd-facts__v">{{ creditedAmountSymbol }}{{ order?.amount?.toFixed(2) }}</span></span>
          </div>
          <p v-if="form.deduct_balance && balanceInsufficient" class="refund-note"><StatusDot tone="back" /><span>{{ t('payment.admin.insufficientBalance') }}</span></p>
          <p v-if="!form.deduct_balance" class="refund-note"><StatusDot tone="info" /><span>{{ t('payment.admin.noDeduction') }}</span></p>
        </div>
      </div>

      <div class="fd-row" data-field="amount">
        <label class="input-label" for="refund-amount">{{ t('payment.admin.refundAmount') }}</label>
        <div>
          <div class="refund-amount">
            <span class="refund-amount__sym">{{ creditedAmountSymbol }}</span>
            <input id="refund-amount" v-model.number="form.amount" type="number" step="0.01" min="0.01" :max="maxRefundable" class="input fd-num" />
          </div>
          <FormIssueText v-if="issues.text('amount')" :issues="issues" field="amount" />
          <p v-else class="input-hint num">{{ t('payment.admin.maxRefundable') }}: {{ creditedAmountSymbol }}{{ maxRefundable.toFixed(2) }}</p>
        </div>
      </div>

      <div class="fd-row" data-field="reason">
        <label class="input-label" for="refund-reason">{{ t('payment.admin.refundReason') }}</label>
        <div>
          <textarea id="refund-reason" v-model="form.reason" rows="3" class="input" :placeholder="t('payment.admin.refundReasonPlaceholder')"></textarea>
          <FormIssueText :issues="issues" field="reason" />
        </div>
      </div>

      <p v-if="warning" class="refund-note" role="status"><StatusDot tone="back" /><span>{{ warning }}</span></p>

      <div class="fd-row" v-if="requireForce" data-field="force">
        <label class="input-label" for="force-refund">{{ t('payment.admin.forceRefund') }}</label>
        <div>
          <label class="refund-check">
            <input id="force-refund" v-model="form.force" type="checkbox" class="ld-check" />
            <span class="ld-err">{{ t('payment.admin.forceRefund') }}</span>
          </label>
          <FormIssueText :issues="issues" field="force" />
        </div>
      </div>
    </form>

    <template #footer>
      <div class="fd-foot">
        <button type="button" class="btn btn--secondary" @click="emit('cancel')">
          {{ t('common.cancel') }}
        </button>
        <button type="submit" form="refund-form" :disabled="submitting || form.amount <= 0 || (requireForce && !form.force)" class="btn btn--danger" data-test="refund-submit">
          {{ submitting ? t('common.processing') : t('payment.admin.confirmRefund') }}
        </button>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { reactive, computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import { useFormIssues } from '@/composables/useFormIssues'
import FormIssueText from '@/components/desk/list/FormIssueText.vue'
import '@/components/desk/list/listDesk.css'
import '@/components/desk/list/formDialog.css'
import '@/components/admin/commerceDesk/commerceDesk.css'
import type { PaymentOrder } from '@/types/payment'
import { formatOrderDateTime } from '@/components/payment/orderUtils'
import { currencySymbol } from '@/components/payment/currency'
import { numberIssue } from '@/components/desk/list/numberRules'

const { t } = useI18n()

const props = defineProps<{
  show: boolean
  order: PaymentOrder | null
  submitting?: boolean
  userBalance?: number | null
  requireForce?: boolean
  warning?: string
}>()

const emit = defineEmits<{
  (e: 'confirm', data: { amount: number; reason: string; deduct_balance: boolean; force: boolean }): void
  (e: 'cancel'): void
}>()

const creditedAmountSymbol = currencySymbol('USD')

const paymentAmountSymbol = computed(() => currencySymbol(props.order?.currency))

const form = reactive({
  amount: 0,
  reason: '',
  deduct_balance: true,
  force: false,
})

// In REFUND_REQUESTED / REFUND_PENDING status, refund_amount is requested/pending, not actually refunded.
// Only PARTIALLY_REFUNDED / REFUNDED have real refund amounts.
const actuallyRefunded = computed(() => {
  if (!props.order) return 0
  const s = props.order.status
  if (s === 'PARTIALLY_REFUNDED' || s === 'REFUNDED') return props.order.refund_amount || 0
  return 0
})

const maxRefundable = computed(() => {
  if (!props.order) return 0
  return props.order.amount - actuallyRefunded.value
})

const balanceInsufficient = computed(() => {
  if (props.userBalance == null || !props.order) return false
  return props.userBalance < form.amount
})

watch(() => props.show, (val) => {
  if (val) issues.clear()
  if (val && props.order) {
    // For REFUND_REQUESTED, pre-fill with the requested amount
    if (props.order.status === 'REFUND_REQUESTED' && props.order.refund_amount) {
      form.amount = props.order.refund_amount
    } else {
      form.amount = maxRefundable.value
    }
    form.reason = props.order.refund_request_reason || ''
    form.deduct_balance = true
    form.force = false
  }
})

function formatDateTime(dateStr: string): string {
  return formatOrderDateTime(dateStr)
}

// In-place checks (batch 3 page guide §4): the amount within what is refundable, a reason, the forced refund ticked
// when the server asks for it. A field not on screen tells nothing (the button stays disabled for those cases).
const formRef = ref<HTMLElement | null>(null)
const issues = useFormIssues({ root: () => formRef.value, fallback: () => {} })

function handleSubmit() {
  // In cents, as the input declares (min 0.01, step 0.01, max what is refundable): never a third decimal.
  const cents = Math.round(Number(form.amount) * 100)
  if (!(form.amount > 0) || cents > Math.round(maxRefundable.value * 100)) {
    issues.fail('amount', t('admin.ordersDesk.amountRange', { max: `${creditedAmountSymbol}${maxRefundable.value.toFixed(2)}` }))
    return
  }
  const precision = numberIssue(form.amount, { min: 0.01, step: 0.01 }, t)
  if (precision) {
    issues.fail('amount', precision)
    return
  }
  if (!form.reason.trim()) {
    issues.fail('reason', t('admin.ordersDesk.reasonRequired'))
    return
  }
  if (props.requireForce && !form.force) {
    issues.fail('force', t('admin.ordersDesk.forceRequired'))
    return
  }
  emit('confirm', { ...form })
}
</script>

<style scoped>
.refund-request {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 4px 12px;
  margin: 0;
  padding-top: 8px;
  font-size: var(--fs-small);
}
.refund-request dt {
  color: var(--ink-3);
}
.refund-request dd {
  margin: 0;
  color: var(--ink-1);
  overflow-wrap: anywhere;
}
.refund-check {
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  gap: 8px;
  color: var(--ink-2);
  font-size: var(--fs-small);
  cursor: pointer;
}
.refund-amount {
  position: relative;
  max-width: 200px;
}
.refund-amount__sym {
  position: absolute;
  top: 50%;
  left: 12px;
  color: var(--ink-3);
  font-size: var(--fs-small);
  transform: translateY(-50%);
  pointer-events: none;
}
.refund-amount .input {
  padding-left: 26px;
}
.refund-note {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 8px 0 0;
  color: var(--ink-2);
  font-size: var(--fs-small);
  line-height: 20px;
}
</style>
