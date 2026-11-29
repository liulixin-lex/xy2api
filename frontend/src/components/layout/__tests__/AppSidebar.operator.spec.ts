import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { getActivePinia } from 'pinia'
import { reactive, ref } from 'vue'
import type { MeAccess } from '@/types/adminAccess'
import { useAdminAccessStore } from '@/stores/adminAccess'
import { ADMIN_MODULE_IDS } from '@/types/adminAccess'

const { getMeAccessMock, commandEntries, routeState } = vi.hoisted(() => ({
  getMeAccessMock: vi.fn(),
  commandEntries: { getter: null as null | (() => Array<{ path: string }>) },
  routeState: { path: '/admin/channels/pricing' }
}))

const stores = vi.hoisted(() => ({
  auth: null as null | Record<string, unknown>,
  app: null as null | Record<string, unknown>,
  adminSettings: null as null | Record<string, unknown>
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))
// Loaded only in the phone shell: the unread dot's store and the "all" sheet's head (both reach the API client).
vi.mock('@/stores/announcements', () => ({ useAnnouncementStore: () => ({ unreadCount: 0 }) }))
vi.mock('@/components/layout/PhoneNavTools.vue', () => ({ __esModule: true, default: { name: 'PhoneNavTools', template: '<div class="m-navtools" />' } }))

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ push: vi.fn() })
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => stores.auth,
  useAppStore: () => stores.app,
  useAdminSettingsStore: () => stores.adminSettings,
  useOnboardingStore: () => ({ isCurrentStep: () => false, nextStep: vi.fn() }),
  useSupportTicketStore: () => ({ userUnread: 0, adminPending: 0 }),
  useSupportChatStore: () => ({ userChatUnread: 0, adminChatWaiting: 0 })
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => stores.app
}))

vi.mock('@/api/admin/access', () => ({
  getMeAccess: getMeAccessMock
}))

vi.mock('@/composables/useCommandPalette', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/composables/useCommandPalette')>()
  return {
    ...actual,
    registerCommandEntries: (getter: () => Array<{ path: string }>) => {
      commandEntries.getter = getter
    }
  }
})

vi.mock('@/composables/useBatchImageAccess', () => ({
  useBatchImageAccess: () => ({ canUseBatchImage: ref(false), refreshBatchImageAccess: vi.fn() })
}))

vi.mock('@/components/common/VersionBadge.vue', () => ({
  default: { name: 'VersionBadge', render: () => null }
}))

import AppSidebar from '../AppSidebar.vue'

const RouterLinkStub = {
  props: ['to'],
  template: '<a :href="to"><slot /></a>'
}

function setup(
  role: 'admin' | 'operator',
  options: { simple?: boolean; modules?: MeAccess['modules']; pendingAccess?: boolean; menuIcon?: string } = {}
) {
  const simple = options.simple ?? false
  getActivePinia()!.state.value.auth = { user: { id: 5, role }, runMode: simple ? 'simple' : 'standard' }
  stores.auth = reactive({
    user: { id: 5, role },
    isAdmin: role === 'admin',
    canAccessAdmin: true,
    isSimpleMode: simple,
    isAuthenticated: true
  })
  stores.app = reactive({
    sidebarCollapsed: false,
    mobileOpen: false,
    backendModeEnabled: false,
    siteName: 'Test Site',
    siteLogo: '',
    siteVersion: '',
    publicSettingsLoaded: true,
    sidebarScrollTop: 0,
    cachedPublicSettings: {
      plugin_management_enabled: true,
      risk_control_enabled: true,
      affiliate_enabled: true,
      payment_enabled: true,
      subscription_enabled: true,
      channel_monitor_enabled: true,
      custom_menu_items: []
    },
    toggleSidebar: vi.fn(),
    setMobileOpen: vi.fn()
  })
  stores.adminSettings = reactive({
    opsMonitoringEnabled: true,
    paymentEnabled: true,
    customMenuItems: [
      { id: 'tools', label: 'Admin Tools', visibility: 'admin', sort_order: 1, icon_svg: options.menuIcon ?? '', url: 'https://example.com' }
    ],
    fetch: vi.fn()
  })
  if (options.pendingAccess) {
    getMeAccessMock.mockReturnValue(new Promise(() => {}))
  } else {
    getMeAccessMock.mockResolvedValue({
      role,
      is_super_admin: role === 'admin',
      modules: options.modules ?? {},
      flags: [],
      custom_menu_items: []
    })
  }
  return mount(AppSidebar, {
    global: {
      plugins: [getActivePinia()!],
      stubs: { RouterLink: RouterLinkStub, Icon: true }
    }
  })
}

function adminSection(wrapper: ReturnType<typeof setup>) {
  return wrapper.findAll('.sidebar-section')[0]
}

