import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
  useBatchImageAccess: () => ({ canUseBatchImage: ref(false), batchImageEntryShown: ref(false), refreshBatchImageAccess: vi.fn() })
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
      matches: !query.includes('min-width') && !query.includes('max-width: 820px'),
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
      const aside = asideOf(wrapper)
      expect(aside.getAttribute('role')).toBe('dialog')
      expect(aside.getAttribute('aria-modal')).toBe('true')
      expect(aside.querySelector('.m-grab')).not.toBeNull()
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

/** A viewport whose width can change while mounted: every (min-width: Npx) query answers for it and hears the change. */
function liveViewport(start: number) {
  let width = start
  const lists: Array<{ mql: MediaQueryList; fns: Set<(e: { matches: boolean; media: string }) => void> }> = []
  const real = window.matchMedia
  window.matchMedia = ((query: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? 0)
    // the shell's own query: not all and (max-width: N) — wider than N
    const notMax = /^not all and \(max-width:\s*([\d.]+)px\)$/.exec(query)
    const fns = new Set<(e: { matches: boolean; media: string }) => void>()
    const mql = {
      media: query,
      get matches() {
        return notMax ? width > Number(notMax[1]) : width >= min
      },
      onchange: null,
      addListener: (fn: never) => fns.add(fn),
      removeListener: (fn: never) => fns.delete(fn),
      addEventListener: (_: string, fn: never) => fns.add(fn),
      removeEventListener: (_: string, fn: never) => fns.delete(fn),
      dispatchEvent: () => true
    } as unknown as MediaQueryList
    lists.push({ mql, fns })
    return mql
  }) as typeof window.matchMedia
  return {
    resize(next: number) {
      width = next
      for (const { mql, fns } of lists) fns.forEach((fn) => fn({ matches: mql.matches, media: mql.media }))
    },
    restore: () => (window.matchMedia = real)
  }
}
/** The sidebar wherever it is (in place, or moved to the body on a phone). */
const asideOf = (wrapper: { find: (s: string) => { exists: () => boolean; element: Element } }) =>
  (wrapper.find('aside.sidebar').exists() ? wrapper.find('aside.sidebar').element : document.querySelector('aside.sidebar')) as HTMLElement

// Review 2D-6: a sidebar folded on the desktop kept its groups shut in the phone's "all" sheet.
describe('AppSidebar folded on the desktop, then on a phone', () => {
  beforeEach(() => {
    getMeAccessMock.mockReset()
    routeState.path = '/admin/dashboard'
  })

  it("opens a group in the phone's sheet, and the desktop finds its folded choice as it left it", async () => {
    const view = liveViewport(1440)
    try {
      const wrapper = setup('admin')
      ;(stores.app as { sidebarCollapsed: boolean }).sidebarCollapsed = true
      await flushPromises()
      const group = () => Array.from(asideOf(wrapper).querySelectorAll<HTMLButtonElement>('button.nav-link')).find((b) => b.textContent?.includes('nav.channelManagement'))!
      const sublinks = () => Array.from(asideOf(wrapper).querySelectorAll('.nav__sub a')).map((a) => a.getAttribute('href'))
      // folded on the desktop: the group's children stay hidden and a click does nothing
      group().click()
      await flushPromises()
      expect(sublinks()).toEqual([])

      // down to a phone, the "all" sheet open: the group opens
      view.resize(390)
      ;(stores.app as { mobileOpen: boolean }).mobileOpen = true
      await flushPromises()
      expect(group().getAttribute('title')).toBeNull()
      group().click()
      await flushPromises()
      expect(sublinks()).toEqual(['/admin/channels/pricing', '/admin/channels/monitor'])

      // back to the desktop: still folded, the choice untouched
      ;(stores.app as { mobileOpen: boolean }).mobileOpen = false
      view.resize(1440)
      await flushPromises()
      expect((stores.app as { sidebarCollapsed: boolean }).sidebarCollapsed).toBe(true)
      expect(stores.app!.toggleSidebar).not.toHaveBeenCalled()
      expect(sublinks()).toEqual([])
      expect(group().getAttribute('title')).toBe('nav.channelManagement')
      wrapper.unmount()
    } finally {
      view.restore()
    }
  })
})

// Review 2D-13: the tab bar, the sheet and its mist took the root's default light whatever the page's metric.
describe("AppSidebar on a phone takes the page's metric light", () => {
  it('writes the normalised metric on the tab bar, the sheet and the mist as it changes', async () => {
    const view = liveViewport(390)
    const { effectScope } = await import('vue')
    const { useShellMetric } = await import('@/composables/useShellMetric')
    const metric = ref('tokens')
    const scope = effectScope()
    scope.run(() => useShellMetric(metric))
    try {
      routeState.path = '/admin/dashboard'
      const wrapper = setup('admin')
      ;(stores.app as { mobileOpen: boolean }).mobileOpen = true
      await flushPromises()
      const read = () => [
        wrapper.get('.m-tabbar').attributes('data-metric'),
        asideOf(wrapper).getAttribute('data-metric'),
        (wrapper.find('.sidebar-scrim').exists() ? wrapper.find('.sidebar-scrim').element : document.querySelector('.sidebar-scrim'))?.getAttribute('data-metric')
      ]
      expect(read()).toEqual(['token', 'token', 'token'])
      metric.value = 'actual_cost'
      await flushPromises()
      expect(read()).toEqual(['cost', 'cost', 'cost'])
      metric.value = 'cache'
      await flushPromises()
      expect(read()).toEqual(['cache', 'cache', 'cache'])
      wrapper.unmount()
    } finally {
      scope.stop()
      view.restore()
    }
  })
})

