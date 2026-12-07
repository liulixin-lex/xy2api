/**
 * The app's one set of springs (round eleven, R's three profiles): mass 1, damping c = 2ζ√k, velocity in units per
 * second. Overshoot from rest stays under 3% and each settles inside ±0.5% by its `duration`.
 *
 * | profile  | k / ζ      | overshoot · settle | for                                                              |
 * | fast     | 1800 / .78 | ~2%   · ~170ms     | presses (1 → .98 → 1), switches, menus and tips leaving, small number feedback |
 * | standard | 1000 / .75 | ~2.8% · ~230ms     | tab and segment indicators, menus, tips and dialogs coming in, a few moved items |
 * | soft     |  600 / .80 | ~1.5% · ~300ms     | desktop drawers, bottom sheets, larger short-distance entrances (they leave on fast) |
 * | elastic  |  700 / .64 | ~7%   · ~320ms     | round 14 (the owner: "interactions can be a little elastic and fluid"): a press let go, a segment's thumb, a switch's knob, a card's hover lift |
 *
 * Three ways to use them:
 * - createSpring(): an element's transform on WAAPI keyframes sampled once per target change. A new target mid-way
 *   starts from where the element is on screen and how fast it is going (no jump, no restart from rest).
 * - The CSS custom properties written by initSpringTokens() (--spring-<profile> and --spring-<profile>-dur): a spring
 *   sampled into linear() for a transition that plays once. They are written only where linear() is supported, so the
 *   stylesheet's var() fallback (a cubic-bezier) holds elsewhere; an unsupported value would void the whole
 *   transition declaration.
 * - initPressFeedback(): buttons and chips sink to .97 while held and spring back (elastic, a small bounce) when let go.
 *
 * Springs move transform only; opacity enters in 160–220ms ease-out and leaves in 120–160ms ease-in. With reduced
 * motion every caller lands on the end state at once.
 */
export const springs = {
  fast: { stiffness: 1800, ratio: 0.78, duration: 180 },
  standard: { stiffness: 1000, ratio: 0.75, duration: 240 },
  soft: { stiffness: 600, ratio: 0.8, duration: 310 },
  elastic: { stiffness: 700, ratio: 0.64, duration: 420 }
} as const

export type SpringProfile = keyof typeof springs

export function springSample(from: number, velocity: number, to: number, time: number, profile: SpringProfile) {
  const { stiffness, ratio } = springs[profile]
  const decay = ratio * Math.sqrt(stiffness)
  const frequency = Math.sqrt(stiffness - decay * decay)
  const a = from - to
  const b = (velocity + decay * a) / frequency
  const cos = Math.cos(frequency * time)
  const sin = Math.sin(frequency * time)
  const envelope = Math.exp(-decay * time)
  const displacement = envelope * (a * cos + b * sin)
  return { value: to + displacement, velocity: envelope * frequency * (b * cos - a * sin) - decay * displacement }
}

interface Point {
  ms: number
  values: number[]
}

/** Interpolate the same line segments as WAAPI to resume the position and its incoming derivative. */
function atTime(points: Point[], ms: number) {
  const end = points[points.length - 1]
  if (ms >= end.ms) return end.values.map(value => ({ value, velocity: 0 }))
  const i = Math.max(1, points.findIndex(point => point.ms >= ms))
  const a = points[i - 1]
  const b = points[i]
  return a.values.map((value, j) => {
    const rate = (b.values[j] - value) / (b.ms - a.ms)
    return { value: value + rate * (ms - a.ms), velocity: rate * 1000 }
  })
}

export interface SpringControl {
  /**
   * Moves `el` from `from` (or from where a running move has it now, with its velocity) to `to`. `velocity` gives a
   * start from rest a speed of its own (a finger let go of a sheet). `finish` runs once the move settles, not when a
   * later move replaces it.
   */
  move(
    el: HTMLElement,
    from: number[],
    to: number[],
    profile: SpringProfile,
    transform: (values: number[]) => string,
    finish?: () => void,
    velocity?: number[]
  ): void
  /** Stops a running move where it is (the element falls back to its own style). */
  cancel(): void
  /** Whether a move is running. */
  readonly running: boolean
}

