/**
 * Motion gate and a small rAF tween. Charts animate only when motion is allowed:
 * - <html data-motion> wins when present ('full' allows, 'reduced' / 'reduce' does not), so the user's own
 *   "always animate" or "reduce motion" choice overrides the system;
 * - otherwise the system's prefers-reduced-motion decides;
 * - <html data-static> (screenshot mode) never animates.
 * When motion is off every tween jumps straight to its end state.
 */

export function animOK(): boolean {
  if (typeof document === 'undefined') return false
  const root = document.documentElement
  if (root.hasAttribute('data-static')) return false
  const m = root.dataset.motion
  if (m) return m === 'full'
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }
  return true
}

/** ≈ cubic-bezier(.16, 1, .3, 1) — the --ease-out token. */
export const easeOut = (t: number) => 1 - (1 - t) ** 4
export const linear = (t: number) => t

/*
 * The document's duration tokens are read once per motion setting (round 11, M): every chart update asked
 * getComputedStyle for them, and right after a click (styles dirty) that recalculated the whole page's style first:
 * 55ms of one tip's click on the user dashboard, from the sparklines' morphs. The tokens only change with
 * <html data-motion> (reduced motion sets them to 0ms), which is part of the key.
 */
const rootTokens = new Map<string, number | null>()

function readMs(el: Element, name: string): number | null {
  const v = getComputedStyle(el).getPropertyValue(name).trim()
  if (!v) return null
  const n = parseFloat(v)
  if (Number.isNaN(n)) return null
  return v.endsWith('ms') ? n : v.endsWith('s') ? n * 1000 : n
}

/** A duration token in ms (e.g. --motion-slow), falling back when unset. */
export function cssMs(name: string, fallback: number, el?: Element | null): number {
  if (typeof getComputedStyle !== 'function' || typeof document === 'undefined') return fallback
  if (el) return readMs(el, name) ?? fallback
  const root = document.documentElement
  const key = `${name}|${root.dataset.motion ?? ''}`
  if (!rootTokens.has(key)) rootTokens.set(key, readMs(root, name))
  return rootTokens.get(key) ?? fallback
}

/** Tests: forget the tokens read so far. */
export function resetCssMsForTests() {
  rootTokens.clear()
}

/**
 * Run `step(eased t)` every frame for `dur` ms; returns a cancel function. With motion off, or no duration, the step
 * runs once at t = 1 synchronously.
 */
export function tween(dur: number, step: (t: number) => void, done?: () => void, ease = easeOut): () => void {
  if (!animOK() || !(dur > 0) || typeof requestAnimationFrame !== 'function') {
    step(1)
    done?.()
    return () => {}
  }
  const t0 = performance.now()
  let id = 0
  let stopped = false
  const frame = (now: number) => {
    if (stopped) return
    const t = Math.min(1, Math.max(0, (now - t0) / dur))
    step(ease(t))
    if (t < 1) id = requestAnimationFrame(frame)
    else done?.()
  }
  id = requestAnimationFrame(frame)
  return () => {
    stopped = true
    cancelAnimationFrame(id)
  }
}
