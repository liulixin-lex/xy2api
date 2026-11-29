<template>
  <component :is="isPopup ? 'div' : AppLayout" :class="isPopup ? 'pd-popup' : ''">
    <AmbientBackdrop v-if="isPopup" />
    <div class="pd-task" :class="{ 'pd-task--bare': isPopup }">
      <div class="pd-task__col">
        <PaySheet v-if="loading" tone="wait" />
        <PaySheet v-else-if="initError" tone="err" :title="t('payment.stripeLoadFailed')" :lead="initError">
          <template #foot>
            <button type="button" class="btn btn--primary" @click="router.push('/purchase')">{{ t('payment.result.backToRecharge') }}</button>
          </template>
        </PaySheet>
        <template v-else>
          <!-- 微信二维码展示 -->
          <PaySheet v-if="wechatQrUrl" :title="t('payment.qr.scanWxpay')" :lead="t('payment.qr.scanWxpayHint')">
            <div class="pd-center">
              <PayDue v-if="order" :amount="formatGatewayAmount(order.pay_amount)" />
              <div class="pd-qr">
                <img :src="wechatQrUrl" alt="WeChat Pay QR" class="pd-qr__code" />
                <span class="pd-qr__logo"><img :src="wxpayIcon" alt="" /></span>
              </div>
              <p class="pd-k">{{ t('payment.qr.waitingPayment') }}</p>
            </div>
          </PaySheet>

          <!-- 支付宝跳转状态 -->
          <PaySheet v-else-if="redirecting" tone="wait" :title="t('payment.qr.payInNewWindow')" :lead="t('payment.qr.payInNewWindowHint')">
            <PayDue v-if="order" :amount="formatGatewayAmount(order.pay_amount)" />
          </PaySheet>

          <!-- Stripe still processing: waiting on the order until it is confirmed paid. -->
          <PaySheet v-else-if="stripeProcessing" tone="wait" :title="t('payment.result.processing')" :lead="t('payment.result.processingHint')" data-testid="stripe-processing">
            <PayDue v-if="order" :amount="formatGatewayAmount(order.pay_amount)" />
          </PaySheet>

          <!-- 成功状态 -->
          <PaySheet v-else-if="stripeSuccess" tone="ok" :title="t('payment.result.success')" :lead="t('payment.stripeSuccessProcessing')">
            <PayDue v-if="order" :amount="formatGatewayAmount(order.pay_amount)" />
          </PaySheet>

          <!-- 无指定方式或未知方式时展示完整 Payment Element -->
          <PaySheet v-else-if="showPaymentElement" stack>
            <template #head>
              <PayDue v-if="order" :label="t('payment.actualPay')" :amount="formatGatewayAmount(order.pay_amount)" />
            </template>
            <div id="stripe-payment-element" class="pd-stripe"></div>
            <p v-if="stripeError" role="alert" class="pd-note is-err">{{ stripeError }}</p>
            <template #foot>
              <button type="button" class="btn btn--primary" :disabled="stripeSubmitting || !stripeReady" @click="handleGenericPay">
                <template v-if="stripeSubmitting"><Icon name="refresh" size="sm" class="animate-spin" />{{ t('common.processing') }}</template>
                <template v-else>{{ t('payment.stripePay') }}</template>
              </button>
              <button type="button" class="btn btn--ghost" @click="router.push('/purchase')">{{ t('payment.result.backToRecharge') }}</button>
            </template>
          </PaySheet>

          <!-- 错误状态 -->
          <PaySheet v-if="stripeError && !showPaymentElement" tone="err" :lead="stripeError">
            <template #foot>
              <button type="button" class="btn btn--secondary" @click="router.push('/purchase')">{{ t('payment.result.backToRecharge') }}</button>
            </template>
          </PaySheet>
        </template>
      </div>
    </div>
  </component>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { usePaymentStore } from '@/stores/payment'
