// Review 2D suggestion: a regular user's tab bar picks four of their own menu's entries (the flags and simple mode
// already filtered): with payment on dashboard, keys, usage and purchase; with it off the next visible entries take the
// place. Checked in both languages, with the real messages and the real RouterLink.
import { flushPromises, mount } from '@vue/test-utils'
import { getActivePinia } from 'pinia'
import { defineComponent, h, reactive, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import zh from '@/i18n/locales/zh'
import en from '@/i18n/locales/en'

const stores = vi.hoisted(() => ({ auth: null as null | Record<string, unknown>, app: null as null | Record<string, unknown> }))

vi.mock('@/stores/announcements', () => ({ useAnnouncementStore: () => ({ unreadCount: 0 }) }))
vi.mock('@/components/layout/PhoneNavTools.vue', () => ({ __esModule: true, default: { name: 'PhoneNavTools', render: () => null } }))
vi.mock('@/stores', () => ({
  useAuthStore: () => stores.auth,
  useAppStore: () => stores.app,
  useAdminSettingsStore: () => ({ customMenuItems: [], fetch: vi.fn() }),
  useOnboardingStore: () => ({ isCurrentStep: () => false, nextStep: vi.fn() }),
  useSupportTicketStore: () => ({ userUnread: 0, adminPending: 0 }),
  useSupportChatStore: () => ({ userChatUnread: 0, adminChatWaiting: 0 })
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => stores.app }))
vi.mock('@/api/admin/access', () => ({ getMeAccess: vi.fn() }))
vi.mock('@/composables/useBatchImageAccess', () => ({ useBatchImageAccess: () => ({ canUseBatchImage: ref(false), batchImageEntryShown: ref(false), refreshBatchImageAccess: vi.fn() }) }))
vi.mock('@/components/common/VersionBadge.vue', () => ({ default: { name: 'VersionBadge', render: () => null } }))

import AppSidebar from '../AppSidebar.vue'

/** A phone: the shell's query (not all and (max-width: 820px)) and every min-width query answer no. */
function asPhone() {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }) as unknown as MediaQueryList)
}

const mounted: Array<{ unmount: () => void }> = []
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  vi.restoreAllMocks()
})

async function userTabs(locale: 'zh' | 'en', flags: { payment: boolean; subscription: boolean }) {
  asPhone()
  getActivePinia()!.state.value.auth = { user: { id: 9, role: 'user' }, runMode: 'standard' }
  stores.auth = reactive({ user: { id: 9, role: 'user' }, isAdmin: false, canAccessAdmin: false, isSimpleMode: false, isAuthenticated: true })
  stores.app = reactive({
    sidebarCollapsed: false,
    mobileOpen: false,
    backendModeEnabled: false,
    siteName: 'Test Site',
    siteLogo: '',
    siteVersion: '',
    publicSettingsLoaded: true,
    sidebarScrollTop: 0,
    cachedPublicSettings: { payment_enabled: flags.payment, subscription_enabled: flags.subscription, custom_menu_items: [] },
    toggleSidebar: vi.fn(),
    setMobileOpen: vi.fn()
  })
  const i18n = createI18n({ legacy: false, locale, fallbackLocale: 'en', messages: { zh, en } as never })
  const Page = defineComponent({ render: () => h('div') })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:all(.*)*', component: Page }] })
  await router.push('/dashboard')
  const w = mount(AppSidebar, { global: { plugins: [getActivePinia()!, i18n, router], stubs: { Icon: true } } })
  mounted.push(w)
  await flushPromises()
  return w.findAll('.m-tabbar .m-tab').map((tab) => [tab.attributes('data-tab'), tab.get('.m-tab__label').text()])
}

describe("a regular user's tab bar on a phone", () => {
  it('payment on: dashboard, keys, usage and purchase, then "all" (中文)', async () => {
    expect(await userTabs('zh', { payment: true, subscription: true })).toEqual([
      ['/dashboard', '仪表盘'],
      ['/keys', 'API 密钥'],
      ['/usage', '使用记录'],
      ['/purchase', '充值/订阅'],
      ['__all', '全部']
    ])
  })

  it('payment on: dashboard, keys, usage and purchase, then "all" (English)', async () => {
    expect(await userTabs('en', { payment: true, subscription: true })).toEqual([
      ['/dashboard', 'Dashboard'],
      ['/keys', 'API Keys'],
      ['/usage', 'Usage'],
      ['/purchase', 'Recharge / Subscription'],
      ['__all', 'All']
    ])
  })

  it('payment off: subscriptions takes the purchase place (中文 and English)', async () => {
    expect(await userTabs('zh', { payment: false, subscription: true })).toEqual([
      ['/dashboard', '仪表盘'],
      ['/keys', 'API 密钥'],
      ['/usage', '使用记录'],
      ['/subscriptions', '我的订阅'],
      ['__all', '全部']
    ])
    expect(await userTabs('en', { payment: false, subscription: true })).toEqual([
      ['/dashboard', 'Dashboard'],
      ['/keys', 'API Keys'],
      ['/usage', 'Usage'],
      ['/subscriptions', 'My Subscriptions'],
      ['__all', 'All']
    ])
  })

  it('payment and subscriptions off: redeem takes the place (中文 and English)', async () => {
    expect((await userTabs('zh', { payment: false, subscription: false })).map(([path]) => path)).toEqual(['/dashboard', '/keys', '/usage', '/redeem', '__all'])
    expect(await userTabs('en', { payment: false, subscription: false })).toEqual([
      ['/dashboard', 'Dashboard'],
      ['/keys', 'API Keys'],
      ['/usage', 'Usage'],
      ['/redeem', 'Redeem'],
      ['__all', 'All']
    ])
  })
})
