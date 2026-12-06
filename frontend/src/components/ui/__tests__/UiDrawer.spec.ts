import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string, values?: Record<string, unknown>) => (values ? `${key}:${JSON.stringify(values)}` : key) })
}))

import UiDrawer from '../UiDrawer.vue'

const wrappers: VueWrapper[] = []
const html = document.documentElement

function drawer(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  const w = mount(UiDrawer, {
    props: { open: false, ...props, 'onUpdate:open': (v: boolean) => w.setProps({ open: v }) } as never,
    slots,
    attachTo: document.body
  })
  wrappers.push(w)
  return w
}

async function opened(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  const w = drawer(props, slots)
  await w.setProps({ open: true })
  await settle()
  return w
}

async function settle() {
  for (let i = 0; i < 4; i++) await nextTick()
}

const host = () => document.body.querySelector<HTMLElement>('.drawer-host')
const panel = () => document.body.querySelector<HTMLElement>('aside.drawer')!
const byLabel = (label: string) => document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!

function key(el: Element, k: string, init: KeyboardEventInit = {}) {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
  el.dispatchEvent(e)
  return e
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  vi.useRealTimers()
  delete html.dataset.motion
  document.body.innerHTML = ''
  document.body.className = ''
})

describe('UiDrawer · opening', () => {
  it('renders nothing while closed', () => {
    drawer({ title: 'Account' })
    expect(host()).toBeNull()
  })

  it('opens a modal dialog panel over a scrim, teleported to body', async () => {
    await opened({ title: 'Account #12', width: 640 })
    expect(host()?.parentElement).toBe(document.body)
    expect(host()?.querySelector('.drawer-scrim')).not.toBeNull()
    const p = panel()
    expect(p.getAttribute('role')).toBe('dialog')
    expect(p.getAttribute('aria-modal')).toBe('true')
    expect(p.style.getPropertyValue('--drawer-w')).toBe('640px')
    const title = document.getElementById(p.getAttribute('aria-labelledby')!)
    expect(title?.textContent).toBe('Account #12')
    expect(Number(host()?.style.zIndex)).toBeGreaterThanOrEqual(50)
    expect(document.body.classList.contains('modal-open')).toBe(true)
  })

  it('slides in over two frames; at once with reduced motion', async () => {
    const w = await opened()
    expect(host()?.classList.contains('is-open')).toBe(false)
    vi.advanceTimersToNextFrame()
    vi.advanceTimersToNextFrame()
    await nextTick()
    expect(host()?.classList.contains('is-open')).toBe(true)
    w.unmount()

    html.dataset.motion = 'reduce'
    await opened()
    expect(host()?.classList.contains('is-open')).toBe(true)
  })

  it('moves focus into the panel', async () => {
    await opened()
    expect(document.activeElement).toBe(panel())
  })
})

describe('UiDrawer · content', () => {
  it('title and sub from props', async () => {
    await opened({ title: 'Key', sub: 'sk-…abcd' })
    expect(document.body.querySelector('.drawer__title')?.textContent).toBe('Key')
    expect(document.body.querySelector('.drawer__sub')?.textContent).toBe('sk-…abcd')
  })

  it('no sub line without a sub', async () => {
    await opened({ title: 'Key' })
    expect(document.body.querySelector('.drawer__sub')).toBeNull()
  })

  it('title, sub, header, tabs and body slots', async () => {
    await opened(
      { title: 'ignored' },
      {
        title: '<span class="t">Slot title</span>',
        sub: '<span class="s">Slot sub</span>',
        header: '<div class="h">Header</div>',
        tabs: '<div class="tabs">Tabs</div>',
        default: '<p class="b">Body</p>'
      }
    )
    expect(document.body.querySelector('.drawer__title .t')?.textContent).toBe('Slot title')
    expect(document.body.querySelector('.drawer__title')?.textContent).not.toContain('ignored')
    expect(document.body.querySelector('.drawer__sub .s')).not.toBeNull()
    expect(document.body.querySelector('.drawer__extra .h')).not.toBeNull()
    expect(document.body.querySelector('.drawer__tabs .tabs')).not.toBeNull()
    expect(document.body.querySelector('.drawer__body .b')).not.toBeNull()
  })

  it('no header or tabs rows without their slots', async () => {
    await opened()
    expect(document.body.querySelector('.drawer__extra')).toBeNull()
    expect(document.body.querySelector('.drawer__tabs')).toBeNull()
  })

  it('resetScroll scrolls the body back to the top', async () => {
    const w = await opened()
    const body = document.body.querySelector<HTMLElement>('.drawer__body')!
    body.scrollTop = 120
    ;(w.vm as unknown as { resetScroll: () => void }).resetScroll()
    expect(body.scrollTop).toBe(0)
  })
})

