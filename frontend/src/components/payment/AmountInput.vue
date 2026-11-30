<template>
  <div class="pd-amount">
    <!-- Quick Amount Buttons: one radio group (arrow keys move and pick, only the picked amount is a Tab stop) -->
    <div v-if="filteredAmounts.length">
      <p :id="quickLabelId" class="pd-h">{{ t('payment.quickAmounts') }}</p>
      <div role="radiogroup" :aria-labelledby="quickLabelId" class="pd-amount__grid" :class="{ 'has-tiers': showSecondLine }" @keydown="onRadioGroupKeydown">
        <button
          v-for="amt in filteredAmounts"
          :key="amt"
          type="button"
          role="radio"
          class="pd-cell pd-amount__cell"
          data-hover-float
          :class="{ 'has-bonus': quoteFor(amt).percent > 0 }"
          :aria-checked="modelValue === amt"
          :tabindex="quickTabStop === amt ? 0 : -1"
          :data-testid="`quick-amount-${amt}`"
          @click="selectAmount(amt)"
        >
          <!-- The tier the amount reaches: "+20%" or "20% OFF", inside the cell's top right corner. -->
          <span v-if="quoteFor(amt).percent > 0" class="pd-amount__tag" data-testid="quick-amount-bonus-badge">{{ badgeText(amt) }}</span>
          <span class="pd-amount__v"><span class="pd-amount__u">{{ currencySymbol(currency) }}</span>{{ amt }}</span>
          <!-- With tiers configured every amount has a second line, so the cells keep one height: what is credited
               (bonus) or what is paid (discount). -->
          <span v-if="showSecondLine" class="pd-amount__s" data-testid="quick-amount-credited">{{ secondLine(amt) }}</span>
        </button>
      </div>
    </div>

    <!-- Custom Amount Input: the same amount as the quick buttons; an amount no method takes is flagged inside the field -->
    <div>
      <label :for="inputId" class="pd-h">{{ t('payment.customAmount') }}</label>
      <div class="pd-amount__field" :class="{ 'is-invalid': !!error }" data-testid="amount-field" @click="inputRef?.focus()">
        <span class="pd-amount__fu" aria-hidden="true">{{ currencySymbol(currency) }}</span>
        <input
          :id="inputId"
          ref="inputRef"
          type="text"
          :inputmode="currencyDigits() === 0 ? 'numeric' : 'decimal'"
          autocomplete="off"
          enterkeyhint="go"
          :value="customText"
          :placeholder="placeholderText"
          :aria-invalid="error ? 'true' : undefined"
          :aria-describedby="errorId"
          class="pd-amount__in"
          @input="handleInput"
          @keydown.enter="onEnter"
        />
        <span :id="errorId" aria-live="polite" class="pd-amount__err" data-testid="amount-error">{{ error }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RechargeBonusTier } from '@/types/payment'
import { formatRechargeBonusNumber, quoteRechargeBonus, type RechargeBonusMode } from '@/utils/rechargeBonus'
import { currencySymbol, formatPaymentAmount } from './currency'
import { onRadioGroupKeydown } from './radioGroupKeys'
import './payDesk.css'

const props = withDefaults(defineProps<{
  amounts?: number[]
  modelValue: number | null
  min?: number
  max?: number
  /** 充值优惠阶梯（按 min_amount 升序）；为空时不显示价签与第二行 */
  bonusTiers?: RechargeBonusTier[]
  /** 阶梯模式：bonus 赠金 / discount 折扣 */
  bonusMode?: RechargeBonusMode
  /** 充值倍率（1 支付币种 = multiplier USD），用于计算到账金额 */
  multiplier?: number
  /** 支付币种（折扣模式第二行实付金额的币种与精度） */
  currency?: string
  /** 金额不可用时的就地提示（输入框内右侧）；空串表示金额可用 */
  error?: string
}>(), {
  amounts: () => [10, 20, 50, 100, 200, 500, 1000, 2000, 5000],
  min: 0,
  max: 0,
  bonusTiers: () => [],
  bonusMode: 'bonus',
  multiplier: 1,
  currency: 'CNY',
  error: '',
})

const emit = defineEmits<{
  'update:modelValue': [value: number | null]
  /** Enter in the amount field: the page submits when the amount is payable */
  submit: []
}>()

const { t } = useI18n()

const uid = useId()
const quickLabelId = `quick-amounts-${uid}`
const inputId = `custom-amount-${uid}`
const errorId = `custom-amount-error-${uid}`
const inputRef = ref<HTMLInputElement | null>(null)

const customText = ref('')

// 0 = no limit
const filteredAmounts = computed(() =>
  props.amounts.filter((a) => (props.min <= 0 || a >= props.min) && (props.max <= 0 || a <= props.max))
)

// The quick amount that takes Tab focus: the picked one, or the first when the typed amount matches none.
const quickTabStop = computed(() =>
  props.modelValue !== null && filteredAmounts.value.includes(props.modelValue) ? props.modelValue : filteredAmounts.value[0]
)

const showSecondLine = computed(() => props.bonusTiers.length > 0)

function currencyDigits(): number {
  if (!props.currency) return 2
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: props.currency }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

function quoteFor(amt: number) {
  return quoteRechargeBonus(props.bonusTiers, amt, {
    multiplier: props.multiplier,
    mode: props.bonusMode,
    currencyDigits: currencyDigits(),
  })
}

// 价签文案：赠金「+20%」，折扣「20% OFF」
function badgeText(amt: number): string {
  const percent = formatRechargeBonusNumber(quoteFor(amt).percent)
  return props.bonusMode === 'discount' ? `${percent}% OFF` : `+${percent}%`
}

