<template>
  <div ref="barsRef" class="bars" :class="{ 'is-stuck': stuck, 'has-title-row': titleRow }">
    <div
      ref="cbarRef"
      class="cbar"
      :class="[{ 'is-bulk': state.bulk, 'is-loading': !!state.refresh?.loading }, fitClasses]"
      :data-fit="fitLevel"
    >
      <div ref="mainRef" class="cbar__main" :inert="state.bulk || undefined">
        <button type="button" class="icon-btn cbar__menu lg:hidden" :aria-label="t('common.toggleMenu')" @click="appStore.toggleMobileSidebar()">
          <Icon name="menu" size="md" />
        </button>
        <RouterLink v-if="state.back" :to="state.back.to" class="icon-btn cbar__back" :aria-label="state.back.label" v-tip="state.back.label" data-test="bar-back">
          <Icon name="arrowLeft" size="sm" />
        </RouterLink>
        <h1
          v-if="!titleRow"
          v-tip="pageDescription || undefined"
          class="cbar__title t-display"
          data-test="page-title"
          :tabindex="pageDescription ? 0 : undefined"
        >{{ title }}</h1>
        <div v-show="state.slots.scope" :ref="(el) => setTarget('scope', el)" class="cbar__scope"></div>
        <div v-show="state.slots.filters" :ref="(el) => setTarget('filters', el)" class="cbar__filters"></div>
        <span class="cbar__spacer"></span>
        <span
          v-if="state.stamp"
          v-tip="state.stamp.tip || undefined"
          class="cbar__stamp"
          :data-tone="state.stamp.tone || undefined"
          data-test="bar-stamp"
        >
          <span class="lbl">{{ state.stamp.label || t('nav.updatedAt') }}</span>
          <span class="num">{{ state.stamp.time }}</span>
        </span>
        <div v-if="state.refresh" class="cbar__refresh">
          <UiSwitch
            v-tip="t('nav.autoRefreshEvery', { n: Math.round(state.refresh.interval / 1000) })"
            :model-value="state.refresh.auto"
            :label="t('nav.autoRefreshShort')"
            :aria-label="t('common.autoRefresh.title')"
            data-test="bar-auto-refresh"
            @update:model-value="state.refresh.onToggle"
          />
          <button
            type="button"
            class="icon-btn refresh-btn"
            :class="{ 'is-auto': state.refresh.auto && !motionReduced, 'no-ring': state.refresh.ring === false, 'is-spin': spinning }"
            :style="{ '--ring-dur': `${state.refresh.interval}ms` }"
            :aria-label="t('common.refresh')"
            :title="t('common.refresh')"
            data-test="bar-refresh"
            @click="refreshNow"
          >
            <Icon name="refresh" size="sm" class="ic" />
            <svg v-if="state.refresh.ring !== false" :key="ringKey" class="ring" viewBox="0 0 26 26" aria-hidden="true">
              <circle cx="13" cy="13" r="12" />
            </svg>
          </button>
        </div>
        <div v-show="state.slots.actions" :ref="(el) => setTarget('actions', el)" class="cbar__actions"></div>
      </div>
      <div :ref="(el) => setTarget('bulk', el)" class="cbar__bulk" aria-live="polite" :inert="!state.bulk || undefined"></div>
      <span class="cbar__progress" aria-hidden="true"></span>
      <i class="fx-optic" aria-hidden="true"><i class="fx-optic__spec"></i><i class="fx-optic__glint"></i><i class="fx-sheen__band"></i></i>
    </div>

    <div ref="tbarRef" class="tbar header-tools" role="toolbar" :aria-label="t('nav.tools')">
      <!-- Page search (Ctrl/⌘K) -->
      <button
        type="button"
        class="tool tool--search header-hit"
        :title="`${t('commandPalette.open')} (${commandShortcut})`"
        :aria-label="t('commandPalette.open')"
        aria-haspopup="dialog"
        data-test="open-command-palette"
        @click="openPalette"
      >
        <Icon name="search" size="sm" />
        <kbd class="kbd">{{ commandShortcut }}</kbd>
      </button>

      <AnnouncementBell v-if="user" />

      <a
        v-if="docUrl"
        :href="docUrl"
        target="_blank"
        rel="noopener noreferrer"
        :title="t('nav.docs')"
        :aria-label="t('nav.docs')"
        class="tool tool--docs header-hit"
      >
        <Icon name="book" size="sm" />
        <span class="tool__text">{{ t('nav.docs') }}</span>
      </a>

      <router-link
        v-if="user && modelPlazaEnabled"
        :to="{ path: '/model-plaza', query: { embedded: '1' } }"
        :title="t('nav.modelPlaza')"
        :aria-label="t('nav.modelPlaza')"
        class="tool tool--plaza header-hit"
      >
        <Icon name="grid" size="sm" />
        <span class="tool__text">{{ t('nav.modelPlaza') }}</span>
      </router-link>

      <LocaleSwitcher />

      <SubscriptionProgressMini v-if="user && subscriptionFeatureEnabled" class="tool-sub" />

      <span class="tbar__sep" aria-hidden="true"></span>

      <!-- Balance: the available amount; a tap or click opens available, frozen and total -->
      <button
        v-if="user"
        ref="balanceRef"
        type="button"
        class="tool tool--balance header-hit"
        :aria-label="`${t('common.balance')} ${formatHeaderMoney(availableBalance)}`"
        :aria-expanded="balanceOpen ? 'true' : 'false'"
        aria-haspopup="dialog"
        data-test="header-balance"
        @click="balanceOpen = !balanceOpen"
      >
        <Icon name="creditCard" size="sm" class="tool__ic" />
        <span class="num">{{ formatHeaderMoney(availableBalance) }}</span>
        <span v-if="frozenBalance > 0" class="tool__frozen num">{{ balanceFrozenLabel }}</span>
      </button>
      <UiPopover v-model:open="balanceOpen" :anchor="balanceRef" placement="bottom-end" padded :aria-label="t('common.balance')">
        <dl class="kv-pop">
          <dt>{{ t('common.availableBalance') }}</dt>
          <dd class="num">{{ formatHeaderMoney(availableBalance) }}</dd>
          <dt>{{ t('common.frozenBalance') }}</dt>
          <dd class="num" :class="{ 'kv-pop__warn': frozenBalance > 0 }">{{ formatHeaderMoney(frozenBalance) }}</dd>
          <dt>{{ t('common.totalBalance') }}</dt>
          <dd class="num kv-pop__strong">{{ formatHeaderMoney(totalBalance) }}</dd>
        </dl>
      </UiPopover>

      <!-- Appearance: theme, motion and glass -->
      <button
        ref="appearanceRef"
        type="button"
        class="tool tool--icon header-hit"
        :aria-label="t('nav.appearance')"
        :title="t('nav.appearance')"
        :aria-expanded="appearanceOpen ? 'true' : 'false'"
        aria-haspopup="dialog"
        data-test="open-appearance"
        @click="appearanceOpen = !appearanceOpen"
      >
        <Icon :name="isDark ? 'moon' : 'sun'" size="sm" />
      </button>
      <UiPopover v-model:open="appearanceOpen" :anchor="appearanceRef" placement="bottom-end" padded :aria-label="t('nav.appearance')">
        <AppearancePanel />
      </UiPopover>

      <!-- Account -->
      <button
        v-if="user"
        ref="userMenuButtonRef"
        type="button"
        class="tool tool--avatar"
        :aria-label="t('common.userMenu')"
        :aria-expanded="dropdownOpen ? 'true' : 'false'"
        aria-haspopup="menu"
        data-test="open-user-menu"
        @click="toggleDropdown"
      >
        <span class="avatar">
          <img v-if="avatarUrl" :src="avatarUrl" :alt="displayName" class="avatar__img" />
          <span v-else>{{ userInitials }}</span>
        </span>
      </button>
      <UiPopover
        v-if="user"
        v-model:open="dropdownOpen"
        :anchor="userMenuButtonRef"
        placement="bottom-end"
        role="menu"
        :aria-label="t('common.userMenu')"
        :min-width="240"
        panel-class="user-menu"
      >
        <div class="user-menu__inner" data-test="user-menu">
          <div class="user-menu__who">
            <div class="user-menu__name">{{ displayName }}</div>
            <div class="user-menu__meta">{{ user.email }}</div>
            <div class="user-menu__meta">{{ t('admin.users.roles.' + user.role) }}</div>
          </div>
          <div class="menu__sep" role="separator"></div>

          <!-- Balance here wherever the bar does not show it whole (below 640px no balance, below 1440px no frozen
               amount beside it), so a touch screen reaches it with a tap. -->
          <div class="user-menu__balance min-[1440px]:hidden">
            <span class="user-menu__meta">{{ t('common.balance') }}</span>
            <span class="num user-menu__amount">{{ formatHeaderMoney(availableBalance) }}</span>
            <span v-if="frozenBalance > 0" class="num user-menu__frozen">{{ balanceFrozenText }} {{ formatHeaderMoney(frozenBalance) }}</span>
          </div>

          <div class="menu user-menu__list">
            <!-- Below 768px the bar has no room for every tool: the search, the model plaza and the subscriptions sit
                 here, and the docs below 640px. -->
            <button type="button" role="menuitem" class="menu__item md:hidden" data-test="menu-search" @click="openPaletteFromMenu">
              <Icon name="search" size="sm" class="menu__icon" />
              {{ t('commandPalette.open') }}
            </button>
            <router-link
              v-if="modelPlazaEnabled"
              :to="{ path: '/model-plaza', query: { embedded: '1' } }"
              role="menuitem" class="menu__item md:hidden"
              data-test="menu-model-plaza"
              @click="closeDropdown"
            >
              <Icon name="grid" size="sm" class="menu__icon" />
              {{ t('nav.modelPlaza') }}
            </router-link>
            <router-link
              v-if="subscriptionFeatureEnabled && hasActiveSubscriptions"
              to="/subscriptions"
              role="menuitem" class="menu__item md:hidden"
              data-test="menu-subscriptions"
              @click="closeDropdown"
            >
              <Icon name="creditCard" size="sm" class="menu__icon" />
              {{ t('nav.mySubscriptions') }}
            </router-link>
            <a v-if="docUrl" :href="docUrl" target="_blank" rel="noopener noreferrer" role="menuitem" class="menu__item sm:hidden" data-test="menu-docs" @click="closeDropdown">
              <Icon name="book" size="sm" class="menu__icon" />
              {{ t('nav.docs') }}
            </a>
            <router-link to="/profile" role="menuitem" class="menu__item" @click="closeDropdown">
              <Icon name="user" size="sm" class="menu__icon" />
              {{ t('nav.profile') }}
            </router-link>
            <router-link to="/keys" role="menuitem" class="menu__item" @click="closeDropdown">
              <Icon name="key" size="sm" class="menu__icon" />
              {{ t('nav.apiKeys') }}
            </router-link>
            <a
              v-if="authStore.isAdmin"
              href="https://github.com/liulixin-lex/xy2api"
              target="_blank"
              rel="noopener noreferrer"
              role="menuitem" class="menu__item"
              @click="closeDropdown"
            >
              <Icon name="externalLink" size="sm" class="menu__icon" />
              {{ t('nav.github') }}
            </a>
          </div>

          <!-- Contact Support (only show if configured) -->
          <template v-if="contactInfo">
            <div class="menu__sep" role="separator"></div>
            <div class="user-menu__contact">
              <span class="user-menu__meta">{{ t('common.contactSupport') }}</span>
              <span class="user-menu__contact-v">{{ contactInfo }}</span>
            </div>
          </template>

          <template v-if="showOnboardingButton">
            <div class="menu__sep" role="separator"></div>
            <button type="button" role="menuitem" class="menu__item" @click="handleReplayGuide">
              <Icon name="questionCircle" size="sm" class="menu__icon" />
              {{ t('onboarding.restartTour') }}
            </button>
          </template>

          <div class="menu__sep" role="separator"></div>
          <button type="button" role="menuitem" class="menu__item is-danger" @click="handleLogout">
            <Icon name="login" size="sm" class="menu__icon" />
            {{ t('nav.logout') }}
          </button>
        </div>
      </UiPopover>
      <i class="fx-optic" aria-hidden="true"><i class="fx-optic__spec"></i><i class="fx-optic__glint"></i><i class="fx-sheen__band"></i></i>
    </div>
    <!-- Too narrow for the title beside the tools (a phone, a long English title): the whole title on its own row. -->
    <h1
      v-if="titleRow"
      v-tip="pageDescription || undefined"
      class="bars__title t-display"
      data-test="page-title"
      :tabindex="pageDescription ? 0 : undefined"
    >{{ title }}</h1>
  </div>
