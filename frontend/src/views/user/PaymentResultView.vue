<template>
  <div class="pd-result">
    <AmbientBackdrop />
    <div class="pd-task pd-task--bare">
      <div class="pd-task__col">
        <PaySheet v-if="loading" tone="wait" />
        <PaySheet v-else :tone="statusTone" :title="statusTitle" :lead="isPending ? t('payment.result.processingHint') : ''" stack>
          <!-- The order's facts: number, amounts (base, fee, paid, bonus, credited), method, status. -->
          <dl v-if="order" class="pd-kv">
            <template v-if="hasOrderId(order)">
              <dt>{{ t('payment.orders.orderId') }}</dt>
              <dd class="pd-num">#{{ order.id }}</dd>
            </template>
            <template v-if="order.out_trade_no">
              <dt>{{ t('payment.orders.orderNo') }}</dt>
              <dd class="pd-mono">{{ order.out_trade_no }}</dd>
            </template>
            <!-- A subscription names its plan's price in the plan's unit; a top-up its base in the payment's. -->
            <template v-if="hasAmountFields(order) && isSubscriptionOrder(order)">
              <dt>{{ t('payment.orders.planPrice') }}</dt>
              <dd data-testid="result-plan-price">{{ formatPlanPrice(order.amount) }}</dd>
            </template>
            <template v-else-if="hasAmountFields(order)">
              <dt>{{ t('payment.orders.baseAmount') }}</dt>
              <dd>{{ formatGatewayAmount(baseAmount) }}</dd>
            </template>
            <template v-if="hasAmountFields(order) && order.fee_rate > 0">
              <dt>{{ t('payment.orders.fee') }} ({{ order.fee_rate }}%)</dt>
              <dd>{{ formatGatewayAmount(feeAmount) }}</dd>
            </template>
            <template v-if="hasAmountFields(order)">
              <dt class="is-total">{{ t('payment.orders.payAmount') }}</dt>
              <dd class="is-total">{{ formatGatewayAmount(order.pay_amount) }}</dd>
            </template>
            <template v-if="hasAmountFields(order) && orderBonusAmount(order) > 0">
              <dt>{{ t('payment.orders.bonusAmount') }}</dt>
              <dd class="is-plus">+${{ orderBonusAmount(order).toFixed(2) }}</dd>
            </template>
            <!-- What reaches the balance: top-ups only (a subscription delivers its plan). -->
            <template v-if="hasAmountFields(order) && !isSubscriptionOrder(order) && (order.amount !== order.pay_amount || orderBonusAmount(order) > 0)">
              <dt>{{ t('payment.orders.creditedAmount') }}</dt>
              <dd data-testid="result-credited">${{ order.amount.toFixed(2) }}</dd>
            </template>
            <template v-if="hasPaymentType(order)">
              <dt>{{ t('payment.orders.paymentMethod') }}</dt>
              <dd>{{ t(paymentMethodI18nKey(order.payment_type), normalizedOrderPaymentType(order.payment_type)) }}</dd>
            </template>
            <dt>{{ t('payment.orders.status') }}</dt>
            <dd><OrderStatusBadge :status="displayOrderStatus(order.status)" /></dd>
          </dl>
          <!-- EasyPay return info (when no order loaded) -->
          <dl v-else-if="returnInfo" class="pd-kv">
            <template v-if="returnInfo.outTradeNo">
              <dt>{{ t('payment.orders.orderId') }}</dt>
              <dd class="pd-mono">{{ returnInfo.outTradeNo }}</dd>
            </template>
            <template v-if="returnInfo.money">
              <dt class="is-total">{{ t('payment.orders.payAmount') }}</dt>
              <dd class="is-total">{{ formatGatewayAmount(Number(returnInfo.money) || 0) }}</dd>
            </template>
            <template v-if="returnInfo.type">
              <dt>{{ t('payment.orders.paymentMethod') }}</dt>
              <dd>{{ t(paymentMethodI18nKey(returnInfo.type), normalizedOrderPaymentType(returnInfo.type)) }}</dd>
            </template>
          </dl>
          <p v-if="hostedError" role="alert" class="pd-note is-err">{{ hostedError }}</p>
          <template #foot>
            <!-- Stripe's hosted checkout: continue paying, or ask again; then the purchase page and the orders. -->
            <template v-if="hasPaymentType(order) && order.payment_type === 'stripe_hosted'">
              <button v-if="order.status === 'PENDING'" type="button" class="btn btn--primary" :disabled="hostedLoading" @click="resumeHosted">{{ t('payment.hostedContinue') }}</button>
              <button v-if="isPending" type="button" class="btn btn--secondary" :disabled="hostedLoading" @click="refreshHosted">{{ t('payment.hostedRefresh') }}</button>
            </template>
            <div class="pd-result__nav">
              <button type="button" class="btn btn--secondary" @click="router.push('/purchase')">{{ t('payment.result.backToRecharge') }}</button>
              <button type="button" class="btn" :class="hostedPrimary ? 'btn--secondary' : 'btn--primary'" @click="router.push('/orders')">{{ t('payment.result.viewOrders') }}</button>
            </div>
          </template>
        </PaySheet>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import OrderStatusBadge from '@/components/payment/OrderStatusBadge.vue'
