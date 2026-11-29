<template>
  <div class="sw-tickets min-h-0 flex-1 overflow-y-auto" data-testid="widget-tickets">
    <CreateTicketForm
      v-if="view === 'form'"
      :summary="summary"
      :active="view === 'form'"
      compact
      @cancel="view = 'list'"
      @created="onCreated"
    />
    <template v-else>
      <div class="sw-tickets__head">
        <router-link to="/support-tickets?tab=tickets" class="sc-link sw-all" @click="emit('navigate')">
          {{ t('supportChat.widget.allTickets') }}
        </router-link>
        <button type="button" class="btn btn-secondary btn-sm" data-testid="widget-ticket-new" @click="view = 'form'">
          <Icon name="plus" size="sm" />
          {{ t('supportTickets.newTicket') }}
        </button>
      </div>
      <div v-if="loading && !tickets.length" class="space-y-2" aria-busy="true">
        <div v-for="index in 3" :key="index" class="sc-skel sw-skel"></div>
      </div>
      <p v-else-if="loadError" class="sc-state sc-err">{{ loadError }}</p>
      <p v-else-if="!tickets.length" class="sc-state" data-testid="widget-ticket-empty">
        {{ t('supportTickets.empty') }}
      </p>
      <ul v-else class="sw-list">
        <li v-for="ticket in tickets" :key="ticket.id">
          <router-link
            :to="`/support-tickets/${ticket.id}`"
            class="sw-row"
            data-testid="widget-ticket-row"
            @click="emit('navigate')"
          >
            <div class="sw-row__top">
              <span class="sw-row__t"><span v-if="ticket.user_unread" class="tk-unread" :title="t('supportTickets.unread')"></span>{{ ticket.title }}</span>
              <TicketStatusBadge :status="ticket.status" />
            </div>
            <p class="sw-row__s"><span class="num">#{{ ticket.id }}</span><span class="ld-sep">·</span>{{ formatRelativeTime(ticket.last_message_at) }}</p>
          </router-link>
        </li>
      </ul>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import CreateTicketForm from '@/features/support-tickets/CreateTicketForm.vue'
import '@/components/admin/listDesk/listDesk.css'
import '@/features/support-tickets/ticketDesk.css'
import '@/features/support-chat/chatDesk.css'
import TicketStatusBadge from '@/features/support-tickets/TicketStatusBadge.vue'
import { supportTicketErrorMessage } from '@/features/support-tickets/supportTickets'
import {
  getMySummary,
  listMyTickets,
  type SupportTicket,
  type SupportTicketDetail,
  type SupportTicketUserSummary,
} from '@/api/supportTickets'
import { useSupportTicketStore } from '@/stores/supportTickets'
import { formatRelativeTime } from '@/utils/format'

const PAGE_SIZE = 5

// Panel 工单 tab: a short list and the new-ticket form; full details open on the 客户服务 page.
const props = defineProps<{ active: boolean }>()
const emit = defineEmits<{ (e: 'navigate'): void }>()
const { t } = useI18n()
const router = useRouter()
const ticketStore = useSupportTicketStore()

const view = ref<'list' | 'form'>('list')
const tickets = ref<SupportTicket[]>([])
const summary = ref<SupportTicketUserSummary | null>(null)
const loading = ref(false)
const loadError = ref('')
let sequence = 0

async function load() {
  const current = ++sequence
  loading.value = true
  loadError.value = ''
  try {
    const [list, mine] = await Promise.all([
      listMyTickets({ status: '', page: 1, page_size: PAGE_SIZE }),
      getMySummary(),
    ])
    if (current !== sequence) return
    tickets.value = list.items
    summary.value = mine
    ticketStore.setUserUnread(mine.unread_count)
  } catch (err) {
    if (current === sequence) loadError.value = supportTicketErrorMessage(err, t, 'supportTickets.loadFailed')
  } finally {
    if (current === sequence) loading.value = false
  }
}

function onCreated(detail: SupportTicketDetail) {
  view.value = 'list'
  emit('navigate')
  void router.push(`/support-tickets/${detail.ticket.id}`)
}

watch(() => props.active, (active) => {
  if (active) void load()
  else view.value = 'list'
}, { immediate: true })
</script>
