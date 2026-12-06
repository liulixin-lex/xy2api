import { readFileSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, nextTick, withDirectives } from 'vue'

import Toast from '@/components/common/Toast.vue'
import { closeOverlay, openOverlay } from '../overlayStack'
import { setScrollLock, vLockGap } from '../scrollLock'

/*
 * Round 21: opening a modal layer locks the page's scrolling without changing the width the page is laid out in, and
 * nothing anchored to the window's right edge moves. jsdom has no layout: a small model of the root's box stands in
 * for it (the window, the page's scrollbar, the shell's gutter, whether the page overflows), with the review's inputs.
 */
interface Env {
  /** The window's width in CSS px (fractional at a fractional zoom); innerWidth is it in whole pixels. */
  viewport: number
  /** The room the page's scrollbar takes while it shows: the app's 8px one in Chrome and Safari; 0 where it floats. */
  room: number
  /** Scrollbars take room of their own (Windows): a stable gutter outlives `overflow: hidden`. */
  classic: boolean
  /** The page is taller than the window. */
  overflows: boolean
  /** What a probe element's scrollbar takes (read by round 21's first lock). Default: the platform's own. */
  probe?: number
}

let env: Env
let reads = 0
let probes = 0
const body = document.body
const root = document.documentElement

/** The desktop shell keeps a stable gutter (theme/shell.css); the phone shell, at 820px and below, none (phone.css). */
const stable = () => env.viewport > 820
const hidden = () => body.classList.contains('modal-open') || body.style.overflow === 'hidden'
/** What the root's scrollbar, or the gutter kept for it, takes from the window. */
function gutter() {
  const kept = stable() && env.classic ? env.room : 0
  if (hidden()) return kept
  return env.overflows ? env.room : kept
}
/** <html>'s border box: the width the root gets (padding included: its width is auto). */
const rootWidth = () => env.viewport - gutter()
/** A length as the module writes it: '' | Npx | calc(100% - Npx), the percentage of `basis`. */
function resolve(value: string, basis: number) {
  if (!value) return 0
  const calc = /^calc\(100% - (-?[\d.]+)px\)$/.exec(value)
  if (calc) return basis - Number(calc[1])
  const px = /^(-?[\d.]+)px$/.exec(value)
  if (px) return Number(px[1])
  throw new Error(`unexpected length ${value}`)
}
/** The width the page is laid out in: <html>'s content box. */
const pageWidth = () => rootWidth() - resolve(root.style.getPropertyValue('padding-right'), rootWidth())
/** The width the page would have without the lock, at the window's current size. */
const unlockedWidth = () => env.viewport - (env.overflows ? env.room : stable() && env.classic ? env.room : 0)
/** The right edge of a viewport-fixed box `inset` px from the right, with its --lock-gap added (100%: the viewport). */
const fixedRight = (el: HTMLElement, inset: number) => rootWidth() - inset - resolve(el.style.getPropertyValue('--lock-gap'), rootWidth())
const padding = () => root.style.getPropertyValue('padding-right')
const locked = () => body.classList.contains('modal-open')
const resize = (next: Partial<Env>) => {
  Object.assign(env, next)
  window.dispatchEvent(new Event('resize'))
}

function stub(next: Env) {
  env = { ...next }
  vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => Math.round(env.viewport))
  vi.spyOn(root, 'getBoundingClientRect').mockImplementation(() => {
    reads++
    return { width: rootWidth() } as DOMRect
  })
  const real = window.getComputedStyle
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = real(el, pseudo)
    if (el !== root) return style
    return new Proxy(style, { get: (target, key) => (key === 'scrollbarGutter' ? (stable() ? 'stable' : 'auto') : Reflect.get(target, key)) })
  })
  // A probe: an overflow:scroll box showing a scrollbar.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.style.overflow !== 'scroll') return 0
    probes++
    return 100
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.style.overflow === 'scroll' ? 100 - (env.probe ?? (env.classic ? env.room : 0)) : 0
  })
}

const Fixed = defineComponent({ setup: () => () => withDirectives(h('div', { 'data-test': 'fixed' }), [[vLockGap]]) })
const fixedEl = () => body.querySelector<HTMLElement>('[data-test="fixed"]')!

beforeEach(() => {
  reads = 0
  probes = 0
})
afterEach(() => {
  setScrollLock(false)
  vi.restoreAllMocks()
  body.innerHTML = ''
  body.className = ''
  body.removeAttribute('style')
  root.style.removeProperty('padding-right')
})

