<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): the chats / tickets switch with their waiting counts, "updated at" and
         refresh for the ticket list, and the staff's sound and desktop alerts as two pressed-or-not icon buttons. -->
    <PageBar :stamp="tab === 'tickets' ? stamp : null">
      <template v-if="chatEnabled" #scope>
        <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('supportTickets.title')" data-testid="support-hub-tabs" @update:model-value="setTab" />
      </template>
      <template #actions>
        <button
          v-if="alerts.soundEnabled.value && alerts.soundSuspended.value"
          type="button"
          class="btn btn--ghost btn--sm sup-unlock"
          data-testid="support-alert-unlock"
          @click="alerts.unlockAudio"
        >{{ t('supportChat.alerts.unlockSound') }}</button>
        <button
          type="button"
          class="btn btn--ghost btn--icon sup-alert"
          :class="{ 'is-on': alerts.soundEnabled.value }"
          :aria-pressed="alerts.soundEnabled.value ? 'true' : 'false'"
          :aria-label="alerts.soundEnabled.value ? t('supportChat.alerts.soundOn') : t('supportChat.alerts.soundOff')"
          v-tip="alerts.soundEnabled.value ? t('supportChat.alerts.soundOn') : t('supportChat.alerts.soundOff')"
          data-testid="support-alert-sound"
          @click="alerts.toggleSound"
        >
          <Icon name="bell" size="sm" />
        </button>
        <button
          v-if="alerts.notifySupported"
          type="button"
          class="btn btn--ghost btn--icon sup-alert"
          :class="{ 'is-on': alerts.notifyEnabled.value }"
          :aria-pressed="alerts.notifyEnabled.value ? 'true' : 'false'"
          :aria-label="alerts.notifyEnabled.value ? t('supportChat.alerts.notifyOn') : t('supportChat.alerts.notifyOff')"
          v-tip="alerts.notifyEnabled.value ? t('supportChat.alerts.notifyOn') : t('supportChat.alerts.notifyOff')"
          data-testid="support-alert-notify"
          @click="alerts.toggleNotify"
        >
          <Icon name="chatBubble" size="sm" />
        </button>
        <UiButton v-if="tab === 'tickets'" variant="ghost" icon="refresh" icon-only :loading="listLoading" :label="t('supportTickets.refresh')" data-testid="ticket-refresh" @click="listRef?.load()" />
      </template>
    </PageBar>

    <SwapIn>
    <AdminSupportChatInbox v-if="tab === 'chats'" />
    <AdminTicketList v-else ref="listRef" @synced="(at: Date) => (syncedAt = at)" @update:loading="(v: boolean) => (listLoading = v)" />
    </SwapIn>
  </AppLayout>
</template>

<script setup lang="ts">
import SwapIn from '@/components/ui/SwapIn'
/**
 * 客户服务 for staff (batch 3): the chat inbox and the ticket list, switched in the floating bar (?tab=chats|tickets)
 * with the number waiting on each. The staff's sound and desktop-notification alerts sit at the bar's end as two
 * pressed / not pressed buttons (the same switches as before, useSupportAlertToggles).
 */
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import AdminTicketList from '@/features/support-tickets/AdminTicketList.vue'
import AdminSupportChatInbox from '@/features/support-chat/AdminSupportChatInbox.vue'
import { useSupportAlertToggles } from '@/features/support-chat/useSupportStaffAlerts'
import { useSupportChatStore, useSupportTicketStore } from '@/stores'
import { FeatureFlags, isFeatureFlagEnabled } from '@/utils/featureFlags'
import { vTip } from '@/utils/tip'

type HubTab = 'chats' | 'tickets'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const chatStore = useSupportChatStore()
const ticketStore = useSupportTicketStore()
const alerts = useSupportAlertToggles()

const chatEnabled = computed(() => isFeatureFlagEnabled(FeatureFlags.supportChat))
const tab = computed<HubTab>(() => {
  if (!chatEnabled.value) return 'tickets'
  return route.query?.tab === 'tickets' ? 'tickets' : 'chats'
})
/** The waiting count rides on the label: "会话 3". */
const withCount = (label: string, n: number | undefined) => (n ? `${label} ${n > 99 ? '99+' : n}` : label)
const tabOptions = computed(() => [
  { value: 'chats' as HubTab, label: withCount(t('supportChat.tabs.chats'), chatStore.adminChatWaiting) },
  { value: 'tickets' as HubTab, label: withCount(t('supportChat.tabs.tickets'), ticketStore.adminPending) }
])

function setTab(value: HubTab) {
  if (value === tab.value) return
  void router.replace({ query: { tab: value === 'tickets' ? 'tickets' : 'chats' } })
}

const listRef = ref<InstanceType<typeof AdminTicketList> | null>(null)
const listLoading = ref(false)
const syncedAt = ref<Date | null>(null)
const stamp = computed(() => (syncedAt.value ? stampTime(syncedAt.value) : null))
</script>

<style scoped>
.sup-alert {
  color: var(--ink-3);
}
.sup-alert.is-on {
  color: var(--ink-1);
  background: var(--accent-soft);
}
.sup-unlock {
  color: var(--warn-ink);
}
</style>