function secondLine(amt: number): string {
  const quote = quoteFor(amt)
  if (props.bonusMode === 'discount') {
    return t('payment.rechargeBonus.payShort', { amount: formatPaymentAmount(quote.payBase, props.currency) })
  }
  return t('payment.rechargeBonus.creditedShort', { amount: '$' + quote.credited.toFixed(2) })
}

const placeholderText = computed(() => {
  if (props.min > 0 && props.max > 0) return `${props.min} - ${props.max}`
  if (props.min > 0) return `≥ ${props.min}`
  if (props.max > 0) return `≤ ${props.max}`
  return t('payment.enterAmount')
})

/** What the field takes as typed: whole units for a currency without decimals (yen), else up to its places. */
const amountPattern = computed(() => {
  const digits = currencyDigits()
  return digits === 0 ? /^\d*$/ : new RegExp(`^\\d*(\\.\\d{0,${digits}})?$`)
})

function selectAmount(amt: number) {
  customText.value = String(amt)
  emit('update:modelValue', amt)
}

function onEnter(e: KeyboardEvent) {
  // Enter that confirms an IME candidate is not a submit.
  if (e.isComposing) return
  e.preventDefault()
  emit('submit')
}

function handleInput(e: Event) {
  const input = e.target as HTMLInputElement
  const val = input.value
  if (!amountPattern.value.test(val)) {
    input.value = customText.value
    return
  }
  customText.value = val
  if (val === '') {
    emit('update:modelValue', null)
    return
  }
  const num = parseFloat(val)
  if (!isNaN(num) && num > 0) {
    emit('update:modelValue', num)
  } else {
    emit('update:modelValue', null)
  }
}

watch(() => props.modelValue, (v) => {
  if (v !== null && String(v) !== customText.value) {
    customText.value = String(v)
  }
}, { immediate: true })
</script>

<style scoped>
.pd-amount {
  display: flex;
  flex-direction: column;
  gap: 22px;
}
.pd-amount__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.pd-amount__cell {
  min-height: 60px;
  gap: 3px;
}
.pd-amount__v {
  color: var(--ink-1);
  font-family: var(--font-num, var(--font-ui));
  font-size: 17px;
  font-variant-numeric: tabular-nums lining-nums;
  font-weight: var(--fw-medium);
  letter-spacing: -0.01em;
  line-height: 22px;
}
.pd-amount__u {
  margin-right: 0.18em;
  color: var(--ink-3);
  font-size: max(var(--fs-micro), 0.72em);
  font-weight: 400;
}
.pd-amount__s {
  color: var(--ink-3);
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
  line-height: 15px;
}
.has-bonus .pd-amount__s,
[aria-checked='true'] .pd-amount__s {
  color: var(--ink-2);
}
/* The tier's tag: the ink on its tint, square, in the corner; never over the figure. */
.pd-amount__tag {
  position: absolute;
  top: 5px;
  right: 5px;
  padding: 0 4px;
  border-radius: var(--r-ctl);
  background: var(--accent-soft);
  color: var(--ink-1);
  font-family: var(--font-num, var(--font-ui));
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
  font-weight: var(--fw-medium);
  line-height: 16px;
  white-space: nowrap;
  pointer-events: none;
}
[aria-checked='true'] > .pd-amount__tag {
  background: var(--accent);
  color: var(--on-accent);
}
.pd-amount__field {
  display: flex;
  min-height: 48px;
  align-items: center;
  gap: 10px;
  padding: 0 14px;
  border-radius: var(--r-ctl);
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1px var(--line-strong);
  cursor: text;
  transition: box-shadow var(--motion-fast) var(--ease-out);
}
.pd-amount__field:hover:not(:focus-within) {
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--line-strong) 55%, var(--ink-3));
}
.pd-amount__field:focus-within {
  box-shadow: inset 0 0 0 1px var(--accent), 0 0 0 3px var(--accent-soft);
}
.pd-amount__field.is-invalid {
  box-shadow: inset 0 0 0 1px var(--warn);
}
.pd-amount__field.is-invalid:focus-within {
  box-shadow: inset 0 0 0 1px var(--warn), 0 0 0 3px var(--warn-soft);
}
.pd-amount__fu {
  flex: none;
  color: var(--ink-3);
  font-size: 15px;
}
.pd-amount__in {
  min-width: 0;
  height: 46px;
  flex: 1;
  border: 0;
  background: transparent;
  color: var(--ink-1);
  font-family: var(--font-num, var(--font-ui));
  font-size: 16px;
  font-variant-numeric: tabular-nums;
  font-weight: var(--fw-medium);
  outline: none;
}
.pd-amount__in::placeholder {
  color: var(--ink-3);
  font-weight: 400;
}
/* The note says why the amount cannot be paid, whole, beside the figure; it wraps rather than being cut. */
.pd-amount__err {
  max-width: 55%;
  flex: none;
  color: var(--warn-ink);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
  line-height: 16px;
  text-align: right;
}
.pd-amount__err:empty {
  display: none;
}
@media (max-width: 479px) {
  .pd-amount__grid {
    gap: 8px;
  }
  .pd-amount__v {
    font-size: 15px;
  }
  /* A narrow cell has no room beside the figure: with tiers, every cell keeps a top band for the tag. */
  .has-tiers .pd-amount__cell {
    min-height: 68px;
    padding-top: 20px;
  }
  .pd-amount__tag {
    top: 4px;
    right: 4px;
  }
}
</style>
