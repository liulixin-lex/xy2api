<template>
  <div class="flex flex-col gap-4 sci-root" data-testid="chat-inbox">
    <slot name="header" />

    <div class="sci-grid grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(14rem,20rem)_minmax(0,1fr)_minmax(13rem,19rem)]" data-testid="chat-inbox-grid">
      <!-- List -->
      <section v-show="wide || !selectedId" class="paper sci-paper flex flex-col overflow-hidden lg:min-h-0" :class="{ 'min-h-[24rem]': chats.length || listLoading }" data-testid="chat-inbox-list">
        <div class="sci-head space-y-3 p-3">
          <div class="flex flex-wrap gap-1" role="group" :aria-label="t('supportChat.admin.filterLabel')">
            <button
              v-for="option in filterOptions"
              :key="option.value"
              type="button"
              class="sci-filter"
              :class="{ 'is-on': filter === option.value }"
              :aria-pressed="filter === option.value"
              data-testid="chat-filter"
              :data-value="option.value"
              @click="setFilter(option.value)"
            >{{ option.label }}</button>
          </div>
          <input
            v-model="keyword"
            type="search"
            class="input text-sm"
            :placeholder="t('supportChat.admin.keywordPlaceholder')"
            :aria-label="t('supportChat.admin.keywordPlaceholder')"
            data-testid="chat-keyword"
            @input="onKeyword"
          />
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto">
          <div v-if="listLoading && !chats.length" class="space-y-2 p-3" aria-busy="true">
            <div v-for="index in 4" :key="index" class="sci-skel h-14 animate-pulse"></div>
          </div>
          <!-- Side by side, the empty inbox says so once, in the thread's room (round 11 D1); a phone shows the list alone. -->
          <p v-else-if="!chats.length && !wide" class="sci-muted p-6 text-center text-sm" data-testid="chat-inbox-empty">
            {{ t('supportChat.admin.empty') }}
          </p>
          <ul v-else>
            <li v-for="chat in chats" :key="chat.id">
              <button
                type="button"
                class="sci-row block w-full px-3 py-2.5 text-left"
                :class="{ 'is-active': chat.id === selectedId }"
                data-testid="chat-row"
                :data-id="chat.id"
                @click="select(chat.id)"
              >
                <div class="flex items-center gap-2">
                  <span class="sci-unread shrink-0" :class="{ invisible: !chat.unread }" :aria-hidden="!chat.unread" role="img" :aria-label="t('supportChat.admin.unread')" data-testid="chat-row-unread"></span>
                  <span class="sci-who min-w-0 flex-1 text-sm font-medium" :class="{ 'is-deleted': chat.user.deleted }">
                    <BreakText :text="chat.user.email || chat.user.username || `#${chat.user_id}`" :kind="chat.user.email ? 'email' : 'name'" />
                  </span>
                  <Icon v-if="chat.blocked" name="ban" size="xs" class="sci-err shrink-0" :title="t('supportChat.admin.blockedBadge')" />
                  <span class="sci-muted sci-time shrink-0">{{ formatRelativeTime(chat.last_message_at) }}</span>
                </div>
                <ChatPreview :text="previewText(chat)" class="sci-preview mt-0.5 text-xs" />
                <p v-if="chat.status === 'open' && chat.waiting_since" class="sci-warn sci-time mt-0.5 font-medium" data-testid="chat-row-waiting">
                  {{ waitingText(chat.waiting_since) }}
                </p>
                <p v-else-if="chat.status === 'resolved'" class="sci-muted sci-time mt-0.5">{{ t('supportChat.status.resolved') }}</p>
              </button>
            </li>
          </ul>
        </div>
        <div v-if="total > pageSize" class="sci-foot flex items-center justify-between px-3 py-2 text-xs">
          <button type="button" class="btn btn-secondary btn-sm" :disabled="page <= 1" @click="changePage(page - 1)">{{ t('supportChat.admin.prev') }}</button>
          <span>{{ page }} / {{ Math.ceil(total / pageSize) }}</span>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="page * pageSize >= total" @click="changePage(page + 1)">{{ t('supportChat.admin.next') }}</button>
        </div>
      </section>

      <!-- Thread (batch 3 page guide §3, the detail page): who and the chat's state above, the conversation, the reply. -->
      <section v-show="wide || selectedId" class="paper sci-paper flex min-h-[32rem] flex-col overflow-hidden lg:min-h-0" data-testid="chat-inbox-thread">
        <template v-if="selectedId">
          <header class="sci-thead">
            <button
              v-if="!wide"
              type="button"
              class="btn btn-ghost btn-icon sci-back"
              :aria-label="t('supportChat.admin.back')"
              data-testid="chat-back"
              @click="select(0)"
            >
              <Icon name="arrowLeft" size="md" />
            </button>
            <div class="min-w-0 flex-1">
              <h2 class="sci-title" :class="{ 'is-deleted': detail?.user.deleted }">{{ detail?.user.email || detail?.user.username || `#${selectedId}` }}</h2>
              <p v-if="detail" class="sci-meta">
                <span class="ld-state" :class="{ 'is-quiet': detail.status === 'resolved' }" data-testid="chat-state">
                  <StatusDot :tone="detail.status === 'open' ? (detail.waiting_since ? 'back' : 'info') : 'off'" />{{ t(`supportChat.status.${detail.status}`) }}
                </span>
                <template v-if="detail.blocked"><span class="ld-sep">·</span><span class="sci-err">{{ t('supportChat.admin.blockedBadge') }}</span></template>
                <span class="ld-sep">·</span><span class="ld-num">{{ t('chatDesk.messages', { count: detail.message_count }) }}</span>
              </p>
            </div>
          </header>
          <SupportChatThread
            :thread="thread"
            viewer="admin"
            image-scope="admin"
            :can-delete="canManage"
            :empty-text="t('supportChat.admin.noMessages')"
            @delete="(message) => confirm = { kind: 'message', message }"
          />
          <SupportChatComposer v-if="canManage" :placeholder="t('supportChat.admin.replyPlaceholder')" @send="onSend" />
        </template>
        <!-- "Pick one on the left" only while there is one to pick: an empty inbox has one sentence, here, not one beside
             the filters and a contradicting one in the big pane. -->
        <div v-else-if="chats.length || listLoading" class="sci-muted flex flex-1 items-center justify-center p-6 text-sm" data-testid="chat-inbox-placeholder">
          {{ t('supportChat.admin.pick') }}
        </div>
        <div v-else class="sci-muted flex flex-1 items-center justify-center p-6 text-sm" data-testid="chat-inbox-empty">
          {{ t('supportChat.admin.empty') }}
        </div>
      </section>

      <!-- The rail (review 11): one matte sheet like the ticket's: the chat's facts, the user, then its actions at the
           end, each a section under a hairline that fades at both ends. -->
      <aside v-if="detail && (wide || selectedId)" class="paper sci-rail td-rail--sheet" data-testid="chat-inbox-rail">
        <div class="td-sec td-facts" data-testid="chat-facts">
          <h3 class="dsec__title">{{ t('chatDesk.chat') }}</h3>
          <dl class="ld-kv td-kv">
            <dt>{{ t('supportTickets.columns.status') }}</dt>
            <dd>
              <span class="ld-state" :class="{ 'is-quiet': detail.status === 'resolved' }"><StatusDot :tone="detail.status === 'open' ? (detail.waiting_since ? 'back' : 'info') : 'off'" />{{ t(`supportChat.status.${detail.status}`) }}</span>
              <small v-if="detail.status === 'open' && detail.waiting_since" class="td-small sci-warn">{{ waitingText(detail.waiting_since) }}</small>
            </dd>
            <dt>{{ t('supportTickets.columns.messages') }}</dt>
            <dd class="ld-num">{{ detail.message_count }}</dd>
            <dt>{{ t('supportTickets.columns.updated') }}</dt>
            <dd class="ld-num">{{ formatDateTimeToMinute(detail.last_message_at) }}</dd>
            <dt>{{ t('supportTickets.columns.lastSender') }}</dt>
            <dd>{{ t(`supportChat.${detail.last_message_role === 'admin' ? 'staff' : detail.last_message_role}`) }}</dd>
            <template v-if="detail.resolved_at">
              <dt>{{ t('chatDesk.resolvedAt') }}</dt>
              <dd class="ld-num">{{ formatDateTimeToMinute(detail.resolved_at) }}</dd>
            </template>
            <template v-if="detail.blocked">
              <dt>{{ t('supportChat.admin.blockedBadge') }}</dt>
              <dd class="sci-err sci-reason">{{ detail.blocked_reason || '—' }}</dd>
            </template>
          </dl>
        </div>
        <AdminSupportUserCard :user="detail.user" :user-id="detail.user_id" />
        <div v-if="canManage" class="td-sec td-acts td-acts--row" data-testid="chat-actions">
          <UiButton v-if="detail.status === 'open'" variant="secondary" size="sm" :disabled="busy" :label="t('supportChat.admin.resolve')" data-testid="chat-resolve" @click="resolve" />
          <UiButton v-else variant="secondary" size="sm" :disabled="busy" :label="t('supportChat.admin.reopen')" data-testid="chat-reopen" @click="reopen" />
          <UiButton
            variant="secondary"
            size="sm"
            :disabled="busy"
            :aria-pressed="detail.blocked"
            :label="detail.blocked ? t('supportChat.admin.unblock') : t('supportChat.admin.block')"
            data-testid="chat-block"
            @click="toggleBlocked"
          />
          <UiButton variant="ghost" size="sm" icon="trash" class="td-danger td-acts__end" :disabled="busy" :label="t('supportChat.admin.deleteChat')" data-testid="chat-delete" @click="confirm = { kind: 'chat' }" />
        </div>
      </aside>
    </div>

    <ConfirmDialog
      :show="!!confirm"
      :title="confirmText.title"
      :message="confirmText.message"
      :confirm-text="confirmText.action"
      danger
      @confirm="runConfirm"
      @cancel="confirm = null"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import '@/components/desk/list/listDesk.css'
