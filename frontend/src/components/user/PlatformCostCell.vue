<template>
  <!-- Round 18 (G3): right-aligned — the period's name in its own track, the amounts on one right edge. -->
  <div v-if="usage" class="pcost" data-test="platform-cost">
    <span class="pcost__l">{{ t('admin.users.today') }}</span>
    <span class="pcost__v" v-tip="exactMoneyTip(usage.today_actual_cost)">{{ formatCompactMoney(usage.today_actual_cost) }}</span>
    <span class="pcost__l">{{ t('admin.users.total') }}</span>
    <span class="pcost__v" v-tip="exactMoneyTip(usage.total_actual_cost)">{{ formatCompactMoney(usage.total_actual_cost) }}</span>
  </div>
  <span v-else class="pcost-empty">—</span>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { PlatformUsage } from '@/api/admin/dashboard'
import { exactMoneyTip, formatCompactMoney } from '@/utils/compactNumber'
import { vTip } from '@/utils/tip'

defineProps<{
  usage?: PlatformUsage
}>()

const { t } = useI18n()
</script>

<style scoped>
.pcost {
  display: inline-grid;
  grid-template-columns: auto auto;
  column-gap: 6px;
  justify-items: end;
  font-size: var(--fs-small);
  line-height: 18px;
  white-space: nowrap;
}
.pcost__l {
  color: var(--ink-3);
}
.pcost__v {
  color: var(--ink-1);
  font-variant-numeric: tabular-nums;
  font-weight: var(--fw-medium, 500);
}
.pcost-empty {
  color: var(--ink-3);
}
</style>
