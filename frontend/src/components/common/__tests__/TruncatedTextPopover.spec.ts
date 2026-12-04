import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import TruncatedTextPopover from '../TruncatedTextPopover.vue'

const text = 'First line\nA description long enough to be clamped'
let wrapper: VueWrapper | undefined
let resize: (() => void) | null = null

/**
 * jsdom has no layout: 20px lines of 20 characters each, measured in the component's hidden probe; the root is `width`
 * wide.
 */
const mountText = async (props: { enabled?: boolean; text?: string } = {}, clamp = 'line-clamp-1', top = 100, plugins: unknown[] = []) => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const real = window.getComputedStyle
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = real(el, pseudo)
    if ((el as HTMLElement).classList?.contains('ttp')) return { ...style, lineHeight: '20px' } as CSSStyleDeclaration
    return style
  })
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: () => void) { resize = cb }
    observe() {}
    disconnect() {}
  })
  wrapper = mount(TruncatedTextPopover, { props: { text, enabled: true, ...props }, attrs: { class: clamp }, attachTo: host, global: { plugins: plugins as never[] } })
  const el = wrapper.element as HTMLElement
  setWidth(el, 400)
  el.getBoundingClientRect = () => ({ x: 40, y: top, left: 40, top, right: 440, bottom: top + 20, width: 400, height: 20, toJSON: () => ({}) })
  const probe = wrapper.get('.ttp__probe').element as HTMLElement
  probe.getBoundingClientRect = () => {
    const len = (probe.textContent ?? '').length
    const lines = (probe.textContent ?? '').split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 20)), 0)
    const height = len === 0 ? 0 : lines * 20
    return { x: 0, y: 0, left: 0, top: 0, right: 400, bottom: height, width: 400, height, toJSON: () => ({}) }
  }
  await flushPromises()
  return wrapper
}
const setWidth = (el: HTMLElement, width: number) => Object.defineProperty(el, 'clientWidth', { configurable: true, value: width })

const popover = () => document.body.querySelector<HTMLElement>('[data-test="truncated-text-popover"]')
const pointer = (type: string, pointerType: string) => Object.assign(new Event(type, { bubbles: type === 'pointerdown' }), { pointerType })

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  resize = null
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'elementFromPoint')
  document.body.innerHTML = ''
})