describe('scroll lock keeps the page width', () => {
  it('Windows: classic scrollbars keep the stable gutter, so nothing is added (two reads of <html>, no probe)', () => {
    stub({ viewport: 1700, room: 8, classic: true, overflows: true })
    setScrollLock(true)
    expect(locked()).toBe(true)
    expect(padding()).toBe('')
    expect(pageWidth()).toBe(1692)
    expect(reads).toBe(2)
    expect(probes).toBe(0)
    expect(body.querySelector('div')).toBeNull()
  })

  it("a Mac's floating scrollbars: the app's own 8px scrollbar goes, <html> takes its width back exactly", () => {
    stub({ viewport: 1920, room: 8, classic: false, overflows: true })
    setScrollLock(true)
    expect(padding()).toBe('calc(100% - 1912px)')
    expect(pageWidth()).toBe(1912)
    expect(reads).toBe(2)
    setScrollLock(false)
    expect(locked()).toBe(false)
    expect(padding()).toBe('')
    expect(pageWidth()).toBe(1912)
  })

  it('keeps a fractional width exactly (a half pixel at DPR 2)', () => {
    stub({ viewport: 1440.5, room: 8, classic: false, overflows: true })
    setScrollLock(true)
    expect(padding()).toBe('calc(100% - 1432.5px)')
    expect(pageWidth()).toBe(1432.5)
  })

  it('the phone shell keeps no gutter: a classic scrollbar there is given back too, with one read', () => {
    stub({ viewport: 800, room: 8, classic: true, overflows: true })
    setScrollLock(true)
    expect(padding()).toBe('calc(100% - 792px)')
    expect(pageWidth()).toBe(792)
    expect(reads).toBe(1)
  })

  it('nothing changes where no scrollbar takes room (phones, overlay scrollbars, a page that does not scroll)', () => {
    for (const next of [
      { viewport: 412, room: 0, classic: false, overflows: true },
      { viewport: 1920, room: 8, classic: false, overflows: false }
    ]) {
      stub(next)
      reads = 0
      setScrollLock(true)
      expect(locked()).toBe(true)
      expect(padding()).toBe('')
      expect(pageWidth()).toBe(unlockedWidth())
      expect(reads).toBe(1)
      setScrollLock(false)
      vi.restoreAllMocks()
    }
  })

  it('measures once per lock: a second modal layer above the first reads nothing and keeps the padding', () => {
    stub({ viewport: 1920, room: 8, classic: false, overflows: true })
    const a = Symbol('a')
    const b = Symbol('b')
    const layerRoot = () => body
    openOverlay(a, { root: layerRoot, panel: layerRoot })
    expect(padding()).toBe('calc(100% - 1912px)')
    const after = reads
    openOverlay(b, { root: layerRoot, panel: layerRoot })
    expect(reads).toBe(after)
    closeOverlay(b)
    expect(locked()).toBe(true)
    expect(pageWidth()).toBe(1912)
    closeOverlay(a)
    expect(locked()).toBe(false)
    expect(padding()).toBe('')
  })
})

describe('a window resized while locked: the page keeps the width it would have without the lock', () => {
  it('finding 1: a desktop lock that gives nothing back still follows the window into the phone shell (821 → 820, classic scrollbars)', () => {
    stub({ viewport: 821, room: 8, classic: true, overflows: true })
    setScrollLock(true)
    expect(padding()).toBe('')
    expect(pageWidth()).toBe(813)
    resize({ viewport: 820 })
    expect(pageWidth()).toBe(812)
    expect(pageWidth()).toBe(unlockedWidth())
    resize({ viewport: 821 })
    expect(pageWidth()).toBe(813)
    expect(padding()).toBe('')
    setScrollLock(false)
    resize({ viewport: 820 })
    expect(padding()).toBe('')
  })

  it('finding 1: and back from the phone shell into the desktop shell', () => {
    stub({ viewport: 800, room: 8, classic: true, overflows: true })
    setScrollLock(true)
    expect(pageWidth()).toBe(792)
    resize({ viewport: 1000 })
    expect(pageWidth()).toBe(992)
    expect(padding()).toBe('')
  })

  it('finding 2: a taller window, the same width: the page no longer overflows, so the scrollbar would not be back', () => {
    stub({ viewport: 820, room: 8, classic: true, overflows: true })
    setScrollLock(true)
    expect(pageWidth()).toBe(812)
    resize({ overflows: false })
    expect(pageWidth()).toBe(820)
    resize({ overflows: true })
    expect(pageWidth()).toBe(812)
  })

  it('finding 2: a fractional window keeps its fractional gap (1000.25 px, innerWidth 1000)', () => {
    stub({ viewport: 1000.25, room: 8, classic: false, overflows: true })
    setScrollLock(true)
    expect(pageWidth()).toBe(992.25)
    resize({})
    expect(pageWidth()).toBe(992.25)
    resize({ viewport: 1200.75 })
    expect(pageWidth()).toBe(1192.75)
  })
})

describe('finding 5: nothing is inferred from a probe element', () => {
  it("Chrome 111–120 on a Mac (scrollbar-width ignored: a probe shows the app's 8px scrollbar): the page still keeps its width", () => {
    stub({ viewport: 1920, room: 8, classic: false, overflows: true, probe: 8 })
    setScrollLock(true)
    expect(pageWidth()).toBe(1912)
    expect(probes).toBe(0)
  })
})

