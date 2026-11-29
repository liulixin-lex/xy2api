<template>
  <span class="ld-state" :class="{ 'is-quiet': state.quiet }" :data-status="status">
    <StatusDot :tone="state.tone" />{{ state.key ? t(state.key) : status }}
  </span>
</template>

<script setup lang="ts">
/** An order's status in a list: the status dot and its word (orderStatus.ts), no coloured pill. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusDot from '@/components/common/StatusDot.vue'
import { orderStatus } from './orderStatus'

const props = defineProps<{ status: string }>()
const { t } = useI18n()
const state = computed(() => orderStatus(props.status))
</script>
