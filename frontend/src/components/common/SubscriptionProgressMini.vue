<template>
  <div v-if="subscriptionFeatureEnabled && badgeShown" class="relative" ref="containerRef">
    <!-- Mini Progress Display -->
    <button
      ref="triggerRef"
      type="button"
      @click="toggleTooltip"
      class="sub-mini-btn tool flex cursor-pointer items-center gap-2"
      :aria-expanded="tooltipOpen ? 'true' : 'false'"
      :aria-controls="tooltipOpen ? panelId : undefined"
      :title="t('subscriptionProgress.viewDetails')"
      @blur="cancelPendingOpen"
    >
      <Icon name="creditCard" size="sm" class="sub-mini-icon" />
      <div class="flex items-center gap-1.5">
        <!-- Combined progress indicator -->
        <div class="flex items-center gap-0.5">
          <div
            v-for="(tone, index) in badgeTones"
            :key="index"
            class="h-2 w-2 rounded-full"
            :class="DOT_CLASS[tone]"
          ></div>
        </div>
        <span class="sub-mini-count num">
          {{ badgeCount }}
        </span>
      </div>
    </button>

    <!-- Round 18 (G6): the panel lives in <body>, placed in the viewport by its button (utils/floatingPanel): its right
         edge on the button's, shifted to stay 8px inside the screen, below the button or above it when the room below
         is short, its list scrolling inside the room; above the floating bar. -->
    <Teleport to="body">
    <transition name="dropdown">
      <div
        v-if="tooltipOpen"
        :id="panelId"
        ref="panelRef"
        tabindex="-1"
        class="sub-mini-panel xy-glass-pop fixed flex flex-col overflow-hidden"
        @keydown="onPanelKeydown"
        @focusout="onPanelFocusout"
        :class="{ 'is-above': panelAbove }"
        :style="panelStyle"
        data-test="sub-mini-panel"
      >
        <div class="sub-mini-rule p-3">
          <h3 class="sub-mini-title text-sm">
            {{ t('subscriptionProgress.title') }}
          </h3>
          <p class="sub-mini-muted mt-0.5 text-xs">
            {{ t('subscriptionProgress.activeCount', { count: activeSubscriptions.length }) }}
          </p>
        </div>

        <div class="sub-mini-list max-h-64 min-h-0 overflow-y-auto overscroll-contain">
          <div
            v-for="subscription in displaySubscriptions"
            :key="subscription.id"
            class="sub-mini-rule p-3 last:bg-none"
          >
            <div class="mb-2 flex items-center justify-between">
              <span class="sub-mini-name text-sm">
                {{ subscription.group?.name || `Group #${subscription.group_id}` }}
              </span>
              <span
                v-if="subscription.expires_at"
                class="text-xs"
                :class="getDaysRemainingClass(subscription.expires_at)"
              >
                {{ formatDaysRemaining(subscription.expires_at) }}
              </span>
            </div>

            <!-- Progress bars or Unlimited badge -->
            <div class="space-y-1.5">
              <!-- Unlimited subscription badge -->
              <div
                v-if="isUnlimited(subscription)"
                class="sub-mini-unlimited flex items-center gap-2 px-2.5 py-1.5"
              >
                <span class="text-lg">∞</span>
                <span class="text-xs font-medium">
                  {{ t('subscriptionProgress.unlimited') }}
                </span>
              </div>

              <!-- Progress bars for limited subscriptions -->
              <template v-else>
                <div v-if="subscription.group?.daily_limit_usd" class="flex items-center gap-2">
                  <span class="sub-mini-muted w-8 flex-shrink-0 text-[12px]">{{
                    t('subscriptionProgress.daily')
                  }}</span>
                  <div class="sub-mini-track h-1.5 min-w-0 flex-1 rounded-full">
                    <div
                      class="h-1.5 rounded-full"
                      :class="
                        getProgressBarClass(
                          subscription.daily_usage_usd,
                          subscription.group?.daily_limit_usd
                        )
                      "
                      :style="{
                        width: getProgressWidth(
                          subscription.daily_usage_usd,
                          subscription.group?.daily_limit_usd
                        )
                      }"
                    ></div>
                  </div>
                  <span class="sub-mini-muted num w-24 flex-shrink-0 text-right text-[12px]">
                    {{
                      formatUsage(subscription.daily_usage_usd, subscription.group?.daily_limit_usd)
                    }}
                  </span>
                </div>

                <div v-if="subscription.group?.weekly_limit_usd" class="flex items-center gap-2">
                  <span class="sub-mini-muted w-8 flex-shrink-0 text-[12px]">{{
                    t('subscriptionProgress.weekly')
                  }}</span>
                  <div class="sub-mini-track h-1.5 min-w-0 flex-1 rounded-full">
                    <div
                      class="h-1.5 rounded-full"
                      :class="
                        getProgressBarClass(
                          subscription.weekly_usage_usd,
                          subscription.group?.weekly_limit_usd
                        )
                      "
                      :style="{
                        width: getProgressWidth(
                          subscription.weekly_usage_usd,
                          subscription.group?.weekly_limit_usd
                        )
                      }"
                    ></div>
                  </div>
                  <span class="sub-mini-muted num w-24 flex-shrink-0 text-right text-[12px]">
                    {{
                      formatUsage(subscription.weekly_usage_usd, subscription.group?.weekly_limit_usd)
                    }}
                  </span>
                </div>

                <div v-if="subscription.group?.monthly_limit_usd" class="flex items-center gap-2">
                  <span class="sub-mini-muted w-8 flex-shrink-0 text-[12px]">{{
                    t('subscriptionProgress.monthly')
                  }}</span>
                  <div class="sub-mini-track h-1.5 min-w-0 flex-1 rounded-full">
                    <div
                      class="h-1.5 rounded-full"
                      :class="
                        getProgressBarClass(
                          subscription.monthly_usage_usd,
                          subscription.group?.monthly_limit_usd
                        )
                      "
                      :style="{
                        width: getProgressWidth(
                          subscription.monthly_usage_usd,
                          subscription.group?.monthly_limit_usd
                        )
                      }"
                    ></div>
                  </div>
                  <span class="sub-mini-muted num w-24 flex-shrink-0 text-right text-[12px]">
                    {{
                      formatUsage(
                        subscription.monthly_usage_usd,
                        subscription.group?.monthly_limit_usd
                      )
                    }}
                  </span>
                </div>
              </template>
            </div>
          </div>
        </div>

        <div class="sub-mini-foot p-2">
          <router-link
            to="/subscriptions"
            @click="closeTooltip"
            class="sub-mini-link block w-full py-1 text-center text-xs hover:underline"
          >
            {{ t('subscriptionProgress.viewAll') }}
          </router-link>
        </div>
      </div>
    </transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, nextTick, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import { useAuthStore, useSubscriptionStore } from '@/stores'
