import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DROP_T,
  EASE,
  LENS,
  LENS_OK,
  SPEC,
  bindGlint,
  dispProfile,
  dropletFrames,
  initLiquidGlass,
  linearOf,
  liquidMotionOK,
  moveSegThumb,
  moveSwitchKnob,
  sdf,
  settleTime,
  sheen,
  springFn,
  watchLens
} from '../liquidGlass'

const html = document.documentElement
const last = <T>(list: readonly T[]) => list[list.length - 1]

/** The liquid layer on, motion allowed. */
function liquidOn() {
  html.dataset.motion = 'full'
  html.dataset.fx = 'liquid'
}

/** A stand-in for element.animate (jsdom has no Web Animations). */
function stubAnimate() {
  const anims: Array<{ el: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions; anim: Animation }> = []
  const animate = vi.fn(function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    const anim = {
      playState: 'running',
      cancel: vi.fn(),
      addEventListener: vi.fn(),
      currentTime: 0,
      effect: { getTiming: () => ({ duration: options.duration, easing: options.easing, fill: options.fill }), getKeyframes: () => keyframes }
    } as unknown as Animation
    anims.push({ el: this, keyframes, options, anim })
    return anim
  })
  ;(Element.prototype as Partial<Element>).animate = animate as unknown as Element['animate']
  return { animate, anims }
}

/** Layout getters keyed by class name (jsdom has no layout). */
function stubBox(sizes: Record<string, Partial<Record<'offsetWidth' | 'offsetHeight' | 'offsetLeft' | 'offsetTop' | 'clientWidth' | 'clientHeight', number>>>) {
  for (const prop of ['offsetWidth', 'offsetHeight', 'offsetLeft', 'offsetTop', 'clientWidth', 'clientHeight'] as const) {
    vi.spyOn(HTMLElement.prototype, prop, 'get').mockImplementation(function (this: HTMLElement) {
      for (const [cls, box] of Object.entries(sizes)) if (this.classList.contains(cls)) return box[prop] ?? 0
      return 0
    })
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (Element.prototype as Partial<Element>).animate
  delete html.dataset.motion
  delete html.dataset.fx
  html.removeAttribute('data-static')
  document.body.innerHTML = ''
})

describe('springFn', () => {
  it('a critically damped spring starts at 0, ends at 1 and never overshoots', () => {
    const f = springFn(520, 1)
    expect(f(0)).toBe(0)
    expect(f(2)).toBeCloseTo(1, 6)
    let prev = 0
    for (let t = 0; t <= 1; t += 0.005) {
      const v = f(t)
      expect(v).toBeGreaterThanOrEqual(prev - 1e-12)
      expect(v).toBeLessThanOrEqual(1)
      prev = v
    }
  })

  it('an underdamped spring overshoots a little', () => {
    const f = springFn(700, 0.86)
    expect(f(0)).toBeCloseTo(0, 12)
    const peak = Math.max(...Array.from({ length: 400 }, (_, i) => f(i / 400)))
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThan(1.01)
  })
})

describe('settleTime', () => {
  it('is when the spring stays within eps of 1', () => {
    const f = springFn(520, 1)
    const t = settleTime(f, 0.002)
    expect(Math.abs(1 - f(t))).toBeLessThanOrEqual(0.002)
    expect(Math.abs(1 - f(t - 2 / 240))).toBeGreaterThan(0.002)
  })

  it('is longer for a tighter eps and shorter for a stiffer spring', () => {
    const f = springFn(520, 1)
    expect(settleTime(f, 0.0001)).toBeGreaterThan(settleTime(f, 0.002))
    expect(settleTime(springFn(1000, 1), 0.002)).toBeLessThan(settleTime(f, 0.002))
  })

  it('gives up after about 3s', () => {
    expect(settleTime(springFn(1, 1), 0.001)).toBeCloseTo(3, 1)
  })
})

