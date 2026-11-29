/**
 * Reading a chart with every input:
 * - mouse: hovering reads; leaving returns to the resting bucket;
 * - touch / pen: press and drag sideways to read (touch-action: pan-y keeps vertical scrolling); after lifting the
 *   finger the reading stays, a press anywhere outside the chart clears it;
 * - keyboard: the chart is focusable, ← / → move one bucket, Esc and blur clear.
 */

export interface PointerHandlers {
  /** Bucket index under the event, or -1. */
  index(e: PointerEvent): number
  move(i: number, e: PointerEvent): void
  leave(): void
  /** ← = -1, → = +1. Omit to leave the chart out of the tab order. */
  keys?: ((dir: -1 | 1) => void) | null
}

/** Bind and return an unbind function. */
export function bindPointer(el: HTMLElement | SVGElement, o: PointerHandlers): () => void {
  let touching = false
  let sticky = false
  const offs: Array<() => void> = []
  const on = <K extends keyof GlobalEventHandlersEventMap>(
    target: EventTarget,
    type: K,
    fn: (e: GlobalEventHandlersEventMap[K]) => void
  ) => {
    target.addEventListener(type, fn as EventListener)
    offs.push(() => target.removeEventListener(type, fn as EventListener))
  }
  el.style.touchAction = 'pan-y'
  on(el, 'pointermove', (e) => {
    if (e.pointerType === 'mouse' || touching) o.move(o.index(e), e)
  })
  on(el, 'pointerdown', (e) => {
    if (e.pointerType === 'mouse') return
    touching = true
    sticky = true
    o.move(o.index(e), e)
  })
  on(el, 'pointerup', () => {
    touching = false
  })
  on(el, 'pointercancel', () => {
    touching = false
  })
  on(el, 'pointerleave', (e) => {
    if (e.pointerType === 'mouse') o.leave()
  })
  if (typeof document !== 'undefined') {
    on(document, 'pointerdown', (e) => {
      if (sticky && e.pointerType !== 'mouse' && !el.contains(e.target as Node)) {
        sticky = false
        o.leave()
      }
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
