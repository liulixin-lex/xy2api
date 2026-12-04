import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, h, ref, withDirectives } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'

import { followAnchor, vTip, type TipContent } from '../tip'

const content = ref<TipContent>('')
const Host = defineComponent({ setup: () => () => withDirectives(h('button', { type: 'button' }, 'x'), [[vTip, content.value]]) })

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function hover(el: Element) {
  vi.useFakeTimers()
  el.dispatchEvent(new Event('mouseenter'))
  vi.advanceTimersByTime(400)
}
const tip = () => document.getElementById('sq-tip')!
const texts = (selector: string) => Array.from(tip().querySelectorAll(selector), (el) => el.textContent)

describe('round 19 overlay scroll batching', () => {
  it('reads both anchors before committing, ignoring unrelated scrolls and closed anchors', () => {
    vi.useFakeTimers()
    const host = document.body.appendChild(document.createElement('div'))
    const elsewhere = document.body.appendChild(document.createElement('div'))
    const events: string[] = []
    const track = (id: string) => {
      const anchor = host.appendChild(document.createElement('button'))
      const detached = vi.fn()
      const follower = followAnchor(anchor, () => {
        events.push('read ' + id)
        return () => { events.push('write ' + id) }
      }, detached)
      return { anchor, detached, ...follower }
    }
    const a = track('a')
    const b = track('b')
    try {
      elsewhere.dispatchEvent(new Event('scroll'))
      vi.advanceTimersToNextFrame()
      expect(events).toEqual([])
      host.dispatchEvent(new Event('scroll'))
      host.dispatchEvent(new Event('scroll'))
      document.dispatchEvent(new Event('scroll'))
      expect(events).toEqual([])
      vi.advanceTimersToNextFrame()
      expect(events).toEqual(['read a', 'read b', 'write a', 'write b'])
      events.length = 0
      a.stop()
      b.anchor.remove()
      document.dispatchEvent(new Event('scroll'))
      vi.advanceTimersToNextFrame()
      expect(b.detached).toHaveBeenCalledOnce()
      expect(events).toEqual([])
    } finally {
      a.stop()
      b.stop()
    }
  })

  it('closes on an anchor taken out of the page, not on one that was never in it', () => {
    const outside = document.createElement('button')
    const detached = vi.fn()
    const placed = vi.fn()
    const follower = followAnchor(outside, () => placed, detached)
    try {
      follower.place()
      expect(detached).not.toHaveBeenCalled()
      expect(placed).toHaveBeenCalledOnce()
    } finally {
      follower.stop()
    }
  })
})

