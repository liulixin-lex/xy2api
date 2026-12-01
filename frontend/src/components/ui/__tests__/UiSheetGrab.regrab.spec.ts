// Round 11 review item 7: a phone sheet caught again while it springs back stays where it is on screen. The new drag
// starts from that offset, and the release is judged on where the sheet then is (the caught offset plus the finger's
// travel), its flick on the finger's own travel.
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import UiSheetGrab from '../UiSheetGrab.vue'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key })
}))

function pointer(el: Element, type: string, y: number) {
  const e = new MouseEvent(type, { bubbles: true, clientY: y, button: 0, detail: type === 'click' ? 1 : 0 }) as MouseEvent & { pointerId: number }
  Object.defineProperty(e, 'pointerId', { value: 1 })
  el.dispatchEvent(e)
}

type Anim = { currentTime: number; cancel: () => void; onfinish: null | (() => void) }
type Run = { frames: Keyframe[]; timing: KeyframeAnimationOptions; anim: Anim }
const yOf = (f: Keyframe | undefined) => Number(/translateY\(([-\d.e]+)px\)/.exec(String(f?.transform))?.[1])
const shownY = (el: HTMLElement) => yOf({ transform: el.style.transform })

/** Where a run has the sheet at its current time: its keyframes' straight segments, evenly spaced, as WAAPI plays them. */
function runY(run: Run): number {
  const at = Math.min(1, run.anim.currentTime / Number(run.timing.duration))
  const n = run.frames.length - 1
  const i = Math.min(n - 1, Math.floor(at * n))
  return yOf(run.frames[i]) + (yOf(run.frames[i + 1]) - yOf(run.frames[i])) * (at * n - i)
}

async function rig() {
  document.documentElement.dataset.motion = 'full'
  const sheet = document.createElement('div')
  Object.defineProperty(sheet, 'offsetHeight', { value: 895 })
  document.body.appendChild(sheet)
  const w = mount(UiSheetGrab, { props: { sheet }, attachTo: sheet })
  await flushPromises()
  const runs: Run[] = []
  sheet.animate = ((frames: Keyframe[], timing: KeyframeAnimationOptions) => {
    const anim: Anim = { currentTime: 0, cancel: vi.fn(), onfinish: null }
    runs.push({ frames, timing, anim })
    return anim
  }) as unknown as HTMLElement['animate']
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  return { sheet, w, grab: w.get('.m-grab').element, runs, now }
}

/** Pulls the sheet down 48px slowly and lets go: it springs back up. */
function pullAndLetGo(grab: Element, now: ReturnType<typeof vi.spyOn>) {
  now.mockReturnValue(0)
  pointer(grab, 'pointerdown', 100)
  now.mockReturnValue(300)
  pointer(grab, 'pointermove', 124)
  now.mockReturnValue(600)
  pointer(grab, 'pointermove', 148)
  now.mockReturnValue(900)
  pointer(grab, 'pointerup', 148)
  pointer(grab, 'click', 148)
}

afterEach(() => {
  document.body.innerHTML = ''
  delete document.documentElement.dataset.motion
  vi.restoreAllMocks()
})

describe('catching the sheet while it springs back', () => {
  it('holds it where it is, and the finger moves it on from there', async () => {
    const { sheet, w, grab, runs, now } = await rig()
    pullAndLetGo(grab, now)
    expect(runs).toHaveLength(1)
    expect(yOf(runs[0].frames[0])).toBe(48)
    // A frame into the spring back the sheet is still ~47px down (the review measured 46.92px)
    runs[0].anim.currentTime = 16
    const before = runY(runs[0])
    expect(before).toBeGreaterThan(40)

    now.mockReturnValue(916)
    pointer(grab, 'pointerdown', 300)
    expect(runs[0].anim.cancel).toHaveBeenCalled()
    expect(shownY(sheet)).toBeCloseTo(before, 3)
    expect(sheet.classList.contains('is-dragging')).toBe(true)

    now.mockReturnValue(1100)
    pointer(grab, 'pointermove', 310)
    expect(shownY(sheet)).toBeCloseTo(before + 10, 3)
    now.mockReturnValue(1300)
    pointer(grab, 'pointermove', 290)
    expect(shownY(sheet)).toBeCloseTo(before - 10, 3)

    // Let go short of a quarter, slowly: back up from where the sheet is, and it stays open
    now.mockReturnValue(1600)
    pointer(grab, 'pointerup', 290)
    pointer(grab, 'click', 290)
    expect(w.emitted('close')).toBeUndefined()
    expect(runs).toHaveLength(2)
    expect(yOf(runs[1].frames[0])).toBeCloseTo(before - 10, 3)
    expect(yOf(runs[1].frames.at(-1))).toBe(0)
  })

  it('a catch and a quick let-go is not a flick: the offset it was caught at is not the finger\'s speed', async () => {
    const { w, grab, runs, now } = await rig()
    pullAndLetGo(grab, now)
    runs[0].anim.currentTime = 16
    const before = runY(runs[0])
    now.mockReturnValue(916)
    pointer(grab, 'pointerdown', 300)
    now.mockReturnValue(966)
    pointer(grab, 'pointerup', 300)
    pointer(grab, 'click', 300)
    expect(w.emitted('close')).toBeUndefined()
    expect(runs).toHaveLength(2)
    expect(yOf(runs[1].frames[0])).toBeCloseTo(before, 3)
    expect(yOf(runs[1].frames.at(-1))).toBe(0)
  })

  it('closes when the sheet, caught low, is pulled past a quarter of its height', async () => {
    const { w, grab, runs, now } = await rig()
    pullAndLetGo(grab, now)
    runs[0].anim.currentTime = 16
    const before = runY(runs[0])
    now.mockReturnValue(916)
    pointer(grab, 'pointerdown', 300)
    // 895 / 4 ≈ 224: the finger alone travels less than that, the sheet ends past it
    const travel = Math.ceil(224 - before) + 4
    now.mockReturnValue(2000)
    pointer(grab, 'pointermove', 300 + travel)
    now.mockReturnValue(3000)
    pointer(grab, 'pointerup', 300 + travel)
    expect(travel).toBeLessThan(224)
    expect(w.emitted('close')).toHaveLength(1)
    expect(yOf(runs[1].frames.at(-1))).toBe(895 + 24)
  })

  it('a press after the spring back has ended is an ordinary tap: it closes', async () => {
    const { w, grab, runs, now } = await rig()
    pullAndLetGo(grab, now)
    runs[0].anim.onfinish?.()
    now.mockReturnValue(2000)
    pointer(grab, 'pointerdown', 300)
    pointer(grab, 'pointerup', 300)
    pointer(grab, 'click', 300)
    expect(w.emitted('close')).toHaveLength(1)
  })
})
