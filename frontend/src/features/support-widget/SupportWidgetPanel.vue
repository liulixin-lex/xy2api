<template>
  <Transition
    :css="!reducedMotion"
    enter-active-class="transition-[opacity,transform] duration-200 ease-out"
    leave-active-class="transition-[opacity,transform] duration-150 ease-in"
    enter-from-class="opacity-0 translate-y-2 scale-[0.98]"
    leave-to-class="opacity-0 translate-y-2 scale-[0.98]"
  >
    <section
      v-if="open"
      ref="root"
      class="sw-panel fixed z-[45] flex flex-col overflow-hidden focus:outline-none"
      :class="fullscreen ? 'inset-0' : 'sw-panel--float'"
      :style="panelStyle"
      role="dialog"
      :aria-label="t('supportTickets.title')"
      tabindex="-1"
      data-testid="support-panel"
      @keydown.esc="onEscape"
    >
      <header class="sw-head">
        <h2 class="sw-title">{{ t('supportTickets.title') }}</h2>
        <router-link
          v-if="authenticated"
          to="/support-tickets?tab=chat"
          class="btn btn-ghost btn-sm"
          data-testid="support-panel-full"
          @click="emit('close')"
        >
          <Icon name="externalLink" size="xs" />
          {{ t('supportChat.widget.openFull') }}
        </router-link>
        <button
          type="button"
          class="btn btn-ghost btn-icon btn-sm"
          :aria-label="t('common.close')"
          data-testid="support-panel-close"
          @click="emit('close')"
        >
          <Icon name="x" size="md" />
        </button>
      </header>

      <template v-if="authenticated">
        <div class="sw-tabs">
          <UiSegmented :model-value="tab" size="sm" :options="tabs" :aria-label="t('supportTickets.title')" data-testid="support-panel-tabs" @update:model-value="setTab" />
        </div>
        <SwapIn>
        <SupportChatConversation v-if="tab === 'chat'" :active="open && tab === 'chat'" />
        <SupportWidgetTickets v-else :active="open && tab === 'tickets'" @navigate="emit('close')" />
        </SwapIn>
      </template>

      <div v-else class="sw-guest flex-1 overflow-y-auto" data-testid="support-guest">
        <p class="sc-welcome">{{ t('supportChat.guest.welcome') }}</p>
        <p class="sw-guest__hint">{{ t('supportChat.guest.loginHint') }}</p>
        <dl v-if="contactInfo" class="ld-kv sw-guest__kv">
          <dt>{{ t('supportChat.guest.contact') }}</dt>
          <dd class="sw-guest__contact" data-testid="support-guest-contact">{{ contactInfo }}</dd>
        </dl>
        <div class="flex gap-2">
          <router-link :to="loginTarget" class="btn btn-primary flex-1" data-testid="support-guest-login" @click="rememberReopen">
            {{ t('supportChat.guest.login') }}
          </router-link>
          <router-link to="/register" class="btn btn-secondary flex-1" data-testid="support-guest-register" @click="emit('close')">
            {{ t('supportChat.guest.register') }}
          </router-link>
        </div>
      </div>
    </section>
  </Transition>
</template>

<script setup lang="ts">
import SwapIn from '@/components/ui/SwapIn'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import SupportChatConversation from '@/features/support-chat/SupportChatConversation.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import '@/features/support-chat/chatDesk.css'
import '@/components/desk/list/listDesk.css'
import { useAppearance } from '@/composables/useAppearance'
import { useAppStore, useAuthStore, useSupportChatStore, useSupportTicketStore } from '@/stores'
import type { BubblePoint, BubbleSide } from './snapBubble'
import { SUPPORT_WIDGET_REOPEN_KEY } from './supportWidgetVisibility'
import SupportWidgetTickets from './SupportWidgetTickets.vue'

const PANEL_WIDTH = 380
const PANEL_HEIGHT = 600
const PANEL_GAP = 12
const EDGE_MARGIN = 16
const SMALL_SCREEN_PX = 640

type PanelTab = 'chat' | 'tickets'

const props = defineProps<{
  open: boolean
  anchor: BubblePoint
  anchorSize: number
  side: BubbleSide
  viewport: { width: number; height: number }
}>()
const emit = defineEmits<{ (e: 'close'): void }>()
const { t } = useI18n()
const route = useRoute()
const auth = useAuthStore()
const app = useAppStore()
const chatStore = useSupportChatStore()
const ticketStore = useSupportTicketStore()
const { motionReduced: reducedMotion } = useAppearance()

const root = ref<HTMLElement | null>(null)
const tab = ref<PanelTab>('chat')
const authenticated = computed(() => auth.isAuthenticated)
const contactInfo = computed(() => app.contactInfo.trim())
const fullscreen = computed(() => props.viewport.width < SMALL_SCREEN_PX)
const loginTarget = computed(() => `/login?redirect=${encodeURIComponent(route.fullPath)}`)
/** The unread count rides on the label, as on the 客户服务 page: "工单 2". */
const withCount = (label: string, n: number | undefined) => (n ? `${label} ${n > 99 ? '99+' : n}` : label)
const tabs = computed<Array<{ value: PanelTab; label: string }>>(() => [
  { value: 'chat', label: withCount(t('supportChat.tabs.messages'), chatStore.userChatUnread) },
  { value: 'tickets', label: withCount(t('supportChat.tabs.tickets'), ticketStore.userUnread) },
])

/** Desktop card: opens toward the bubble's side, above it when the bubble sits in the lower half, kept on screen. */
const panelStyle = computed(() => {
  if (fullscreen.value) return undefined
  const { width: viewportWidth, height: viewportHeight } = props.viewport
  const width = Math.min(PANEL_WIDTH, viewportWidth - EDGE_MARGIN * 2)
  const height = Math.min(PANEL_HEIGHT, viewportHeight - EDGE_MARGIN * 2)
  const size = props.anchorSize
  const rawLeft = props.side === 'right' ? props.anchor.x + size - width : props.anchor.x
  const lowerHalf = props.anchor.y + size / 2 > viewportHeight / 2
  const rawTop = lowerHalf ? props.anchor.y - PANEL_GAP - height : props.anchor.y + size + PANEL_GAP
  const left = Math.min(Math.max(EDGE_MARGIN, rawLeft), viewportWidth - width - EDGE_MARGIN)
  const top = Math.min(Math.max(EDGE_MARGIN, rawTop), viewportHeight - height - EDGE_MARGIN)
  return {
    width: `${width}px`,
    height: `${height}px`,
    left: `${left}px`,
    top: `${top}px`,
    transformOrigin: `${props.side === 'right' ? 'right' : 'left'} ${lowerHalf ? 'bottom' : 'top'}`,
  }
})

function setTab(value: string) {
  tab.value = value === 'tickets' ? 'tickets' : 'chat'
}

/** Esc closes the panel unless an IME is composing, something inside handled it or a dialog is open on top. */
function onEscape(event: KeyboardEvent) {
  // Esc that cancels an IME candidate (macOS Chrome: isComposing; Safari: keyCode 229 only) keeps the draft.
  if (event.isComposing || event.keyCode === 229) return
  if (event.defaultPrevented || document.body.classList.contains('modal-open')) return
  event.preventDefault()
  emit('close')
}

function rememberReopen() {
  try {
    sessionStorage.setItem(SUPPORT_WIDGET_REOPEN_KEY, '1')
  } catch {
    // Without storage the panel simply stays closed after login.
  }
  emit('close')
}

watch(() => props.open, async (open) => {
  if (!open) return
  await nextTick()
  root.value?.focus({ preventScroll: true })
}, { immediate: true })
</script>
