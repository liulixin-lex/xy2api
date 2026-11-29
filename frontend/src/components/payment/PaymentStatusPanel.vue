<template>
  <div class="pd-task pd-task--inline" data-testid="payment-status-panel">
    <div class="pd-task__col">
      <!-- ═══ Terminal States: show result, user clicks to return ═══ -->
      <PaySheet v-if="outcome === 'success'" tone="ok" :title="props.orderType === 'subscription' ? t('payment.result.subscriptionSuccess') : t('payment.result.success')">
        <dl v-if="paidOrder" class="pd-kv">
          <dt>{{ t('payment.orders.orderId') }}</dt>
          <dd class="pd-num">#{{ paidOrder.id }}</dd>
          <template v-if="paidOrder.out_trade_no">
            <dt>{{ t('payment.orders.orderNo') }}</dt>
            <dd class="pd-mono">{{ paidOrder.out_trade_no }}</dd>
          </template>
          <dt>{{ t('payment.orders.amount') }}</dt>
          <dd>
            <span class="pd-num">{{ creditedAmountSymbol }}{{ paidOrder.amount.toFixed(2) }}</span>
            <span v-if="(paidOrder.bonus_amount ?? 0) > 0" class="pd-k"> · {{ t('payment.orders.bonusIncluded', { amount: creditedAmountSymbol + (paidOrder.bonus_amount ?? 0).toFixed(2) }) }}</span>
          </dd>
          <dt class="is-total">{{ t('payment.orders.payAmount') }}</dt>
          <dd class="is-total">{{ formatGatewayAmount(paidOrder.pay_amount, paidOrder.currency) }}</dd>
        </dl>
        <template #foot>
          <button type="button" class="btn btn--primary" @click="handleDone">{{ t('common.confirm') }}</button>
        </template>
      </PaySheet>

      <PaySheet v-else-if="outcome === 'cancelled'" tone="off" :title="t('payment.qr.cancelled')" :lead="t('payment.qr.cancelledDesc')">
        <template #foot>
          <button type="button" class="btn btn--primary" @click="handleDone">{{ t('common.confirm') }}</button>
        </template>
      </PaySheet>

      <PaySheet v-else-if="outcome === 'expired'" tone="warn" :title="t('payment.qr.expired')" :lead="t('payment.qr.expiredDesc')">
        <template #foot>
          <button type="button" class="btn btn--primary" @click="handleDone">{{ t('common.confirm') }}</button>
        </template>
      </PaySheet>

      <!-- ═══ Active States: QR or Popup waiting ═══ -->

      <!-- Mobile Alipay app handoff. The QR fallback stays hidden until launch timeout. -->
      <template v-else-if="isMobileAlipayDeepLink">
        <PaySheet
          v-if="!deepLinkFallbackVisible"
          tone="wait"
          :title="deepLinkState === 'backgrounded' ? t('payment.qr.alipayContinueInApp') : t('payment.qr.alipayOpening')"
          :lead="t('payment.qr.alipayWaitingHint')"
        >
          <div class="pd-center">
            <PayDue v-if="hasDue" :amount="displayPaymentAmount" />
            <PayCountdown :seconds="remainingSeconds" :label="t('payment.qr.expiresIn')" />
          </div>
          <template v-if="deepLinkState === 'backgrounded'" #foot>
            <button type="button" data-test="reopen-alipay" class="btn btn--primary" @click="reopenAlipay">
              <Icon name="externalLink" size="sm" />{{ t('payment.qr.reopenAlipay') }}
            </button>
          </template>
        </PaySheet>
        <PaySheet v-else data-test="alipay-qr-fallback" :title="t('payment.qr.alipayFallbackTitle')" :lead="t('payment.qr.alipayFallbackHint')" stack>
          <dl class="pd-kv">
            <dt>{{ t('payment.orders.payAmount') }}</dt>
            <dd class="pd-num">{{ displayPaymentAmount }}</dd>
            <dt>{{ t('payment.orders.orderNo') }}</dt>
            <dd class="pd-mono">{{ displayOrderNumber }}</dd>
            <dt>{{ t('payment.qr.expiresIn') }}</dt>
            <dd class="pd-num">{{ countdownDisplay }}</dd>
          </dl>
          <div class="pd-center pd-qr-block">
            <div class="pd-qr">
              <canvas ref="qrCanvas"></canvas>
              <span class="pd-qr__logo"><img :src="qrLogoIcon" alt="" /></span>
            </div>
            <p class="pd-sheet__lead">{{ t('payment.qr.alipaySaveAndScanHint') }}</p>
          </div>
          <template #foot>
            <button type="button" data-test="reopen-alipay" class="btn btn--primary" @click="reopenAlipay">
              <Icon name="externalLink" size="sm" />{{ t('payment.qr.reopenAlipay') }}
            </button>
            <button type="button" data-test="save-alipay-qr" class="btn btn--secondary" @click="saveQRCode">
              <Icon name="download" size="sm" />{{ t('payment.qr.saveQRCode') }}
            </button>
            <button type="button" class="btn btn--ghost" @click="handleDone">{{ t('payment.result.backToRecharge') }}</button>
          </template>
        </PaySheet>
      </template>

      <!-- QR Code Mode: the amount, the code in its viewfinder, the time left; the window again, or cancel. -->
      <PaySheet v-else-if="showQRCode" :title="scanTitle" :lead="scanHint">
        <div class="pd-center">
          <PayDue v-if="hasDue" :amount="displayPaymentAmount" />
          <div class="pd-qr">
            <canvas ref="qrCanvas"></canvas>
            <span class="pd-qr__logo"><img :src="qrLogoIcon" alt="" /></span>
          </div>
          <PayCountdown :seconds="remainingSeconds" :label="t('payment.qr.expiresIn')" />
          <button v-if="payUrl" type="button" class="btn btn--ghost btn--sm" data-test="reopen-popup" @click="reopenPopup">
            <Icon name="externalLink" size="sm" />{{ t('payment.qr.openPayWindow') }}
          </button>
        </div>
        <template #foot>
          <button type="button" class="btn btn--secondary" data-test="cancel-order" :disabled="cancelling" @click="handleCancel">
            {{ cancelling ? t('common.processing') : t('payment.qr.cancelOrder') }}
          </button>
        </template>
      </PaySheet>

      <!-- Waiting for Popup/Redirect Mode -->
      <PaySheet v-else tone="wait" :title="t('payment.qr.payInNewWindow')" :lead="t('payment.qr.payInNewWindowHint')">
        <div class="pd-center">
          <PayDue v-if="hasDue" :amount="displayPaymentAmount" />
          <PayCountdown :seconds="remainingSeconds" :label="t('payment.qr.expiresIn')" />
        </div>
        <template #foot>
          <button v-if="payUrl" type="button" class="btn btn--primary" data-test="reopen-popup" @click="reopenPopup">
            <Icon name="externalLink" size="sm" />{{ t('payment.qr.openPayWindow') }}
          </button>
          <button type="button" class="btn btn--secondary" data-test="cancel-order" :disabled="cancelling" @click="handleCancel">
            {{ cancelling ? t('common.processing') : t('payment.qr.cancelOrder') }}
          </button>
        </template>
      </PaySheet>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePaymentStore } from '@/stores/payment'
