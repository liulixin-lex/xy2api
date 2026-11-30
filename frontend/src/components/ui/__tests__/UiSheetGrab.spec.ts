import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import UiSheetGrab from '../UiSheetGrab.vue'
import { shouldCloseSheet } from '@/components/layout/phoneShell'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key })
}))

function pointer(el: Element, type: string, y: number) {
  const e = new MouseEvent(type, { bubbles: true, clientY: y, button: 0 }) as MouseEvent & { pointerId: number }
  Object.defineProperty(e, 'pointerId', { value: 1 })
  el.dispatchEvent(e)
}

afterEach(() => {
  document.body.innerHTML = ''
})

async function setup() {
  const sheet = document.createElement('div')
  Object.defineProperty(sheet, 'offsetHeight', { value: 400 })
  document.body.appendChild(sheet)
  const w = mount(UiSheetGrab, { props: { sheet }, attachTo: sheet })
  await flushPromises()
  return { sheet, w, grab: w.get('.m-grab').element }
}

describe('the sheet grab', () => {
  it('is a button: a tap closes the sheet', async () => {
    const { w } = await setup()
    expect(w.get('.m-grab').element.tagName).toBe('BUTTON')
    await w.get('.m-grab').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('pulled down the sheet follows the finger; let go past a quarter of its height it closes', async () => {
    const { sheet, w, grab } = await setup()
    pointer(grab, 'pointerdown', 100)
    pointer(grab, 'pointermove', 160)
    expect(sheet.style.transform).toBe('translateY(60px)')
    expect(sheet.classList.contains('is-dragging')).toBe(true)
    pointer(grab, 'pointermove', 220)
    pointer(grab, 'pointerup', 220)
    expect(sheet.style.transform).toBe('')
    expect(w.emitted('close')).toHaveLength(1)
    // the pointer click the release produces is not a tap
    w.get('.m-grab').element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('a short slow pull springs back and leaves the sheet open', async () => {
    const { sheet, w, grab } = await setup()
    const now = vi.spyOn(performance, 'now')
    now.mockReturnValue(0)
    pointer(grab, 'pointerdown', 100)
    pointer(grab, 'pointermove', 140)
    now.mockReturnValue(1000)
    pointer(grab, 'pointerup', 140)
    expect(sheet.style.transform).toBe('')
    expect(w.emitted('close')).toBeUndefined()
    now.mockRestore()
  })

  it('does nothing while disabled', async () => {
    const sheet = document.createElement('div')
    document.body.appendChild(sheet)
    const w = mount(UiSheetGrab, { props: { sheet, enabled: false }, attachTo: sheet })
    await flushPromises()
    pointer(w.get('.m-grab').element, 'pointerdown', 0)
    pointer(w.get('.m-grab').element, 'pointermove', 300)
    expect(sheet.style.transform).toBe('')
  })
})

// Review 2D-8: the real grab with real pointer events, in the order a browser sends them.
describe('the sheet grab with a real pointer sequence', () => {
  const fire = (el: Element, type: string, y: number, init: PointerEventInit = {}) =>
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: type === 'pointermove' ? -1 : 0, clientY: y, ...init }))
  const pointerClick = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
  const keyClick = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }))

  it('a cancelled drag (pointercancel) springs back and leaves the sheet open', async () => {
    const { sheet, w, grab } = await setup()
    fire(grab, 'pointerdown', 100)
    fire(grab, 'pointermove', 160)
    fire(grab, 'pointermove', 225)
    expect(sheet.style.transform).toBe('translateY(125px)')
    fire(grab, 'pointercancel', 225)
    expect(sheet.style.transform).toBe('')
    expect(sheet.classList.contains('is-dragging')).toBe(false)
    expect(w.emitted('close')).toBeUndefined()
    // and the grab still closes from the keyboard
    keyClick(grab)
    expect(w.emitted('close')).toHaveLength(1)
  })

  it("swallows only the drag's own pointer click: Enter or Space on the grab after a short drag still closes", async () => {
    const { sheet, w, grab } = await setup()
    fire(grab, 'pointerdown', 100)
    fire(grab, 'pointermove', 109)
    fire(grab, 'pointerup', 109)
    pointerClick(grab)
    expect(sheet.style.transform).toBe('')
    expect(w.emitted('close')).toBeUndefined()
    keyClick(grab)
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('a tap (no movement) closes, and a drag from the head leaves the next keyboard close alone', async () => {
    const sheet = document.createElement('div')
    Object.defineProperty(sheet, 'offsetHeight', { value: 400 })
    const head = document.createElement('div')
    sheet.appendChild(head)
    document.body.appendChild(sheet)
    const w = mount(UiSheetGrab, { props: { sheet, handles: [head] }, attachTo: sheet })
    await flushPromises()
    const grab = w.get('.m-grab').element
    fire(head, 'pointerdown', 50)
    fire(head, 'pointermove', 70)
    fire(head, 'pointerup', 70)
    expect(w.emitted('close')).toBeUndefined()
    keyClick(grab)
    expect(w.emitted('close')).toHaveLength(1)
    fire(grab, 'pointerdown', 10)
    fire(grab, 'pointerup', 10)
    pointerClick(grab)
    expect(w.emitted('close')).toHaveLength(2)
  })
})