import { rememberShellAnswers, useShellAnswers, type DotTone, type SubscriptionBadgeMemo } from '@/components/layout/shellMemory'
import { FeatureFlags, isFeatureFlagEnabled } from '@/utils/featureFlags'
import type { UserSubscription } from '@/types'
import { getExpirationDateRelation } from '@/utils/subscriptionQuota'
import { getFloatingPanelPosition } from '@/utils/floatingPanel'

const { t } = useI18n()

const subscriptionStore = useSubscriptionStore()
const authStore = useAuthStore()

const containerRef = ref<HTMLElement | null>(null)
const panelRef = ref<HTMLElement | null>(null)
const tooltipOpen = ref(false)
const panelStyle = ref<Record<string, string>>({})
const panelAbove = ref(false)
const PANEL_WIDTH = 340

/** The panel's place in the viewport, by its button (G6): see the template. */
function placePanel() {
  const button = containerRef.value?.querySelector('button')
  if (!button) return
  const rect = button.getBoundingClientRect()
  const pos = getFloatingPanelPosition(rect, window.innerWidth, window.innerHeight, { maxWidth: PANEL_WIDTH, viewportPadding: 8, gap: 8, maxHeightRatio: 0.8 })
  panelAbove.value = pos.top === null
  panelStyle.value = {
    left: `${pos.left}px`,
    width: `${pos.width}px`,
    maxHeight: `${pos.maxHeight}px`,
    zIndex: 'var(--z-pop, 80)',
    ...(pos.top === null ? { bottom: `${pos.bottom}px` } : { top: `${pos.top}px` })
  }
}
function onViewportChange(event: Event) {
  if (!tooltipOpen.value) return
  if (event.target instanceof Node && panelRef.value?.contains(event.target)) return
  placePanel()
}
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !tooltipOpen.value) return
  // Back to the button when the focus was in the panel (or on the button).
  const active = document.activeElement
  const inside = !!active && (panelRef.value?.contains(active) || active === triggerRef.value)
  closeTooltip()
  if (inside) triggerRef.value?.focus()
}

