import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineComponent, h, nextTick, provide, reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createShellBar, SHELL_BAR_KEY } from '../shellBar'

/* Round 17, T1 (owner): the account button takes the reference header's avatar — a 30px rounded square (8px) in the
   brand blue with white initials, then the name over the role and a chevron; an uploaded picture fills the same square.
   A phone keeps the square alone. The name shows whole or not at all: when the page bar is short of room the name and
   the role give theirs (fit-who) before any page control loses a label. */

const stores = vi.hoisted(() => ({
  auth: null as null | Record<string, unknown>,
  app: null as null | Record<string, unknown>
}))
const route = vi.hoisted(() => ({ name: 'Accounts', path: '/admin/accounts', meta: { titleKey: 'nav.accounts', descriptionKey: 'nav.accountsDescription' } as Record<string, unknown>, params: {} }))

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string, values?: Record<string, unknown>) => (values ? `${key}:${JSON.stringify(values)}` : key) })
}))
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn() }), RouterLink: { props: ['to'], template: '<a><slot /></a>' } }))
vi.mock('@/stores', () => ({
  useAuthStore: () => stores.auth,
  useAppStore: () => stores.app,
  useOnboardingStore: () => ({ replay: vi.fn() }),
  useSubscriptionStore: () => ({ hasActiveSubscriptions: false })
}))
vi.mock('@/stores/adminSettings', () => ({ useAdminSettingsStore: () => ({ customMenuItems: [] }) }))
vi.mock('@/router/title', () => ({ resolveRouteMetaKeys: (r: { meta: Record<string, string> }) => ({ titleKey: r.meta.titleKey, descriptionKey: r.meta.descriptionKey }) }))
vi.mock('@/components/common/AnnouncementBell.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/common/SubscriptionProgressMini.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/common/LocaleSwitcher.vue', () => ({ default: { render: () => null } }))

import AppHeader from '../AppHeader.vue'
import PageBar from '../PageBar.vue'

