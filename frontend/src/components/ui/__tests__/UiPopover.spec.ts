import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import UiPopover from '../UiPopover.vue'
import { closeOverlay, openOverlay } from '@/utils/overlayStack'

// (a phone's sheet has a grab with an accessible name)
vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key })
}))

const wrappers: VueWrapper[] = []
const html = document.documentElement

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect
}

/** A trigger at the given place, and a popover bound to it with v-model:open. */
function popover(props: Record<string, unknown> = {}, at = rect(100, 50, 80, 30)) {
  const anchor = document.body.appendChild(document.createElement('button'))
  anchor.textContent = 'Trigger'
  anchor.getBoundingClientRect = () => at
  const w = mount(UiPopover, {
    props: { open: false, anchor, ...props, 'onUpdate:open': (v: boolean) => w.setProps({ open: v }) } as never,
    slots: { default: '<button class="inside">Inside</button>' },
    attachTo: document.body
  })
  wrappers.push(w)
  return { w, anchor }
}

const panel = () => document.body.querySelector<HTMLElement>('.pop')

// Round 19: desktop panels move from the viewport origin with a single translate.
function screenPosition() {
  const [left, top] = (panel()?.style.translate || '0px 0px').split(' ')
  return { left, top: top ?? '0px' }
}

async function settle() {
  for (let i = 0; i < 4; i++) await nextTick()
}

function press(target: Element) {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
}

function escape() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

/** jsdom has no layout: the panel measures 200 × 100. */
function stubPanelSize() {
  // with a size the lens tries to draw its maps; jsdom has no canvas
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('pop') ? 200 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('pop') ? 100 : 0
  })
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete html.dataset.motion
  document.body.innerHTML = ''
})

describe('UiPopover · opening', () => {
  it('renders nothing while closed', () => {
    popover()
    expect(panel()).toBeNull()
  })

  it('teleports to body when opened and grows in from its closed layout without waiting frames', async () => {
    const { w, anchor } = popover({ ariaLabel: 'Filters' })
    // The panel is measured (position) while still closed: its closed style is the transition's start.
    const openWhenMeasured: boolean[] = []
    const at = anchor.getBoundingClientRect
    anchor.getBoundingClientRect = () => {
      openWhenMeasured.push(!!panel()?.classList.contains('is-open'))
      return at()
    }
    await w.setProps({ open: true })
    await settle()
    const p = panel()
    expect(p?.parentElement).toBe(document.body)
    expect(p?.getAttribute('role')).toBe('dialog')
    expect(p?.getAttribute('aria-label')).toBe('Filters')
    expect(p?.getAttribute('tabindex')).toBe('-1')
    expect(p?.querySelector('.inside')).not.toBeNull()
    expect(Number(p?.style.zIndex)).toBeGreaterThanOrEqual(50)
    expect(openWhenMeasured[0]).toBe(false)
    // No animation frames needed (two rAFs used to delay it by ~33ms)
    expect(p?.classList.contains('is-open')).toBe(true)
  })

  it('shows at once with reduced motion', async () => {
    html.dataset.motion = 'reduce'
    const { w } = popover()
    await w.setProps({ open: true })
    await settle()
    expect(panel()?.classList.contains('is-open')).toBe(true)
  })

  it('can mount open', async () => {
    popover({ open: true })
    await settle()
    expect(panel()).not.toBeNull()
  })

  it('takes role, padding, a minimum width and a panel class', async () => {
    const { w } = popover({ role: 'listbox', padded: true, minWidth: 240, panelClass: 'pop--x' })
    await w.setProps({ open: true })
    await settle()
    const p = panel()
    expect(p?.getAttribute('role')).toBe('listbox')
    expect(p?.classList.contains('pop--pad')).toBe(true)
    expect(p?.classList.contains('pop--x')).toBe(true)
    expect(p?.style.minWidth).toBe('240px')
  })
})