</template>

<script setup lang="ts">
/*
 * The floating bars (theme/shell.css .bars, fx-liquid.css, fx-space.css): two glass capsules 12px from the content's
 * edges, sticky. Left, the control bar: the page's title, its range, filters, "updated at", auto refresh, refresh and
 * its own actions (filled by the page through <PageBar>). Right, the tool bar: search ⌘K, announcements, docs, the
 * model plaza, language, subscriptions, balance, appearance and the account menu. Once the page scrolls they turn to
 * frosted glass over a fog band that swallows what scrolls under them.
 */
import { ref, computed, inject, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAppStore, useAuthStore, useOnboardingStore, useSubscriptionStore } from '@/stores'
import { useAdminSettingsStore } from '@/stores/adminSettings'
import LocaleSwitcher from '@/components/common/LocaleSwitcher.vue'
import SubscriptionProgressMini from '@/components/common/SubscriptionProgressMini.vue'
import AnnouncementBell from '@/components/common/AnnouncementBell.vue'
import Icon from '@/components/icons/Icon.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import AppearancePanel from './AppearancePanel.vue'
import { sanitizeUrl } from '@/utils/url'
import { useAppearance } from '@/composables/useAppearance'
import { useCommandPalette } from '@/composables/useCommandPalette'
import { FeatureFlags, isFeatureFlagEnabled } from '@/utils/featureFlags'
import { resolveRouteMetaKeys } from '@/router/title'
import { resolveSiteBillingMode } from '@/utils/siteBillingMode'
import { vTip } from '@/utils/tip'
import { bindGlint, sheen, watchLens } from '@/utils/liquidGlass'
import { createShellBar, SHELL_BAR_KEY } from './shellBar'
import { RELAYOUT_EVENT } from './shellLayout'

