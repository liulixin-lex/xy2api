/**
 * NumberRoll's helpers: the per-frame budget of rolling figures and the width of each digit in a given font.
 */

/** At most this many figures roll in one refresh (the prototype's rule); the rest change in place. */
export const MAX_ROLLS = 4

let used = 0
let resetPending = false

/** Claims one roll for this refresh; false once the budget is spent. The budget resets on the next frame. */
export function claimRoll(): boolean {
  if (!resetPending) {
    resetPending = true
    const reset = () => {
      used = 0
      resetPending = false
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reset)
    else setTimeout(reset, 16)
  }
  if (used >= MAX_ROLLS) return false
  used++
  return true
}

const cache = new Map<string, number[] | null>()

/**
 * The advance width of each digit 0–9 as set in `el` (its font, size, weight and letter spacing), with proportional
 * figures: a "1" is narrower than a "0". Cached per font. null when nothing measures (no layout, e.g. tests).
 */
export function digitWidths(el: HTMLElement): number[] | null {
  const cs = getComputedStyle(el)
  const key = `${cs.fontFamily}|${cs.fontSize}|${cs.fontWeight}|${cs.letterSpacing}`
  if (cache.has(key)) return cache.get(key) ?? null
  const probe = document.createElement('span')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText =
    'position:absolute;left:0;top:0;visibility:hidden;white-space:pre;pointer-events:none;font-variant-numeric:proportional-nums lining-nums'
  el.appendChild(probe)
  const out: number[] = []
  for (let d = 0; d < 10; d++) {
    probe.textContent = String(d)
    out.push(probe.getBoundingClientRect().width)
  }
  probe.remove()
  const ok = out.every((w) => w > 0)
  // Before the web font arrives the fallback's widths are not worth keeping.
  if (ok && document.fonts?.status === 'loaded') cache.set(key, out)
  return ok ? out : null
}
