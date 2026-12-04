<template>
  <AppLayout>
    <div class="pd-buy">
      <div v-if="loading" class="paper" aria-busy="true"><div class="pd-empty"><PayMark tone="wait" :size="40" /></div></div>
      <template v-else>
        <!-- Top-up / subscribe (hidden while paying and while a plan is being confirmed) -->
        <UiSegmented
          v-if="tabs.length > 1 && paymentPhase === 'select' && !selectedPlan"
          class="pd-tabs"
          :model-value="activeTab"
          :options="tabs.map((tab) => ({ value: tab.key, label: tab.label }))"
          :aria-label="t('payment.title')"
          @update:model-value="activeTab = $event as 'recharge' | 'subscription'"
        />
        <!-- Payment in progress (shared by recharge and subscription) -->
        <template v-if="paymentPhase === 'paying'">
          <PaymentStatusPanel
            :order-id="paymentState.orderId"
            :amount="paymentState.amount"
            :pay-amount="paymentState.payAmount"
            :qr-code="paymentState.qrCode"
            :expires-at="paymentState.expiresAt"
            :payment-type="paymentState.paymentType"
            :pay-url="paymentState.payUrl"
            :order-type="paymentState.orderType"
            :currency="paymentState.currency || selectedCurrency"
            :out-trade-no="paymentState.outTradeNo"
            :mobile-alipay-deep-link="paymentState.alipayMobilePrecreateDeepLink"
            @done="onPaymentDone"
            @success="onPaymentSuccess"
            @settled="onPaymentSettled"
          />
        </template>
        <!-- Tab content (select phase) -->
        <template v-else>
          <!-- Neither top-up nor subscriptions available (balance recharge disabled via API while subscriptions are off) -->
          <div v-if="tabs.length === 0" class="paper"><p class="pd-empty">{{ t('payment.billingUnavailable') }}</p></div>
          <!-- Top-up Tab: one paper, its blocks in the page's order: the account, the amount, the method, the details,
               the pay button. -->
          <section v-else-if="activeTab === 'recharge'" class="paper pd-buy__paper">
            <div class="pd-acct" data-testid="recharge-account">
              <div class="pd-acct__cell">
                <span class="pd-k">{{ t('payment.rechargeAccount') }}</span>
                <span class="pd-acct__name">{{ user?.username || '' }}</span>
              </div>
              <div class="pd-acct__cell pd-acct__cell--end">
                <span class="pd-k">{{ t('payment.currentBalance') }}</span>
                <span class="t-num2"><span class="u">$</span>{{ user?.balance?.toFixed(2) || '0.00' }}</span>
              </div>
            </div>
            <div v-if="enabledMethods.length === 0" class="pd-empty">{{ t('payment.notAvailable') }}</div>
            <!-- No <form> here: the admin's notice and help HTML must never be able to submit an order. Enter in the amount
                 field submits through AmountInput's submit event, and only while the button is enabled. -->
            <div v-else data-testid="recharge-form">
              <div class="pd-sec">
                <!-- 充值赠送活动文案（后台 Markdown 配置，空则不渲染） -->
                <div v-if="renderedBonusNotice" class="pd-md pd-notice" data-testid="recharge-bonus-notice" v-html="renderedBonusNotice"></div>
                <AmountInput
                  v-model="amount"
                  :amounts="[10, 20, 50, 100, 200, 500, 1000, 2000, 5000]"
                  :min="globalMinAmount"
                  :max="globalMaxAmount"
                  :bonus-tiers="rechargeBonusTiers"
                  :bonus-mode="rechargeBonusMode"
                  :multiplier="balanceRechargeMultiplier"
                  :currency="selectedCurrency"
                  :error="amountHint"
                  @submit="handleSubmitRecharge"
                />
              </div>
              <div v-if="enabledMethods.length >= 1" class="pd-sec">
                <PaymentMethodSelector :methods="methodOptions" :selected="selectedMethod" @select="selectedMethod = $event" />
              </div>
              <!-- Amount details: there with an amount, gone when it is cleared. The room opens and closes at once (layout
                   never animates); only the figures fade in. -->
              <div
                :class="['grid transition-opacity duration-200 ease-out', amountPayable ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0']"
                :inert="!amountPayable || undefined"
                data-testid="recharge-summary"
              >
                <div class="min-h-0 overflow-hidden">
                  <div class="pd-sec pd-sum">
                    <dl class="pd-kv">
                      <dt>{{ t('payment.paymentAmount') }}</dt>
                      <dd :class="{ 'is-struck': discountAmount > 0 }">{{ formatSelectedPaymentAmount(shownAmount) }}</dd>
                      <template v-if="discountAmount > 0">
                        <dt data-testid="recharge-discount-row">{{ t('payment.rechargeBonus.discountLabelWithPercent', { percent: formatRechargeBonusNumber(bonusQuote.percent) }) }}</dt>
                        <dd class="is-plus">−{{ formatSelectedPaymentAmount(shownDiscount) }}</dd>
                      </template>
                      <template v-if="feeRate > 0">
                        <dt>{{ t('payment.fee') }} ({{ feeRate }}%)</dt>
                        <dd>{{ formatSelectedPaymentAmount(shownFee) }}</dd>
                      </template>
                      <template v-if="showActualPay">
                        <dt class="is-total">{{ t('payment.actualPay') }}</dt>
                        <dd class="is-total">{{ formatSelectedPaymentAmount(shownTotal) }}</dd>
                      </template>
                      <template v-if="showBonusRow">
                        <dt data-testid="recharge-bonus-row">{{ t('payment.rechargeBonus.amountLabelWithPercent', { percent: formatRechargeBonusNumber(bonusQuote.percent) }) }}</dt>
                        <dd class="is-plus">+${{ shownBonus.toFixed(2) }}</dd>
                      </template>
                      <template v-if="showCreditedBalance">
                        <dt class="is-total" data-testid="recharge-credited-row">{{ t('payment.creditedBalance') }}</dt>
                        <dd class="is-total pd-sum__credit">${{ shownCredited.toFixed(2) }}</dd>
                      </template>
                    </dl>
                    <p v-if="balanceRechargeMultiplier !== 1" class="pd-sum__rate">
                      {{ t('payment.rechargeRatePreview', { currency: selectedCurrency, usd: balanceRechargeMultiplier.toFixed(2) }) }}
                    </p>
                  </div>
                </div>
              </div>
              <div class="pd-sec pd-go">
                <button type="button" class="btn btn--primary" :disabled="!canSubmit || submitting" data-testid="recharge-submit" @click="handleSubmitRecharge">
                  <template v-if="submitting"><Icon name="refresh" size="sm" class="animate-spin" />{{ t('common.processing') }}</template>
                  <span v-else class="pd-num">{{ rechargeButtonText }}</span>
                </button>
              </div>
            </div>
          </section>
          <!-- Subscribe Tab -->
          <template v-else-if="activeTab === 'subscription'">
            <!-- Subscription confirm (inline, replaces plan list): the plan, the method, the fee, then pay or go back. -->
            <section v-if="selectedPlan" class="paper pd-buy__paper">
              <div class="pd-acct pd-confirm">
                <div class="pd-acct__cell">
                  <h3 class="pd-acct__name">{{ selectedPlan.name }}</h3>
                </div>
                <div class="pd-acct__cell pd-acct__cell--end">
                  <span v-if="selectedPlan.original_price" class="pd-k pd-struck">{{ formatSelectedSubscriptionPaymentAmount(selectedPlan.original_price) }}</span>
                  <span class="pd-confirm__price"><span class="t-num2">{{ formatSelectedSubscriptionPaymentAmount(selectedPlan.price) }}</span><span class="pd-k">/ {{ planValiditySuffix }}</span></span>
                </div>
              </div>
              <div class="pd-sec">
                <p v-if="selectedPlan.description" class="pd-confirm__desc">{{ selectedPlan.description }}</p>
                <dl class="pd-kv pd-confirm__terms">
                  <dt>{{ t('payment.planCard.platform') }}</dt>
                  <dd>{{ platformLabel(selectedPlan.group_platform || '') }}</dd>
                  <dt>{{ t('payment.planCard.rate') }}</dt>
                  <dd class="pd-num">×{{ selectedPlan.rate_multiplier ?? 1 }}</dd>
                  <template v-if="planHasPeakRate(selectedPlan)">
                    <dt>{{ t('payment.planCard.peakRate') }}</dt>
                    <dd>{{ planPeakRateLabel(selectedPlan) }}</dd>
                  </template>
                  <template v-if="selectedPlan.daily_limit_usd != null">
                    <dt>{{ t('payment.planCard.dailyLimit') }}</dt>
                    <dd class="pd-num">${{ selectedPlan.daily_limit_usd }}</dd>
                  </template>
                  <template v-if="selectedPlan.weekly_limit_usd != null">
                    <dt>{{ t('payment.planCard.weeklyLimit') }}</dt>
                    <dd class="pd-num">${{ selectedPlan.weekly_limit_usd }}</dd>
                  </template>
                  <template v-if="selectedPlan.monthly_limit_usd != null">
                    <dt>{{ t('payment.planCard.monthlyLimit') }}</dt>
                    <dd class="pd-num">${{ selectedPlan.monthly_limit_usd }}</dd>
                  </template>
                  <template v-if="selectedPlan.daily_limit_usd == null && selectedPlan.weekly_limit_usd == null && selectedPlan.monthly_limit_usd == null">
                    <dt>{{ t('payment.planCard.quota') }}</dt>
                    <dd>{{ t('payment.planCard.unlimited') }}</dd>
                  </template>
                </dl>
              </div>
              <div v-if="enabledMethods.length >= 1" class="pd-sec">
                <PaymentMethodSelector :methods="subMethodOptions" :selected="selectedMethod" @select="selectedMethod = $event" />
              </div>
              <div v-if="feeRate > 0 && selectedPlan.price > 0" class="pd-sec pd-sum">
                <dl class="pd-kv">
                  <dt>{{ t('payment.amountLabel') }}</dt>
                  <dd>{{ formatSelectedPaymentAmount(subPaymentAmount) }}</dd>
                  <dt>{{ t('payment.fee') }} ({{ feeRate }}%)</dt>
                  <dd>{{ formatSelectedPaymentAmount(subFeeAmount) }}</dd>
                  <dt class="is-total">{{ t('payment.actualPay') }}</dt>
                  <dd class="is-total">{{ formatSelectedPaymentAmount(subTotalAmount) }}</dd>
                </dl>
              </div>
              <div class="pd-sec pd-go">
                <button type="button" class="btn btn--primary" :disabled="!canSubmitSubscription || submitting" @click="confirmSubscribe">
                  <template v-if="submitting"><Icon name="refresh" size="sm" class="animate-spin" />{{ t('common.processing') }}</template>
                  <span v-else class="pd-num">{{ t(selectedMethod === 'stripe_hosted' ? 'payment.hostedPay' : 'payment.createOrder') }} {{ formatSelectedPaymentAmount(subTotalAmount) }}</span>
                </button>
                <button type="button" class="btn btn--ghost" @click="selectedPlan = null">{{ t('common.cancel') }}</button>
              </div>
            </section>
            <!-- Plan list: the plans as cells of one paper, the active subscriptions as its last block -->
            <section v-else class="paper pd-buy__paper">
              <div v-if="checkout.plans.length === 0" class="pd-empty">{{ t('payment.noPlans') }}</div>
              <div v-else class="pd-sec pd-plans" :class="planGridClass">
                <SubscriptionPlanCard v-for="plan in checkout.plans" :key="plan.id" :plan="plan" :active-subscriptions="activeSubscriptions" @select="selectPlan" />
              </div>
              <!-- Round 18 (G1): the active subscriptions one field a column — the group, its platform, its rate, its
                   expiry and state. The group opens its current terms. -->
              <div v-if="activeSubscriptions.length > 0" class="pd-sec">
                <p class="pd-h">{{ t('payment.activeSubscription') }}</p>
                <DataTable :columns="subscriptionColumns" :data="activeSubscriptions" :loading="false" row-key="id" :scroll-label="t('payment.activeSubscription')" data-testid="active-subscriptions">
                  <template #cell-group="{ row }">
                    <button type="button" class="ld-link text-left" :aria-label="t('payDesk.subscriptionDetails', { group: groupName(row) })" @click="terms = row">
                      <BreakText :text="groupName(row)" kind="name" />
                    </button>
                  </template>
                  <template #cell-platform="{ row }">{{ platformLabel(row.group?.platform || '') }}</template>
                  <template #cell-rate="{ row }"><span class="pd-num">{{ row.group ? `×${row.group.rate_multiplier ?? 1}` : '—' }}</span></template>
                  <template #cell-expires_at="{ value }">
                    <div v-if="value" class="ld-c">
                      <span class="ld-c__p pd-num">{{ formatDateTimeToMinute(value) }}</span>
                      <span class="ld-c__s">{{ t('userSubscriptions.daysRemaining', { days: getDaysRemaining(value) }) }}</span>
                    </div>
                    <span v-else>{{ t('userSubscriptions.noExpiration') }}</span>
                  </template>
                  <template #cell-status><span class="ld-state is-quiet"><StatusDot tone="ok" />{{ t('userSubscriptions.status.active') }}</span></template>
                </DataTable>
              </div>
            </section>
          </template>
        </template>
        <!-- The admin's help (a line or two, an image): under the paper on the page's ground, not a paper of its own (round 11
             D2: a tall box round one line) -->
        <section v-if="(checkout.help_text || checkout.help_image_url) && paymentPhase === 'select' && !selectedPlan" class="pd-help-note" data-testid="payment-help">
          <div class="pd-help">
          <button v-if="checkout.help_image_url" type="button" class="pd-help__img" :aria-label="t('common.view')" @click="previewImage = checkout.help_image_url">
            <img :src="checkout.help_image_url" alt="" />
          </button>
          <div v-if="checkout.help_text" class="pd-md markdown-body" v-html="renderedHelpText"></div>
          </div>
        </section>
      </template>
    </div>
    <!-- Renewal Plan Selection Modal -->
    <Teleport to="body">
      <Transition name="modal">
        <div v-if="showRenewalModal" class="modal-overlay" @click.self="closeRenewalModal" ref="renewalRef" :style="{ zIndex: renewalLayer.zIndex.value, outline: 'none' }" tabindex="-1" @keydown.tab="renewalLayer.trapTab" role="dialog" aria-modal="true" :aria-label="t('payment.selectPlan')">
          <!-- The panel is a solid layer of its own; its shadow is drawn by the sibling (see BaseDialog, theme/crisp-text.css §3) -->
          <div class="modal-frame max-w-lg">
            <div class="modal-shade" aria-hidden="true"></div>
            <div class="modal-content max-w-lg">
              <div class="modal-header">
                <h3 class="modal-title">{{ t('payment.selectPlan') }}</h3>
                <button type="button" class="ld-op" :aria-label="t('common.close')" @click="closeRenewalModal"><Icon name="x" size="sm" /></button>
              </div>
              <div class="modal-body pd-renew">
                <SubscriptionPlanCard v-for="plan in renewalPlans" :key="plan.id" :plan="plan" :active-subscriptions="activeSubscriptions" @select="selectPlanFromModal" />
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
    <!-- Image Preview Overlay -->
    <Teleport to="body">
      <Transition name="modal">
        <div v-if="previewImage" class="modal-overlay pd-preview" @click="previewImage = ''" ref="imagePreviewRef" :style="{ zIndex: imagePreviewLayer.zIndex.value, outline: 'none' }" tabindex="-1" @keydown.tab="imagePreviewLayer.trapTab" role="dialog" aria-modal="true">
          <img :src="previewImage" alt="" class="pd-preview__img" />
        </div>
      </Transition>
    </Teleport>
    <SubscriptionTermsDialog v-if="terms" :subscription="terms" :utc-offset="appStore.cachedPublicSettings?.server_utc_offset" @close="terms = null" />
  </AppLayout>