function adminHrefs(wrapper: ReturnType<typeof setup>): string[] {
  return adminSection(wrapper)
    .findAll('a')
    .map((link) => link.attributes('href') ?? '')
}

function adminGroupLabels(wrapper: ReturnType<typeof setup>): string[] {
  return adminSection(wrapper)
    .findAll('button')
    .map((button) => button.text())
}

const allManage = Object.fromEntries(ADMIN_MODULE_IDS.map((id) => [id, 'manage'])) as MeAccess['modules']

describe('AppSidebar for operators', () => {
  beforeEach(() => {
    getMeAccessMock.mockReset()
    commandEntries.getter = null
    routeState.path = '/admin/channels/pricing'
  })

  it('reacts to MCP role access and menu switches in the sidebar and command palette', async () => {
    const wrapper = setup('operator')
    await flushPromises()
    const settings = { mcp_enabled: true, mcp_operator_enabled: false, mcp_operator_menu_visible: true }
    stores.app!.cachedPublicSettings = settings
    await flushPromises()
    expect(wrapper.find('a[href="/settings/mcp"]').exists()).toBe(false)
    stores.app!.cachedPublicSettings = { ...settings, mcp_operator_enabled: true }
    await flushPromises()
    expect(wrapper.find('a[href="/settings/mcp"]').exists()).toBe(true)
    expect(commandEntries.getter?.().some(item => item.path === '/settings/mcp')).toBe(true)
    stores.app!.cachedPublicSettings = { ...settings, mcp_operator_enabled: true, mcp_operator_menu_visible: false }
    await flushPromises()
    expect(wrapper.find('a[href="/settings/mcp"]').exists()).toBe(false)
    expect(commandEntries.getter?.().some(item => item.path === '/settings/mcp')).toBe(false)
  })

  it('keeps an enabled MCP menu visible in simple mode', async () => {
    const wrapper = setup('operator', { simple: true })
    stores.app!.cachedPublicSettings = { mcp_enabled: true, mcp_operator_enabled: true, mcp_operator_menu_visible: true }
    await flushPromises()
    expect(adminHrefs(wrapper)).toContain('/settings/mcp')
  })

  it('shows operators only permitted entries and drops empty groups', async () => {
    const wrapper = setup('operator', { modules: { dashboard: 'view', channels: 'view', usage: 'manage' } })
    await flushPromises()

    expect(adminHrefs(wrapper)).toEqual([
      '/admin/dashboard',
      '/admin/channels/pricing',
      '/admin/channels/monitor',
      '/admin/usage'
    ])
    // The channels group keeps its children; groups whose children are all
    // denied (security audit, affiliates, orders) are dropped.
    expect(adminGroupLabels(wrapper)).toEqual(['nav.channelManagement'])
    // The logo links to the operator home.
    expect(wrapper.find('.sidebar-logo').attributes('href')).toBe('/admin/dashboard')
  })

  it('shows nothing in the admin section until me/access has loaded', async () => {
    const wrapper = setup('operator', { pendingAccess: true })
    await flushPromises()

    expect(adminHrefs(wrapper)).toEqual([])
    expect(adminGroupLabels(wrapper)).toEqual([])
  })


  it.each(['view', 'manage'] as const)('shows ticket handling only to explicitly authorized %s operators', async level => {
    const wrapper = setup('operator', { modules: { support_tickets: level } })
    stores.app.cachedPublicSettings.support_ticket_enabled = true
    await flushPromises()
    expect(adminHrefs(wrapper)).toContain('/admin/support-tickets')
    expect(commandEntries.getter!().map(entry => entry.path)).toContain('/admin/support-tickets')
    stores.app.cachedPublicSettings.support_ticket_enabled = false
    await flushPromises()
    expect(adminHrefs(wrapper)).not.toContain('/admin/support-tickets')
    wrapper.unmount()
    useAdminAccessStore().reset()
    const old = setup('operator', { modules: { accounts: 'manage' } })
    stores.app.cachedPublicSettings.support_ticket_enabled = true
    await flushPromises()
    expect(adminHrefs(old)).not.toContain('/admin/support-tickets')
    old.unmount()
  })

  it('never shows settings, plugins or custom admin items to operators', async () => {
    const operator = setup('operator', { modules: allManage })
    await flushPromises()
    const operatorHrefs = adminHrefs(operator)
    expect(operatorHrefs).toContain('/admin/users')
    expect(operatorHrefs).not.toContain('/admin/settings')
    expect(operatorHrefs).not.toContain('/admin/plugins')
    expect(operatorHrefs).not.toContain('/custom/tools')
    const paletteOperator = commandEntries.getter!().map((entry) => entry.path)
    expect(paletteOperator).not.toContain('/admin/settings')
    expect(paletteOperator).not.toContain('/admin/plugins')
    expect(paletteOperator).not.toContain('/custom/tools')
    operator.unmount()

    const simpleOperator = setup('operator', { simple: true, modules: allManage })
    await flushPromises()
    const simpleHrefs = adminHrefs(simpleOperator)
    expect(simpleHrefs).toContain('/keys')
    expect(simpleHrefs).not.toContain('/admin/settings')
    expect(simpleHrefs).not.toContain('/custom/tools')
    simpleOperator.unmount()

    // A super admin still sees all three.
    const superAdmin = setup('admin')
    await flushPromises()
    const superHrefs = adminHrefs(superAdmin)
    expect(superHrefs).toContain('/admin/settings')
    expect(superHrefs).toContain('/admin/plugins')
    expect(superHrefs).toContain('/custom/tools')
  })
})

