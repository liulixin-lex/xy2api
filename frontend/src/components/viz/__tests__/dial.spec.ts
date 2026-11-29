import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import ArcDial from '../ArcDial.vue'
import { dialKeyframes, MAX_TURN, SCALE_DEG } from '../core/dial'

/** The turn in degrees a keyframe carries (0 for none, undefined when it carries no transform). */
const turnOf = (k: Keyframe): number | undefined => {
  if (k.transform == null) return undefined
  if (k.transform === 'none') return 0
  return Number(/rotate\((-?[\d.]+)deg\)/.exec(String(k.transform))?.[1])
}
/** The turn of a face at offset p, interpolated between the keyframes that carry one. */
function turnAt(keys: Keyframe[], p: number): number {
  const ks = keys.filter((k) => k.transform != null)
  if (!ks.length) return 0 // a still face
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i]
    const b = ks[i + 1]
    if (p >= (a.offset as number) && p <= (b.offset as number)) {
      const t = ((p - (a.offset as number)) / ((b.offset as number) - (a.offset as number) || 1)) as number
      return turnOf(a)! + (turnOf(b)! - turnOf(a)!) * t
    }
  }
  return turnOf(ks.at(-1)!)!
}
function opacityAt(keys: Keyframe[], p: number): number {
  const ks = keys.filter((k) => k.opacity != null)
  for (let i = 0; i < ks.length - 1; i++) {
    const [a, b] = [ks[i], ks[i + 1]]
    if (p >= (a.offset as number) && p <= (b.offset as number)) {
      const t = (p - (a.offset as number)) / ((b.offset as number) - (a.offset as number) || 1)
      return (a.opacity as number) + ((b.opacity as number) - (a.opacity as number)) * t
    }
  }
  return ks.at(-1)!.opacity as number
}

const moves: Array<[number, number]> = [
  [0.5, 0.6],
  [0.6, 0.5],
  [0.4, 0.85],
  [0.85, 0.3],
  [0, 0.77],
  [0.95, 0.05],
  [0, 1],
  [1, 0]
]

describe('dial keyframes (review #13: two static faces, opacity and transform only)', () => {
  it.each(moves)('%s → %s: only opacity and transform, offsets from 0 to 1 in order', (from, to) => {
    const k = dialKeyframes(from, to)
    for (const keys of [k.to, k.from]) {
      for (const f of keys) expect(Object.keys(f).filter((p) => p !== 'offset').every((p) => p === 'opacity' || p === 'transform')).toBe(true)
      const offs = keys.map((f) => f.offset as number)
      expect(offs[0]).toBe(0)
      expect(offs.at(-1)).toBe(1)
      expect(offs.every((o, i) => i === 0 || o >= offs[i - 1])).toBe(true)
    }
    // At rest: the new face alone, unturned.
    expect(opacityAt(k.to, 1)).toBe(1)
    expect(turnAt(k.to, 1)).toBe(0)
    expect(opacityAt(k.from, 1)).toBe(0)
    // At the start: the old reading as it was.
    expect(opacityAt(k.from, 0)).toBe(1)
    expect(turnAt(k.from, 0)).toBe(0)
  })

  it.each(moves)('%s → %s: a face never turns back past the opening (its gradient would come round at the far end)', (from, to) => {
    expect(MAX_TURN).toBeLessThan(90)
    const k = dialKeyframes(from, to)
    for (const keys of [k.to, k.from]) for (const f of keys) if (turnOf(f) != null) expect(turnOf(f)!).toBeGreaterThanOrEqual(-MAX_TURN)
  })

  it.each(moves)('%s → %s: while the turning face shows, its solid end is on the needle', (from, to) => {
    const k = dialKeyframes(from, to)
    const rise = to > from
    const face = rise ? k.to : k.from
    const own = (rise ? to : from) * SCALE_DEG
    for (let p = 0; p <= 1.0001; p += 0.05) {
      if (opacityAt(face, p) < 0.5) continue
      const needle = (from + p * (to - from)) * SCALE_DEG
      expect(own + turnAt(face, p)).toBeCloseTo(needle, 0)
    }
  })

  it('a short move turns all the way and cross-fades in the first 30% of a rise, the last 30% of a fall', () => {
    const up = dialKeyframes(0.5, 0.6)
    expect(up.to[0]).toEqual({ opacity: 0, transform: 'rotate(-27.00deg)', offset: 0 })
    expect(opacityAt(up.to, 0.3)).toBe(1)
    expect(opacityAt(up.from, 0.3)).toBe(0)
    const down = dialKeyframes(0.6, 0.5)
    expect(down.from.at(-1)).toEqual({ opacity: 0, transform: 'rotate(-27.00deg)', offset: 1 })
    expect(opacityAt(down.from, 0.7)).toBe(1)
    expect(opacityAt(down.to, 0.7)).toBe(0)
  })
})

