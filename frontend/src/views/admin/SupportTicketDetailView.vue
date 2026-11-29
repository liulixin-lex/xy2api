<template>
  <AppLayout>
    <!-- The detail page (batch 3 page guide §3): the bar reads back, the ticket's number and its status. -->
    <PageBar :title="detail ? t('supportTickets.detail.number', { id: detail.ticket.id }) : undefined" :back="back" :stamp="stamp">
      <template v-if="detail" #scope>
        <span class="ld-state td-state" :class="{ 'is-quiet': detail.ticket.status === 'closed' }" data-testid="ticket-bar-status">
          <StatusDot :tone="ticketTone(detail.ticket.status)" />{{ t(`supportTickets.status.${detail.ticket.status}`) }}
        </span>
      </template>
    </PageBar>

    <div class="td-page">
      <div v-if="loading && !detail" class="paper" aria-busy="true"><div class="td-skel"></div></div>
      <div v-else-if="loadError" class="paper"><p class="td-error" role="alert" data-testid="ticket-load-error">{{ loadError }}</p></div>
      <div v-else-if="detail" class="td-grid">
        <!-- The main content: the title, then the messages as a timeline, then the reply (or the closed note). -->
        <section class="paper td-main">
          <header class="td-head">
            <h2 class="td-title" data-testid="ticket-title">{{ detail.ticket.title }}</h2>
            <p class="td-meta">
              <span>{{ detail.ticket.category || t('supportTickets.noCategory') }}</span>
              <span class="ld-sep">·</span>
              <span class="ld-num">{{ t('supportTickets.detail.createdAt', { time: formatDateTimeToMinute(detail.ticket.created_at) }) }}</span>
            </p>
          </header>
          <div class="td-thread">
            <TicketTimeline :messages="detail.messages" />
          </div>
          <div v-if="closed" class="td-foot td-closed" data-testid="ticket-closed">
            <span>{{ detail.ticket.closed_by_role === 'user' ? t('supportTickets.admin.closedByUser') : t('supportTickets.admin.closedByAdmin') }}</span>
            <UiButton v-if="canManage" variant="secondary" size="sm" :disabled="busy" :label="t('supportTickets.admin.reopen')" data-testid="ticket-reopen" @click="setStatus('pending')" />
          </div>
          <div v-else-if="canManage" class="td-foot">
            <TicketReplyBox v-model="reply" :placeholder="t('supportTickets.detail.adminReplyPlaceholder')" :sending="busy" @submit="send">
              <template #extra>
                <label class="td-replystatus">
                  <span>{{ t('supportTickets.admin.replyStatus') }}</span>
                  <Select v-model="replyStatus" size="sm" :options="replyStatusOptions" class="td-replystatus__in" data-testid="ticket-reply-status" />
                </label>
              </template>
            </TicketReplyBox>
          </div>
        </section>

        <!-- The rail: the ticket's facts, the user, the ticket's actions. -->
        <aside class="td-rail">
          <section class="paper" data-testid="ticket-facts"><div class="td-facts">
            <h3 class="dsec__title">{{ t('supportTickets.columns.ticket') }}</h3>
            <dl class="ld-kv td-kv">
              <dt>{{ t('supportTickets.columns.status') }}</dt>
              <dd><span class="ld-state" :class="{ 'is-quiet': detail.ticket.status === 'closed' }"><StatusDot :tone="ticketTone(detail.ticket.status)" />{{ t(`supportTickets.status.${detail.ticket.status}`) }}</span></dd>
              <dt>{{ t('supportTickets.columns.messages') }}</dt>
              <dd class="ld-num">{{ detail.ticket.message_count }}</dd>
              <dt>{{ t('supportTickets.columns.updated') }}</dt>
              <dd>
                <span class="ld-num">{{ formatDateTimeToMinute(detail.ticket.last_message_at) }}</span>
                <small class="td-small">{{ detail.ticket.last_message_role === 'user' ? t('supportTickets.admin.lastFromUser') : t('supportTickets.admin.lastFromAdmin') }}</small>
              </dd>
            </dl>
          </div></section>
          <AdminSupportUserCard :user="user" :user-id="detail.ticket.user_id" />
          <section v-if="canManage" class="paper"><div class="td-acts">
            <UiButton v-if="!closed && detail.ticket.status !== 'processing'" variant="secondary" :disabled="busy" :label="t('supportTickets.admin.markProcessing')" data-testid="ticket-mark-processing" @click="setStatus('processing')" />
            <UiButton v-if="!closed" variant="secondary" :disabled="busy" :label="t('supportTickets.admin.close')" data-testid="ticket-close" @click="setStatus('closed')" />
            <UiButton variant="ghost" icon="trash" class="td-danger" :disabled="busy" :label="t('supportTickets.admin.delete')" data-testid="ticket-delete" @click="confirmDelete = true" />
          </div></section>
        </aside>
      </div>
    </div>

    <ConfirmDialog
      :show="confirmDelete"
      :title="t('supportTickets.admin.deleteTitle')"
      :message="t('supportTickets.admin.deleteConfirm', { id: detail?.ticket.id ?? '', title: detail?.ticket.title ?? '' })"
      :confirm-text="t('supportTickets.admin.delete')"
      danger
      @confirm="remove"
      @cancel="confirmDelete = false"
    />
  </AppLayout>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