import PaySheet from '@/components/payment/PaySheet.vue'
import type { PayMarkTone } from '@/components/payment/PayMark.vue'
import AmbientBackdrop from '@/components/layout/AmbientBackdrop.vue'
import {
  PAYMENT_RECOVERY_STORAGE_KEY,
  clearPaymentRecoverySnapshot,
  readPaymentRecoverySnapshot,
} from '@/components/payment/paymentFlow'
import { usePaymentStore } from '@/stores/payment'
import { useAuthStore } from '@/stores/auth'
import { paymentAPI } from '@/api/payment'
import { clearHostedRequest, isStripeHostedUrl } from '@/components/payment/stripeHosted'
import type { PublicOrderVerifyResult } from '@/api/payment'
import type { OrderStatus, PaymentOrder } from '@/types/payment'
import { formatPaymentAmount, normalizePaymentCurrency } from '@/components/payment/currency'
import { normalizePaymentMethodForDisplay, paymentMethodI18nKey } from './paymentUx'

const i18n = useI18n()
const { t } = i18n
const route = useRoute()
const router = useRouter()
const paymentStore = usePaymentStore()
const authStore = useAuthStore()

type ResolvedOrder = PaymentOrder | PublicOrderVerifyResult

const order = ref<ResolvedOrder | null>(null)
const loading = ref(true)
const hostedLoading = ref(false)
const hostedError = ref('')
const currency = ref('CNY')

interface ReturnInfo {
  outTradeNo: string
  money: string
  type: string
  tradeStatus: string
}
const returnInfo = ref<ReturnInfo | null>(null)

const SUCCESS_STATUSES = new Set(['COMPLETED', 'PAID', 'RECHARGING'])
const PLAN_PRICE_CURRENCY = 'USD'
const PENDING_STATUSES = new Set(['PENDING', 'CREATED', 'WAITING', 'PROCESSING'])
const STATUS_REFRESH_INTERVAL_MS = 2000
const STATUS_REFRESH_MAX_ATTEMPTS = 15

let statusRefreshTimer: ReturnType<typeof setTimeout> | null = null
let disposed = false
let userBalanceRefreshStarted = false
const refreshAttempts = ref(0)

/** 充值金额 = pay_amount / (1 + fee_rate/100)，fee_rate=0 时等于 pay_amount */
const baseAmount = computed(() => {
  if (!hasAmountFields(order.value)) return 0
  const feeRate = Number(order.value.fee_rate) || 0
  if (feeRate <= 0) return order.value.pay_amount ?? 0
  return Math.round((order.value.pay_amount / (1 + feeRate / 100)) * 100) / 100
})

/** 手续费 = pay_amount - baseAmount */
const feeAmount = computed(() => {
  if (!hasAmountFields(order.value)) return 0
  const feeRate = Number(order.value.fee_rate) || 0
  if (feeRate <= 0) return 0
  return Math.round((order.value.pay_amount - baseAmount.value) * 100) / 100
})

const localeCode = computed(() => {
  const raw = i18n.locale as unknown
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object' && 'value' in raw) {
    return String((raw as { value?: string }).value || '')
  }
  return undefined
})

const isSuccess = computed(() => {
  if (hasPaymentType(order.value) && order.value.payment_type === 'stripe_hosted') return order.value.status === 'COMPLETED'
  return isSuccessStatus(order.value?.status)
})

const isPending = computed(() => {
  if (hasPaymentType(order.value) && order.value.payment_type === 'stripe_hosted' && ['PAID', 'RECHARGING'].includes(order.value.status)) return true
  return isPendingStatus(order.value?.status)
})

// The state's mark: done, waiting, run out, closed without money, or failed.
const statusTone = computed<PayMarkTone>(() => {
  if (isSuccess.value) return 'ok'
  if (isPending.value) return 'wait'
  const status = order.value?.status
  if (status === 'EXPIRED') return 'warn'
  if (status === 'CANCELLED') return 'off'
  return 'err'
})
// "Continue paying" (a pending hosted checkout) is the page's one ink drop; otherwise the orders are.
const hostedPrimary = computed(() => hasPaymentType(order.value) && order.value.payment_type === 'stripe_hosted' && order.value.status === 'PENDING')