import '@/features/support-tickets/ticketDesk.css'
import AdminSupportUserCard from '@/features/support-tickets/AdminSupportUserCard.vue'
import { useSupportTicketRequests } from '@/features/support-tickets/useSupportTicketRequests'
import {
  deleteAdminChat,
  deleteAdminChatMessage,
  getAdminChat,
  listAdminChatMessages,
  listAdminChats,
  markAdminChatRead,
  sendAdminChatMessage,
  setAdminChatBlocked,
  setAdminChatStatus,
  type SupportChatAdminFilter,
  type SupportChatAdminItem,
  type SupportChatMessage,
} from '@/api/supportChat'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { useAppStore } from '@/stores/app'
import { useSupportChatStore } from '@/stores/supportChat'
import { extractApiErrorCode } from '@/utils/apiError'
import { formatDateTimeToMinute, formatRelativeTime } from '@/utils/format'
import { createChatThread } from './chatThread'
import type { CompressedImage } from './compressImage'
import SupportChatComposer from './SupportChatComposer.vue'
import ChatPreview from './ChatPreview.vue'
import BreakText from '@/components/common/BreakText.vue'
import SupportChatThread from './SupportChatThread.vue'
import { minutesSince, supportChatErrorMessage } from './supportChat'
import { watchStaffSummaryFast } from './useSupportStaffAlerts'