defineProps<{ stuck?: boolean }>()

const router = useRouter()
const route = useRoute()
const { t } = useI18n()
const { isDark, motionReduced } = useAppearance()
const { openPalette } = useCommandPalette()
const commandShortcut =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K'
const appStore = useAppStore()
const authStore = useAuthStore()
const adminSettingsStore = useAdminSettingsStore()
const onboardingStore = useOnboardingStore()

// The layout provides the bar's state; standing alone (a test) the header keeps its own.
const { state, targets } = inject(SHELL_BAR_KEY, () => createShellBar(), true)

const barsRef = ref<HTMLElement | null>(null)
const cbarRef = ref<HTMLElement | null>(null)
const tbarRef = ref<HTMLElement | null>(null)
const mainRef = ref<HTMLElement | null>(null)
/** The slots PageBar teleports into */
function setTarget(key: keyof typeof targets, el: unknown) {
  targets[key].value = el instanceof HTMLElement ? el : null
}

const user = computed(() => authStore.user)
const dropdownOpen = ref(false)
const balanceOpen = ref(false)
const appearanceOpen = ref(false)
const balanceRef = ref<HTMLButtonElement | null>(null)
const appearanceRef = ref<HTMLButtonElement | null>(null)
const userMenuButtonRef = ref<HTMLButtonElement | null>(null)
const contactInfo = computed(() => appStore.contactInfo)
const docUrl = computed(() => sanitizeUrl(appStore.docUrl))
const modelPlazaEnabled = computed(() => isFeatureFlagEnabled(FeatureFlags.modelPlaza))
const avatarUrl = computed(() => user.value?.avatar_url?.trim() || '')
const availableBalance = computed(() => Number(user.value?.balance || 0))
const frozenBalance = computed(() => Number(user.value?.frozen_balance || 0))
const totalBalance = computed(() => availableBalance.value + frozenBalance.value)
const balanceFrozenText = computed(() => t('common.frozenBalance'))
const balanceFrozenLabel = computed(() => `${balanceFrozenText.value} ${formatHeaderMoney(frozenBalance.value)}`)

