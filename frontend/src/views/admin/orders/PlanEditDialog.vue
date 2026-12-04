<template>
  <BaseDialog :show="show" :title="plan ? t('payment.admin.editPlan') : t('payment.admin.createPlan')" width="wide" @close="emit('close')">
    <form id="plan-form" ref="formRef" class="fd space-y-5" novalidate data-test="plan-form" @submit.prevent="handleSavePlan">
      <section class="fd-sec">
        <h4 class="fd-sec__t">{{ t('admin.plansDesk.sections.plan') }}</h4>
        <div class="fd-row" data-field="name">
          <label class="input-label" for="plan-name">{{ t('payment.admin.planName') }}</label>
          <input id="plan-name" v-model="planForm.name" type="text" class="input" />
          <FormIssueText :issues="issues" field="name" />
        </div>
        <div class="fd-row" data-field="group">
          <label class="input-label">{{ t('payment.admin.group') }}</label>
          <div>
            <Select v-model="planForm.group_id" :options="groupOptions" :placeholder="t('payment.admin.selectGroup')" :error="issues.is('group')" class="w-full">
              <template #selected="{ option }">
                <span v-if="option?.platform" :class="platformTextClass(String(option.platform))">{{ option.label }}</span>
                <span v-else>{{ option?.label || t('payment.admin.selectGroup') }}</span>
              </template>
              <template #option="{ option, selected }">
                <span class="plan-opt" :class="option.platform ? platformTextClass(String(option.platform)) : ''">{{ option.label }}</span>
                <Icon v-if="selected" name="check" size="sm" class="plan-opt__check" :stroke-width="2" />
              </template>
            </Select>
            <FormIssueText :issues="issues" field="group" />
            <!-- The chosen group: its badge (a subscription group, its shade, round 19) and its spending limits. -->
            <div v-if="selectedGroupInfo" class="fd-facts mt-2" data-test="plan-group-info">
              <GroupBadge :name="selectedGroupInfo.name" :platform="selectedGroupInfo.platform" :subscription-type="selectedGroupInfo.subscription_type" :rate-multiplier="selectedGroupInfo.rate_multiplier" always-show-rate />
              <span><span class="fd-facts__k">{{ t('payment.admin.dailyLimit') }}</span><span class="fd-facts__v">{{ limitText(selectedGroupInfo.daily_limit_usd) }}</span></span>
              <span><span class="fd-facts__k">{{ t('payment.admin.weeklyLimit') }}</span><span class="fd-facts__v">{{ limitText(selectedGroupInfo.weekly_limit_usd) }}</span></span>
              <span><span class="fd-facts__k">{{ t('payment.admin.monthlyLimit') }}</span><span class="fd-facts__v">{{ limitText(selectedGroupInfo.monthly_limit_usd) }}</span></span>
            </div>
          </div>
        </div>
        <div class="fd-row" data-field="description">
          <label class="input-label" for="plan-description">{{ t('payment.admin.planDescription') }}</label>
          <textarea id="plan-description" v-model="planForm.description" rows="2" class="input"></textarea>
          <FormIssueText :issues="issues" field="description" />
        </div>
      </section>

      <section class="fd-sec">
        <h4 class="fd-sec__t">{{ t('admin.plansDesk.sections.price') }}</h4>
        <div class="fd-row" data-field="price">
          <label class="input-label" for="plan-price">{{ t('payment.admin.price') }}</label>
          <div>
            <input id="plan-price" v-model.number="planForm.price" type="number" step="0.01" min="0.01" class="input fd-num" />
            <FormIssueText v-if="issues.text('price')" :issues="issues" field="price" />
            <p v-else-if="subscriptionCnyPreview" class="input-hint num" data-test="plan-cny-preview">
              {{ t('payment.admin.subscriptionCnyPayPreview', { amount: subscriptionCnyPreview.amount }) }}
              <span v-if="subscriptionCnyPreview.feeRate > 0">
                {{ t('payment.admin.subscriptionCnyPayPreviewWithFee', { feeRate: subscriptionCnyPreview.feeRate, total: subscriptionCnyPreview.total }) }}
              </span>
            </p>
          </div>
        </div>
        <div class="fd-row" data-field="original">
          <label class="input-label" for="plan-original">{{ t('payment.admin.originalPrice') }}</label>
          <div>
            <input id="plan-original" v-model.number="planForm.original_price" type="number" step="0.01" min="0" class="input fd-num" />
            <FormIssueText :issues="issues" field="original" />
          </div>
        </div>
        <div class="fd-row" data-field="currency">
          <label class="input-label" for="plan-currency">{{ t('payment.admin.currency') }}</label>
          <div>
            <input id="plan-currency" v-model="planForm.currency" type="text" maxlength="3" class="input uppercase plan-cur" :placeholder="t('payment.admin.currencyPlaceholder')" />
            <FormIssueText v-if="issues.text('currency')" :issues="issues" field="currency" />
            <p v-else class="input-hint">{{ t('payment.admin.currencyHint') }}</p>
          </div>
        </div>
      </section>

      <section class="fd-sec">
        <h4 class="fd-sec__t">{{ t('admin.plansDesk.sections.validity') }}</h4>
        <div class="fd-row" data-field="validity">
          <label class="input-label" for="plan-validity">{{ t('payment.admin.validity') }}</label>
          <div>
            <div class="plan-validity">
              <input id="plan-validity" v-model.number="planForm.validity_days" type="number" min="1" step="1" class="input fd-num" />
              <Select v-model="planForm.validity_unit" class="plan-validity__unit" :options="validityUnitOptions" :aria-label="t('payment.admin.validityUnit')" />
            </div>
            <FormIssueText :issues="issues" field="validity" />
          </div>
        </div>
      </section>

      <section class="fd-sec">
        <h4 class="fd-sec__t">{{ t('admin.plansDesk.sections.display') }}</h4>
        <div class="fd-row" data-field="sort">
          <label class="input-label" for="plan-sort">{{ t('payment.admin.sortOrder') }}</label>
          <div>
            <input id="plan-sort" v-model.number="planForm.sort_order" type="number" min="0" step="1" class="input fd-num" />
            <FormIssueText :issues="issues" field="sort" />
          </div>
        </div>
        <div class="fd-row" data-field="features">
          <label class="input-label" for="plan-features">{{ t('payment.admin.features') }}</label>
          <div>
            <textarea id="plan-features" v-model="planFeaturesText" rows="3" class="input" :placeholder="t('payment.admin.featuresPlaceholder')"></textarea>
            <p class="input-hint">{{ t('payment.admin.featuresHint') }}</p>
          </div>
        </div>
        <div class="fd-row" data-field="for-sale">
          <label class="input-label">{{ t('payment.admin.forSale') }}</label>
          <div class="plan-switch">
            <UiSwitch v-model="planForm.for_sale" :aria-label="t('payment.admin.forSale')" :label="planForm.for_sale ? t('admin.plansDesk.onSale') : t('admin.plansDesk.offSale')" data-test="plan-for-sale" />
          </div>
        </div>
      </section>
    </form>
    <template #footer>
      <div class="fd-foot">
        <button type="button" class="btn btn--secondary" @click="emit('close')">{{ t('common.cancel') }}</button>
        <button type="submit" form="plan-form" :disabled="saving" class="btn btn--primary" data-test="plan-save">{{ saving ? t('common.saving') : t('common.save') }}</button>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch } from 'vue'
