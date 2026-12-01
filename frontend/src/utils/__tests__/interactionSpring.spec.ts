import { afterEach, describe, expect, it, vi } from 'vitest'
import { springSample, springs } from '../interactionSpring'

/** How far past its target each profile may swing from rest. The three quiet springs stay under 3%; round 14 (the owner:
 *  "interactions can be a little elastic and fluid") adds `elastic`, a visible bounce of about 7% (and no more than 8%). */
const OVERSHOOT: Record<keyof typeof springs, [number, number]> = {
  fast: [0.01, 0.03],
  standard: [0.01, 0.03],
  soft: [0.01, 0.03],
  elastic: [0.06, 0.08]
}

describe('interaction spring', () => {
  it('has the three quiet profiles and round 14\'s elastic one (a looser, less damped spring)', () => {
    expect(Object.keys(springs)).toEqual(['fast', 'standard', 'soft', 'elastic'])
    expect(springs.elastic.ratio).toBeLessThan(Math.min(springs.fast.ratio, springs.standard.ratio, springs.soft.ratio))
  })

  for (const profile of Object.keys(springs) as Array<keyof typeof springs>) {
    it(profile + ' settles within its window and reverses from the same position and velocity', () => {
      const samples = Array.from({ length: 601 }, (_, i) => springSample(0, 0, 1, i / 1000, profile))
      const peak = Math.max(...samples.map(s => s.value))
      expect(peak - 1).toBeGreaterThanOrEqual(OVERSHOOT[profile][0])
      expect(peak - 1).toBeLessThanOrEqual(OVERSHOOT[profile][1])
      expect(Math.abs(1 - samples[springs[profile].duration].value)).toBeLessThan(0.005)
      const moving = samples[45]
      const reversed = springSample(moving.value, moving.velocity, 0, 0, profile)
      expect(reversed.value).toBeCloseTo(moving.value, 8)
      expect(reversed.velocity).toBeCloseTo(moving.velocity, 8)
    })
  }
})

it('preserves the rendered tangent at a mid-frame reversal', async () => {
  const { createSpring } = await import('../interactionSpring')
  const tracks: Keyframe[][] = []
  const el = { animate(frames: Keyframe[]) {
    tracks.push(frames)
    return { currentTime: 82, cancel() {} }
  } } as unknown as HTMLElement
  const control = createSpring()
  const run = (from: number, to: number) => control.move(el, [from], [to], 'fast', ([x]) => String(x))
  run(0, 120)
  run(120, 0)
  const read = (frames: Keyframe[], time: number) => {
    const times = frames.map((frame, i) => 180 * Number(frame.offset ?? i / (frames.length - 1)))
    const hi = times.findIndex(t => t > time)
    const lo = hi - 1
    const a = Number(frames[lo].transform)
    const v = (Number(frames[hi].transform) - a) / (times[hi] - times[lo])
    return [a + v * (time - times[lo]), v]
  }
  const before = read(tracks[0], 82)
  const after = read(tracks[1], 0)
  expect(after[0]).toBeCloseTo(before[0], 8)
  expect(after[1]).toBeCloseTo(before[1], 8)
})