import { useAppStore } from '@/stores'
import { paymentAPI } from '@/api/payment'
import { extractI18nErrorMessage } from '@/utils/apiError'
import { getPaymentPopupFeatures, isBuiltInAlipayMethod, isBuiltInWxpayMethod } from '@/components/payment/providerConfig'
import { currencySymbol, formatPaymentAmount, normalizePaymentCurrency } from '@/components/payment/currency'
import PaySheet from './PaySheet.vue'
import PayCountdown from './PayCountdown.vue'
import PayDue from './PayDue.vue'
import type { PaymentOrder } from '@/types/payment'
import Icon from '@/components/icons/Icon.vue'
import QRCode from 'qrcode'
import alipayIcon from '@/assets/icons/alipay.svg'
import wxpayIcon from '@/assets/icons/wxpay.svg'
import paymentIcon from '@/assets/icons/payment.svg'
import {
  createAlipayDeepLinkLauncher,
  type AlipayDeepLinkLauncher,
  type AlipayDeepLinkState,
} from './alipayDeepLink'

const props = defineProps<{
  orderId: number
  amount?: number
  payAmount?: number
  qrCode: string
  expiresAt: string
  paymentType: string
  payUrl?: string
  orderType?: string
  currency?: string
  outTradeNo?: string
  mobileAlipayDeepLink?: boolean
}>()

