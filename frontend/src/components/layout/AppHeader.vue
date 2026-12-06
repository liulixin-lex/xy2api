<template>
  <div ref="barsRef" class="bars" :class="{ 'is-stuck': stuck, 'has-title-row': titleRow, 'is-m': phone }" :data-metric="shellMetric || undefined">
    <!-- A phone: the expanded bar's mist; a tap on it folds the bar (inside the bars, under them: the column's own
         stacking context) -->
    <div v-if="phone" class="m-bar-scrim" :class="{ 'is-on': barOpen }" aria-hidden="true" @click="setBar(false)" @wheel.prevent @touchmove.prevent></div>
    <div
      ref="cbarRef"
      class="cbar"
      :class="[{ 'is-bulk': state.bulk, 'is-loading': !!state.refresh?.loading, 'm-open': phone && barOpen }, fitClasses]"
      :data-fit="fitLevel"
      @click.capture="onBarClick"
      @touchstart.passive="onBarTouchStart"
      @touchend.passive="onBarTouchEnd"
    >
      <div ref="mainRef" class="cbar__main" :inert="(state.bulk && !phone) || undefined">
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
            <svg v-if="state.refresh.ring !== false" :key="ringKey" class="refresh-ring" viewBox="0 0 26 26" aria-hidden="true">
              <circle cx="13" cy="13" r="12" />
            </svg>
          </button>
        </div>
        <div v-show="state.slots.actions" :ref="(el) => setTarget('actions', el)" class="cbar__actions"></div>
      </div>
      <!-- A phone: the bar folds to one line; this opens it in place -->
      <button
        v-if="phone && expandable"
        type="button"
        class="icon-btn m-more"
        :aria-expanded="barOpen ? 'true' : 'false'"
        :aria-label="barOpen ? t('nav.collapseBar') : t('nav.expandBar')"
        data-test="bar-expand"
        @click="setBar(!barOpen)"
      >
        <Icon name="chevronDown" size="sm" class="ic" />
      </button>
      <div v-if="!phone" ref="bulkInBar" class="cbar__bulk" aria-live="polite" :inert="!state.bulk || undefined"></div>
      <span class="cbar__progress" aria-hidden="true"></span>
    </div>

    <div ref="tbarRef" class="tbar header-tools" :class="{ 'fit-who': whoFolded, 'fit-words': wordsFolded, 'fit-tools': toolsFolded }" role="toolbar" :aria-label="t('nav.tools')">
      <!-- A phone keeps the avatar only: the other tools are in the "all" sheet's head (PhoneNavTools) -->
      <template v-if="!phone">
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
        class="tool tool--icon tool--appearance header-hit"
        :aria-label="t('nav.appearance')"
        :title="t('nav.appearance')"
        :aria-expanded="appearanceOpen ? 'true' : 'false'"
        aria-haspopup="dialog"
        data-test="open-appearance"
        @click="appearanceOpen = !appearanceOpen"
      >
        <Icon :name="isDark ? 'moon' : 'sun'" size="sm" />
      </button>
      <UiPopover v-model:open="appearanceOpen" :anchor="appearanceAnchor" placement="bottom-end" padded :aria-label="t('nav.appearance')">
        <AppearancePanel />
      </UiPopover>
      </template>

      <!-- Account (round 17, T1: the owner's reference header): the rounded square, then the name over the role and a
           chevron; a phone keeps the square alone. The name is part of the button's name, as it is on screen. -->
      <button
        v-if="user"
        ref="userMenuButtonRef"
        type="button"
        class="tool tool--avatar header-hit"
        :class="{ 'm-unread': phone && unreadNotice }"
        :aria-label="phone ? t('common.userMenu') : `${displayName} ${roleLabel} · ${t('common.userMenu')}`"
        :aria-expanded="dropdownOpen ? 'true' : 'false'"
        aria-haspopup="menu"
        data-test="open-user-menu"
        @click="toggleDropdown"
      >
        <span class="avatar" :class="{ 'avatar--latin': !avatarUrl && latinInitials }" data-test="user-avatar">
          <img v-if="avatarUrl" :src="avatarUrl" alt="" class="avatar__img" />
          <span v-else aria-hidden="true">{{ userInitials }}</span>
        </span>
        <template v-if="!phone">
          <span class="tool__who" aria-hidden="true">
            <span class="tool__name" data-test="user-name">{{ displayName }}</span>
            <span class="tool__role" data-test="user-role">{{ roleLabel }}</span>
          </span>
          <Icon name="chevronDown" size="xs" class="tool__caret" />
        </template>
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
            <div class="user-menu__meta">{{ roleLabel }}</div>
          </div>
          <div class="menu__sep" role="separator"></div>

          <!-- Balance here wherever the bar does not show it whole (below 640px no balance, below 1440px or with the
               tools' words folded no frozen amount beside it), so a touch screen reaches it with a tap. Round 19: the
               words fold after the account button (fit-words, not fit-who), and only then does the bar lose it. -->
          <div class="user-menu__balance" :class="{ 'min-[1440px]:hidden': !wordsFolded }">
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
            <!-- Round 19 (item 5): once the bar is short of room the docs, the model plaza, the appearance and the language
                 leave the tools bar (fit-tools) and are here instead. -->
            <template v-if="toolsFolded">
              <a v-if="docUrl" :href="docUrl" target="_blank" rel="noopener noreferrer" role="menuitem" class="menu__item" data-test="menu-folded-docs" @click="closeDropdown">
                <Icon name="book" size="sm" class="menu__icon" />
                {{ t('nav.docs') }}
              </a>
              <router-link
                v-if="modelPlazaEnabled"
                :to="{ path: '/model-plaza', query: { embedded: '1' } }"
                role="menuitem" class="menu__item"
                data-test="menu-folded-plaza"
                @click="closeDropdown"
              >
                <Icon name="grid" size="sm" class="menu__icon" />
                {{ t('nav.modelPlaza') }}
              </router-link>
              <button
                type="button"
                role="menuitem"
                class="menu__item"
                aria-haspopup="dialog"
                data-test="menu-folded-appearance"
                @click="openAppearanceFromMenu"
              >
                <Icon :name="isDark ? 'moon' : 'sun'" size="sm" class="menu__icon" />
                {{ t('nav.appearance') }}
              </button>
              <div class="user-menu__group" role="group" :aria-label="t('nav.language')" data-test="menu-folded-language">
                <span class="user-menu__group-label" aria-hidden="true">
                  <Icon name="globe" size="sm" class="menu__icon" />
                  {{ t('nav.language') }}
                </span>
                <button
                  v-for="l in availableLocales"
                  :key="l.code"
                  type="button"
                  role="menuitemradio"
                  class="menu__item user-menu__choice"
                  :class="{ 'is-checked': l.code === currentLocale }"
                  :aria-checked="l.code === currentLocale ? 'true' : 'false'"
                  :disabled="switchingLocale"
                  :data-locale="l.code"
                  @click="pickLocale(l.code)"
                >
                  {{ l.name }}
                </button>
              </div>
              <div class="menu__sep" role="separator"></div>
            </template>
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
    </div>
    <!-- Too narrow for the title beside the tools (a phone, a long English title): the whole title on its own row. -->
    <h1
      v-if="titleRow"
      v-tip="pageDescription || undefined"
      class="bars__title t-display"
      data-test="page-title"
      :tabindex="pageDescription ? 0 : undefined"
    >{{ title }}</h1>
    <!-- A phone: the bulk bar lands on the bottom edge in the tab bar's place: in #app, out of the column (it contains
         fixed positions), so it stays page content for focus and inert (utils/overlayStack) -->
    <Teleport v-if="phone" :to="dockHost">
      <div v-lock-gap class="m-dock" :class="{ 'is-on': state.bulk }" :data-metric="shellMetric || undefined" role="region" :aria-label="t('nav.bulkActions')" data-test="bulk-dock">
        <div ref="bulkInDock" class="cbar__bulk" aria-live="polite" :inert="!state.bulk || undefined"></div>
      </div>
    </Teleport>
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
import { useRootClass, ROOT_DOCK_ON } from '@/utils/rootClass'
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
import { availableLocales, getLocale, setLocale } from '@/i18n'
import { useAppearance } from '@/composables/useAppearance'
import { useCommandPalette } from '@/composables/useCommandPalette'
import { FeatureFlags, isFeatureFlagEnabled } from '@/utils/featureFlags'
import { resolveRouteMetaKeys } from '@/router/title'
import { resolveSiteBillingMode } from '@/utils/siteBillingMode'
import { vTip } from '@/utils/tip'
import { createShellBar, SHELL_BAR_KEY } from './shellBar'
import { RELAYOUT_EVENT } from './shellLayout'
import { usePhoneShell, useUnreadNotice } from './phoneShell'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { anyOverlayOpen } from '@/utils/overlayStack'
import { useCurrentShellMetric } from '@/composables/useShellMetric'
import { vLockGap } from '@/utils/scrollLock'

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

/* ---- A phone (≤820px, prototype mobile.css §1): the tools fold to the avatar, the bar to one line (title, the range
   it is on, a kept action, refresh) that opens in place into a glass block with everything, and the bulk bar drops to
   the bottom edge. ---- */
const phone = usePhoneShell()
// The dock is up (theme/phone.css reads it on <html>, no longer through :root:has()).
useRootClass(ROOT_DOCK_ON, () => !!phone.value && !!state.bulk)
/** The page's metric: the bars' glass and the sticky fog take its light (data-metric on the bars) */
const shellMetric = useCurrentShellMetric()
const barOpen = ref(false)
const bulkInBar = ref<HTMLElement | null>(null)
/** The page's root (#app) holds the dock; standing alone (a test) the body does. */
const dockHost = typeof document !== 'undefined' && document.getElementById('app') ? '#app' : 'body'
const bulkInDock = ref<HTMLElement | null>(null)
// The bulk slot follows the bar: in it on the desktop, in the dock on a phone (PageBar's teleport moves along).
watch([phone, bulkInBar, bulkInDock], () => (targets.bulk.value = phone.value ? bulkInDock.value : bulkInBar.value), { immediate: true, flush: 'post' })
const unreadNotice = useUnreadNotice(phone)
/** Something to open: the page put a range, filters or actions in the bar, or it refreshes */
const expandable = computed(() => state.slots.scope || state.slots.filters || state.slots.actions || !!state.refresh || !!state.stamp)
let openedAt = 0
function setBar(open: boolean) {
  const next = open && phone.value && expandable.value
  if (next === barOpen.value) return
  barOpen.value = next
  openedAt = window.scrollY
}
/** Folded, a press on the range or the title opens the bar (the range does not change). */
function onBarClick(e: MouseEvent) {
  if (!phone.value || barOpen.value || !expandable.value) return
  const t = e.target as Element | null
  if (!t?.closest('.cbar__scope, .cbar__title')) return
  e.preventDefault()
  e.stopPropagation()
  setBar(true)
}
/** A pull down on the bar opens it, a push up folds it (the arrow is the visible way). */
let touchY: number | null = null
function onBarTouchStart(e: TouchEvent) {
  touchY = phone.value ? e.touches[0]?.clientY ?? null : null
}
function onBarTouchEnd(e: TouchEvent) {
  if (touchY == null) return
  const d = (e.changedTouches[0]?.clientY ?? touchY) - touchY
  touchY = null
  if (!barOpen.value && d > 28) setBar(true)
  else if (barOpen.value && d < -28) setBar(false)
}
function onOutside(e: PointerEvent) {
  const t = e.target as Element | null
  if (!barOpen.value || !t || cbarRef.value?.contains(t) || t.closest('.pop, .m-dock, [data-base-dialog], .drawer-host')) return
  setBar(false)
}
function onScroll() {
  if (barOpen.value && Math.abs(window.scrollY - openedAt) > 48) setBar(false)
}
useOverlayLayer(() => phone.value && barOpen.value, { root: cbarRef, modal: false, onEscape: () => setBar(false), onCovered: () => setBar(false) })
watch(barOpen, (open) => {
  if (open) {
    document.addEventListener('pointerdown', onOutside, true)
    window.addEventListener('scroll', onScroll, { passive: true })
  } else {
    document.removeEventListener('pointerdown', onOutside, true)
    window.removeEventListener('scroll', onScroll)
  }
  fitSoon()
})
/* Crossing 820px swaps the tools: the desktop's balance and appearance popovers belong to buttons that go (and the
   phone's live in the "all" sheet, which closes). What either layout had open is closed as it leaves, so coming back
   opens nothing by itself; focus that was in the tools, the sheet or a popover and went with them lands on the avatar,
   there on both sides. */
const toolsHold = (el: Element | null) =>
  !!el && el !== document.body && !userMenuButtonRef.value?.contains(el) && !!(tbarRef.value?.contains(el) || el.closest('.pop, .sidebar.is-mobile-open'))
watch(phone, (p) => {
  const held = toolsHold(document.activeElement)
  balanceOpen.value = false
  appearanceOpen.value = false
  if (!p) setBar(false)
  fitSoon()
  if (held) {
    void nextTick(() => {
      const active = document.activeElement
      if (active && active !== document.body && active.isConnected) return
      ;(userMenuButtonRef.value ?? document.getElementById('main'))?.focus({ preventScroll: true })
    })
  }
})
watch(() => route.path, () => setBar(false))

const user = computed(() => authStore.user)
const dropdownOpen = ref(false)
const balanceOpen = ref(false)
const appearanceOpen = ref(false)
const balanceRef = ref<HTMLButtonElement | null>(null)
const appearanceRef = ref<HTMLButtonElement | null>(null)
const userMenuButtonRef = ref<HTMLButtonElement | null>(null)
/** Folded into the account menu (fit-tools), the appearance panel opens from the account button. (A full refit replays
 *  the levels from the unfolded bar within one frame: an open panel only follows its anchor, it does not close.) */
const appearanceAnchor = computed(() => (toolsFolded.value ? userMenuButtonRef.value : appearanceRef.value))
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
/** Round 17 (T1): the account button shows the role under the name, in the words the users list uses. */
const roleLabel = computed(() => (user.value ? t('admin.users.roles.' + user.value.role) : ''))
/** Initials that are printable ASCII only take the reference's 600; Chinese ones stay at 500 (round 12 B: YaHei has
 *  no semibold, 600 draws Bold at this size). */
const latinInitials = computed(() => /^[\x20-\x7e]+$/.test(userInitials.value))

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
  // (the folded appearance panel hangs from the same button)
  if (dropdownOpen.value) appearanceOpen.value = false
}

