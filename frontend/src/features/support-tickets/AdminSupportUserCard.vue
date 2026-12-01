<template>
  <!-- A section of the staff's rail sheet (review 11): the rail is the paper, this is one of its parts. -->
  <div class="td-sec" data-testid="ticket-user"><div class="sup-user">
    <header class="dsec__head sup-user__head">
      <h3 class="dsec__title">{{ t('supportTickets.admin.userInfo') }}</h3>
      <router-link v-if="usage.canView.value" :to="`/admin/usage?user_id=${userId}`" class="sup-user__go" data-testid="support-user-usage">
        {{ t('supportTickets.admin.viewUsage') }}<Icon name="arrowRight" size="xs" />
      </router-link>
    </header>
    <p v-if="user?.deleted" class="sup-user__flag">{{ t('supportTickets.admin.deletedUser') }}</p>
    <dl class="ld-kv sup-user__kv">
      <dt>{{ t('supportTickets.admin.userId') }}</dt>
      <dd class="ld-num">{{ userId }}</dd>
      <dt>{{ t('supportTickets.admin.email') }}</dt>
      <dd class="sup-user__email">
        <span>{{ user?.email || '—' }}</span>
        <button
          v-if="user?.email"
          type="button"
          class="sup-user__copy"
          :title="emailCopied ? t('common.copied') : t('supportTickets.admin.copyEmail')"
          :aria-label="emailCopied ? t('common.copied') : t('supportTickets.admin.copyEmail')"
          @click="copyEmail"
        >
          <Icon :name="emailCopied ? 'check' : 'copy'" size="sm" />
        </button>
      </dd>
      <dt>{{ t('supportTickets.admin.username') }}</dt>
      <dd>{{ user?.username || '—' }}</dd>
      <template v-if="user?.balance !== undefined">
        <dt>{{ t('supportTickets.admin.balance') }}</dt>
        <dd class="ld-num" :class="{ 'ld-err': (user?.balance ?? 0) < 0 }" data-testid="ticket-user-balance">${{ (user?.balance ?? 0).toFixed(2) }}</dd>
      </template>
      <dt>{{ t('supportTickets.admin.accountStatus') }}</dt>
      <dd>{{ accountStatus }}</dd>
      <template v-if="user?.created_at">
        <dt>{{ t('supportTickets.admin.registeredAt') }}</dt>
        <dd class="ld-num">{{ formatDateTimeToMinute(user.created_at) }}</dd>
      </template>
    </dl>
    <slot />
  </div></div>
</template>

<script setup lang="ts">
import { useClipboard } from '@/composables/useClipboard'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import '@/components/desk/list/listDesk.css'
import type { SupportTicketUser } from '@/api/supportTickets'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { formatDateTimeToMinute } from '@/utils/format'

// Shared by the ticket detail page and the chat inbox (batch 3: a key-value section on the paper, the detail page's
// rail); balance and registration date are absent for operators.
const props = defineProps<{ user: SupportTicketUser | null | undefined; userId: number }>()
const { t } = useI18n()
const usage = useAdminPermission('usage')

const accountStatus = computed(() => {
  const status = props.user?.status
  if (!status) return '—'
  return status === 'active' || status === 'disabled' ? t(`supportTickets.admin.accountStatuses.${status}`) : status
})

const { copied: emailCopied, copyToClipboard } = useClipboard()
function copyEmail() {
  if (props.user?.email) void copyToClipboard(props.user.email)
}
</script>

<style scoped>
.sup-user {
  padding: 14px var(--cell-pad-x, 20px) 10px;
}
.sup-user__head {
  display: flex;
  align-items: baseline;
}
.sup-user__go {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  color: var(--accent-ink);
  font-size: var(--fs-small);
}
.sup-user__go:hover {
  text-decoration: underline;
}
.sup-user__go:focus-visible,
.sup-user__copy:focus-visible {
  border-radius: var(--r-ctl);
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.sup-user__flag {
  margin: 0 0 6px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.sup-user__kv {
  grid-template-columns: 84px minmax(0, 1fr);
}
.sup-user__email {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.sup-user__email > span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.sup-user__copy {
  position: relative;
  display: inline-grid;
  flex: none;
  place-items: center;
  border: 0;
  background: none;
  color: var(--ink-3);
  cursor: pointer;
}
.sup-user__copy::after {
  content: '';
  position: absolute;
  inset: -8px;
}
.sup-user__copy:hover {
  color: var(--ink-1);
}
</style>

