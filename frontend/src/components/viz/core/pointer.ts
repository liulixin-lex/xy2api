/**
 * Reading a chart with every input:
 * - mouse: hovering reads; leaving returns to the resting bucket;
 * - pen: press and drag to read (pointer events);
 * - touch: touch events, not pointer events. The first 10px of a move decide its direction: sideways reads (that
 *   move and every later one call preventDefault, so the page does not scroll under the finger), up or down is the
 *   page's scroll and the chart lets it go. A tap reads where it lands. After lifting the finger the reading stays; a
 *   press anywhere outside the chart clears it. (WebKit cancels a sideways pointer gesture under touch-action: pan-y
 *   once the finger drifts 20–50px vertically — bugs 203335 and 270282 — so pointer events are not used for touch.)
 * - keyboard: the chart is focusable, ← / → move one bucket, Esc and blur clear.
 */

export interface PointLike {
  clientX: number
  clientY: number
}

export interface PointerHandlers {
  /** Bucket index under the point, or -1. */
  index(e: PointLike): number
  move(i: number, e: PointLike): void
  leave(): void
  /** ← = -1, → = +1. Omit to leave the chart out of the tab order. */
  keys?: ((dir: -1 | 1) => void) | null
}

/** A touch must travel this far before its direction is decided. */
export const TOUCH_LOCK_PX = 10

/** Bind and return an unbind function. */
export function bindPointer(el: HTMLElement | SVGElement, o: PointerHandlers): () => void {
  let pen = false
  let sticky = false
  let start: PointLike | null = null
  let lock: 'x' | 'y' | null = null
  const offs: Array<() => void> = []
  const on = <K extends keyof GlobalEventHandlersEventMap>(
    target: EventTarget,
    type: K,
    fn: (e: GlobalEventHandlersEventMap[K]) => void,
    opts?: AddEventListenerOptions
  ) => {
    target.addEventListener(type, fn as EventListener, opts)
    offs.push(() => target.removeEventListener(type, fn as EventListener, opts))
  }
  const read = (p: PointLike) => {
    sticky = true
    o.move(o.index(p), p)
  }

  on(el, 'pointermove', (e) => {
    if (e.pointerType === 'mouse' || (e.pointerType === 'pen' && pen)) o.move(o.index(e), e)
  })
  on(el, 'pointerdown', (e) => {
    if (e.pointerType !== 'pen') return
    pen = true
    read(e)
  })
  const penUp = (e: PointerEvent) => {
    if (e.pointerType === 'pen') pen = false
  }
  on(el, 'pointerup', penUp)
  on(el, 'pointercancel', penUp)
  on(el, 'pointerleave', (e) => {
    if (e.pointerType === 'mouse') o.leave()
  })

  on(
    el,
    'touchstart',
    (e) => {
      const t = e.touches[0]
      if (!t || e.touches.length > 1) {
        start = null
        return
      }
      start = { clientX: t.clientX, clientY: t.clientY }
      lock = null
    },
    { passive: true }
  )
  on(
    el,
    'touchmove',
    (e) => {
      const t = e.touches[0]
      if (!start || !t) return
      if (!lock) {
        const dx = t.clientX - start.clientX
        const dy = t.clientY - start.clientY
        if (Math.hypot(dx, dy) < TOUCH_LOCK_PX) return
        lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      }
      if (lock !== 'x') return
      if (e.cancelable) e.preventDefault()
      read({ clientX: t.clientX, clientY: t.clientY })
    },
    { passive: false }
  )
  on(el, 'touchend', (e) => {
    const t = e.changedTouches[0]
    if (start && !lock && t) read({ clientX: t.clientX, clientY: t.clientY })
    start = null
    lock = null
  })
  on(el, 'touchcancel', () => {
    start = null
    lock = null
  })

  if (typeof document !== 'undefined') {
    const outside = (target: EventTarget | null) => {
      if (sticky && !el.contains(target as Node)) {
        sticky = false
        o.leave()
      }
    }
    on(document, 'touchstart', (e) => outside(e.target), { passive: true })
    on(document, 'pointerdown', (e) => {
      if (e.pointerType === 'pen') outside(e.target)
    })
  }
  if (o.keys) {
    const keys = o.keys
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0')
    on(el, 'keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        keys(e.key === 'ArrowLeft' ? -1 : 1)
      } else if (e.key === 'Escape') o.leave()
    })
    on(el, 'blur', () => o.leave())
  }
  return () => offs.forEach((f) => f())
}