/** The appearance panel from the account menu (fit-tools): the menu goes, the panel opens from the account button. */
function openAppearanceFromMenu() {
  userMenuButtonRef.value?.focus({ preventScroll: true })
  closeDropdown()
  appearanceOpen.value = true
}

/* The language from the account menu (fit-tools): the switcher's choices, the current one marked; the menu stays open
   so the new language shows at once. */
const currentLocale = computed(() => getLocale())
const switchingLocale = ref(false)
async function pickLocale(code: string) {
  if (switchingLocale.value || code === currentLocale.value) return
  switchingLocale.value = true
  try {
    await setLocale(code)
  } finally {
    switchingLocale.value = false
  }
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

/* ---- When the bar runs out of room it gives way step by step, never cutting the title, the primary action or the
   range it is on. Round 19 (item 5, the owner's approved order): both bars stay one 48px row at every desktop width,
   nothing goes to a second row —
   1 "updated at" keeps only the time · 2 "auto" keeps only the switch · 3 the account button keeps only its square
   (fit-who, on the tools bar), then the tools bar's words fold too (⌘K, "docs", "model plaza", the frozen amount: icons
   alone; fit-words) — two halves of the step, the square first, so a width that folded only the account button in
   round 18 (the dashboard at 1640) looks exactly as it did · 4 secondary buttons keep only their icon (.btn--foldable
   with a .btn__label) · 5, also in two halves: "updated at" folds away (fit-6), and only if that is not room enough do
   the docs, the model plaza, the language and the appearance move into the account menu (fit-tools; at 1280 the
   usage page needed the first half alone) · 6 the
   range keeps only the option it is on, a chevron opens the rest (fit-range: shellBar rangeFolded, UiSegmented).
   Past every approved step (review: the English dashboard at 821px), before the title would take a row of its own,
   the gaps between the bar's groups narrow from 12px to 8px (fit-tight: the Chinese user dashboard at 821px and 1024px
   was 5–10px short, and keeps "create API key" whole with it); then the buttons still showing their words fold to their
   icons too — the page's other buttons first (fit-labels), its primary action last (fit-primary). Only past that does
   the title take a row of its own under the bars; nothing is cut short with an ellipsis on the way (the project writes
   text whole, review 4 #23: the range keeps its whole name). ---- */
const FIT_STEPS = [
  [],
  ['fit-1'],
  ['fit-1', 'fit-2'],
  ['fit-1', 'fit-2', 'fit-who'],
  ['fit-1', 'fit-2', 'fit-who', 'fit-words'],
  ['fit-1', 'fit-2', 'fit-who', 'fit-words', 'fit-3'],
  ['fit-1', 'fit-2', 'fit-who', 'fit-words', 'fit-3', 'fit-6'],
  ['fit-1', 'fit-2', 'fit-who', 'fit-words', 'fit-3', 'fit-6', 'fit-tools'],
  ['fit-1', 'fit-2', 'fit-who', 'fit-words', 'fit-3', 'fit-6', 'fit-tools', 'fit-range'],
  ['fit-1', 'fit-2', 'fit-who', 'fit-words', 'fit-3', 'fit-6', 'fit-tools', 'fit-range', 'fit-tight'],
  ['fit-1', 'fit-2', 'fit-who', 'fit-words', 'fit-3', 'fit-6', 'fit-tools', 'fit-range', 'fit-tight', 'fit-labels'],
  ['fit-1', 'fit-2', 'fit-who', 'fit-words', 'fit-3', 'fit-6', 'fit-tools', 'fit-range', 'fit-tight', 'fit-labels', 'fit-primary'],
  ['fit-1', 'fit-2', 'fit-who', 'fit-words', 'fit-3', 'fit-6', 'fit-tools', 'fit-range', 'fit-tight', 'fit-labels', 'fit-primary', 'fit-title']
]
/** A phone's folded bar: the range it is on, then the kept action, give way before the title takes a row of its own
 *  (open, the bar wraps and holds everything). */
const PHONE_FIT_STEPS = [[], ['m-fit-1'], ['m-fit-1', 'm-fit-2'], ['m-fit-1', 'm-fit-2', 'fit-title']]
const steps = computed(() => (phone.value ? PHONE_FIT_STEPS : FIT_STEPS))
const fitLevel = ref(0)
/** Rounding slack for a filter chip that ends at the slot's edge (see fit). */
const FILTER_SLACK = 2
/** A fit pass is running (its own chip changes do not start another). */
let fitting = false
const fitClasses = computed(() => steps.value[Math.min(fitLevel.value, steps.value.length - 1)])
const titleRow = computed(() => fitClasses.value.includes('fit-title'))
/** The account button folds to its square (on the tools bar: its words are what the page bar is short of). */
const whoFolded = computed(() => fitClasses.value.includes('fit-who'))
/** Then the tools fold to their icons: ⌘K, "docs", "model plaza" and the frozen amount give their words. */
const wordsFolded = computed(() => fitClasses.value.includes('fit-words'))
/** The docs, the model plaza, the language and the appearance leave the tools bar for the account menu. */
const toolsFolded = computed(() => fitClasses.value.includes('fit-tools'))
/* Round 19 (review): folding the tools into the account menu (fit-tools) hides the docs, the model plaza, the language
   and the appearance; focus on one of them fell to the page's body. It goes to the account button, where they are now. */
watch(toolsFolded, (folded) => {
  const active = document.activeElement
  if (!folded || !active || !tbarRef.value?.contains(active)) return
  if (!active.closest('.tool--docs, .tool--plaza, .tool--lang, .tool--appearance')) return
  void nextTick(() => userMenuButtonRef.value?.focus({ preventScroll: true }))
})
// The range folds in its own component (UiSegmented in the scope slot), in the same flush as the level that asks for
// it, so the fit pass measures it folded.
watch(
  () => fitClasses.value.includes('fit-range'),
  (folded) => (state.rangeFolded = folded),
  { immediate: true, flush: 'sync' }
)
let fitFrame = 0
/** Whether the next fit starts over from the unfolded bar (its content or size changed), or only checks the level it is at. */
let fitFull = false
/**
 * Round 19: how far the bar's last control runs into its end padding. The flex row's scrollWidth leaves that padding
 * out, so a primary button that ate the bar's 8px end padding read as fitting and sat against the rounded edge (the
 * list pages at 980px, round 18 too).
 */
function endOverrun(main: HTMLElement) {
  const end = main.getBoundingClientRect().right - (parseFloat(getComputedStyle(main).paddingRight) || 0)
  let last = -Infinity
  for (const el of main.children) {
    const r = el.getBoundingClientRect()
    if (r.width) last = Math.max(last, r.right)
  }
  return last === -Infinity ? 0 : last - end
}
/** `inLayout`: run from the layout probe's report, after the frame's layout and before its paint (see fitSoon). */
async function fit(inLayout = false) {
  const full = fitFull
  fitFull = false
  const main = mainRef.value
  if (!main) return
  // Open on a phone the bar wraps and holds everything: keep the folded level it had.
  if (phone.value && barOpen.value) return
  // The filter chips shrink inside the bar and clip rather than push it wider: a clipped chip does not fit either.
  // Two pixels of slack: scrollWidth and clientWidth are each rounded to a whole pixel, and at 125/150% zoom on Windows
  // a chip that fits read one pixel over on each, so the bar climbed every level for it and gave the title a row of its
  // own (round 15: the accounts page filtered to Gemini). Two pixels of a chip's 4px end padding are not a cut chip.
  const filters = targets.filters.value
  const fits = () =>
    main.scrollWidth <= main.clientWidth + 1 && (phone.value || endOverrun(main) <= 1) && (!filters || filters.scrollWidth <= filters.clientWidth + FILTER_SLACK)
  const list = steps.value
  let from = 0
  if (!full) {
    // A refresh (a new time in the same stamp, the ring starting over) changes no width: the bar keeps its level while
    // it still fits, one measure. Starting over from the unfolded bar laid the page out once per level, on every table
    // page and every auto-refresh: 140ms with 4x CPU on the user usage page's page change.
    from = Math.min(fitLevel.value, list.length - 1)
    if (fits()) return
    from++
  }
  const startTitle = titleRow.value
  // The chips' "+N" changes while the levels are tried; those changes are this pass's own, not a new fit to run.
  fitting = true
  try {
    for (let level = from; level < list.length; level++) {
      fitLevel.value = level
      await nextTick()
      // The chips fold at this level's room (or unfold, below fit-6) before the bar measures: one layout, one answer.
      await state.fitChips?.()
      if (fits()) break
    }
    // Round 20: run inside the layout probe's report, a fit leaves the bars' height alone. The title taking (or giving
    // up) its own row changes the page's height there, and the observers of <html> would have that report held back
    // to the next frame ("ResizeObserver loop completed with undelivered notifications"). The bar keeps its row count
    // at the nearest level for this frame, and the next frame's callback fits it from scratch, as every fit ran before.
    if (inLayout && titleRow.value !== startTitle) {
      fitLevel.value = startTitle ? list.length - 1 : list.length - 2
      await nextTick()
      await state.fitChips?.()
      fitFull = true
      if (!fitFrame) {
        fitFrame = requestAnimationFrame(() => {
          fitFrame = 0
          void fit()
        })
      }
    }
  } finally {
    chipObserver?.takeRecords()
    fitting = false
  }
}
/**
 * `full` (the default, also for observers' callbacks): start over from the unfolded bar, in the next frame. A refresh's
 * check (not full) waits until that frame is out (F1): on a list page the refresh lands in the frame that brings the new
 * rows, and reading the bar's width there laid the whole page out on the spot (160–176ms at 4x CPU, admin usage page);
 * once the frame is out the layout is done and the read is free. Widths do not change on a refresh, so nothing shows
 * the wait.
 *
 * Round 20 (p2 §4, 顶栏挂载): a full fit reads the bar after the browser has laid that frame out itself, before the
 * frame is painted. Run from the frame callback, its first read made the browser lay the page out there and then: on a
 * first open the whole page's first layout (140–190ms at 6x CPU on a phone), and on a list page the rows' first layout
 * when they arrive together with the bar's stamp and chips (170–250ms at 4–6x CPU, accounts and usage pages) — layout
 * the browser does in that frame anyway, done inside the header. Now the frame callback starts a ResizeObserver on
 * <html> (layoutProbe), and a new observation is reported after that frame's layout: there the reads cost nothing, and
 * the levels the fit changes are laid out again before the paint, so the frame shown is the fitted one, as before.
 * <html>, the shallowest element, so that what the fit changes under it still reaches its own observers in that frame
 * (a report on something no deeper than the report being run is held back: "ResizeObserver loop completed with
 * undelivered notifications"); for that reason too the probe starts only from a frame callback, never inside another
 * observer's report, and a fit run there leaves the bars' height alone (fit). A frame whose layout does not report it:
 * the fit runs in the next frame's callback. Without ResizeObserver (tests), in the frame callback, as before.
 */
let checkTimer: ReturnType<typeof setTimeout> | undefined
let checkFrame = 0
let layoutProbe: ResizeObserver | null = null
/** The probe watches <html>: its report, after this frame's layout, runs the full fit */
let probing = false
function stopProbe() {
  probing = false
  layoutProbe?.unobserve(document.documentElement)
}
function armFit() {
  fitFrame = 0
  if (!layoutProbe) return void fit()
  probing = true
  layoutProbe.observe(document.documentElement)
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0
    if (!probing) return
    stopProbe()
    void fit()
  })
}
function onLayoutProbe() {
  if (!probing) return
  stopProbe()
  if (fitFrame) cancelAnimationFrame(fitFrame)
  fitFrame = 0
  void fit(true)
}
const fitSoon = (full: unknown = true) => {
  fitFull = fitFull || full !== false
  if (fitFull) {
    if (!fitFrame && !probing) fitFrame = requestAnimationFrame(armFit)
    return
  }
  if (fitFrame || probing || checkFrame || checkTimer !== undefined) return
  checkFrame = requestAnimationFrame(() => {
    checkFrame = 0
    checkTimer = setTimeout(() => {
      checkTimer = undefined
      if (!fitFrame && !probing) void fit()
    }, 0)
  })
}
// Each part on its own (sources compared one by one): one getter returning a new array fired on every update of the
// page's bar, the same stamp and refresh handed again on each reload of a list page, and refitted it from scratch (F1).
watch(
  [() => title.value, () => state.stamp?.label, () => state.stamp?.tone, () => !!state.stamp, () => !!state.refresh, () => state.slots.scope, () => state.slots.filters, () => state.slots.actions],
  () => fitSoon(true)
)
watch(
  [() => state.stamp?.time, () => state.revision],
  () => fitSoon(false)
)

