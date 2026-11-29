<template>
  <span class="pd-status" :class="{ 'is-quiet': state.quiet }" :data-status="status">
    <StatusDot :tone="state.tone" />{{ state.key ? t(state.key) : status }}
  </span>
</template>

<script setup lang="ts">
/** An order's status: the status dot and its word (orderStatus.ts), no coloured pill. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusDot from '@/components/common/StatusDot.vue'
import type { OrderStatus } from '@/types/payment'
import { orderStatus } from './orderStatus'

const props = defineProps<{ status: OrderStatus | string }>()

const { t } = useI18n()
const state = computed(() => orderStatus(props.status))
</script>

<style scoped>
.pd-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-1);
  white-space: nowrap;
}
.pd-status.is-quiet {
  color: var(--ink-2);
}
</style>