describe('linearOf', () => {
  it('samples the spring into a CSS linear() from 0 to 1', () => {
    const { css, ms } = linearOf(520, 1)
    expect(css).toMatch(/^linear\(0, [\d., ]+, 1\)$/)
    const pts = css.slice('linear('.length, -1).split(', ').map(Number)
    expect(pts.length).toBe(Math.max(2, Math.round((settleTime(springFn(520, 1), 0.002) * 1000) / 12)))
    pts.forEach((p, i) => {
      expect(p).toBeGreaterThanOrEqual(0)
      expect(p).toBeLessThanOrEqual(1)
      if (i) expect(p).toBeGreaterThanOrEqual(pts[i - 1])
    })
    expect(ms).toBe(Math.round(settleTime(springFn(520, 1), 0.002) * 1000))
  })

  it('the shared easings: pop is quickest, the drawer slowest', () => {
    expect(EASE.pop.ms).toBeGreaterThan(300)
    expect(EASE.pop.ms).toBeLessThan(450)
    expect(EASE.press.ms).toBeGreaterThan(EASE.pop.ms)
    expect(EASE.drawer.ms).toBeGreaterThan(EASE.press.ms)
    for (const e of Object.values(EASE)) expect(e.css.startsWith('linear(0, ')).toBe(true)
  })
})

describe('dropletFrames', () => {
  const st = { fromL: 0, fromR: 50, toL: 120, toR: 200 }
  const right = (d: { L: number; sx: number }) => d.L + d.sx * (st.toR - st.toL)

  it('one frame per 60th of the droplet time, ending exactly at rest', () => {
    const { frames, data } = dropletFrames(st)
    const n = Math.round(DROP_T * 60) + 1
    expect(DROP_T).toBeGreaterThan(0)
    expect(DROP_T).toBeLessThan(1)
    expect(frames).toHaveLength(n)
    expect(data).toHaveLength(n)
    expect(frames[n - 1]).toEqual({ transform: 'translateX(120px) scaleX(1) scaleY(1)', opacity: 1 })
    expect(data[n - 1]).toEqual({ L: 120, sx: 1, sy: 1, p: 1 })
  })

  it('starts where the thumb was, at its old width', () => {
    const { frames } = dropletFrames(st)
    expect(frames[0].transform).toBe(`translateX(0.00px) scaleX(${(50 / 80).toFixed(4)}) scaleY(1.0000)`)
  })

  it('the leading edge moves first, so the drop stretches, thins and stays legible', () => {
    const { data, frames } = dropletFrames(st)
    const i = 3
    const leadProgress = (right(data[i]) - st.fromR) / (st.toR - st.fromR)
    const trailProgress = (data[i].L - st.fromL) / (st.toL - st.fromL)
    expect(leadProgress).toBeGreaterThan(trailProgress)
    expect(data.some((d) => d.sy < 1)).toBe(true)
    expect(Math.min(...data.map((d) => d.sy))).toBeGreaterThanOrEqual(0.86)
    expect(Math.min(...frames.map((f) => Number(f.opacity)))).toBeGreaterThanOrEqual(0.72)
  })

  it('moving left, the left edge leads', () => {
    const back = { fromL: 120, fromR: 200, toL: 0, toR: 50 }
    const { data } = dropletFrames(back)
    const d = data[3]
    const leftProgress = (back.fromL - d.L) / (back.fromL - back.toL)
    const rightProgress = (back.fromR - (d.L + d.sx * 50)) / (back.fromR - back.toR)
    expect(leftProgress).toBeGreaterThan(rightProgress)
  })

  it('honours minSy and thin: false', () => {
    const { data, frames } = dropletFrames(st, { minSy: 0.95, thin: false })
    expect(Math.min(...data.map((d) => d.sy))).toBeGreaterThanOrEqual(0.95)
    expect(frames.slice(0, -1).every((f) => f.opacity === '1.000')).toBe(true)
  })
})