const here = dirname(fileURLToPath(import.meta.url))
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const shell = strip(readFileSync(resolve(here, '../../../styles/theme/shell.css'), 'utf8'))
const rule = (selector: string) => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|\\n|\\}\\s*)${esc} \\{([^}]*)\\}`).exec(shell)?.[1] ?? ''
}

function setupStores(user: Record<string, unknown> = {}) {
  stores.auth = reactive({
    user: { id: 1, username: 'operator', email: 'op@example.com', role: 'admin', balance: 12.5, frozen_balance: 2, ...user },
    isAdmin: true,
    isSimpleMode: false,
    logout: vi.fn()
  })
  stores.app = reactive({ contactInfo: '', docUrl: '', cachedPublicSettings: {}, toggleMobileSidebar: vi.fn() })
}

function mountShell(page: () => ReturnType<typeof h> | null = () => null) {
  const Shell = defineComponent({
    setup() {
      provide(SHELL_BAR_KEY, createShellBar())
      return () => h('div', [h(AppHeader), h('main', [page()])])
    }
  })
  return mount(Shell, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: { template: '<a><slot /></a>' } } } })
}

/** A viewport where the phone shell is on: the desktop's min-width query answers no. */
function phoneViewport() {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: !/max-width:\s*820px/.test(query),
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
beforeEach(() => setupStores())
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('the account button (round 17, T1)', () => {
  it('shows the initials in the square, then the name over the role and a chevron', () => {
    const w = mountShell()
    mounted.push(w)
    const button = w.get('[data-test="open-user-menu"]')
    const square = button.get('[data-test="user-avatar"]')
    expect(square.classes()).toContain('avatar')
    expect(square.text()).toBe('OP')
    expect(button.get('[data-test="user-name"]').text()).toBe('operator')
    expect(button.get('[data-test="user-role"]').text()).toBe('admin.users.roles.admin')
    const parts = button.element.children
    expect([...parts].map((el) => el.className)).toEqual(['avatar avatar--latin', 'tool__who', 'tool__caret'])
    expect(button.get('.tool__caret').attributes('name')).toBe('chevronDown')
    // the menu's header reads the same role
    expect(button.classes()).toEqual(expect.arrayContaining(['tool', 'tool--avatar', 'header-hit']))
  })

  it('keeps the menu, its aria and the keyboard path; the name on screen is part of the button’s name', async () => {
    const w = mountShell()
    mounted.push(w)
    const button = w.get('[data-test="open-user-menu"]')
    expect(button.element.tagName).toBe('BUTTON')
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-haspopup')).toBe('menu')
    expect(button.attributes('aria-expanded')).toBe('false')
    const label = button.attributes('aria-label')!
    expect(label).toContain('operator')
    expect(label).toContain('admin.users.roles.admin')
    expect(label).toContain('common.userMenu')
    // the visible words are read once, through the label
    expect(button.get('.tool__who').attributes('aria-hidden')).toBe('true')
    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('aria-expanded')).toBe('true')
    const menu = document.body.querySelector('[data-test="user-menu"]')
    expect(menu).not.toBeNull()
    expect(menu!.textContent).toContain('admin.users.roles.admin')
  })

  it('sets Latin initials at 600 and Chinese ones at 500 (round 12 B)', () => {
    setupStores({ username: '张三丰' })
    const w = mountShell()
    mounted.push(w)
    const square = w.get('[data-test="user-avatar"]')
    expect(square.text()).toBe('张三')
    expect(square.classes()).not.toContain('avatar--latin')
    expect(w.get('[data-test="user-name"]').text()).toBe('张三丰')
  })

  it('fills the same square with an uploaded picture', () => {
    setupStores({ avatar_url: 'https://cdn.example.com/a.png' })
    const w = mountShell()
    mounted.push(w)
    const square = w.get('[data-test="user-avatar"]')
    const img = square.get('img.avatar__img')
    expect(img.attributes('src')).toBe('https://cdn.example.com/a.png')
    // decorative: the button's label names the account
    expect(img.attributes('alt')).toBe('')
    expect(square.text()).toBe('')
    expect(square.classes()).not.toContain('avatar--latin')
  })

  it('keeps the square alone on a phone', async () => {
    phoneViewport()
    const w = mountShell()
    mounted.push(w)
    await flushPromises()
    const button = w.get('[data-test="open-user-menu"]')
    expect(button.find('[data-test="user-avatar"]').exists()).toBe(true)
    expect(button.find('.tool__who').exists()).toBe(false)
    expect(button.find('.tool__caret').exists()).toBe(false)
    expect(button.attributes('aria-label')).toBe('common.userMenu')
  })

  // Round 19: the bar no longer wraps to a second row (fit-wrap is gone), so nothing gives the name back but room.
  it('folds the name and the role before any page control loses a label', async () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => (queueMicrotask(() => cb(0)), 1))
    const folded = () => !!document.querySelector('.tbar.fit-who')
    // The page bar fits once the account button keeps only its square.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cbar__main') ? (folded() ? 300 : 360) : 0
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cbar__main') ? 300 : 0
    })
    const w = mountShell(() => h(PageBar, { title: 'Accounts', stamp: '21:40', autoRefresh: false }))
    mounted.push(w)
    await flushPromises()
    await nextTick()
    const cbar = w.get('.cbar')
    expect(cbar.attributes('data-fit')).toBe('3')
    expect(cbar.classes()).toEqual(expect.arrayContaining(['fit-1', 'fit-2']))
    expect(cbar.classes()).not.toContain('fit-3')
    expect(w.get('.tbar').classes()).toContain('fit-who')
    raf.mockRestore()
  })
})

describe('the account button’s styles (round 17, T1)', () => {
  it('draws the square: 30px, 8px corners, the brand-blue gradient, white initials at 12px, a faint top light', () => {
    const square = rule('.avatar')
    expect(square).toMatch(/width: 30px; height: 30px; border-radius: 8px;/)
    expect(square).toMatch(/background: linear-gradient\(135deg, #4585e3, #2b63c6\);/)
    expect(square).toMatch(/color: #fff;/)
    expect(square).toMatch(/box-shadow: inset 0 1px 0 rgba\(255, 255, 255, \.18\);/)
    expect(square).toMatch(/font-size: 12px; font-weight: var\(--fw-strong\);/)
    expect(rule('.avatar--latin')).toMatch(/font-weight: var\(--fw-bold\);/)
    // the picture fills the square (app.css)
    const app = strip(readFileSync(resolve(here, '../../../styles/theme/app.css'), 'utf8'))
    expect(app).toMatch(/\.avatar \{ overflow: hidden; \}/)
    expect(app).toMatch(/\.avatar__img \{ width: 100%; height: 100%; object-fit: cover; \}/)
  })

  it('sets the name whole in 13px ink-1, the role in ink-3 under it, and folds both with the chevron', () => {
    // whole or not at all (the owner's rule since the round 12 review): never cut, it folds away with the role instead
    const name = rule('.tool__name')
    expect(name).not.toMatch(/text-overflow|overflow:|max-width/)
    expect(name).toMatch(/white-space: nowrap; font-size: var\(--fs-small\); font-weight: var\(--fw-strong\); color: var\(--ink-1\);/)
    const role = rule('.tool__role')
    expect(role).toMatch(/font-size: var\(--fs-micro\); color: var\(--ink-3\);/)
    expect(rule('.tool__who')).toMatch(/display: grid; min-width: 0;/)
    expect(rule('.tbar.fit-who .tool--avatar :is(.tool__who, .tool__caret)')).toMatch(/display: none;/)
    // the phone keeps its round hit area around the square (phone.css)
    const phone = strip(readFileSync(resolve(here, '../../../styles/theme/phone.css'), 'utf8'))
    expect(phone).toMatch(/\.tool--avatar \{ width: var\(--bar-h\); height: var\(--bar-h\); padding: 0;/)
  })
})
