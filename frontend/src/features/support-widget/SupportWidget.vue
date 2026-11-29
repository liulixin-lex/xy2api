<template>
  <SupportBubble :bubble="bubble" :expanded="open" :badge="badge" @toggle="open = !open" />
  <SupportWidgetPanel
    :open="open"
    :anchor="bubble.point.value"
    :anchor-size="bubble.size.value"
    :side="bubble.side.value"
    :viewport="bubble.viewport.value"
    @close="open = false"
  />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAppStore, useAuthStore, useSupportChatStore } from '@/stores'
import { useSupportBadges } from '@/features/support-chat/useSupportBadges'
import SupportBubble from './SupportBubble.vue'
import SupportWidgetPanel from './SupportWidgetPanel.vue'
import { SUPPORT_WIDGET_REOPEN_KEY } from './supportWidgetVisibility'
import { useFloatingBubble, type BubbleReserve } from './useFloatingBubble'
import { usePhoneShell } from '@/components/layout/phoneShell'

const WIDGET_SUMMARY_MS = 60_000
const WIDGET_SUMMARY_AFTER_SEND_MS = 15_000
const WIDGET_FAST_WINDOW_MS = 10 * 60_000
const DESKTOP_PX = 1024
const PHONE_TAB_BAR_PX = 64 + 10
const DEFAULT_CLEAR_PX = 104
const SIDEBAR_WIDTH_PX = 256
const SIDEBAR_COLLAPSED_PX = 72

// Mounted by App.vue only while supportWidgetVisibility says so. Guests see the
// bubble and a login prompt; they never call a /support-chat endpoint.
const auth = useAuthStore()
const app = useAppStore()
const chatStore = useSupportChatStore()
const { userBadge } = useSupportBadges()

const open = ref(false)
const viewportWidth = ref(window.innerWidth)
// On desktop, while a layout renders the app sidebar, the left edge sits right of it.
const leftInset = computed(() => {
  if (viewportWidth.value < DESKTOP_PX || app.sidebarLayouts === 0) return 0
  return app.sidebarCollapsed ? SIDEBAR_COLLAPSED_PX : SIDEBAR_WIDTH_PX
})
// Where the bubble keeps clear of the shell (batch 4E): on a phone, above the tab bar (--m-tab-h 64 + --m-tab-gap 10,
// theme/phone.css), so it never sits on "all", dragged or not. Its first spot also clears the bottom right corner,
// where a list ends on its pager (85px up on a desktop at 1440 and 1920, 88px above the tab bar on a 390 phone, as
// measured) and pages on their primary button. A position the user dragged it to is kept as before.
const phoneShell = usePhoneShell()
const reserve = computed<BubbleReserve>(() => ({
  bottom: phoneShell.value && app.sidebarLayouts > 0 ? PHONE_TAB_BAR_PX : 0,
  defaultClear: DEFAULT_CLEAR_PX,
}))
const bubble = useFloatingBubble(leftInset, reserve)
const badge = computed(() => (auth.isAuthenticated ? userBadge.value : 0))
// While the panel is open the conversation polls messages itself.
const conversationVisible = computed(() => open.value)
let timer: ReturnType<typeof setTimeout> | undefined
// Set on unmount: a summary read still in flight then must not arm another timer.
let disposed = false

function stopTimer() {
  if (timer) clearTimeout(timer)
  timer = undefined
}

/** Collapsed bubble: GET /support-chat every 60s, every 15s for 10 minutes after the user sent something. */
function scheduleSummary() {
  stopTimer()
  if (disposed || !auth.isAuthenticated || document.visibilityState === 'hidden') return
  const recentlySent = chatStore.lastSentAt > 0 && Date.now() - chatStore.lastSentAt < WIDGET_FAST_WINDOW_MS
  timer = setTimeout(async () => {
    timer = undefined
    if (!conversationVisible.value) await chatStore.refreshSummary()
    if (!disposed) scheduleSummary()
  }, recentlySent ? WIDGET_SUMMARY_AFTER_SEND_MS : WIDGET_SUMMARY_MS)
}

function refreshNow() {
  if (disposed || !auth.isAuthenticated) return
  void chatStore.refreshSummary()
  scheduleSummary()
}

function onVisibility() {
  if (document.visibilityState === 'visible') refreshNow()
  else stopTimer()
}

function onResize() {
  viewportWidth.value = window.innerWidth
}

function reopenAfterLogin() {
  if (!auth.isAuthenticated) return
  try {
    if (sessionStorage.getItem(SUPPORT_WIDGET_REOPEN_KEY) !== '1') return
    sessionStorage.removeItem(SUPPORT_WIDGET_REOPEN_KEY)
    open.value = true
  } catch {
    // Storage unavailable: nothing to restore.
  }
}

watch(() => auth.user?.id, (id) => {
  if (!id) {
    open.value = false
    stopTimer()
    return
  }
  refreshNow()
  reopenAfterLogin()
}, { immediate: true })
watch(conversationVisible, (visible) => {
  if (!visible) refreshNow()
})

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('resize', onResize)
})

onBeforeUnmount(() => {
  disposed = true
  stopTimer()
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('resize', onResize)
})
</script>