describe('UiPopover · position', () => {
  it('bottom-start: under the trigger, aligned to its left edge', async () => {
    stubPanelSize()
    const { w } = popover()
    await w.setProps({ open: true })
    await settle()
    expect(screenPosition().left).toBe('100px')
    expect(screenPosition().top).toBe('86px')
    expect(panel()?.classList.contains('is-above')).toBe(false)
  })

  it('bottom-end: aligned to the trigger\'s right edge', async () => {
    stubPanelSize()
    const { w } = popover({ placement: 'bottom-end' }, rect(400, 50, 80, 30))
    await w.setProps({ open: true })
    await settle()
    expect(screenPosition().left).toBe('280px')
  })

  it('stays inside the viewport', async () => {
    stubPanelSize()
    const { w } = popover({}, rect(1000, 50, 20, 30))
    await w.setProps({ open: true })
    await settle()
    expect(screenPosition().left).toBe(`${window.innerWidth - 200 - 8}px`)
  })

  it('flips above when there is no room below', async () => {
    stubPanelSize()
    const { w } = popover({}, rect(100, 700, 80, 30))
    await w.setProps({ open: true })
    await settle()
    expect(panel()?.classList.contains('is-above')).toBe(true)
    expect(screenPosition().top).toBe(`${700 - 100 - 6}px`)
  })

  it('follows a same-size trigger moved by layout without a scroll or resize event (round 19)', async () => {
    let reportMove!: () => void
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(el: HTMLElement) {
        reportMove = () => this.callback([{ boundingClientRect: el.getBoundingClientRect(), intersectionRatio: 0 } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      disconnect() {}
    })
    stubPanelSize()
    const { w, anchor } = popover()
    await w.setProps({ open: true })
    await settle()
    expect(screenPosition().top).toBe('86px')
    anchor.getBoundingClientRect = () => rect(100, 125, 80, 30)
    reportMove()
    vi.advanceTimersToNextFrame()
    await nextTick()
    expect(screenPosition().top).toBe('161px')
  })

  it('follows the trigger on resize', async () => {
    stubPanelSize()
    const { w, anchor } = popover()
    await w.setProps({ open: true })
    await settle()
    anchor.getBoundingClientRect = () => rect(300, 50, 80, 30)
    window.dispatchEvent(new Event('resize'))
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('scroll'))
    // Placed once, in the next frame (round 11: not once per event)
    await nextTick()
    expect(screenPosition().left).toBe('100px')
    vi.advanceTimersToNextFrame()
    await nextTick()
    // Round 19: the painted position moves with a single translation.
    expect(screenPosition().left).toBe('300px')
  })
})

// Round 18 fix pass (R-render #4, R-logic #6, G6): the side with more room, capped to it; follows the page's reflow;
// closes once its trigger has scrolled out of view.
describe('UiPopover · room', () => {
  function stubHeight(h: number) {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('pop') ? 200 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      // capped: its max-height (as the browser would lay it out)
      return this.classList.contains('pop') ? Math.min(h, parseFloat(this.style.maxHeight) || Infinity) : 0
    })
  }

  it('stays below, capped to the room there, when below has more room than above', async () => {
    stubHeight(500)
    const { w } = popover({}, rect(100, 300, 80, 30))
    await w.setProps({ open: true })
    await settle()
    const room = window.innerHeight - 8 - 336
    expect(panel()?.classList.contains('is-above')).toBe(false)
    expect(screenPosition().top).toBe('336px')
    expect(panel()?.style.maxHeight).toBe(`${room}px`)
    expect(panel()?.style.overflowY).toBe('auto')
  })

  it('opens above, capped to the room there, when above has more room', async () => {
    stubHeight(600)
    const { w } = popover({}, rect(100, 500, 80, 30))
    await w.setProps({ open: true })
    await settle()
    expect(panel()?.classList.contains('is-above')).toBe(true)
    expect(panel()?.style.maxHeight).toBe(`${500 - 6 - 8}px`)
    expect(screenPosition().top).toBe('8px')
  })

  it('drops the cap when the room comes back, and keeps a panel that fits uncapped', async () => {
    stubHeight(500)
    const { w, anchor } = popover({}, rect(100, 300, 80, 30))
    await w.setProps({ open: true })
    await settle()
    expect(panel()?.style.maxHeight).not.toBe('')
    anchor.getBoundingClientRect = () => rect(100, 20, 80, 30)
    window.dispatchEvent(new Event('resize'))
    vi.advanceTimersToNextFrame()
    await nextTick()
    expect(panel()?.style.maxHeight).toBe('')
    expect(screenPosition().top).toBe('56px')
  })

  it('closes once its trigger has scrolled out of view', async () => {
    stubHeight(100)
    const { w, anchor } = popover()
    await w.setProps({ open: true })
    await settle()
    anchor.getBoundingClientRect = () => rect(100, -60, 80, 30)
    window.dispatchEvent(new Event('scroll'))
    vi.advanceTimersToNextFrame()
    await settle()
    expect(w.props('open')).toBe(false)
  })
})