describe('spring easings for CSS', () => {
  it('samples each profile from 0 to 1 within its overshoot (3% for the quiet ones, 8% for round 14\'s elastic)', async () => {
    const { springEasing, springs } = await import('../interactionSpring')
    for (const profile of Object.keys(springs) as Array<keyof typeof springs>) {
      const { css, ms } = springEasing(profile)
      const stops = css.replace(/^linear\(|\)$/g, '').split(',').map(Number)
      expect(ms).toBe(springs[profile].duration)
      expect(stops[0]).toBe(0)
      expect(stops.at(-1)).toBe(1)
      expect(Math.max(...stops)).toBeGreaterThan(1)
      expect(Math.max(...stops)).toBeLessThanOrEqual(1 + OVERSHOOT[profile][1])
    }
  })

  it('writes the tokens and the overlay aliases only where linear() plays', async () => {
    const { initSpringTokens } = await import('../interactionSpring')
    const root = document.createElement('div')
    const supports = vi.spyOn(CSS, 'supports').mockReturnValue(false)
    initSpringTokens(root)
    expect(root.style.getPropertyValue('--spring-standard')).toBe('')
    expect(root.style.getPropertyValue('--fx-ease-pop')).toBe('')
    supports.mockReturnValue(true)
    initSpringTokens(root)
    expect(root.style.getPropertyValue('--spring-standard')).toMatch(/^linear\(0, /)
    expect(root.style.getPropertyValue('--spring-soft-dur')).toBe('310ms')
    // round 14: the elastic spring is written too (the segment thumb, the switch knob, the hover lift read it)
    expect(root.style.getPropertyValue('--spring-elastic')).toMatch(/^linear\(0, /)
    expect(root.style.getPropertyValue('--spring-elastic-dur')).toBe(`${springs.elastic.duration}ms`)
    expect(root.style.getPropertyValue('--fx-ease-pop')).toBe('var(--spring-standard)')
    expect(root.style.getPropertyValue('--fx-ease-drawer')).toBe('var(--spring-soft)')
    expect(root.style.getPropertyValue('--fx-dur-press')).toBe('var(--spring-fast-dur)')
    supports.mockRestore()
  })
})

describe('press feedback', () => {
  async function rig(html: string) {
    const mod = await import('../interactionSpring')
    mod.resetPressFeedbackForTests()
    mod.initPressFeedback()
    document.documentElement.dataset.motion = 'full'
    document.body.innerHTML = html
    const calls: Array<{ el: Element; frames: Keyframe[] }> = []
    for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
      el.animate = ((frames: Keyframe[]) => {
        calls.push({ el, frames })
        return { currentTime: 1000, cancel() {}, onfinish: null }
      }) as unknown as HTMLElement['animate']
    }
    return { mod, calls }
  }
  const press = (el: Element, type: string) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }))
  afterEach(() => {
    document.body.innerHTML = ''
    delete document.documentElement.dataset.motion
  })

  // Round 14 (the owner: "interactions can be a little elastic and fluid"): a press sinks a touch deeper (.97, was .98)
  // and is let go on the elastic spring, a small visible bounce past 1
  it('sinks a button to .97 while held and springs it back on release with an elastic bounce', async () => {
    const { calls } = await rig('<button class="btn"><span>Save</span></button>')
    const btn = document.querySelector('.btn') as HTMLElement
    press(btn.firstElementChild!, 'pointerdown')
    expect(btn.style.transform).toBe('scale(0.97)')
    expect(calls).toHaveLength(1)
    expect(calls[0].frames.at(-1)?.transform).toBe('scale(0.97)')
    press(btn, 'pointerup')
    expect(btn.style.transform).toBe('')
    expect(calls).toHaveLength(2)
    expect(calls[1].frames.at(-1)?.transform).toBe('scale(1)')
    const peak = Math.max(...calls[1].frames.map((f) => Number(/scale\(([\d.]+)\)/.exec(String(f.transform))?.[1])))
    // the elastic spring's bounce over the .03 travel: past 1 by 6–8% of it (≈ 1.002), never a wobble
    expect(peak).toBeGreaterThan(1 + 0.03 * OVERSHOOT.elastic[0])
    expect(peak).toBeLessThanOrEqual(1 + 0.03 * OVERSHOOT.elastic[1])
  })

  it('leaves a floating card to its hover float: one transform writer per element', async () => {
    const { calls } = await rig('<button class="btn" data-hover-float>Card</button><div data-press style="transform: translateY(-2px)">Lifted</div>')
    const [card, lifted] = Array.from(document.body.children) as HTMLElement[]
    press(card, 'pointerdown')
    press(lifted, 'pointerdown')
    expect(calls).toHaveLength(0)
    expect(card.style.transform).toBe('')
    expect(lifted.style.transform).toBe('translateY(-2px)')
  })

  it('covers chips and tools, skips disabled controls, other buttons and reduced motion', async () => {
    const { calls } = await rig('<button class="pz-chip">A</button><button class="tool">B</button><button class="btn" disabled>C</button><button>D</button>')
    const [chip, tool, off, plain] = Array.from(document.querySelectorAll('button'))
    press(chip, 'pointerdown')
    press(chip, 'pointerup')
    press(tool, 'pointerdown')
    press(tool, 'pointerup')
    expect(calls.map((c) => c.el)).toEqual([chip, chip, tool, tool])
    press(off, 'pointerdown')
    press(plain, 'pointerdown')
    expect(calls).toHaveLength(4)
    document.documentElement.dataset.motion = 'reduce'
    press(chip, 'pointerdown')
    expect(calls).toHaveLength(4)
    expect(chip.style.transform).toBe('')
  })
})

it('starts each move on the current frame, not after a pending phase that would hold the element still', async () => {
  const { createSpring } = await import('../interactionSpring')
  const original = Object.getOwnPropertyDescriptor(Document.prototype, 'timeline') ?? Object.getOwnPropertyDescriptor(document, 'timeline')
  Object.defineProperty(document, 'timeline', { configurable: true, value: { currentTime: 1234 } })
  try {
    const anim = { currentTime: 0, startTime: null as number | null, cancel() {}, onfinish: null }
    const el = { animate: () => anim } as unknown as HTMLElement
    createSpring().move(el, [0], [10], 'fast', ([x]) => `translateX(${x}px)`)
    expect(anim.startTime).toBe(1234)
  } finally {
    if (original) Object.defineProperty(document, 'timeline', original)
    else delete (document as unknown as { timeline?: unknown }).timeline
  }
})