</template>

<script setup lang="ts">
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { marked } from 'marked'
import { sanitizeHtml } from '@/utils/sanitize'
import '@/styles/announcement-markdown.css'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { usePaymentStore } from '@/stores/payment'
import { useSubscriptionStore } from '@/stores/subscriptions'
import { useAppStore } from '@/stores'
import { FeatureFlags, resolveFeatureFlag } from '@/utils/featureFlags'
import { paymentAPI } from '@/api/payment'
import { bindHostedRequest, hostedRequestKey, isStripeHostedUrl } from '@/components/payment/stripeHosted'
import { extractApiErrorMessage, extractI18nErrorMessage } from '@/utils/apiError'
import { isMobileDevice } from '@/utils/device'
import { hasPeakRate, formatPeakRateWindow, serverTimezoneLabel } from '@/utils/peak-rate'
import type { SubscriptionPlan, CheckoutInfoResponse, CreateOrderResult, OrderType } from '@/types/payment'
import { formatRechargeBonusNumber, normalizeRechargeBonusMode, normalizeRechargeBonusTiers, quoteRechargeBonus } from '@/utils/rechargeBonus'
import AppLayout from '@/components/layout/AppLayout.vue'
import AmountInput from '@/components/payment/AmountInput.vue'
import PaymentMethodSelector from '@/components/payment/PaymentMethodSelector.vue'
import { useTweenedNumber } from '@/components/payment/useTweenedNumber'
import { nearestPayableAmount } from '@/components/payment/payableAmount'
import { METHOD_ORDER, getPaymentPopupFeatures } from '@/components/payment/providerConfig'
import {
  PAYMENT_RECOVERY_STORAGE_KEY,
  buildCreateOrderPayload,
  clearPaymentRecoverySnapshot,
  decidePaymentLaunch,
  getVisibleMethods,
  normalizeVisibleMethod,
  readPaymentRecoverySnapshot,
  type PaymentRecoverySnapshot,
  writePaymentRecoverySnapshot,
} from '@/components/payment/paymentFlow'
import { platformLabel } from '@/utils/platformColors'
import type { UserSubscription } from '@/types'
import type { Column } from '@/components/common/types'
import { formatDateTimeToMinute } from '@/utils/format'
import BreakText from '@/components/common/BreakText.vue'
import DataTable from '@/components/common/DataTable.vue'
import SubscriptionTermsDialog from '@/components/payment/SubscriptionTermsDialog.vue'
import SubscriptionPlanCard from '@/components/payment/SubscriptionPlanCard.vue'
import PaymentStatusPanel from '@/components/payment/PaymentStatusPanel.vue'
import Icon from '@/components/icons/Icon.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import PayMark from '@/components/payment/PayMark.vue'
import '@/components/payment/payDesk.css'
import '@/components/desk/list/listDesk.css'
import { DEFAULT_PAYMENT_CURRENCY, formatPaymentAmount, normalizePaymentCurrency } from '@/components/payment/currency'
import { planValiditySuffix as validitySuffixOf } from '@/components/payment/validity'
import type { PaymentMethodOption } from '@/components/payment/PaymentMethodSelector.vue'
import { buildPaymentErrorToastMessage, describePaymentScenarioError } from './paymentUx'
import { hasWechatResumeQuery, parseWechatResumeRoute, stripWechatResumeQuery } from './paymentWechatResume'

