<template>
  <UiDrawer
    :open="open"
    :title="plan?.name ?? ''"
    :width="480"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="plan" class="ld-muted ld-num">#{{ plan.id }}</span>
    </template>
    <template v-if="plan" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 3" data-test="plan-drawer-head">
        <div>
          <dt>{{ t('payment.admin.price') }}</dt>
          <dd class="num">{{ symbol }}{{ (plan.price ?? 0).toFixed(2) }}</dd>
        </div>
        <div>
          <dt>{{ t('payment.admin.validity') }}</dt>
          <dd class="num">{{ plan.validity_days }} {{ t('payment.admin.' + planUnit(plan.validity_unit)) }}</dd>
        </div>
        <div>
          <dt>{{ t('payment.admin.forSale') }}</dt>
          <dd>
            <span class="ld-state" :class="{ 'is-quiet': plan.for_sale }"><StatusDot :tone="plan.for_sale ? 'ok' : 'off'" />{{ plan.for_sale ? t('admin.plansDesk.onSale') : t('admin.plansDesk.offSale') }}</span>
          </dd>
        </div>
      </dl>
      <p v-if="plan.description" class="ld-dnote">{{ plan.description }}</p>
    </template>

    <template v-if="plan">
      <section class="dsec">
        <dl class="ld-kv">
          <dt>{{ t('payment.admin.group') }}</dt>
          <dd>{{ group ? `${group.name} · ${group.platform} · ${group.rate_multiplier}x` : `#${plan.group_id}` }}</dd>
          <template v-if="group">
            <dt>{{ t('admin.plansDesk.groupLimits') }}</dt>
            <dd class="num">{{ limits }}</dd>
          </template>
          <template v-if="plan.original_price">
            <dt>{{ t('payment.admin.originalPrice') }}</dt>
            <dd class="num">{{ symbol }}{{ plan.original_price.toFixed(2) }}</dd>
          </template>
          <dt>{{ t('payment.admin.currency') }}</dt>
          <dd>{{ plan.currency || '—' }}</dd>
          <dt>{{ t('payment.admin.sortOrder') }}</dt>
          <dd class="num">{{ plan.sort_order }}</dd>
        </dl>
      </section>
      <section v-if="plan.features?.length" class="dsec" data-test="plan-drawer-features">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('payment.admin.features') }}</span>
        </div>
        <ul class="plan-features">
          <li v-for="feature in plan.features" :key="feature">{{ feature }}</li>
        </ul>
      </section>
      <div v-if="canEdit" class="ld-dacts">
        <button type="button" class="btn btn--secondary btn--sm" data-test="plan-drawer-edit" @click="emit('edit', plan)">
          <Icon name="edit" size="sm" />{{ t('payment.admin.editPlan') }}
        </button>
        <button type="button" class="btn btn--ghost btn--sm cd-btn-danger" data-test="plan-drawer-delete" @click="emit('delete', plan)">
          <Icon name="trash" size="sm" />{{ t('common.delete') }}
        </button>
      </div>
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * A subscription plan's drawer (batch 3 page guide §1): opened from a row, which stays marked; previous / next walk the
 * plans. The head reads the price, the validity and whether it is on sale, then the description; the body lists the
 * group (with its spending limits), the original price, the currency label, the sort order and the features, with
 * edit (the form dialog) and delete.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusDot from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import { currencySymbol } from '@/components/payment/currency'
import type { SubscriptionPlan } from '@/types/payment'
import type { AdminGroup } from '@/types'
import { planUnit } from './planUnit'

const props = defineProps<{
  open: boolean
  plan: SubscriptionPlan | null
  ids: number[]
  groups: AdminGroup[]
  canEdit: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  navigate: [id: number]
  edit: [plan: SubscriptionPlan]
  delete: [plan: SubscriptionPlan]
}>()
const { t } = useI18n()

const index = computed(() => (props.plan ? props.ids.indexOf(props.plan.id) : -1))
const go = (step: number) => {
  const next = props.ids[index.value + step]
  if (next !== undefined) emit('navigate', next)
}
const symbol = computed(() => currencySymbol(props.plan?.currency || 'USD'))
const group = computed(() => (props.plan ? props.groups.find((g) => g.id === props.plan!.group_id) ?? null : null))
const limits = computed(() => {
  const g = group.value
  if (!g) return ''
  const one = (value: number | null | undefined) => (value != null ? `$${value}` : t('payment.admin.unlimited'))
  return [
    `${t('admin.plansDesk.perDay')} ${one(g.daily_limit_usd)}`,
    `${t('admin.plansDesk.perWeek')} ${one(g.weekly_limit_usd)}`,
    `${t('admin.plansDesk.perMonth')} ${one(g.monthly_limit_usd)}`
  ].join(' · ')
})
</script>

<style scoped>
.plan-features {
  margin: 0;
  padding: 0 0 4px 16px;
  color: var(--ink-1);
  font-size: var(--fs-small);
  line-height: 22px;
  list-style: disc;
}
</style>