/* The component: no frame-by-frame work on a new reading, the faces carry fixed values, the needle and faces animate. */
interface Call {
  el: Element
  keyframes: Keyframe[]
  anim: { finished: Promise<void>; cancel: ReturnType<typeof vi.fn>; finish: () => void }
}
let calls: Call[] = []
const wrappers: VueWrapper[] = []
function fakeAnimate(this: Element, keyframes: Keyframe[]) {
  let finish = () => {}
  const finished = new Promise<void>((r) => (finish = r))
  const anim = { finished, cancel: vi.fn(), finish }
  calls.push({ el: this, keyframes, anim })
  return anim as unknown as Animation
}
const settle = async () => {
  await nextTick()
  await nextTick()
}

describe('ArcDial moves', () => {
  beforeEach(() => {
    calls = []
    document.documentElement.dataset.motion = 'full'
    ;(Element.prototype as unknown as { animate: unknown }).animate = fakeAnimate
  })
  afterEach(() => {
    wrappers.splice(0).forEach((w) => w.unmount())
    delete (Element.prototype as unknown as { animate?: unknown }).animate
    delete document.documentElement.dataset.motion
    vi.restoreAllMocks()
  })

  it('a new reading writes each face once and animates opacity and transform, nothing per frame', async () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame')
    const w = mount(ArcDial, { props: { value: 50, tone: 'warn' } })
    wrappers.push(w)
    await w.setProps({ value: 77 })
    await settle()
    expect(raf).not.toHaveBeenCalled()
    expect(w.find('[data-face="from"]').attributes('style')).toContain('--v: 0.5')
    expect(w.find('[data-face="to"]').attributes('style')).toContain('--v: 0.77')
    expect(w.find('.xy-arc__fill').attributes('style')).not.toContain('--v')
    const on = (sel: string) => calls.filter((c) => c.el === w.find(sel).element)
    expect(on('[data-face="to"]')).toHaveLength(1)
    expect(on('[data-face="from"]')).toHaveLength(1)
    expect(on('.xy-dial__needle')[0].keyframes).toEqual([{ transform: 'rotate(135.00deg)' }, { transform: 'rotate(207.90deg)' }])
    for (const c of calls) for (const k of c.keyframes) expect(Object.keys(k).every((p) => ['opacity', 'transform', 'offset'].includes(p))).toBe(true)
    // At rest the static styles are the end state.
    expect(w.find('.xy-dial__needle').attributes('style')).toContain('rotate(207.9deg)')
  })

  it('a reading changed mid-move cancels the first move and starts from where the dial reads', async () => {
    const w = mount(ArcDial, { props: { value: 20 } })
    wrappers.push(w)
    await w.setProps({ value: 80 })
    await settle()
    const first = [...calls]
    await w.setProps({ value: 40 })
    await settle()
    expect(first.every((c) => c.anim.cancel.mock.calls.length === 1)).toBe(true)
    expect(calls.length).toBe(first.length * 2)
    const from = Number(/--v: ([\d.]+)/.exec(w.find('[data-face="from"]').attributes('style') ?? '')?.[1])
    expect(from).toBeGreaterThanOrEqual(0.2)
    expect(from).toBeLessThanOrEqual(0.8)
  })

  it.each([
    ['motion reduced', () => (document.documentElement.dataset.motion = 'reduce'), {}],
    ['mode none', () => {}, { mode: 'none' }]
  ])('%s: the dial lands at once', async (_n, setup, extra) => {
    setup()
    const w = mount(ArcDial, { props: { value: 30, ...extra } })
    wrappers.push(w)
    await w.setProps({ value: 90 })
    await settle()
    expect(calls).toHaveLength(0)
    expect(w.find('[data-face="to"]').attributes('style')).toContain('--v: 0.9')
    expect(w.find('.xy-dial__needle').attributes('style')).toContain('rotate(243deg)')
  })
})