describe("finding 6: viewport-fixed elements anchored to the right keep their place (v-lock-gap)", () => {
  beforeEach(() => setActivePinia(createPinia()))

  it("on a Mac: a fixed element's right edge stays where it was, through opening, a resize and closing", () => {
    stub({ viewport: 1920, room: 8, classic: false, overflows: true })
    const wrapper = mount(Fixed, { attachTo: body })
    const before = fixedRight(fixedEl(), 16)
    setScrollLock(true)
    expect(fixedEl().style.getPropertyValue('--lock-gap')).toBe('calc(100% - 1912px)')
    expect(fixedRight(fixedEl(), 16)).toBe(before)
    resize({ viewport: 1800.5 })
    expect(fixedRight(fixedEl(), 16)).toBe(unlockedWidth() - 16)
    setScrollLock(false)
    expect(fixedEl().style.getPropertyValue('--lock-gap')).toBe('')
    expect(fixedRight(fixedEl(), 16)).toBe(unlockedWidth() - 16)
    wrapper.unmount()
  })

  it('on Windows: nothing is set', () => {
    stub({ viewport: 1700, room: 8, classic: true, overflows: true })
    const wrapper = mount(Fixed, { attachTo: body })
    setScrollLock(true)
    expect(fixedEl().hasAttribute('style')).toBe(false)
    wrapper.unmount()
  })

  it('an element mounted while the page is locked gets the gap at once', () => {
    stub({ viewport: 1920, room: 8, classic: false, overflows: true })
    setScrollLock(true)
    const wrapper = mount(Fixed, { attachTo: body })
    expect(fixedEl().style.getPropertyValue('--lock-gap')).toBe('calc(100% - 1912px)')
    wrapper.unmount()
    setScrollLock(false)
  })

  it('a toast already showing when a dialog opens stays put', async () => {
    stub({ viewport: 1920, room: 8, classic: false, overflows: true })
    const wrapper = mount(Toast, { attachTo: body })
    await nextTick()
    const host = body.querySelector<HTMLElement>('[aria-live="polite"]')!
    expect(host.style.right).toContain('var(--lock-gap, 0px)')
    setScrollLock(true)
    expect(host.style.getPropertyValue('--lock-gap')).toBe('calc(100% - 1912px)')
    setScrollLock(false)
    expect(host.style.getPropertyValue('--lock-gap')).toBe('')
    wrapper.unmount()
  })
})

/** The other right-anchored fixed boxes: each takes the directive and adds --lock-gap where it meets the right edge. */
describe('finding 6: every right-anchored fixed box takes --lock-gap', () => {
  const sources = import.meta.glob(
    [
      '../../features/support-widget/SupportBubble.vue',
      '../../features/support-widget/useFloatingBubble.ts',
      '../../components/common/PendingChangesPill.vue',
      '../../components/common/NavigationProgress.vue',
      '../../components/layout/PhoneTabBar.vue',
      '../../components/layout/AppHeader.vue'
    ],
    { query: '?raw', import: 'default', eager: true }
  ) as Record<string, string>
  // Stylesheets come in empty through the test build: read from disk.
  const phoneCss = readFileSync(resolvePath(dirname(fileURLToPath(import.meta.url)), '../../styles/theme/phone.css'), 'utf8')
  const src = (name: string) => (name === 'phone.css' ? phoneCss : Object.entries(sources).find(([path]) => path.endsWith(name))![1])
  const rule = (css: string, selector: string) => new RegExp(`(^|\\n)\\s*${selector.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[2] ?? ''

  it('the support bubble: its lane ends at the page, and so does the width the bubble is placed in', () => {
    expect(src('SupportBubble.vue')).toMatch(/<div v-lock-gap class="support-bubble-lane"/)
    expect(rule(src('SupportBubble.vue'), '.support-bubble-lane')).toMatch(/right: var\(--lock-gap, 0px\);/)
    expect(src('useFloatingBubble.ts')).toMatch(/right:\$\{lockGap\(\) \|\| '0px'\}/)
  })

  it("the pending-changes pill below 1024px (fixed), the navigation bar, the phone's tab bar and bulk dock", () => {
    expect(src('PendingChangesPill.vue')).toMatch(/v-lock-gap/)
    expect(rule(src('PendingChangesPill.vue'), '.pending-changes')).toMatch(/left: calc\(50% - var\(--lock-gap, 0px\) \/ 2\);/)
    expect(src('NavigationProgress.vue')).toMatch(/v-lock-gap/)
    expect(rule(src('NavigationProgress.vue'), '.navigation-progress')).toMatch(/right: var\(--lock-gap, 0px\);/)
    expect(src('PhoneTabBar.vue')).toMatch(/<nav\s+v-lock-gap\s+class="m-tabbar"/)
    expect(src('AppHeader.vue')).toMatch(/<div v-lock-gap class="m-dock"/)
    for (const bar of ['.m-tabbar', '.m-dock']) {
      expect(rule(src('phone.css'), bar)).toMatch(/right: calc\(var\(--gutter\) \+ var\(--m-safe-r\) \+ var\(--lock-gap, 0px\)\);/)
    }
  })
})