/** Generate keyframes only when the target changes. The browser clocks the animation. */
export function createSpring(): SpringControl {
  let running: { animation: Animation; points: Point[] } | undefined
  function cancel() {
    running?.animation.cancel()
    running = undefined
  }
  function move(el: HTMLElement, from: number[], to: number[], profile: SpringProfile,
    transform: (values: number[]) => string, finish?: () => void, velocity?: number[]) {
    const start = running ? atTime(running.points, Number(running.animation.currentTime ?? 0))
      : from.map((value, i) => ({ value, velocity: velocity?.[i] ?? 0 }))
    cancel()
    const duration = springs[profile].duration
    const count = Math.ceil(duration / 8)
    // A one-millisecond lead segment continues the old tangent before the new force bends it.
    const points: Point[] = [
      { ms: 0, values: start.map(s => s.value) },
      { ms: 1, values: start.map(s => s.value + s.velocity / 1000) }
    ]
    for (let i = 1; i < count; i++) {
      const ms = duration * i / count
      const values = to.map((target, j) => springSample(start[j].value, start[j].velocity, target, ms / 1000, profile).value)
      points.push({ ms, values })
    }
    points.push({ ms: duration, values: to })
    const frames = points.map(p => ({ transform: transform(p.values), offset: p.ms / duration }))
    const animation = el.animate(frames, { duration, easing: 'linear' })
    // Started on this frame's clock, not after the pending phase: a new target mid-way would otherwise hold the element
    // still for a frame or two (measured on the switch: three equal frames at each quick reversal).
    const now = typeof document !== 'undefined' ? document.timeline?.currentTime : null
    if (now != null) animation.startTime = now
    running = { animation, points }
    animation.onfinish = () => {
      if (running?.animation !== animation) return
      running = undefined
      finish?.()
    }
  }
  return {
    move,
    cancel,
    get running() {
      // An animation cancelled from elsewhere (idle) never finishes: it is not running.
      return !!running && running.animation.playState !== 'idle'
    }
  }
}

/** A profile from rest (0 → 1) sampled every ~8ms into a CSS linear() easing, and how long it plays. */
export function springEasing(profile: SpringProfile): { css: string; ms: number } {
  const ms = springs[profile].duration
  const count = Math.ceil(ms / 8)
  const stops: string[] = []
  for (let i = 0; i <= count; i++) {
    const value = i === count ? 1 : springSample(0, 0, 1, (ms * i) / count / 1000, profile).value
    stops.push(String(Math.round(value * 1e4) / 1e4))
  }
  return { css: `linear(${stops.join(', ')})`, ms }
}

/**
 * The stylesheet's names for the springs. --fx-ease-* are the older names the overlay rules still read
 * (theme/fx-liquid.css, kit.css, Select, Toast): a popover is a standard spring, a drawer a soft one, a press a fast one.
 */
const ALIASES: Record<string, SpringProfile> = { pop: 'standard', drawer: 'soft', press: 'fast' }

export function supportsLinearEasing(): boolean {
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('transition-timing-function', 'linear(0, 1)')
}

/** Writes the spring easings on <html>, once, where the browser can play them. */
export function initSpringTokens(root: HTMLElement = document.documentElement) {
  if (!supportsLinearEasing()) return
  for (const profile of Object.keys(springs) as SpringProfile[]) {
    const { css, ms } = springEasing(profile)
    root.style.setProperty(`--spring-${profile}`, css)
    root.style.setProperty(`--spring-${profile}-dur`, `${ms}ms`)
  }
  for (const [alias, profile] of Object.entries(ALIASES)) {
    root.style.setProperty(`--fx-ease-${alias}`, `var(--spring-${profile})`)
    root.style.setProperty(`--fx-dur-${alias}`, `var(--spring-${profile}-dur)`)
  }
}

/**
 * A block that has just been put on screen (a page's section, a settings group, a tab's content) comes in once: it
 * fades from `from` to 1 over 200ms (ease-out) while it rises `rise` px on the soft spring. Content is readable from the
 * first frame (it never starts transparent). Returns the animations so a caller can cancel them; none with reduced
 * motion or without WAAPI.
 */