describe('UiDrawer · closing', () => {
  it('a click on the scrim closes it', async () => {
    const w = await opened()
    ;(host()!.querySelector('.drawer-scrim') as HTMLElement).click()
    expect(w.emitted('update:open')).toEqual([[false]])
  })

  it('the close button closes it', async () => {
    const w = await opened()
    byLabel('common.close').click()
    expect(w.emitted('update:open')).toEqual([[false]])
  })

  it('Esc closes it and focus goes back to the opener', async () => {
    const opener = document.body.appendChild(document.createElement('button'))
    opener.focus()
    const w = await opened()
    expect(document.activeElement).toBe(panel())
    key(panel(), 'Escape')
    await settle()
    expect(w.emitted('update:open')).toEqual([[false]])
    expect(document.activeElement).toBe(opener)
    expect(document.body.classList.contains('modal-open')).toBe(false)
  })

  it('leaves after its 190ms exit', async () => {
    const w = await opened()
    await w.setProps({ open: false })
    await settle()
    expect(host()?.classList.contains('is-closing')).toBe(true)
    vi.advanceTimersByTime(189)
    await nextTick()
    expect(host()).not.toBeNull()
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(host()).toBeNull()
  })

  it('leaves at once with reduced motion', async () => {
    html.dataset.motion = 'reduce'
    const w = await opened()
    await w.setProps({ open: false })
    await settle()
    expect(host()).toBeNull()
  })
})