// Tip cards (12.7): data in rows and columns, built from text nodes.
describe('v-tip cards', () => {
  it('draws the title, the state with its dot, the column heads and the rows, the first and the note column marked', () => {
    content.value = {
      title: '晨星组',
      chip: { text: '后排', tone: 'back', dot: true },
      head: ['模型', '原因', '恢复'],
      rows: [['Astra', { text: '首字超限', tone: 'back' }, '15m 后恢复'], ['<b>x</b>', 'y', '']]
    }
    hover(mount(Host, { attachTo: document.body }).element)
    expect(tip().classList.contains('sq-tip--card')).toBe(true)
    expect(texts('.sq-tip__title')).toEqual(['晨星组'])
    const chip = tip().querySelector('.sq-tip__chip')!
    expect([chip.textContent, chip.classList.contains('sq-tip__tone--back'), !!chip.querySelector('.sq-tip__dot')]).toEqual(['后排', true, true])
    expect(texts('.sq-tip__h')).toEqual(['模型', '原因', '恢复'])
    expect(texts('.sq-tip__c')).toEqual(['Astra', '首字超限', '15m 后恢复', '<b>x</b>', 'y', ''])
    expect(tip().querySelector('b')).toBeNull()
    expect(texts('.sq-tip__first')).toEqual(['模型', 'Astra', '<b>x</b>'])
    expect(texts('.sq-tip__end')).toEqual(['恢复', '15m 后恢复', ''])
    expect(tip().querySelectorAll('.sq-tip__c.sq-tip__tone--back')).toHaveLength(1)
  })

  // A card of lines keeps one width (the widest case of each column, drawn as an invisible row of no height); without
  // rows there is nothing to size.
  it('adds the widest cases of the columns as an invisible last row, and gives back the row gap it adds', () => {
    content.value = { title: 'g', rows: [['m', '首字', '8.0 / 5', '11:32 复核']], sizer: ['', '首字\n报错', '100.0 / 99.9', '00:00 复核'] }
    hover(mount(Host, { attachTo: document.body }).element)
    expect(tip().querySelector('.sq-tip__grid')!.classList.contains('sq-tip__grid--sized')).toBe(true)
    expect(texts('.sq-tip__sizer')).toEqual(['', '首字\n报错', '100.0 / 99.9', '00:00 复核'])
    // The rows stay what they were: the sizer cells come after them, in the same columns.
    expect(texts('.sq-tip__c:not(.sq-tip__sizer)')).toEqual(['m', '首字', '8.0 / 5', '11:32 复核'])
    expect(texts('.sq-tip__end')).toEqual(['11:32 复核', '00:00 复核'])
    const file = '../../styles/schedQuality.css'
    const css = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
    expect(css).toMatch(/\.sq-tip__sizer \{ height: 0; visibility: hidden; white-space: pre; \}/)
    expect(css).toMatch(/\.sq-tip__grid \{\s+display: grid;\s+gap: 5px 14px;/)
    expect(css).toMatch(/\.sq-tip__grid--sized \{ margin-bottom: -5px; \}/)
    document.body.innerHTML = ''
    content.value = { title: 'g', rows: [], sizer: ['a', 'b'] }
    hover(mount(Host, { attachTo: document.body }).element)
    expect(tip().querySelector('.sq-tip__sizer')).toBeNull()
  })

  // The recent status's card (wrapEnd) wraps its notes on a narrow screen; every other card keeps the note whole and
  // lets the label and value give way, as before.
  it('keeps the note column whole by default, and wraps it in what is left only when the card asks (wrapEnd)', () => {
    const grid = (card: TipContent) => {
      content.value = card
      hover(mount(Host, { attachTo: document.body }).element)
      const el = tip().querySelector<HTMLElement>('.sq-tip__grid')!
      // jsdom writes 0 as 0px.
      return [el.className, el.style.gridTemplateColumns.replaceAll('0px', '0')]
    }
    const rows = [['首字中位', '7.0s', '8 次，含超时 2 次 · 样本不足']]
    expect(grid({ title: 'g', rows })).toEqual(['sq-tip__grid', 'repeat(2, minmax(0, max-content)) minmax(max-content, 1fr)'])
    expect(grid({ title: 'g', rows, wrapEnd: true })).toEqual(['sq-tip__grid sq-tip__grid--wrap', 'repeat(2, max-content) minmax(0, 1fr)'])
    // Two columns have no note to wrap.
    expect(grid({ title: 'g', rows: [['豁免至', '长期']], wrapEnd: true })).toEqual(['sq-tip__grid', 'repeat(2, minmax(0, max-content))'])
    // A variable, not a literal: Vite rewrites new URL('<literal>', import.meta.url) into an asset URL.
    const file = '../../styles/schedQuality.css'
    const css = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
    expect(css).toMatch(/\.sq-tip__grid--wrap \.sq-tip__end \{ white-space: normal; overflow-wrap: anywhere; \}/)
  })

  it('has no note column with two columns, and no data area without rows', () => {
    content.value = { title: 'g', rows: [['豁免至', '长期']] }
    hover(mount(Host, { attachTo: document.body }).element)
    expect(texts('.sq-tip__first')).toEqual(['豁免至'])
    expect(tip().querySelector('.sq-tip__end')).toBeNull()

    content.value = { title: 'g', chip: { text: '无质量数据', tone: 'muted' } }
    hover(mount(Host, { attachTo: document.body }).element)
    expect(tip().querySelector('.sq-tip__grid')).toBeNull()
    expect(tip().querySelector('.sq-tip__dot')).toBeNull()
  })

  it('goes back to plain text when the next tip is a string, and redraws a shown tip whose value changes', async () => {
    content.value = { title: 'g', rows: [['a', 'b']] }
    const wrapper = mount(Host, { attachTo: document.body })
    hover(wrapper.element)
    content.value = 'line 1\nline 2'
    await wrapper.vm.$nextTick()
    expect(tip().className).toBe('sq-tip')
    expect(tip().children).toHaveLength(0)
    expect(tip().textContent).toBe('line 1\nline 2')
  })

  it('goes below when it does not fit above, and against the bottom edge when it fits neither', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(500)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    content.value = 'tip'
    const el = mount(Host, { attachTo: document.body }).element as HTMLElement
    const at = (top: number) => {
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top, bottom: top + 20, left: 100, width: 40, height: 20 } as DOMRect)
      el.dispatchEvent(new Event('mouseleave'))
      hover(el)
      vi.useRealTimers()
      return tip().style.top
    }
    expect(window.innerHeight).toBe(768)
    expect(at(600)).toBe('94px')
    expect(at(100)).toBe('126px')
    expect(at(300)).toBe('260px')
  })

  it('takes a 320px viewport less 8px each side as its largest size before it is measured, then stays on screen (12.12-2)', () => {
    vi.stubGlobal('innerWidth', 320)
    vi.stubGlobal('innerHeight', 568)
    // The room the card has when it is measured; the browser sizes it to that room at most (304px wide here).
    const room: string[] = []
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      room.push(this.style.getPropertyValue('--tip-room-w'), this.style.getPropertyValue('--tip-room-h'))
      return 304
    })
    content.value = { title: '晨星组', head: ['模型', '原因', '恢复'], rows: [['Astra', '首字超限', '15m 后恢复']] }
    const el = mount(Host, { attachTo: document.body }).element as HTMLElement
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 300, bottom: 320, left: 290, width: 24, height: 20 } as DOMRect)
    hover(el)
    expect(room).toEqual(['304px', '552px'])
    expect(tip().style.left).toBe('8px')
  })
})

