<template>
  <span class="st-pill pd-status" :data-status="status">
    <StatusDot :tone="state.tone" />{{ state.key ? t(state.key) : status }}
  </span>
</template>

<script setup lang="ts">
/** An order's status: a status pill (styles/status.css), its tone from the dot (orderStatus.ts). */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusDot from '@/components/common/StatusDot.vue'
import type { OrderStatus } from '@/types/payment'
import { orderStatus } from './orderStatus'

const props = defineProps<{ status: OrderStatus | string }>()

const { t } = useI18n()
const state = computed(() => orderStatus(props.status))
</script>