import { useFormIssues } from '@/composables/useFormIssues'
import FormIssueText from '@/components/desk/list/FormIssueText.vue'
import { numberIssue } from '@/components/desk/list/numberRules'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import '@/components/desk/list/formDialog.css'
import '@/components/admin/commerceDesk/commerceDesk.css'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { adminPaymentAPI } from '@/api/admin/payment'
import type { AdminPaymentConfig } from '@/api/admin/payment'
import { extractApiErrorMessage } from '@/utils/apiError'
import { formatPaymentAmount } from '@/components/payment/currency'
import type { SubscriptionPlan } from '@/types/payment'
import type { AdminGroup } from '@/types'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select from '@/components/common/Select.vue'
import Icon from '@/components/icons/Icon.vue'
import GroupBadge from '@/components/common/GroupBadge.vue'
import { platformTextClass } from '@/utils/platformColors'
import { planUnit } from './planUnit'

const props = defineProps<{
  show: boolean
  plan: SubscriptionPlan | null
  groups: AdminGroup[]
  paymentConfig?: AdminPaymentConfig | null
}>()

const emit = defineEmits<{
  close: []
  saved: []
}>()

const { t } = useI18n()
const appStore = useAppStore()

const saving = ref(false)
const planForm = reactive({ name: '', group_id: null as number | null, description: '', price: 0, original_price: 0, currency: '', validity_days: 30, validity_unit: 'days', sort_order: 0, for_sale: true })
const planFeaturesText = ref('')

const validityUnitOptions = computed(() => [
  { value: 'days', label: t('payment.admin.days') },
  { value: 'weeks', label: t('payment.admin.weeks') },
  { value: 'months', label: t('payment.admin.months') },
])

const groupOptions = computed(() =>
  props.groups
    .filter(g => g.subscription_type === 'subscription')
    .map(g => ({
      value: g.id,
      label: `${g.name} — ${g.platform} (${g.rate_multiplier}x)`,
      platform: g.platform,
    })),
)

const selectedGroupInfo = computed(() => {
  if (!planForm.group_id) return null
  return props.groups.find(g => g.id === planForm.group_id) || null
})

function roundCnyAmount(value: number): number {
  return Math.round(value * 100) / 100
}

function ceilCnyAmount(value: number): number {
  return Math.ceil(value * 100) / 100
}