type PaymentOutcome = 'success' | 'cancelled' | 'expired'

const emit = defineEmits<{ done: []; success: []; settled: [outcome: PaymentOutcome] }>()

const i18n = useI18n()
const { t } = i18n
const paymentStore = usePaymentStore()
const appStore = useAppStore()

const qrCanvas = ref<HTMLCanvasElement | null>(null)
const qrUrl = ref('')
const remainingSeconds = ref(0)
const cancelling = ref(false)
const paidOrder = ref<PaymentOrder | null>(null)
const deepLinkState = ref<AlipayDeepLinkState>('idle')
const deepLinkFallbackVisible = ref(false)
const paymentCurrency = computed(() => normalizePaymentCurrency(props.currency))
const creditedAmountSymbol = currencySymbol('USD')
const localeCode = computed(() => {
  const raw = i18n.locale as unknown
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object' && 'value' in raw) {
    return String((raw as { value?: string }).value || '')
  }
  return undefined
})

// Terminal outcome: null = still active, 'success' | 'cancelled' | 'expired'
const outcome = ref<PaymentOutcome | null>(null)

let pollTimer: ReturnType<typeof setInterval> | null = null
let countdownTimer: ReturnType<typeof setInterval> | null = null
let verifyAttempts = 0
let lastVerifyAt = 0
let alipayLauncher: AlipayDeepLinkLauncher | null = null

const VERIFY_RETRY_INTERVAL_MS = 15000
const VERIFY_RETRY_MAX_ATTEMPTS = 6

const isAlipay = computed(() => isBuiltInAlipayMethod(props.paymentType))
const isWxpay = computed(() => isBuiltInWxpayMethod(props.paymentType))
const isMobileAlipayDeepLink = computed(() => props.mobileAlipayDeepLink === true && isAlipay.value && !!qrUrl.value)
const showQRCode = computed(() => !!qrUrl.value && (!isMobileAlipayDeepLink.value || deepLinkFallbackVisible.value))

const qrLogoIcon = computed(() => {
  if (isAlipay.value) return alipayIcon
  if (isWxpay.value) return wxpayIcon
  return paymentIcon
})

const scanTitle = computed(() => {
  if (isAlipay.value) return t('payment.qr.scanAlipay')
  if (isWxpay.value) return t('payment.qr.scanWxpay')
  return t('payment.qr.scanToPay')
})

const scanHint = computed(() => {
  if (isAlipay.value) return t('payment.qr.scanAlipayHint')
  if (isWxpay.value) return t('payment.qr.scanWxpayHint')
  return ''
})

const countdownDisplay = computed(() => {
  const m = Math.floor(remainingSeconds.value / 60)
  const s = remainingSeconds.value % 60
  return m.toString().padStart(2, '0') + ':' + s.toString().padStart(2, '0')
})

const displayPaymentAmount = computed(() => formatGatewayAmount(props.payAmount || props.amount || 0))
const displayOrderNumber = computed(() => props.outTradeNo || `#${props.orderId}`)
const hasDue = computed(() => (props.payAmount || props.amount || 0) > 0)

function formatGatewayAmount(value: number, currency?: string | null): string {
  return formatPaymentAmount(value, currency || paymentCurrency.value, localeCode.value)
}

function isSuccessStatus(status: string | null | undefined): boolean {
  return status === 'COMPLETED' || status === 'PAID' || status === 'RECHARGING'
}

function reopenPopup() {
  if (props.payUrl) {
    const win = window.open(props.payUrl, 'paymentPopup', getPaymentPopupFeatures())
    if (!win || win.closed) {
      window.location.href = props.payUrl
    }
  }
}

function setOutcome(next: PaymentOutcome) {
  if (outcome.value === next) return
  outcome.value = next
  emit('settled', next)
}

async function renderQR() {
  await nextTick()
  if (!showQRCode.value || !qrCanvas.value || !qrUrl.value) return
  await QRCode.toCanvas(qrCanvas.value, qrUrl.value, {
    width: 220, margin: 2,
    errorCorrectionLevel: 'M',
  })
}

