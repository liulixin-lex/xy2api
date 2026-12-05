<template>
  <!-- A phone: the "all" sheet is a modal layer, on body (the page behind it, #app, is made inert) -->
  <Teleport to="body" :disabled="!phone">
  <aside
    :id="sheetId"
    ref="asideRef"
    class="sidebar"
    :class="{ 'is-mobile-open': mobileOpen }"
    :data-metric="(phone && shellMetric) || undefined"
    :aria-label="t('nav.mainNavigation')"
    :inert="drawerClosed || undefined"
    :role="sheetOpen ? 'dialog' : undefined"
    :aria-modal="sheetOpen ? 'true' : undefined"
    @keydown.tab="onSheetTab"
  >
    <!-- The sidebar's background on the desktop: a layer of its own, so a fold can scale it (AppLayout / sidebarSlide). -->
    <span class="sidebar__panel" aria-hidden="true"></span>
    <!-- A phone: the sidebar is the "all" sheet; its grab closes it, or pull it down (from the grab or the head) -->
    <UiSheetGrab v-if="phone" :sheet="asideRef" :handles="[headRef]" :enabled="sheetOpen" @close="closeMobile" />
    <div ref="headRef" class="sidebar__head sidebar-header">
      <router-link :to="homePath" class="sidebar-logo logo-mark" :aria-label="siteName" @click="handleMenuItemClick(homePath)">
        <img v-if="settingsLoaded" :src="siteLogo || '/logo.svg'" alt="" class="sidebar-logo__img" />
      </router-link>
      <div class="sidebar-brand brand" :aria-hidden="folded ? 'true' : 'false'">
        <router-link :to="homePath" class="brand__name" @click="handleMenuItemClick(homePath)">
          {{ brandName.lead }}<em v-if="brandName.accent">{{ brandName.accent }}</em>
        </router-link>
        <VersionBadge :version="siteVersion" />
      </div>
    </div>
    <PhoneNavTools v-if="phone" @navigate="closeMobile" />

    <nav ref="sidebarNavRef" class="sidebar__nav sidebar-nav">
      <!-- Admin View: Admin menu first, then personal menu -->
      <template v-if="canAccessAdmin">
        <ul class="nav sidebar-section">
          <li v-for="item in adminNavItems" :key="item.path">
            <!-- Collapsible group (has children) -->
            <template v-if="item.children?.length">
              <button
                type="button"
                class="nav-link"
                :class="{ 'is-active': isGroupActive(item) && (!isGroupExpanded(item) || folded) }"
                :aria-expanded="isGroupExpanded(item) ? 'true' : 'false'"
                :title="folded ? item.label : undefined"
                @click="handleGroupClick(item)"
              >
                <component :is="item.icon" class="ic" />
                <span class="nav-link__label">{{ item.label }}</span>
                <ChevronDownIcon class="nav-link__caret" />
              </button>
              <ul v-if="!folded && isGroupExpanded(item)" class="nav__sub sidebar-sublist">
                <li v-for="child in item.children" :key="child.path">
                  <router-link
                    :to="child.path"
                    class="nav-link nav-link--sub sidebar-sublink"
                    :class="{ 'is-active': route.path === child.path }"
                    :aria-current="route.path === child.path ? 'page' : undefined"
                    @click="handleMenuItemClick(child.path)"
                  >
                    <span class="nav-link__label">{{ child.label }}</span>
                  </router-link>
                </li>
              </ul>
            </template>
            <!-- Normal item (no children) -->
            <router-link
              v-else
              :to="item.path"
              class="nav-link"
              :class="{ 'is-active': isActive(item.path) }"
              :aria-current="isActive(item.path) ? 'page' : undefined"
              :title="folded ? item.label : undefined"
              :id="
                item.path === '/admin/accounts'
                  ? 'sidebar-channel-manage'
                  : item.path === '/admin/groups'
                    ? 'sidebar-group-manage'
                    : item.path === '/admin/redeem'
                      ? 'sidebar-wallet'
                      : undefined
              "
              @click="handleMenuItemClick(item.path)"
            >
              <IsolatedSvg v-if="item.iconSvg" :svg="item.iconSvg" class="ic sidebar-svg-icon" />
              <component v-else :is="item.icon || GlobeIcon" class="ic" />
              <span class="nav-link__label">{{ item.label }}</span>
              <span v-if="item.badgeCount" class="nav-link__badge num">{{ item.badgeCount > 99 ? '99+' : item.badgeCount }}</span>
            </router-link>
          </li>
        </ul>

        <!-- Personal Section for Admin (hidden in simple mode) -->
        <div v-if="!authStore.isSimpleMode" class="sidebar-section">
          <div class="nav__section" :aria-hidden="folded ? 'true' : 'false'">
            <span class="nav__section-text">{{ t('nav.myAccount') }}</span>
          </div>
          <ul class="nav">
            <li v-for="item in personalNavItems" :key="item.path">
              <router-link
                :to="item.path"
                class="nav-link"
                :class="{ 'is-active': isActive(item.path) }"
                :aria-current="isActive(item.path) ? 'page' : undefined"
                :title="folded ? item.label : undefined"
                :data-tour="item.path === '/keys' ? 'sidebar-my-keys' : undefined"
                @click="handleMenuItemClick(item.path)"
              >
                <IsolatedSvg v-if="item.iconSvg" :svg="item.iconSvg" class="ic sidebar-svg-icon" />
                <component v-else :is="item.icon || GlobeIcon" class="ic" />
                <span class="nav-link__label">{{ item.label }}</span>
                <span v-if="item.badgeCount" class="nav-link__badge num">{{ item.badgeCount > 99 ? '99+' : item.badgeCount }}</span>
              </router-link>
            </li>
          </ul>
        </div>
      </template>

      <!-- Regular User View -->
      <ul v-else-if="!appStore.backendModeEnabled" class="nav sidebar-section">
        <li v-for="item in userNavItems" :key="item.path">
          <router-link
            :to="item.path"
            class="nav-link"
            :class="{ 'is-active': isActive(item.path) }"
            :aria-current="isActive(item.path) ? 'page' : undefined"
            :title="folded ? item.label : undefined"
            :data-tour="item.path === '/keys' ? 'sidebar-my-keys' : undefined"
            @click="handleMenuItemClick(item.path)"
          >
            <IsolatedSvg v-if="item.iconSvg" :svg="item.iconSvg" class="ic sidebar-svg-icon" />
            <component v-else :is="item.icon || GlobeIcon" class="ic" />
            <span class="nav-link__label">{{ item.label }}</span>
            <span v-if="item.badgeCount" class="nav-link__badge num">{{ item.badgeCount > 99 ? '99+' : item.badgeCount }}</span>
          </router-link>
        </li>
      </ul>
    </nav>

    <div class="sidebar__foot">
      <button type="button" class="nav-link" :title="folded ? themeLabel : undefined" @click="toggleTheme">
        <SunIcon v-if="isDark" class="ic" />
        <MoonIcon v-else class="ic" />
        <span class="nav-link__label">{{ themeLabel }}</span>
      </button>
      <button
        type="button"
        class="nav-link sidebar-collapse"
        :title="sidebarCollapsed ? t('nav.expand') : undefined"
        :aria-label="sidebarCollapsed ? t('nav.expand') : t('nav.collapse')"
        @click="toggleSidebar"
      >
        <ChevronDoubleLeftIcon v-if="!sidebarCollapsed" class="ic" />
        <ChevronDoubleRightIcon v-else class="ic" />
        <span class="nav-link__label">{{ sidebarCollapsed ? t('nav.expand') : t('nav.collapse') }}</span>
      </button>
    </div>
  </aside>

  <!-- Below 1024px the sidebar is a drawer: a light scrim closes it -->
  <transition name="fade">
    <div v-if="mobileOpen" class="sidebar-scrim" :data-metric="(phone && shellMetric) || undefined" @click="closeMobile" @wheel.prevent @touchmove.prevent></div>
  </transition>
  </Teleport>

  <!-- A phone: the four main pages and "all" along the bottom edge -->
  <!-- (under the bulk dock while accounts are selected: out of reach and out of the tab order too) -->
  <PhoneTabBar
    v-if="phone && phoneTabs.length"
    ref="tabBarRef"
    :items="phoneTabs"
    :controls="sheetId"
    :all-open="mobileOpen"
    :dot="unreadNotice"
    :inert="shellBar?.state.bulk || undefined"
    @all="toggleAll"
    @navigate="closeMobile"
  />
</template>

<script setup lang="ts">
/*
 * The redesign's sidebar (theme/shell.css, fx-space.css): one layer further back in the same light, no panel and no
 * rule on its edge. The current entry is ink with a 2px accent bar on its left. 248px, 72px folded; below 1024px a
 * drawer over the page. Entries, order, flags and permissions are unchanged (the script below).
 */
import { computed, defineAsyncComponent, h, inject, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useRootClass, ROOT_LAYER_OPEN } from '@/utils/rootClass'
import { useMediaQuery } from '@vueuse/core'
import { useAppearance } from '@/composables/useAppearance'
import { flattenNav, registerCommandEntries } from '@/composables/useCommandPalette'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAdminSettingsStore, useAppStore, useAuthStore, useOnboardingStore } from '@/stores'
import { useSupportBadges } from '@/features/support-chat/useSupportBadges'
import { useAdminAccessStore } from '@/stores/adminAccess'
import type { AdminModuleId } from '@/types/adminAccess'
import VersionBadge from '@/components/common/VersionBadge.vue'
import UiSheetGrab from '@/components/ui/UiSheetGrab.vue'
import PhoneTabBar, { type PhoneTab } from './PhoneTabBar.vue'
// Loaded only on a phone (the tools it holds pull in the language and announcement modules)
const PhoneNavTools = defineAsyncComponent(() => import('./PhoneNavTools.vue'))
import { usePhoneShell, useUnreadNotice } from './phoneShell'
import { SHELL_BAR_KEY } from './shellBar'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { useCurrentShellMetric } from '@/composables/useShellMetric'
import { trapTab } from '@/utils/overlayStack'
import Icon from '@/components/icons/Icon.vue'
import IsolatedSvg from '@/components/common/IsolatedSvg.vue'
import { sanitizeUrl } from '@/utils/url'
import { FeatureFlags, makeSidebarFlag } from '@/utils/featureFlags'
import { resolveSiteBillingMode } from '@/utils/siteBillingMode'
import { useBatchImageAccess } from '@/composables/useBatchImageAccess'
import { showManagementMCPMenu } from '@/utils/managementMcpAccess'