describe('AppSidebar custom menu icons', () => {
  // The icon configured on the live site: inlined with its <style>, that style recoloured every SVG on every page.
  const LIVE_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor">' +
    '<style>svg { color: #526071; } @media (prefers-color-scheme: dark) { svg { color: #d8e0ea; } }</style>' +
    '<path d="M12 6v12m6-6H6"/></svg>'

  it('draws an uploaded icon with its stylesheet inside its own shadow root', async () => {
    const wrapper = setup('admin', { menuIcon: LIVE_ICON })
    await flushPromises()
    const root = wrapper.get('a[href="/custom/tools"] .sidebar-svg-icon').element.shadowRoot!
    expect(root.querySelector('svg path')!.getAttribute('d')).toBe('M12 6v12m6-6H6')
    expect(root.querySelector('svg > style')!.textContent).toContain('#d8e0ea')
    expect(wrapper.find('style').exists()).toBe(false)
  })
})

// Review 1A-1: below 1024px a closed drawer must take no press nor focus, and the brand must stay inside the drawer.
describe('AppSidebar phone drawer', () => {
  const asPhone = () => {
    const real = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: !query.includes('min-width: 1024px'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    })) as unknown as typeof window.matchMedia
    return () => (window.matchMedia = real)
  }

  it('is inert while closed and reachable once opened', async () => {
    const restore = asPhone()
    try {
      const wrapper = setup('admin')
      await flushPromises()
      expect(wrapper.get('aside.sidebar').attributes('inert')).toBeDefined()
      ;(stores.app as { mobileOpen: boolean }).mobileOpen = true
      await flushPromises()
      expect(wrapper.get('aside.sidebar').attributes('inert')).toBeUndefined()
      wrapper.unmount()
    } finally {
      restore()
    }
  })

  it('is never inert beside the page from 1024px', async () => {
    const wrapper = setup('admin')
    await flushPromises()
    expect(wrapper.get('aside.sidebar').attributes('inert')).toBeUndefined()
    wrapper.unmount()
  })
})

describe('AppSidebar phone shell (820px and below)', () => {
  const asPhoneShell = () => {
    const real = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: !query.includes('min-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    })) as unknown as typeof window.matchMedia
    return () => (window.matchMedia = real)
  }
  const tabPaths = (wrapper: ReturnType<typeof setup>) =>
    wrapper.findAll('.m-tabbar [data-tab]').map((tab) => tab.attributes('data-tab'))

  beforeEach(() => {
    getMeAccessMock.mockReset()
    routeState.path = '/admin/dashboard'
  })

  it('puts the four core pages and "all" on the tab bar; "all" opens the sidebar as the sheet', async () => {
    const restore = asPhoneShell()
    try {
      const wrapper = setup('admin')
      await flushPromises()
      expect(tabPaths(wrapper)).toEqual(['/admin/dashboard', '/admin/ops', '/admin/accounts', '/admin/usage', '__all'])
      await wrapper.get('[data-tab="__all"]').trigger('click')
      expect(stores.app!.setMobileOpen).toHaveBeenCalledWith(true)
      ;(stores.app as { mobileOpen: boolean }).mobileOpen = true
      await flushPromises()
      const aside = wrapper.get('aside.sidebar')
      expect(aside.attributes('role')).toBe('dialog')
      expect(aside.attributes('aria-modal')).toBe('true')
      expect(aside.find('.m-grab').exists()).toBe(true)
      wrapper.unmount()
    } finally {
      restore()
    }
  })

  it('skips a core page the operator may not open and takes the next entry of the menu', async () => {
    const restore = asPhoneShell()
    try {
      const wrapper = setup('operator', { modules: { dashboard: 'view', accounts: 'view', usage: 'view', users: 'view' } })
      await flushPromises()
      expect(tabPaths(wrapper)).toEqual(['/admin/dashboard', '/admin/accounts', '/admin/usage', '/admin/users', '__all'])
      wrapper.unmount()
    } finally {
      restore()
    }
  })

  it('has no tab bar on the desktop', async () => {
    const wrapper = setup('admin')
    await flushPromises()
    expect(wrapper.find('.m-tabbar').exists()).toBe(false)
    wrapper.unmount()
  })
})
