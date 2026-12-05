import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, provide, reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createShellBar, SHELL_BAR_KEY } from '../shellBar'
import { RELAYOUT_EVENT, shellChrome } from '../shellLayout'

/* Round 20 (review p2 §4, 顶栏挂载): on every first open the header made the browser lay the page out on the spot as it
   mounted (document.fonts.ready, 141–187ms at 6x CPU on a phone), read the bar in a frame callback before the page's
   first layout (the same layout again, on the spot), and wrote --bars-h on <html> (the whole document restyled,
   45–59ms), though one row is what every reader assumes without it. Now every full fit (the first, and the one when a
   list's rows arrive with the bar's stamp and chips) reads the bar in a ResizeObserver's report on <html>, started from
   the frame callback: after the browser's own layout, before the paint; --bars-h is written only when the bars are not
   one row, on <main>, and only when it changes. */

const stores = vi.hoisted(() => ({ auth: null as null | Record<string, unknown>, app: null as null | Record<string, unknown> }))
const route = vi.hoisted(() => ({ name: 'Accounts', path: '/admin/accounts', meta: { titleKey: 'nav.accounts' } as Record<string, unknown>, params: {} }))

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key })
}))
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn() }), RouterLink: { props: ['to'], template: '<a><slot /></a>' } }))
vi.mock('@/stores', () => ({
  useAuthStore: () => stores.auth,
  useAppStore: () => stores.app,
  useOnboardingStore: () => ({ replay: vi.fn() }),
  useSubscriptionStore: () => ({ hasActiveSubscriptions: false })
}))
vi.mock('@/stores/adminSettings', () => ({ useAdminSettingsStore: () => ({ customMenuItems: [] }) }))
vi.mock('@/router/title', () => ({ resolveRouteMetaKeys: (r: { meta: Record<string, string> }) => ({ titleKey: r.meta.titleKey }) }))
vi.mock('@/components/common/AnnouncementBell.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/common/SubscriptionProgressMini.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/common/LocaleSwitcher.vue', () => ({ default: { render: () => null } }))

import AppHeader from '../AppHeader.vue'

/** A ResizeObserver the test drives: notice(el) is the browser's notice after a layout. */
const observers: Array<{ cb: ResizeObserverCallback; targets: Element[] }> = []
class DrivenResizeObserver {
  entry: { cb: ResizeObserverCallback; targets: Element[] }
  constructor(cb: ResizeObserverCallback) {
    this.entry = { cb, targets: [] }
    observers.push(this.entry)
  }
  observe(el: Element) {
    this.entry.targets.push(el)
  }
  unobserve(el: Element) {
    this.entry.targets = this.entry.targets.filter((t) => t !== el)
  }
  disconnect() {
    this.entry.targets = []
  }
}
function notice(el: Element) {
  for (const o of observers.slice()) if (o.targets.includes(el)) o.cb([{ target: el } as ResizeObserverEntry], o as unknown as ResizeObserver)
}
/** The frame's layout is done: the observers report what they watch (the probe watches <html>) */
const html = () => document.documentElement
const watched = (el: Element) => observers.some((o) => o.targets.includes(el))

/** The fonts set: counts reads of `ready` (a read lays the page out on the spot in Chromium) */
function fakeFonts() {
  const listeners = new Map<string, Set<() => void>>()
  const fonts = {
    readyReads: 0,
    get ready() {
      fonts.readyReads++
      return Promise.resolve(fonts)
    },
    status: 'loaded',
    addEventListener: (type: string, fn: () => void) => listeners.set(type, (listeners.get(type) ?? new Set()).add(fn)),
    removeEventListener: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
    fire: (type: string) => listeners.get(type)?.forEach((fn) => fn())
  }
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
  return fonts
}

let barsHeight = 48
let frames: FrameRequestCallback[] = []
const runFrame = () => frames.splice(0).forEach((cb) => cb(0))

let bar: ReturnType<typeof createShellBar>
function mountShell() {
  bar = createShellBar()
  const Shell = defineComponent({
    setup() {
      provide(SHELL_BAR_KEY, bar)
      return () => h('div', { class: 'main-col' }, [h(AppHeader), h('main', { id: 'main', class: 'app-main' })])
    }
  })
  return mount(Shell, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: { template: '<a><slot /></a>' } } } })
}

let widthReads = 0
/** The bar's content is wider than the bar at every level */
let overflowing = false
const mounted: Array<{ unmount: () => void }> = []
beforeEach(() => {
  stores.auth = reactive({ user: { id: 1, username: 'op', email: 'op@example.com', role: 'admin', balance: 1, frozen_balance: 0 }, isAdmin: true, isSimpleMode: false, logout: vi.fn() })
  stores.app = reactive({ contactInfo: '', docUrl: '', cachedPublicSettings: {}, toggleMobileSidebar: vi.fn() })
  observers.length = 0
  frames = []
  barsHeight = 48
  widthReads = 0
  overflowing = false
  vi.stubGlobal('ResizeObserver', DrivenResizeObserver)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => (frames.push(cb), frames.length))
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('cbar__main')) widthReads++
    return overflowing && this.classList.contains('cbar__main') ? 100 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('bars') ? barsHeight : 0
  })
  // the stylesheets' one bar (theme/core.css --bar-h), read from the bars
  const computed = window.getComputedStyle
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
    const style = computed(el, pseudo)
    if (!(el as HTMLElement).classList?.contains('bars')) return style
    return new Proxy(style, {
      get: (target, key) =>
        key === 'getPropertyValue' ? (name: string) => (name === '--bar-h' ? '48px' : target.getPropertyValue(name)) : Reflect.get(target, key)
    })
  })
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (document as { fonts?: unknown }).fonts
  document.documentElement.style.removeProperty('--bars-h')
})

