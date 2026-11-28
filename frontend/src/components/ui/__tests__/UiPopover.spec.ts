import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import UiPopover from '../UiPopover.vue'
import { closeOverlay, openOverlay } from '@/utils/overlayStack'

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
  delete html.dataset.motion
  document.body.innerHTML = ''
})

describe('UiPopover · opening', () => {
  it('renders nothing while closed', () => {
    popover()
    expect(panel()).toBeNull()
  })

  it('teleports to body when opened and grows in over two frames', async () => {
    const { w } = popover({ ariaLabel: 'Filters' })
    await w.setProps({ open: true })
    await settle()
    const p = panel()
    expect(p?.parentElement).toBe(document.body)
    expect(p?.getAttribute('role')).toBe('dialog')
    expect(p?.getAttribute('aria-label')).toBe('Filters')
    expect(p?.getAttribute('tabindex')).toBe('-1')
    expect(p?.querySelector('.inside')).not.toBeNull()
    expect(Number(p?.style.zIndex)).toBeGreaterThanOrEqual(50)
    expect(p?.classList.contains('is-open')).toBe(false)

    vi.advanceTimersToNextFrame()
    vi.advanceTimersToNextFrame()
    await nextTick()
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
    expect(panel()?.style.left).toBe('100px')
    expect(panel()?.style.top).toBe('86px')
    expect(panel()?.classList.contains('is-above')).toBe(false)
  })

  it('bottom-end: aligned to the trigger\'s right edge', async () => {
    stubPanelSize()
    const { w } = popover({ placement: 'bottom-end' }, rect(400, 50, 80, 30))
    await w.setProps({ open: true })
    await settle()
    expect(panel()?.style.left).toBe('280px')
  })

  it('stays inside the viewport', async () => {
    stubPanelSize()
    const { w } = popover({}, rect(1000, 50, 20, 30))
    await w.setProps({ open: true })
    await settle()
    expect(panel()?.style.left).toBe(`${window.innerWidth - 200 - 8}px`)
  })

  it('flips above when there is no room below', async () => {
    stubPanelSize()
    const { w } = popover({}, rect(100, 700, 80, 30))
    await w.setProps({ open: true })
    await settle()
    expect(panel()?.classList.contains('is-above')).toBe(true)
    expect(panel()?.style.top).toBe(`${700 - 100 - 6}px`)
  })

  it('follows the trigger on resize', async () => {
    stubPanelSize()
    const { w, anchor } = popover()
    await w.setProps({ open: true })
    await settle()
    anchor.getBoundingClientRect = () => rect(300, 50, 80, 30)
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(panel()?.style.left).toBe('300px')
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