export function riseIn(el: Element, { delay = 0, rise = 6, from = 0.4 }: { delay?: number; rise?: number; from?: number } = {}): Animation[] {
  if (!motionAllowed() || typeof (el as HTMLElement).animate !== 'function') return []
  const spring = supportsLinearEasing() ? springEasing('soft') : { css: 'cubic-bezier(0.16, 1, 0.3, 1)', ms: 260 }
  return [
    el.animate([{ opacity: from }, { opacity: 1 }], { duration: 200, delay, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' }),
    el.animate([{ transform: `translate3d(0, ${rise}px, 0)` }, { transform: 'none' }], { duration: spring.ms, delay, easing: spring.css, fill: 'backwards' })
  ]
}

/**
 * Content swapped in place (a figure's new value, a list that replaces its skeleton) comes into focus once (round 22,
 * 模糊切换): from .3 opacity and a 3px blur to sharp over 220ms (ease-out), the new content replacing the old at the dip.
 * Nothing is left on the element after (no fill): filter and opacity on text switch Windows to greyscale text. None
 * with reduced motion (<html data-motion="reduce">, which follows the system's setting) or without WAAPI.
 */
export function blurIn(el: Element, { from = 0.3, blur = 3 }: { from?: number; blur?: number } = {}): Animation[] {
  if (!motionAllowed() || typeof (el as HTMLElement).animate !== 'function') return []
  return [el.animate([{ opacity: from, filter: `blur(${blur}px)` }, { opacity: 1, filter: 'blur(0px)' }], { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' })]
}

/** Animations may play: the appearance's motion setting (<html data-motion>) and not a static (screenshot) page. */
export function motionAllowed(): boolean {
  if (typeof document === 'undefined') return false
  const root = document.documentElement
  return root.dataset.motion !== 'reduce' && !root.hasAttribute('data-static')
}

/* ------------------------------------------------------------------
   Press feedback: one listener for every button and chip
   ------------------------------------------------------------------ */

/** What sinks under a press: buttons, the bars' tools, filter chips, and anything marked data-press. */
export const PRESSABLE = '.btn, .tool, .pz-chip, [data-press]'
/**
 * One element, one transform writer (round 11, third wave): clickable cards and cells float on hover (C3's CSS hook,
 * a 1–2px lift on a spring, no float under reduced motion or a coarse pointer) and are never pressed; buttons and chips
 * are pressed and never float. An element carrying the float hook is skipped here, whatever else it matches; so is
 * anything already moved by its own transform when the press lands (a hovered card mid-lift).
 */
export const PRESS_SKIP = '[data-hover-float]'
const PRESSED = 0.97

interface Pressed {
  el: HTMLElement
  spring: SpringControl
}
const springsByElement = new WeakMap<HTMLElement, SpringControl>()
let pressed: Pressed | null = null

function springOf(el: HTMLElement) {
  let spring = springsByElement.get(el)
  if (!spring) springsByElement.set(el, (spring = createSpring()))
  return spring
}

function sink(el: HTMLElement) {
  if (pressed?.el === el) return
  release()
  if (!motionAllowed() || typeof el.animate !== 'function') return
  if (el.matches(':disabled, [aria-disabled="true"]') || el.matches(PRESS_SKIP)) return
  // An element that is placed, turned or lifted by its own transform keeps it: scaling over it would move it. (The only
  // inline transform this writes is the held scale.) Its own spring back from the last press is not such a transform:
  // pressed again before it is up (a quick double press), it turns round from where it is and how fast it is going.
  const ownSpring = springsByElement.get(el)?.running === true
  if (!ownSpring && el.style.transform !== `scale(${PRESSED})` && getComputedStyle(el).transform !== 'none') return
  const spring = springOf(el)
  pressed = { el, spring }
  el.style.transform = `scale(${PRESSED})`
  spring.move(el, [1], [PRESSED], 'fast', ([s]) => `scale(${s})`)
}

function release() {
  if (!pressed) return
  const { el, spring } = pressed
  pressed = null
  el.style.transform = ''
  if (!motionAllowed()) {
    spring.cancel()
    return
  }
  spring.move(el, [PRESSED], [1], 'elastic', ([s]) => `scale(${s})`)
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  const el = (event.target as Element | null)?.closest?.<HTMLElement>(PRESSABLE)
  if (el) sink(el)
}

/** The pointer slid off the pressed element while held: it comes back up (the press will not click). */
function onPointerOut(event: PointerEvent) {
  if (!pressed) return
  const to = event.relatedTarget as Node | null
  if (pressed.el.contains(event.target as Node) && !(to && pressed.el.contains(to))) release()
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== ' ' || event.repeat) return
  const el = (event.target as Element | null)?.closest?.<HTMLElement>(PRESSABLE)
  if (el && el === event.target) sink(el)
}

function onKeyUp(event: KeyboardEvent) {
  if (event.key === ' ') release()
}

let pressStarted = false
/** Once, at start-up. */
export function initPressFeedback() {
  if (pressStarted || typeof document === 'undefined') return
  pressStarted = true
  document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true })
  document.addEventListener('pointerup', release, { capture: true, passive: true })
  document.addEventListener('pointercancel', release, { capture: true, passive: true })
  document.addEventListener('pointerout', onPointerOut, { capture: true, passive: true })
  document.addEventListener('dragstart', release, { capture: true, passive: true })
  document.addEventListener('keydown', onKeyDown, true)
  document.addEventListener('keyup', onKeyUp, true)
  window.addEventListener('blur', release)
}

/** Tests: forget the start-up and any press in progress. */
export function resetPressFeedbackForTests() {
  if (typeof document !== 'undefined') {
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('pointerup', release, true)
    document.removeEventListener('pointercancel', release, true)
    document.removeEventListener('pointerout', onPointerOut, true)
    document.removeEventListener('dragstart', release, true)
    document.removeEventListener('keydown', onKeyDown, true)
    document.removeEventListener('keyup', onKeyUp, true)
    window.removeEventListener('blur', release)
  }
  pressStarted = false
  pressed = null
}