describe('UiPopover · closing', () => {
  it('a press outside closes it; a press inside or on the trigger does not', async () => {
    const { w, anchor } = popover()
    const outside = document.body.appendChild(document.createElement('div'))
    await w.setProps({ open: true })
    await settle()

    press(panel()!.querySelector('.inside')!)
    press(anchor)
    expect(w.emitted('update:open')).toBeUndefined()

    press(outside)
    expect(w.emitted('update:open')).toEqual([[false]])
  })

  it('a press in a layer opened from it is not "outside"', async () => {
    const { w } = popover()
    await w.setProps({ open: true })
    await settle()
    const above = Symbol('select-menu')
    const aboveRoot = document.body.appendChild(document.createElement('div'))
    openOverlay(above, { modal: false, root: () => aboveRoot, panel: () => aboveRoot })
    try {
      press(aboveRoot)
      expect(w.emitted('update:open')).toBeUndefined()
    } finally {
      closeOverlay(above)
    }
  })

  it('Esc closes it and gives focus back to the trigger', async () => {
    const { w, anchor } = popover()
    await w.setProps({ open: true })
    await settle()
    ;(panel()!.querySelector('.inside') as HTMLElement).focus()
    escape()
    expect(w.emitted('update:open')).toEqual([[false]])
    expect(document.activeElement).toBe(anchor)
  })

  it('closes when a modal layer opens above it', async () => {
    const { w } = popover()
    await w.setProps({ open: true })
    await settle()
    const dialog = Symbol('dialog')
    const dialogRoot = document.body.appendChild(document.createElement('div'))
    openOverlay(dialog, { root: () => dialogRoot, panel: () => dialogRoot })
    try {
      expect(w.emitted('update:open')).toEqual([[false]])
    } finally {
      closeOverlay(dialog)
    }
  })

  it('stays in the DOM for the 180ms exit, then unmounts', async () => {
    const { w } = popover()
    await w.setProps({ open: true })
    await settle()
    await w.setProps({ open: false })
    await settle()
    expect(panel()).not.toBeNull()
    expect(panel()?.classList.contains('is-open')).toBe(false)
    vi.advanceTimersByTime(179)
    await nextTick()
    expect(panel()).not.toBeNull()
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(panel()).toBeNull()
  })

  it('reopening during the exit keeps the panel', async () => {
    const { w } = popover()
    await w.setProps({ open: true })
    await settle()
    await w.setProps({ open: false })
    vi.advanceTimersByTime(100)
    await w.setProps({ open: true })
    await settle()
    vi.advanceTimersByTime(500)
    await nextTick()
    expect(panel()).not.toBeNull()
    expect(panel()?.classList.contains('is-open')).toBe(true)
  })

  it('unmounts at once with reduced motion', async () => {
    html.dataset.motion = 'reduce'
    const { w } = popover()
    await w.setProps({ open: true })
    await settle()
    await w.setProps({ open: false })
    await settle()
    expect(panel()).toBeNull()
  })

  it('stops listening once closed', async () => {
    const { w } = popover()
    const outside = document.body.appendChild(document.createElement('div'))
    await w.setProps({ open: true })
    await settle()
    await w.setProps({ open: false })
    await settle()
    press(outside)
    escape()
    expect(w.emitted('update:open')).toBeUndefined()
  })
})

