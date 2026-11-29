<template>
  <span class="ld-state" :class="{ 'is-quiet': status === 'closed' || status === 'replied' }" data-testid="ticket-status" :data-status="status">
    <StatusDot :tone="ticketTone(status)" />{{ t(`supportTickets.status.${status}`) }}
  </span>
</template>

<script setup lang="ts">
/** A ticket's state (batch 3 page guide §1): the dot and the word, the same as the staff's list. */
import { useI18n } from 'vue-i18n'
import StatusDot from '@/components/common/StatusDot.vue'
import '@/components/admin/listDesk/listDesk.css'
import type { SupportTicketStatus } from '@/api/supportTickets'
import { ticketTone } from './supportTickets'

defineProps<{ status: SupportTicketStatus }>()
const { t } = useI18n()
</script>