// 只在标准模式的管理员下显示新手引导按钮
const showOnboardingButton = computed(() => !authStore.isSimpleMode && user.value?.role === 'admin')

const userInitials = computed(() => {
  if (!user.value) return ''
  if (user.value.username) return user.value.username.substring(0, 2).toUpperCase()
  if (user.value.email) return user.value.email.split('@')[0].substring(0, 2).toUpperCase()
  return ''
})

const displayName = computed(() => (user.value ? user.value.username || user.value.email?.split('@')[0] || '' : ''))

// 订阅功能关闭时不挂载顶栏订阅徽章（组件 onMounted 会拉取订阅接口）。
const subscriptionFeatureEnabled = computed(() => isFeatureFlagEnabled(FeatureFlags.subscription))
const subscriptionStore = useSubscriptionStore()
/** As SubscriptionProgressMini shows itself: only with an active subscription. */
const hasActiveSubscriptions = computed(() => subscriptionStore.hasActiveSubscriptions)

// /purchase 的标题/描述随站点计费模式切换，与 document.title 共用同一解析。
const routeMetaKeys = computed(() => resolveRouteMetaKeys(route, { billingMode: resolveSiteBillingMode(appStore.cachedPublicSettings) }))

const pageTitle = computed(() => {
  // For custom pages, use the menu item's label instead of generic "自定义页面"
  if (route.name === 'CustomPage') {
    const id = route.params.id as string
    const publicItems = appStore.cachedPublicSettings?.custom_menu_items ?? []
    const menuItem =
      publicItems.find((item) => item.id === id) ??
      (authStore.isAdmin ? adminSettingsStore.customMenuItems.find((item) => item.id === id) : undefined)
    if (menuItem?.label) return menuItem.label
  }
  const titleKey = routeMetaKeys.value.titleKey
  if (titleKey) return t(titleKey)
  return (route.meta.title as string) || ''
})