describe('UiDrawer · previous / next', () => {
  it('has no navigation unless navigable', async () => {
    await opened()
    expect(document.body.querySelector('button[aria-label="nav.prevItem"]')).toBeNull()
    expect(document.body.querySelector('button[aria-label="nav.nextItem"]')).toBeNull()
  })

  it('buttons emit prev/next and are disabled at the ends', async () => {
    const w = await opened({ navigable: true, hasPrev: false, hasNext: true, positionText: '1 / 20' })
    expect(byLabel('nav.prevItem').disabled).toBe(true)
    expect(byLabel('nav.nextItem').disabled).toBe(false)
    expect(document.body.querySelector('.drawer__pos')?.textContent).toBe('1 / 20')
    byLabel('nav.nextItem').click()
    byLabel('nav.prevItem').click()
    expect(w.emitted('next')).toHaveLength(1)
    expect(w.emitted('prev')).toBeUndefined()
  })

  it('J is next and K is previous, when there is one', async () => {
    const w = await opened({ navigable: true, hasPrev: true, hasNext: true })
    expect(key(panel(), 'j').defaultPrevented).toBe(true)
    key(panel(), 'K')
    expect(w.emitted('next')).toHaveLength(1)
    expect(w.emitted('prev')).toHaveLength(1)

    await w.setProps({ hasNext: false })
    expect(key(panel(), 'J').defaultPrevented).toBe(false)
    expect(w.emitted('next')).toHaveLength(1)
  })

  // Round 21 (round 19's drawer-top): the button just pressed turns disabled at the list's end. Its focus would drop to
  // the body, out of the panel, where K / J no longer reach: it goes to the panel instead, and both keys keep working.
  it('stepping to either end keeps focus in the panel, so J/K and the buttons keep working', async () => {
    // The list's owner: a step to an end turns that end's button off.
    const w: VueWrapper = await opened({
      navigable: true, hasPrev: true, hasNext: true, positionText: '2 / 3',
      onPrev: () => w.setProps({ hasPrev: false, hasNext: true, positionText: '1 / 3' }),
      onNext: () => w.setProps({ hasPrev: true, hasNext: false, positionText: '3 / 3' })
    })

    byLabel('nav.prevItem').focus()
    byLabel('nav.prevItem').click()
    await settle()
    expect(byLabel('nav.prevItem').disabled).toBe(true)
    expect(document.activeElement).toBe(panel())
    expect(key(document.activeElement!, 'k').defaultPrevented).toBe(false)
    expect(key(document.activeElement!, 'j').defaultPrevented).toBe(true)
    expect(w.emitted('next')).toHaveLength(1)
    await settle()

    // At the other end now (3 / 3), from the button: back to 2 / 3 with it, then to the end again with J.
    expect(byLabel('nav.nextItem').disabled).toBe(true)
    byLabel('nav.prevItem').click()
    await settle()
    byLabel('nav.nextItem').focus()
    byLabel('nav.nextItem').click()
    await settle()
    expect(byLabel('nav.nextItem').disabled).toBe(true)
    expect(document.activeElement).toBe(panel())
    expect(key(document.activeElement!, 'K').defaultPrevented).toBe(true)
    expect(w.emitted('prev')).toHaveLength(3)
  })

  it('leaves focus alone when the step buttons were not focused', async () => {
    const w = await opened({ navigable: true, hasPrev: true, hasNext: true }, { default: '<input class="field" />' })
    const field = document.body.querySelector<HTMLInputElement>('.field')!
    field.focus()
    await w.setProps({ hasPrev: false })
    await settle()
    expect(document.activeElement).toBe(field)
  })

  it('J/K are ignored while typing, with modifiers, or when not navigable', async () => {
    const w = await opened({ navigable: true, hasPrev: true, hasNext: true }, { default: '<input class="field" /><textarea></textarea>' })
    key(document.body.querySelector('.field')!, 'j')
    key(document.body.querySelector('textarea')!, 'k')
    key(panel(), 'j', { metaKey: true })
    key(panel(), 'k', { ctrlKey: true })
    key(panel(), 'j', { altKey: true })
    expect(w.emitted('next')).toBeUndefined()
    expect(w.emitted('prev')).toBeUndefined()

    await w.setProps({ navigable: false })
    key(panel(), 'j')
    expect(w.emitted('next')).toBeUndefined()
  })
})