function updateDeepLinkState(state: AlipayDeepLinkState) {
  deepLinkState.value = state
  if (state === 'fallback') {
    deepLinkFallbackVisible.value = true
    renderQR()
  } else if (state === 'backgrounded') {
    deepLinkFallbackVisible.value = false
  }
}

function reopenAlipay() {
  alipayLauncher?.launch()
}

function saveQRCode() {
  const canvas = qrCanvas.value
  if (!canvas) return
  const link = document.createElement('a')
  link.href = canvas.toDataURL('image/png')
  link.download = `alipay-${props.outTradeNo || props.orderId}.png`
  document.body.appendChild(link)
  link.click()
  link.remove()
}

async function tryRecoverPendingOrder(order: PaymentOrder): Promise<PaymentOrder> {
  if (!isWxpay.value && !isAlipay.value) return order
  const outTradeNo = String(order.out_trade_no || '').trim()
  if (!outTradeNo) return order
  const normalizedStatus = String(order.status || '').trim().toUpperCase()
  if (normalizedStatus !== 'PENDING') return order
  const now = Date.now()
  if (verifyAttempts >= VERIFY_RETRY_MAX_ATTEMPTS || now - lastVerifyAt < VERIFY_RETRY_INTERVAL_MS) {
    return order
  }

  lastVerifyAt = now
  verifyAttempts += 1
  try {
    const result = await paymentAPI.verifyOrder(outTradeNo)
    return result.data ?? order
  } catch {
    return order
  }
}

let pollInFlight = false
async function pollStatus() {
  if (!props.orderId || outcome.value) return
  // 防重入：接口（含 verifyOrder 二次确认）响应慢于 3 秒轮询间隔时避免并发重叠请求。
  if (pollInFlight) return
  pollInFlight = true
  try {
    let order = await paymentStore.pollOrderStatus(props.orderId)
    if (!order) return
    // 已进入终态则不再处理迟到的响应。
    if (outcome.value) return
    order = await tryRecoverPendingOrder(order)
    if (outcome.value) return
    if (isSuccessStatus(order.status)) {
      cleanup()
      paidOrder.value = order
      setOutcome('success')
      emit('success')
    } else if (order.status === 'CANCELLED') {
      cleanup()
      setOutcome('cancelled')
    } else if (order.status === 'EXPIRED' || order.status === 'FAILED') {
      cleanup()
      setOutcome('expired')
    }
  } finally {
    pollInFlight = false
  }
}

function startCountdown(seconds: number) {
  remainingSeconds.value = Math.max(0, seconds)
  if (remainingSeconds.value <= 0) { setOutcome('expired'); return }
  countdownTimer = setInterval(() => {
    remainingSeconds.value--
    if (remainingSeconds.value <= 0) { setOutcome('expired'); cleanup() }
  }, 1000)
}

async function handleCancel() {
  if (!props.orderId || cancelling.value) return
  cancelling.value = true
  try {
    await paymentAPI.cancelOrder(props.orderId)
    cleanup()
    setOutcome('cancelled')
  } catch (err: unknown) {
    appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
  } finally {
    cancelling.value = false
  }
}

function handleDone() { cleanup(); emit('done') }

function cleanup() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
  if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null }
  alipayLauncher?.dispose()
  alipayLauncher = null
}

// Initialize on mount
qrUrl.value = props.qrCode
verifyAttempts = 0
lastVerifyAt = 0
let seconds = 30 * 60
if (props.expiresAt) {
  seconds = Math.floor((new Date(props.expiresAt).getTime() - Date.now()) / 1000)
}
startCountdown(seconds)
pollTimer = setInterval(pollStatus, 3000)
renderQR()

watch([() => qrUrl.value, showQRCode], () => renderQR())
onMounted(() => {
  if (!isMobileAlipayDeepLink.value) return
  alipayLauncher = createAlipayDeepLinkLauncher({
    qrCode: qrUrl.value,
    document,
    lifecycleTarget: window,
    userAgent: window.navigator.userAgent,
    assignLocation: (url) => window.location.assign(url),
    onStateChange: updateDeepLinkState,
  })
  alipayLauncher.launch()
})
onUnmounted(() => cleanup())
</script>