const i18n = useI18n()
const { t } = i18n
const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const paymentStore = usePaymentStore()
const subscriptionStore = useSubscriptionStore()
const appStore = useAppStore()

const user = computed(() => authStore.user)
const activeSubscriptions = computed(() => subscriptionStore.activeSubscriptions)

function getDaysRemaining(expiresAt: string): number {
  const diff = new Date(expiresAt).getTime() - Date.now()
  return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)))
}

const terms = ref<UserSubscription | null>(null)
const groupName = (sub: UserSubscription) => sub.group?.name || t('payment.groupFallback', { id: sub.group_id })
const subscriptionColumns = computed<Column[]>(() => [
  { key: 'group', label: t('payment.admin.group'), wrap: 180 },
  { key: 'platform', label: t('payment.planCard.platform') },
  { key: 'rate', label: t('payment.planCard.rate'), align: 'right' },
  { key: 'expires_at', label: t('userSubscriptions.expires') },
  { key: 'status', label: t('payment.orders.status') }
])

const loading = ref(true)
const submitting = ref(false)
const hostedRedirecting = ref(false)
function resetHostedNavigation(event: PageTransitionEvent) {
  if (event.persisted && hostedRedirecting.value) {
    hostedRedirecting.value = false
    submitting.value = false
  }
}
onMounted(() => window.addEventListener('pageshow', resetHostedNavigation))
onBeforeUnmount(() => window.removeEventListener('pageshow', resetHostedNavigation))
const errorMessage = ref('')
const errorHintMessage = ref('')
const activeTab = ref<'recharge' | 'subscription'>('recharge')
const amount = ref<number | null>(null)
const selectedMethod = ref('')
const selectedPlan = ref<SubscriptionPlan | null>(null)
const previewImage = ref('')

const paymentPhase = ref<'select' | 'paying'>('select')

interface CreateOrderOptions {
  openid?: string
  wechatResumeToken?: string
  paymentType?: string
  isResume?: boolean
  mobileQrFallbackAttempted?: boolean
}

interface WeixinJSBridgeLike {
  invoke(
    action: string,
    payload: Record<string, unknown>,
    callback: (result: Record<string, unknown>) => void,
  ): void
}

function emptyPaymentState(): PaymentRecoverySnapshot {
  return {
    orderId: 0,
    amount: 0,
    qrCode: '',
    expiresAt: '',
    paymentType: '',
    payUrl: '',
    outTradeNo: '',
    clientSecret: '',
    intentId: '',
    currency: '',
    countryCode: '',
    paymentEnv: '',
    payAmount: 0,
    orderType: '',
    paymentMode: '',
    resumeToken: '',
    alipayMobilePrecreateDeepLink: false,
    createdAt: 0,
  }
}

function getWeixinJSBridge(): WeixinJSBridgeLike | undefined {
  return (window as Window & { WeixinJSBridge?: WeixinJSBridgeLike }).WeixinJSBridge
}

function waitForWeixinJSBridge(timeoutMs = 4000): Promise<WeixinJSBridgeLike | null> {
  const existing = getWeixinJSBridge()
  if (existing) return Promise.resolve(existing)

  return new Promise((resolve) => {
    let settled = false
    const finish = (bridge: WeixinJSBridgeLike | null) => {
      if (settled) return
      settled = true
      document.removeEventListener('WeixinJSBridgeReady', handleReady)
      document.removeEventListener('onWeixinJSBridgeReady', handleReady)
      window.clearTimeout(timer)
      resolve(bridge)
    }
    const handleReady = () => finish(getWeixinJSBridge() ?? null)
    const timer = window.setTimeout(() => finish(getWeixinJSBridge() ?? null), timeoutMs)
    document.addEventListener('WeixinJSBridgeReady', handleReady, false)
    document.addEventListener('onWeixinJSBridgeReady', handleReady, false)
  })
}

async function invokeWechatJsapiPayment(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const bridge = await waitForWeixinJSBridge()
  if (!bridge) {
    throw new Error('WECHAT_JSAPI_UNAVAILABLE')
  }
  return new Promise((resolve) => {
    bridge.invoke('getBrandWCPayRequest', payload, (result) => resolve(result || {}))
  })
}