// Round 19: a tip follows its visible trigger. Tab below the fold would otherwise scroll the trigger in smoothly (html
// has scroll-behavior: smooth), so v-tip scrolls it in at once itself and shows the tip two frames later. A focus from
// anywhere else (a script giving it back with preventScroll) leaves the page where it is.
describe('v-tip on keyboard focus and scroll', () => {
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  const scroll = () => document.dispatchEvent(new Event('scroll'))
  const shown = () => !(document.getElementById('sq-tip')?.hidden ?? true)
  const focusHost = () => {
    const el = mount(Host, { attachTo: document.body }).element as HTMLElement
    el.focus()
    return el
  }
  /** Tab's own focus: the key goes down, the browser moves the focus, the key comes up. */
  const tabTo = (el: HTMLElement) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    el.focus()
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab' }))
  }
  /** A target at `top` (the viewport is 768px high) whose scrollIntoView brings it to 700 and records smoothness. */
  const offScreen = (top: number) => {
    const el = mount(Host, { attachTo: document.body }).element as HTMLElement
    let at = top
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => ({ top: at, bottom: at + 20, left: 100, right: 124, width: 24, height: 20 }) as DOMRect)
    const jumps: [ScrollIntoViewOptions | boolean | undefined, string][] = []
    el.scrollIntoView = vi.fn((options?: ScrollIntoViewOptions | boolean) => {
      jumps.push([options, document.documentElement.style.scrollBehavior])
      at = 700
    })
    return { el, jumps }
  }
  afterEach(() => {
    document.documentElement.style.scrollBehavior = ''
    delete document.documentElement.dataset.motion
  })

  it('scrolls an off-screen target in at once (smooth scrolling off for the call), then shows its tip and follows the anchor on later scrolls (round 19)', async () => {
    content.value = 'tip text'
    document.documentElement.style.scrollBehavior = 'smooth'
    const { el, jumps } = offScreen(900)
    tabTo(el)
    expect(jumps).toEqual([[{ block: 'nearest', inline: 'nearest' }, 'auto']])
    expect(document.documentElement.style.scrollBehavior).toBe('smooth')
    // The jump's scroll event comes with the next frame, before the tip shows.
    scroll()
    await frame()
    expect(shown()).toBe(false)
    await frame()
    expect([shown(), el.getAttribute('aria-describedby'), tip().style.top]).toEqual([true, 'sq-tip', '694px'])
    // Round 19: the next scroll updates an open tip in a single frame.
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 660, bottom: 680, left: 100, right: 124, width: 24, height: 20 } as DOMRect)
    scroll()
    await frame()
    expect([shown(), el.getAttribute('aria-describedby'), tip().style.translate]).toEqual([true, 'sq-tip', '0px -40px'])
  })

  it('shows the tip however the scroll events come while it waits (滚、滚、静、滚、静、静); none for a target in view', async () => {
    content.value = 'tip text'
    const { el, jumps } = offScreen(-200)
    tabTo(el)
    scroll()
    scroll()
    await frame()
    scroll()
    await frame()
    await frame()
    expect([shown(), el.getAttribute('aria-describedby'), jumps.length]).toEqual([true, 'sq-tip', 1])
    el.blur()
    // In view: no scrolling, the tip two frames later.
    const inView = mount(Host, { attachTo: document.body }).element as HTMLElement
    inView.scrollIntoView = vi.fn()
    inView.focus()
    await frame()
    await frame()
    expect(shown()).toBe(true)
    expect(inView.scrollIntoView).not.toHaveBeenCalled()
  })

  it('works the same under reduced motion (no smooth scrolling to stop)', async () => {
    content.value = 'tip text'
    document.documentElement.dataset.motion = 'reduce'
    const { el, jumps } = offScreen(900)
    tabTo(el)
    await frame()
    await frame()
    expect([jumps.length, shown(), document.documentElement.style.scrollBehavior]).toEqual([1, true, ''])
  })

  // A closing panel gives the focus back to its opener with preventScroll: the page must stay where the user left it.
  it('scrolls nothing for a focus that is not Tab\'s, and still shows the tip; Tab state does not outlive its key', async () => {
    content.value = 'tip text'
    const { el, jumps } = offScreen(900)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    el.focus({ preventScroll: true })
    await frame()
    await frame()
    expect([jumps.length, shown(), el.getAttribute('aria-describedby')]).toEqual([0, true, 'sq-tip'])
    el.blur()
    // A Tab that has come up, or a press after it, no longer counts for a later focus.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab' }))
    el.focus()
    el.blur()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    window.dispatchEvent(new Event('pointerdown'))
    el.focus()
    expect(jumps.length).toBe(0)
  })

  // The Tab mark belongs to the focus that Tab lands on, with a v-tip or not: a script's focus elsewhere while the key
  // is still down (here onto an off-screen recent cell) is not Tab's and scrolls nothing.
  it('lets only the element Tab lands on scroll: not one a script focuses while Tab is still down', async () => {
    content.value = 'tip text'
    const plain = document.createElement('button')
    document.body.appendChild(plain)
    const { el, jumps } = offScreen(1500)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    plain.focus()
    el.focus({ preventScroll: true })
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab' }))
    await frame()
    await frame()
    expect([jumps.length, shown()]).toEqual([0, true])
    el.blur()
    // Tab straight onto it: the jump, then the tip.
    tabTo(el)
    await frame()
    await frame()
    expect([jumps.length, shown(), el.getAttribute('aria-describedby')]).toEqual([1, true, 'sq-tip'])
  })

  // A table's sticky header covers the top of its scroll box (DataTable: scroll-padding-top, both rows of a grouped
  // header); an element under it, or whose scroll-margin (the recent cell's ring) is, is not in view and is scrolled.
  it('takes the box\'s scroll-padding and the element\'s scroll-margin as out of view, as the browser does', () => {
    content.value = 'tip text'
    const box = document.createElement('div')
    box.style.overflow = 'auto'
    box.style.scrollPaddingTop = '105.5px'
    document.body.appendChild(box)
    vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 700, left: 0, right: 1000 } as DOMRect)
    const el = mount(Host, { attachTo: box }).element as HTMLElement
    let at = 150
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => ({ top: at, bottom: at + 20, left: 100, right: 124, width: 24, height: 20 }) as DOMRect)
    const jump = vi.fn(() => { at = 220 })
    el.scrollIntoView = jump
    // Under the 105.5px header (it ends at 205.5).
    tabTo(el)
    expect(jump).toHaveBeenCalledTimes(1)
    el.blur()
    // Clear of the header, but not its 10px scroll-margin: still scrolled. Clear of both: left alone.
    el.style.scrollMarginTop = '10px'
    at = 212
    tabTo(el)
    el.blur()
    at = 216
    tabTo(el)
    expect(jump).toHaveBeenCalledTimes(2)
  })

  // A tip target in the sticky header itself (a grouped column's mark) is not covered by the header: Tab onto it
  // scrolls nothing, while a body element at the same place is under the header and is scrolled.
  it('does not count the sticky header as covering an element inside it', () => {
    content.value = 'tip text'
    const box = document.createElement('div')
    box.style.overflow = 'auto'
    box.style.scrollPaddingTop = '105.5px'
    box.innerHTML = '<table><thead><tr><th></th></tr></thead><tbody><tr><td></td></tr></tbody></table>'
    document.body.appendChild(box)
    vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 700, left: 0, right: 1000 } as DOMRect)
    const place = (el: HTMLElement) => {
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 130, bottom: 150, left: 100, right: 124, width: 24, height: 20 } as DOMRect)
      el.scrollIntoView = vi.fn()
      return el
    }
    const inHead = place(mount(Host, { attachTo: box.querySelector('th')! }).element as HTMLElement)
    tabTo(inHead)
    expect(inHead.scrollIntoView).not.toHaveBeenCalled()
    inHead.blur()
    const inBody = place(mount(Host, { attachTo: box.querySelector('td')! }).element as HTMLElement)
    tabTo(inBody)
    expect(inBody.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  // The root's own declaration goes back with its priority: smooth !important stays important.
  it('puts the root\'s scroll-behavior back with its priority, or removes it when there was none', () => {
    content.value = 'tip text'
    const style = document.documentElement.style
    style.setProperty('scroll-behavior', 'smooth', 'important')
    const seen: string[] = []
    const { el } = offScreen(900)
    el.scrollIntoView = vi.fn(() => {
      seen.push(`${style.getPropertyValue('scroll-behavior')} ${style.getPropertyPriority('scroll-behavior')}`)
    })
    tabTo(el)
    expect([seen, style.getPropertyValue('scroll-behavior'), style.getPropertyPriority('scroll-behavior')]).toEqual([['auto important'], 'smooth', 'important'])
    el.blur()
    style.removeProperty('scroll-behavior')
    tabTo(el)
    expect([seen.length, style.cssText]).toEqual([2, ''])
  })

  it('cancels a tip waiting to show on Escape (kept from the page with no layer open) and on blur', async () => {
    content.value = 'tip text'
    const el = focusHost()
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    document.dispatchEvent(escape)
    expect(escape.defaultPrevented).toBe(true)
    await frame()
    await frame()
    expect([shown(), el.getAttribute('aria-describedby')]).toEqual([false, null])
    el.blur()
    el.focus()
    el.blur()
    await frame()
    await frame()
    expect(shown()).toBe(false)
  })

  it('round 19: keeps a visible hover anchor, and closes when its scroll takes it offscreen', async () => {
    content.value = 'tip text'
    const hovered = mount(Host, { attachTo: document.body }).element as HTMLElement
    hover(hovered)
    vi.useRealTimers()
    expect(shown()).toBe(true)
    scroll()
    await frame()
    expect([shown(), hovered.getAttribute('aria-describedby')]).toEqual([true, 'sq-tip'])
    hovered.dispatchEvent(new Event('mouseleave'))

    const focused = focusHost()
    await frame()
    await frame()
    expect(shown()).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(shown()).toBe(false)
    hover(focused)
    vi.useRealTimers()
    expect([shown(), document.activeElement === focused]).toEqual([true, true])
    vi.spyOn(focused, 'getBoundingClientRect').mockReturnValue({ top: -40, bottom: -20, width: 24, height: 20 } as DOMRect)
    scroll()
    await frame()
    expect([shown(), focused.getAttribute('aria-describedby')]).toEqual([false, null])
  })

  it('closes a shown keyboard-focused tip on Escape and on blur', async () => {
    content.value = 'tip text'
    const el = focusHost()
    await frame()
    await frame()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect([shown(), el.getAttribute('aria-describedby')]).toEqual([false, null])
    el.blur()
    el.focus()
    await frame()
    await frame()
    expect(shown()).toBe(true)
    el.blur()
    expect([shown(), el.getAttribute('aria-describedby')]).toEqual([false, null])
  })

  // A fixed box is as wide as its text but no wider than the room right of its left: measured at its last left, a tip
  // after one further right came out narrower and moved on the next showing (320px screen).
  it('measures where nothing squeezes it: the same place on a narrow screen whichever tip showed before', () => {
    vi.stubGlobal('innerWidth', 320)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const room = this.style.width === 'max-content' ? 304 : 320 - (Number.parseFloat(this.style.left) || 0)
      return Math.min((this.textContent?.length ?? 0) * 10, room)
    })
    const tipOn = (text: string, left: number) => {
      const el = mount(defineComponent({ setup: () => () => withDirectives(h('button', { type: 'button' }, 'x'), [[vTip, text]]) }), { attachTo: document.body }).element as HTMLElement
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 300, bottom: 320, left, width: 24, height: 20 } as DOMRect)
      return el
    }
    const right = tipOn('ok', 290)
    const wide = tipOn('x'.repeat(30), 150)
    const showOn = (el: HTMLElement) => {
      hover(el)
      const at = [tip().style.left, tip().style.top]
      el.dispatchEvent(new Event('mouseleave'))
      return at
    }
    expect(showOn(right)).toEqual(['292px', '294px'])
    expect(showOn(wide)).toEqual(['12px', '294px'])
    expect(showOn(wide)).toEqual(['12px', '294px'])
  })
})