// Review 1A-5: the panel sits at the end of body, so the keyboard must be brought into it and back out of it.
describe('UiPopover · keyboard', () => {
  const MENU = '<button class="menu__item is-hidden" role="menuitem">Hidden</button><a href="/a" class="menu__item" role="menuitem">A</a><button class="menu__item" role="menuitem">B</button><button class="menu__item" role="menuitem">C</button>'

  function keyboardPopover(role: string, slot: string, keyboard = true) {
    // jsdom has no layout: everything shows but `.is-hidden`; the trigger shows a focus ring when opened from the keyboard
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return (this.classList.contains('is-hidden') ? [] : [rect(0, 0, 10, 10)]) as unknown as DOMRectList
    })
    const realMatches = Element.prototype.matches
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, sel: string) {
      if (sel === ':focus-visible') return keyboard && this === document.activeElement
      return realMatches.call(this, sel)
    })
    const anchor = document.body.appendChild(document.createElement('button'))
    anchor.getBoundingClientRect = () => rect(100, 50, 80, 30)
    const after = document.body.appendChild(document.createElement('button'))
    after.className = 'after'
    const w = mount(UiPopover, {
      props: { open: false, anchor, role, 'onUpdate:open': (v: boolean) => w.setProps({ open: v }) } as never,
      slots: { default: slot },
      attachTo: document.body
    })
    wrappers.push(w)
    anchor.focus()
    return { w, anchor }
  }
  const key = (k: string, shiftKey = false) => {
    const e = new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true })
    ;(document.activeElement as HTMLElement).dispatchEvent(e)
    return e
  }
  const focused = () => (document.activeElement as HTMLElement).textContent

  it('opened from the keyboard, focus moves to the first item a menu shows', async () => {
    const { w } = keyboardPopover('menu', MENU)
    await w.setProps({ open: true })
    await settle()
    expect(focused()).toBe('A')
  })

  it('arrow keys, Home and End move between the items, wrapping round', async () => {
    const { w } = keyboardPopover('menu', MENU)
    await w.setProps({ open: true })
    await settle()
    key('ArrowDown')
    expect(focused()).toBe('B')
    key('End')
    expect(focused()).toBe('C')
    key('ArrowDown')
    expect(focused()).toBe('A')
    key('ArrowUp')
    expect(focused()).toBe('C')
    key('Home')
    expect(focused()).toBe('A')
  })

  it('Tab out of a menu closes it and goes on from the trigger; Shift+Tab stops on the trigger', async () => {
    const { w, anchor } = keyboardPopover('menu', MENU)
    await w.setProps({ open: true })
    await settle()
    const tab = key('Tab')
    expect(w.emitted('update:open')?.slice(-1)[0]).toEqual([false])
    expect(document.activeElement).toBe(anchor)
    // the browser's own Tab then moves on from the trigger
    expect(tab.defaultPrevented).toBe(false)
    await settle()

    await w.setProps({ open: true })
    await settle()
    const back = key('Tab', true)
    expect(document.activeElement).toBe(anchor)
    expect(back.defaultPrevented).toBe(true)
  })

  it('a panel that is not a menu: focus goes to its first control, Tab past the last leaves it', async () => {
    const { w, anchor } = keyboardPopover('dialog', '<button>One</button><button>Two</button>')
    await w.setProps({ open: true })
    await settle()
    expect(focused()).toBe('One')
    key('Tab')
    expect(w.emitted('update:open')).toBeUndefined()
    ;(panel()!.querySelectorAll('button')[1] as HTMLElement).focus()
    key('Tab')
    expect(w.emitted('update:open')?.slice(-1)[0]).toEqual([false])
    expect(document.activeElement).toBe(anchor)
  })

  it('opened with a pointer, focus stays on the trigger', async () => {
    const { w, anchor } = keyboardPopover('menu', MENU, false)
    await w.setProps({ open: true })
    await settle()
    expect(document.activeElement).toBe(anchor)
  })
})