const paymentState = ref<PaymentRecoverySnapshot>(emptyPaymentState())

function persistRecoverySnapshot(snapshot: PaymentRecoverySnapshot) {
  if (typeof window === 'undefined' || !snapshot.orderId) return
  writePaymentRecoverySnapshot(window.localStorage, snapshot, PAYMENT_RECOVERY_STORAGE_KEY)
}

function removeRecoverySnapshot() {
  if (typeof window === 'undefined') return
  clearPaymentRecoverySnapshot(window.localStorage, PAYMENT_RECOVERY_STORAGE_KEY)
}

function resetPayment() {
  paymentPhase.value = 'select'
  paymentState.value = emptyPaymentState()
  removeRecoverySnapshot()
}

async function redirectToPaymentResult(state: PaymentRecoverySnapshot): Promise<void> {
  const query: Record<string, string | undefined> = {}
  if (state.orderId > 0) {
    query.order_id = String(state.orderId)
  }
  if (state.outTradeNo) {
    query.out_trade_no = state.outTradeNo
  }
  if (state.resumeToken) {
    query.resume_token = state.resumeToken
  }
  await router.push({
    path: '/payment/result',
    query,
  })
}

function buildWechatOAuthAuthorizeUrl(
  authorizeUrl: string,
  context: { paymentType: string; orderType: OrderType; planId?: number; orderAmount: number },
): string {
  const normalizedUrl = authorizeUrl.trim()
  if (!normalizedUrl || typeof window === 'undefined') {
    return normalizedUrl
  }

  try {
    const targetUrl = new URL(normalizedUrl, window.location.origin)
    const redirectPath = targetUrl.searchParams.get('redirect') || '/purchase'
    const redirectUrl = new URL(redirectPath, window.location.origin)
    const paymentType = normalizeVisibleMethod(context.paymentType) || context.paymentType.trim() || 'wxpay'

    redirectUrl.searchParams.set('payment_type', paymentType)
    redirectUrl.searchParams.set('order_type', context.orderType)

    if (context.planId) {
      redirectUrl.searchParams.set('plan_id', String(context.planId))
    } else {
      redirectUrl.searchParams.delete('plan_id')
    }

    if (context.orderAmount > 0) {
      redirectUrl.searchParams.set('amount', String(context.orderAmount))
    } else {
      redirectUrl.searchParams.delete('amount')
    }

    targetUrl.searchParams.set('redirect', `${redirectUrl.pathname}${redirectUrl.search}`)
    return targetUrl.toString()
  } catch {
    return normalizedUrl
  }
}

function onPaymentDone() {
  const wasSubscription = paymentState.value.orderType === 'subscription'
  resetPayment()
  selectedPlan.value = null
  if (wasSubscription) {
    subscriptionStore.fetchActiveSubscriptions(true).catch(() => {})
  }
}

async function onPaymentSuccess() {
  const completedPayment = { ...paymentState.value }
  removeRecoverySnapshot()
  authStore.refreshUser()
  if (paymentState.value.orderType === 'subscription') {
    subscriptionStore.fetchActiveSubscriptions(true).catch(() => {})
  }
  await redirectToPaymentResult(completedPayment)
}

function onPaymentSettled() {
  removeRecoverySnapshot()
}

// All checkout data from single API call
const checkout = ref<CheckoutInfoResponse>({
  methods: {}, global_min: 0, global_max: 0,
  plans: [], balance_disabled: false, balance_recharge_multiplier: 1, subscription_usd_to_cny_rate: 0, recharge_fee_rate: 0, help_text: '', help_image_url: '', stripe_publishable_key: '',
  recharge_bonus_tiers: [], recharge_bonus_mode: 'bonus', recharge_bonus_notice: '',
})

const renderedHelpText = computed(() => sanitizeHtml(
  marked.parse(checkout.value.help_text || '', { async: false, gfm: true, breaks: false }),
))

// 充值赠送活动文案：后台 Markdown 配置，空字符串时金额卡顶部不渲染
const renderedBonusNotice = computed(() => {
  const raw = (checkout.value.recharge_bonus_notice || '').trim()
  if (!raw) return ''
  return sanitizeHtml(marked.parse(raw, { async: false, gfm: true, breaks: true }))
})

// 订阅功能开关（public settings 的 subscription_enabled，opt-out）。关闭后购买页只保留充值：
// 不再渲染「订阅」tab，只剩单个 tab 时顶部切换器也随之隐藏。
const subscriptionEnabled = computed(() => resolveFeatureFlag(appStore.cachedPublicSettings, FeatureFlags.subscription))

const tabs = computed(() => {
  const result: { key: 'recharge' | 'subscription'; label: string }[] = []
  if (!checkout.value.balance_disabled) result.push({ key: 'recharge', label: t('payment.tabTopUp') })
  if (subscriptionEnabled.value) result.push({ key: 'subscription', label: t('payment.tabSubscribe') })
  return result
})

// tab 列表随 checkout（balance_disabled）与订阅开关变化。当前 tab 不在列表里时收敛到第一个可用 tab，
// 两个方向都覆盖：关闭订阅 → 回到充值；仅订阅站点重新打开订阅 → 进入订阅。列表为空时模板展示不可用提示。
watch(tabs, (available) => {
  if (available.some((tab) => tab.key === activeTab.value)) return
  const leavingSubscription = activeTab.value === 'subscription'
  activeTab.value = available[0]?.key ?? 'recharge'
  if (leavingSubscription) selectedPlan.value = null
})

const visibleMethods = computed(() => getVisibleMethods(checkout.value.methods))
const enabledMethods = computed(() => Object.keys(visibleMethods.value))
const validAmount = computed(() => amount.value ?? 0)
const balanceRechargeMultiplier = computed(() => {
  const multiplier = checkout.value.balance_recharge_multiplier
  return Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1
})
// 订阅 CNY 换算汇率（1 USD = X CNY）。0 = 未配置，订阅保持 price 直付（与后端 opt-in 条件严格镜像）。
const subscriptionUsdToCnyRate = computed(() => {
  const rate = checkout.value.subscription_usd_to_cny_rate
  return Number.isFinite(rate) && rate > 0 ? rate : 0
})
const rechargeBonusTiers = computed(() => normalizeRechargeBonusTiers(checkout.value.recharge_bonus_tiers))
const rechargeBonusMode = computed(() => normalizeRechargeBonusMode(checkout.value.recharge_bonus_mode))

/** One plan: one card as wide as a card is (round 18: no empty track beside it); two: two halves; more: three across. */
const planGridClass = computed(() => {
  const count = checkout.value.plans.length
  return count === 1 ? 'pd-plans--1' : count === 2 ? 'pd-plans--2' : 'pd-plans--3'
})

// Check if an amount fits a method's [min, max]. 0 = no limit.
function amountFitsMethod(amt: number, methodType: string): boolean {
  if (amt <= 0) return true
  const ml = visibleMethods.value[methodType]
  if (!ml) return false
  if (ml.single_min > 0 && amt < ml.single_min) return false
  if (ml.single_max > 0 && amt > ml.single_max) return false
  return true
}

// Visible methods decide the amount range shown to users.
const globalMinAmount = computed(() => {
  const limits = Object.values(visibleMethods.value)
  if (limits.length === 0) return 0
  if (limits.some(limit => limit.single_min <= 0)) return 0
  return Math.min(...limits.map(limit => limit.single_min))
})
const globalMaxAmount = computed(() => {
  const limits = Object.values(visibleMethods.value)
  if (limits.length === 0) return 0
  if (limits.some(limit => limit.single_max <= 0)) return 0
  return Math.max(...limits.map(limit => limit.single_max))
})

// Selected method's limits (for validation and error messages)
const selectedLimit = computed(() => visibleMethods.value[selectedMethod.value])
const selectedCurrency = computed(() => normalizePaymentCurrency(selectedLimit.value?.currency))
const localeCode = computed(() => {
  const raw = i18n.locale as unknown
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object' && 'value' in raw) {
    return String((raw as { value?: string }).value || '')
  }
  return undefined
})