interface NavItem {
  path: string
  label: string
  icon: unknown
  iconSvg?: string
  hideInSimpleMode?: boolean
  children?: NavItem[]
  /**
   * When true, the parent item only toggles the expand/collapse state and
   * does NOT navigate to its `path`. The `path` is purely a stable key.
   */
  expandOnly?: boolean
  /**
   * 可选的功能开关 getter。返回 false 时菜单项被隐藏；返回 undefined/true 时显示。
   * 宽容策略（undefined → 显示）避免 public settings 未加载完成时菜单闪烁消失。
   * Getter 里访问的 reactive 来源（store / composable）会被 computed 自动追踪，
   * 开关切换时菜单自动更新。
   */
  featureFlag?: () => boolean | undefined
  /** Admin module that grants this entry (view level), or 'super_only'. */
  permission?: AdminModuleId | 'super_only'
  badgeCount?: number
}

// applyFeatureFlags 递归过滤掉 featureFlag() === false 的节点（含子节点）。
// 使用 `!== false` 宽容语义：undefined（设置未加载）或 true 都视为显示。
function applyFeatureFlags(items: NavItem[]): NavItem[] {
  const out: NavItem[] = []
  for (const item of items) {
    if (item.featureFlag && item.featureFlag() === false) continue
    if (item.children) {
      out.push({ ...item, children: applyFeatureFlags(item.children) })
    } else {
      out.push(item)
    }
  }
  return out
}

