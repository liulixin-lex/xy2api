<template>
  <BaseDialog :show="true" :title="t('payDesk.subscriptionDetails', { group: subscription.group?.name || t('payment.groupFallback', { id: subscription.group_id }) })" width="narrow" @close="emit('close')">
    <dl class="pd-kv">
      <template v-if="group?.description">
        <dt>{{ t('payDesk.description') }}</dt>
        <dd>{{ group.description }}</dd>
      </template>
      <template v-if="group">
        <dt>{{ t('payment.planCard.rate') }}</dt>
        <dd class="pd-num">×{{ group.rate_multiplier ?? 1 }}</dd>
        <template v-if="hasPeakRate(group)">
          <dt>{{ t('payment.planCard.peakRate') }}</dt>
          <dd class="pd-num">{{ formatPeakRateWindow(group, serverTimezoneLabel(utcOffset)) }}</dd>
        </template>
        <template v-for="limit in limits" :key="limit.key">
          <dt>{{ t(limit.key) }}</dt>
          <dd class="pd-num">${{ limit.value?.toFixed(2) }}</dd>
        </template>
      </template>
      <template v-if="!limits.length">
        <dt>{{ t('payment.planCard.quota') }}</dt>
        <dd>{{ group ? t('payment.planCard.unlimited') : '—' }}</dd>
      </template>
    </dl>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import type { UserSubscription } from '@/types'
import { formatPeakRateWindow, hasPeakRate, serverTimezoneLabel } from '@/utils/peak-rate'

const props = defineProps<{ subscription: UserSubscription; utcOffset?: string }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const group = computed(() => props.subscription.group)
const limits = computed(() => [
  { key: 'payment.planCard.dailyLimit', value: group.value?.daily_limit_usd },
  { key: 'payment.planCard.weeklyLimit', value: group.value?.weekly_limit_usd },
  { key: 'payment.planCard.monthlyLimit', value: group.value?.monthly_limit_usd }
].filter(limit => limit.value != null))
</script>