const WIDE_QUERY = '(min-width: 1024px)'

type Confirm = { kind: 'chat' } | { kind: 'message'; message: SupportChatMessage }

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const chatStore = useSupportChatStore()
const { canView, canManage } = useAdminPermission('support_tickets')

const pageSize = 20
const filter = ref<SupportChatAdminFilter>('waiting')
const keyword = ref('')
const page = ref(1)
const total = ref(0)
const chats = ref<SupportChatAdminItem[]>([])
const detail = ref<SupportChatAdminItem | null>(null)
const busy = ref(false)
const confirm = ref<Confirm | null>(null)
// Removing a staff message is a recall; removing a user message is a delete.
const confirmText = computed(() => {
  const value = confirm.value
  if (value?.kind === 'chat') return { title: t('supportChat.admin.deleteChatTitle'), message: t('supportChat.admin.deleteChatConfirm'), action: t('supportChat.admin.confirmDelete') }
  if (value?.kind === 'message' && value.message.author_role === 'admin') {
    return { title: t('supportChat.admin.recallTitle'), message: t('supportChat.admin.recallConfirm'), action: t('supportChat.admin.recall') }
  }
  return { title: t('supportChat.admin.deleteMessageTitle'), message: t('supportChat.admin.deleteMessageConfirm'), action: t('supportChat.admin.confirmDelete') }
})
const now = ref(Date.now())