// applyPermissions keeps, for operators, only entries whose module is granted
// (view level). Fail closed: 'super_only' and a missing permission are
// dropped, and a group whose children are all dropped is dropped too.
function applyPermissions(items: NavItem[]): NavItem[] {
  if (isSuperAdmin.value) return items
  const out: NavItem[] = []
  for (const item of items) {
    if (item.children?.length) {
      const children = applyPermissions(item.children)
      if (children.length > 0) out.push({ ...item, children })
      continue
    }
    const permission = item.permission
    if (!permission || permission === 'super_only') continue
    if (!adminAccessStore.can(`${permission}:view`)) continue
    out.push(item)
  }
  return out
}

const { t } = useI18n()

const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const authStore = useAuthStore()
const onboardingStore = useOnboardingStore()
const adminSettingsStore = useAdminSettingsStore()
// Sidebar badges show ticket + chat totals.
const supportBadges = useSupportBadges()
const adminAccessStore = useAdminAccessStore()
const { batchImageEntryShown, refreshBatchImageAccess } = useBatchImageAccess()

const sidebarCollapsed = computed(() => appStore.sidebarCollapsed)
const mobileOpen = computed(() => appStore.mobileOpen)
// The phone's sidebar ("all") is a layer above the page (theme/phone.css).
useRootClass(ROOT_LAYER_OPEN, () => mobileOpen.value)
/** Below 1024px the sidebar is a drawer; closed, it is out of reach (inert, and hidden by the styles). */
const desktop = useMediaQuery('(min-width: 1024px)')
/** Folded is the desktop's state alone (AppLayout writes <html class="sidebar-collapsed"> from 1024px): below it the
 *  drawer and the phone's "all" sheet always show labels and groups, and the desktop's choice is kept for when it
 *  comes back. */
const folded = computed(() => desktop.value && sidebarCollapsed.value)
const drawerClosed = computed(() => !desktop.value && !mobileOpen.value)
/** A phone (≤820px): the sidebar is the "all" sheet over a bottom tab bar */
const phone = usePhoneShell()
const sheetOpen = computed(() => phone.value && mobileOpen.value)
/** The page's metric on a phone: the sheet's and the mist's light (they sit apart from the bars that carry it) */
const shellMetric = useCurrentShellMetric()
/** The floating bar's state (AppLayout's): the bulk dock covers the tab bar while it is up */
const shellBar = inject(SHELL_BAR_KEY, null)
const asideRef = ref<HTMLElement | null>(null)
const headRef = ref<HTMLElement | null>(null)
const unreadNotice = useUnreadNotice(phone)
const canAccessAdmin = computed(() => authStore.canAccessAdmin)
const isSuperAdmin = computed(() => authStore.isAdmin)
const sidebarNavRef = ref<HTMLElement | null>(null)
const { isDark, toggleTheme } = useAppearance()
const themeLabel = computed(() => (isDark.value ? t('nav.lightMode') : t('nav.darkMode')))

const homePath = computed(() =>
  canAccessAdmin.value ? (isSuperAdmin.value ? '/admin/dashboard' : adminAccessStore.adminHomePath) : '/dashboard'
)

// Per-group expand/collapse overrides. A group with no entry follows the
// automatic behavior (expanded while the active route is one of its children);
// a chevron click records the user's choice, which wins over the automatic
// state so an active group can still be collapsed manually.
const groupExpandOverrides = ref<Map<string, boolean>>(new Map())

// Site settings from appStore (cached, no flicker)
const siteName = computed(() => appStore.siteName)
/** A trailing "AI" in the site's name is set in the accent italic (as the prototype's brand). */
const brandName = computed(() => {
  const m = /^(.*\S)(\s?AI)$/.exec(siteName.value || '')
  return m ? { lead: m[1] + (m[2].startsWith(' ') ? ' ' : ''), accent: 'AI' } : { lead: siteName.value, accent: '' }
})
const siteLogo = computed(() => sanitizeUrl(appStore.siteLogo || '', { allowRelative: true, allowDataUrl: true }))
const siteVersion = computed(() => appStore.siteVersion)
const settingsLoaded = computed(() => appStore.publicSettingsLoaded)

