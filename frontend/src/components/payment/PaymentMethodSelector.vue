<template>
  <div>
    <p :id="labelId" class="pd-h">{{ t('payment.paymentMethod') }}</p>
    <!-- One radio group: arrow keys move and pick among the usable methods; only the picked one is a Tab stop -->
    <div data-testid="payment-method-grid" role="radiogroup" :aria-labelledby="labelId" class="pd-methods" @keydown="onRadioGroupKeydown">
      <button
        v-for="method in sortedMethods"
        :key="method.type"
        type="button"
        role="radio"
        class="pd-cell pd-method"
        data-hover-float
        :disabled="!method.available"
        :aria-checked="selected === method.type"
        :tabindex="tabStop === method.type ? 0 : -1"
        @click="method.available && emit('select', method.type)"
      >
        <img :src="methodIcon(method.type)" alt="" class="pd-method__i" />
        <span class="pd-method__t">
          <span data-testid="payment-method-label" class="pd-method__n">{{ methodLabel(method) }}</span>
          <!-- Round 18 (G1): every method has its fee line in the same place (none says so), so the methods compare. -->
          <span class="pd-method__fee" data-testid="payment-method-fee">{{ method.fee_rate > 0 ? `${t('payment.fee')} ${method.fee_rate}%` : t('payment.feeNone') }}</span>
        </span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { METHOD_ORDER, isBuiltInAlipayMethod, isBuiltInWxpayMethod } from './providerConfig'
import { onRadioGroupKeydown } from './radioGroupKeys'
import './payDesk.css'
import alipayIcon from '@/assets/icons/alipay.svg'
import wxpayIcon from '@/assets/icons/wxpay.svg'
import stripeIcon from '@/assets/icons/stripe.svg'
import airwallexIcon from '@/assets/icons/airwallex.svg'
import paymentIcon from '@/assets/icons/payment.svg'

export interface PaymentMethodOption {
  type: string
  display_name?: string
  fee_rate: number
  available: boolean
}

const props = defineProps<{
  methods: PaymentMethodOption[]
  selected: string
}>()

const emit = defineEmits<{
  select: [type: string]
}>()

const { t } = useI18n()

const labelId = `payment-method-${useId()}`

const METHOD_ICONS: Record<string, string> = {
  alipay: alipayIcon,
  wxpay: wxpayIcon,
  stripe: stripeIcon,
  stripe_hosted: stripeIcon,
  airwallex: airwallexIcon,
  credit_card: paymentIcon,
}

const sortedMethods = computed(() => {
  const order: readonly string[] = METHOD_ORDER
  return [...props.methods].sort((a, b) => {
    const ai = order.indexOf(a.type)
    const bi = order.indexOf(b.type)
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
  })
})

// The method that takes Tab focus: the picked one when usable, else the first usable one.
const tabStop = computed(() => {
  const usable = sortedMethods.value.filter((method) => method.available)
  return usable.find((method) => method.type === props.selected)?.type ?? usable[0]?.type
})

function methodIcon(type: string): string {
  if (isBuiltInAlipayMethod(type)) return METHOD_ICONS.alipay
  if (isBuiltInWxpayMethod(type)) return METHOD_ICONS.wxpay
  if (type === 'airwallex') return METHOD_ICONS.airwallex
  return METHOD_ICONS[type] || paymentIcon
}

function methodLabel(method: PaymentMethodOption): string {
  if (method.type === 'stripe' || method.type === 'stripe_hosted') return 'Stripe'
  return method.display_name || t(`payment.methods.${method.type}`, method.type)
}
</script>

<style scoped>
/* Methods side by side, each as wide as its name needs (whole, never cut), at least a quarter of the row. */
.pd-methods {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 10px;
}
.pd-method {
  min-height: 56px;
  flex-direction: row;
  justify-content: flex-start;
  gap: 10px;
  padding: 8px 14px;
  text-align: left;
}
.pd-method__i {
  width: 24px;
  height: 24px;
  flex: none;
  object-fit: contain;
}
.pd-method__t {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}
.pd-method__n {
  color: var(--ink-1);
  font-size: var(--fs-ui);
  font-weight: var(--fw-medium);
  line-height: 18px;
  overflow-wrap: anywhere;
}
.pd-method__fee {
  text-align: right;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
  line-height: 15px;
}
@media (max-width: 479px) {
  .pd-methods {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
}
</style>