describe('sdf', () => {
  const W = 100
  const H = 40
  const R = 10

  it('is negative inside, zero on the edge, positive outside', () => {
    expect(sdf(50, 20, W, H, R).d).toBe(-20)
    expect(sdf(50, 0, W, H, R).d).toBeCloseTo(0)
    expect(sdf(100, 20, W, H, R).d).toBeCloseTo(0)
    expect(sdf(120, 20, W, H, R)).toEqual({ d: 20, nx: 1, ny: 0 })
    expect(sdf(50, -5, W, H, R)).toEqual({ d: 5, nx: 0, ny: -1 })
  })

  it('rounds the corners with radius r and a unit outward normal', () => {
    const corner = sdf(0, 0, W, H, R)
    expect(corner.d).toBeCloseTo(Math.SQRT2 * R - R, 6)
    expect(Math.hypot(corner.nx, corner.ny)).toBeCloseTo(1, 9)
    expect(corner.nx).toBeLessThan(0)
    expect(corner.ny).toBeLessThan(0)
    const onArc = R - R * Math.SQRT1_2
    expect(sdf(onArc, onArc, W, H, R).d).toBeCloseTo(0, 6)
  })
})

describe('the lens and its light (round nine: softer, more liquid)', () => {
  it('bends at most half as far as before over a wider rim, the rim partly frosted', () => {
    expect(LENS.bar.disp).toBeLessThanOrEqual(6.5)
    expect(LENS.pop.disp).toBeLessThanOrEqual(4.5)
    expect(LENS.bar.bezel).toBeGreaterThan(19)
    expect(LENS.pop.bezel).toBeGreaterThan(13)
    for (const k of ['bar', 'pop'] as const) {
      expect(LENS[k].disp / LENS[k].bezel).toBeLessThan(0.3)
      expect(LENS[k].clear).toBeGreaterThan(0)
      expect(LENS[k].clear).toBeLessThan(1)
    }
  })

  it('draws the arc highlight as a wide faint sheen, not a bright band', () => {
    expect(SPEC.streak).toBeLessThanOrEqual(0.5)
    expect(SPEC.streakWidth).toBeGreaterThanOrEqual(0.3)
    expect(SPEC.focus).toBeLessThan(0.55)
  })
})

describe('dispProfile', () => {
  it('is zero on the flat and within (0, 1] across the rim', () => {
    expect(dispProfile(1)).toBe(0)
    expect(dispProfile(2)).toBe(0)
    for (let x = 0; x < 1; x += 0.02) {
      expect(dispProfile(x)).toBeGreaterThan(0)
      expect(dispProfile(x)).toBeLessThanOrEqual(1)
    }
  })

  it('falls off steadily from just inside the rim to the flat', () => {
    let prev = Infinity
    for (let x = 0.18; x < 1; x += 0.02) {
      const v = dispProfile(x)
      expect(v).toBeLessThan(prev)
      prev = v
    }
  })
})

describe('liquidMotionOK', () => {
  it('needs full motion and the liquid layer', () => {
    expect(liquidMotionOK()).toBe(false)
    html.dataset.motion = 'full'
    expect(liquidMotionOK()).toBe(false)
    html.dataset.fx = 'space liquid'
    expect(liquidMotionOK()).toBe(true)
  })

  it('is off with reduced motion, the static flag, or a different fx', () => {
    liquidOn()
    html.dataset.motion = 'reduce'
    expect(liquidMotionOK()).toBe(false)
    html.dataset.motion = 'full'
    html.setAttribute('data-static', '')
    expect(liquidMotionOK()).toBe(false)
    html.removeAttribute('data-static')
    html.dataset.fx = 'liquidish'
    expect(liquidMotionOK()).toBe(false)
  })
})