describe('shouldCloseSheet', () => {
  it('closes past a quarter of the height, or on a flick faster than 0.4px/ms', () => {
    expect(shouldCloseSheet(101, 1000, 400)).toBe(true)
    expect(shouldCloseSheet(99, 1000, 400)).toBe(false)
    expect(shouldCloseSheet(40, 50, 400)).toBe(true)
    expect(shouldCloseSheet(20, 10, 400)).toBe(false)
    expect(shouldCloseSheet(0, 10, 400)).toBe(false)
  })
})

describe('the release hands the finger to a spring', () => {
  type Run = { frames: Keyframe[]; timing: KeyframeAnimationOptions; anim: { cancel: () => void; onfinish: null | (() => void) } }
  async function rig() {
    document.documentElement.dataset.motion = 'full'
    const s = await setup()
    const runs: Run[] = []
    s.sheet.animate = ((frames: Keyframe[], timing: KeyframeAnimationOptions) => {
      const anim = { cancel: vi.fn(), onfinish: null }
      runs.push({ frames, timing, anim })
      return anim
    }) as unknown as HTMLElement['animate']
    return { ...s, runs }
  }
  const yOf = (f: Keyframe) => Number(/translateY\(([-\d.e]+)px\)/.exec(String(f.transform))?.[1])
  afterEach(() => {
    delete document.documentElement.dataset.motion
    vi.restoreAllMocks()
  })

  it('a flick carries the sheet on down and out at its speed, opaque, held there until done', async () => {
    const { sheet, w, grab, runs } = await rig()
    const now = vi.spyOn(performance, 'now')
    now.mockReturnValue(0)
    pointer(grab, 'pointerdown', 100)
    now.mockReturnValue(40)
    pointer(grab, 'pointermove', 160)
    now.mockReturnValue(80)
    pointer(grab, 'pointermove', 220)
    pointer(grab, 'pointerup', 220)
    expect(w.emitted('close')).toHaveLength(1)
    expect(runs).toHaveLength(1)
    const { frames, timing, anim } = runs[0]
    expect(yOf(frames[0])).toBe(120)
    expect(yOf(frames.at(-1)!)).toBe(424)
    expect(frames.every((f) => f.opacity === 1)).toBe(true)
    expect(timing.fill).toBe('forwards')
    // 1.5 px/ms down: the second frame is already ~12px further, not starting from rest
    expect(yOf(frames[1]) - yOf(frames[0])).toBeGreaterThan(9)
    expect(sheet.classList.contains('is-dragging')).toBe(true)
    anim.onfinish?.()
    expect(anim.cancel).toHaveBeenCalled()
    expect(sheet.classList.contains('is-dragging')).toBe(false)
  })

  it('a short pull springs back up from where the finger left it', async () => {
    const { sheet, w, grab, runs } = await rig()
    const now = vi.spyOn(performance, 'now')
    now.mockReturnValue(0)
    pointer(grab, 'pointerdown', 100)
    now.mockReturnValue(500)
    pointer(grab, 'pointermove', 140)
    now.mockReturnValue(1000)
    pointer(grab, 'pointerup', 140)
    expect(w.emitted('close')).toBeUndefined()
    expect(runs).toHaveLength(1)
    expect(yOf(runs[0].frames[0])).toBe(40)
    expect(yOf(runs[0].frames.at(-1)!)).toBe(0)
    expect(runs[0].timing.fill).toBe('none')
    expect(sheet.style.transform).toBe('')
    expect(sheet.classList.contains('is-dragging')).toBe(true)
    runs[0].anim.onfinish?.()
    expect(sheet.classList.contains('is-dragging')).toBe(false)
  })
})