/** The route's description: no line of its own in the bar (one line, the title), it is the title's tip. */
const pageDescription = computed(() => {
  const descKey = routeMetaKeys.value.descriptionKey
  if (descKey) return t(descKey)
  return (route.meta.description as string) || ''
})

const title = computed(() => state.title || pageTitle.value)

function toggleDropdown() {
  dropdownOpen.value = !dropdownOpen.value
}

function closeDropdown() {
  dropdownOpen.value = false
}

/**
 * The search from the account menu (below 768px): the menu item goes with the menu, so the palette is opened from the
 * menu's button and gives focus back to it on closing, as it does to the bar's search button.
 */
function openPaletteFromMenu() {
  userMenuButtonRef.value?.focus()
  closeDropdown()
  openPalette()
}

async function handleLogout() {
  closeDropdown()
  try {
    await authStore.logout()
  } catch (error) {
    // Ignore logout errors - still redirect to login
    console.error('Logout error:', error)
  }
  await router.push('/login')
}

function handleReplayGuide() {
  closeDropdown()
  onboardingStore.replay()
}

function formatHeaderMoney(value: number) {
  if (!Number.isFinite(value)) return '$0.00'
  return `$${value.toFixed(2)}`
}

/* ---- Refresh: the button spins once; the countdown ring starts over ---- */
const spinning = ref(false)
const ringKey = ref(0)
function refreshNow() {
  state.refresh?.onRefresh()
  ringKey.value++
  if (motionReduced.value) return
  spinning.value = false
  void nextTick(() => {
    spinning.value = true
    setTimeout(() => (spinning.value = false), 560)
  })
}
// An automatic refresh restarts the ring too (PageBar bumps the revision on every refresh).
watch(
  () => state.revision,
  () => ringKey.value++
)

/* ---- When the bar runs out of room it gives way step by step, never cutting the title or an action:
   1 "updated at" keeps only the time · 2 "auto" keeps only the switch · 3 secondary buttons keep only their icon
   (.btn--foldable with a .btn__label) · 4 "updated at" folds away · 5 the title moves to a row of its own under the
   bars, whole. ---- */