/*
 * Keyboard (fix pass, R-logic #16): the panel lives in <body>, so the page's tab order does not reach it. Opened from the
 * keyboard, the focus moves into it (its link); Tab past its last control goes on from the button (the panel closes),
 * Shift+Tab before its first returns to the button, and the focus leaving it any other way closes it.
 */
const panelId = `sub-mini-panel-${Math.random().toString(36).slice(2, 8)}`
const triggerRef = ref<HTMLButtonElement | null>(null)
const focusables = () =>
  [...(panelRef.value?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])]
function onPanelKeydown(event: KeyboardEvent) {
  if (event.key !== 'Tab') return
  const list = focusables()
  const active = document.activeElement
  const atEnd = !list.length || active === list[list.length - 1]
  const atStart = !list.length || active === list[0] || active === panelRef.value
  if (!event.shiftKey && atEnd) {
    // Focus the button now: the Tab then moves on from it, as if the panel sat right after it.
    closeTooltip()
    triggerRef.value?.focus()
  } else if (event.shiftKey && atStart) {
    event.preventDefault()
    closeTooltip()
    triggerRef.value?.focus()
  }
}
function onPanelFocusout(event: FocusEvent) {
  const next = event.relatedTarget as Node | null
  if (!next || panelRef.value?.contains(next) || containerRef.value?.contains(next)) return
  closeTooltip()
}

// Use store data instead of local state
const activeSubscriptions = computed(() => subscriptionStore.activeSubscriptions)
const hasActiveSubscriptions = computed(() => subscriptionStore.hasActiveSubscriptions)
// 订阅功能关闭后，即使用户仍持有后台分配的订阅，顶栏也不再露出订阅进度与「查看全部订阅」入口。
const subscriptionFeatureEnabled = computed(() => isFeatureFlagEnabled(FeatureFlags.subscription))

const displaySubscriptions = computed(() => {
  // Sort by most usage (highest percentage first)
  return [...activeSubscriptions.value].sort((a, b) => {
    const aMax = getMaxUsagePercentage(a)
    const bMax = getMaxUsagePercentage(b)
    return bMax - aMax
  })
})

/*
 * Round 20 (review p2 §3.2, option 甲): the badge showed only once the subscriptions were in, and pushed the bar's tools
 * 65px aside. Until this visit's first answer is in, it draws what this browser last drew for this user (shellMemory:
 * the dots and the count), so the tools are where they will stay; the answer changes it only where it differs. A first
 * visit, another user, no storage, or a request that ends without an answer: as before (the live data alone).
 */
const DOT_CLASS: Record<DotTone, string> = { ok: 'bg-[var(--ok)]', warn: 'bg-[var(--warn)]', err: 'bg-[var(--err)]' }
const shellAnswers = useShellAnswers(() => authStore.user?.id)
/** No answer yet this visit (the request App.vue started, or this component's own, is still out). */
const awaiting = ref(!subscriptionStore.loaded)
const remembered = computed<SubscriptionBadgeMemo | null>(() =>
  awaiting.value && !subscriptionStore.loaded && !hasActiveSubscriptions.value ? shellAnswers.value?.sub ?? null : null
)
const badgeShown = computed(() => hasActiveSubscriptions.value || !!remembered.value)
const badgeTones = computed<DotTone[]>(() =>
  remembered.value ? remembered.value.tones : displaySubscriptions.value.slice(0, 3).map(dotTone)
)
const badgeCount = computed(() => (remembered.value ? remembered.value.count : activeSubscriptions.value.length))
/** The badge as drawn from the live answer (null: none), remembered for the next visit. */
const liveBadge = computed(() => {
  if (!subscriptionStore.loaded) return undefined
  const subs = activeSubscriptions.value
  return JSON.stringify(subs.length ? { count: subs.length, tones: displaySubscriptions.value.slice(0, 3).map(dotTone) } : null)
})
watch(
  liveBadge,
  (badge) => {
    if (badge === undefined) return
    // Only under the user the rows belong to (review #1): an answer asked for another user is never remembered as theirs.
    const id = authStore.user?.id
    if (id == null || subscriptionStore.owner !== id) return
    rememberShellAnswers(id, { sub: JSON.parse(badge) as SubscriptionBadgeMemo | null })
  },
  { immediate: true }
)
// Another user while mounted (another tab signed in as someone else): the store has dropped the previous user's rows; the
// panel and an open still waiting go with them, and the badge draws the new user's live answer alone.
watch(
  () => authStore.user?.id,
  () => {
    closeTooltip()
    awaiting.value = false
  },
  { flush: 'sync' }
)