describe('watchLens', () => {
  function fakeCanvas() {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: vi.fn()
        }) as unknown as CanvasRenderingContext2D
    )
    return vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
  }
  /** Chromium (navigator.userAgentData) for a fresh copy of the module. */
  async function chromium() {
    Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Chromium' }] } })
    vi.resetModules()
    const fresh = await import('../liquidGlass')
    expect(fresh.LENS_OK).toBe(true)
    return fresh
  }
  const notChromium = () => delete (navigator as Navigator & { userAgentData?: unknown }).userAgentData
  const observed = () => new Promise((r) => setTimeout(r, 0))

  function sized(w: number, h: number) {
    const el = document.body.appendChild(document.createElement('div'))
    el.className = 'lens-host'
    stubBox({ 'lens-host': { offsetWidth: w, offsetHeight: h } })
    return el
  }

  it('is a no-op without ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const el = sized(40, 20)
    const stop = watchLens(el, 'pop')
    expect(typeof stop).toBe('function')
    expect(document.querySelector('svg')).toBeNull()
    expect(el.style.getPropertyValue('--fx-spec')).toBe('')
    stop()
  })

  it('draws nothing for an element without a size', () => {
    const el = document.body.appendChild(document.createElement('div'))
    const stop = watchLens(el, 'bar')
    expect(document.querySelector('filter')).toBeNull()
    stop()
  })

  it('off Chromium: the optical mask only; no lens filter is drawn (nothing would read it)', () => {
    expect(LENS_OK).toBe(false)
    const maps = fakeCanvas()
    const el = sized(40, 20)
    const stop = watchLens(el, 'pop')
    expect(el.style.getPropertyValue('--fx-spec')).toBe('url("data:image/png;base64,AAAA")')
    expect(el.style.getPropertyValue('--fx-lens')).toBe('')
    expect(el.classList.contains('fx-lensed')).toBe(false)
    expect(document.querySelector('filter')).toBeNull()
    expect(maps).toHaveBeenCalledTimes(1)
    stop()
  })

  /* Review suggestion: with reduced transparency the bars' CSS drops the lens, yet each bar drew both per-pixel maps and
     an SVG filter on mount. */
  it('on Chromium with reduced transparency: the mask only; the glass coming back draws the map alone', async () => {
    try {
      const fresh = await chromium()
      const maps = fakeCanvas()
      html.dataset.transparency = 'reduce'
      const el = sized(40, 20)
      const stop = fresh.watchLens(el, 'bar')
      expect(maps).toHaveBeenCalledTimes(1)
      expect(el.style.getPropertyValue('--fx-spec')).not.toBe('')
      expect(document.querySelector('filter')).toBeNull()
      expect(el.classList.contains('fx-lensed')).toBe(false)
      html.dataset.transparency = 'full'
      await observed()
      expect(maps).toHaveBeenCalledTimes(2)
      expect(document.querySelector('filter')?.getAttribute('width')).toBe('40')
      expect(el.classList.contains('fx-lensed')).toBe(true)
      // Reduced and back again at the same size: nothing is drawn twice.
      html.dataset.transparency = 'reduce'
      await observed()
      html.dataset.transparency = 'full'
      await observed()
      expect(maps).toHaveBeenCalledTimes(2)
      stop()
      // Unwatched: a later change of look draws nothing for it.
      html.dataset.transparency = 'reduce'
      await observed()
      html.dataset.transparency = 'full'
      await observed()
      expect(maps).toHaveBeenCalledTimes(2)
    } finally {
      notChromium()
      delete html.dataset.transparency
    }
  })

  it('on Chromium: the backdrop lens as well', async () => {
    Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Chromium' }] } })
    try {
      vi.resetModules()
      const fresh = await import('../liquidGlass')
      expect(fresh.LENS_OK).toBe(true)
      fakeCanvas()
      const el = sized(40, 20)
      const stop = fresh.watchLens(el, 'bar')
      const id = document.querySelector('filter')?.id
      expect(el.style.getPropertyValue('--fx-lens')).toBe(`url(#${id})`)
      expect(el.classList.contains('fx-lensed')).toBe(true)
      stop()
    } finally {
      delete (navigator as Navigator & { userAgentData?: unknown }).userAgentData
    }
  })

  it('redraws 90ms after the element stops resizing', async () => {
    vi.useFakeTimers()
    let notify: ResizeObserverCallback = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          notify = cb
        }
        observe = vi.fn()
        unobserve = vi.fn()
        disconnect = vi.fn()
      }
    )
    try {
      const fresh = await chromium()
      const maps = fakeCanvas()
      const box = { offsetWidth: 40, offsetHeight: 20 }
      const el = document.body.appendChild(document.createElement('div'))
      el.className = 'lens-host'
      stubBox({ 'lens-host': box })
      const stop = fresh.watchLens(el, 'pop')
      const filter = () => document.querySelector('filter')
      expect(maps).toHaveBeenCalledTimes(2)

      box.offsetWidth = 60
      notify([{ target: el } as unknown as ResizeObserverEntry], {} as ResizeObserver)
      vi.advanceTimersByTime(89)
      expect(filter()?.getAttribute('width')).toBe('40')
      vi.advanceTimersByTime(1)
      expect(filter()?.getAttribute('width')).toBe('60')
      expect(maps).toHaveBeenCalledTimes(4)
      stop()
    } finally {
      notChromium()
    }
  })
})