/**
 * A ticket for staff (batch 3 page guide §3, the detail page): the bar reads back to the list, the ticket's number and
 * its status. The main paper holds the title, the messages as a timeline and the reply with the status it leaves the
 * ticket in (or the closed note and reopen); the rail beside it the ticket's facts, the user and the ticket's actions.
 * On a phone the two stack. Polling, replies, status changes and delete work as before.
 */
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import Select from '@/components/common/Select.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import '@/components/admin/listDesk/listDesk.css'
import TicketTimeline from '@/components/admin/support/TicketTimeline.vue'
import AdminSupportUserCard from '@/features/support-tickets/AdminSupportUserCard.vue'
import TicketReplyBox from '@/features/support-tickets/TicketReplyBox.vue'
import { useSupportTicketRequests } from '@/features/support-tickets/useSupportTicketRequests'
import { supportTicketErrorMessage, ticketTone } from '@/features/support-tickets/supportTickets'
import {
  deleteTicket,
  getTicket,
  replyTicket,
  setTicketStatus,
  type SupportTicketDetail,
  type SupportTicketReplyStatus,
} from '@/api/supportTickets'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { useAppStore } from '@/stores/app'
import { useSupportTicketStore } from '@/stores/supportTickets'
import { formatDateTimeToMinute } from '@/utils/format'

const POLL_MS = 30_000

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const ticketStore = useSupportTicketStore()
const { canView, canManage } = useAdminPermission('support_tickets')

const detail = ref<SupportTicketDetail | null>(null)
const loadError = ref('')
const reply = ref('')
const replyStatus = ref<SupportTicketReplyStatus>('replied')
const confirmDelete = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

const ticketId = computed(() => Number(route.params.id))
const back = computed(() => ({ to: '/admin/support-tickets?tab=tickets', label: t('supportTickets.detail.back') }))
const syncedAt = ref<Date | null>(null)
const stamp = computed(() => (syncedAt.value ? stampTime(syncedAt.value) : null))
const closed = computed(() => detail.value?.ticket.status === 'closed')
const requests = useSupportTicketRequests(() => ticketId.value, () => {
  detail.value = null
  loadError.value = ''
  reply.value = ''
  replyStatus.value = 'replied'
  confirmDelete.value = false
}, () => canView.value)
const { loading, busy } = requests
const user = computed(() => detail.value?.ticket.user)
const replyStatusOptions = computed(() => [
  { value: 'replied', label: t('supportTickets.admin.replyStatusOptions.replied') },
  { value: 'processing', label: t('supportTickets.admin.replyStatusOptions.processing') },
  { value: 'closed', label: t('supportTickets.admin.replyStatusOptions.closed') },
])

async function load(quiet = false) {
  const request = requests.begin()
  if (!request) return
  const id = ticketId.value
  if (!quiet) {
    loading.value = true
    loadError.value = ''
  }
  try {
    const result = await getTicket(id)
    if (!request.current()) return
    detail.value = result
    syncedAt.value = new Date()
    if (!quiet) ticketStore.refresh(true)
  } catch (err) {
    if (request.current() && !quiet) loadError.value = supportTicketErrorMessage(err, t, 'supportTickets.loadFailed')
  } finally {
    request.finish()
  }
}