function waitingText(since: string) {
  const minutes = minutesSince(since, now.value)
  if (minutes < 60) return t('supportChat.admin.waitingFor', { minutes })
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  const parts = []
  if (days) parts.push(t('supportChat.admin.waitDays', days))
  if (hours % 24) parts.push(t('supportChat.admin.waitHours', hours % 24))
  if (!days && minutes % 60) parts.push(t('supportChat.admin.waitMinutes', minutes % 60))
  return t('supportChat.admin.waitDuration', { duration: parts.join(' ') })
}

const wide = ref(true)
let keywordTimer: ReturnType<typeof setTimeout> | undefined
let clock: ReturnType<typeof setInterval> | undefined
let media: MediaQueryList | null = null
let releaseFast: (() => void) | null = null
let detailSequence = 0

const requests = useSupportTicketRequests(() => JSON.stringify([filter.value, keyword.value, page.value]), () => {
  chats.value = []
  total.value = 0
}, () => canView.value)
const listLoading = requests.loading

const selectedId = computed(() => {
  const value = Number(route.query?.chat)
  return Number.isInteger(value) && value > 0 ? value : 0
})

let threadChatId = 0
const thread = createChatThread({
  list: (query) => listAdminChatMessages(threadChatId, query),
  send: (request) => sendAdminChatMessage(threadChatId, request),
  markRead: (lastId) => markAdminChatRead(threadChatId, lastId),
}, { viewer: 'admin' })

const filterOptions = computed<Array<{ value: SupportChatAdminFilter; label: string }>>(() => [
  { value: 'waiting', label: t('supportChat.admin.filters.waiting') },
  { value: 'open', label: t('supportChat.admin.filters.open') },
  { value: 'resolved', label: t('supportChat.admin.filters.resolved') },
  { value: 'all', label: t('supportChat.admin.filters.all') },
])

function previewText(chat: SupportChatAdminItem) {
  if (chat.preview_kind === 'image') return t('supportChat.admin.previewImage')
  if (chat.preview_kind === 'recalled') return t('supportChat.admin.previewRecalled')
  if (chat.preview_kind === 'deleted') return t('supportChat.admin.previewDeleted')
  if (chat.preview_kind === 'none') return t('supportChat.admin.previewNone')
  return chat.preview
}

/** true when this read was still the newest list read and `chats` now holds its rows. */
async function loadList(): Promise<boolean> {
  const request = requests.begin()
  if (!request) return false
  try {
    const result = await listAdminChats({
      filter: filter.value,
      keyword: keyword.value.trim() || undefined,
      page: page.value,
      page_size: pageSize,
    })
    if (!request.current()) return false
    chats.value = result.items
    total.value = result.total
    return true
  } catch (err) {
    if (request.current()) appStore.showError(supportChatErrorMessage(err, t, 'supportChat.loadFailed'))
    return false
  } finally {
    request.finish()
  }
}

async function loadDetail() {
  const id = selectedId.value
  const sequence = ++detailSequence
  if (!id || !canView.value) {
    detail.value = null
    return
  }
  try {
    const result = await getAdminChat(id)
    if (sequence === detailSequence && id === selectedId.value) detail.value = result
  } catch (err) {
    if (sequence !== detailSequence) return
    appStore.showError(supportChatErrorMessage(err, t, 'supportChat.loadFailed'))
    if (extractApiErrorCode(err) === 'SUPPORT_CHAT_NOT_FOUND') void select(0)
  }
}

function openThread(id: number) {
  threadChatId = id
  thread.reset()
  detail.value = null
  if (!id) return
  thread.setVisible(true)
  void thread.load()
  void loadDetail()
}

