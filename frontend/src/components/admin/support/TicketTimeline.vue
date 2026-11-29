<template>
  <ol class="tt" data-testid="ticket-conversation">
    <li v-for="message in messages" :key="message.id" class="tt__m" :class="{ 'is-staff': message.author_role === 'admin' }" data-testid="ticket-message" :data-role="message.author_role">
      <span class="tt__dot" aria-hidden="true"></span>
      <div class="tt__head">
        <span class="tt__who" data-testid="ticket-message-author">{{ authorLabel(message) }}</span>
        <time class="tt__at" :datetime="message.created_at">{{ formatDateTimeToMinute(message.created_at) }}</time>
      </div>
      <TicketMessageBody class="tt__body" :text="message.body" />
    </li>
  </ol>
</template>

<script setup lang="ts">
/**
 * A ticket's messages as a timeline (batch 3 page guide §3, the detail page's main content): one line down the left, a
 * dot per message (the staff's filled, the user's a ring), the author and the time, then the text whole. Staff and
 * the user (4D) read the same timeline; `viewer` names the sides: staff see which admin answered, users only "you"
 * and a staff account id.
 */
import { useI18n } from 'vue-i18n'
import type { SupportTicketMessage } from '@/api/supportTickets'
import TicketMessageBody from '@/features/support-tickets/TicketMessageBody.vue'
import { formatDateTimeToMinute } from '@/utils/format'

const props = withDefaults(defineProps<{ messages: SupportTicketMessage[]; viewer?: 'admin' | 'user' }>(), { viewer: 'admin' })
const { t } = useI18n()

const staffLabel = (message: SupportTicketMessage) =>
  message.staff_id ? t('supportTickets.detail.staffWithId', { id: message.staff_id }) : t('supportTickets.detail.staff')

function authorLabel(message: SupportTicketMessage) {
  if (props.viewer === 'user') return message.author_role === 'user' ? t('supportTickets.detail.you') : staffLabel(message)
  if (message.author_role !== 'admin') return t('supportTickets.detail.user')
  return message.author_name || staffLabel(message)
}
</script>

<style scoped>
.tt {
  position: relative;
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.tt::before {
  content: '';
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: 4px;
  width: 1px;
  background: linear-gradient(to bottom, transparent, var(--line-strong) 24px, var(--line-strong) calc(100% - 24px), transparent);
}
.tt__m {
  position: relative;
  padding: 0 0 22px 28px;
}
.tt__m:last-child {
  padding-bottom: 4px;
}
.tt__dot {
  position: absolute;
  top: 6px;
  left: 0;
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1.5px var(--ink-3);
}
.tt__m.is-staff .tt__dot {
  background: var(--ink-1);
  box-shadow: none;
}
.tt__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  margin-bottom: 6px;
}
.tt__who {
  color: var(--ink-1);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
  overflow-wrap: anywhere;
}
.tt__m:not(.is-staff) .tt__who {
  color: var(--ink-2);
}
.tt__at {
  color: var(--ink-3);
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
}
.tt__body {
  max-width: 72ch;
  color: var(--ink-1);
}
.tt__m.is-staff .tt__body {
  padding: 10px 14px;
  background: var(--surface-raised);
  box-shadow: inset 2px 0 0 var(--line-strong);
}
</style>