// Review 2D-5: under the dock the tab bar was only faded out and moved; its links stayed in the tab order.
describe('AppSidebar on a phone under the bulk dock', () => {
  it('makes the tab bar inert while the dock is up', async () => {
    const view = liveViewport(390)
    const { createShellBar, SHELL_BAR_KEY } = await import('../shellBar')
    const bar = createShellBar()
    try {
      routeState.path = '/admin/accounts'
      getActivePinia()!.state.value.auth = { user: { id: 5, role: 'admin' }, runMode: 'standard' }
      const wrapper = setup('admin')
      await flushPromises()
      wrapper.unmount()
      const again = mount(AppSidebar, {
        global: { plugins: [getActivePinia()!], provide: { [SHELL_BAR_KEY as symbol]: bar }, stubs: { RouterLink: RouterLinkStub, Icon: true } }
      })
      await flushPromises()
      expect(again.get('.m-tabbar').attributes('inert')).toBeUndefined()
      bar.state.bulk = true
      await flushPromises()
      expect(again.get('.m-tabbar').attributes('inert')).toBeDefined()
      bar.state.bulk = false
      await flushPromises()
      expect(again.get('.m-tabbar').attributes('inert')).toBeUndefined()
      again.unmount()
    } finally {
      view.restore()
    }
  })
})

// Review 2D-3: the "all" sheet said aria-modal but was a sub-layer: the page behind it still took focus and scrolled.
describe('AppSidebar on a phone: the "all" sheet is a modal layer', () => {
  // As in a browser: `inert` reflects the attribute (jsdom has no such property)
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'inert', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('inert')
      },
      set(this: HTMLElement, on: boolean) {
        if (on) this.setAttribute('inert', '')
        else this.removeAttribute('inert')
      }
    })
  })
  afterAll(() => {
    delete (HTMLElement.prototype as { inert?: boolean }).inert
  })
  it('moves out of #app, makes it inert, locks scrolling, keeps Tab inside, and gives focus back to "all" on Esc', async () => {
    const view = liveViewport(390)
    const app = document.body.appendChild(document.createElement('div'))
    app.id = 'app'
    try {
      routeState.path = '/admin/dashboard'
      const wrapper = (() => {
        const w = setup('admin')
        w.unmount()
        return mount(AppSidebar, { attachTo: app, global: { plugins: [getActivePinia()!], stubs: { RouterLink: RouterLinkStub, Icon: true } } })
      })()
      ;(stores.app!.setMobileOpen as ReturnType<typeof vi.fn>).mockImplementation((v: boolean) => ((stores.app as { mobileOpen: boolean }).mobileOpen = v))
      await flushPromises()
      const all = app.querySelector<HTMLElement>('[data-tab="__all"]')!
      expect(all.getAttribute('aria-controls')).toBe(asideOf(wrapper).id)
      all.focus()
      all.click()
      await flushPromises()
      const aside = asideOf(wrapper)
      expect(app.contains(aside)).toBe(false)
      expect(aside.parentElement).toBe(document.body)
      expect(app.inert).toBe(true)
      expect(document.body.classList.contains('modal-open')).toBe(true)
      expect(document.activeElement).toBe(aside.querySelector('.nav-link.is-active'))

      // Tab from the last control comes round to the first: the grab
      const stops = Array.from(aside.querySelectorAll<HTMLElement>('button, [href]'))
      stops[stops.length - 1].focus()
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      stops[stops.length - 1].dispatchEvent(tab)
      expect(tab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(aside.querySelector('.m-grab'))

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await flushPromises()
      expect((stores.app as { mobileOpen: boolean }).mobileOpen).toBe(false)
      expect(app.inert).toBe(false)
      expect(document.body.classList.contains('modal-open')).toBe(false)
      expect(document.activeElement).toBe(all)
      wrapper.unmount()
    } finally {
      view.restore()
      app.remove()
    }
  })

  it('a tap on its mist closes it, focus back on "all"', async () => {
    const view = liveViewport(390)
    const app = document.body.appendChild(document.createElement('div'))
    app.id = 'app'
    try {
      routeState.path = '/admin/dashboard'
      setup('admin').unmount()
      const wrapper = mount(AppSidebar, { attachTo: app, global: { plugins: [getActivePinia()!], stubs: { RouterLink: RouterLinkStub, Icon: true } } })
      ;(stores.app!.setMobileOpen as ReturnType<typeof vi.fn>).mockImplementation((v: boolean) => ((stores.app as { mobileOpen: boolean }).mobileOpen = v))
      await flushPromises()
      const all = app.querySelector<HTMLElement>('[data-tab="__all"]')!
      all.click()
      await flushPromises()
      const scrim = document.querySelector<HTMLElement>('.sidebar-scrim')!
      expect(app.contains(scrim)).toBe(false)
      scrim.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      scrim.click()
      await flushPromises()
      expect(app.inert).toBe(false)
      expect(document.activeElement).toBe(all)
      wrapper.unmount()
    } finally {
      view.restore()
      app.remove()
    }
  })
})