/** Esc clears the selection only once nothing is open over the page: the first Esc is the top layer's (a dialog opened
 *  from the bulk bar, a menu, a drawer), whichever registered its key handler first. */
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.isComposing || !state.bulk || e.defaultPrevented || barOpen.value || anyOverlayOpen() || !state.onBulkClear) return
  state.onBulkClear()
}

let resizeObserver: ResizeObserver | null = null
let chipObserver: MutationObserver | null = null

/* ---- The bars' real height (one row, or two with the title row) for the layout that sizes pages under them
   (--bars-h: app.css --shell-top, ShellFrame's .app-main, shellLayout.ts). Round 20 (p2 §4): written only when it is
   not one row, and only when it changes — every reader takes one row (--bar-h) without it — and on the page's <main>,
   where every reader is, not on <html>: a custom property there restyled the whole document (45–59ms at 6x CPU on a
   phone, on every first open), the sidebar and the bars included. ---- */
let barsObserver: ResizeObserver | null = null
/** What --bars-h holds ('': not written) and where */
let barsH = ''
let barsHost: HTMLElement | null = null
/** The readers' column: the <main> beside the bars (ShellFrame); standing alone (a test), the document. */
function readersHost(): HTMLElement {
  return barsRef.value?.parentElement?.querySelector<HTMLElement>(':scope > .app-main') ?? document.documentElement
}
function publishBarsHeight() {
  const bars = barsRef.value
  const h = bars?.offsetHeight ?? 0
  const row = bars ? parseFloat(getComputedStyle(bars).getPropertyValue('--bar-h')) : NaN
  const next = h > 0 && !(Number.isFinite(row) && h === Math.round(row)) ? `${h}px` : ''
  const host = next ? readersHost() : barsHost
  if (next === barsH && host === barsHost) return
  if (barsHost && barsHost !== host) barsHost.style.removeProperty('--bars-h')
  barsH = next
  barsHost = next ? host : null
  if (next && host) host.style.setProperty('--bars-h', next)
  else host?.style.removeProperty('--bars-h')
  window.dispatchEvent(new Event(RELAYOUT_EVENT))
}