// SVG Icon Components
const DashboardIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z'
        })
      ]
    )
}

const KeyIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1121.75 8.25z'
        })
      ]
    )
}

const BatchImageIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.25 2.25 0 00-1.906-1.059H9.554a2.25 2.25 0 00-1.906 1.059l-.821 1.316z'
        }),
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0zM18.75 10.5h.008v.008h-.008V10.5z'
        })
      ]
    )
}

const ChartIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z'
        })
      ]
    )
}

const GiftIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M21 11.25v8.25a1.5 1.5 0 01-1.5 1.5H5.25a1.5 1.5 0 01-1.5-1.5v-8.25M12 4.875A2.625 2.625 0 109.375 7.5H12m0-2.625V7.5m0-2.625A2.625 2.625 0 1114.625 7.5H12m0 0V21m-8.625-9.75h18c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125h-18c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z'
        })
      ]
    )
}

const UserIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z'
        })
      ]
    )
}

const UsersIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z'
        })
      ]
    )
}

const FolderIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z'
        })
      ]
    )
}

const ChannelIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M6.429 9.75L2.25 12l4.179 2.25m0-4.5l5.571 3 5.571-3m-11.142 0L2.25 7.5 12 2.25l9.75 5.25-4.179 2.25m0 0l4.179 2.25L12 17.25 2.25 12m15.321-2.25l4.179 2.25L12 17.25l-9.75-5.25'
        })
      ]
    )
}

const CreditCardIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z'
        })
      ]
    )
}

const RechargeSubscriptionIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'currentColor', viewBox: '0 0 1024 1024' },
      [
        h('path', {
          d: 'M512 992C247.3 992 32 776.7 32 512S247.3 32 512 32s480 215.3 480 480c0 84.4-22.2 167.4-64.2 240-8.9 15.3-28.4 20.6-43.7 11.7-15.3-8.8-20.5-28.4-11.7-43.7 36.4-62.9 55.6-134.8 55.6-208 0-229.4-186.6-416-416-416S96 282.6 96 512s186.6 416 416 416c17.7 0 32 14.3 32 32s-14.3 32-32 32z'
        }),
        h('path', {
          d: 'M640 512H384c-17.7 0-32-14.3-32-32s14.3-32 32-32h256c17.7 0 32 14.3 32 32s-14.3 32-32 32zM640 640H384c-17.7 0-32-14.3-32-32s14.3-32 32-32h256c17.7 0 32 14.3 32 32s-14.3 32-32 32z'
        }),
        h('path', {
          d: 'M512 480c-8.2 0-16.4-3.1-22.6-9.4l-128-128c-12.5-12.5-12.5-32.8 0-45.3s32.8-12.5 45.3 0l128 128c12.5 12.5 12.5 32.8 0 45.3-6.3 6.3-14.5 9.4-22.7 9.4z'
        }),
        h('path', {
          d: 'M512 480c-8.2 0-16.4-3.1-22.6-9.4-12.5-12.5-12.5-32.8 0-45.3l128-128c12.5-12.5 32.8-12.5 45.3 0s12.5 32.8 0 45.3l-128 128c-6.3 6.3-14.5 9.4-22.7 9.4z'
        }),
        h('path', {
          d: 'M512 736c-17.7 0-32-14.3-32-32V448c0-17.7 14.3-32 32-32s32 14.3 32 32v256c0 17.7-14.3 32-32 32zM896 992H512c-17.7 0-32-14.3-32-32s14.3-32 32-32h306.8l-73.4-73.4c-12.5-12.5-12.5-32.8 0-45.3s32.8-12.5 45.3 0l128 128c9.2 9.2 11.9 22.9 6.9 34.9S908.9 992 896 992z'
        })
      ]
    )
}

const GlobeIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418'
        })
      ]
    )
}

const ServerIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M5.25 14.25h13.5m-13.5 0a3 3 0 01-3-3m3 3a3 3 0 100 6h13.5a3 3 0 100-6m-16.5-3a3 3 0 013-3h13.5a3 3 0 013 3m-19.5 0a4.5 4.5 0 01.9-2.7L5.737 5.1a3.375 3.375 0 012.7-1.35h7.126c1.062 0 2.062.5 2.7 1.35l2.587 3.45a4.5 4.5 0 01.9 2.7m0 0a3 3 0 01-3 3m0 3h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008zm-3 6h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008z'
        })
      ]
    )
}

const PluginIcon = {
  render: () => h(Icon, { name: 'cube' })
}

const BellIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75V9a6 6 0 10-12 0v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0'
        })
      ]
    )
}

const TicketIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M16.5 6v.75m0 3v.75m0 3v.75m0 3V18m-9-5.25h5.25M7.5 15h3M3.375 5.25c-.621 0-1.125.504-1.125 1.125v3.026a2.999 2.999 0 010 5.198v3.026c0 .621.504 1.125 1.125 1.125h17.25c.621 0 1.125-.504 1.125-1.125v-3.026a2.999 2.999 0 010-5.198V6.375c0-.621-.504-1.125-1.125-1.125H3.375z'
        })
      ]
    )
}

const CogIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z'
        }),
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M15 12a3 3 0 11-6 0 3 3 0 016 0z'
        })
      ]
    )
}

const SunIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z'
        })
      ]
    )
}

const MoonIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z'
        })
      ]
    )
}

const ChevronDoubleLeftIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'm18.75 4.5-7.5 7.5 7.5 7.5m-6-15L5.25 12l7.5 7.5'
        })
      ]
    )
}

const OrderIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15a2.25 2.25 0 012.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25zM6.75 12h.008v.008H6.75V12zm0 3h.008v.008H6.75V15zm0 3h.008v.008H6.75V18z'
        })
      ]
    )
}

const OrderListIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z'
        })
      ]
    )
}

const ChevronDoubleRightIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'm5.25 4.5 7.5 7.5-7.5 7.5m6-15 7.5 7.5-7.5 7.5'
        })
      ]
    )
}

const SignalIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M9.348 14.651a3.75 3.75 0 010-5.303m5.304 0a3.75 3.75 0 010 5.303m-7.425 2.122a6.75 6.75 0 010-9.546m9.546 0a6.75 6.75 0 010 9.546M5.106 18.894c-3.808-3.807-3.808-9.98 0-13.788m13.788 0c3.808 3.807 3.808 9.98 0 13.788M12 12h.008v.008H12V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z'
        })
      ]
    )
}

const ShieldIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z'
        })
      ]
    )
}

const PriceTagIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M9.568 3H5.25A2.25 2.25 0 003 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 005.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 009.568 3z'
        }),
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'M6 6h.008v.008H6V6z'
        })
      ]
    )
}

