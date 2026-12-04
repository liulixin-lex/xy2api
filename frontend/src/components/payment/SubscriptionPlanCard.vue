<template>
  <article class="pd-plan" :data-platform="platform || undefined">
    <!-- The name on the left, the price and its period on the right; both wrap whole, neither is cut. The platform is
         a term of its own (round 18, G1), in the same place on every card. -->
    <header class="pd-plan__head">
      <div class="pd-plan__id">
        <h3 class="pd-plan__name"><BreakText :text="plan.name" kind="name" /></h3>
      </div>
      <div class="pd-plan__price" data-testid="plan-price">
        <span class="pd-plan__fig"><span class="t-num2"><span class="u">{{ planCurrencySymbol }}</span>{{ plan.price }}</span><span v-if="plan.currency" class="pd-plan__cur">{{ plan.currency }}</span></span>
        <span class="pd-plan__per">/ {{ validitySuffix }}</span>
        <span v-if="plan.original_price" class="pd-plan__was">
          <s>{{ planCurrencySymbol }}{{ plan.original_price }}<template v-if="plan.currency"> {{ plan.currency }}</template></s>
          <b v-if="discountText" class="pd-plan__off">{{ discountText }}</b>
        </span>
      </div>
    </header>

    <p v-if="plan.description" class="pd-plan__desc">{{ plan.description }}</p>

    <!-- The group's terms: platform, rate, peak rate, the limits (or unlimited), Antigravity's model scopes. -->
    <dl class="pd-kv pd-kv--tight pd-plan__terms">
      <dt>{{ t('payment.planCard.platform') }}</dt>
      <dd><span class="pd-plan__plat" :data-pf="platform || undefined" data-testid="plan-platform">{{ pLabel }}</span></dd>
      <dt>{{ t('payment.planCard.rate') }}</dt>
      <dd class="pd-num">{{ rateDisplay }}</dd>
      <template v-if="hasPeakRate">
        <dt>{{ t('payment.planCard.peakRate') }}</dt>
        <dd>{{ peakRateDisplay }}</dd>
      </template>
      <template v-if="plan.daily_limit_usd != null">
        <dt>{{ t('payment.planCard.dailyLimit') }}</dt>
        <dd class="pd-num">${{ plan.daily_limit_usd }}</dd>
      </template>
      <template v-if="plan.weekly_limit_usd != null">
        <dt>{{ t('payment.planCard.weeklyLimit') }}</dt>
        <dd class="pd-num">${{ plan.weekly_limit_usd }}</dd>
      </template>
      <template v-if="plan.monthly_limit_usd != null">
        <dt>{{ t('payment.planCard.monthlyLimit') }}</dt>
        <dd class="pd-num">${{ plan.monthly_limit_usd }}</dd>
      </template>
      <template v-if="plan.daily_limit_usd == null && plan.weekly_limit_usd == null && plan.monthly_limit_usd == null">
        <dt>{{ t('payment.planCard.quota') }}</dt>
        <dd>{{ t('payment.planCard.unlimited') }}</dd>
      </template>
      <template v-if="modelScopeLabels.length > 0">
        <dt>{{ t('payment.planCard.models') }}</dt>
        <dd>{{ modelScopeLabels.join(' · ') }}</dd>
      </template>
    </dl>

    <ul v-if="plan.features.length > 0" class="pd-plan__feats">
      <li v-for="feature in plan.features" :key="feature">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
        <span>{{ feature }}</span>
      </li>
    </ul>

    <button type="button" class="btn btn--secondary pd-plan__go" @click="emit('select', plan)">
      {{ isRenewal ? t('payment.renewNow') : t('payment.subscribeNow') }}
    </button>
  </article>
</template>

<script setup lang="ts">
import BreakText from '@/components/common/BreakText.vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SubscriptionPlan } from '@/types/payment'
import type { UserSubscription } from '@/types'
import { useAppStore } from '@/stores/app'
import { hasPeakRate as groupHasPeakRate, formatPeakRateWindow, serverTimezoneLabel } from '@/utils/peak-rate'
import { planValiditySuffix } from './validity'
import { currencySymbol } from '@/components/payment/currency'
import { platformLabel } from '@/utils/platformColors'
import './payDesk.css'