function select(id: number) {
  const query = { ...route.query, tab: 'chats' } as Record<string, string | undefined>
  if (id) query.chat = String(id)
  else delete query.chat
  return router.replace({ query })
}

function setFilter(value: SupportChatAdminFilter) {
  if (filter.value === value) return
  filter.value = value
  page.value = 1
  void loadList()
}

function onKeyword() {
  if (keywordTimer) clearTimeout(keywordTimer)
  keywordTimer = setTimeout(() => {
    page.value = 1
    void loadList()
  }, 300)
}

function changePage(value: number) {
  page.value = value
  void loadList()
}

function onSend(payload: { body: string; image: CompressedImage | null }) {
  if (!canManage.value) return
  void thread.send(payload.body, payload.image)
}

/**
 * The thread's poll cursor: every message up to it was fetched by GET. The server
 * refuses to resolve when a user message newer than this exists. Not the newest
 * loaded id: our own POSTed reply can be newer than a user message not polled yet.
 */
function lastSeenMessageId(): number {
  return thread.cursor()
}

async function act(action: () => Promise<SupportChatAdminItem>, successKey: string) {
  if (!canManage.value || busy.value) return
  const id = selectedId.value
  busy.value = true
  try {
    const result = await action()
    if (id !== selectedId.value) return
    // Drop older detail reads still in flight; they predate this action.
    detailSequence++
    detail.value = result
    appStore.showSuccess(t(successKey))
    void loadList()
  } catch (err) {
    if (id !== selectedId.value) return
    if (extractApiErrorCode(err) === 'SUPPORT_CHAT_CHANGED') {
      appStore.showWarning(t('supportChat.admin.changed'))
      void thread.poll()
      void loadDetail()
    } else {
      appStore.showError(supportChatErrorMessage(err, t))
    }
  } finally {
    busy.value = false
  }
}

function resolve() {
  const id = selectedId.value
  return act(() => setAdminChatStatus(id, 'resolved', lastSeenMessageId()), 'supportChat.admin.resolved')
}

function reopen() {
  const id = selectedId.value
  return act(() => setAdminChatStatus(id, 'open', lastSeenMessageId()), 'supportChat.admin.reopened')
}

function toggleBlocked() {
  const id = selectedId.value
  const blocked = !detail.value?.blocked
  return act(() => setAdminChatBlocked(id, blocked), blocked ? 'supportChat.admin.blockedDone' : 'supportChat.admin.unblockedDone')
}

async function runConfirm() {
  const pending = confirm.value
  confirm.value = null
  if (!pending || !canManage.value) return
  const id = selectedId.value
  busy.value = true
  try {
    if (pending.kind === 'message') {
      const result = await deleteAdminChatMessage(id, pending.message.id)
      if (id === selectedId.value) thread.replace(result.message)
      appStore.showSuccess(t(pending.message.author_role === 'admin' ? 'supportChat.admin.messageRecalled' : 'supportChat.admin.messageDeleted'))
    } else {
      await deleteAdminChat(id)
      appStore.showSuccess(t('supportChat.admin.chatDeleted'))
      if (id === selectedId.value) await select(0)
      void loadList()
    }
  } catch (err) {
    appStore.showError(supportChatErrorMessage(err, t))
  } finally {
    busy.value = false
  }
}

function onMedia() {
  wide.value = !!media?.matches
}

function onVisibility() {
  if (document.visibilityState === 'visible') thread.scheduleRead()
}

// The App-level poller refreshes the summary; the inbox only refetches when something changed.
// List rows carry the same fields as the detail, so the open chat is taken from the
// refreshed list and the audited detail read only runs when it is not on this page.
// A row from a list read that a later read superseded (the one act() starts, or a
// newer version bump's) may be stale, so it is never copied; the detail read runs instead.
watch(() => chatStore.adminSummary?.version, async (version, old) => {
  if (version === undefined || old === undefined || version === old) return
  const sequence = detailSequence
  const fresh = await loadList()
  const id = selectedId.value
  if (!id) return
  void thread.poll()
  // An action or another detail read wrote detail meanwhile.
  if (sequence !== detailSequence) return
  const row = fresh ? chats.value.find((chat) => chat.id === id) : undefined
  if (row) {
    // Invalidate an older detail read still in flight.
    detailSequence++
    detail.value = row
  } else {
    void loadDetail()
  }
})
watch(selectedId, openThread)
watch(canView, () => { void loadList() })