// Review 2D-3: on a phone the popover is a bottom sheet over a full-screen mist, so it is a modal layer.
describe('UiPopover · a phone (820px and below)', () => {
  function phonePopover(role: string, slot: string, keyboard = false) {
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
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(() => [rect(0, 0, 10, 10)] as unknown as DOMRectList)
    const realMatches = Element.prototype.matches
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, sel: string) {
      if (sel === ':focus-visible') return keyboard && this === document.activeElement
      return realMatches.call(this, sel)
    })
    const app = document.body.appendChild(document.createElement('div'))
    app.id = 'app'
    const anchor = app.appendChild(document.createElement('button'))
    anchor.textContent = 'Filter'
    anchor.getBoundingClientRect = () => rect(100, 50, 80, 30)
    const w = mount(UiPopover, {
      props: { open: false, anchor, role, 'onUpdate:open': (v: boolean) => w.setProps({ open: v }) } as never,
      slots: { default: slot },
      attachTo: document.body
    })
    wrappers.push(w)
    return { w, anchor, app }
  }
  const FIELDS = '<button class="one">One</button><button class="two">Two</button>'
  const tab = (shiftKey = false) => {
    const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
    ;(document.activeElement as HTMLElement).dispatchEvent(e)
    return e
  }

  it('takes focus in, makes the page inert, locks its scroll and keeps Tab inside; Esc gives focus back to the trigger', async () => {
    const { w, anchor, app } = phonePopover('dialog', FIELDS)
    anchor.focus()
    await w.setProps({ open: true })
    await settle()
    expect(panel()!.contains(document.activeElement)).toBe(true)
    expect(app.inert).toBe(true)
    expect(document.body.classList.contains('modal-open')).toBe(true)
    // Tab wraps inside the panel (its grab first) instead of closing it
    ;(panel()!.querySelector('.two') as HTMLElement).focus()
    expect(tab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(panel()!.querySelector('.m-grab'))
    expect(tab(true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(panel()!.querySelector('.two'))
    expect(w.emitted('update:open')).toBeUndefined()

    escape()
    await settle()
    expect(w.emitted('update:open')).toEqual([[false]])
    expect(app.inert).toBe(false)
    expect(document.body.classList.contains('modal-open')).toBe(false)
    expect(document.activeElement).toBe(anchor)
  })

  it('a tap on the mist closes it and focus is back on the trigger, though the tap gave it no focus', async () => {
    const { w, anchor } = phonePopover('dialog', FIELDS)
    await w.setProps({ open: true })
    await settle()
    const scrim = document.querySelector<HTMLElement>('.m-pop-scrim')!
    // the mist takes the page's scrolling: no wheel or touch move goes through
    const move = new Event('touchmove', { bubbles: true, cancelable: true })
    scrim.dispatchEvent(move)
    expect(move.defaultPrevented).toBe(true)
    press(scrim)
    scrim.click()
    await settle()
    expect(w.emitted('update:open')?.[0]).toEqual([false])
    expect(document.activeElement).toBe(anchor)
  })

  it('gives focus back to its trigger on Esc though the tap that opened it left focus elsewhere', async () => {
    const { w, anchor, app } = phonePopover('dialog', FIELDS)
    const elsewhere = app.appendChild(document.createElement('button'))
    elsewhere.focus()
    await w.setProps({ open: true })
    await settle()
    expect(panel()!.contains(document.activeElement)).toBe(true)
    escape()
    await settle()
    expect(document.activeElement).toBe(anchor)
  })

  it('a menu opened from the keyboard keeps its arrow keys and starts on its first item', async () => {
    const { w, anchor } = phonePopover('menu', '<button class="menu__item" role="menuitem">A</button><button class="menu__item" role="menuitem">B</button>', true)
    anchor.focus()
    await w.setProps({ open: true })
    await settle()
    expect((document.activeElement as HTMLElement).textContent).toBe('A')
    ;(document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect((document.activeElement as HTMLElement).textContent).toBe('B')
  })

  it('leaves the bar it rose from open under it (inert), rather than closing it', async () => {
    const { w } = phonePopover('dialog', FIELDS)
    const bar = Symbol('bar')
    const barRoot = document.body.appendChild(document.createElement('div'))
    const covered = vi.fn()
    openOverlay(bar, { modal: false, root: () => barRoot, panel: () => barRoot, onCovered: covered })
    try {
      await w.setProps({ open: true })
      await settle()
      expect(covered).not.toHaveBeenCalled()
      expect(barRoot.inert).toBe(true)
    } finally {
      closeOverlay(bar)
    }
  })
})
