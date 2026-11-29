/**
 * One ResizeObserver for every cell of the accounts table that measures itself (round 10, T9): a cell watches its root
 * while it needs to and stops when it no longer does or leaves; each report calls the watching cell's own function.
 * A row the virtual scroll brings in then adds an element to an observer instead of creating one. With nothing left to
 * watch the observer is let go (the next cell makes a new one).
 */
const callbacks = new Map<Element, () => void>()
let observer: ResizeObserver | null = null
let made: typeof ResizeObserver | null = null

/** Watches `el`'s size, calling `onResize` after each layout that changed it (and once after the first). False without ResizeObserver. */
export function watchWidth(el: Element, onResize: () => void): boolean {
  if (typeof ResizeObserver !== 'function') return false
  if (!observer || made !== ResizeObserver) {
    // A new ResizeObserver class (a test's stand-in) is another environment: what the old one watched is not carried over.
    observer?.disconnect()
    callbacks.clear()
    made = ResizeObserver
    observer = new ResizeObserver((entries) => {
      for (const entry of entries) callbacks.get(entry.target)?.()
    })
  }
  callbacks.set(el, onResize)
  observer.observe(el)
  return true
}

export function unwatchWidth(el: Element): void {
  if (!callbacks.delete(el)) return
  observer?.unobserve(el)
  if (callbacks.size === 0) {
    observer?.disconnect()
    observer = null
    made = null
  }
}

/** How many elements the shared observer watches (tests). */
export const watchedCount = () => callbacks.size