import { paymentAPI } from '@/api/payment'
import { extractI18nErrorMessage } from '@/utils/apiError'
import { isMobileDevice } from '@/utils/device'
import { formatPaymentAmount, normalizePaymentCurrency } from '@/components/payment/currency'
import { PAYMENT_RECOVERY_STORAGE_KEY, readPaymentRecoverySnapshot } from '@/components/payment/paymentFlow'
import type { PaymentOrder } from '@/types/payment'
import type { Stripe, StripeElements } from '@stripe/stripe-js'
import AppLayout from '@/components/layout/AppLayout.vue'
import Icon from '@/components/icons/Icon.vue'
import AmbientBackdrop from '@/components/layout/AmbientBackdrop.vue'
import PaySheet from '@/components/payment/PaySheet.vue'
import PayDue from '@/components/payment/PayDue.vue'
import wxpayIcon from '@/assets/icons/wxpay.svg'

const i18n = useI18n()
const { t } = i18n
const route = useRoute()
const router = useRouter()
const paymentStore = usePaymentStore()

// 弹窗模式：指定支付宝或微信方式时跳过 AppLayout
const isPopup = computed(() => !!route.query.method)

const loading = ref(true)
const initError = ref('')
const stripeError = ref('')
const stripeSubmitting = ref(false)
const stripeSuccess = ref(false)
const stripeProcessing = ref(false)
const stripeReady = ref(false)
const order = ref<PaymentOrder | null>(null)
const currency = ref('CNY')
const wechatQrUrl = ref('')
const redirecting = ref(false)
const showPaymentElement = ref(false)

let disposed = false
let stripeInstance: Stripe | null = null
let elementsInstance: StripeElements | null = null
let redirectTimer: ReturnType<typeof setTimeout> | null = null

onMounted(async () => {
  const orderId = Number(route.query.order_id)
  const clientSecret = String(route.query.client_secret || '')
  const method = String(route.query.method || '')
  const resumeToken = typeof route.query.resume_token === 'string' ? route.query.resume_token : undefined

  if (!orderId || !clientSecret) {
    loading.value = false
    initError.value = t('payment.stripeMissingParams')
    return
  }

  try {
    if (typeof window !== 'undefined') {
      const restored = readPaymentRecoverySnapshot(
        window.localStorage.getItem(PAYMENT_RECOVERY_STORAGE_KEY),
        { resumeToken },
      )
      if (restored?.orderId === orderId) {
        currency.value = normalizePaymentCurrency(restored.currency)
      }
    }
    const res = await paymentAPI.getOrder(orderId)
    order.value = res.data
    if (res.data.currency) {
      currency.value = normalizePaymentCurrency(res.data.currency)
    }

    await paymentStore.fetchConfig()
    const publishableKey = paymentStore.config?.stripe_publishable_key
    if (!publishableKey) { initError.value = t('payment.stripeNotConfigured'); return }

    const { loadStripe } = await import('@stripe/stripe-js/pure')
    const stripe = await loadStripe(publishableKey)
    if (disposed) return
    if (!stripe) { initError.value = t('payment.stripeLoadFailed'); return }

    stripeInstance = stripe
    loading.value = false

    // 指定方式直接确认，无需渲染完整 Payment Element
    if (method === 'alipay') {
      await confirmAlipay(stripe, clientSecret, orderId)
    } else if (method === 'wechat_pay') {
      await confirmWechatPay(stripe, clientSecret)
    } else {
      // 未指定方式时渲染完整 Payment Element
      showPaymentElement.value = true
      await nextTick()
      mountPaymentElement(stripe, clientSecret)
    }
  } catch (err: unknown) {
    initError.value = extractI18nErrorMessage(err, t, 'payment.errors', t('payment.stripeLoadFailed'))
  } finally {
    loading.value = false
  }
})

const localeCode = computed(() => {
  const raw = i18n.locale as unknown
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object' && 'value' in raw) {
    return String((raw as { value?: string }).value || '')
  }
  return undefined
})

function formatGatewayAmount(value: number): string {
  return formatPaymentAmount(value, currency.value, localeCode.value)
}

async function confirmAlipay(stripe: Stripe, clientSecret: string, orderId: number) {
  redirecting.value = true
  const returnUrl = window.location.origin + '/payment/result?order_id=' + orderId + '&status=success'
  const { error } = await stripe.confirmAlipayPayment(clientSecret, { return_url: returnUrl })
  if (error) {
    redirecting.value = false
    stripeError.value = error.message || t('payment.result.failed')
  }
  // 无错误时 Stripe 会自动跳转
}