// Round 11 (M): the tip fades in out of its target's side and fades out as an aria-hidden copy; its state is at once.
describe('v-tip coming and going', () => {
  afterEach(() => {
    delete document.documentElement.dataset.motion
  })
  function rig() {
    document.documentElement.dataset.motion = 'full'
    const calls: Array<{ el: Element; frames: Keyframe[]; anim: { onfinish: null | (() => void) } }> = []
    // jsdom has no Web Animations: give elements a recording animate() for this test only.
    const proto = HTMLElement.prototype as unknown as { animate?: unknown }
    proto.animate = function (this: HTMLElement, frames: Keyframe[]) {
      const anim = { onfinish: null }
      calls.push({ el: this, frames, anim })
      return anim
    }
    onTestFinished(() => {
      delete proto.animate
    })
    return calls
  }

  it('fades in once when it appears, and leaves a fading copy while the tip itself is hidden at once', () => {
    const calls = rig()
    content.value = 'Copied'
    const el = mount(Host, { attachTo: document.body }).element as HTMLElement
    hover(el)
    expect(tip().hidden).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0].el).toBe(tip())
    expect(calls[0].frames[0]).toMatchObject({ opacity: 0 })
    expect(calls[0].frames.at(-1)).toMatchObject({ opacity: 1, transform: 'none' })

    el.dispatchEvent(new Event('mouseleave'))
    expect(tip().hidden).toBe(true)
    expect(el.getAttribute('aria-describedby')).toBeNull()
    const ghost = document.querySelector('.sq-tip--leaving') as HTMLElement
    expect(ghost).not.toBeNull()
    expect(ghost.id).toBe('')
    expect(ghost.getAttribute('aria-hidden')).toBe('true')
    expect(ghost.hasAttribute('role')).toBe(false)
    expect(calls.at(-1)?.el).toBe(ghost)
    calls.at(-1)?.anim.onfinish?.()
    expect(document.querySelector('.sq-tip--leaving')).toBeNull()
  })

  it('does not animate under reduced motion', () => {
    const calls = rig()
    document.documentElement.dataset.motion = 'reduce'
    content.value = 'Copied'
    const el = mount(Host, { attachTo: document.body }).element as HTMLElement
    hover(el)
    el.dispatchEvent(new Event('mouseleave'))
    expect(calls).toHaveLength(0)
    expect(document.querySelector('.sq-tip--leaving')).toBeNull()
  })
})