describe('UiDrawer · focus trap', () => {
  it('Tab wraps from the last control to the first, Shift+Tab the other way', async () => {
    await opened({}, { default: '<button class="last">Save</button>' })
    const close = byLabel('common.close')
    const last = document.body.querySelector<HTMLButtonElement>('.last')!

    last.focus()
    expect(key(last, 'Tab').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(close)

    expect(key(close, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)

    // inside the cycle the browser moves focus itself
    close.focus()
    expect(key(close, 'Tab').defaultPrevented).toBe(false)
  })

  it('Tab from the panel itself goes to the first control', async () => {
    await opened({ navigable: true, hasNext: true })
    key(panel(), 'Tab')
    // the disabled "previous" button is skipped
    expect(document.activeElement).toBe(byLabel('nav.nextItem'))
  })
})

describe('UiDrawer · spring', () => {
  type Run = { el: Element; frames: Keyframe[]; timing: KeyframeAnimationOptions; anim: { currentTime: number; cancel: () => void; onfinish: null | (() => void) } }
  let runs: Run[] = []
  const original = HTMLElement.prototype.animate
  beforeEach(() => {
    runs = []
    html.dataset.motion = 'full'
    HTMLElement.prototype.animate = function (this: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) {
      const anim = { currentTime: 0, cancel: vi.fn(), onfinish: null }
      runs.push({ el: this, frames, timing, anim })
      return anim
    } as unknown as HTMLElement['animate']
  })
  afterEach(() => {
    HTMLElement.prototype.animate = original
  })
  const xOf = (f: Keyframe) => Number(/translateX\(([-\d.e]+)px\)/.exec(String(f.transform))?.[1])
  // Round 12 (B): the shadow under the panel (.drawer-shade) rides the same spring; these follow the panel's own runs.
  const shade = () => host()!.querySelector<HTMLElement>('.drawer-shade')!
  const mine = (el: Element) => runs.filter((r) => r.el === el)

  it('comes in 16px on the soft spring while it fades in, and leaves on the fast one', async () => {
    const w = await opened({ title: 'Account' })
    let p = mine(panel())
    expect(p).toHaveLength(1)
    expect(xOf(p[0].frames[0])).toBe(16)
    expect(xOf(p[0].frames.at(-1)!)).toBe(0)
    expect(p[0].timing.duration).toBe(310)
    expect(panel().style.transition).toBe('opacity 180ms ease-out')
    expect(host()!.classList.contains('is-open')).toBe(true)
    p[0].anim.currentTime = 400
    await w.setProps({ open: false })
    await settle()
    p = mine(panel())
    expect(p).toHaveLength(2)
    expect(xOf(p[1].frames[0])).toBe(0)
    expect(xOf(p[1].frames.at(-1)!)).toBe(16)
    expect(p[1].timing.duration).toBe(180)
    expect(panel().style.transition).toBe('opacity 140ms ease-in')
    // Unmounted once the spring is done, not on a timer
    p[1].anim.onfinish?.()
    await settle()
    expect(host()).toBeNull()
  })

  it('closed mid-way it turns back from where it is, not from the far end', async () => {
    const w = await opened({ title: 'Account' })
    mine(panel())[0].anim.currentTime = 60
    await w.setProps({ open: false })
    await settle()
    const start = xOf(mine(panel())[1].frames[0])
    expect(start).toBeGreaterThan(0.5)
    expect(start).toBeLessThan(16)
    expect(xOf(mine(panel())[1].frames.at(-1)!)).toBe(16)
  })

  it('moves the shadow under the panel on the same spring and the same fade (round 12, B)', async () => {
    const w = await opened({ title: 'Account' })
    expect(shade().getAttribute('aria-hidden')).toBe('true')
    expect(mine(shade())).toHaveLength(1)
    expect(mine(shade())[0].frames).toEqual(mine(panel())[0].frames)
    expect(mine(shade())[0].timing).toEqual(mine(panel())[0].timing)
    expect(shade().style.transition).toBe(panel().style.transition)
    await w.setProps({ open: false })
    await settle()
    expect(mine(shade())[1].frames).toEqual(mine(panel())[1].frames)
  })

  it('a sheet the finger flicked shut is left to its spring', async () => {
    const w = await opened({ title: 'Account' })
    panel().classList.add('is-dragging')
    await w.setProps({ open: false })
    await settle()
    expect(mine(panel())).toHaveLength(1)
    expect(host()!.classList.contains('is-open')).toBe(false)
    vi.advanceTimersByTime(190)
    await settle()
    expect(host()).toBeNull()
  })
})

// F1: a drawer's tabs swapped its body in one frame. A new swap key (the tab) brings the body in as v-swap-in does;
// nothing when the drawer opens, on the same key, or with reduced motion.
describe('UiDrawer · tab swap', () => {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown }
  afterEach(() => {
    delete proto.animate
  })

  it('brings the body in when its swap key changes while open', async () => {
    html.dataset.motion = 'full'
    const w = await opened({ swapKey: 'overview' }, { default: '<p>body</p>' })
    const calls: Element[] = []
    proto.animate = function (this: Element) {
      calls.push(this)
      return { cancel() {}, finished: Promise.resolve(), addEventListener() {}, onfinish: null }
    }
    await w.setProps({ swapKey: 'overview' })
    await settle()
    expect(calls.filter((el) => el.classList.contains('drawer__body'))).toHaveLength(0)
    await w.setProps({ swapKey: 'edit' })
    await settle()
    expect(calls.filter((el) => el.classList.contains('drawer__body')).length).toBeGreaterThan(0)
    calls.length = 0
    html.dataset.motion = 'reduce'
    await w.setProps({ swapKey: 'overview' })
    await settle()
    expect(calls.filter((el) => el.classList.contains('drawer__body'))).toHaveLength(0)
  })
})