const subscriptionCnyPreview = computed(() => {
  const price = Number(planForm.price) || 0
  const rate = Number(props.paymentConfig?.subscription_usd_to_cny_rate) || 0
  if (price <= 0 || rate <= 0) return null

  const amount = roundCnyAmount(price * rate)
  const feeRate = Number(props.paymentConfig?.recharge_fee_rate) || 0
  const fee = feeRate > 0 ? ceilCnyAmount((amount * feeRate) / 100) : 0
  const total = feeRate > 0 ? roundCnyAmount(amount + fee) : amount

  return {
    amount: formatPaymentAmount(amount, 'CNY'),
    feeRate,
    total: formatPaymentAmount(total, 'CNY'),
  }
})

// Reset form when dialog opens
watch(() => props.show, (visible) => {
  if (!visible) return
  issues.clear()
  if (props.plan) {
    Object.assign(planForm, { name: props.plan.name, group_id: props.plan.group_id, description: props.plan.description, price: props.plan.price, original_price: props.plan.original_price || 0, currency: props.plan.currency || '', validity_days: props.plan.validity_days, validity_unit: planUnit(props.plan.validity_unit), sort_order: props.plan.sort_order || 0, for_sale: props.plan.for_sale })
    planFeaturesText.value = (props.plan.features || []).join('\n')
  } else {
    Object.assign(planForm, { name: '', group_id: null, description: '', price: 0, original_price: 0, currency: '', validity_days: 30, validity_unit: 'days', sort_order: 0, for_sale: true })
    planFeaturesText.value = ''
  }
})

/** Build request payload with snake_case keys matching backend JSON tags */
function buildPlanPayload() {
  const features = planFeaturesText.value.split('\n').map(f => f.trim()).filter(Boolean).join('\n')
  return {
    name: planForm.name,
    group_id: planForm.group_id,
    description: planForm.description,
    price: planForm.price,
    original_price: planForm.original_price || 0,
    currency: planForm.currency.trim().toUpperCase(),
    validity_days: planForm.validity_days,
    validity_unit: planForm.validity_unit,
    sort_order: planForm.sort_order,
    for_sale: planForm.for_sale,
    features,
  }
}

// In-place checks (batch 3 page guide §4): each told under its field; one not on screen falls back to the toast.
const formRef = ref<HTMLElement | null>(null)
const issues = useFormIssues({ root: () => formRef.value, fallback: (message) => appStore.showError(message) })
watch(() => planForm.group_id, () => issues.clear())

/** A group's limit in dollars, or "unlimited". */
function limitText(value: number | null | undefined): string {
  return value != null ? `$${value}` : t('payment.admin.unlimited')
}

async function handleSavePlan() {
  if (!planForm.name.trim()) {
    issues.fail('name', t('admin.plansDesk.nameRequired'))
    return
  }
  if (!planForm.group_id) {
    issues.fail('group', t('payment.admin.groupRequired'))
    return
  }
  if (!planForm.description.trim()) {
    issues.fail('description', t('admin.plansDesk.descriptionRequired'))
    return
  }
  if (!planForm.price || planForm.price <= 0) {
    issues.fail('price', t('payment.admin.priceRequired'))
    return
  }
  // The inputs' own rules (min, step), checked here as the form is novalidate: cents on the prices, whole days.
  const priceIssue = numberIssue(planForm.price, { min: 0.01, step: 0.01 }, t)
  if (priceIssue) return issues.fail('price', priceIssue)
  const originalIssue = numberIssue(planForm.original_price, { min: 0, step: 0.01, optional: true }, t)
  if (originalIssue) return issues.fail('original', originalIssue)
  if (planForm.currency.trim() && !/^[a-zA-Z]{3}$/.test(planForm.currency.trim())) {
    issues.fail('currency', t('admin.plansDesk.currencyInvalid'))
    return
  }
  if (!planForm.validity_days || planForm.validity_days < 1) {
    issues.fail('validity', t('payment.admin.validityRequired'))
    return
  }
  const validityIssue = numberIssue(planForm.validity_days, { min: 1, step: 1 }, t)
  if (validityIssue) return issues.fail('validity', validityIssue)
  const sortIssue = numberIssue(planForm.sort_order, { min: 0, step: 1 }, t)
  if (sortIssue) return issues.fail('sort', sortIssue)
  saving.value = true
  try {
    const data = buildPlanPayload()
    if (props.plan) { await adminPaymentAPI.updatePlan(props.plan.id, data) }
    else { await adminPaymentAPI.createPlan(data) }
    appStore.showSuccess(t('common.saved'))
    emit('close')
    emit('saved')
  } catch (err: unknown) { appStore.showError(extractApiErrorMessage(err, t('common.error'))) }
  finally { saving.value = false }
}
</script>

<style scoped>
.plan-opt {
  flex: 1;
  text-align: left;
  overflow-wrap: anywhere;
}
.plan-opt__check {
  color: var(--accent);
}
.plan-validity {
  display: flex;
  max-width: 340px;
  gap: 8px;
}
.plan-validity__unit {
  width: 132px;
  flex: none;
}
.plan-cur {
  max-width: 200px;
}
.plan-switch {
  display: flex;
  min-height: 36px;
  align-items: center;
}
</style>