describe('moveSegThumb', () => {
  function seg() {
    const s = document.body.appendChild(document.createElement('div'))
    s.className = 'seg'
    const thumb = s.appendChild(document.createElement('span'))
    thumb.className = 'seg__thumb'
    return { s, thumb }
  }

  it('leaves the slide to the caller when liquid motion is off', () => {
    const { animate } = stubAnimate()
    const { s, thumb } = seg()
    expect(moveSegThumb(s, thumb, 0, 50, 60, 50)).toBe(false)
    expect(animate).not.toHaveBeenCalled()
  })

  it('runs the droplet and marks the control as moving for a while', () => {
    vi.useFakeTimers()
    liquidOn()
    const { anims } = stubAnimate()
    const { s, thumb } = seg()
    expect(moveSegThumb(s, thumb, 0, 50, 60, 50)).toBe(true)
    expect(anims).toHaveLength(1)
    expect(anims[0].el).toBe(thumb)
    expect(anims[0].options.duration).toBeCloseTo(DROP_T * 1000)
    expect(last(anims[0].keyframes)).toEqual({ transform: 'translateX(60px) scaleX(1) scaleY(1)', opacity: 1 })
    expect(s.classList.contains('fx-moving')).toBe(true)
    vi.advanceTimersByTime(DROP_T * 1000 * 0.7)
    expect(s.classList.contains('fx-moving')).toBe(false)
  })

  it('a new move cancels the drop in flight and starts from where it is', () => {
    liquidOn()
    const { anims } = stubAnimate()
    const { s, thumb } = seg()
    moveSegThumb(s, thumb, 0, 50, 60, 50)
    moveSegThumb(s, thumb, 60, 50, 120, 50)
    expect(anims[0].anim.cancel).toHaveBeenCalled()
    expect(last(anims[1].keyframes)).toEqual({ transform: 'translateX(120px) scaleX(1) scaleY(1)', opacity: 1 })
  })
})

describe('moveSwitchKnob', () => {
  function toggle() {
    const b = document.body.appendChild(document.createElement('button'))
    b.className = 'tgl'
    b.innerHTML = '<span class="tgl__track"><span class="tgl__knob"></span></span>'
    return b
  }

  it('does nothing when liquid motion is off', () => {
    const { animate } = stubAnimate()
    const b = toggle()
    moveSwitchKnob(b, true)
    expect(animate).not.toHaveBeenCalled()
    expect(b.classList.contains('fx-tgl')).toBe(false)
  })

  it('does nothing without room to travel', () => {
    liquidOn()
    const { animate } = stubAnimate()
    moveSwitchKnob(toggle(), true)
    expect(animate).not.toHaveBeenCalled()
  })

  it('moves the knob as a droplet and adds the travelling lens', () => {
    liquidOn()
    stubBox({ tgl__track: { clientWidth: 36, clientHeight: 20 }, tgl__knob: { offsetWidth: 16, offsetHeight: 16, offsetLeft: 2, offsetTop: 2 } })
    const { anims } = stubAnimate()
    const b = toggle()
    moveSwitchKnob(b, true)
    const knob = b.querySelector('.tgl__knob')!
    // travel = 36 - 16 - 2 * 2
    expect(anims[0].el).toBe(knob)
    expect(last(anims[0].keyframes)).toEqual({ transform: 'translateX(16px) scaleX(1) scaleY(1)', opacity: 1 })
    expect(b.classList.contains('fx-tgl')).toBe(true)
    expect(b.querySelector('.tgl__track > .fx-tfill')).not.toBeNull()
    expect(knob.querySelector('.fx-klens .fx-ktrack .fx-tfill')).not.toBeNull()
    // the lens fades out at the end; the fill sweeps to full
    const lens = anims.find((a) => a.el.classList.contains('fx-klens'))!
    expect(last(lens.keyframes)).toEqual({ opacity: '0.000' })
    const fill = anims.find((a) => a.el.parentElement?.classList.contains('tgl__track') && a.el.classList.contains('fx-tfill'))!
    expect(last(fill.keyframes)).toEqual({ transform: 'scaleX(1.0000)' })

    // switching back reuses the lens and cancels its animations
    moveSwitchKnob(b, false)
    expect(lens.anim.cancel).toHaveBeenCalled()
    expect(b.querySelectorAll('.fx-klens')).toHaveLength(1)
  })
})

