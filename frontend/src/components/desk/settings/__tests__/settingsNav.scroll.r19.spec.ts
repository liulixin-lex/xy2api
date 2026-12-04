/**
 * Round 19 (P1, the owner: "刷新和滚动流畅丝滑，毫无卡顿"): the settings directory lights the section being read without
 * reading any box in a scroll frame. The sections' tops in the document (and the page's height, the reading line) are
 * cached and read again only when they can have moved (a ResizeObserver, a section coming or going, a resize).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'

import { createSettingsNav, type SettingsNav } from '../settingsNav'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

describe('settings directory while the page scrolls (round 19)', () => {
  it('reads the sections once, then only the scroll position; a resize of a section reads them again', async () => {
    const observed: ResizeObserverCallback[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) {
        observed.push(cb)
      }
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    })
    let scrollY = 0
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800)
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: () => 4000 })
    // Sections at 0, 1000 and 2000 in the document; the reading line is 72 + 16 + 8 = 96px (no bars: the estimate).
    const docTops = [0, 1000, 2000]
    const els = docTops.map(() => document.body.appendChild(document.createElement('section')))
    const reads = vi.fn()
    els.forEach((el, i) => {
      el.getClientRects = () => [{}] as unknown as DOMRectList
      el.getBoundingClientRect = () => {
        reads()
        return new DOMRect(0, docTops[i] - scrollY, 800, 900)
      }
    })
    let nav!: SettingsNav
    const wrapper = mount(defineComponent({
      setup() {
        nav = createSettingsNav(ref(null))
        return () => h('div')
      }
    }), { attachTo: document.body })
    els.forEach((el, i) => nav.register({ id: `s${i}`, title: () => `S${i}`, el, group: null, danger: false }))
    await nextTick()
    await frame()
    expect(nav.current.value).toBe('s0')
    const first = reads.mock.calls.length
    expect(first).toBe(3)
    // Scrolling: section 2 reaches the line at 1000 − 96; no box is read.
    for (const y of [300, 905, 1500, 1950]) {
      scrollY = y
      window.dispatchEvent(new Event('scroll'))
      await frame()
    }
    expect(nav.current.value).toBe('s2')
    expect(reads.mock.calls.length).toBe(first)
    scrollY = 950
    window.dispatchEvent(new Event('scroll'))
    await frame()
    expect(nav.current.value).toBe('s1')
    // A section above grows (a ResizeObserver report): the places are read again, once.
    docTops[1] = 1200
    docTops[2] = 2200
    observed.forEach((cb) => cb([], {} as ResizeObserver))
    await frame()
    expect(reads.mock.calls.length).toBe(first + 3)
    expect(nav.current.value).toBe('s0')
    wrapper.unmount()
  })
})