onMounted(() => {
  if (typeof window.matchMedia === 'function') {
    media = window.matchMedia(WIDE_QUERY)
    onMedia()
    media.addEventListener?.('change', onMedia)
  }
  clock = setInterval(() => { now.value = Date.now() }, 30_000)
  releaseFast = watchStaffSummaryFast()
  document.addEventListener('visibilitychange', onVisibility)
  void loadList()
  openThread(selectedId.value)
})

onBeforeUnmount(() => {
  if (keywordTimer) clearTimeout(keywordTimer)
  if (clock) clearInterval(clock)
  media?.removeEventListener?.('change', onMedia)
  releaseFast?.()
  document.removeEventListener('visibilitychange', onVisibility)
  thread.reset()
})
</script>

<style scoped>
/* The chat inbox on the redesign's paper (batch 3): square papers, the rows between hairlines, the chosen chat in the
   accent tint with its 2px edge, every name and preview written whole (wrapping), colours from the status tokens. */
@media (min-width: 1024px) {
  .sci-root {
    height: calc(100vh - var(--bar-stick-top, 12px) - var(--bar-h, 48px) - 40px);
  }
}
/* The list and the thread sit side by side in the grid: no paper-after-paper gap above the thread */
.sci-root .sci-grid > .paper.sci-paper {
  margin-top: 0;
}
.sci-head {
  border-bottom: 1px solid var(--line);
}
.sci-foot {
  border-top: 1px solid var(--line);
  color: var(--ink-2);
}
.sci-filter {
  min-height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-2);
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  cursor: pointer;
}
.sci-filter:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.sci-filter.is-on {
  background: var(--accent-soft);
  color: var(--accent-ink);
}
.sci-filter:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.sci-skel {
  background: var(--surface-raised);
}
.sci-row {
  border-bottom: 1px solid var(--line);
}
.sci-row:hover {
  background: var(--surface-hover);
}
.sci-row.is-active {
  background: color-mix(in oklab, var(--surface-base) 91%, var(--accent));
  box-shadow: inset 2px 0 0 var(--accent);
}
.sci-row:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
.sci-unread {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--err);
}
.sci-who {
  color: var(--ink-1);
  overflow-wrap: anywhere;
}
.sci-who.is-deleted {
  color: var(--ink-3);
  text-decoration: line-through;
}
.sci-preview {
  color: var(--ink-2);
  overflow-wrap: anywhere;
}
.sci-time {
  font-size: var(--fs-micro);
  font-variant-numeric: tabular-nums;
}
.sci-muted {
  color: var(--ink-3);
}
.sci-warn {
  color: var(--warn-ink);
}
.sci-err {
  color: var(--err-ink);
}
.sci-reason {
  overflow-wrap: anywhere;
}
/* The thread's head (the detail page's title block): who, then the chat's state */
.sci-thead {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 18px 24px 14px;
  border-bottom: 1px solid var(--line);
}
.sci-back {
  margin: -4px 0 0 -10px;
}
.sci-title {
  margin: 0;
  color: var(--ink-1);
  font-family: var(--font-display);
  font-size: 17px;
  font-weight: var(--fw-medium);
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.sci-title.is-deleted {
  color: var(--ink-3);
  text-decoration: line-through;
}
.sci-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin: 4px 0 0;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
/* The rail: one sheet of facts, the user and the actions (td-rail--sheet), scrolling on its own beside the thread */
.sci-rail {
  display: grid;
  min-width: 0;
  align-content: start;
}
@media (min-width: 1024px) {
  .sci-rail {
    min-height: 0;
    overflow-y: auto;
  }
}
@media (max-width: 767px) {
  .sci-thead {
    padding: 14px 16px 12px;
  }
}
</style>

