import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { closeOverlay, openOverlay } from '../overlayStack'
import { setScrollLock } from '../scrollLock'

/*
 * Round 21: opening a modal layer locks the page's scrolling without changing the width the page is laid out in.
 * jsdom has no layout: the page's width, the viewport's, the root's gutter and the platform's scrollbars are stubbed.
 */
interface Env {
  /** window.innerWidth: the viewport with its scrollbar. */
  viewport: number
  /** The root's width: the viewport less the scrollbar, or the gutter kept for it. */
  page: number
  /** The root's computed scrollbar-gutter. */
  gutter: string
  /** The room the platform's own scrollbar takes (0: it floats over the page). */
  native: number
}

let probes = 0
function stub(env: Env) {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(env.viewport)
  vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue({ width: env.page } as DOMRect)
  const real = window.getComputedStyle
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = real(el, pseudo)
    if (el !== document.documentElement) return style
    return new Proxy(style, { get: (target, key) => (key === 'scrollbarGutter' ? env.gutter : Reflect.get(target, key)) })
  })
  // The probe: an overflow:scroll box with the platform's scrollbar.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.style.overflow !== 'scroll') return 0
    probes++
    return 100
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.style.overflow === 'scroll' ? 100 - env.native : 0
  })
}

const body = document.body
const locked = () => body.classList.contains('modal-open')
const padding = () => document.documentElement.style.getPropertyValue('padding-right')

beforeEach(() => {
  probes = 0
})
afterEach(() => {
  setScrollLock(false)
  vi.restoreAllMocks()
  body.innerHTML = ''
  body.className = ''
  body.removeAttribute('style')
  document.documentElement.style.removeProperty('padding-right')
})

describe('scroll lock keeps the page width', () => {
  it('Windows: classic scrollbars keep the stable gutter, so <html> gets no padding', () => {
    stub({ viewport: 1700, page: 1692, gutter: 'stable', native: 10 })
    setScrollLock(true)
    expect(locked()).toBe(true)
    expect(padding()).toBe('')
    expect(body.querySelector('div')).toBeNull() // the probe is gone
  })

  it("a Mac's floating scrollbars: the app's own 8px scrollbar goes, <html> takes its width back exactly", () => {
    stub({ viewport: 1920, page: 1912, gutter: 'stable', native: 0 })
    setScrollLock(true)
    expect(locked()).toBe(true)
    expect(padding()).toBe('calc(100% - 1912px)')
    setScrollLock(false)
    expect(locked()).toBe(false)
    expect(padding()).toBe('')
  })

  it('keeps a fractional width exactly (a half pixel at DPR 2)', () => {
    stub({ viewport: 1441, page: 1432.5, gutter: 'stable', native: 0 })
    setScrollLock(true)
    expect(padding()).toBe('calc(100% - 1432.5px)')
  })

  it('the phone shell keeps no gutter: a classic scrollbar there is given back too, without asking the platform', () => {
    stub({ viewport: 800, page: 792, gutter: 'auto', native: 10 })
    setScrollLock(true)
    expect(padding()).toBe('calc(100% - 792px)')
    expect(probes).toBe(0)
  })

  it('nothing changes where no scrollbar takes room (phones, overlay scrollbars, a page that does not scroll)', () => {
    stub({ viewport: 412, page: 412, gutter: 'auto', native: 0 })
    setScrollLock(true)
    expect(locked()).toBe(true)
    expect(padding()).toBe('')
    expect(probes).toBe(0)
  })

  it('measures once per lock: a second modal layer above the first keeps the padding as it is', () => {
    stub({ viewport: 1920, page: 1912, gutter: 'stable', native: 0 })
    const a = Symbol('a')
    const b = Symbol('b')
    const root = () => body
    openOverlay(a, { root, panel: root })
    expect(padding()).toBe('calc(100% - 1912px)')
    vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue({ width: 1920 } as DOMRect) // locked now
    openOverlay(b, { root, panel: root })
    expect(padding()).toBe('calc(100% - 1912px)')
    closeOverlay(b)
    expect(locked()).toBe(true)
    expect(padding()).toBe('calc(100% - 1912px)')
    closeOverlay(a)
    expect(locked()).toBe(false)
    expect(padding()).toBe('')
  })

  it('a window resized while locked: the page follows it, less the room the scrollbar took', () => {
    stub({ viewport: 1920, page: 1912, gutter: 'stable', native: 0 })
    setScrollLock(true)
    window.dispatchEvent(new Event('resize'))
    expect(padding()).toBe('8px')
    setScrollLock(false)
    window.dispatchEvent(new Event('resize'))
    expect(padding()).toBe('')
  })

  it('a window resized from the phone shell into the desktop shell while locked: the root now keeps a gutter, no padding', () => {
    const env = { viewport: 800, page: 792, gutter: 'auto', native: 10 }
    stub(env)
    setScrollLock(true)
    expect(padding()).toBe('calc(100% - 792px)')
    env.gutter = 'stable'
    window.dispatchEvent(new Event('resize'))
    expect(padding()).toBe('0px')
  })
})