const props = defineProps<{ plan: SubscriptionPlan; activeSubscriptions?: UserSubscription[] }>()
const emit = defineEmits<{ select: [plan: SubscriptionPlan] }>()
const { t } = useI18n()

const platform = computed(() => props.plan.group_platform || '')
const isRenewal = computed(() =>
  props.activeSubscriptions?.some(s => s.group_id === props.plan.group_id && s.status === 'active') ?? false
)

const pLabel = computed(() => platformLabel(platform.value))

const discountText = computed(() => {
  if (!props.plan.original_price || props.plan.original_price <= 0) return ''
  const pct = Math.round((1 - props.plan.price / props.plan.original_price) * 100)
  return pct > 0 ? `-${pct}%` : ''
})

const rateDisplay = computed(() => {
  const rate = props.plan.rate_multiplier ?? 1
  return `×${Number(rate.toPrecision(10))}`
})

const appStore = useAppStore()
const planCurrencySymbol = computed(() => currencySymbol(props.plan.currency || 'USD'))

const hasPeakRate = computed(() => groupHasPeakRate(props.plan))

const peakRateDisplay = computed(() => {
  return formatPeakRateWindow(props.plan, serverTimezoneLabel(appStore.cachedPublicSettings?.server_utc_offset))
})

const MODEL_SCOPE_LABELS: Record<string, string> = {
  claude: 'Claude',
  gemini_text: 'Gemini',
  gemini_image: 'Imagen',
}

const modelScopeLabels = computed(() => {
  if (platform.value !== 'antigravity') return []
  const scopes = props.plan.supported_model_scopes
  if (!scopes || scopes.length === 0) return []
  return scopes.map(s => MODEL_SCOPE_LABELS[s] || s)
})

const validitySuffix = computed(() => planValiditySuffix(props.plan, t))
</script>

<style scoped>
/* A plan: a square cell framed by a hairline, its parts in one column; the action at its foot. */
.pd-plan {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px 20px;
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1px var(--line-strong);
}
.pd-plan__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.pd-plan__id {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 4px;
}
.pd-plan__name {
  margin: 0;
  text-wrap: balance;
  color: var(--ink-1);
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: var(--fw-strong);
  line-height: 22px;
  overflow-wrap: anywhere;
}
.pd-plan__plat {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
/* The plan's platform as the group badge writes it (round 11): a small tag in its platform's wash and ink */
.pd-plan__plat[data-pf] {
  display: inline-block;
  padding: 1px 7px;
  border-radius: var(--r-tag);
  background: var(--pf-fill);
  color: var(--pf-ink);
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  line-height: 1.4;
}
.pd-plan__price {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  text-align: right;
}
.pd-plan__fig {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  color: var(--ink-1);
  white-space: nowrap;
}
.pd-plan__fig .t-num2 {
  line-height: 28px;
}
.pd-plan__cur,
.pd-plan__per {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.pd-plan__was {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  white-space: nowrap;
}
.pd-plan__off {
  padding: 0 4px;
  border-radius: var(--r-ctl);
  background: var(--accent-soft);
  color: var(--ink-1);
  font-weight: var(--fw-medium);
  line-height: 16px;
}
.pd-plan__desc {
  margin: -4px 0 0;
  color: var(--ink-2);
  font-size: var(--fs-small);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.pd-plan__terms {
  padding: 0;
  border-top: 1px solid var(--line);
}
.pd-plan__feats {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.pd-plan__feats li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--ink-2);
  font-size: var(--fs-small);
  line-height: 18px;
  overflow-wrap: anywhere;
}
.pd-plan__feats svg {
  width: 14px;
  height: 14px;
  flex: none;
  margin-top: 2px;
  fill: none;
  stroke: var(--ink-3);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.6;
}
.pd-plan__go {
  width: 100%;
  min-height: 40px;
  margin-top: auto;
}
/* Cards on the same desktop row share their header, description, terms, features and action tracks. */
@media (min-width: 1024px) {
  :is(.pd-plans--2, .pd-plans--3) > .pd-plan {
    display: grid;
    grid-row: span 5;
    grid-template-rows: subgrid;
    align-items: start;
  }
  .pd-plan__head { grid-row: 1; }
  .pd-plan__desc { grid-row: 2; }
  .pd-plan__terms { grid-row: 3; }
  .pd-plan__feats { grid-row: 4; }
  .pd-plan__go { grid-row: 5; align-self: end; }
}
</style>