const statusTitle = computed(() => {
  if (hasPaymentType(order.value) && order.value.payment_type === 'stripe_hosted') {
    if (order.value.status === 'PROCESSING') return t('payment.status.processing')
    if (order.value.status === 'EXPIRED') return t('payment.status.expired')
    if (order.value.status === 'PAID' || order.value.status === 'RECHARGING') return t('payment.result.processing')
  }
  if (isSuccess.value) {
    return t('payment.result.success')
  }
  if (isPending.value) {
    return t('payment.result.processing')
  }
  return t('payment.result.failed')
})

function normalizedOrderPaymentType(paymentType: string): string {
  return normalizePaymentMethodForDisplay(paymentType || '') || paymentType || ''
}

function formatGatewayAmount(value: number): string {
  return formatPaymentAmount(value, currency.value, localeCode.value)
}

/** A plan's price in the unit the plans are priced in (the purchase page's plan cell writes it in dollars). */
function formatPlanPrice(value: number): string {
  return formatPaymentAmount(value, PLAN_PRICE_CURRENCY, localeCode.value)
}

function isSubscriptionOrder(target: PaymentOrder): boolean {
  return target.order_type === 'subscription'
}

function setResolvedOrder(nextOrder: ResolvedOrder | null): void {
  order.value = nextOrder
  if (hasPaymentType(nextOrder) && nextOrder.payment_type === 'stripe_hosted' && ['COMPLETED', 'FAILED', 'EXPIRED', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(nextOrder.status)) {
    clearHostedRequest(window.sessionStorage, authStore.user?.id || 0, nextOrder.id)
  }
  if (nextOrder && 'currency' in nextOrder && nextOrder.currency) {
    currency.value = normalizePaymentCurrency(nextOrder.currency)
  }
  refreshUserBalanceForSuccessfulOrder(nextOrder)
}

async function refreshHosted(): Promise<void> {
  if (!hasOrderId(order.value) || hostedLoading.value) return
  hostedLoading.value = true
  hostedError.value = ''
  try {
    const result = await paymentAPI.verifyOrder(order.value.out_trade_no)
    setResolvedOrder(result.data)
  } catch { hostedError.value = t('payment.hostedRetry') }
  finally { hostedLoading.value = false }
}

async function resumeHosted(): Promise<void> {
  if (!hasOrderId(order.value) || hostedLoading.value) return
  hostedLoading.value = true
  hostedError.value = ''
  try {
    const result = await paymentAPI.resumeStripeHostedOrder(order.value.id)
    if (result.data.status === 'PENDING' && result.data.pay_url && isStripeHostedUrl(result.data.pay_url)) {
      window.location.assign(result.data.pay_url)
    } else {
      setResolvedOrder((await paymentAPI.getOrder(order.value.id)).data)
    }
  } catch { hostedError.value = t('payment.hostedRetry') }
  finally { hostedLoading.value = false }
}

function refreshUserBalanceForSuccessfulOrder(nextOrder: ResolvedOrder | null): void {
  if (!nextOrder || userBalanceRefreshStarted || normalizeOrderStatus(nextOrder.status) !== 'COMPLETED') {
    return
  }
  if ('order_type' in nextOrder && nextOrder.order_type !== 'balance') {
    return
  }

  userBalanceRefreshStarted = true
  void authStore.refreshUser().catch(() => {
    // The order result remains authoritative even if refreshing profile data fails.
  })
}

function hasOrderId(nextOrder: ResolvedOrder | null): nextOrder is PaymentOrder {
  return !!nextOrder && 'id' in nextOrder && typeof nextOrder.id === 'number'
}

function hasAmountFields(nextOrder: ResolvedOrder | null): nextOrder is PaymentOrder {
  return !!nextOrder && 'pay_amount' in nextOrder && typeof nextOrder.pay_amount === 'number' && 'amount' in nextOrder && typeof nextOrder.amount === 'number'
}

/** 充值赠送额度（USD）；老接口/订阅订单没有该字段时视为 0 */
function orderBonusAmount(target: unknown): number {
  const value = (target as { bonus_amount?: unknown } | null | undefined)?.bonus_amount
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function hasPaymentType(nextOrder: ResolvedOrder | null): nextOrder is PaymentOrder {
  return !!nextOrder && 'payment_type' in nextOrder && typeof nextOrder.payment_type === 'string' && nextOrder.payment_type.trim() !== ''
}

function normalizeOrderStatus(status: string | null | undefined): string {
  return String(status || '').trim().toUpperCase()
}

function displayOrderStatus(status: string): OrderStatus {
  return normalizeOrderStatus(status) as OrderStatus
}

function isSuccessStatus(status: string | null | undefined): boolean {
  return SUCCESS_STATUSES.has(normalizeOrderStatus(status))
}

function isPendingStatus(status: string | null | undefined): boolean {
  return PENDING_STATUSES.has(normalizeOrderStatus(status))
}

function readRouteQueryString(key: string): string {
  const value = route.query[key]
  if (Array.isArray(value)) {
    return typeof value[0] === 'string' ? value[0] : ''
  }
  return typeof value === 'string' ? value : ''
}

function restoreRecoverySnapshot(context: {
  resumeToken: string
  routeOrderId: number
  routeOutTradeNo: string
}) {
  if (typeof window === 'undefined') {
    return null
  }

  const rawSnapshot = window.localStorage.getItem(PAYMENT_RECOVERY_STORAGE_KEY)
  if (!rawSnapshot) {
    return null
  }

  if (context.resumeToken) {
    return readPaymentRecoverySnapshot(rawSnapshot, {
      resumeToken: context.resumeToken,
    })
  }

  if (!context.routeOrderId && !context.routeOutTradeNo) {
    return null
  }

  const restored = readPaymentRecoverySnapshot(rawSnapshot)
  if (!restored) {
    return null
  }

  if (context.routeOrderId > 0 && restored.orderId !== context.routeOrderId) {
    return null
  }

  if (context.routeOutTradeNo && restored.outTradeNo !== context.routeOutTradeNo) {
    return null
  }

  return restored
}

async function resolveOrderFromResumeToken(resumeToken: string): Promise<ResolvedOrder | null> {
  try {
    const result = await paymentAPI.resolveOrderPublicByResumeToken(resumeToken)
    return result.data
  } catch (_err: unknown) {
    return null
  }
}

async function resolveOrderFromOutTradeNo(outTradeNo: string): Promise<ResolvedOrder | null> {
  try {
    const result = await paymentAPI.verifyOrder(outTradeNo)
    return result.data
  } catch (_err: unknown) {
    try {
      const result = await paymentAPI.verifyOrderPublic(outTradeNo)
      return result.data
    } catch (_innerErr: unknown) {
      return null
    }
  }
}

function clearStatusRefreshTimer(): void {
  if (statusRefreshTimer !== null) {
    clearTimeout(statusRefreshTimer)
    statusRefreshTimer = null
  }
}

/** The order this page is about, as far as it is known: the recovery record is cleared only while it names it. */
const recoveryTarget = { orderId: 0, outTradeNo: '', resumeToken: '' }

/**
 * Whether the recovery record (shared by every tab) still belongs to this page's order. Read again at the moment of
 * clearing: another tab may have put a newer order there since the page opened.
 */
function recoveryRecordIsOurs(raw: string | null): boolean {
  if (!raw) return false
  let record: { orderId?: unknown; outTradeNo?: unknown; resumeToken?: unknown }
  try {
    record = JSON.parse(raw)
  } catch {
    return false
  }
  const resolved = order.value
  const orderId = hasOrderId(resolved) ? resolved.id : recoveryTarget.orderId
  const outTradeNo = (resolved && 'out_trade_no' in resolved && resolved.out_trade_no) || recoveryTarget.outTradeNo
  if (orderId > 0 && record.orderId === orderId) return true
  if (outTradeNo && record.outTradeNo === outTradeNo) return true
  return !!recoveryTarget.resumeToken && record.resumeToken === recoveryTarget.resumeToken
}

function clearRecoverySnapshot(): void {
  if (typeof window === 'undefined') return
  if (!recoveryRecordIsOurs(window.localStorage.getItem(PAYMENT_RECOVERY_STORAGE_KEY))) return
  clearPaymentRecoverySnapshot(window.localStorage, PAYMENT_RECOVERY_STORAGE_KEY)
}

function clearRecoverySnapshotForTerminalStatus(status: string | null | undefined): void {
  if (!status) return
  if (!isPendingStatus(status)) {
    clearRecoverySnapshot()
  }
}

function scheduleStatusRefresh(refreshOrder: (() => Promise<ResolvedOrder | null>) | null): void {
  clearStatusRefreshTimer()
  if (!refreshOrder || !isPending.value || refreshAttempts.value >= STATUS_REFRESH_MAX_ATTEMPTS) {
    return
  }

  statusRefreshTimer = setTimeout(async () => {
    refreshAttempts.value += 1
    const refreshedOrder = await refreshOrder()
    // A reply that lands after the page has gone changes nothing (least of all another order's record).
    if (disposed) return
    if (refreshedOrder) {
      setResolvedOrder(refreshedOrder)
      clearRecoverySnapshotForTerminalStatus(refreshedOrder.status)
    }

    if (isPending.value) {
      scheduleStatusRefresh(refreshOrder)
    }
  }, STATUS_REFRESH_INTERVAL_MS)
}

onMounted(async () => {
  const resumeToken = readRouteQueryString('resume_token')
  const routeOrderId = Number(readRouteQueryString('order_id')) || 0
  let outTradeNo = readRouteQueryString('out_trade_no')
  let orderId = 0
  let resumeTokenLookupFailed = false

  const restored = restoreRecoverySnapshot({
    resumeToken,
    routeOrderId,
    routeOutTradeNo: outTradeNo,
  })
  if (restored?.orderId) {
    orderId = restored.orderId
  }
  if (restored?.currency) {
    currency.value = normalizePaymentCurrency(restored.currency)
  }
  if (!outTradeNo && restored?.outTradeNo) {
    outTradeNo = restored.outTradeNo
  }
  recoveryTarget.resumeToken = resumeToken

  if (resumeToken) {
    const resolvedOrder = await resolveOrderFromResumeToken(resumeToken)
    if (resolvedOrder) {
      setResolvedOrder(resolvedOrder)
      if (!orderId) {
        orderId = hasOrderId(resolvedOrder) ? resolvedOrder.id : 0
      }
    } else if (routeOrderId > 0) {
      resumeTokenLookupFailed = true
      orderId = routeOrderId
    } else {
      resumeTokenLookupFailed = true
    }
  } else if (routeOrderId > 0) {
    orderId = routeOrderId
  }

  const hasLegacyFallbackContext = readRouteQueryString('trade_status').trim() !== ''
  const shouldUsePublicOutTradeNo = outTradeNo !== '' && (hasLegacyFallbackContext || routeOrderId > 0 || orderId > 0)

  if (!order.value && orderId && (!resumeToken || routeOrderId > 0)) {
    try {
      setResolvedOrder(await paymentStore.pollOrderStatus(orderId))
    } catch (_err: unknown) {
      // Order lookup failed, will try legacy fallback below when possible.
    }
  }

  if (!order.value && shouldUsePublicOutTradeNo && (!resumeToken || resumeTokenLookupFailed)) {
    const legacyOrder = await resolveOrderFromOutTradeNo(outTradeNo)
    if (legacyOrder) {
      setResolvedOrder(legacyOrder)
      if (!orderId) {
        orderId = hasOrderId(legacyOrder) ? legacyOrder.id : 0
      }
    }
  }

  if (!order.value && !orderId && outTradeNo && hasLegacyFallbackContext) {
    returnInfo.value = {
      outTradeNo,
      money: String(route.query.money || ''),
      type: String(route.query.type || ''),
      tradeStatus: String(route.query.trade_status || ''),
    }
  }

  recoveryTarget.orderId = orderId
  recoveryTarget.outTradeNo = outTradeNo
  if (disposed) return

  const refreshOrder = async (): Promise<ResolvedOrder | null> => {
    if (hasPaymentType(order.value) && order.value.payment_type === 'stripe_hosted') {
      try { return (await paymentAPI.verifyOrder(order.value.out_trade_no)).data }
      catch { return null }
    }
    if (resumeToken) {
      const resolvedOrder = await resolveOrderFromResumeToken(resumeToken)
      if (resolvedOrder) {
        return resolvedOrder
      }
    }

    if (orderId) {
      try {
        return await paymentStore.pollOrderStatus(orderId)
      } catch (_err: unknown) {
        // Fall through to legacy public verification when order polling is unavailable.
      }
    }

    if (shouldUsePublicOutTradeNo) {
      return await resolveOrderFromOutTradeNo(outTradeNo)
    }

    return null
  }

  if (isPending.value) {
    scheduleStatusRefresh(refreshOrder)
  } else if (order.value) {
    clearRecoverySnapshotForTerminalStatus(order.value.status)
  } else if (returnInfo.value) {
    clearRecoverySnapshot()
  }
  loading.value = false
})

onBeforeUnmount(() => {
  disposed = true
  clearStatusRefreshTimer()
})
</script>

<style scoped>
.pd-result {
  min-height: 100vh;
}
.pd-result__nav {
  display: flex;
  gap: 8px;
}
.pd-result__nav > .btn {
  min-height: 40px;
  flex: 1 1 0;
}
</style>
