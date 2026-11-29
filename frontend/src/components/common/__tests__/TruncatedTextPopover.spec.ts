import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import TruncatedTextPopover from '../TruncatedTextPopover.vue'
import { foldSegments } from '../truncatedText'

const text = 'First line\nA description long enough to be clamped'
let wrapper: VueWrapper | undefined
let resize: (() => void) | null = null

/**
 * jsdom has no layout: 20px lines of 20 characters each, measured in the component's hidden probe (the info mark's
 * room counts as two characters); the root is `width` wide.
 */
const mountText = async (props: { enabled?: boolean; text?: string } = {}, clamp = 'line-clamp-1', top = 100) => {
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
  wrapper = mount(TruncatedTextPopover, { props: { text, enabled: true, ...props }, attrs: { class: clamp }, attachTo: host })
  const el = wrapper.element as HTMLElement
  setWidth(el, 400)
  el.getBoundingClientRect = () => ({ x: 40, y: top, left: 40, top, right: 440, bottom: top + 20, width: 400, height: 20, toJSON: () => ({}) })
  const probe = wrapper.get('.ttp__probe').element as HTMLElement
  probe.getBoundingClientRect = () => {
    const len = (probe.textContent ?? '').length + (probe.querySelector('.ttp__mark-room') ? 2 : 0)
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
  document.body.innerHTML = ''
})

describe('foldSegments', () => {
  it('splits by lines and sentences, each keeping its ending', () => {
    expect(foldSegments('一句。两句；三\n四')).toEqual(['一句。', '两句；', '三\n', '四'])
    expect(foldSegments('One. Two! Three')).toEqual(['One. ', 'Two! ', 'Three'])
    expect(foldSegments('v1.2 keeps its dot')).toEqual(['v1.2 keeps its dot'])
    expect(foldSegments('')).toEqual([])
  })
})

describe('TruncatedTextPopover', () => {
  it('shows the whole segments that fit and folds the rest away whole, with no "…"', async () => {
    const view = await mountText()
    expect(view.get('.ttp__text').text()).toBe('First line')
    expect(view.text()).not.toContain('…')
    expect(view.classes()).toContain('is-folded')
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
    expect(view.get('.ttp__text').text()).toBe('')
    expect(view.classes()).toContain('is-folded')
    const el = view.element as HTMLElement
    setWidth(el, 0)
    resize?.()
    await flushPromises()
    expect(view.get('.ttp__text').text()).toBe('')
    expect(view.classes()).toContain('is-folded')
    setWidth(el, 400)
    resize?.()
    await flushPromises()
    expect(view.get('.ttp__text').text()).toBe('')
    expect(getComputedStyle(el).display).not.toBe('none')
  })

  it('closes when any scroll container scrolls', async () => {
    const view = await mountText()
    view.element.dispatchEvent(pointer('pointerenter', 'mouse'))
    await view.vm.$nextTick()
    // scroll 事件不冒泡，只有捕获阶段的监听能收到列表自身的滚动
    view.element.parentElement!.dispatchEvent(new Event('scroll'))
    await view.vm.$nextTick()
    expect(popover()).toBeNull()
  })
})