async function confirmWechatPay(stripe: Stripe, clientSecret: string) {
  const { paymentIntent, error } = await (stripe as Stripe & {
    confirmWechatPayPayment: (cs: string, opts: Record<string, unknown>) => Promise<{ paymentIntent?: { status: string; next_action?: { wechat_pay_display_qr_code?: { image_data_url?: string } } }; error?: { message?: string } }>
  }).confirmWechatPayPayment(clientSecret, {
    payment_method_options: { wechat_pay: { client: isMobileDevice() ? 'mobile_web' : 'web' } },
  })

  if (error) {
    stripeError.value = error.message || t('payment.result.failed')
    return
  }

  // 从 next_action 中提取二维码
  const qrData = paymentIntent?.next_action?.wechat_pay_display_qr_code?.image_data_url
  if (qrData) {
    wechatQrUrl.value = qrData
    // 轮询支付完成状态
    startPolling()
  } else if (paymentIntent?.status === 'succeeded') {
    stripeSuccess.value = true
    scheduleClose()
  } else {
    stripeError.value = t('payment.result.failed')
  }
}

function mountPaymentElement(stripe: Stripe, clientSecret: string) {
  if (disposed) return
  const isDark = document.documentElement.classList.contains('dark')
  const elements = stripe.elements({
    clientSecret,
    appearance: { theme: isDark ? 'night' : 'stripe', variables: { borderRadius: '8px' } },
  })
  elementsInstance = elements
  const paymentElement = elements.create('payment', {
    layout: 'tabs',
    paymentMethodOrder: ['alipay', 'wechat_pay', 'card', 'link'],
  } as Record<string, unknown>)
  paymentElement.mount('#stripe-payment-element')
  paymentElement.on('ready', () => { stripeReady.value = true })
}

async function handleGenericPay() {
  if (!stripeInstance || !elementsInstance || stripeSubmitting.value) return
  stripeSubmitting.value = true
  stripeError.value = ''
  try {
    const { error, paymentIntent } = await stripeInstance.confirmPayment({
      elements: elementsInstance,
      confirmParams: {
        return_url: window.location.origin + '/payment/result?order_id=' + route.query.order_id + '&status=success',
      },
      redirect: 'if_required',
    })
    if (disposed) return
    if (error) {
      stripeError.value = error.message || t('payment.result.failed')
    } else if (paymentIntent?.status === 'succeeded') {
      stripeSuccess.value = true
      scheduleClose()
    } else if (paymentIntent?.status === 'requires_payment_method' || paymentIntent?.status === 'canceled') {
      stripeError.value = t('payment.result.failed')
    } else {
      // Processing (or a state the SDK left open): success only once the order itself is paid.
      stripeProcessing.value = true
      startPolling()
    }
  } catch (err: unknown) {
    stripeError.value = extractI18nErrorMessage(err, t, 'payment.errors', t('payment.result.failed'))
  } finally {
    stripeSubmitting.value = false
  }
}

let pollTimer: ReturnType<typeof setInterval> | null = null

function startPolling() {
  const orderId = Number(route.query.order_id)
  if (!orderId || disposed) return
  pollTimer = setInterval(async () => {
    const o = await paymentStore.pollOrderStatus(orderId)
    if (!o || disposed) return
    if (o.status === 'COMPLETED' || o.status === 'PAID') {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
      stripeProcessing.value = false
      stripeSuccess.value = true
      wechatQrUrl.value = ''
      scheduleClose()
    } else if (stripeProcessing.value && ['FAILED', 'CANCELLED', 'EXPIRED'].includes(o.status)) {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
      stripeProcessing.value = false
      showPaymentElement.value = false
      stripeError.value = t('payment.result.failed')
    }
  }, 3000)
}

function scheduleClose() {
  if (disposed) return
  if (window.opener) {
    redirectTimer = setTimeout(() => { window.close() }, 2000)
  } else {
    redirectTimer = setTimeout(() => {
      router.push({ path: '/payment/result', query: { order_id: String(route.query.order_id || ''), status: 'success' } })
    }, 2000)
  }
}

onUnmounted(() => {
  disposed = true
  if (redirectTimer) clearTimeout(redirectTimer)
  if (pollTimer) clearInterval(pollTimer)
})
</script>

<style scoped>
.pd-popup {
  min-height: 100vh;
}
/* Stripe's own fields draw inside this box; it keeps their height before they arrive. */
.pd-stripe {
  min-height: 200px;
}
</style>