const FIT_STEPS = [
  [],
  ['fit-1'],
  ['fit-1', 'fit-2'],
  ['fit-1', 'fit-2', 'fit-3'],
  ['fit-1', 'fit-2', 'fit-3', 'fit-6'],
  ['fit-1', 'fit-2', 'fit-3', 'fit-6', 'fit-title']
]
const fitLevel = ref(0)
const fitClasses = computed(() => FIT_STEPS[fitLevel.value])
const titleRow = computed(() => fitLevel.value === FIT_STEPS.length - 1)
let fitFrame = 0
async function fit() {
  fitFrame = 0
  const main = mainRef.value
  if (!main) return
  // The filter chips shrink inside the bar and clip rather than push it wider: a clipped chip does not fit either.
  const filters = targets.filters.value
  for (let level = 0; level < FIT_STEPS.length; level++) {
    fitLevel.value = level
    await nextTick()
    if (main.scrollWidth <= main.clientWidth + 1 && (!filters || filters.scrollWidth <= filters.clientWidth + 1)) return
  }
}
const fitSoon = () => {
  if (!fitFrame) fitFrame = requestAnimationFrame(() => void fit())
}
watch(() => [title.value, state.stamp?.time, !!state.refresh, state.revision, state.slots.scope, state.slots.filters, state.slots.actions], fitSoon)

/* ---- The bulk bar: a sheen across the glass as it comes in ---- */
watch(
  () => state.bulk,
  (on) => {
    if (on && cbarRef.value) sheen(cbarRef.value)
  }
)

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && state.bulk && !e.defaultPrevented && state.onBulkClear) state.onBulkClear()
}

const cleanups: Array<() => void> = []
let resizeObserver: ResizeObserver | null = null
let chipObserver: MutationObserver | null = null

/* ---- The bars' real height (one row, or two with the title row) for the layout that sizes pages under them
   (--bars-h: app.css --shell-top, shellLayout.ts). ---- */
let barsObserver: ResizeObserver | null = null
function publishBarsHeight() {
  const h = barsRef.value?.offsetHeight ?? 0
  const root = document.documentElement
  const next = h > 0 ? `${h}px` : ''
  if (root.style.getPropertyValue('--bars-h') === next) return
  if (next) root.style.setProperty('--bars-h', next)
  else root.style.removeProperty('--bars-h')
  window.dispatchEvent(new Event(RELAYOUT_EVENT))
}

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && barsRef.value) {
    barsObserver = new ResizeObserver(publishBarsHeight)
    barsObserver.observe(barsRef.value)
  }
  for (const [bar, kind] of [[cbarRef.value, 'bar'], [tbarRef.value, 'bar']] as const) {
    if (!bar) continue
    cleanups.push(watchLens(bar, kind), bindGlint(bar))
  }
  if (typeof ResizeObserver !== 'undefined' && cbarRef.value) {
    resizeObserver = new ResizeObserver(fitSoon)
    resizeObserver.observe(cbarRef.value)
  }
  // A chip added or removed changes what the bar has to hold without changing the bar's own size.
  if (typeof MutationObserver !== 'undefined' && targets.filters.value) {
    chipObserver = new MutationObserver(fitSoon)
    chipObserver.observe(targets.filters.value, { childList: true, subtree: true, characterData: true })
  }
  document.addEventListener('keydown', onKeydown)
  fitSoon()
})

onBeforeUnmount(() => {
  cleanups.forEach((fn) => fn())
  resizeObserver?.disconnect()
  chipObserver?.disconnect()
  barsObserver?.disconnect()
  document.documentElement.style.removeProperty('--bars-h')
  document.removeEventListener('keydown', onKeydown)
  if (fitFrame) cancelAnimationFrame(fitFrame)
})
</script>

<style scoped>
/* Touch (pointer: coarse, mobile list plan): the bar's tools are 40px to hit and 8px apart; the account menu's items
   40px high and 8px apart. A mouse keeps them as they are. */
@media (pointer: coarse) {
  .header-tools {
    gap: 8px;
  }
  .header-hit {
    min-width: 40px;
    min-height: 40px;
    justify-content: center;
  }
  .user-menu__list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .user-menu__inner .menu__item {
    min-height: 40px;
  }
}
</style>
