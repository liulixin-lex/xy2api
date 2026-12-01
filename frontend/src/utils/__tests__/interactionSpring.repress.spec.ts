// Round 11 review item 8: pressed again while it is still springing back from the last press (a quick double press),
// a button sinks again. The running spring back is the press controller's own transform: the new press turns it round
// from where it is and how fast it is going. A transform written by anything else still keeps the press off.
// Round 14: the press sinks to .97 (was .98) and the spring back plays on the elastic profile (420ms), so each run is
// read over its own duration.
import { afterEach, describe, expect, it, vi } from 'vitest'

type Run = { el: Element; frames: Keyframe[]; duration: number; anim: { currentTime: number; cancelled: boolean; cancel(): void; onfinish: null | (() => void) } }

const scaleOf = (frame: Keyframe | undefined) => Number(/scale\(([\d.]+)\)/.exec(String(frame?.transform))?.[1])

/** The scale a run shows at its current time: the keyframes' straight segments, as the browser plays them. */
function shownScale(run: Run): number {
  const { frames, anim, duration } = run
  const at = anim.currentTime / duration
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1]
    const b = frames[i]
    if (at <= Number(b.offset)) {
      const f = (at - Number(a.offset)) / (Number(b.offset) - Number(a.offset))
      return scaleOf(a) + (scaleOf(b) - scaleOf(a)) * f
    }
  }
  return scaleOf(frames.at(-1))
}

async function rig(html: string) {
  const mod = await import('../interactionSpring')
  mod.resetPressFeedbackForTests()
  mod.initPressFeedback()
  document.documentElement.dataset.motion = 'full'
  document.body.innerHTML = html
  const runs: Run[] = []
  for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
    el.animate = ((frames: Keyframe[], options?: KeyframeAnimationOptions) => {
      const anim = { currentTime: 0, cancelled: false, cancel() { this.cancelled = true }, onfinish: null }
      runs.push({ el, frames, duration: Number(options?.duration ?? 180), anim })
      return anim
    }) as unknown as HTMLElement['animate']
  }
  // A running transform animation is what getComputedStyle reports (as in the browser); otherwise the element's own style.
  const real = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
    const style = real(el, pseudo)
    const live = [...runs].reverse().find((r) => r.el === el && !r.anim.cancelled && r.anim.currentTime < r.duration)
    const own = (el as HTMLElement).style.transform
    const transform = live ? `matrix(${shownScale(live)}, 0, 0, ${shownScale(live)}, 0, 0)` : own || 'none'
    return new Proxy(style, { get: (target, key) => (key === 'transform' ? transform : Reflect.get(target, key)) })
  })
  return { runs }
}

const press = (el: Element, type: string) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }))

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  delete document.documentElement.dataset.motion
})

describe('a second press while the first one springs back', () => {
  it('sinks the button again, from where the spring back has it', async () => {
    const { runs } = await rig('<button class="pz-chip">Anthropic</button>')
    const chip = document.querySelector('button') as HTMLElement
    press(chip, 'pointerdown')
    runs[0].anim.currentTime = 200 // held long enough to have sunk
    press(chip, 'pointerup')
    expect(runs).toHaveLength(2)
    expect(scaleOf(runs[1].frames.at(-1))).toBe(1)
    // ~17ms into the spring back (the review's quick second press): on its way up from .97
    runs[1].anim.currentTime = 17
    const shown = shownScale(runs[1])
    expect(shown).toBeGreaterThan(0.97)
    expect(shown).toBeLessThan(1)

    press(chip, 'pointerdown')
    expect(chip.style.transform).toBe('scale(0.97)')
    expect(runs).toHaveLength(3)
    expect(runs[1].anim.cancelled).toBe(true)
    // Turned round from the scale on screen (not restarted from 1), and held at .97
    expect(scaleOf(runs[2].frames[0])).toBeCloseTo(shown, 4)
    expect(scaleOf(runs[2].frames.at(-1))).toBe(0.97)

    press(chip, 'pointerup')
    expect(chip.style.transform).toBe('')
    expect(scaleOf(runs.at(-1)!.frames.at(-1))).toBe(1)
  })

  it('still leaves alone a transform something else wrote, and the floating cards', async () => {
    const { runs } = await rig('<button class="btn" style="transform: translateY(-2px)">Lifted</button><button class="btn" data-hover-float>Card</button>')
    const [lifted, card] = Array.from(document.querySelectorAll('button')) as HTMLElement[]
    for (const el of [lifted, card]) {
      press(el, 'pointerdown')
      press(el, 'pointerup')
      press(el, 'pointerdown')
    }
    expect(runs).toHaveLength(0)
    expect(lifted.style.transform).toBe('translateY(-2px)')
    expect(card.style.transform).toBe('')
  })
})
