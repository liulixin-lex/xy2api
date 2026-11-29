<template>
  <AppLayout>
    <!-- The detail page (batch 3 page guide §3): the bar reads back, the ticket's number and its status. -->
    <PageBar :title="detail ? t('supportTickets.detail.number', { id: detail.ticket.id }) : undefined" :back="back" :stamp="stamp">
      <template v-if="detail" #scope>
        <span data-testid="ticket-bar-status"><TicketStatusBadge :status="detail.ticket.status" /></span>
      </template>
    </PageBar>

    <div class="td-page">
      <div v-if="loading && !detail" class="paper" aria-busy="true"><div class="td-skel"></div></div>
      <div v-else-if="loadError" class="paper"><p class="td-error" role="alert" data-testid="ticket-load-error">{{ loadError }}</p></div>
      <div v-else-if="detail" class="td-grid">
        <!-- The main content: the title, the messages as a timeline, then the reply (or the closed note). -->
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
            <TicketTimeline :messages="detail.messages" viewer="user" />
          </div>
          <div v-if="closed" class="td-foot td-closed" data-testid="ticket-closed">
            <span>
              {{ detail.ticket.closed_by_role === 'admin' ? t('supportTickets.detail.closedBySupport') : t('supportTickets.detail.closedByYou') }}
              {{ t('supportTickets.detail.closedHintUser') }}
            </span>
            <UiButton variant="secondary" size="sm" :disabled="busy" :label="t('supportTickets.detail.reopen')" data-testid="ticket-reopen" @click="reopen" />
          </div>
          <div v-else class="td-foot">
            <TicketReplyBox v-model="reply" :placeholder="t('supportTickets.detail.replyPlaceholder')" :sending="busy" @submit="send" />
          </div>
        </section>

        <!-- The rail: the ticket's facts, then closing it. -->
        <aside class="td-rail">
          <section class="paper" data-testid="ticket-facts"><div class="td-facts">
            <h3 class="dsec__title">{{ t('supportTickets.columns.ticket') }}</h3>
            <dl class="ld-kv td-kv">
              <dt>{{ t('supportTickets.columns.status') }}</dt>
              <dd><TicketStatusBadge :status="detail.ticket.status" /></dd>
              <dt>{{ t('supportTickets.form.category') }}</dt>
              <dd>{{ detail.ticket.category || t('supportTickets.noCategory') }}</dd>
              <dt>{{ t('supportTickets.columns.messages') }}</dt>
              <dd class="ld-num">{{ detail.ticket.message_count }}</dd>
              <dt>{{ t('supportTickets.columns.updated') }}</dt>
              <dd>
                <span class="ld-num">{{ formatDateTimeToMinute(detail.ticket.last_message_at) }}</span>
                <small class="td-small">{{ detail.ticket.last_message_role === 'user' ? t('ticketDesk.lastFromYou') : t('ticketDesk.lastFromSupport') }}</small>
              </dd>
              <template v-if="detail.ticket.closed_at">
                <dt>{{ t('ticketDesk.closedAt') }}</dt>
                <dd class="ld-num">{{ formatDateTimeToMinute(detail.ticket.closed_at) }}</dd>
              </template>
            </dl>
          </div></section>
          <section v-if="!closed" class="paper"><div class="td-acts">
            <UiButton variant="secondary" :disabled="busy" :label="t('supportTickets.detail.close')" data-testid="ticket-close" @click="confirmClose = true" />
          </div></section>
        </aside>
      </div>
    </div>

    <ConfirmDialog
      :show="confirmClose"
      :title="t('supportTickets.detail.close')"
      :message="t('supportTickets.detail.closeConfirm')"
      :confirm-text="t('supportTickets.detail.close')"
      danger
      @confirm="close"
      @cancel="confirmClose = false"
    />
  </AppLayout>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
/**
 * A ticket for its user (batch 4 · 4D, the detail page like the staff's): the bar reads back to the list, the
 * ticket's number and its status; the main paper holds the title, the messages as the staff's timeline (named from
 * the user's side) and the reply, or the closed note and reopen; the rail the ticket's facts and closing it. On a
 * phone the two stack. Polling (30s, "updated at" in the bar), replies, close and reopen work as before.
 */
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import UiButton from '@/components/ui/UiButton.vue'
import '@/components/admin/listDesk/listDesk.css'
import '@/features/support-tickets/ticketDesk.css'
import TicketTimeline from '@/components/admin/support/TicketTimeline.vue'
import TicketReplyBox from '@/features/support-tickets/TicketReplyBox.vue'
import TicketStatusBadge from '@/features/support-tickets/TicketStatusBadge.vue'
import { useSupportTicketRequests } from '@/features/support-tickets/useSupportTicketRequests'
import { supportTicketErrorMessage } from '@/features/support-tickets/supportTickets'
import { closeMyTicket, getMyTicket, reopenMyTicket, replyMyTicket, type SupportTicketDetail } from '@/api/supportTickets'
import { useAppStore } from '@/stores/app'
import { useSupportTicketStore } from '@/stores/supportTickets'
import { formatDateTimeToMinute } from '@/utils/format'

const POLL_MS = 30_000

const { t } = useI18n()
const route = useRoute()
const appStore = useAppStore()
const ticketStore = useSupportTicketStore()

const detail = ref<SupportTicketDetail | null>(null)
const loadError = ref('')
const reply = ref('')
const confirmClose = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

const ticketId = computed(() => Number(route.params.id))
const back = computed(() => ({ to: '/support-tickets?tab=tickets', label: t('supportTickets.detail.back') }))
const syncedAt = ref<Date | null>(null)
const stamp = computed(() => (syncedAt.value ? stampTime(syncedAt.value) : null))
const closed = computed(() => detail.value?.ticket.status === 'closed')
const requests = useSupportTicketRequests(() => ticketId.value, () => {
  detail.value = null
  loadError.value = ''
  reply.value = ''
  confirmClose.value = false
})
const { loading, busy } = requests

/** quiet reloads (polling) keep the page as it is when they fail. */
async function load(quiet = false) {
  const request = requests.begin()
  if (!request) return
  const id = ticketId.value
  if (!quiet) {
    loading.value = true
    loadError.value = ''
  }
  try {
    const result = await getMyTicket(id)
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
  const result = await run(() => replyMyTicket(ticketId.value, body), 'supportTickets.detail.sent')
  if (result && result.current()) reply.value = ''
}

async function close() {
  confirmClose.value = false
  await run(() => closeMyTicket(ticketId.value), 'supportTickets.detail.closed')
}

function reopen() {
  return run(() => reopenMyTicket(ticketId.value), 'supportTickets.detail.reopened')
}

function poll() {
  if (document.visibilityState === 'visible' && !busy.value && detail.value) load(true)
}

watch(ticketId, () => { void load() })

onMounted(() => {
  load()
  timer = setInterval(poll, POLL_MS)
})

onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
</script>