function currencyFractionDigits(currency: string): number {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

function roundPaymentAmount(value: number, currency: string): number {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** currencyFractionDigits(currency)
  return Math.round(value * factor) / factor
}

function ceilPaymentAmount(value: number, currency: string): number {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** currencyFractionDigits(currency)
  // A product such as 1.1 × 100 lands a hair above a whole unit; read it back to 9 places first.
  return Math.ceil(Number((value * factor).toFixed(9))) / factor
}

/** Whether an amount fits the currency's smallest unit (whole yen; cents; three places for the dinars). */
function fitsCurrencyUnit(value: number, currency: string): boolean {
  const scaled = value * 10 ** currencyFractionDigits(currency)
  return Math.abs(scaled - Math.round(scaled)) < 1e-6
}

/** A base plus the top-up fee, as the backend works it: the fee rounded up to the currency's unit, then added. */
function withRechargeFee(base: number, currency: string): number {
  if (feeRate.value <= 0 || base <= 0) return base
  return roundPaymentAmount(base + ceilPaymentAmount((base * feeRate.value) / 100, currency), currency)
}

/** The top-up's pay base in a currency: the typed amount, or its discount worked to that currency's unit. */
function rechargePayBaseFor(value: number, currency: string): number {
  return quoteRechargeBonus(rechargeBonusTiers.value, value, {
    multiplier: balanceRechargeMultiplier.value,
    mode: rechargeBonusMode.value,
    currencyDigits: currencyFractionDigits(currency),
  }).payBase
}

/** What a top-up pays through a method (fee included, in the method's currency): the figure its limits are held to. */
function rechargeTotalFor(value: number, method: string): number {
  const currency = normalizePaymentCurrency(visibleMethods.value[method]?.currency)
  return withRechargeFee(rechargePayBaseFor(value, currency), currency)
}

function subscriptionPaymentAmountForCurrency(value: number, currency: string): number {
  const rate = subscriptionUsdToCnyRate.value
  if (rate <= 0 || currency !== DEFAULT_PAYMENT_CURRENCY) return roundPaymentAmount(value, currency)
  return roundPaymentAmount(value * rate, currency)
}

function formatSelectedPaymentAmount(value: number): string {
  return formatPaymentAmount(value, selectedCurrency.value, localeCode.value)
}

function formatSelectedSubscriptionPaymentAmount(value: number): string {
  return formatSelectedPaymentAmount(subscriptionPaymentAmountForCurrency(value, selectedCurrency.value))
}

// 充值优惠：阈值按输入金额命中；赠金模式按到账基数（输入 × 倍率）加赠送，折扣模式按百分比减实付。
// 与后端 quoteRechargeBonus 一致；渠道限额、手续费、实付都按折后基数（payBaseAmount）计算，提交仍发送输入金额。
const bonusQuote = computed(() => quoteRechargeBonus(rechargeBonusTiers.value, validAmount.value, {
  multiplier: balanceRechargeMultiplier.value,
  mode: rechargeBonusMode.value,
  currencyDigits: currencyFractionDigits(selectedCurrency.value),
}))
const payBaseAmount = computed(() => bonusQuote.value.payBase)
const discountAmount = computed(() => roundPaymentAmount(validAmount.value - payBaseAmount.value, selectedCurrency.value))
const creditedAmount = computed(() => bonusQuote.value.credited)
const showBonusRow = computed(() => bonusQuote.value.mode !== 'discount' && bonusQuote.value.bonus > 0)
const showCreditedBalance = computed(() => balanceRechargeMultiplier.value !== 1 || bonusQuote.value.percent > 0)

/** Whether a method takes the typed top-up: its limits held to what it would charge, fee included. */
function rechargeFitsMethod(method: string): boolean {
  return amountFitsMethod(rechargeTotalFor(validAmount.value, method), method)
}

const methodOptions = computed<PaymentMethodOption[]>(() =>
  enabledMethods.value.map((type) => {
    const ml = visibleMethods.value[type]
    return {
      type,
      display_name: ml?.display_name,
      fee_rate: ml?.fee_rate ?? 0,
      available: ml?.available !== false && rechargeFitsMethod(type),
    }
  })
)

const feeRate = computed(() => checkout.value?.recharge_fee_rate ?? 0)
// The confirm figures, to the selected currency's unit: the backend charges exactly these (fee.go, rounded up).
const totalAmount = computed(() => withRechargeFee(payBaseAmount.value, selectedCurrency.value))
const feeAmount = computed(() => roundPaymentAmount(totalAmount.value - payBaseAmount.value, selectedCurrency.value))
const showActualPay = computed(() => feeRate.value > 0 || discountAmount.value > 0)
/** The typed amount fits the selected currency's unit (the backend refuses 10.5 yen). */
const amountFitsCurrency = computed(() => fitsCurrencyUnit(validAmount.value, selectedCurrency.value))

const amountError = computed(() => {
  if (validAmount.value <= 0) return ''
  if (!amountFitsCurrency.value) {
    const digits = currencyFractionDigits(selectedCurrency.value)
    return digits === 0
      ? t('payment.amountWholeUnits', { currency: selectedCurrency.value })
      : t('payment.amountDecimalPlaces', { currency: selectedCurrency.value, digits })
  }
  // No method can handle this amount
  if (!enabledMethods.value.some((m) => rechargeFitsMethod(m))) {
    return t('payment.amountNoMethod')
  }
  // Selected method can't handle this amount (but others can)
  const ml = selectedLimit.value
  if (ml) {
    if (ml.single_min > 0 && totalAmount.value < ml.single_min) return t('payment.amountTooLow', { min: formatSelectedPaymentAmount(ml.single_min) })
    if (ml.single_max > 0 && totalAmount.value > ml.single_max) return t('payment.amountTooHigh', { max: formatSelectedPaymentAmount(ml.single_max) })
  }
  return ''
})

const canSubmit = computed(() =>
  validAmount.value > 0
    && amountFitsCurrency.value
    && rechargeFitsMethod(selectedMethod.value)
    && selectedLimit.value?.available !== false
)

// An amount no method takes is treated like no amount: the details fold away and the (disabled) button names only
// the action; the note inside the field is all that is said about it. Display only: limits and amounts are untouched.
const amountPayable = computed(() => validAmount.value > 0 && !amountError.value)

// The note inside the amount field. Method limits apply to the pay base, which a discount tier makes lower than the
// typed amount, so a "too low / too high" note names the nearest amount the user can actually type and submit
// (worked back through the same quote, to the cent). When that cannot be confirmed, the note names the limit on the
// discounted amount instead. Only the note changes: the limit checks and the amounts are untouched.
const amountHint = computed(() => {
  if (!amountError.value) return ''
  if (!amountFitsCurrency.value) return amountError.value
  const base = totalAmount.value
  const usable = enabledMethods.value.some((m) => rechargeFitsMethod(m))
  const considered = usable ? [selectedMethod.value] : enabledMethods.value
  const ranges = considered
    .map((m) => visibleMethods.value[m])
    .filter((limit): limit is NonNullable<typeof limit> => !!limit)
    .map((limit) => ({ min: limit.single_min, max: limit.single_max }))
  if (ranges.length === 0) return amountError.value
  const tooLow = ranges.every((r) => r.min > 0 && base < r.min)
  const tooHigh = ranges.every((r) => r.max > 0 && base > r.max)
  if (!tooLow && !tooHigh) return amountError.value
  // The nearest amount that can be typed: in the currency's unit (whole yen), its total within the limits.
  const currency = selectedCurrency.value
  const totalOf = (value: number) => withRechargeFee(rechargePayBaseFor(value, currency), currency)
  const nearest = nearestPayableAmount(
    validAmount.value,
    tooLow ? 'up' : 'down',
    ranges,
    totalOf,
    rechargeBonusTiers.value.map((tier) => tier.min_amount),
  )
  const unit = 10 ** currencyFractionDigits(currency)
  const typeable = nearest === null ? null : (tooLow ? Math.ceil(nearest * unit - 1e-6) : Math.floor(nearest * unit + 1e-6)) / unit
  const payable = typeable !== null && ranges.some((r) => (r.min <= 0 || totalOf(typeable) >= r.min) && (r.max <= 0 || totalOf(typeable) <= r.max)) ? typeable : null
  if (payable !== null) {
    return tooLow
      ? t('payment.amountTooLow', { min: formatSelectedPaymentAmount(payable) })
      : t('payment.amountTooHigh', { max: formatSelectedPaymentAmount(payable) })
  }
  return tooLow
    ? t('payment.payAmountTooLow', { min: formatSelectedPaymentAmount(Math.min(...ranges.map((r) => r.min))) })
    : t('payment.payAmountTooHigh', { max: formatSelectedPaymentAmount(Math.max(...ranges.map((r) => r.max))) })
})

// Display copies of the detail rows only: they glide to a new value instead of jumping. Never used for the button,
// the amount field, validation or the order.
// While the details are folded away the figures read as zero, so they keep the last figure as they fold and the next
// payable amount appears as it is rather than gliding from an out-of-range one.
const shownWhenPayable = (value: () => number) => useTweenedNumber(() => (amountPayable.value ? value() : 0))
const shownAmount = shownWhenPayable(() => validAmount.value)
const shownDiscount = shownWhenPayable(() => discountAmount.value)
const shownFee = shownWhenPayable(() => feeAmount.value)
const shownTotal = shownWhenPayable(() => totalAmount.value)
const shownBonus = shownWhenPayable(() => bonusQuote.value.bonus)
const shownCredited = shownWhenPayable(() => creditedAmount.value)

// The button is what the user confirms, so it shows the exact total that will be ordered, never a gliding figure.
// Without a payable amount the (disabled) button names the action only.
const rechargeButtonText = computed(() => {
  const action = t(selectedMethod.value === 'stripe_hosted' ? 'payment.hostedPay' : 'payment.createOrder')
  return amountPayable.value ? `${action} ${formatSelectedPaymentAmount(totalAmount.value)}` : action
})

const subPaymentAmount = computed(() => {
  const price = selectedPlan.value?.price ?? 0
  return subscriptionPaymentAmountForCurrency(price, selectedCurrency.value)
})

const subFeeAmount = computed(() => {
  if (feeRate.value <= 0 || subPaymentAmount.value <= 0) return 0
  return ceilPaymentAmount((subPaymentAmount.value * feeRate.value) / 100, selectedCurrency.value)
})

const subTotalAmount = computed(() => {
  if (feeRate.value <= 0 || subPaymentAmount.value <= 0) return subPaymentAmount.value
  return roundPaymentAmount(subPaymentAmount.value + subFeeAmount.value, selectedCurrency.value)
})

function subscriptionTotalAmountForCurrency(value: number, currency: string): number {
  const paymentAmount = subscriptionPaymentAmountForCurrency(value, currency)
  if (feeRate.value <= 0 || paymentAmount <= 0) return paymentAmount
  const fee = ceilPaymentAmount((paymentAmount * feeRate.value) / 100, currency)
  return roundPaymentAmount(paymentAmount + fee, currency)
}

// Subscription-specific: method options based on gateway pay amount
const subMethodOptions = computed<PaymentMethodOption[]>(() => {
  const price = selectedPlan.value?.price ?? 0
  return enabledMethods.value.map((type) => {
    const ml = visibleMethods.value[type]
    const currency = normalizePaymentCurrency(ml?.currency)
    return {
      type,
      display_name: ml?.display_name,
      fee_rate: ml?.fee_rate ?? 0,
      available: ml?.available !== false && amountFitsMethod(subscriptionTotalAmountForCurrency(price, currency), type),
    }
  })
})

const canSubmitSubscription = computed(() =>
  selectedPlan.value !== null
    && amountFitsMethod(subTotalAmount.value, selectedMethod.value)
    && selectedLimit.value?.available !== false
)

// Auto-switch to first available method when current selection can't handle the amount (its total, fee included)
watch(() => [validAmount.value, selectedMethod.value] as const, ([amt, method]) => {
  if (amt <= 0 || rechargeFitsMethod(method)) return
  const available = enabledMethods.value.find((m) => rechargeFitsMethod(m))
  if (available) selectedMethod.value = available
})

// Renewal modal state
const showRenewalModal = ref(false)
const renewGroupId = ref<number | null>(null)
const renewalPlans = computed(() => {
  if (renewGroupId.value == null) return []
  return checkout.value.plans.filter(p => p.group_id === renewGroupId.value)
})

const planValiditySuffix = computed(() => {
  if (!selectedPlan.value) return ''
  return validitySuffixOf(selectedPlan.value, t)
})

function planHasPeakRate(plan: SubscriptionPlan): boolean {
  return hasPeakRate(plan)
}

function planPeakRateLabel(plan: SubscriptionPlan): string {
  return formatPeakRateWindow(plan, serverTimezoneLabel(appStore.cachedPublicSettings?.server_utc_offset))
}

function selectPlan(plan: SubscriptionPlan) {
  selectedPlan.value = plan
  errorMessage.value = ''
}

function selectPlanFromModal(plan: SubscriptionPlan) {
  showRenewalModal.value = false
  renewGroupId.value = null
  selectedPlan.value = plan
  errorMessage.value = ''
}

function closeRenewalModal() {
  showRenewalModal.value = false
  renewGroupId.value = null
}

async function handleSubmitRecharge() {
  if (!canSubmit.value || submitting.value) return
  await createOrder(validAmount.value, 'balance')
}

async function confirmSubscribe() {
  if (!selectedPlan.value || submitting.value) return
  await createOrder(selectedPlan.value.price, 'subscription', selectedPlan.value.id)
}

async function createOrder(orderAmount: number, orderType: OrderType, planId?: number, options: CreateOrderOptions = {}) {
  submitting.value = true
  errorMessage.value = ''
  errorHintMessage.value = ''
  const requestType = normalizeVisibleMethod(options.paymentType || selectedMethod.value) || options.paymentType || selectedMethod.value
  try {
    const payload = buildCreateOrderPayload({
      amount: orderAmount,
      paymentType: requestType,
      orderType,
      planId,
      origin: typeof window !== 'undefined' ? window.location.origin : '',
      isMobile: isMobileDevice(),
      isWechatBrowser: typeof window !== 'undefined' && /MicroMessenger/i.test(window.navigator.userAgent),
      forceQRCode: !!(checkout.value.alipay_force_qrcode && normalizeVisibleMethod(requestType) === 'alipay'),
      mobilePrecreateDeepLink: checkout.value.alipay_mobile_precreate_deep_link === true,
    })
    if (options.openid) {
      payload.openid = options.openid
    }
    if (options.wechatResumeToken) {
      payload.wechat_resume_token = options.wechatResumeToken
    }

    const requestKey = requestType === 'stripe_hosted'
      ? hostedRequestKey(window.sessionStorage, authStore.user?.id || 0, payload) : undefined
    const result = await (requestKey ? paymentStore.createOrder(payload, requestKey) : paymentStore.createOrder(payload)) as CreateOrderResult & { resume_token?: string }
    if (requestType === 'stripe_hosted') {
      bindHostedRequest(window.sessionStorage, authStore.user?.id || 0, payload, result.order_id)
      if (result.status === 'PENDING' && result.pay_url && isStripeHostedUrl(result.pay_url)) {
        window.location.assign(result.pay_url)
        hostedRedirecting.value = true
      } else {
        await router.push({ path: '/payment/result', query: { order_id: result.order_id, out_trade_no: result.out_trade_no } })
      }
      return
    }
    const openWindow = (url: string) => {
      const win = window.open(url, 'paymentPopup', getPaymentPopupFeatures())
      if (!win || win.closed) {
        window.location.href = url
      }
    }
    const visibleMethod = normalizeVisibleMethod(requestType) || requestType
    // When user clicks the dedicated Stripe button, leave method blank so the
    // landing page renders Stripe's full Payment Element (card/link/alipay/wxpay).
    const stripeMethod = visibleMethod === 'stripe'
      ? ''
      : visibleMethod === 'wxpay' ? 'wechat_pay' : 'alipay'
    const stripeRouteUrl = result.client_secret && visibleMethod !== 'airwallex'
      ? router.resolve({
        path: '/payment/stripe',
        query: {
          order_id: String(result.order_id),
          client_secret: result.client_secret,
          method: stripeMethod || undefined,
          resume_token: result.resume_token || undefined,
        },
      }).href
      : ''
    const airwallexRouteUrl = result.client_secret && result.intent_id
      ? router.resolve({
        path: '/payment/airwallex',
        query: {
          order_id: String(result.order_id),
          out_trade_no: result.out_trade_no || undefined,
          resume_token: result.resume_token || undefined,
        },
      }).href
      : ''
    const decision = decidePaymentLaunch(result, {
      visibleMethod,
      orderType,
      isMobile: isMobileDevice(),
      isWechatBrowser: typeof window !== 'undefined' && /MicroMessenger/i.test(window.navigator.userAgent),
      forceQRCode: !!(checkout.value.alipay_force_qrcode && visibleMethod === 'alipay'),
      mobilePrecreateDeepLink: checkout.value.alipay_mobile_precreate_deep_link === true,
      stripePopupUrl: stripeRouteUrl,
      stripeRouteUrl,
      airwallexRouteUrl,
    })

    if (decision.kind === 'wechat_oauth' && decision.oauth?.authorize_url) {
      window.location.href = buildWechatOAuthAuthorizeUrl(decision.oauth.authorize_url, {
        paymentType: visibleMethod,
        orderType,
        planId,
        orderAmount,
      })
      return
    }

    if (decision.kind === 'unhandled') {
      applyScenarioError({ reason: 'UNHANDLED_PAYMENT_SCENARIO' }, visibleMethod)
      return
    }

    paymentState.value = decision.paymentState
    paymentPhase.value = 'paying'
    persistRecoverySnapshot(decision.recovery)

    if (decision.kind === 'stripe_popup') {
      openWindow(decision.paymentState.payUrl)
      return
    }
    if (decision.kind === 'stripe_route') {
      window.location.href = decision.paymentState.payUrl
      return
    }
    if (decision.kind === 'airwallex_route') {
      window.location.href = decision.paymentState.payUrl
      return
    }
    if (decision.kind === 'wechat_jsapi' && decision.jsapi) {
      try {
        const jsapiResult = await invokeWechatJsapiPayment(decision.jsapi as Record<string, unknown>)
        const errMsg = String(jsapiResult.err_msg || '').toLowerCase()
        if (errMsg.includes('cancel')) {
          appStore.showInfo(t('payment.qr.cancelled'))
          resetPayment()
        } else if (errMsg && !errMsg.includes('ok')) {
          resetPayment()
          const fallbackApplied = await attemptMobileQrFallback(
            { reason: 'WECHAT_JSAPI_FAILED', message: errMsg },
            {
              orderAmount,
              orderType,
              planId,
              paymentType: visibleMethod,
              attempted: options.mobileQrFallbackAttempted === true,
            },
          )
          if (!fallbackApplied) {
            applyScenarioError({ reason: 'WECHAT_JSAPI_FAILED', message: errMsg }, visibleMethod)
          }
        } else {
          const resultState = { ...decision.paymentState }
          resetPayment()
          await redirectToPaymentResult(resultState)
        }
      } catch (err: unknown) {
        resetPayment()
        const fallbackApplied = await attemptMobileQrFallback(err, {
          orderAmount,
          orderType,
          planId,
          paymentType: visibleMethod,
          attempted: options.mobileQrFallbackAttempted === true,
        })
        if (!fallbackApplied) {
          throw err
        }
      }
      return
    }
    if (decision.kind === 'redirect_waiting' && decision.paymentState.payUrl) {
      if (isMobileDevice()) {
        window.location.href = decision.paymentState.payUrl
        return
      }
      openWindow(decision.paymentState.payUrl)
    }
  } catch (err: unknown) {
    const apiErr = err as Record<string, unknown>
    if (apiErr.reason === 'TOO_MANY_PENDING') {
      const metadata = apiErr.metadata as Record<string, unknown> | undefined
      errorMessage.value = t('payment.errors.tooManyPending', { max: metadata?.max || '' })
      errorHintMessage.value = ''
    } else if (apiErr.reason === 'CANCEL_RATE_LIMITED') {
      errorMessage.value = t('payment.errors.cancelRateLimited')
      errorHintMessage.value = ''
    } else if (await attemptMobileQrFallback(err, {
      orderAmount,
      orderType,
      planId,
      paymentType: requestType,
      attempted: options.mobileQrFallbackAttempted === true,
    })) {
      return
    } else {
      const handled = applyScenarioError(
        err,
        normalizeVisibleMethod(options.paymentType || selectedMethod.value) || selectedMethod.value,
      )
      if (!handled) {
        errorMessage.value = extractI18nErrorMessage(err, t, 'payment.errors', extractApiErrorMessage(err, t('payment.result.failed')))
        errorHintMessage.value = ''
      }
      if (handled) {
        return
      }
    }
    appStore.showError(buildPaymentErrorToastMessage(errorMessage.value, errorHintMessage.value))
  } finally {
    if (!hostedRedirecting.value) submitting.value = false
  }
}

interface MobileQrFallbackContext {
  orderAmount: number
  orderType: OrderType
  planId?: number
  paymentType: string
  attempted: boolean
}

function shouldFallbackToDesktopQr(err: unknown, paymentMethod: string, attempted: boolean): boolean {
  if (attempted || !isMobileDevice()) {
    return false
  }

  const normalizedMethod = normalizeVisibleMethod(paymentMethod) || paymentMethod
  const reason = typeof err === 'object' && err && 'reason' in err && typeof err.reason === 'string'
    ? err.reason
    : ''
  const message = err instanceof Error
    ? err.message
    : (typeof err === 'object' && err && 'message' in err && typeof err.message === 'string'
      ? err.message
      : '')
  const normalizedMessage = message.toLowerCase()

  if (normalizedMethod === 'wxpay') {
    return reason === 'WECHAT_H5_NOT_AUTHORIZED'
      || reason === 'WECHAT_PAYMENT_MP_NOT_CONFIGURED'
      || reason === 'WECHAT_JSAPI_FAILED'
      || reason === 'PAYMENT_GATEWAY_ERROR'
      || reason === 'UNHANDLED_PAYMENT_SCENARIO'
      || normalizedMessage.includes('weixinjsbridge is unavailable')
      || normalizedMessage.includes('wechat_jsapi_unavailable')
  }

  if (normalizedMethod === 'alipay') {
    return reason === 'PAYMENT_GATEWAY_ERROR' || reason === 'UNHANDLED_PAYMENT_SCENARIO'
  }

  return false
}

async function attemptMobileQrFallback(err: unknown, context: MobileQrFallbackContext): Promise<boolean> {
  if (!shouldFallbackToDesktopQr(err, context.paymentType, context.attempted)) {
    return false
  }

  try {
    const visibleMethod = normalizeVisibleMethod(context.paymentType) || context.paymentType
    const payload = buildCreateOrderPayload({
      amount: context.orderAmount,
      paymentType: visibleMethod,
      orderType: context.orderType,
      planId: context.planId,
      origin: typeof window !== 'undefined' ? window.location.origin : '',
      isMobile: false,
      isWechatBrowser: false,
    })
    const result = await paymentStore.createOrder(payload) as CreateOrderResult & { resume_token?: string }
    const stripeMethod = visibleMethod === 'wxpay' ? 'wechat_pay' : 'alipay'
    const stripeRouteUrl = result.client_secret
      ? router.resolve({
        path: '/payment/stripe',
        query: {
          order_id: String(result.order_id),
          client_secret: result.client_secret,
          method: stripeMethod,
          resume_token: result.resume_token || undefined,
        },
      }).href
      : ''
    const decision = decidePaymentLaunch(result, {
      visibleMethod,
      orderType: context.orderType,
      isMobile: false,
      isWechatBrowser: false,
      stripePopupUrl: stripeRouteUrl,
      stripeRouteUrl,
    })

    if (decision.kind !== 'qr_waiting' || !decision.paymentState.qrCode) {
      return false
    }

    errorMessage.value = ''
    errorHintMessage.value = ''
    paymentState.value = decision.paymentState
    paymentPhase.value = 'paying'
    persistRecoverySnapshot(decision.recovery)
    appStore.showWarning(t('payment.errors.mobilePaymentFallbackToQr'))
    return true
  } catch {
    return false
  }
}

function applyScenarioError(err: unknown, paymentMethod: string): boolean {
  const descriptor = describePaymentScenarioError(err, {
    paymentMethod,
    isMobile: isMobileDevice(),
    isWechatBrowser: typeof window !== 'undefined' && /MicroMessenger/i.test(window.navigator.userAgent),
  })
  if (!descriptor) {
    errorMessage.value = ''
    errorHintMessage.value = ''
    return false
  }
  errorMessage.value = t(descriptor.messageKey)
  errorHintMessage.value = descriptor.hintKey ? t(descriptor.hintKey) : ''
  appStore.showError(buildPaymentErrorToastMessage(errorMessage.value, errorHintMessage.value))
  return true
}

async function resumeWechatPaymentFromQuery() {
  const resume = parseWechatResumeRoute(route.query, checkout.value.plans, validAmount.value)
  if (!resume) {
    return
  }

  selectedMethod.value = resume.paymentType
  if (resume.orderType === 'balance' && resume.orderAmount > 0) {
    amount.value = resume.orderAmount
  }
  if (resume.orderType === 'subscription' && resume.planId) {
    selectedPlan.value = checkout.value.plans.find(plan => plan.id === resume.planId) ?? null
  }

  await router.replace({ path: route.path, query: stripWechatResumeQuery(route.query) })

  if (resume.wechatResumeToken) {
    await createOrder(0, resume.orderType, resume.planId, {
      wechatResumeToken: resume.wechatResumeToken,
      paymentType: resume.paymentType,
      isResume: true,
    })
    return
  }

  if (resume.orderAmount > 0 && resume.openid) {
    await createOrder(resume.orderAmount, resume.orderType, resume.planId, {
      openid: resume.openid,
      paymentType: resume.paymentType,
      isResume: true,
    })
  }
}

onMounted(async () => {
  try {
    const res = await paymentAPI.getCheckoutInfo()
    if (!res.data?.methods || !Array.isArray(res.data.plans)) {
      throw new Error(t('payDesk.checkoutUnavailable'))
    }
    checkout.value = res.data
    if (enabledMethods.value.length) {
      const order: readonly string[] = METHOD_ORDER
      const sorted = [...enabledMethods.value].sort((a, b) => {
        const ai = order.indexOf(a)
        const bi = order.indexOf(b)
        return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
      })
      selectedMethod.value = sorted[0]
    }
    if (typeof window !== 'undefined') {
      if (hasWechatResumeQuery(route.query)) {
        removeRecoverySnapshot()
      }
      const routeResumeToken = typeof route.query.resume_token === 'string'
        ? route.query.resume_token
        : typeof route.query.wechat_resume_token === 'string'
          ? route.query.wechat_resume_token
          : undefined
      const restored = readPaymentRecoverySnapshot(
        window.localStorage.getItem(PAYMENT_RECOVERY_STORAGE_KEY),
        { resumeToken: routeResumeToken },
      )
      if (restored && restored.paymentType !== 'stripe_hosted') {
        paymentState.value = restored
        paymentPhase.value = 'paying'
        const restoredMethod = normalizeVisibleMethod(restored.paymentType)
          || (visibleMethods.value[restored.paymentType] ? restored.paymentType : '')
        if (restoredMethod) {
          selectedMethod.value = restoredMethod
        }
      } else {
        removeRecoverySnapshot()
      }
    }
    await resumeWechatPaymentFromQuery()
    // balance_disabled → the tabs watcher above moves activeTab to the subscription tab (when enabled).
    // Handle renewal navigation: ?tab=subscription&group=123 (ignored when subscriptions are disabled)
    if (route.query.tab === 'subscription' && subscriptionEnabled.value) {
      activeTab.value = 'subscription'
      if (route.query.group) {
        const groupId = Number(route.query.group)
        const groupPlans = checkout.value.plans.filter(p => p.group_id === groupId)
        if (groupPlans.length === 1) {
          selectedPlan.value = groupPlans[0]
        } else if (groupPlans.length > 1) {
          renewGroupId.value = groupId
          showRenewalModal.value = true
        }
      }
    }
  } catch (err: unknown) { appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error'))) }
  finally { loading.value = false }
  // Fetch active subscriptions (uses cache, non-blocking); skipped when the subscription feature is off
  if (subscriptionEnabled.value) {
    subscriptionStore.fetchActiveSubscriptions().catch(() => {})
  }
})

// Hand-built modals are layers of the overlay stack (design spec 0.2): drawn in opening order, the page inert
// below, focus and Tab inside, Escape closes the top one, focus goes back when it closes.
const renewalRef = ref<HTMLElement | null>(null)
const renewalLayer = useOverlayLayer(() => showRenewalModal.value, { root: renewalRef, floor: 50, onEscape: () => closeRenewalModal() })
const imagePreviewRef = ref<HTMLElement | null>(null)
const imagePreviewLayer = useOverlayLayer(() => !!previewImage.value, { root: imagePreviewRef, floor: 60, onEscape: () => { previewImage.value = '' } })
</script>

<style scoped>
.pd-tabs {
  align-self: flex-start;
}
.pd-buy__paper {
  overflow: hidden;
}
.pd-sum__rate {
  margin: 10px 0 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.pd-sum__credit {
  font-size: var(--fs-title);
}
.pd-struck {
  text-decoration: line-through;
}
.pd-confirm {
  align-items: end;
}
.pd-confirm__price {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  color: var(--ink-1);
  white-space: nowrap;
}
.pd-confirm__desc {
  margin: 0 0 12px;
  color: var(--ink-2);
  font-size: var(--fs-ui);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.pd-plans {
  display: grid;
  gap: 12px;
}
.pd-plans--1 {
  grid-template-columns: minmax(min(100%, 300px), 420px);
}
.pd-plans--2,
.pd-plans--3 {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
}
@media (min-width: 1024px) {
  .pd-plans--3 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
.pd-renew {
  display: grid;
  gap: 12px;
}
.pd-preview {
  cursor: zoom-out;
}
.pd-preview__img {
  max-width: 90vw;
  max-height: 85vh;
  border-radius: var(--r-float);
  box-shadow: var(--drawer-shadow);
  object-fit: contain;
}
.pd-help {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 0 24px 4px;
}
.pd-help .pd-md {
  width: 100%;
  color: var(--ink-3);
  font-size: var(--fs-ui);
  line-height: 1.65;
}
.pd-help__img {
  display: block;
  padding: 0;
  border: 0;
  background: none;
  cursor: zoom-in;
}
.pd-help__img img {
  display: block;
  max-width: 100%;
  height: 160px;
  object-fit: contain;
}
.pd-help__img:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
</style>