function getMaxUsagePercentage(sub: UserSubscription): number {
  const percentages: number[] = []
  if (sub.group?.daily_limit_usd) {
    percentages.push(((sub.daily_usage_usd || 0) / sub.group.daily_limit_usd) * 100)
  }
  if (sub.group?.weekly_limit_usd) {
    percentages.push(((sub.weekly_usage_usd || 0) / sub.group.weekly_limit_usd) * 100)
  }
  if (sub.group?.monthly_limit_usd) {
    percentages.push(((sub.monthly_usage_usd || 0) / sub.group.monthly_limit_usd) * 100)
  }
  return percentages.length > 0 ? Math.max(...percentages) : 0
}

function isUnlimited(sub: UserSubscription): boolean {
  return (
    !sub.group?.daily_limit_usd &&
    !sub.group?.weekly_limit_usd &&
    !sub.group?.monthly_limit_usd
  )
}

function dotTone(sub: UserSubscription): DotTone {
  // Unlimited subscriptions get a special color
  if (isUnlimited(sub)) {
    return 'ok'
  }
  const maxPercentage = getMaxUsagePercentage(sub)
  if (maxPercentage >= 90) return 'err'
  if (maxPercentage >= 70) return 'warn'
  return 'ok'
}

function getProgressBarClass(used: number | undefined, limit: number | null | undefined): string {
  if (!limit || limit === 0) return 'bg-[var(--ink-4)]'
  const percentage = ((used || 0) / limit) * 100
  if (percentage >= 90) return 'bg-[var(--err)]'
  if (percentage >= 70) return 'bg-[var(--warn)]'
  return 'bg-[var(--ok)]'
}

function getProgressWidth(used: number | undefined, limit: number | null | undefined): string {
  if (!limit || limit === 0) return '0%'
  const percentage = Math.min(((used || 0) / limit) * 100, 100)
  return `${percentage}%`
}

function formatUsage(used: number | undefined, limit: number | null | undefined): string {
  const usedValue = (used || 0).toFixed(2)
  const limitValue = limit?.toFixed(2) || '∞'
  return `$${usedValue}/$${limitValue}`
}

function formatDaysRemaining(expiresAt: string): string {
  const now = new Date()
  const expires = new Date(expiresAt)
  const diff = expires.getTime() - now.getTime()
  const relation = getExpirationDateRelation(expires, now)
  if (relation === 'expired') return t('subscriptionProgress.expired')
  if (relation === 'today') return t('subscriptionProgress.expiresToday')
  if (relation === 'tomorrow') return t('subscriptionProgress.expiresTomorrow')
  const days = Math.ceil(diff / (1000 * 60 * 60 * 24))
  return t('subscriptionProgress.daysRemaining', { days })
}

function getDaysRemainingClass(expiresAt: string): string {
  const now = new Date()
  const expires = new Date(expiresAt)
  const diff = expires.getTime() - now.getTime()
  const days = Math.ceil(diff / (1000 * 60 * 60 * 24))
  if (days <= 3) return 'text-[var(--err-ink)]'
  if (days <= 7) return 'text-[var(--warn-ink)]'
  return 'text-[var(--ink-3)]'
}

/*
 * A click on the remembered badge (round 20) waits for the live subscriptions. Escape, the focus leaving the button, a
 * click elsewhere or another user cancels the wait (review #10), so the panel never opens late and takes the focus.
 */
let waitingOpen = 0
let openTickets = 0
function onWaitingKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') cancelPendingOpen()
}
function cancelPendingOpen() {
  if (!waitingOpen) return
  waitingOpen = 0
  document.removeEventListener('keydown', onWaitingKeydown)
}