const ChevronDownIcon = {
  render: () =>
    h(
      'svg',
      { fill: 'none', viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': '1.5' },
      [
        h('path', {
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          d: 'm19.5 8.25-7.5 7.5-7.5-7.5'
        })
      ]
    )
}

// Public-settings flags go through the registry in utils/featureFlags.ts,
// which handles the opt-in vs opt-out fallback when settings haven't loaded
// yet. Admin-only flags (not in public settings) stay inline below.
const flagChannelMonitor = makeSidebarFlag(FeatureFlags.channelMonitor)
const flagPayment = makeSidebarFlag(FeatureFlags.payment)
const flagAvailableChannels = makeSidebarFlag(FeatureFlags.availableChannels)
const flagSubscription = makeSidebarFlag(FeatureFlags.subscription)
const flagSupportTickets = makeSidebarFlag(FeatureFlags.supportTickets)
const flagMCP = () => showManagementMCPMenu(appStore.cachedPublicSettings, authStore.user?.role)

// 购买入口文案随站点计费模式切换：仅充值 → 「充值」，仅订阅 → 「订阅」，否则「充值/订阅」。
const purchaseNavLabel = computed(() => {
  switch (resolveSiteBillingMode(appStore.cachedPublicSettings)) {
    case 'recharge_only':
      return t('nav.recharge')
    case 'subscription_only':
      return t('nav.subscribe')
    default:
      return t('nav.buySubscription')
  }
})
const flagAffiliate = makeSidebarFlag(FeatureFlags.affiliate)
const flagRiskControl = makeSidebarFlag(FeatureFlags.riskControl)
const flagPluginManagement = makeSidebarFlag(FeatureFlags.pluginManagement)
const flagOpsMonitoring = () => adminSettingsStore.opsMonitoringEnabled
const flagAdminPayment = () => adminSettingsStore.paymentEnabled
// Round 20 (p2 §3.2 甲): until this user's answer is in, the one this browser last saw for them (useBatchImageAccess).
const flagBatchImageAccess = () => batchImageEntryShown.value

// buildSelfNavItems 构造用户自己的导航项（用户端主菜单和管理员的"我的账户"子菜单共享这组声明）。
// withDashboard=true 时包含仪表盘（用户端），false 时不含（管理员的个人区已经有独立仪表盘入口）。
//
// 条目顺序：密钥 → 用量 → 可用渠道 → 渠道状态 → 订阅/支付 → 兑换/资料。
// 可用渠道紧挨渠道状态之上，让用户"先看自己能用什么、再看对应状态"。
function buildSelfNavItems(withDashboard: boolean): NavItem[] {
  const items: NavItem[] = []
  if (withDashboard) {
    items.push({ path: '/dashboard', label: t('nav.dashboard'), icon: DashboardIcon })
  }
  items.push(
    { path: '/keys', label: t('nav.apiKeys'), icon: KeyIcon },
    { path: '/batch-image', label: t('nav.batchImage'), icon: BatchImageIcon, hideInSimpleMode: true, featureFlag: flagBatchImageAccess },
    { path: '/usage', label: t('nav.usage'), icon: ChartIcon, hideInSimpleMode: true },
    { path: '/available-channels', label: t('nav.availableChannels'), icon: ChannelIcon, hideInSimpleMode: true, featureFlag: flagAvailableChannels },
    { path: '/monitor', label: t('nav.channelStatus'), icon: SignalIcon, featureFlag: flagChannelMonitor },
    { path: '/subscriptions', label: t('nav.mySubscriptions'), icon: CreditCardIcon, hideInSimpleMode: true, featureFlag: flagSubscription },
    { path: '/purchase', label: purchaseNavLabel.value, icon: RechargeSubscriptionIcon, hideInSimpleMode: true, featureFlag: flagPayment },
    { path: '/orders', label: t('nav.myOrders'), icon: OrderListIcon, hideInSimpleMode: true, featureFlag: flagPayment },
    { path: '/redeem', label: t('nav.redeem'), icon: GiftIcon, hideInSimpleMode: true },
    { path: '/affiliate', label: t('nav.affiliate'), icon: UsersIcon, hideInSimpleMode: true, featureFlag: flagAffiliate },
    ...(withDashboard ? [{ path: '/support-tickets', label: t('nav.supportTickets'), icon: TicketIcon, featureFlag: flagSupportTickets, badgeCount: supportBadges.userBadge.value }] : []),
    { path: '/settings/mcp', label: t('managementMcp.title'), icon: KeyIcon, featureFlag: flagMCP },
    { path: '/profile', label: t('nav.profile'), icon: UserIcon },
    ...customMenuItemsForUser.value.map((item): NavItem => ({
      path: `/custom/${item.id}`,
      label: item.label,
      icon: null,
      iconSvg: item.icon_svg,
    })),
  )
  return items
}

// finalizeNav 合并三重过滤：featureFlag 过滤 + simple 模式过滤。
function finalizeNav(items: NavItem[]): NavItem[] {
  const visible = applyFeatureFlags(items)
  return authStore.isSimpleMode ? visible.filter(item => !item.hideInSimpleMode) : visible
}

// User navigation items (for regular users)
const userNavItems = computed((): NavItem[] => finalizeNav(buildSelfNavItems(true)))

// Personal navigation items (for admin's "My Account" section, without Dashboard).
// Admins access 可用渠道 from this section just like regular users — there is no
// separate admin entry, since the page is purely a user-facing view.
const personalNavItems = computed((): NavItem[] => finalizeNav(buildSelfNavItems(false)))

// Custom menu items filtered by visibility
const customMenuItemsForUser = computed(() => {
  const items = appStore.cachedPublicSettings?.custom_menu_items ?? []
  return items
    .filter((item) => item.visibility === 'user')
    .sort((a, b) => a.sort_order - b.sort_order)
})

const customMenuItemsForAdmin = computed(() => {
  return adminSettingsStore.customMenuItems
    .filter((item) => item.visibility === 'admin')
    .sort((a, b) => a.sort_order - b.sort_order)
})

// Admin navigation items
const adminNavItems = computed((): NavItem[] => {
  const baseItems: NavItem[] = [
    { path: '/admin/dashboard', label: t('nav.dashboard'), icon: DashboardIcon, permission: 'dashboard' },
    { path: '/admin/ops', label: t('nav.ops'), icon: ChartIcon, featureFlag: flagOpsMonitoring, permission: 'ops' },
    { path: '/admin/users', label: t('nav.users'), icon: UsersIcon, hideInSimpleMode: true, permission: 'users' },
    { path: '/admin/groups', label: t('nav.groups'), icon: FolderIcon, permission: 'groups' },
    {
      path: '/admin/channels',
      label: t('nav.channelManagement'),
      icon: ChannelIcon,
      hideInSimpleMode: true,
      expandOnly: true,
      children: [
        { path: '/admin/channels/pricing', label: t('nav.channelPricing'), icon: PriceTagIcon, permission: 'channels' },
        { path: '/admin/channels/monitor', label: t('nav.channelMonitor'), icon: SignalIcon, featureFlag: flagChannelMonitor, permission: 'channels' },
      ],
    },
    // 「仅充值」站点连管理端的「订阅管理」入口也一并收起（路由本身不拦截）。
    { path: '/admin/subscriptions', label: t('nav.subscriptions'), icon: CreditCardIcon, hideInSimpleMode: true, featureFlag: flagSubscription, permission: 'subscriptions' },
    { path: '/admin/accounts', label: t('nav.accounts'), icon: GlobeIcon, permission: 'accounts' },
    { path: '/admin/plugins', label: t('nav.plugins'), icon: PluginIcon, featureFlag: flagPluginManagement, permission: 'super_only' },
    { path: '/admin/announcements', label: t('nav.announcements'), icon: BellIcon, permission: 'announcements' },
    { path: '/admin/support-tickets', label: t('nav.supportTickets'), icon: TicketIcon, featureFlag: flagSupportTickets, permission: 'support_tickets', badgeCount: supportBadges.staffBadge.value },
    { path: '/admin/proxies', label: t('nav.proxies'), icon: ServerIcon, permission: 'proxies' },
    {
      path: '/admin/security-audit',
      label: t('nav.securityAudit'),
      icon: ShieldIcon,
      expandOnly: true,
      featureFlag: flagRiskControl,
      children: [
        { path: '/admin/risk-control', label: t('nav.contentModeration'), icon: ShieldIcon, permission: 'security_audit' },
        { path: '/admin/prompt-audit', label: t('nav.promptAudit'), icon: ShieldIcon, permission: 'security_audit' },
      ],
    },
    { path: '/admin/redeem', label: t('nav.redeemCodes'), icon: TicketIcon, hideInSimpleMode: true, permission: 'redeem_codes' },
    { path: '/admin/promo-codes', label: t('nav.promoCodes'), icon: GiftIcon, hideInSimpleMode: true, permission: 'promo_codes' },
    {
      path: '/admin/affiliates',
      label: t('nav.affiliateManagement'),
      icon: UsersIcon,
      hideInSimpleMode: true,
      expandOnly: true,
      featureFlag: flagAffiliate,
      children: [
        { path: '/admin/affiliates/invites', label: t('nav.affiliateInviteRecords'), icon: UsersIcon, permission: 'affiliates' },
        { path: '/admin/affiliates/rebates', label: t('nav.affiliateRebateRecords'), icon: OrderIcon, permission: 'affiliates' },
        { path: '/admin/affiliates/transfers', label: t('nav.affiliateTransferRecords'), icon: CreditCardIcon, permission: 'affiliates' },
      ],
    },
    {
      path: '/admin/orders',
      label: t('nav.orderManagement'),
      icon: OrderIcon,
      hideInSimpleMode: true,
      expandOnly: true,
      featureFlag: flagAdminPayment,
      children: [
        { path: '/admin/orders/dashboard', label: t('nav.paymentDashboard'), icon: ChartIcon, permission: 'orders' },
        { path: '/admin/orders', label: t('nav.orderManagement'), icon: OrderIcon, permission: 'orders' },
        { path: '/admin/orders/plans', label: t('nav.paymentPlans'), icon: CreditCardIcon, permission: 'orders' },
      ],
    },
    { path: '/admin/usage', label: t('nav.usage'), icon: ChartIcon, permission: 'usage' },
    { path: '/admin/audit-logs', label: t('nav.auditLogs'), icon: ShieldIcon, hideInSimpleMode: true, permission: 'audit_logs' }
  ]

  const visible = applyPermissions(applyFeatureFlags(baseItems))

  // Simple mode has no personal section, so keep the permitted MCP entry here.
  if (authStore.isSimpleMode && flagMCP()) {
    visible.push({ path: '/settings/mcp', label: t('managementMcp.title'), icon: KeyIcon })
  }

  // 简单模式下，在系统设置前插入 API密钥
  if (authStore.isSimpleMode) {
    const filtered = visible.filter(item => !item.hideInSimpleMode)
    filtered.push({ path: '/keys', label: t('nav.apiKeys'), icon: KeyIcon })
    // 系统设置与自定义管理菜单只对超级管理员显示
    if (isSuperAdmin.value) {
      filtered.push({ path: '/admin/settings', label: t('nav.settings'), icon: CogIcon, permission: 'super_only' })
      for (const cm of customMenuItemsForAdmin.value) {
        filtered.push({ path: `/custom/${cm.id}`, label: cm.label, icon: null, iconSvg: cm.icon_svg })
      }
    }
    return filtered
  }

  if (isSuperAdmin.value) {
    visible.push({ path: '/admin/settings', label: t('nav.settings'), icon: CogIcon, permission: 'super_only' })
    for (const cm of customMenuItemsForAdmin.value) {
      visible.push({ path: `/custom/${cm.id}`, label: cm.label, icon: null, iconSvg: cm.icon_svg })
    }
  }
  return visible
})

// 命令面板（Ctrl/⌘K）的页面清单直接取侧栏当前可见的菜单，权限与功能开关只维护一处
registerCommandEntries(() => {
  if (canAccessAdmin.value) {
    const list = flattenNav(adminNavItems.value)
    if (!authStore.isSimpleMode) {
      const seen = new Set(list.map((entry) => entry.path))
      list.push(...flattenNav(personalNavItems.value, t('nav.myAccount')).filter((entry) => !seen.has(entry.path)))
    }
    return list
  }
  return appStore.backendModeEnabled ? [] : flattenNav(userNavItems.value)
})

function toggleSidebar() {
  appStore.toggleSidebar()
}

/* ---- A phone: the bottom tab bar and the "all" sheet ---- */
/** The four pages on the tab bar, in order of preference: an admin's core pages, a user's everyday ones. Entries the
 *  menu does not show (a permission, a flag) are skipped and the next one in the menu takes the place. */
const PHONE_ADMIN_TABS = ['/admin/dashboard', '/admin/ops', '/admin/accounts', '/admin/usage']
const PHONE_USER_TABS = ['/dashboard', '/keys', '/usage', '/purchase', '/subscriptions', '/redeem', '/profile']
const leaves = (items: NavItem[]) => items.flatMap((it) => (it.children?.length ? it.children : it.expandOnly ? [] : [it]))
const phoneTabs = computed<PhoneTab[]>(() => {
  const all = canAccessAdmin.value ? leaves(adminNavItems.value) : appStore.backendModeEnabled ? [] : leaves(userNavItems.value)
  const preferred = canAccessAdmin.value ? PHONE_ADMIN_TABS : PHONE_USER_TABS
  const picked = preferred.map((p) => all.find((it) => it.path === p)).filter((it): it is NavItem => !!it)
  for (const it of all) {
    if (picked.length >= 4) break
    if (!picked.includes(it)) picked.push(it)
  }
  return picked.slice(0, 4).map((it) => ({ path: it.path, label: it.label, icon: (it.icon || GlobeIcon) as PhoneTab['icon'], iconSvg: it.iconSvg }))
})

function toggleAll() {
  appStore.setMobileOpen(!mobileOpen.value)
}

/* The sheet is a modal layer (utils/overlayStack): open, the page behind is inert and does not scroll (only the sheet's
   list does), focus is on the current page's entry (so Tab starts there) and Tab stays inside; Esc closes it after a
   popover or dialog opened from it; closed, focus is back on "all". Its z-index is the stylesheet's (theme/phone.css:
   --z-drawer − 2), so the popovers and dialogs opened from it are drawn above it. A route change closes it. */
const SHEET_Z = 58
const sheetId = `app-sidebar-${useId()}`
const tabBarRef = ref<{ $el?: Element } | null>(null)
useOverlayLayer(sheetOpen, {
  root: asideRef,
  floor: SHEET_Z,
  initialFocus: () => asideRef.value?.querySelector<HTMLElement>('.nav-link.is-active') ?? asideRef.value?.querySelector<HTMLElement>('.nav-link'),
  onEscape: closeMobile,
  opener: () => allTab(),
  returnFocus: () => allTab()
})
function allTab() {
  return tabBarRef.value?.$el?.querySelector<HTMLElement>('[data-tab="__all"]') ?? null
}
function onSheetTab(e: KeyboardEvent) {
  if (sheetOpen.value) trapTab(e, asideRef.value)
}
watch(
  () => route.path,
  () => {
    if (phone.value && mobileOpen.value) appStore.setMobileOpen(false)
  }
)
// Back to the desktop with the sheet open: the drawer is not left open.
watch(phone, (p, was) => {
  if (was && !p && mobileOpen.value) appStore.setMobileOpen(false)
})

function closeMobile() {
  appStore.setMobileOpen(false)
}

function handleMenuItemClick(itemPath: string) {
  if (mobileOpen.value) {
    setTimeout(() => {
      appStore.setMobileOpen(false)
    }, 150)
  }

  // Map paths to tour selectors
  const pathToSelector: Record<string, string> = {
    '/admin/groups': '#sidebar-group-manage',
    '/admin/accounts': '#sidebar-channel-manage',
    '/keys': '[data-tour="sidebar-my-keys"]'
  }

  const selector = pathToSelector[itemPath]
  if (selector && onboardingStore.isCurrentStep(selector)) {
    onboardingStore.nextStep(500)
  }
}

function isActive(path: string): boolean {
  return route.path === path || route.path.startsWith(path + '/')
}

function isGroupActive(item: NavItem): boolean {
  if (!item.children) return false
  return item.children.some(child => route.path === child.path)
}

function isGroupExpanded(item: NavItem): boolean {
  const override = groupExpandOverrides.value.get(item.path)
  if (override !== undefined) return override
  return isGroupActive(item)
}

function toggleGroup(item: NavItem) {
  groupExpandOverrides.value.set(item.path, !isGroupExpanded(item))
}

/**
 * Click handler for collapsible parent items.
 * - When the desktop sidebar is folded: do nothing (children are not visible).
 * - When `expandOnly` is true: only toggle expand state.
 * - Otherwise (default, e.g. /admin/orders): navigate to the parent path
 *   (router-link semantics) and ensure the group is expanded.
 */
function handleGroupClick(item: NavItem) {
  if (folded.value) return
  if (item.expandOnly) {
    toggleGroup(item)
    return
  }
  // Push to path and ensure expanded
  if (route.path !== item.path) {
    router.push(item.path)
  }
  groupExpandOverrides.value.set(item.path, true)
}

// Fetch admin settings (for feature-gated nav items like Ops).
watch(
  canAccessAdmin,
  (v) => {
    if (v) {
      adminSettingsStore.fetch()
      if (!isSuperAdmin.value) void adminAccessStore.ensureLoaded()
    }
  },
  { immediate: true }
)

onMounted(() => {
  void refreshBatchImageAccess()
  if (canAccessAdmin.value) {
    adminSettingsStore.fetch()
  }
  // Restore sidebar scroll position after route change re-mounts the component
  if (appStore.sidebarScrollTop > 0 && sidebarNavRef.value) {
    void nextTick(() => {
      if (sidebarNavRef.value) {
        sidebarNavRef.value.scrollTop = appStore.sidebarScrollTop
      }
    })
  }
})

onBeforeUnmount(() => {
  if (sidebarNavRef.value) {
    appStore.sidebarScrollTop = sidebarNavRef.value.scrollTop
  }
})
</script>

<style scoped>
/* The sidebar's look is the redesign's shell (theme/shell.css, fx-space.css, app.css); only what is this component's own
   is here. */

/* The site's logo inside the neutral square: whole, never cropped */
.sidebar-logo__img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

/* Custom SVG icon in sidebar: constrain size without overriding uploaded SVG colors */
.sidebar-svg-icon {
  color: currentColor;
  display: block;
}

/* Touch (#96): every entry at least 40px tall; submenu links 8px from every neighbour, including the group button above
   and the next entry below. A press lands on the entry's own box (the shell's 3px reach above and below is a mouse
   nicety that would eat those 8px). Mouse sizes are unchanged. */
@media (pointer: coarse) {
  .nav-link {
    min-height: 40px;
  }

  .nav-link::after {
    top: 0;
    bottom: 0;
  }

  .sidebar-sublist {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 8px;
    padding-bottom: 8px;
  }

  .sidebar-sublink {
    min-height: 40px;
  }
}
</style>