describe('the header mounts without laying the page out (round 20)', () => {
  it('does not read document.fonts.ready; a font set that finishes loading refits the bar', async () => {
    const fonts = fakeFonts()
    const w = mountShell()
    mounted.push(w)
    await flushPromises()
    runFrame()
    notice(html())
    await flushPromises()
    expect(fonts.readyReads).toBe(0)
    const before = widthReads
    fonts.fire('loadingdone')
    runFrame()
    notice(html())
    await flushPromises()
    expect(widthReads).toBe(before + 1)
    w.unmount()
    mounted.length = 0
    fonts.fire('loadingdone')
    runFrame()
    notice(html())
    expect(widthReads).toBe(before + 1)
  })

  it('reads the bar first after the browser has laid the frame out, not in the frame callback before it', async () => {
    const w = mountShell()
    mounted.push(w)
    await flushPromises()
    // the frame callback, before the page's first layout: it only starts the probe
    expect(watched(html())).toBe(false)
    runFrame()
    await flushPromises()
    expect(widthReads).toBe(0)
    expect(watched(html())).toBe(true)
    // the layout is done: the probe's report measures the bar (one read: it fits at its level), and the probe stops
    notice(html())
    await flushPromises()
    expect(widthReads).toBe(1)
    expect(watched(html())).toBe(false)
    // the fallback frame finds it done
    runFrame()
    await flushPromises()
    expect(widthReads).toBe(1)
  })

  it('still fits a bar whose frame never reports, in the next frame', async () => {
    const w = mountShell()
    mounted.push(w)
    await flushPromises()
    runFrame()
    runFrame()
    await flushPromises()
    expect(widthReads).toBe(1)
    expect(watched(html())).toBe(false)
  })

  it("reads after the layout again when the bar's content changes (a list's rows arrive with its stamp)", async () => {
    const w = mountShell()
    mounted.push(w)
    await flushPromises()
    runFrame()
    notice(html())
    await flushPromises()
    expect(widthReads).toBe(1)
    bar.state.stamp = { label: 'updated', time: '10:00', tone: 'muted' } as never
    await flushPromises()
    runFrame()
    await flushPromises()
    expect(widthReads).toBe(1)
    notice(html())
    await flushPromises()
    expect(widthReads).toBe(2)
  })

  it("never starts the probe inside another observer's report (the bar's own resize): only from a frame callback", async () => {
    const w = mountShell()
    mounted.push(w)
    await flushPromises()
    runFrame()
    notice(html())
    await flushPromises()
    notice(w.get('.cbar').element)
    expect(watched(html())).toBe(false)
    runFrame()
    expect(watched(html())).toBe(true)
    notice(html())
    await flushPromises()
    expect(widthReads).toBe(2)
  })

  it('leaves the row count alone inside the report: a title that needs its own row gets it in the next frame', async () => {
    overflowing = true
    const w = mountShell()
    mounted.push(w)
    await flushPromises()
    runFrame()
    notice(html())
    await flushPromises()
    // every level tried after the layout; the bars keep one row for this frame, folded as far as one row goes
    expect(w.get('.bars').classes()).not.toContain('has-title-row')
    expect(w.get('.cbar').classes()).toContain('fit-tight')
    // the next frame's callback fits it from scratch and gives the title its row
    runFrame()
    await flushPromises()
    expect(w.get('.bars').classes()).toContain('has-title-row')
  })
})

describe('--bars-h (round 20)', () => {
  it('writes nothing for one row, the height every reader assumes without it', async () => {
    const relayout = vi.fn()
    window.addEventListener(RELAYOUT_EVENT, relayout)
    try {
      const w = mountShell()
      mounted.push(w)
      await flushPromises()
      notice(w.get('.bars').element)
      expect(document.documentElement.style.getPropertyValue('--bars-h')).toBe('')
      expect((w.get('main').element as HTMLElement).style.getPropertyValue('--bars-h')).toBe('')
      expect(relayout).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener(RELAYOUT_EVENT, relayout)
    }
  })

  it('writes another height on <main>, where its readers are, once per change', async () => {
    const relayout = vi.fn()
    window.addEventListener(RELAYOUT_EVENT, relayout)
    try {
      const w = mountShell()
      mounted.push(w)
      await flushPromises()
      const bars = w.get('.bars').element
      const main = w.get('main').element as HTMLElement
      barsHeight = 90
      notice(bars)
      expect(main.style.getPropertyValue('--bars-h')).toBe('90px')
      expect(document.documentElement.style.getPropertyValue('--bars-h')).toBe('')
      expect(relayout).toHaveBeenCalledTimes(1)
      // page sizing reads it there
      expect(shellChrome().top).toBe(12 + 90 + 22)
      notice(bars)
      expect(relayout).toHaveBeenCalledTimes(1)
      barsHeight = 48
      notice(bars)
      expect(main.style.getPropertyValue('--bars-h')).toBe('')
      expect(relayout).toHaveBeenCalledTimes(2)
      barsHeight = 90
      notice(bars)
      w.unmount()
      mounted.length = 0
      expect(main.style.getPropertyValue('--bars-h')).toBe('')
    } finally {
      window.removeEventListener(RELAYOUT_EVENT, relayout)
    }
  })
})