async function toggleTooltip(event?: MouseEvent) {
  if (tooltipOpen.value) return closeTooltip()
  // A click on the remembered badge (round 20): the panel lists the live subscriptions, so it opens once they are in.
  if (remembered.value) {
    if (waitingOpen) return
    const ticket = (waitingOpen = ++openTickets)
    const user = authStore.user?.id
    document.addEventListener('keydown', onWaitingKeydown)
    try {
      await subscriptionStore.fetchActiveSubscriptions()
    } catch {
      if (waitingOpen === ticket) cancelPendingOpen()
      return
    }
    if (waitingOpen !== ticket) return
    cancelPendingOpen()
    if (authStore.user?.id !== user) return
    if (tooltipOpen.value || !hasActiveSubscriptions.value || !containerRef.value) return
  }
  placePanel()
  tooltipOpen.value = true
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onViewportChange, true)
  document.addEventListener('keydown', onKeydown)
  // A click from Enter or Space has no pointer (detail 0): the focus goes into the panel.
  const fromKeyboard = !!event && event.detail === 0
  void nextTick(() => {
    placePanel()
    if (fromKeyboard) (focusables()[0] ?? panelRef.value)?.focus({ preventScroll: true })
  })
}

function closeTooltip() {
  cancelPendingOpen()
  tooltipOpen.value = false
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
  document.removeEventListener('keydown', onKeydown)
}

function handleClickOutside(event: MouseEvent) {
  const target = event.target as Node
  if (containerRef.value && !containerRef.value.contains(target) && !panelRef.value?.contains(target)) {
    closeTooltip()
  }
}

onMounted(() => {
  document.addEventListener('click', handleClickOutside)
  // Trigger initial fetch if not already loaded
  // The actual data loading is handled by App.vue globally
  if (!subscriptionFeatureEnabled.value) return
  subscriptionStore
    .fetchActiveSubscriptions()
    .catch((error) => {
      console.error('Failed to load subscriptions in SubscriptionProgressMini:', error)
    })
    .finally(() => {
      awaiting.value = false
    })
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleClickOutside)
  closeTooltip()
})
</script>

<style scoped>
/* Touch (pointer: coarse, mobile list plan): 40px to hit; a mouse keeps the 32px badge. */
@media (pointer: coarse) {
  .sub-mini-btn {
    min-height: 40px;
  }
}
/* The bar's tool button (theme/shell.css .tool): ink, no colour block; the dots carry the state. */
.sub-mini-icon {
  color: var(--ink-3);
}
.sub-mini-count {
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
  color: var(--ink-2);
}
/* The panel: the pop's glass (theme/app.css); rules between its blocks fade at both ends. */
.sub-mini-rule {
  background-image: linear-gradient(90deg, transparent, var(--line) 12%, var(--line) 88%, transparent);
  background-position: left bottom;
  background-size: 100% 1px;
  background-repeat: no-repeat;
}
.sub-mini-foot {
  background-image: linear-gradient(90deg, transparent, var(--line) 12%, var(--line) 88%, transparent);
  background-position: left top;
  background-size: 100% 1px;
  background-repeat: no-repeat;
}
.sub-mini-link {
  color: var(--accent-ink);
}
.sub-mini-title,
.sub-mini-name {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.sub-mini-muted {
  color: var(--ink-3);
}
.sub-mini-track {
  background-color: color-mix(in oklab, var(--ink-1) 8%, transparent);
}
.sub-mini-unlimited {
  border-radius: var(--r-ctl);
  background-color: var(--ok-soft);
  color: var(--ok-ink);
}
.dropdown-enter-active {
  transition: opacity 140ms var(--ease-out), transform var(--fx-dur-pop, 220ms) var(--fx-ease-pop, var(--ease-out));
}
.dropdown-leave-active {
  transition: opacity var(--motion-exit, 120ms) var(--ease-in), transform var(--motion-exit, 120ms) var(--ease-in);
}

.dropdown-enter-from,
.dropdown-leave-to {
  opacity: 0;
  transform: scale(0.965);
  transform-origin: calc(100% - 16px) 0;
}
/* Opened above its button: it grows from its bottom edge. */
.sub-mini-panel.is-above.dropdown-enter-from,
.sub-mini-panel.is-above.dropdown-leave-to {
  transform-origin: calc(100% - 16px) 100%;
}
:root[data-motion='reduce'] .dropdown-enter-active,
:root[data-motion='reduce'] .dropdown-leave-active {
  transition: none;
}
</style>