describe('TruncatedTextPopover', () => {
  // Round 12 review (Astra must-fix 5): the owner's rule is whole or not at all. Until then the sentences that fit showed
  // and the rest folded away (40 sentences of an account's note showed its first 7): a partial start of the text.
  it('shows none of a text longer than its lines, only a mark with its length, with no "…" and no start of it', async () => {
    const view = await mountText()
    expect(view.find('.ttp__text').exists()).toBe(false)
    expect(view.text()).not.toContain('First line')
    expect(view.text()).not.toContain('…')
    expect(view.classes()).toContain('is-folded')
    expect(view.get('[data-test="ttp-fold"]').text()).toBe(String(Array.from(text).length))
    expect(view.find('.ttp__more').exists()).toBe(true)
    // reachable by keyboard and touch, the full text as its name
    expect(view.attributes('tabindex')).toBe('0')
    expect(view.attributes('role')).toBe('button')
    expect(view.attributes('aria-label')).toBe(text)
    expect(view.attributes('aria-expanded')).toBe('false')
  })

  it('a mouse shows the full text below on hover and hides it on leave', async () => {
    const view = await mountText()
    view.element.dispatchEvent(pointer('pointerenter', 'mouse'))
    await view.vm.$nextTick()
    const pop = popover()
    expect(pop?.textContent?.trim()).toBe(text)
    expect(pop?.parentElement).toBe(document.body)
    expect(pop?.style.top).toBe('126px')
    expect(pop?.style.maxHeight).toBe(`${window.innerHeight - 120 - 14}px`)
    expect(pop?.style.width).toBe('400px')
    expect(view.attributes('aria-expanded')).toBe('true')

    view.element.dispatchEvent(pointer('pointerleave', 'mouse'))
    await view.vm.$nextTick()
    expect(popover()).toBeNull()
  })

  it('opens above when there is more room above', async () => {
    const top = window.innerHeight - 60
    const view = await mountText({}, 'line-clamp-1', top)
    view.element.dispatchEvent(pointer('pointerenter', 'mouse'))
    await view.vm.$nextTick()
    expect(popover()?.style.top).toBe('')
    expect(popover()?.style.bottom).toBe(`${window.innerHeight - top + 6}px`)
    expect(popover()?.style.maxHeight).toBe(`${top - 14}px`)
  })

  // Review 1A-6: a touch's compatibility events (pointerenter, focus) come before its click; the tap must leave it open.
  it('a tap opens the float and it stays open; a press elsewhere closes it', async () => {
    const view = await mountText()
    const el = view.element as HTMLElement
    el.dispatchEvent(pointer('pointerdown', 'touch'))
    el.dispatchEvent(pointer('pointerenter', 'touch'))
    el.focus()
    await view.trigger('click')
    expect(popover()).not.toBeNull()
    // a second tap keeps it open
    el.dispatchEvent(pointer('pointerdown', 'touch'))
    await view.trigger('click')
    expect(popover()).not.toBeNull()
    document.body.dispatchEvent(pointer('pointerdown', 'touch'))
    await view.vm.$nextTick()
    expect(popover()).toBeNull()
  })

  it('a tap does not reach the row under it', async () => {
    const view = await mountText()
    const row = vi.fn()
    view.element.parentElement!.addEventListener('click', row)
    await view.trigger('click')
    expect(row).not.toHaveBeenCalled()
  })

  it('Enter and Space toggle it from the keyboard, Escape closes it', async () => {
    const view = await mountText()
    await view.trigger('keydown', { key: 'Enter' })
    expect(popover()).not.toBeNull()
    await view.trigger('keydown', { key: ' ' })
    expect(popover()).toBeNull()
    await view.trigger('keydown', { key: ' ' })
    expect(popover()).not.toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await view.vm.$nextTick()
    expect(popover()).toBeNull()
  })

  it('folds nothing and opens nothing when the text fits its lines', async () => {
    const view = await mountText({}, 'line-clamp-3')
    expect(view.get('.ttp__text').text()).toBe(text)
    expect(view.classes()).not.toContain('is-folded')
    view.element.dispatchEvent(pointer('pointerenter', 'mouse'))
    await view.vm.$nextTick()
    expect(popover()).toBeNull()
  })

  // Review 1A-2: without a float there is no way to read a folded part, so nothing folds.
  it('without enabled, shows the whole text however long, with no float and no tab stop', async () => {
    const view = await mountText({ enabled: false, text: 'A single sentence much longer than one line of the box' })
    expect(view.get('.ttp__text').text()).toBe('A single sentence much longer than one line of the box')
    expect(view.attributes('tabindex')).toBeUndefined()
    expect(view.find('.ttp__more').exists()).toBe(false)
    view.element.dispatchEvent(pointer('pointerenter', 'mouse'))
    await view.vm.$nextTick()
    expect(popover()).toBeNull()
  })

  // Review 1A-2: the root never leaves the layout, and a moment with no width (an ancestor hidden) changes nothing.
  it('stays folded through a zero-width moment instead of flipping between all and nothing', async () => {
    const view = await mountText({ text: 'A single sentence much longer than one line of the box' })
    expect(view.find('.ttp__text').exists()).toBe(false)
    expect(view.classes()).toContain('is-folded')
    const el = view.element as HTMLElement
    setWidth(el, 0)
    resize?.()
    await flushPromises()
    expect(view.find('.ttp__text').exists()).toBe(false)
    expect(view.classes()).toContain('is-folded')
    setWidth(el, 400)
    resize?.()
    await flushPromises()
    expect(view.find('.ttp__text').exists()).toBe(false)
    expect(getComputedStyle(el).display).not.toBe('none')
  })

  // Whole or not at all, at the boundary: exactly the budget shows whole; one character more is the mark alone.
  it('shows a text of exactly its lines whole', async () => {
    const fits = 'x'.repeat(60)
    const view = await mountText({ text: fits }, 'line-clamp-3')
    expect(view.get('.ttp__text').text()).toBe(fits)
    expect(view.classes()).not.toContain('is-folded')
  })

  it('shows a text a character longer as the mark only, its length in the app’s words, the text its name', async () => {
    const { createI18n } = await import('vue-i18n')
    const { default: zh } = await import('@/i18n/locales/zh')
    const { default: en } = await import('@/i18n/locales/en')
    const longer = `${'x'.repeat(60)}y`
    const view = await mountText({ text: longer }, 'line-clamp-3', 100, [createI18n({ legacy: false, locale: 'zh', messages: { zh, en } as never })])
    expect(view.find('.ttp__text').exists()).toBe(false)
    expect(view.text()).not.toContain('x')
    expect(view.get('[data-test="ttp-fold"]').text()).toBe('61 字')
    expect(view.attributes('aria-label')).toBe(longer)
    expect(view.attributes('role')).toBe('button')
    expect(view.attributes('tabindex')).toBe('0')
    expect(en.common.foldedText).toBe('{n} chars')
  })

  it('closes when a scroll takes its mark out of sight (under a frozen column here)', async () => {
    const view = await mountText()
    const frozen = document.createElement('td')
    document.body.appendChild(frozen)
    document.elementFromPoint = () => frozen
    view.element.dispatchEvent(pointer('pointerenter', 'mouse'))
    await view.vm.$nextTick()
    // scroll 事件不冒泡，只有捕获阶段的监听能收到列表自身的滚动
    view.element.parentElement!.dispatchEvent(new Event('scroll'))
    await view.vm.$nextTick()
    expect(popover()).toBeNull()
  })

  // Round 12 review fix 5, measured on the production build: Tab to a long note beyond the table's edge (1440, 1920)
  // opened the float, and the focus's own scroll into view closed it 15ms later. Keyboard never reached the note.
  it('moves along with a scroll that keeps its mark in sight: keyboard focus scrolls it into view and the float stays', async () => {
    const view = await mountText()
    const el = view.element as HTMLElement
    document.elementFromPoint = () => el
    const matches = el.matches.bind(el)
    vi.spyOn(el, 'matches').mockImplementation((selector: string) => selector === ':focus-visible' || matches(selector))
    el.focus()
    await view.vm.$nextTick()
    expect(popover()?.style.left).toBe('40px')
    // The focus's scroll into view: the mark is now 30px further left, still in sight; the float follows it.
    el.getBoundingClientRect = () => ({ x: 10, y: 100, left: 10, top: 100, right: 410, bottom: 120, width: 400, height: 20, toJSON: () => ({}) })
    el.parentElement!.dispatchEvent(new Event('scroll'))
    await view.vm.$nextTick()
    expect(popover()!.style.left).toBe('10px')
    expect(popover()!.textContent).toBe(text)
  })
  // Round 18 (G6): the full text is reachable. Until round 18 the float took no pointer and cut what did not fit its
  // room, so the end of a long note could not be read.
  describe('the full text within reach (round 18)', () => {
    const pointerTo = (type: string, relatedTarget: EventTarget | null) => Object.assign(new Event(type), { pointerType: 'mouse', relatedTarget })

    it('stays open while the mouse moves into the float, and closes when it leaves the float', async () => {
      const view = await mountText()
      view.element.dispatchEvent(pointer('pointerenter', 'mouse'))
      await view.vm.$nextTick()
      const pop = popover()!
      view.element.dispatchEvent(pointerTo('pointerleave', pop))
      await view.vm.$nextTick()
      expect(popover()).not.toBeNull()
      pop.dispatchEvent(pointerTo('pointerleave', document.body))
      await view.vm.$nextTick()
      expect(popover()).toBeNull()
    })

    it('scrolls inside instead of cutting: it takes the pointer and its own scroll moves nothing', async () => {
      const view = await mountText()
      view.element.dispatchEvent(pointer('pointerenter', 'mouse'))
      await view.vm.$nextTick()
      const pop = popover()!
      const top = pop.style.top
      pop.dispatchEvent(new Event('scroll'))
      await view.vm.$nextTick()
      expect(popover()).not.toBeNull()
      expect(popover()!.style.top).toBe(top)
      // A press inside it (to scroll or select) does not close it.
      pop.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      await view.vm.$nextTick()
      expect(popover()).not.toBeNull()
      const { readFileSync } = await import('node:fs')
      const { resolve } = await import('node:path')
      const css = /\.ttp-pop \{([^}]*)\}/.exec(readFileSync(resolve(__dirname, '../TruncatedTextPopover.vue'), 'utf8'))![1]
      expect(css).toMatch(/overflow-y: auto;/)
      expect(css).not.toMatch(/pointer-events: none/)
      expect(css).not.toMatch(/overflow: hidden/)
    })

    it('scrolls from the keyboard on its mark: arrows, Page Up / Down, Home and End', async () => {
      const view = await mountText()
      await view.get('.ttp').trigger('keydown', { key: 'Enter' })
      const pop = popover()!
      Object.defineProperty(pop, 'scrollHeight', { configurable: true, value: 600 })
      Object.defineProperty(pop, 'clientHeight', { configurable: true, value: 200 })
      await view.get('.ttp').trigger('keydown', { key: 'ArrowDown' })
      expect(pop.scrollTop).toBe(32)
      await view.get('.ttp').trigger('keydown', { key: 'PageDown' })
      expect(pop.scrollTop).toBe(32 + 176)
      await view.get('.ttp').trigger('keydown', { key: 'Home' })
      expect(pop.scrollTop).toBe(0)
      expect(popover()).not.toBeNull()
    })

    it('is at least 240px wide and shifted inside the viewport', async () => {
      const view = await mountText()
      const el = view.element as HTMLElement
      el.getBoundingClientRect = () => ({ x: 1000, y: 100, left: 1000, top: 100, right: 1020, bottom: 120, width: 20, height: 20, toJSON: () => ({}) })
      el.dispatchEvent(pointer('pointerenter', 'mouse'))
      await view.vm.$nextTick()
      expect(popover()!.style.width).toBe('240px')
      expect(popover()!.style.left).toBe(`${window.innerWidth - 240 - 8}px`)
    })
  })
})

