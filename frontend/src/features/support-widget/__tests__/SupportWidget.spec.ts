import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive, ref } from 'vue'
import SupportWidget from '../SupportWidget.vue'
import { BUBBLE_STORAGE_KEY } from '../snapBubble'
import { SUPPORT_WIDGET_REOPEN_KEY } from '../supportWidgetVisibility'

const api = vi.hoisted(() => ({
  getMyChat: vi.fn(), listMyChatMessages: vi.fn(), sendMyChatMessage: vi.fn(), markMyChatRead: vi.fn(), fetchMyChatImage: vi.fn(),
  getAdminChatSummary: vi.fn(), listAdminChats: vi.fn(), getAdminChat: vi.fn(), listAdminChatMessages: vi.fn(),
}))
const state = vi.hoisted(() => ({
  auth: null as null | { isAuthenticated: boolean; canAccessAdmin: boolean; user: { id: number } | null },
  app: null as null | { contactInfo: string; sidebarCollapsed: boolean; sidebarLayouts: number; cachedPublicSettings: Record<string, unknown> },
  route: { fullPath: '/pricing?plan=pro', meta: { requiresAuth: false } as Record<string, unknown> },
  motion: { value: false } as { value: boolean },
}))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('vue-router', async () => ({
  ...(await vi.importActual<typeof import('vue-router')>('vue-router')),
  useRoute: () => state.route,
}))
vi.mock('@/api/supportChat', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/supportChat')>()), ...api }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => state.auth }))
// A real ref, reset in beforeEach, so components that read it reactively follow changes.
vi.mock('@/composables/useAppearance', () => ({ useAppearance: () => ({ motionReduced: state.motion }) }))
vi.mock('@/stores/app', () => ({ useAppStore: () => state.app }))

const stubs = {
  Icon: true,
  RouterLink: { props: ['to'], emits: ['click'], template: '<a :href="to" @click.prevent="$emit(\'click\', $event)"><slot /></a>' },
  SupportChatConversation: { props: ['active'], template: '<div data-testid="conversation-stub" :data-active="active" />' },
  SupportWidgetTickets: { props: ['active'], template: '<div data-testid="tickets-stub" />' },
  Transition: { template: '<slot />' },
}

function setAuth(authenticated: boolean) {
  state.auth = reactive({ isAuthenticated: authenticated, canAccessAdmin: false, user: authenticated ? { id: 5 } : null })
}

async function click(element: Element, detail: number) {
  element.dispatchEvent(new MouseEvent('click', { detail, bubbles: true, cancelable: true }))
  await flushPromises()
}

function mountWidget() {
  return mount(SupportWidget, { global: { stubs }, attachTo: document.body })
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  document.body.className = ''
  setAuth(false)
  state.route.meta = { requiresAuth: false }
  state.motion = ref(false)
  state.app = reactive({ contactInfo: '微信：xy2-support\nQQ 群：123', sidebarCollapsed: false, sidebarLayouts: 0, cachedPublicSettings: { support_chat_enabled: true, support_ticket_enabled: true } })
  api.getMyChat.mockResolvedValue({ chat: null, unread_count: 1, ticket_unread_count: 2, welcome: 'hi' })
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('support widget for guests', () => {
  it('shows the login prompt and never calls a support chat endpoint', async () => {
    vi.useFakeTimers()
    const wrapper = mountWidget()
    const bubble = wrapper.get('[data-testid="support-bubble"]')
    expect(bubble.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-testid="support-bubble-badge"]').exists()).toBe(false)
    await bubble.trigger('click')
    expect(bubble.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('[data-testid="support-guest-contact"]').text()).toContain('微信：xy2-support')
    expect(wrapper.find('[data-testid="support-panel-full"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="conversation-stub"]').exists()).toBe(false)

    const login = wrapper.get('[data-testid="support-guest-login"]')
    expect(login.attributes('href')).toBe(`/login?redirect=${encodeURIComponent('/pricing?plan=pro')}`)
    expect(wrapper.get('[data-testid="support-guest-register"]').attributes('href')).toBe('/register')
    await login.trigger('click')
    expect(sessionStorage.getItem(SUPPORT_WIDGET_REOPEN_KEY)).toBe('1')

    await vi.advanceTimersByTimeAsync(5 * 60_000)
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('support widget for users', () => {
  it('reopens after login, reads the summary and shows the combined badge', async () => {
    setAuth(true)
    sessionStorage.setItem(SUPPORT_WIDGET_REOPEN_KEY, '1')
    const wrapper = mountWidget()
    await flushPromises()
    expect(api.getMyChat).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem(SUPPORT_WIDGET_REOPEN_KEY)).toBeNull()
    expect(wrapper.get('[data-testid="support-panel"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="conversation-stub"]').attributes('data-active')).toBe('true')
    expect(wrapper.get('[data-testid="support-bubble-badge"]').text()).toBe('3')
    expect(wrapper.get('[data-testid="support-panel-full"]').attributes('href')).toBe('/support-tickets?tab=chat')
    wrapper.unmount()
  })

  it('polls the summary every 60s while collapsed, 15s after the user sent', async () => {
    vi.useFakeTimers()
    setAuth(true)
    const wrapper = mountWidget()
    await flushPromises()
    expect(api.getMyChat).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(api.getMyChat).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(api.getMyChat).toHaveBeenCalledTimes(2)
    const { useSupportChatStore } = await import('@/stores/supportChat')
    useSupportChatStore().lastSentAt = Date.now()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(api.getMyChat).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(api.getMyChat).toHaveBeenCalledTimes(4)
    wrapper.unmount()
  })

  it('shows the GG mark while collapsed and a close icon while open', async () => {
    setAuth(true)
    const wrapper = mountWidget()
    const bubble = wrapper.get('[data-testid="support-bubble"]')
    expect(wrapper.get('[data-testid="support-bubble-mark"]').text()).toContain('GG')
    expect(wrapper.get('[data-testid="support-bubble-label"]').text()).toBe('supportChat.bubble.label')
    expect(wrapper.get('[data-testid="support-bubble-mark"]').attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('[data-testid="support-bubble-halo"]').attributes('aria-hidden')).toBe('true')
    expect(bubble.attributes('aria-expanded')).toBe('false')
    await bubble.trigger('click')
    expect(wrapper.find('[data-testid="support-bubble-mark"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="support-bubble-halo"]').exists()).toBe(false)
    expect(bubble.get('icon-stub').attributes('name')).toBe('x')
    expect(bubble.attributes('aria-expanded')).toBe('true')
    wrapper.unmount()
  })

  it('closes on Esc unless a dialog is open or the key was handled', async () => {
    setAuth(true)
    const wrapper = mountWidget()
    await wrapper.get('[data-testid="support-bubble"]').trigger('click')
    const panel = wrapper.get('[data-testid="support-panel"]')
    document.body.classList.add('modal-open')
    await panel.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[data-testid="support-panel"]').exists()).toBe(true)
    document.body.classList.remove('modal-open')
    const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    handled.preventDefault()
    panel.element.dispatchEvent(handled)
    await flushPromises()
    expect(wrapper.find('[data-testid="support-panel"]').exists()).toBe(true)
    await panel.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[data-testid="support-panel"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('ignores the Esc that cancels an IME composition', async () => {
    setAuth(true)
    const wrapper = mountWidget()
    await wrapper.get('[data-testid="support-bubble"]').trigger('click')
    const panel = wrapper.get('[data-testid="support-panel"]')
    // macOS Chrome/Edge: isComposing; Safari: composition already ended but keyCode 229.
    panel.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.find('[data-testid="support-panel"]').exists()).toBe(true)
    panel.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.find('[data-testid="support-panel"]').exists()).toBe(true)
    await panel.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[data-testid="support-panel"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('stops the summary timer for good when unmounted during a summary read', async () => {
    vi.useFakeTimers()
    setAuth(true)
    const wrapper = mountWidget()
    await flushPromises()
    expect(api.getMyChat).toHaveBeenCalledTimes(1)
    let resolve!: (value: unknown) => void
    api.getMyChat.mockReturnValueOnce(new Promise((r) => { resolve = r }))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(api.getMyChat).toHaveBeenCalledTimes(2)
    wrapper.unmount()
    resolve({ chat: null, unread_count: 0, ticket_unread_count: 0, welcome: 'hi' })
    await flushPromises()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(api.getMyChat).toHaveBeenCalledTimes(2)
  })
})

describe('support bubble left inset', () => {
  let width: number
  beforeEach(() => {
    width = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    localStorage.setItem(BUBBLE_STORAGE_KEY, JSON.stringify({ side: 'left', topRatio: 1 }))
  })
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true })
  })
  const x = (wrapper: ReturnType<typeof mountWidget>) =>
    Number(/translate3d\((-?\d+)px/.exec(wrapper.get('[data-testid="support-bubble"]').attributes('style') ?? '')?.[1])

  it('sits right of the sidebar whenever a layout renders it, whatever the route meta says', async () => {
    setAuth(true)
    state.route.meta = { requiresAuth: false } // e.g. /model-plaza?embedded=1 inside AppLayout
    state.app!.sidebarLayouts = 1
    const wrapper = mountWidget()
    expect(x(wrapper)).toBe(272)
    state.app!.sidebarCollapsed = true
    await flushPromises()
    expect(x(wrapper)).toBe(88)
    wrapper.unmount()
  })

  it('uses the plain edge without a rendered sidebar, also for signed-in users', async () => {
    setAuth(true)
    state.route.meta = {} // e.g. the 404 page: protected, no AppLayout
    const wrapper = mountWidget()
    expect(x(wrapper)).toBe(16)
    state.app!.sidebarLayouts = 1
    Object.defineProperty(window, 'innerWidth', { value: 900, configurable: true, writable: true })
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    expect(x(wrapper)).toBe(16) // below lg the sidebar is a drawer
    wrapper.unmount()
  })
})

// Dispatch real PointerEvents: jsdom implements PointerEvent, and VTU's trigger()
// cannot copy init values such as `button` onto it afterwards.
async function pointer(target: Element, type: string, clientX: number, clientY: number) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, isPrimary: true, pointerId: 1, clientX, clientY }))
  await nextTick()
}

describe('support bubble drag', () => {
  it('swallows the click that ends a drag, snaps to the nearer edge and remembers it', async () => {
    const wrapper = mountWidget()
    const bubble = wrapper.get('[data-testid="support-bubble"]')
    await pointer(bubble.element, 'pointerdown', 900, 600)
    await pointer(bubble.element, 'pointermove', 902, 601) // under the 4px threshold
    await pointer(bubble.element, 'pointerup', 902, 601)
    await click(bubble.element, 1)
    expect(bubble.attributes('aria-expanded')).toBe('true')
    await click(bubble.element, 1)

    await pointer(bubble.element, 'pointerdown', 900, 600)
    await pointer(bubble.element, 'pointermove', 100, 300)
    expect(bubble.attributes('style')).toContain('transition: none')
    await pointer(bubble.element, 'pointerup', 100, 300)
    await click(bubble.element, 1)
    expect(bubble.attributes('aria-expanded')).toBe('false')
    expect(JSON.parse(localStorage.getItem(BUBBLE_STORAGE_KEY)!)).toMatchObject({ side: 'left' })
    expect(bubble.attributes('style')).toContain('transform 200ms')
    // Keyboard activation (detail 0) is never swallowed.
    await click(bubble.element, 0)
    expect(bubble.attributes('aria-expanded')).toBe('true')
    wrapper.unmount()
  })

  it('has no transition and no spinning halo when reduced motion is on', () => {
    state.motion.value = true
    const wrapper = mountWidget()
    expect(wrapper.get('[data-testid="support-bubble"]').attributes('style')).toContain('transition: none')
    expect(wrapper.find('[data-testid="support-bubble-halo"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="support-bubble-mark"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('drops and restores the halo when reduced motion is switched while the bubble is shown', async () => {
    const wrapper = mountWidget()
    expect(wrapper.find('[data-testid="support-bubble-halo"]').exists()).toBe(true)
    state.motion.value = true
    await nextTick()
    expect(wrapper.find('[data-testid="support-bubble-halo"]').exists()).toBe(false)
    state.motion.value = false
    await nextTick()
    expect(wrapper.find('[data-testid="support-bubble-halo"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

// Round 10 (T8): the bubble used to rest over the page (a table's last row, a pager, a row's actions). At rest it now
// docks to its edge as a 12px half-moon inside the page's gutter; it comes out under the pointer, on keyboard focus,
// while dragged, while the chat is open and while something is unread. A click on the half-moon still opens the chat.
describe('support bubble docks at rest (round 10)', () => {
  const peek = (el: Element) => (el as HTMLElement).style.getPropertyValue('--peek-out')

  it('rests docked on the right, 12px showing, and comes out while the chat is open', async () => {
    const wrapper = mountWidget()
    const bubble = wrapper.get('[data-testid="support-bubble"]')
    expect(bubble.classes()).toContain('is-docked')
    expect(bubble.classes()).not.toContain('is-left')
    expect(peek(bubble.element)).toBe(`${60 + 16 - 12}px`)
    await click(bubble.element, 1)
    expect(bubble.attributes('aria-expanded')).toBe('true')
    expect(bubble.classes()).not.toContain('is-docked')
    await click(bubble.element, 1)
    expect(bubble.classes()).toContain('is-docked')
    wrapper.unmount()
  })

  it('stays out while something is unread', async () => {
    setAuth(true)
    const wrapper = mountWidget()
    await flushPromises()
    expect(wrapper.find('[data-testid="support-bubble-badge"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="support-bubble"]').classes()).not.toContain('is-docked')
    wrapper.unmount()
  })

  it('docks to the left edge out to the left', () => {
    localStorage.setItem(BUBBLE_STORAGE_KEY, JSON.stringify({ side: 'left', topRatio: 0.5 }))
    const wrapper = mountWidget()
    const bubble = wrapper.get('[data-testid="support-bubble"]')
    expect(bubble.classes()).toEqual(expect.arrayContaining(['is-docked', 'is-left']))
    expect(peek(bubble.element)).toBe(`-${60 + 16 - 12}px`)
    wrapper.unmount()
  })

  it('comes out under the pointer and on keyboard focus, and its halo rests while docked', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const sfc = readFileSync(resolve(__dirname, '../SupportBubble.vue'), 'utf8')
    const css = sfc.slice(sfc.indexOf('<style'))
    // (round 10 review #9) it slides out of the lane's fixed edge: a translate alone, no clip of its own
    expect(css).toMatch(/\.support-bubble\.is-docked \{\s*translate: var\(--peek-out\) 0;\s*\}/)
    expect(css).toMatch(/\.support-bubble-lane \{[^}]*overflow: clip;[^}]*pointer-events: none;/)
    expect(css).not.toMatch(/clip-path/)
    expect(css).toMatch(/\.support-bubble\.is-docked:focus-visible \{\s*translate: 0 0;/)
    expect(css).toMatch(/@media \(hover: hover\) \{\s*\.support-bubble\.is-docked:hover \{\s*translate: 0 0;/)
    expect(css).toMatch(/\.support-bubble\.is-docked:not\(:hover, :focus-visible\) \.support-bubble__mark,\s*\.support-bubble\.is-docked:not\(:hover, :focus-visible\) \.support-bubble-halo \{\s*opacity: 0;/)
    expect(css).toMatch(/\.support-bubble\.is-docked:not\(:hover, :focus-visible\) \.support-bubble-halo \{\s*animation-play-state: paused;/)
    // a pointer that came out on the half-moon stays on the bubble once it has slid out (an invisible 16px bridge to
    // the edge), so it does not slide back and forth under a still pointer
    expect(css).toMatch(/\.support-bubble::after \{\s*content: '';\s*position: absolute;\s*top: 0;\s*right: -16px;\s*bottom: 0;\s*width: 16px;/)
    expect(css).toMatch(/\.support-bubble\.is-left::after \{\s*right: auto;\s*left: -16px;/)
    // the words are hidden while docked: no cut sliver of a character at the edge
    const wrapper = mountWidget()
    expect(wrapper.get('[data-testid="support-bubble-mark"]').classes()).toContain('support-bubble__mark')
    wrapper.unmount()
  })
})

// Round 10 (T8): with a classic scrollbar (Windows, Linux, macOS with scrollbars always shown) the window is wider than
// the page: the bubble lines up with the page's right edge, so a docked half-moon is never under the scrollbar.
describe('support bubble and a classic scrollbar (round 10)', () => {
  let width: number
  beforeEach(() => {
    width = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1265, configurable: true })
  })
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true })
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 0, configurable: true })
  })

  it('docks at the page\'s edge, left of the scrollbar', async () => {
    const wrapper = mountWidget()
    await flushPromises()
    const style = wrapper.get('[data-testid="support-bubble"]').attributes('style') ?? ''
    expect(Number(/translate3d\((-?\d+)px/.exec(style)?.[1])).toBe(1265 - 16 - 60)
    wrapper.unmount()
  })
})

// Round 10 review #9: docking and coming out animated the bubble's clip-path. The bubble now only moves (its inline
// transition names the move alone), and the cut is the lane's edge, which follows the sidebar and never animates.
describe('support bubble moves only (round 10 review #9)', () => {
  const ALLOWED = new Set(['transform', 'translate', 'opacity', 'none'])
  // (the commas of a cubic-bezier() are not a list's)
  const names = (transition: string) => transition.split(/,(?![^(]*\))/).map((part) => part.trim().split(/\s+/)[0]).filter(Boolean)

  it('transitions transform and translate alone, and the lane keeps the edge of the page right of the sidebar', async () => {
    const width = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    try {
      state.app!.sidebarLayouts = 1
      const wrapper = mountWidget()
      const bubble = wrapper.get('[data-testid="support-bubble"]').element as HTMLElement
      const lane = wrapper.get('[data-testid="support-bubble-lane"]').element as HTMLElement
      expect(lane.contains(bubble)).toBe(true)
      expect(names(bubble.style.transition)).toEqual(['transform', 'translate'])
      expect(names(bubble.style.transition).every((name) => ALLOWED.has(name))).toBe(true)
      expect(lane.style.getPropertyValue('--lane-left')).toBe('256px')
      expect(bubble.style.clipPath).toBe('')
      // docked and out again: the class changes, the move's transition and the lane stay as they were
      await click(bubble, 1)
      expect(bubble.classList.contains('is-docked')).toBe(false)
      expect(names(bubble.style.transition)).toEqual(['transform', 'translate'])
      state.app!.sidebarCollapsed = true
      await flushPromises()
      expect(lane.style.getPropertyValue('--lane-left')).toBe('72px')
      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true })
    }
  })
})

// Round 10 review #9: the lane spans what a fixed box can (left of a classic scrollbar, or of the gutter
// scrollbar-gutter: stable keeps); the bubble's width is measured the same way, so a docked half-moon shows its
// full 12px inside the lane even where the root's clientWidth counts that gutter in.
describe('support bubble and a stable scrollbar gutter (round 10 review #9)', () => {
  let width: number
  beforeEach(() => {
    width = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1440, configurable: true })
    const rect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.style.position === 'fixed' && this.style.right === '0px' ? ({ width: 1432 } as DOMRect) : rect.call(this)
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true })
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 0, configurable: true })
  })

  it('sits and docks by the width a fixed box has, not the root\'s clientWidth', async () => {
    const wrapper = mountWidget()
    await flushPromises()
    const style = wrapper.get('[data-testid="support-bubble"]').attributes('style') ?? ''
    expect(Number(/translate3d\((-?\d+)px/.exec(style)?.[1])).toBe(1432 - 16 - 60)
    expect(document.body.querySelectorAll('div[style*="visibility: hidden"]').length).toBe(0)
    wrapper.unmount()
  })
})