/** Web fonts change the title's and the chips' widths without changing the bar's size: fit again once they are in.
 *  (Round 20: their loadingdone event, not document.fonts.ready, which lays the page out on the spot when it is read.) */
const onFontsLoaded = () => fitSoon()

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') layoutProbe = new ResizeObserver(onLayoutProbe)
  if (typeof ResizeObserver !== 'undefined' && barsRef.value) {
    barsObserver = new ResizeObserver(publishBarsHeight)
    barsObserver.observe(barsRef.value)
  }
  if (typeof ResizeObserver !== 'undefined' && cbarRef.value) {
    resizeObserver = new ResizeObserver(fitSoon)
    resizeObserver.observe(cbarRef.value)
  }
  // A chip added or removed changes what the bar has to hold without changing the bar's own size.
  if (typeof MutationObserver !== 'undefined' && targets.filters.value) {
    chipObserver = new MutationObserver(() => {
      if (!fitting) fitSoon()
    })
    chipObserver.observe(targets.filters.value, { childList: true, subtree: true, characterData: true })
  }
  document.addEventListener('keydown', onKeydown)
  fitSoon()
  document.fonts?.addEventListener?.('loadingdone', onFontsLoaded)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  chipObserver?.disconnect()
  barsObserver?.disconnect()
  layoutProbe?.disconnect()
  probing = false
  barsHost?.style.removeProperty('--bars-h')
  document.fonts?.removeEventListener?.('loadingdone', onFontsLoaded)
  document.removeEventListener('keydown', onKeydown)
  document.removeEventListener('pointerdown', onOutside, true)
  window.removeEventListener('scroll', onScroll)
  if (fitFrame) cancelAnimationFrame(fitFrame)
  if (checkFrame) cancelAnimationFrame(checkFrame)
  clearTimeout(checkTimer)
})
</script>

<style scoped>
/* Touch (pointer: coarse, mobile list plan): the bar's tools are 40px to hit and 8px apart, the account button too (its
   28px avatar stays as it is inside; round 11 A0 M-07: it was 36×34 beside 40×40); the account menu's items 40px high
   and 8px apart. A mouse keeps them as they are. */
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
