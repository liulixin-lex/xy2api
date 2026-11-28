/**
 * Curve morphing between two drawn states. A state maps a series key to its pixel points (null = missing bucket).
 * - Same keys, same lengths and the same missing buckets: interpolate every point (--motion-slow, ease-out).
 * - Anything else (bucket count or gaps changed): cross-fade the old drawing out and the new one in
 *   (--motion-fade, linear; opacity only).
 * - 'grow': first entry, rising from the baseline.
 * - 'none': draw at once (polling refresh, resize).
 * Paths are rewritten through `d` attributes from requestAnimationFrame; CSS `d` animation is never used (Safari).
 */
import type { Pt, Slot } from './monotone'
import { animOK, cssMs, linear, tween } from './motion'

export type MorphState = Record<string, Slot[]>
export type MorphMode = 'none' | 'morph' | 'grow'

export function compatible(a: MorphState | null, b: MorphState | null): boolean {
  if (!a || !b) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  for (const k of ka) {
    const x = a[k]
    const y = b[k]
    if (!y || x.length !== y.length) return false
    for (let j = 0; j < x.length; j++) if ((x[j] == null) !== (y[j] == null)) return false
  }
  return true
}

/** Same keys and the very same points: nothing to animate. */
export function sameState(a: MorphState | null, b: MorphState | null): boolean {
  if (!compatible(a, b)) return false
  for (const k of Object.keys(b as MorphState)) {
    const x = (a as MorphState)[k]
    const y = (b as MorphState)[k]
    for (let j = 0; j < y.length; j++) {
      const p = x[j]
      const q = y[j]
      if (p && q && (Math.abs(p.x - q.x) > 0.01 || Math.abs(p.y - q.y) > 0.01)) return false
    }
  }
  return true
}

export function mix(a: MorphState, b: MorphState, t: number): MorphState {
  const out: MorphState = {}
  for (const k of Object.keys(b)) {
    const from = a[k]
    out[k] = b[k].map((p, j) => {
      const q = from?.[j]
      if (p == null || q == null) return p
      return { x: q.x + (p.x - q.x) * t, y: q.y + (p.y - q.y) * t }
    })
  }
  return out
}

/** Every point dropped onto the baseline (the start of 'grow'). */
export function flatten(state: MorphState, baseY: number): MorphState {
  const out: MorphState = {}
  for (const k of Object.keys(state)) out[k] = state[k].map((p): Pt | null => (p == null ? null : { x: p.x, y: baseY }))
  return out
}

export interface MorphFrame {
  /** What to draw now. */
  state: MorphState
  /** The previous drawing being faded out, with its opacity; null when none. */
  ghostOpacity: number | null
  /** Opacity of the current drawing (below 1 only while cross-fading in). */
  opacity: number
}

/**
 * Drives a chart's drawn state. `onFrame` receives every frame; `onGhost` is called once when a cross-fade starts so
 * the chart can freeze a copy of its previous drawing.
 */
export class Morpher {
  /** The target being drawn towards. */
  state: MorphState | null = null
  /** What is on screen right now (differs from `state` mid-animation). */
  drawn: MorphState | null = null
  private stop: (() => void) | null = null

  constructor(
    private readonly onFrame: (f: MorphFrame) => void,
    private readonly onGhost: () => void = () => {}
  ) {}

  set(next: MorphState, mode: MorphMode, baseY = 0): void {
    /* An interrupted morph continues from what is on screen, not from its old target: no jump. */
    const prev = this.drawn ?? this.state
    this.cancel()
    this.state = next
    const draw = (state: MorphState, opacity = 1, ghostOpacity: number | null = null) => {
      this.drawn = state
      this.onFrame({ state, opacity, ghostOpacity })
    }
    if (mode === 'none' || !animOK() || (!prev && mode !== 'grow') || (mode === 'morph' && sameState(prev, next))) {
      draw(next)
      return
    }
    if (mode === 'grow') {
      const base = flatten(next, baseY)
      this.stop = tween(cssMs('--motion-slow', 420), (t) => draw(mix(base, next, t)), () => (this.stop = null))
      return
    }
    if (compatible(prev, next)) {
      const from = prev as MorphState
      this.stop = tween(cssMs('--motion-slow', 420), (t) => draw(mix(from, next, t)), () => (this.stop = null))
      return
    }
    this.onGhost()
    this.stop = tween(
      cssMs('--motion-fade', 180),
      (t) => draw(next, t, t >= 1 ? null : 1 - t),
      () => {
        this.stop = null
        draw(next)
      },
      linear
    )
  }

  /** Redraw the current target at once (resize, focus change). */
  redraw(next?: MorphState): void {
    this.cancel()
    if (next) this.state = next
    if (this.state) {
      this.drawn = this.state
      this.onFrame({ state: this.state, opacity: 1, ghostOpacity: null })
    }
  }

  cancel(): void {
    if (this.stop) {
      this.stop()
      this.stop = null
    }
  }
}