async function run(action: () => Promise<SupportTicketDetail>, successKey: string) {
  if (!canManage.value) return false
  const request = requests.begin(true)
  if (!request) return false
  try {
    const result = await action()
    if (!request.current()) return false
    detail.value = result
    appStore.showSuccess(t(successKey))
    ticketStore.refresh(true)
    return request
  } catch (err) {
    if (request.current()) appStore.showError(supportTicketErrorMessage(err, t))
    return false
  } finally {
    request.finish()
  }
}

async function send(body: string) {
  const result = await run(() => replyTicket(ticketId.value, body, replyStatus.value), 'supportTickets.detail.sent')
  if (result && result.current()) {
    reply.value = ''
    replyStatus.value = 'replied'
  }
}

function setStatus(status: 'processing' | 'closed' | 'pending') {
  return run(() => setTicketStatus(ticketId.value, status), 'supportTickets.admin.statusUpdated')
}

async function remove() {
  if (!canManage.value) return
  const request = requests.begin(true)
  if (!request) return
  confirmDelete.value = false
  const id = ticketId.value
  try {
    await deleteTicket(id)
    if (!request.current()) return
    appStore.showSuccess(t('supportTickets.admin.deleted'))
    ticketStore.refresh(true)
    router.push('/admin/support-tickets?tab=tickets')
  } catch (err) {
    if (request.current()) appStore.showError(supportTicketErrorMessage(err, t))
  } finally {
    request.finish()
  }
}

function poll() {
  if (document.visibilityState === 'visible' && !busy.value && detail.value) load(true)
}

watch(canManage, () => { requests.reset(); void load() })
watch([ticketId, canView], () => { void load() })

onMounted(() => {
  load()
  timer = setInterval(poll, POLL_MS)
})

onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
</script>

<style scoped>
.td-page {
  max-width: 1280px;
  margin: 0 auto;
}
.td-grid {
  display: grid;
  gap: 12px;
  align-items: start;
}
@media (min-width: 1024px) {
  .td-grid {
    grid-template-columns: minmax(0, 1fr) 320px;
  }
  .td-rail {
    position: sticky;
    top: calc(var(--bar-stick-top, 12px) + var(--bar-h, 48px) + 12px);
  }
}
.td-skel {
  height: 320px;
}
.td-error {
  margin: 0;
  padding: 20px;
  color: var(--err-ink);
  font-size: var(--fs-small);
}
.td-main {
  display: flex;
  min-width: 0;
  flex-direction: column;
}
.td-head {
  padding: 22px 28px 16px;
  border-bottom: 1px solid var(--line);
}
.td-title {
  margin: 0;
  color: var(--ink-1);
  font-family: var(--font-display);
  font-size: 20px;
  font-weight: var(--fw-medium);
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.td-meta {
  display: flex;
  flex-wrap: wrap;
  margin: 6px 0 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.td-thread {
  padding: 22px 28px 18px;
}
.td-foot {
  padding: 16px 28px 20px;
  border-top: 1px solid var(--line);
}
.td-closed {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.td-replystatus {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink-2);
  font-size: var(--fs-small);
  white-space: nowrap;
}
.td-replystatus__in {
  width: 200px;
}
.td-rail {
  display: grid;
  min-width: 0;
  gap: 12px;
}
.td-facts {
  padding: 14px var(--cell-pad-x, 20px) 10px;
}
.td-facts .dsec__title {
  margin: 0 0 6px;
}
.td-kv {
  grid-template-columns: 84px minmax(0, 1fr);
}
.td-small {
  display: block;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.td-acts {
  display: grid;
  gap: 8px;
  padding: 14px var(--cell-pad-x, 20px);
}
.td-danger {
  color: var(--err-ink);
}
@media (max-width: 767px) {
  .td-head,
  .td-thread,
  .td-foot {
    padding-left: 16px;
    padding-right: 16px;
  }
}
</style>