describe('bindGlint and sheen', () => {
  function bar() {
    const b = document.body.appendChild(document.createElement('div'))
    b.innerHTML = '<div class="fx-optic"><i class="fx-optic__glint"></i><i class="fx-sheen__band"></i></div>'
    b.getBoundingClientRect = () => ({ left: 100, top: 0, width: 400, height: 48, right: 500, bottom: 48, x: 100, y: 0, toJSON: () => ({}) }) as DOMRect
    return b
  }
  const move = (el: Element, clientX: number, pointerType = 'mouse') =>
    el.dispatchEvent(new PointerEvent('pointermove', { clientX, pointerType, bubbles: true }))

  it('the light follows the pointer once a frame, and leaves with it', () => {
    vi.useFakeTimers()
    liquidOn()
    const b = bar()
    const glint = b.querySelector<HTMLElement>('.fx-optic__glint')!
    const stop = bindGlint(b)
    move(b, 150)
    expect(b.classList.contains('fx-lit')).toBe(false)
    vi.advanceTimersToNextFrame()
    expect(glint.style.transform).toBe('translateX(50px)')
    expect(b.classList.contains('fx-lit')).toBe(true)
    b.dispatchEvent(new PointerEvent('pointerleave'))
    expect(b.classList.contains('fx-lit')).toBe(false)

    stop()
    move(b, 300)
    vi.advanceTimersToNextFrame()
    expect(glint.style.transform).toBe('translateX(50px)')
  })

  it('ignores touch and reduced motion', () => {
    vi.useFakeTimers()
    const b = bar()
    const stop = bindGlint(b)
    liquidOn()
    move(b, 150, 'touch')
    html.dataset.motion = 'reduce'
    move(b, 150)
    vi.advanceTimersToNextFrame()
    expect(b.classList.contains('fx-lit')).toBe(false)
    stop()
  })

  it('sheen runs only with liquid motion', () => {
    const { anims } = stubAnimate()
    const b = bar()
    sheen(b)
    expect(anims).toHaveLength(0)
    liquidOn()
    sheen(b)
    expect(anims).toHaveLength(1)
    expect(anims[0].el.classList.contains('fx-sheen__band')).toBe(true)
    expect(anims[0].options.duration).toBe(900)
  })
})

describe('initLiquidGlass', () => {
  it('writes the spring easings onto <html> and squeezes a pressed segmented thumb', () => {
    initLiquidGlass()
    initLiquidGlass()
    expect(html.style.getPropertyValue('--fx-ease-pop')).toBe(EASE.pop.css)
    expect(html.style.getPropertyValue('--fx-dur-drawer')).toBe(`${EASE.drawer.ms}ms`)

    liquidOn()
    stubBox({ seg__thumb: { offsetWidth: 60 } })
    const { anims } = stubAnimate()
    const s = document.body.appendChild(document.createElement('div'))
    s.className = 'seg'
    s.innerHTML = '<span class="seg__thumb"></span><button class="seg__opt">A</button>'
    s.querySelector('button')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    // listeners are registered once
    expect(anims).toHaveLength(1)
    expect(anims[0].options).toEqual(expect.objectContaining({ composite: 'add', fill: 'forwards' }))
    expect(last(anims[0].keyframes)).toEqual({ transform: 'translateX(1.50px) scale(0.95, 0.88)' })

    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    expect(anims).toHaveLength(2)
    expect(anims[1].options).toEqual(expect.objectContaining({ duration: EASE.press.ms, easing: EASE.press.css }))
    expect(anims[0].anim.cancel).toHaveBeenCalled()
  })
})
