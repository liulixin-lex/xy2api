<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): the chat / tickets switch with the unread counts, then for the
         tickets "updated at", refresh and the one primary action, a new ticket. -->
    <PageBar :stamp="tab === 'tickets' ? stamp : null">
      <template v-if="chatEnabled" #scope>
        <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('supportTickets.title')" data-testid="support-hub-tabs" @update:model-value="setTab" />
      </template>
      <template v-if="tab === 'tickets'" #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :loading="listLoading" :label="t('supportTickets.refresh')" data-testid="ticket-refresh" @click="listRef?.load()" />
        <UiButton variant="primary" icon="plus" :icon-only="phone" :label="t('supportTickets.newTicket')" data-testid="ticket-new" @click="listRef?.openCreate()" />
      </template>
    </PageBar>

    <SwapIn>
    <div v-if="tab === 'chat'" class="paper sc-page" data-testid="support-chat-tab">
      <SupportChatConversation :active="tab === 'chat'" />
    </div>
    <MyTicketList v-else ref="listRef" @synced="(at: Date) => (syncedAt = at)" @update:loading="(v: boolean) => (listLoading = v)" />
    </SwapIn>
  </AppLayout>
</template>

<script setup lang="ts">
import SwapIn from '@/components/ui/SwapIn'
/**
 * 客户服务 for a user (batch 4 · 4D): the chat with support and their tickets, switched in the floating bar
 * (?tab=chat|tickets) with the unread count on each, sharing data with the floating widget. The chat is one paper as
 * tall as the window; the tickets are the list page (MyTicketList), whose refresh and "new ticket" sit in the bar.
 */
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import UiButton from '@/components/ui/UiButton.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import MyTicketList from '@/features/support-tickets/MyTicketList.vue'
import SupportChatConversation from '@/features/support-chat/SupportChatConversation.vue'
import '@/features/support-chat/chatDesk.css'
import { useTableViewport } from '@/composables/useTableViewport'
import { useAuthStore, useSupportChatStore, useSupportTicketStore } from '@/stores'
import { FeatureFlags, isFeatureFlagEnabled } from '@/utils/featureFlags'

type HubTab = 'chat' | 'tickets'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const chatStore = useSupportChatStore()
const ticketStore = useSupportTicketStore()
const { phone } = useTableViewport()

const authStore = useAuthStore()
// Staff answer chats in the admin inbox; like the bubble, the user chat is not theirs.
const chatEnabled = computed(() => isFeatureFlagEnabled(FeatureFlags.supportChat) && !authStore.canAccessAdmin)
const tab = computed<HubTab>(() => {
  if (!chatEnabled.value) return 'tickets'
  return route.query?.tab === 'tickets' ? 'tickets' : 'chat'
})
/** The unread count rides on the label: "工单 2". */
const withCount = (label: string, n: number | undefined) => (n ? `${label} ${n > 99 ? '99+' : n}` : label)
const tabOptions = computed(() => [
  { value: 'chat' as HubTab, label: withCount(t('supportChat.tabs.chat'), chatStore.userChatUnread) },
  { value: 'tickets' as HubTab, label: withCount(t('supportChat.tabs.tickets'), ticketStore.userUnread) },
])

function setTab(value: string) {
  if (value === tab.value) return
  void router.replace({ query: { ...route.query, tab: value === 'tickets' ? 'tickets' : 'chat' } })
}

const listRef = ref<InstanceType<typeof MyTicketList> | null>(null)
const listLoading = ref(false)
const syncedAt = ref<Date | null>(null)
const stamp = computed(() => (syncedAt.value ? stampTime(syncedAt.value) : null))
</script>
